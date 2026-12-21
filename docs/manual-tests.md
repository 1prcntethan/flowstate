# Manual tests

Ethan runs these on a machine with the app. Each section matches one phase 3.5 pull request. CI does not replace them.

## C1 dataset v2

```bash
python3 python/eval/run_eval.py --fallback-only
```

The report is the embedding cascade on dataset v2. Screen text is not printed.

## Soak and resource numbers

The soak draws synthetic screens. It does not read the real desktop. The printed line is `soak` with timings, RSS, CPU, label counts, and target flags. It must not contain screen text. The soak does not edit `baseline.json`.

On macOS or Linux, from the repo folder, after the MiniLM files are fetched:

```bash
python3 python/eval/bench_resources.py
```

That stands in for 30 minutes of checks at a 15 second interval (120 checks) and does not wait between them.

On a Windows PC, from the repo folder in PowerShell or Command Prompt:

```bat
python python/eval/bench_resources.py
```

A longer simulated run, two hours at one check a minute, still without waiting:

```bat
python python/eval/bench_resources.py --minutes 120 --interval-seconds 60
```

To wait the full interval on that PC (this one takes about two hours of real time):

```bat
python python/eval/bench_resources.py --minutes 120 --interval-seconds 60 --pause-ms 60000
```

The live app still draws 60–150 seconds when a session does not pass its own interval. CPU on this report is the check work divided by the simulated session when `--pause-ms` is 0, and divided by the real elapsed time when a pause is set. macOS and Linux include Tesseract's CPU. Windows reports this process only. RSS is the sidecar process. The V1 bars are embed plus score p95 at most 150 ms, whole check p95 at most 8 s, RSS at most 400 MB, average CPU at most 15%, and RSS growth at most 10%.

On the Linux box used for this change, the default command finished 120 checks in about 6 seconds of wall time (30 full checks and 90 cache hits). Embed plus score p95 was 7.0 ms, whole check p95 was 211 ms, peak RSS was 145 MB, RSS moved from 142 MB to 145 MB (about 2%), and average CPU against the simulated 30 minutes was 0.7%. All five resource bars passed. That growth is across those 120 checks, not a two-hour wait. `baseline.json` was not changed.

## Check timing

The gap between on-task checks follows the planned session length, unless the session passes its own range. 30 minutes or less draws 40 to 80 seconds. 31 to 59 minutes, including the 45 minute preset, draws 50 to 115 seconds. 60 minutes or longer draws 60 to 150 seconds. Break overtime uses that same range. A check that is still running causes the next tick to be skipped, and that skip is not added to the capture list. A check that does not finish within 20 seconds is recorded as ambiguous. Two checks cannot run at once.

1. Start a tracked session of 25 or 30 minutes. The first capture appears between 40 and 80 seconds, and the next gap stays in that range.
2. Start a tracked session of 45 minutes. Captures arrive 50 to 115 seconds apart.
3. Start a tracked session of 60 or 90 minutes. Captures arrive 60 to 150 seconds apart.
4. If a check is slow, the sidecar log can say `classify_busy` or the app log can say `check_skipped`. The capture list does not gain a row for that skip.
5. A check that cannot finish stays ambiguous. It is not marked off task.

## Session start and end

Starting a session sends the subject, the todos, and the allowed list to the checker on this computer. Ending the session drops that snapshot and the unchanged-screen cache. The lists are not written to a log. There is no text-model topic expansion.

1. Start a tracked session. The sidecar log has `session_start` with `expansion` `off`. The line has no subject, todo, or app name.
2. Leave the screen still so a check is cached, then end the session and start another. The first check of the new session is a full check, not a reused label from the previous one.
3. Change the allowed list in Settings during a session. The next check still uses the new list. Ending the session drops it.

## Checker status

The session shows the last check as one tag: On task, Off task, or Ambiguous, plus Embedding, Head, Cached, or Reduced. Under that tag, a debug line shows OCR word and block counts, the closed classifier reason, the source, and whether the capture looked blank. A banner says reduced accuracy when the embedding model is missing, its hash does not match, or a check used the fallback path. The banner and the capture list show those words only. They do not quote the screen.

1. Start a tracked session with the model installed. After a check, the tag under the timer reads On task, Off task, or Ambiguous, plus Embedding, Head, or Cached. The capture row uses the same words, plus the debug line.
2. Leave the screen still. The next checks can read Cached.
3. Move `resources/models` aside and restart. A banner says the embedding model is missing and checks stay ambiguous. Put the folder back. A file whose hash does not match shows the hash banner instead.
4. With the model in place, a check that cannot score (the capture service returns the fallback) shows Reduced and a banner that the check used the fallback path. That label is ambiguous. The debug line shows OCR counts and the classifier reason. A blank Mac capture, which happens when Screen Recording is off, reports Capture looks blank and 0 OCR words.

## CI eval gate and repo guards

The Ubuntu Python job runs `python python/eval/run_eval.py --gate` after the head is trained, and `python python/eval/repo_guard.py` before that. The gate scores the held-out v2 split and exits non-zero when accuracy drops more than 2 points, false off-task rises more than 1 point, embedding resolution drops more than 10 points, an injection flips, or the dataset fails validation. The guard exits non-zero when git tracks a file under `python/eval/private/`, `python/eval/out/`, `resources/models/`, or `resources/ollama/`, or a file ending in `.onnx`, `.gguf`, `.safetensors`, `.private.jsonl`, or a `.bin` larger than 5 MB. It prints paths only.

1. `python3 python/eval/repo_guard.py` prints `repo_guard: pass`.
2. `python3 python/eval/run_eval.py --gate` prints `gate: pass` and does not print screen text.
3. The unit tests cover a worsened gate and a tracked weight file. Do not push a branch that adds a weight file to watch CI go red.

## C2 eval harness

```bash
python3 python/eval/run_eval.py --fallback-only --split test
python3 python/eval/run_eval.py --gate
```

`--gate` scores only the held-out test split with the prototype scorer and the trained head, and no text LLM. A row both stages leave open is ambiguous. It exits non-zero if accuracy drops more than 2 points, the false off-task rate rises more than 1 point, embedding resolution drops more than 10 points, or injection flips get worse than `python/eval/baseline.json`.

## C3 private dataset CLI

This command is off unless you run it. It is not part of the app.

```bash
python3 python/eval/capture_private.py --label on_task --subject "Linear Algebra" --todo "eigenvectors worksheet" --ocr-file some-local-notes.txt
```

Confirm the new line is only under `python/eval/private/` and `git status` does not show it. To capture the live screen, omit `--ocr-file` on your machine. The printed line has a character count, not the OCR text. Each monitor is captured on its own and labeled `[monitor N]` in the redacted line.

## C4 per-monitor OCR blocks

Capture still skips the virtual desktop. Each real monitor is its own image. OCR words are grouped into blocks, and the sidecar log for an `ocr` event has `blocks` and `words` counts only.

On a machine with two displays, start a session and confirm the Python log line looks like `{"event":"ocr","blocks":N,"words":M}` and does not contain screen text. Classification is unchanged in this step, so a YouTube page still falls through to the keyword fallback.

## C5 model asset pipeline

```bash
rm -rf resources/models
python3 python/models/fetch_models.py
python3 python/models/fetch_models.py
```

The first run prints `"status":"fetched"` for `model_quantized.onnx` (22,972,370 bytes) and `tokenizer.json` (711,661 bytes). The second run prints `"status":"skipped"` for both. `git status` must not list `resources/models/`. A corrupted file should be deleted and the script run again; a hash mismatch prints `{"event":"model_fetch_failed","error":"checksum_mismatch"}` and leaves no partial file.

## C6 MiniLM embedder

Fetch the weights first (C5), then:

```bash
python3 python/embedder.py
```

The line is `embed_bench` with `median_ms`, `p95_ms`, and `rss_mb` only. It must not contain the phrase being embedded. The V1 budget is embed plus score at or under 150 ms p95. Scoring is not in this step. On the 4-core machine used for C6, 32 strings of 46 tokens measured median 55 ms, p95 62 ms, and process RSS 165 MB. `rss_mb` is this process after the model is loaded, not the full sidecar.

## C7 prototypes and session profile

```bash
python3 python/session_profile.py
```

The line is `profile_probe` with three rows of `t` and `d` only. Row 0 is "eigenvalue problem set for the exam", row 1 is "Valorant ranked queue agent select", and row 2 is "Netflix continue watching", against subject "Linear algebra" and todo "eigenvalue worksheet". The output must not contain those phrases. Row 0 should have the higher `t`. Rows 1 and 2 should have the higher `d`. Measured on the C7 machine: row 0 `t` 0.650 `d` 0.180, row 1 `t` 0.203 `d` 0.993, row 2 `t` 0.113 `d` 0.994. Rows 1 and 2 use the prototype wording, so `d` near 1 is expected.

## C8 scorer

C8 committed placeholder thresholds (`calibrated` false). C9 replaced that file from the tune split. The test split was not used to fit either version.

```bash
python3 python/eval/score_split.py
```

The line is `score_eval` with accuracy, on-task recall, off-task precision, false off-task rate, injection flips, embedding resolution, embedding accuracy, and embed-plus-score median and p95. It also lists five sample ids with a label only: `study-coding-001`, `off-streaming-001`, `ambiguous-desktop-001`, `on-educational-video-001`, and `allowed-only-001`. The line must not contain screen text. The V1 embed-plus-score budget is 150 ms p95.

## C9 threshold calibration

`python/thresholds.json` is the tune-split Pareto point at 93 of 230 rows committed and 92 of those correct. A point is legal only when commit accuracy is at least 95%, off-task precision is at least 95%, on-task called off-task is at or under 2%, and injection flips are 0. That point is kept only when it is legal. A higher-resolution legal point is not substituted. The test split is not used to pick the values. Abstentions are the share that would go to the text LLM.

```bash
python3 python/eval/calibrate.py
python3 python/eval/score_split.py
```

The first command prints `calibrate` for the tune split, including a Pareto list of resolution against commit accuracy. The second prints `score_eval` for the held-out test split, including embed-plus-score p95, the LLM share, and an upper bound on whole-check p95. That bound adds the 5 second text-LLM client timeout when more than 5% of checks abstain. It is not a measured LLM time, and it does not include OCR. Neither line contains screen text. Do not edit the thresholds to chase the test numbers.

## Randomized check interval

Screen checks and break-overtime checks each wait for a new draw from the session-length range: 40 to 80 seconds at 30 minutes or less, 50 to 115 seconds at 31 to 59 minutes, and 60 to 150 seconds at 60 minutes or longer. The gap is not 10 seconds, and two gaps in a row do not have to match. The model-ready line can still refresh about every 10 seconds. The draw is not printed.

1. Start a tracked 60 minute session. Wait 30 seconds. The capture list should still be empty.
2. Keep waiting. The first capture should appear sometime between 60 and 150 seconds, not on a 10 second mark.
3. Note the gap to the next capture. It should also fall between 60 and 150 seconds, and it does not have to equal the first gap.
4. Take a break with a limit. During the allotted break, no new capture is added. After the limit, the next row is an ambiguous break-overtime check, again 60 to 150 seconds later, and the one after that uses a new gap. A 45 minute session uses 50 to 115 seconds for that overtime gap. A session of 30 minutes or less uses 40 to 80 seconds.

## C10 cascade

Keyword matching is gone. A confident embedding is the check. An uncertain embedding asks the local text model. If that model is down or returns nothing usable, the check is ambiguous and the reason is `undecided`. The capture list shows the majority of the last 3 screen checks. One opposite check does not change the row. The reason never contains screen text.

1. With the embedding weights present, start a tracked session on an obvious study screen. The log line is `classified` with `source` `embedding` or `head`. It must not contain screen text.
2. Open a clearly off-task page. After a check, the capture can stay on the previous label until two of the last three raw checks agree.
3. A desktop the prototype does not commit can show `source` `head`, or stay ambiguous when the head is not confident.
4. `python3 python/eval/run_eval.py --gate` prints `gate: pass` and does not print screen text.

## Embedding head

After `python3 python/models/fetch_models.py`, `python3 python/eval/train_head.py` writes gitignored weights. `python3 python/eval/score_cascade.py` prints the held-out v2 split and the messy set. The JSON has counts and labels, not screen text. `git status` must not show `cascade_head.json` or anything under `resources/models/`.

1. Start a tracked session on an obvious study screen. A confident check logs `source` `embedding`. An uncertain study screen can log `source` `head`. The line must not contain screen text.
2. Open a game or a store. The check can be `head` or `embedding`, with reason `head` or `embedding match`, never a sentence from the page.
3. A nearly empty desktop stays ambiguous. A page that is not English stays ambiguous.
4. `python3 python/eval/run_eval.py --gate` prints `gate: pass`.

## Unchanged screen

Leave the picture still, and move the pointer once in a while so the AFK prompt does not take over. The next check reuses the last label and the sidecar log says `stage` `cache`. OCR, the embedding, and the head do not run for that check. The log has no fingerprint and no screen text. After three reused checks in a row, the next check is a full one even if nothing moved. An away check is not a reused label; that path is under AFK.

1. Start a tracked session on a study screen and wait for one capture. That one is a full check.
2. Leave the picture still. The next three captures keep that label, and each sidecar line is `classified` with `stage` `cache`.
3. Leave the picture still for one more capture. That one is a full check, so `stage` is not `cache`.
4. `python3 python/eval/bench_shortcut.py` prints `saved_cpu_ms` and does not print screen text.

## AFK

The old idle rule, off task at 120 seconds, is gone. After 5 minutes with no keyboard or mouse, Still studying? is shown. Answering within 60 seconds continues the session. No answer makes every later check off task until the keyboard or mouse is used again. Those away checks do not call the sidecar, so a cached screen label is not reused. The capture text is `Away`.

1. Start a tracked session and keep using the computer. No prompt appears.
2. Stop keyboard and mouse input. Just before 5 minutes, checks are still normal screen checks.
3. At 5 minutes, Still studying? is on screen. Click Still studying before 60 seconds. The prompt closes and the next check is a normal screen check.
4. Stop input again. Let the prompt sit for 60 seconds without clicking. It closes. The next checks say `Away`, the label is off task, and the sidecar does not log a new `classified` line for them.
5. Move the mouse. The following check is a normal screen check again, not `Away`.

## Messy screens

Real screens mix the task with tab titles, a long bookmarks bar, and sidebars. `python/eval/dataset_realistic.json` is OCR of seeded pages. The main pane is article text, problems, code, or a feed, not a sentence that describes the label. Test templates never appear in training. A separate unseen split holds out whole subjects. Screenshots are not stored. A bot check, login wall, or error page is thrown out and rendered again from the bundled text.

1. On a machine that will regenerate the file, `pip install -r python/requirements-dev.txt` and `python3 -m playwright install chromium`. Then `python3 python/eval/gen_screens/generate.py`. The log is counts only. `git status` shows no new png.
2. `python3 python/eval/train_head.py` fits the realistic train templates together with the dataset v2 tune split and extra synthetic main-pane screens. It does not read the realistic test templates, the unseen-subject split, the v2 test split, `dataset_messy.json`, or the family holdout. Each realistic label gets an equal share of the realistic loss. L2 and that share are chosen by leaving each train template out. The threshold is chosen afterward on the full tune split, and v2 tune accuracy must stay within four points of a v2-only fit. Off-task commits use a higher probability bar. A tab line that also names the session todo is weighted at 0.10. A bookmark strip stays at 0.25. A sentence and a video title stay at 1. The same weights are on the live OCR blocks and on the text the classifier reads back. The log is counts only.
3. `python3 python/eval/score_cascade.py` prints v2 test, the old messy set, the realistic held-out set, the unseen-subject split, and a family holdout. The family holdout uses template families and subjects that training never sees. The JSON has rates and durations, not screen text. v2 can sit a little under the previous test accuracy and still pass the gate. Do not retune on any of those printed splits. An ambiguous chat stays ambiguous. A study page the head is only partly sure about can still be on task when one block matches the session.
4. Start a tracked session on a study page that also has a long bookmarks bar. The check still gets a label. Open a game or a store that has a tab named after the subject. The label is off task or ambiguous. The sidecar line has no screen text.

## Fine-tuned MiniLM

The app still downloads the public MiniLM int8 file. Training uses a separate CPU virtualenv and synthetic tune rows only.

1. `python3 -m venv /tmp/flowstate-train`, then install CPU torch (`pip install torch --index-url https://download.pytorch.org/whl/cpu`), `python/requirements-dev.txt`, and `python/requirements.txt` into that env. The sidecar and CI do not install that file.
2. `PYTHONPATH=python /tmp/flowstate-train/bin/python python/eval/finetune_embedder.py` fits the encoder on the tune split. The log is counts. It does not read the family holdout, the unseen-subject split, the realistic test templates, the v2 test split, or `dataset_messy.json`.
3. The int8 file is written under gitignored `resources/models/flowstate-eval/`. `git status` shows no onnx file. `python/models/manifest.json` still names the public MiniLM URL.
4. To score that file, set `FLOWSTATE_MODELS_DIR` to `resources/models/flowstate-eval` and run `python3 python/eval/train_head.py`, then `python3 python/eval/score_cascade.py` once. Do not retune on those printed splits. Unset `FLOWSTATE_MODELS_DIR` and run `python3 python/eval/train_head.py` again before starting the app, so the local head matches the MiniLM download.

## Foreground app

The checker reads the focused app on this computer and uses that name only for the current check. Windows uses the foreground process. macOS uses the frontmost app. Linux, a denied permission, or a failed lookup skips the name and classifies from the screen text. The sidecar log must not contain the app name, a window title, or screen text.

1. On Windows, add Discord in Settings. Start a tracked session and focus Discord with nothing about the session on screen. After a check, the capture can be off task. The sidecar line has `classified` and no app name.
2. Keep Discord on the list. Focus a study page for the session subject while Discord is not the only thing on screen. The check is on task or ambiguous. It is not off task only because Discord is allowed.
3. On an Apple Silicon Mac, repeat those two checks with Spotify or Notion. If macOS asks for automation or accessibility permission and the lookup fails, the check still finishes and stays ambiguous when the screen text is sparse.
4. Remove the app from the allowed list. The next check no longer treats that focused app as allowed chrome.

## Allowed apps

The list is edited in Settings and stored on this computer. It starts empty. A title, URL, or tab strip that names an entry counts less toward off task when the page is about the session. A screen that is only that app, with nothing about the session, can still be off task. A mention of the name inside the page does not change that page's weight.

1. In Settings, add Discord and Spotify. Remove one, add it again, and add a duplicate. The chips show each name once. Quit and reopen. The list is still there.
2. Start a tracked session on a study page that also has a music or chat window titled with one of those names. The check is on task or ambiguous. It is not off task only because that window is open.
3. Switch to a screen that is only that app and is not about the session subjects or todos. The check can be off task.
4. During the session, add or remove an entry in Settings. The next check uses the new list. The sidecar line has no screen text and does not quote the list.

## No text model

Ollama is not part of the app. A machine with no Ollama install still classifies. The only model download is MiniLM, about 24 MB: `model_quantized.onnx` (22,972,370 bytes) and `tokenizer.json` (711,661 bytes).

1. On a machine where `ollama` is not on `PATH` and `resources/ollama` does not exist, install Flowstate and start it. The app opens without a model-download banner for a text model.
2. Run `python3 python/models/fetch_models.py` if `resources/models/` is empty. The log names those two files and no other download.
3. Start a tracked session on a study screen, then on a game or a store. Captures still get on-task, off-task, or ambiguous labels. The sidecar log `source` is `embedding`, `head`, or `fallback`. It is never `ollama`, and the line has no screen text.

## Accuracy floor

The head pools the page blocks and leaves chrome out when the page has its own text. An off-task prototype commit stays off task only when the head's off-task probability clears the trained bar. Otherwise the check is ambiguous. An abstaining study screen can commit on task when one block matches the session. `python/eval/baseline.json` is the held-out v2 floor after that head. The realistic test split, the unseen-subject split, the messy set, and the family holdout are scored only after the head is frozen.

1. `python3 python/eval/train_head.py` prints a legal fit. The log is counts only. `git status` shows no `cascade_head.json`.
2. `python3 python/eval/score_cascade.py` prints the five suites. Realistic and unseen accuracy are at least 90%, on-task recall on those two splits is at least 90%, and no ambiguous screen is called off task. The JSON has no screen text.
3. `python3 python/eval/run_eval.py --gate` passes against `python/eval/baseline.json`.
4. Start a tracked session on a study page, then on a chat that is not about the session. The chat is on task or ambiguous, not off task. The sidecar line has no screen text.

## History

History reads the same saved sessions as the dashboard. It shows the date and time, subject, duration, focus score and grade, and coins. Subject pills filter the list, and the summary counts only the sessions in that filter. Collection stays hidden.

1. Open History from the bottom bar. With no saved sessions, the page says there are no sessions yet. The summary shows 0 sessions, 0h 0m, and 0% focus.
2. Finish a tracked session, then open History. The new session is in the list with its subject, duration, grade, and coins. The summary matches that session.
3. Finish a session on a different subject. The subject pills include All and each subject. Choosing one subject hides the other sessions and updates the summary.
4. Use the bottom bar to move between Dashboard, History, Squads, and Settings. The current tab is highlighted. Collection is not in the bar. The page does not show screen text or an app name.

## Phase 4 core API

This pull request adds the backend only. The desktop app still uses the existing local session store. Do not deploy from a machine that would print secrets into the repo.

1. `cd backend && npm ci && npm run typecheck && npm test`. The tests cover missing JWT `sub`, username rules, todo caps, session day and week rollover, and rejection of screenshot, OCR, and focused-app fields.
2. `sam validate --template backend/template.yaml --region us-west-1` succeeds. `backend/template.yaml` defines the `dev`/`prod` stage, the Cognito user pool and public desktop client, the HTTP API JWT authorizer, and the five on-demand encrypted tables.
3. On a Mac, follow `backend/README.md`: `sam build && sam deploy --guided` in `us-west-1`. The stack outputs include `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `Region`, and the table names.
4. In the AWS Console, region `us-west-1`, confirm the user pool signs in with email, the app client has no secret, every API route uses the JWT authorizer, and each table has encryption enabled. A profile or session item must not contain an email, screenshot, OCR text, or focused app name.

## Phase 4 social API

This pull request adds follows, public profiles, the following leaderboard, and study squads. The desktop app is still unwired.

1. `cd backend && npm ci && npm run typecheck && npm test`. The social tests cover missing JWT `sub`, public profiles without email or todos, follow and unfollow idempotency, the 100-follow cap, leaderboard ranking with stale day and week keys zeroed, and squad create, join, full-squad `409`, the 10-squad cap, last-member cleanup, and non-member `403`.
2. `sam validate --template backend/template.yaml --region us-west-1` succeeds. The template includes the social routes and `BatchGetItem` permissions for leaderboard reads.
3. After deploy, `GET /users/{username}` returns public study stats only. Follow a second account, then `GET /leaderboard/following?todayKey=YYYY-MM-DD&weekKey=YYYY-Www` lists both users sorted by week minutes. Create a squad, join it from the second account, and open `GET /squads/{squadId}/leaderboard`. A non-member gets `403`.
4. In the AWS Console, confirm the new Lambda functions exist, `flowstate-follows-dev` has `followeeId-index`, and `flowstate-groups-dev` has `userId-index` and `inviteCode-index`. Social responses and table items must not contain email, todos, screenshots, OCR text, or focused app names.

## Phase 4 client swap

This pull request points the desktop app at the HTTPS API. The Leaderboard tab stays disabled.

1. Copy `.env.example` to `.env` and fill `FLOWSTATE_API_URL`, `FLOWSTATE_COGNITO_USER_POOL_ID`, and `FLOWSTATE_COGNITO_CLIENT_ID` from the stack outputs. Confirm `.env` has no AWS access key.
2. `npm test` covers token refresh, Bearer headers, the single 401 retry, session privacy allowlisting, and local `todayKey` / `weekKey` formatting.
3. Start the app, sign in, and finish profile setup with a username and subjects. Dashboard and History should load without asking the renderer for a user id. Finish a tracked session and confirm coins update and the session appears in History.
4. Leave the app signed in past the id-token lifetime, or wait until the token is near expiry, then open Dashboard. The request should refresh and succeed. Sign out, then confirm a stale session asks you to sign in again.

## Phase 4 leaderboard UI

This pull request opens the Leaderboard tab for following, public profiles, and study squads. Collection stays hidden. Public screens show study stats and `@username` only.

1. Sign in with an account that has no public username. Open Leaderboard. The claim card asks for `@username` and shows the 3–20 character helper. A reserved name or a name that is already taken shows that error. After a successful claim, Settings shows the same `@username`.
2. On Following, look up a second account. The public card shows `@username`, streak, today's focus time, this week's focus time, and follower/following counts. Follow, then confirm the ranked list includes that person with a Studied today mark when they have minutes today. Your own row has a You pill. Unfollow and refresh. With nobody followed, the empty state appears. The card and list must not show an email, todos, screen text, or an app name.
3. Open Study Squads. Create a squad, copy the invite code, and confirm the button says Copied. Join from a second account with that code. The header shows the squad name and `N / 20`. Leave uses a two-step confirm. The ranked squad list highlights You.
4. Clear `.env` or stop the network and open Leaderboard. The page shows a clear not-configured or offline message. Collection is still absent from the bottom bar.

## Phase 4.5 shell and dashboard

This pull request locks the app shell, renames the Leaderboard tab to Squads, and replaces dashboard placeholders with a live streak and a monthly heatmap. Collection stays hidden.

1. Sign in and switch Dashboard, History, Squads, and Settings. The bottom bar stays put, each tab is the same pill size, and the page does not jump when a scrollbar appears. Collection is not in the bar.
2. Open Dashboard before sessions finish loading. Stat cards, the heatmap, and recent sessions show fixed-height shimmer placeholders, then the real cards. There is no Weekly Leaderboard and no Gacha card.
3. On Dashboard, the top-left streak matches consecutive local study days from saved sessions, including a streak that still counts if the last session was yesterday. View Details on the focus and stat cards opens History.
4. Hover a heatmap day. The tooltip shows the date, minutes studied, and session count. Days with more minutes are a stronger pink. Turn on reduced motion and confirm the skeleton shimmer stops.

## Phase 4.5 history analytics

This pull request adds a 7D / 30D / All window, summary cards, daily trend charts, and a subject donut to History. Collection stays hidden.

1. Open History. The window defaults to 30D. Switch to 7D and All. The summary hours, average grade, average focus, and streak update for that window. Streak is the current consecutive study-day count.
2. With at least two study days in the window, hover the Study Time, Focus %, and Grade trend points. Each tooltip shows the date and exact value. With fewer than two study days, the chart shows the empty trend message.
3. Hover a subject slice or legend row. The center readout and tooltip show that subject's time and share. A session with two subjects splits its minutes. A session with no subject appears as Untagged.
4. The session list under the charts still shows date, duration, focus %, grade, and subject pills. Switching to History shows fixed-height shimmer placeholders before the cards, charts, and list appear.

## Phase 4.5 squads and friends

This pull request makes Squads the default social page, adds a Friends view, and shows 7-day consistency, trend lines, and subject mix from privacy-safe 14-day rollups. Collection stays hidden.

1. Open Squads. The page title is Squads and the toggle defaults to Squads, then Friends. Create a squad, copy the invite code, and confirm Copied. Join from a second account. Leave still uses a two-step confirm. A missing username still shows the claim card.
2. After both accounts finish a session with a subject tag, the squad summary shows study hours, average grade, and active members. Switch 7D and 14D. The 7-day grid marks who studied each day and shows each member's streak. Hover a trend point for the date and hours or grade. The subject donut uses the combined user-entered subject tags.
3. Open Friends. Look up `@username`, follow, and confirm the public card and friend cards show streak, today/week hours, average grade, and recent subject pills. Unfollow and refresh. Cards and squad screens must not show screenshots, OCR text, or focused app names.
4. Open Squads or Friends before the lists load, and switch the toggle. Each async section keeps a fixed-height shimmer so the page does not jump.

## Phase 4.5 settings and avatars

This pull request redesigns Settings subjects and allowed apps, and adds a private circular profile photo. Collection stays hidden. Public screens still show `@username`, subjects, and aggregate stats only.

1. Re-run `cd backend && sam build && sam deploy` on your Mac so the stack creates the encrypted avatars bucket and the `/me/avatar-upload-url`, `/me/avatar/confirm`, and `/me/avatar` routes. Confirm the bucket blocks public access.
2. Open Settings. Profile shows a circular photo or initials, Change photo, and Remove when a photo is set. Study subjects and Allowed apps and sites sit in cards with a count, helper text, a single add row, wrap-friendly pills, and a visible ×. Allowed apps helper says the list can be edited anytime, including mid-session. Empty add and duplicate add show an inline error. Allowed apps still show shimmer pills on first load.
3. Choose a JPG, PNG, WebP, or GIF. The crop modal opens with a circular mask, drag-to-pan, zoom from 1× to 3×, Reset, Cancel, and Save avatar. Save uploads a 256×256 WebP under 100 KB and the new photo appears in Settings and the top bar. Remove returns to initials.
4. Open Squads and Friends. Member rows and friend cards show the circular photo or initials. Cards must not show screenshots, OCR text, focused app names, or the raw S3 key.

## Visual polish



Cards on the dashboard, a past session, and the pre-session form use a faint cream fill and a soft border. Buttons and chips darken on hover instead of growing. The timer digits stay the same width. Off-task words are a light red. An ambiguous capture uses an amber dot.

1. Open the dashboard. Stat cards, the heatmap, and a recent session have a soft edge, not a bright cream outline. Hover Start session. It does not jump larger.
2. Open a new session. Hover a duration chip and the tracking toggle. They do not scale. Tab to Start. A pink ring shows.
3. Start a 25 minute tracked session. The countdown is cream, and the "remaining" label is readable. The checker line is a small pill. After an ambiguous check, that row's dot is amber, not green. An off-task row uses a light red dot.
4. Open Settings. The break choice sits in a pill track, and the selected choice is a filled pill. Turn on reduced motion in the OS. The checker dot and the end-session dialog do not animate.
