# Flowstate

Desktop study timer. Electron + React + TypeScript (Vite, Electron Forge). A Python sidecar captures the screen, runs OCR, and classifies each check with a local embedding model. Accounts use Cognito. Session stats are written to DynamoDB.

Screenshots and raw OCR text stay on the machine. Do not add code that stores, logs, or uploads them. Only labels and aggregate stats are sent to the backend.

## Setup

Install Node.js 22 (CI uses 22) and Python 3.12 (3.11 is also supported; do not use 3.14). CI reads `python/runtime.txt`.

```bash
npm install
```

Python dependencies for the sidecar:

```bash
pip install -r python/requirements.txt
```

The sidecar resolves Tesseract from `FLOWSTATE_RESOURCES_DIR/tesseract/` when that directory is present, and otherwise uses `tesseract` on `PATH`.

- Windows bundle: `tesseract/tesseract.exe` and `tesseract/tessdata/`
- macOS bundle: `tesseract/tesseract` and `tesseract/tessdata/`

`FLOWSTATE_TESSERACT_CMD` can point at a binary directly. No user-specific path is hardcoded. The Tesseract binaries themselves are not in git; dev machines use a system install. Electron generates a per-launch sidecar token in the main process and does not send it to the renderer. Dev launches Python 3.12 or 3.11 from `PATH` (`py -3.12` / `py -3.11` / `python` on Windows, `python3.12` / `python3.11` / `python3` on macOS and Linux). `FLOWSTATE_PYTHON` can point at a specific interpreter. A packaged build uses `resources/sidecar/flowstate-sidecar` when that PyInstaller binary exists.

The first run downloads only the MiniLM embedding model and its tokenizer, about 24 MB together (`model_quantized.onnx` is 22,972,370 bytes and `tokenizer.json` is 711,661 bytes). `python3 python/models/fetch_models.py` writes them under gitignored `resources/models/`. A confident prototype commit is kept. Otherwise the trained head decides, and anything left over is ambiguous.

## Env

Create a `.env` in the repo root (it is gitignored). The app reads it from the main process via `dotenv`.

```
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
```

Do not commit that file. The Cognito user-pool id and app client id currently live in `src/main/auth.ts`. They are public client identifiers, not secret keys.

## Scripts

```bash
npm start            # Electron Forge + Vite dev server (DevTools open)
npm test             # Vitest, one run
npm run lint
npm run typecheck    # tsc --noEmit (strict)
npm run package      # Forge package
npm run make         # Forge installers
python -m unittest discover -s python -p "test_*.py" -v
python3 python/eval/run_eval.py --fallback-only
```

Packaged builds do not open DevTools. `npm start` does, because Forge sets the Vite dev-server URL.

## CI

`.github/workflows/ci.yml` runs on every push and pull request.

- Ubuntu: `npm run lint`, `npm run typecheck`, `npm test`
- Ubuntu: Python 3.12 `unittest` for the sidecar (`python -m unittest discover -s python -p "test_*.py" -v`)
- Vitest also covers sidecar ready-line parsing, bearer auth, and one crash restart
- Windows and macOS: `npm run package`

The package job does not need a `.env` file. `npm run lint` exits 0 with the current warnings; it fails on errors.

## Scoring

A recorded check weighs on-task 1, ambiguous 0.5, or off-task 0. Focus percent is that weighted share, then the existing square-root curve. Coins come from the curved score and the session clock. There is no break coin penalty. `INCOMPLETE_TODO_COIN_PENALTY` stays 0 until that penalty is decided.

Allotted break time records no checks, so it is not in the focus denominator. Each screen check, including a break-overtime check, waits for a fresh uniform draw. A session of 30 minutes or less draws 40 to 80 seconds. A session of 31 to 59 minutes, including the 45 minute preset, draws 50 to 115 seconds. A session of 60 minutes or longer draws 60 to 150 seconds. A non-positive length uses 60 to 150 seconds. An explicit session interval replaces that draw. A tick that arrives while a check is still running is skipped and is not recorded. The classify request gives up after 20 seconds and the label stays ambiguous. The session clock keeps running during a break and the session ends at zero, including mid-break. Coins are then calculated from the score as usual. Zero recorded checks is no data: no score, no coins, and no streak change.

## Architecture

The renderer is React. `App.tsx` switches pages with `useState` (no router). The renderer talks to the main process only through `src/preload.ts` → `window.electronAPI`. Channel types are in `src/electron.d.ts`.

`src/main.ts` is the process entry. It starts the window and the Python sidecar, and it stops that child process on quit. IPC handlers are registered in `src/main/ipc.ts` and call:

| Module | Role |
| --- | --- |
| `src/main/windows.ts` | BrowserWindow, mini/expand, DevTools in dev only |
| `src/main/sidecar.ts` | Spawn Python 3.12/3.11 or the packaged sidecar, read the ready line, health-check with the bearer token, restart once |
| `src/main/tracker.ts` | Idle time and `POST http://127.0.0.1:<port>/classify` with the bearer token |
| `src/main/auth.ts` | Cognito sign-up/in/out and OS-encrypted tokens |
| `src/main/apiClient.ts` | DynamoDB reads and writes (`flowstate-users`, `flowstate-sessions`) |
| `src/main/store.ts` | `electron-store` (onboarding flag) |

Python (`python/server.py`, `python/classifier.py`) is capture → OCR → classify. Nothing else. It does not read the active window. Screenshots stay in memory and are closed after OCR.

Electron starts the sidecar itself. To run it by hand:

```bash
FLOWSTATE_SIDECAR_TOKEN=dev python3 python/server.py
```

Stdout is one JSON object per line. The ready line is `{"event":"ready","host":"127.0.0.1","port":<port>}`. Every request, including `GET /health` and `POST /classify`, needs `Authorization: Bearer <FLOWSTATE_SIDECAR_TOKEN>`. A missing token refuses to start. `FLOWSTATE_SIDECAR_PORT` can pin a port; otherwise the OS picks a free one.

`POST /classify` body is `{"subjects":["..."],"todos":[{"text":"..."}],"allowed":["Discord"]}`. `allowed` is optional. An empty list scores the same as leaving it out. The response keeps `label`, `confidence`, and `reason`, and adds `source` (`embedding`, `head`, or `fallback`), `fallbackStage` (`null`, `domain`, `subject`, `todo`, or `none`), and `stage` (`embedding`, `head`, `cache`, or `degraded`). `reason` is a short fixed string, not screen text. `GET /health` returns `embedder`: `ready`, `missing`, or `checksum`. `POST /session/start` takes `sessionId`, `subjects`, `todos`, and `allowed`, warms the topic profile, and returns `expansion: "off"`. `POST /session/end` drops that snapshot and the unchanged-screen cache.

Tests in `tests/` cover scoring math, break overtime (including the session clock expiring during a break), local-day streaks, todo validation, and sidecar lifecycle. `python/test_*.py` covers the embedding cascade, multi-monitor capture, Tesseract paths, token auth, and the eval harness.

## Classifier eval

`python/eval/dataset.json` is dataset v2: 331 synthetic full-screen OCR examples, including multi-monitor screens and YouTube lectures versus entertainment on the same site. No personal content. The previous 126 short examples are kept as `python/eval/dataset_v1.json`. Regenerate v2 with `python3 python/eval/make_dataset_v2.py`. `python/eval/run_eval.py` calls `classify_screen` in `python/classifier.py`.

The cascade scores with the embedding model first. A confident prototype commit is kept. Otherwise a logistic head decides when its max probability clears the saved threshold. Anything left over is ambiguous at confidence 0.5. The head is fit on the dataset v2 tune split, the realistic train templates, and extra synthetic main-pane screens. Each realistic label gets an equal share, so the off-task majority cannot pull the boundary. L2 and that realistic share are chosen by leaving each train template out. The threshold is chosen afterward on the full tune split. In-sample accuracy is not the selector. The fit is kept when v2 tune accuracy stays within four points of a v2-only fit, the head's own commits are at least 95% accurate, no ambiguous screen is called off task, and no studying v2 screen is called off task. An off-task commit needs a higher probability than an on-task commit, and a prototype off-task commit below that bar becomes ambiguous. Held-out splits are not used to choose the threshold. An unchanged screen reuses the last label and skips OCR, the embedding, and the head. The comparison is a 16 by 16 grayscale sample of each monitor, kept only in memory, and it is never logged or sent. After 5 minutes with no keyboard or mouse, a Still studying prompt stays up for 60 seconds. Answering continues the session. No answer marks later checks off task until input resumes, and those checks are not sent to the sidecar, so a cached label cannot be reused. After three reuses in a row the next check is full even if the screen is still. The recorded screen label is the majority of the last 3 raw screen checks; a tie keeps the previous label. Keyword matching is gone. `python/eval/baseline.json` is that cascade on the held-out test split. The head weights are not in git. `python3 python/eval/train_head.py` writes them under gitignored `python/eval/out/` after the MiniLM files are present. The older keyword numbers are in `python/eval/keyword_baseline_v2.json`. `python/eval/dataset_messy.json` is a separate held-out set and is not used for training. `python/eval/dataset_realistic.json` is OCR text from seeded messy screens (browser chrome, bookmarks, sidebars). The main pane is article text, a problem, code, or a feed. A sentence that describes the label is rejected. Its test split is by scenario template. A separate unseen split holds out whole subjects. Neither split is used for training or threshold tuning. Live captures that are bot checks, login walls, or error pages are dropped. Rebuild it with `python3 python/eval/gen_screens/generate.py` after `pip install -r python/requirements-dev.txt` and `python3 -m playwright install chromium`. That package is not imported by the sidecar and is not part of the installer. The generator prints counts only and does not keep screenshots.

`python/eval/capture_private.py` is a dev-only CLI. Nothing in the app imports it. It redacts emails, URL queries, and long digit runs, then appends to gitignored `python/eval/private/`. Do not commit that folder.

`python/models/fetch_models.py` downloads the pinned MiniLM int8 ONNX file and tokenizer into gitignored `resources/models/`. The manifest records the URL, SHA-256, size, and Apache-2.0 license. The script skips a file that already matches. Do not commit those weights. A dev-only fine-tune of that same MiniLM lives in `python/eval/finetune_embedder.py`. PyTorch and the export tools are in `python/requirements-dev.txt` and are not imported by the sidecar. The default manifest stays the public MiniLM file. `python/models/finetuned-pin.json` holds a local sha and a null URL for a later host.

`python/embedder.py` loads that model with onnxruntime and tokenizers. Vectors are mean-pooled and L2-normalized. Text longer than the MiniLM window is split into chunks and averaged, not truncated to the first window. Text and vectors are not logged, stored, or sent. `python3 python/embedder.py` prints a latency and RSS summary for a 32-string batch.

`python/session_profile.py` embeds the sanitized subject, todos, and up to 12 expansions once per context, and embeds the reviewed distraction list in `python/prototypes.json` once. Both stay in a small in-memory cache. `python3 python/session_profile.py` prints topic and distraction cosines for three probes, numbers only.

`python/classifier.py` runs that cascade. `python/scorer.py` scores each monitor, sets aside an allowed app that is not clearly study, and commits on task or off task from `python/thresholds.json`. A title, URL, or tab strip that names an app on the user's allowed list is weighted like other chrome when the page has other text, so it adds less off-task evidence and no on-task evidence. The sidecar also reads the focused app name on Windows and macOS and applies that same rule when the name matches the list, including when OCR text is sparse. The name is not logged or stored. A screen that is only that app can still be off task. The list is empty until the user adds to it in Settings, and it stays on this computer. Those thresholds are the tune-split Pareto point at 93 of 230 rows committed and 92 of those correct. That point is kept only when commit accuracy and off-task precision stay at or above 95%, on-task called off-task stays at or under 2%, and injection flips stay at 0. Everything else goes to the head. An off-task prototype commit is kept only when the head's off-task probability clears the same bar. Domain names nudge only an ambiguous prototype score. YouTube, Reddit, GitHub, Wikipedia, and Pinterest are mixed and do not decide. `python3 python/eval/run_eval.py --gate` scores the held-out split with the head and compares it to `python/eval/baseline.json`. `python3 python/eval/score_cascade.py` prints the v2 test split, the old messy set, and the realistic held-out set. A bookmark line or a short sidebar is down-weighted so it cannot outvote the page. A tab line that also contains the session todo is weighted lower still, from the words on the line, and a video title or a sentence stays at full weight. That down-weight stays: without it, adding the realistic rows dropped v2 tune accuracy by more than a point, so the fit fell back to v2 only. The screen is still one score. The head also sees the whole screen's text length, the share of short lines, one mean embedding of the screen, and a pool of the page-block embeddings. Chrome is left out of that pool when the screen also has page text. An abstaining screen can still commit on task when one block is closer to the session than to a distraction and the head's on-task probability is at least 0.45. Extra synthetic train screens vary the main pane and draw tabs without using the label. A separate family holdout, with subjects that never appear in training, is scored only after the head is chosen. The prototype distraction floor is 0.46, chosen on the train templates so a chat the prototype is unsure about is not committed off task. `python3 python/eval/score_split.py` prints the scorer-only test line. `python3 python/eval/calibrate.py` repeats the tune sweep and does not read the test split.

```bash
python3 python/eval/run_eval.py --fallback-only
python3 python/eval/run_eval.py --gate
```

The report prints accuracy, a confusion matrix, per-category accuracy, prompt-injection resistance, fallback rate, and latency (mean, p50, p95, max). `--out` writes the same numbers as JSON.

`python3 python/eval/bench_resources.py` soaks synthetic screens (no desktop capture) for a simulated 30 minutes at a 15 second interval and prints timings, RSS, and CPU. It does not edit `baseline.json`. A longer run is `--minutes 120 --interval-seconds 60`. Add `--pause-ms` only when the wait should be real.

Packaging stays on Electron Forge (`forge.config.ts`). This phase does not switch to electron-builder.

## Not in this phase

Left for later, on purpose:

- Server-side coins and streaks. The client scores a session locally and does not change coins or streak when no checks were recorded. Persisting streak from local days belongs in the API, not in this app.
- Direct DynamoDB access with static IAM keys from `.env`. The client sends user id, coins, and streak. A later phase should move that behind API Gateway + Lambda and a Cognito authorizer.
- Bundled Python (`python/dist` via PyInstaller), signed/notarized installers, and making sure `.env` cannot be packed into the app
- Privacy-policy link, delete-account, and crash reporting that cannot include screen content
