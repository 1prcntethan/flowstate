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
