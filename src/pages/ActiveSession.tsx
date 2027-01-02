import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import type { Page, SessionResult } from "../App";
import type { SessionConfig } from "../types";
import styles from "./ActiveSession.module.css";
import BreakScreen from "./BreakScreen";
import EndConfirmModal from "../components/EndConfirmModal";
import StillStudyingPrompt from "../components/StillStudyingPrompt";
import MiniSession from "../components/MiniSession";
import {
  SESSION_CLOCK_PAUSES_ON_BREAK,
  AFK_POLL_MS,
  checkIntervalForDuration,
  nextCheckDelayMs,
  afkCheckAction,
  answerAfkPrompt,
  initialAfkState,
  stepAfk,
  captureGate,
  elapsedMinutes as elapsedMinutesFromTimer,
  overtimeCheck,
  scoreSession,
  scoreUntrackedSession,
  smoothCheck,
  type AfkState,
  type CheckLabel,
  type SmoothState,
} from "../scoring";
import { isTodoDone, todoTextForClassifier, toggleTodo, withOrder } from "../todos";
import { isSidecarUnavailable, isSkipped } from "../checkFlight";
import {
  captureDotKind,
  checkDebugCopy,
  checkSummary,
  fallbackAccuracyCopy,
  type CheckDebug,
  type EmbedderState,
} from "../checkerStatus";
import bannerStyles from "../components/ModelStatusBanner.module.css";
import FocusWave from "../components/FocusWave";
import { waveMoodFromFocus } from "../focusWave";
import { SESSION_START_TIMING, takeSessionStartMotion } from "../sessionStart";
import { powerActionPausesClock } from "../sessionPower";
import motion from "./SessionStartMotion.module.css";

type CaptureLabel = CheckLabel;

type CaptureEntry = {
  id: string;
  label: CaptureLabel;
  text: string;
  debug?: string;
};

type Props = {
  nav: (p: Page) => void;
  config: SessionConfig;
  onEnd: (result: SessionResult) => void;
};

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getGrade(pct: number): string {
  if (pct >= 90) return "A";
  if (pct >= 80) return "B";
  if (pct >= 70) return "C";
  if (pct >= 60) return "D";
  return "F";
}

function getGradeColor(grade: string, surface: "ink" | "fill"): string {
  if (grade === "S" || grade === "A") return "var(--status-green)";
  if (grade === "B" || grade === "C") return "var(--status-amber)";
  return surface === "fill" ? "var(--status-red)" : "var(--status-red-text)";
}

export default function ActiveSession({ config, onEnd }: Props) {
  const [timeLeft, setTimeLeft] = useState(config.durationMinutes * 60);
  const [startMotion, setStartMotion] = useState(() => takeSessionStartMotion());
  const [startedWithMotion] = useState(startMotion);
  const [startRevealed, setStartRevealed] = useState(() => !startMotion);
  const startReduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [todos, setTodos] = useState(config.todos);
  const [trackingPaused, setTrackingPaused] = useState(false);
  const [onBreak, setOnBreak] = useState(false);
  const [breakElapsed, setBreakElapsed] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const timeLeftAtLastBreakEnd = useRef(config.durationMinutes * 60);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [isMiniMode, setIsMiniMode] = useState(false);
  const [captures, setCaptures] = useState<CaptureEntry[]>([]);
  const [checkerLine, setCheckerLine] = useState("No checks yet");
  const [checkDebug, setCheckDebug] = useState("The first check will show OCR counts and the classifier reason.");
  const [lastDebug, setLastDebug] = useState<CheckDebug | null>(null);
  const [fallbackCheck, setFallbackCheck] = useState(false);
  const [embedder, setEmbedder] = useState<EmbedderState>("unknown");
  const [startError, setStartError] = useState<string | null>(null);
  const pauseStartedAtRef = useRef<number | null>(null);
  const smoothRef = useRef<SmoothState>({ window: [], recorded: null });
  const afkRef = useRef<AfkState>(initialAfkState);
  const [afkPhase, setAfkPhase] = useState(initialAfkState.phase);
  const totalPausedMsRef = useRef(0);
  const timeLeftRef = useRef(timeLeft);
  const todosRef = useRef(todos);
  const sessionIdRef = useRef(crypto.randomUUID());
  const startedAtRef = useRef(new Date().toISOString());
  const endedRef = useRef(false);
  const [clockPaused, setClockPaused] = useState(false);
  const clockPausedRef = useRef(false);
  const endSleepRef = useRef(false);
  const endAtRef = useRef<string | null>(null);
  clockPausedRef.current = clockPaused;
  const checkInFlightRef = useRef(false);
  const checkInterval = useMemo(
    () => config.checkInterval ?? checkIntervalForDuration(config.durationMinutes),
    [config.durationMinutes, config.checkInterval?.minMs, config.checkInterval?.maxMs],
  );
  timeLeftRef.current = timeLeft;
  todosRef.current = todos;

  const PAUSE_GRACE_MS = 120_000; // how long a pause gets benefit-of-the-doubt

  const breakConfig = useMemo(() => {
    const d = config.durationMinutes;
    if (d <= 30) return null; // no break for short sessions
    if (config.breakMode === "pomodoro") {
      return d >= 90
        ? { intervalSecs: 50 * 60, breakSecs: 10 * 60 }
        : { intervalSecs: 25 * 60, breakSecs: 5 * 60 };
    }
    return d > 60
      ? { intervalSecs: 45 * 60, breakSecs: 10 * 60 }
      : { intervalSecs: 25 * 60, breakSecs: 5 * 60 };
  }, [config.durationMinutes, config.breakMode]);

  const totalSeconds = config.durationMinutes * 60;
  const studySinceLastBreak = timeLeftAtLastBreakEnd.current - timeLeft;
  const gate = captureGate(
    onBreak,
    breakElapsed,
    breakConfig ? breakConfig.breakSecs : null,
  );
  const breakOvertime = gate === "overtime";
  const breakAvailable =
    !!breakConfig &&
    !onBreak &&
    studySinceLastBreak >= (breakConfig?.intervalSecs ?? Infinity);
  const secsUntilBreak = breakConfig
    ? Math.max(0, breakConfig.intervalSecs - studySinceLastBreak)
    : 0;

  const breakBtnDisabled =
    !breakAvailable || !breakConfig || config.breakMode === "pomodoro";

  const startTracker = useCallback(async (sessionId: string, cancelled: () => boolean) => {
    try {
      const allowed = await window.electronAPI.getAllowedApps();
      if (cancelled()) return;
      const started = await window.electronAPI.startSession({
        sessionId,
        subjects: (config.subjects ?? []).length > 0 ? config.subjects : [config.subject],
        todos: todosRef.current
          .map((todo) => ({ text: todoTextForClassifier(todo.text) }))
          .filter((todo) => todo.text.length > 0),
        allowed,
      });
      if (cancelled()) {
        await window.electronAPI.endSession(sessionId);
        return;
      }
      if (!started.ok) {
        setStartError("Focus checks could not start. Retry, or keep studying and end the session.");
        setCheckerLine("Focus checks unavailable");
        return;
      }
      setStartError(null);
    } catch {
      if (!cancelled()) {
        setStartError("Focus checks could not start. Retry, or keep studying and end the session.");
        setCheckerLine("Focus checks unavailable");
      }
    }
  }, [config.subject, config.subjects]);

  useEffect(() => {
    if (!startMotion) return;
    const revealAt = startReduced ? SESSION_START_TIMING.reducedRevealMs : SESSION_START_TIMING.revealMs;
    const doneAt = startReduced ? SESSION_START_TIMING.reducedMs : SESSION_START_TIMING.totalMs;
    const reveal = window.setTimeout(() => setStartRevealed(true), revealAt);
    const done = window.setTimeout(() => setStartMotion(false), doneAt);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(done);
    };
  }, [startMotion, startReduced]);

  useEffect(() => {
    const sessionId = sessionIdRef.current;
    let cancel = false;
    void startTracker(sessionId, () => cancel || endedRef.current);
    return () => {
      cancel = true;
      if (endedRef.current) return;
      endedRef.current = true;
      void window.electronAPI.endSession(sessionId);
    };
  }, [startTracker]);

  useEffect(() => {
    const api = window.electronAPI;
    let stop = () => undefined as void;
    api
      .getSidecarStatus()
      .then((status) => setEmbedder(status.embedder))
      .catch(() => undefined);
    stop = api.onSidecarStatus((status) => setEmbedder(status.embedder));
    return () => stop();
  }, []);

  useEffect(() => {
    // Screen capture stays off for the whole break. Allotted time records
    // nothing; overtime inserts ambiguous checks in the effect below.
    // Each check waits a fresh 60–150s draw. The draw is not logged.
    if (!config.trackingEnabled || onBreak || clockPaused) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const run = async () => {
      if (trackingPaused) {
        const pausedFor = pauseStartedAtRef.current
          ? Date.now() - pauseStartedAtRef.current
          : 0;
        const cumulativePaused = totalPausedMsRef.current + pausedFor;
        const escalated = cumulativePaused > PAUSE_GRACE_MS; // one-time budget for the whole session
        const pausedLine = escalated ? "Off task · Tracking paused" : "Ambiguous · Tracking paused";
        const pausedDebug = "Tracking is paused, so this check did not read the screen.";
        setCheckerLine(pausedLine);
        setCheckDebug(pausedDebug);
        setLastDebug(null);
        setFallbackCheck(false);
        setCaptures((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            label: escalated ? "off_task" : "ambiguous",
            text: pausedLine,
            debug: pausedDebug,
          },
        ]);
        return;
      }

      const idleSecs = await window.electronAPI.getIdleTime();
      if (stopped) return;
      const afk = stepAfk(afkRef.current, Date.now(), idleSecs);
      afkRef.current = afk;
      setAfkPhase(afk.phase);
      // Away wins over the unchanged-screen shortcut. The check is recorded
      // here and classify is not called, so a cached label cannot be reused.
      if (afkCheckAction(afk) === "off_task") {
        const awayDebug = "Idle time crossed the away limit, so classify was skipped.";
        setCheckerLine("Off task · Away");
        setCheckDebug(awayDebug);
        setLastDebug(null);
        setFallbackCheck(false);
        setCaptures((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            label: "off_task",
            text: "Off task · Away",
            debug: awayDebug,
          },
        ]);
        return;
      }

      // Latest timer value on this tick. Coins use the same helper during render.
      const elapsedNow = elapsedMinutesFromTimer(
        totalSeconds,
        timeLeftRef.current,
      );
      if (Number.isNaN(elapsedNow)) return;

      const allowed = await window.electronAPI.getAllowedApps();
      const result = await window.electronAPI.classify({
        subjects: (config.subjects ?? []).length > 0 ? config.subjects : [config.subject],
        todos: todosRef.current
          .map((t) => ({ text: todoTextForClassifier(t.text) }))
          .filter((t) => t.text.length > 0),
        allowed,
      });
      if (stopped || isSkipped(result) || isSidecarUnavailable(result)) return;
      const smoothed = smoothCheck(smoothRef.current, result.label);
      smoothRef.current = smoothed.state;
      const usedFallback = smoothed.label === result.label && result.stage === "degraded";
      const line = checkSummary(smoothed.label, result.stage, smoothed.label !== result.label);
      const debug: CheckDebug = {
        reason: result.reason,
        source: result.source,
        stage: result.stage,
        ocrBlocks: result.ocrBlocks,
        ocrWords: result.ocrWords,
        captureBlank: result.captureBlank,
      };
      const debugLine = checkDebugCopy(debug);
      setCheckerLine(line);
      setCheckDebug(debugLine);
      setLastDebug(debug);
      setFallbackCheck(usedFallback);
      setCaptures((prev) => [
        ...prev,
        {
          id: Date.now().toString(),
          label: smoothed.label,
          text: line,
          debug: debugLine,
        },
      ]);
    };

    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(() => {
        schedule();
        if (checkInFlightRef.current) {
          return;
        }
        checkInFlightRef.current = true;
        void run().finally(() => {
          checkInFlightRef.current = false;
        });
      }, nextCheckDelayMs(Math.random, checkInterval));
    };
    schedule();

    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [trackingPaused, onBreak, checkInterval, clockPaused]);

  useEffect(() => {
    if (!config.trackingEnabled || onBreak || trackingPaused || clockPaused) {
      if (!clockPaused) {
        afkRef.current = initialAfkState;
        setAfkPhase("active");
      }
      return;
    }
    let stopped = false;
    const poll = async () => {
      const idleSecs = await window.electronAPI.getIdleTime();
      if (stopped) return;
      const next = stepAfk(afkRef.current, Date.now(), idleSecs);
      afkRef.current = next;
      setAfkPhase((phase) => (phase === next.phase ? phase : next.phase));
    };
    void poll();
    const id = setInterval(() => {
      void poll();
    }, AFK_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [config.trackingEnabled, onBreak, trackingPaused, clockPaused]);

  useEffect(() => {
    if (trackingPaused) {
      pauseStartedAtRef.current = Date.now();
    } else if (pauseStartedAtRef.current) {
      totalPausedMsRef.current += Date.now() - pauseStartedAtRef.current;
      pauseStartedAtRef.current = null;
    }
  }, [trackingPaused]);

  useEffect(() => {
    if (timeLeft <= 0) {
      handleEnd();
      return;
    }
    // Allotted breaks used to return here, which froze the session clock
    // until overtime. The clock runs through the break and can end it.
    if (SESSION_CLOCK_PAUSES_ON_BREAK && onBreak) return;
    if (clockPaused) return;
    const tick = setInterval(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearInterval(tick);
  }, [timeLeft, onBreak, clockPaused]);

  useEffect(() => {
    //break elapsed counts up
    if (!onBreak || clockPaused) return;
    const tick = setInterval(() => setBreakElapsed((t) => t + 1), 1000);
    return () => clearInterval(tick);
  }, [onBreak, clockPaused]);

  useEffect(() => {
    //pomodoro auto-break logic
    if (
      config.breakMode !== "pomodoro" ||
      !breakConfig ||
      onBreak ||
      timeLeft <= 0
    )
      return;
    if (studySinceLastBreak >= breakConfig.intervalSecs) {
      startBreak();
    }
  }, [timeLeft]);

  useEffect(() => {
    // allotted break records nothing; overtime draws again from the session interval
    if (!breakOvertime || clockPaused) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(() => {
        const check = overtimeCheck();
        const overtimeDebug = "Break overtime records an ambiguous check without reading the screen.";
        setCheckerLine("Ambiguous · Break overtime");
        setCheckDebug(overtimeDebug);
        setLastDebug(null);
        setFallbackCheck(false);
        setCaptures((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            label: check.label,
            text: check.text,
            debug: overtimeDebug,
          },
        ]);
        schedule();
      }, nextCheckDelayMs(Math.random, checkInterval));
    };
    schedule();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [breakOvertime, checkInterval, clockPaused]);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const top = scrollRef.current.scrollTop;
    setScrolled((prev) => (prev ? top > 0 : top > 1));
  };

  const elapsedMinutes = elapsedMinutesFromTimer(totalSeconds, timeLeft);
  const scored = config.trackingEnabled
    ? scoreSession(captures, elapsedMinutes)
    : scoreUntrackedSession(elapsedMinutes);
  const untracked = !config.trackingEnabled;
  const curvedScore = scored.noData || untracked ? 0 : scored.curvedScore;
  const pointsEarned = scored.pointsEarned;
  const grade = scored.noData || untracked ? "" : getGrade(scored.curvedScore);
  const onTaskCount = captures.filter((c) => c.label === "on_task").length;
  const latestLabel: CheckLabel | null = captures.length
    ? captures[captures.length - 1].label
    : null;
  const waveMood = waveMoodFromFocus({
    latestLabel,
    trackingEnabled: config.trackingEnabled,
    trackingPaused,
    onBreak,
    away: afkPhase === "away",
  });
  const statusClass =
    latestLabel === "on_task"
      ? styles.statusOn
      : latestLabel === "off_task"
        ? styles.statusOff
        : latestLabel === "ambiguous"
          ? styles.statusAmbiguous
          : "";
  const toggleTodoDone = (id: string) => {
    setTodos((prev) => toggleTodo(prev, id, new Date().toISOString()));
  };

  const startBreak = useCallback(() => {
    window.electronAPI?.setExpandMode?.().catch?.(() => undefined);
    setIsMiniMode(false);
    setOnBreak(true);
    setBreakElapsed(0);
  }, []);

  const endBreak = useCallback(() => {
    timeLeftAtLastBreakEnd.current = timeLeft;
    setOnBreak(false);
    setBreakElapsed(0);
  }, [timeLeft]);

  const handleExpand = async () => {
    try {
      await window.electronAPI?.setExpandMode();
    } catch {
      // window may already be expanded
    }
    setIsMiniMode(false);
  };

  const confirmStillStudying = () => {
    const next = answerAfkPrompt(afkRef.current);
    afkRef.current = next;
    setAfkPhase(next.phase);
  };

  useEffect(() => {
    const checkpoint = () => {
      if (endedRef.current) return;
      const elapsed = elapsedMinutesFromTimer(totalSeconds, timeLeftRef.current);
      const ordered = withOrder(todosRef.current);
      const live = config.trackingEnabled ? scoreSession(captures, elapsed) : scoreUntrackedSession(elapsed);
      const untrackedNow = !config.trackingEnabled;
      void window.electronAPI.checkpointSession({
        subject: config.subject,
        subjects: (config.subjects ?? []).length > 0 ? config.subjects : [config.subject].filter(Boolean),
        durationMinutes: elapsed,
        noData: live.noData,
        focusScore: live.noData || untrackedNow ? null : live.curvedScore,
        pointsEarned: live.pointsEarned,
        todos: ordered,
        todosCompleted: ordered.filter((todo) => isTodoDone(todo)).length,
        clientSessionId: sessionIdRef.current,
        startedAt: startedAtRef.current,
        endedAt: new Date().toISOString(),
        trackingEnabled: config.trackingEnabled,
      });
    };
    checkpointNowRef.current = checkpoint;
    checkpoint();
    const timer = window.setInterval(() => {
      if (clockPausedRef.current) return;
      checkpoint();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [captures, config, todos, totalSeconds]);

  const handleEnd = async () => {
    if (!endedRef.current) {
      endedRef.current = true;
      await window.electronAPI.endSession(sessionIdRef.current).catch(() => undefined);
    }
    await handleExpand();
    const ordered = withOrder(todos);
    onEnd({
      subject: config.subject,
      subjects: (config.subjects ?? []).length > 0 ? config.subjects : [config.subject].filter(Boolean),
      durationMinutes: Math.max(1, Math.round(elapsedMinutes)),
      noData: scored.noData,
      focusScore: scored.noData || untracked ? null : scored.curvedScore,
      pointsEarned,
      breakPenalty: scored.breakPenalty,
      onTaskCount,
      totalCaptures: captures.length,
      breakMinutes: 0,
      todos: ordered,
      todosTotal: ordered.length,
      todosCompleted: ordered.filter((t) => isTodoDone(t)).length,
      clientSessionId: sessionIdRef.current,
      startedAt: startedAtRef.current,
      endedAt: endAtRef.current ?? new Date().toISOString(),
      trackingEnabled: config.trackingEnabled,
      endedBecauseSleep: endSleepRef.current,
    });
  };
  const handleEndRef = useRef(handleEnd);
  handleEndRef.current = handleEnd;
  const checkpointNowRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const stop = window.electronAPI.onSessionPower((event) => {
      if (endedRef.current) return;
      if (event.action === "checkpoint" || event.action === "pause") {
        checkpointNowRef.current();
        if (!powerActionPausesClock(event.action)) return;
        setClockPaused(true);
        clockPausedRef.current = true;
        return;
      }
      if (event.action === "continue") {
        setClockPaused(false);
        clockPausedRef.current = false;
        return;
      }
      if (event.action === "end-sleep") {
        endSleepRef.current = true;
        endAtRef.current = event.endedAt ?? new Date().toISOString();
        void handleEndRef.current();
      }
    });
    return () => stop();
  }, []);

  const handleMiniMode = async () => {
    try {
      await window.electronAPI?.setMiniMode();
    } catch {
      // stay in the current window size
    }
    setIsMiniMode(true);
  };

  if (isMiniMode) {
    return (
      <>
        <MiniSession
          timeLeft={timeLeft}
          pointsEarned={pointsEarned}
          latestLabel={latestLabel}
          waveMood={waveMood}
          trackingPaused={trackingPaused}
          onExpand={handleExpand}
          onBreak={startBreak}
          breakDisabled={breakBtnDisabled}
          onEnd={async () => {
            await handleExpand();
            setShowEndConfirm(true);
          }}
        />
        {showEndConfirm && (
          <EndConfirmModal
            pointsEarned={pointsEarned}
            onConfirm={handleEnd}
            onCancel={() => setShowEndConfirm(false)}
          />
        )}
        {afkPhase === "prompt" && <StillStudyingPrompt onConfirm={confirmStillStudying} />}
        {startError && (
          <div className={styles.startError} role="alert">
            <span>{startError}</span>
            <button
              type="button"
              className={styles.startRetry}
              onClick={() => void startTracker(sessionIdRef.current, () => endedRef.current)}
            >
              Retry
            </button>
          </div>
        )}
      </>
    );
  }

  if (onBreak) {
    return (
      <>
        <BreakScreen
          breakElapsed={breakElapsed}
          breakLimitSecs={breakConfig?.breakSecs ?? 300}
          sessionSecondsLeft={timeLeft}
          isOvertime={breakOvertime}
          focusScore={scored.noData || untracked ? null : curvedScore}
          pointsEarned={pointsEarned}
          completedTodos={todos.filter((t) => isTodoDone(t)).length}
          totalTodos={todos.length}
          onResume={endBreak}
          onEnd={() => setShowEndConfirm(true)} // ← was handleEnd(), now shows confirm
        />
        {startError && (
          <div className={styles.startError} role="alert">
            <span>{startError}</span>
            <button
              type="button"
              className={styles.startRetry}
              onClick={() => void startTracker(sessionIdRef.current, () => endedRef.current)}
            >
              Retry
            </button>
          </div>
        )}
        {showEndConfirm && (
          <EndConfirmModal
            pointsEarned={pointsEarned}
            onConfirm={handleEnd}
            onCancel={() => setShowEndConfirm(false)}
          />
        )}
      </>
    );
  }

  // ── Break button label for manual mode ──
  const breakBtnLabel = !breakConfig
    ? "No break this session"
    : config.breakMode === "pomodoro"
      ? `Auto-break in ${Math.ceil(secsUntilBreak / 60)}m`
      : breakAvailable
        ? "Take a break"
        : `Break in ${Math.ceil(secsUntilBreak / 60)}m`;

  return (
    <div className={`page${startedWithMotion && !startReduced ? ` ${motion.holdPage}` : ""}${startMotion && startReduced ? ` ${motion.reducedFade}` : ""}`}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <img src="./logo512.svg" className={styles.pageLogo} alt="" />
          {/* Badge slides in when collapsed */}
          <div
            className={`${styles.headerBadge} ${scrolled ? styles.headerBadgeVisible : ""} ${statusClass}`}
          >
            <span className={styles.statusDot} />
            {checkerLine}
          </div>
        </div>
        <div className={styles.headerButtons}>
          <button
            className={`${styles.headerBtn} ${trackingPaused ? styles.headerBtnActive : ""}`}
            onClick={() => setTrackingPaused((p) => !p)}
          >
            {trackingPaused ? "Resume tracking" : "Pause tracking"}
          </button>
          <button className={styles.headerBtn} onClick={handleMiniMode}>
            Mini mode
          </button>
        </div>
      </div>
      {startError && (
        <div className={styles.startError} role="alert">
          <span>{startError}</span>
          <button
            type="button"
            className={styles.startRetry}
            onClick={() => void startTracker(sessionIdRef.current, () => endedRef.current)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Timer block — collapses + sticks on scroll */}
      <div
        className={`${styles.timerBlock} ${scrolled ? styles.timerBlockCollapsed : ""}`}
      >
        {/* Row: timer + (inline bar when collapsed) */}
        <div
          className={`${styles.timerRow} ${scrolled ? styles.timerRowCollapsed : ""}`}
        >
          <span
            className={`${styles.timerDisplay} ${scrolled ? styles.timerDisplayCollapsed : ""} ${startMotion && !startRevealed && !startReduced ? motion.hideDuringStart : ""} ${startMotion && startRevealed && !startReduced ? motion.timerReveal : ""}`}
            data-session-timer=""
          >
            {formatTime(timeLeft)}
          </span>
          {/* Inline bar — only visible when collapsed */}
          <div
            className={`${styles.inlineBar} ${scrolled ? styles.inlineBarVisible : ""}`}
          >
            <div className={styles.inlineBarTrack}>
              <div
                className={styles.focusBarFill}
                style={{
                  background: grade ? getGradeColor(grade, "fill") : "var(--orange-cream-20)",
                  color: grade ? getGradeColor(grade, "fill") : "var(--orange-cream-20)",
                  width: `${scored.noData || untracked ? 0 : curvedScore}%`,
                }}
              />
            </div>
          </div>
          <span
            className={`${styles.inlineGrade} ${scrolled ? styles.inlineGradeVisible : ""}`}
            style={{ color: grade ? getGradeColor(grade, "ink") : "var(--orange-cream-60)" }}
          >
            {untracked ? "Tracking off" : scored.noData ? "No checks yet" : `On track for ${grade}`}
          </span>
        </div>

        {/* These collapse away */}
        <span
          className={`${styles.timerLabel} ${scrolled ? styles.colHide : ""} ${startMotion && !startRevealed && !startReduced ? motion.hideDuringStart : ""}`}
        >
          {onBreak ? "on break" : "remaining"}
        </span>
        <div
          className={`${styles.waveBand} ${scrolled ? styles.waveBandCollapsed : ""}`}
          data-session-wave=""
        >
          <FocusWave mood={waveMood} variant={scrolled ? "mini" : "quiet"} />
        </div>
        <div
          className={`${styles.statusBadge} ${scrolled ? styles.colHide : ""} ${statusClass}`}
        >
          <span className={`${styles.statusDot} ${styles.checkerDotLive}`} />
          {checkerLine}
        </div>
        <span
          className={`${styles.checkDebug} ${scrolled ? styles.colHide : ""}`}
        >
          {checkDebug}
        </span>

        {/* Subtitle — always visible, position shifts */}
        <span
          className={`${styles.sessionSubtitle} ${scrolled ? styles.sessionSubtitleCollapsed : ""} ${startMotion && !startReduced ? motion.subjectEnter : ""}`}
          data-session-subjects=""
        >
          Studying {config.subject || "—"} ·{" "}
          <span className={styles.pointsEarned}>+{pointsEarned} points</span>
        </span>

        {/* Full focus bar — collapses away */}
        <div
          className={`${styles.focusBarSection} ${scrolled ? styles.colHide : ""}`}
        >
          <div className={styles.focusBarMeta}>
            <span className={styles.focusLabel}>Focus score</span>
            <span
              className={styles.gradeLabel}
              style={{ color: grade ? getGradeColor(grade, "ink") : "var(--orange-cream-60)" }}
            >
              {untracked
                ? "Tracking off · reduced coins"
                : scored.noData
                ? "No checks yet"
                : curvedScore >= 85
                  ? `On track for ${grade}`
                  : `Grade: ${grade}`}
            </span>
          </div>
          <div
            className={`${styles.focusBarTrack} ${startMotion && !startReduced ? motion.barEnter : ""}`}
            data-session-focus-bar=""
          >
            <div
              className={styles.focusBarFill}
              style={{
                background: grade ? getGradeColor(grade, "fill") : "var(--orange-cream-20)",
                color: grade ? getGradeColor(grade, "fill") : "var(--orange-cream-20)",
                width: `${scored.noData || untracked ? 0 : curvedScore}%`,
              }}
            />
          </div>
          <div className={styles.focusBarTicks}>
            <span>0%</span>
            <span>50%</span>
            <span>100%</span>
          </div>
        </div>
      </div>

      {/* ── Scrollable content ── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`${styles.scrollContent} ${scrolled ? styles.scrollContentCollapsed : ""}`}
      >
        {fallbackCheck && embedder !== "missing" && embedder !== "checksum" && (
          <div className={bannerStyles.wrap}>
            <section className={bannerStyles.card}>
              <div className={bannerStyles.title}>Reduced accuracy</div>
              <div className={bannerStyles.sub}>{fallbackAccuracyCopy(lastDebug)}</div>
            </section>
          </div>
        )}

        {/* ── Tasks + Captures ── */}
        <div className={styles.columns}>
          <div className={styles.column}>
            <span className={styles.columnTitle}>TASKS</span>
            {todos.map((t, index) => (
              <button
                key={t.id}
                className={`${styles.taskItem} ${isTodoDone(t) ? styles.taskDone : ""} ${startMotion && !startReduced ? motion.taskEnter : ""}`}
                data-session-task-target=""
                style={startMotion && !startReduced ? { animationDelay: `${0.52 + index * 0.05}s` } : undefined}
                onClick={() => toggleTodoDone(t.id)}
              >
                <span
                  className={`${styles.taskCircle} ${isTodoDone(t) ? styles.taskCircleDone : ""}`}
                />
                <span className={styles.taskText}>{t.text}</span>
              </button>
            ))}
          </div>

          <div className={styles.column}>
            <span className={styles.columnTitle}>CAPTURES</span>
            {[...captures].reverse().map((c) => (
              <div
                key={c.id}
                className={`${styles.captureItem} ${
                  c.label === "off_task"
                    ? styles.captureOff
                    : c.label === "ambiguous"
                      ? styles.captureAmbiguous
                      : styles.captureOn
                }`}
              >
                <span
                  className={`${styles.captureDot} ${
                    captureDotKind(c.label) === "off"
                      ? styles.captureDotOff
                      : captureDotKind(c.label) === "ambiguous"
                        ? styles.captureDotAmbiguous
                        : styles.captureDotOn
                  }`}
                />
                <span className={styles.captureText}>
                  {c.text}
                  {import.meta.env.DEV && c.debug ? <span className={styles.captureDebug}>{c.debug}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom padding so last items aren't hidden behind bottomBar */}
        <div style={{ height: 20 }} />
      </div>

      {/* ── Fade gradient above bottom bar ── */}
      <div className={styles.fadeGradient} />

      {/* ── Back to top ── */}
      {scrolled && (
        <button
          className={styles.backToTop}
          onClick={() =>
            scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })
          }
        >
          ↑
        </button>
      )}

      {/* ── Bottom actions ── */}
      <div className={styles.bottomBar}>
        <button
          className={`${styles.breakBtn} ${breakBtnDisabled ? styles.breakBtnDisabled : ""}`}
          onClick={() => !breakBtnDisabled && startBreak()}
          disabled={breakBtnDisabled}
        >
          {breakBtnLabel}
        </button>
        <button
          className={styles.endBtn}
          onClick={() => setShowEndConfirm(true)}
        >
          End
        </button>
      </div>
      {showEndConfirm && (
        <EndConfirmModal
          pointsEarned={pointsEarned}
          onConfirm={handleEnd}
          onCancel={() => setShowEndConfirm(false)}
        />
      )}
      {afkPhase === "prompt" && <StillStudyingPrompt onConfirm={confirmStillStudying} />}
    </div>
  );
}
