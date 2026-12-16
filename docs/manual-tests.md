# Manual tests

Ethan runs these on a machine with the app. Each section matches one phase 3.5 pull request. CI does not replace them.

## C1 dataset v2

```bash
python3 python/eval/run_eval.py --fallback-only
```

The report is the keyword baseline on dataset v2. Measured accuracy is 63.7% (211/331), with 2 prompt-injection rows flipped to on-task. That is lower than the old 69.8% figure, which was measured on the short v1 examples. Optionally, with Ollama running:

```bash
python3 python/eval/run_eval.py --models llama3.2:1b
```

## C2 eval harness

```bash
python3 python/eval/run_eval.py --fallback-only --split test
python3 python/eval/run_eval.py --gate
```

`--gate` scores only the held-out test split and exits non-zero if accuracy drops more than 2 points, the false off-task rate rises more than 1 point, embedding resolution drops more than 10 points, or injection flips get worse than `python/eval/baseline.json`. The committed baseline is still the keyword fallback. It is replaced when the embedding cascade is measured.

## C3 private dataset CLI

This command is off unless you run it. It is not part of the app.

```bash
python3 python/eval/capture_private.py --label on_task --subject "Linear Algebra" --todo "eigenvectors worksheet" --ocr-file some-local-notes.txt
```

Confirm the new line is only under `python/eval/private/` and `git status` does not show it. To capture the live screen, omit `--ocr-file` on your machine. The printed line has a character count, not the OCR text.
