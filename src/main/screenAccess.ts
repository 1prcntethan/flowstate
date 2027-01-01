import { spawn, type ChildProcess } from "node:child_process";
import { systemPreferences } from "electron";
import {
  acceptPythonVersion,
  probePythonVersion,
  screenAccessPythonCandidates,
  selectPython,
  type PythonCandidate,
} from "./sidecarLifecycle";

const PROBE = `
import mss
from PIL import Image

BLANK_MAX_UNIQUE = 12
BLANK_DOMINANT = 0.98

def image_looks_blank(img):
    width, height = img.size
    if width < 2 or height < 2:
        return True
    step_x = max(1, width // 48)
    step_y = max(1, height // 48)
    counts = {}
    total = 0
    px = img.load()
    for y in range(0, height, step_y):
        for x in range(0, width, step_x):
            key = px[x, y]
            counts[key] = counts.get(key, 0) + 1
            total += 1
    if total == 0:
        return True
    dominant = max(counts.values())
    return len(counts) <= BLANK_MAX_UNIQUE and (dominant / total) >= BLANK_DOMINANT

with mss.mss() as sct:
    index = 1 if len(sct.monitors) > 1 else 0
    shot = sct.grab(sct.monitors[index])
    img = Image.frombytes("RGB", shot.size, shot.rgb)
    readable = not image_looks_blank(img)
    img.close()
print("1" if readable else "0")
`;

async function resolveProbePython(): Promise<{ command: string; args: string[] } | null> {
  const override = process.env.FLOWSTATE_PYTHON?.trim() || null;
  const candidates = screenAccessPythonCandidates(process.platform, override);
  if (process.platform === "darwin" || override) {
    const chosen = candidates[0];
    if (!chosen) return null;
    if (override && process.platform !== "darwin") {
      const version = await probePythonVersion(chosen.command, chosen.args);
      if (!acceptPythonVersion(version)) return null;
    }
    return chosen;
  }
  const probed: PythonCandidate[] = [];
  for (const candidate of candidates) {
    probed.push({ ...candidate, version: await probePythonVersion(candidate.command, candidate.args) });
  }
  const selected = selectPython(probed);
  return "error" in selected ? null : selected;
}

function captureServiceCanReadScreen(
  python: { command: string; args: string[] },
): Promise<"readable" | "blocked" | "missing"> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(python.command, [...python.args, "-c", PROBE], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      resolve("missing");
      return;
    }
    let output = "";
    let settled = false;
    const finish = (result: "readable" | "blocked" | "missing") => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish("blocked");
    }, 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      finish("missing");
    });
    child.on("close", () => {
      clearTimeout(timer);
      finish(output.trim() === "1" ? "readable" : "blocked");
    });
  });
}

export async function readScreenAccessStatus(): Promise<
  "granted" | "denied" | "not-determined" | "restricted" | "unknown"
> {
  if (process.platform === "darwin") {
    const status = systemPreferences.getMediaAccessStatus("screen");
    if (status === "granted") return "granted";
    // Dev launches capture from the Python sidecar, which has its own macOS
    // Screen Recording entry. Electron can still report denied after that grant.
    // A near-solid placeholder frame means the capture is still blocked.
    const python = await resolveProbePython();
    if (python && (await captureServiceCanReadScreen(python)) === "readable") return "granted";
    return status;
  }
  const python = await resolveProbePython();
  if (!python) return "unknown";
  const probe = await captureServiceCanReadScreen(python);
  if (probe === "readable") return "granted";
  if (probe === "missing") return "unknown";
  return "denied";
}
