import { spawn } from "node:child_process";
import { systemPreferences } from "electron";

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

function pythonCommand(): string {
  return process.env.FLOWSTATE_PYTHON?.trim() || "python3.12";
}

function captureServiceCanReadScreen(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(pythonCommand(), ["-c", PROBE], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    const finish = (ok: boolean) => {
      resolve(ok);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      finish(false);
    });
    child.on("close", () => {
      clearTimeout(timer);
      finish(output.trim() === "1");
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
    if (await captureServiceCanReadScreen()) return "granted";
    return status;
  }
  if (await captureServiceCanReadScreen()) return "granted";
  return "denied";
}
