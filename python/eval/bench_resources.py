"""Soak the check path on synthetic screens and compare it to the V1 budgets.

The default run stands in for 30 minutes of checks at a 15 second interval,
which is faster than the live 60–150 second draw, and it does not sleep.
It never reads the real desktop. Screen text is not printed. baseline.json
is not written: realistic and unseen accuracy still miss their bars.
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import time
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from classifier import classify_screen  # noqa: E402
from ocr_blocks import OCR_TIMEOUT_SEC, ocr_images  # noqa: E402
from screen_cache import ScreenCache, screen_fingerprints  # noqa: E402
from server import close_images, ocr_result_text  # noqa: E402

DEFAULT_MINUTES = 30
DEFAULT_INTERVAL_SECONDS = 15
EMBED_SCORE_P95_MS = 150
WHOLE_CHECK_P95_MS = 8_000
RSS_LIMIT_MB = 400
AVG_CPU_PERCENT = 15
RSS_GROWTH_LIMIT = 0.10
# Realistic and unseen screens still miss the accuracy bars, including
# ambiguous screens called off on the unseen split. This soak does not
# re-score them and does not edit baseline.json.
ACCURACY_TARGETS_MET = False


def check_count(minutes: float, interval_seconds: float) -> int:
    if minutes <= 0 or interval_seconds <= 0:
        raise ValueError("bad_duration")
    return max(1, int(round(minutes * 60 / interval_seconds)))


def screen_slot(index: int) -> int:
    """One fresh screen, then three repeats. That matches the cache cap of 3."""
    if index < 0:
        raise ValueError("bad_index")
    return index // 4


def percentile(samples: list[float], fraction: float = 0.95) -> float:
    if not samples:
        raise ValueError("empty_samples")
    ordered = sorted(samples)
    index = min(len(ordered) - 1, int(round(fraction * (len(ordered) - 1))))
    return ordered[index]


def average_cpu_percent(cpu_seconds: float, session_seconds: float) -> float:
    if session_seconds <= 0:
        raise ValueError("bad_duration")
    return 100.0 * cpu_seconds / session_seconds


def rss_growth(start_mb: float, end_mb: float) -> float:
    if start_mb <= 0:
        raise ValueError("bad_rss")
    return max(0.0, (end_mb - start_mb) / start_mb)


def resource_targets(row: dict) -> dict[str, bool]:
    return {
        "embed_score_p95": row["embed_score_p95_ms"] <= EMBED_SCORE_P95_MS,
        "whole_check_p95": row["whole_check_p95_ms"] <= WHOLE_CHECK_P95_MS,
        "rss": row["rss_mb"] <= RSS_LIMIT_MB,
        "avg_cpu": row["avg_cpu_percent"] <= AVG_CPU_PERCENT,
        "rss_growth": row["rss_growth"] <= RSS_GROWTH_LIMIT,
    }


def baseline_decision(resources_pass: bool) -> dict[str, object]:
    """Never write baseline.json from this script. Accuracy is still open."""
    _ = resources_pass
    return {
        "accuracy_targets_met": ACCURACY_TARGETS_MET,
        "baseline_updated": False,
        "reason": "accuracy_targets_open",
    }


def resolve_plan(minutes: float, interval_seconds: float, checks: int | None) -> tuple[int, float]:
    if checks is not None:
        if checks <= 0 or interval_seconds <= 0:
            raise ValueError("bad_duration")
        return checks, checks * interval_seconds
    count = check_count(minutes, interval_seconds)
    return count, minutes * 60


def current_rss_mb() -> float | None:
    if sys.platform == "win32":
        return _windows_rss_mb()
    if sys.platform.startswith("linux"):
        return _linux_rss_mb()
    return _unix_maxrss_mb()


def cpu_seconds() -> float:
    if sys.platform == "win32":
        return _windows_cpu_seconds()
    import resource

    own = resource.getrusage(resource.RUSAGE_SELF)
    children = resource.getrusage(resource.RUSAGE_CHILDREN)
    return own.ru_utime + own.ru_stime + children.ru_utime + children.ru_stime


def _linux_rss_mb() -> float | None:
    try:
        with open("/proc/self/status", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except OSError:
        return None
    return None


def _unix_maxrss_mb() -> float | None:
    try:
        import resource

        value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except Exception:
        return None
    if sys.platform == "darwin":
        return value / (1024 * 1024)
    return value / 1024


def _windows_rss_mb() -> float | None:
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    handle = ctypes.windll.kernel32.GetCurrentProcess()
    ok = ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb)
    if not ok:
        return None
    return counters.WorkingSetSize / (1024 * 1024)


def _filetime_seconds(value) -> float:
    ticks = (value.dwHighDateTime << 32) | value.dwLowDateTime
    return ticks / 10_000_000


def _windows_cpu_seconds() -> float:
    import ctypes
    from ctypes import wintypes

    creation = wintypes.FILETIME()
    exit_time = wintypes.FILETIME()
    kernel = wintypes.FILETIME()
    user = wintypes.FILETIME()
    handle = ctypes.windll.kernel32.GetCurrentProcess()
    ok = ctypes.windll.kernel32.GetProcessTimes(
        handle,
        ctypes.byref(creation),
        ctypes.byref(exit_time),
        ctypes.byref(kernel),
        ctypes.byref(user),
    )
    if not ok:
        return 0.0
    return _filetime_seconds(kernel) + _filetime_seconds(user)


def build_screens():
    """Four drawn screens. No desktop capture and no saved image."""
    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.load_default(size=28)
    pages = (
        (
            "Linear algebra notes",
            "eigenvalues and eigenvectors",
            "problem set four row reduction",
            "A matrix times a vector gives another vector.",
            "The practice set asks for a basis of the eigenspace.",
            "Show the work for each transformation step.",
        ),
        (
            "Continue watching queue",
            "episode list season two",
            "play next recommended video",
            "New episodes land every week.",
            "Resume from the last timestamp.",
            "The sidebar lists more titles in the same series.",
        ),
        (
            "Desktop clock and calendar",
            "no open document",
            "empty workspace background",
            "Saturday afternoon",
            "No windows are open.",
            "The dock shows the usual apps.",
        ),
        (
            "def score(row):",
            "return row[0] + row[1]",
            "unit test for the helper",
            "The editor is a Python file.",
            "A failing assertion names the helper.",
            "The terminal shows the last test run.",
        ),
    )
    screens = []
    for lines in pages:
        image = Image.new("RGB", (960, 540), "white")
        draw = ImageDraw.Draw(image)
        draw.rectangle((24, 24, 936, 516), outline="black", width=2)
        y = 48
        for line in lines:
            draw.text((48, y), line, fill="black", font=font)
            y += 56
        screens.append(image)
    return screens


def run_check(image, cache: ScreenCache, subjects, todos) -> dict:
    """One check through the cache, OCR, and the cascade. Text stays in memory."""
    images = [image.copy()]
    started = time.perf_counter()
    embed_ms = None
    try:
        prints = screen_fingerprints(images)
        cached = cache.reuse(prints, subjects, todos, False, [])
        if cached is not None:
            whole_ms = (time.perf_counter() - started) * 1000
            return {
                "stage": "cache",
                "label": cached.get("label"),
                "whole_ms": whole_ms,
                "embed_ms": None,
            }
        try:
            ocr_result = ocr_images(images, timeout=OCR_TIMEOUT_SEC)
            text = ocr_result_text(ocr_result)
        except TimeoutError:
            text = ""
            result = {
                "label": "ambiguous",
                "confidence": 0.5,
                "reason": "undecided",
                "source": "fallback",
                "fallbackStage": "none",
                "stage": "degraded",
            }
        else:
            embed_started = time.perf_counter()
            sink = io.StringIO()
            with redirect_stdout(sink), redirect_stderr(sink):
                result = classify_screen(text, subjects, todos, allowed=[])
            embed_ms = (time.perf_counter() - embed_started) * 1000
        cache.remember(prints, subjects, todos, result, [])
        whole_ms = (time.perf_counter() - started) * 1000
        return {
            "stage": result.get("stage"),
            "label": result.get("label"),
            "whole_ms": whole_ms,
            "embed_ms": embed_ms,
        }
    finally:
        close_images(images)


def summarize(rows: list[dict], rss_samples: list[float], cpu_used: float, session_seconds: float, wall_seconds: float, plan: dict) -> dict:
    whole = [row["whole_ms"] for row in rows]
    embed = [row["embed_ms"] for row in rows if isinstance(row.get("embed_ms"), (int, float))]
    if not whole or not embed or len(rss_samples) < 2:
        raise ValueError("soak_incomplete")
    peak = max(rss_samples)
    start = rss_samples[0]
    end = rss_samples[-1]
    growth = rss_growth(start, end)
    labels = {"on_task": 0, "off_task": 0, "ambiguous": 0}
    stages = {"embedding": 0, "head": 0, "cache": 0, "degraded": 0}
    for row in rows:
        label = row.get("label")
        if label in labels:
            labels[label] += 1
        stage = row.get("stage")
        if stage in stages:
            stages[stage] += 1
    measured = {
        "embed_score_p95_ms": round(percentile(embed), 2),
        "embed_score_median_ms": round(percentile(embed, 0.5), 2),
        "whole_check_p95_ms": round(percentile(whole), 2),
        "whole_check_median_ms": round(percentile(whole, 0.5), 2),
        "rss_mb": round(peak, 1),
        "rss_start_mb": round(start, 1),
        "rss_end_mb": round(end, 1),
        "rss_growth": round(growth, 4),
        "avg_cpu_percent": round(average_cpu_percent(cpu_used, session_seconds), 2),
    }
    targets = resource_targets(measured)
    resources_pass = all(targets.values())
    decision = baseline_decision(resources_pass)
    public_plan = {key: value for key, value in plan.items() if key != "screens"}
    return {
        "event": "soak",
        **public_plan,
        "checks": len(rows),
        "full_checks": len(embed),
        "cache_checks": stages["cache"],
        **measured,
        "cpu_seconds": round(cpu_used, 3),
        "session_seconds": round(session_seconds, 1),
        "wall_seconds": round(wall_seconds, 2),
        "labels": labels,
        "stages": stages,
        "targets": targets,
        "targets_pass": resources_pass,
        **decision,
    }


def run_soak(plan: dict, perform, rss=current_rss_mb, cpu=cpu_seconds, sleep=time.sleep) -> dict:
    count = plan["checks"]
    kinds = plan["screens"]
    rows = []
    rss_samples = []
    started_cpu = cpu()
    started_wall = time.perf_counter()
    first = rss()
    if first is None:
        raise RuntimeError("rss_unavailable")
    rss_samples.append(first)
    for index in range(count):
        row = perform(screen_slot(index) % kinds)
        rows.append(row)
        sample = rss()
        if sample is not None:
            rss_samples.append(sample)
        if plan["pause_ms"] > 0 and index + 1 < count:
            sleep(plan["pause_ms"] / 1000)
    cpu_used = max(0.0, cpu() - started_cpu)
    wall = time.perf_counter() - started_wall
    session = wall if plan["pause_ms"] > 0 else plan["session_seconds"]
    return summarize(rows, rss_samples, cpu_used, session, wall, plan)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Soak synthetic screen checks and print resource numbers.")
    parser.add_argument("--minutes", type=float, default=DEFAULT_MINUTES)
    parser.add_argument("--interval-seconds", type=float, default=DEFAULT_INTERVAL_SECONDS)
    parser.add_argument("--pause-ms", type=int, default=0)
    parser.add_argument("--checks", type=int, default=None)
    args = parser.parse_args(argv)
    if args.pause_ms < 0:
        parser.error("bad_duration")
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        count, session_seconds = resolve_plan(args.minutes, args.interval_seconds, args.checks)
    except ValueError:
        print(json.dumps({"event": "soak_failed", "error": "bad_duration"}))
        return 2
    screens = build_screens()
    cache = ScreenCache()
    subjects = ["Linear algebra"]
    todos = [{"text": "problem set"}]
    sink = io.StringIO()

    def perform(slot: int) -> dict:
        with redirect_stdout(sink), redirect_stderr(sink):
            return run_check(screens[slot], cache, subjects, todos)

    with redirect_stdout(sink), redirect_stderr(sink):
        perform(0)
    plan = {
        "minutes": args.minutes if args.checks is None else round(session_seconds / 60, 2),
        "interval_seconds": args.interval_seconds,
        "pause_ms": args.pause_ms,
        "checks": count,
        "screens": len(screens),
        "session_seconds": session_seconds,
    }
    try:
        summary = run_soak(plan, perform)
    except Exception:
        print(json.dumps({"event": "soak_failed", "error": "check_failed"}))
        return 2
    finally:
        close_images(screens)
    printable = {key: value for key, value in summary.items() if key != "screens"}
    print(json.dumps(printable, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
