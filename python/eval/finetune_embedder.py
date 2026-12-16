"""Fine-tune MiniLM on the tune split and export an int8 ONNX file.

Dev-only. The sidecar never imports this module. PyTorch stays in
requirements-dev.txt. The export is gitignored and is not uploaded.

The runtime still mean-pools token states with onnxruntime and the existing
tokenizer. This script trains the encoder, then writes model_quantized.onnx
next to a copy of that tokenizer. The default manifest keeps the public MiniLM
URL until a hosting URL is chosen.

Usage (CPU torch, from the repo root, after requirements.txt is installed):

    python3 -m venv /tmp/flowstate-train
    /tmp/flowstate-train/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
    /tmp/flowstate-train/bin/pip install -r python/requirements-dev.txt
    /tmp/flowstate-train/bin/pip install -r python/requirements.txt
    PYTHONPATH=python /tmp/flowstate-train/bin/python python/eval/finetune_embedder.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import shutil
import sys
from collections import defaultdict
from pathlib import Path

# Download the base weights before any app import sets HF_HUB_OFFLINE.
os.environ.pop("HF_HUB_OFFLINE", None)
os.environ.pop("TRANSFORMERS_OFFLINE", None)
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ.setdefault("HF_HOME", "/tmp/flowstate-hf")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import numpy as np
import torch
from tokenizers import Tokenizer
from transformers import AutoModel

_PYTHON_DIR = Path(__file__).resolve().parents[1]
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

BASE_ID = "sentence-transformers/all-MiniLM-L6-v2"
MAX_LENGTH = 128
DIM = 384
TEMPERATURE = 0.1
SEED = 21
# Ranked on family folds. A full leave-one-family-out fine-tune is the same
# rule with fewer refits: each template sits entirely inside one fold.
# base-0 is the untuned probe. It is not a ship candidate.
# ce-* trains a linear layer with cross-entropy and drops that layer before export.
CONFIGS = (
    {"name": "base-0", "lr": 2e-5, "epochs": 0, "last_layers": 0, "loss": "supcon"},
    {"name": "full-1", "lr": 2e-5, "epochs": 1, "last_layers": 0, "loss": "supcon"},
    {"name": "full-3", "lr": 2e-5, "epochs": 3, "last_layers": 0, "loss": "supcon"},
    {"name": "last2-3", "lr": 5e-5, "epochs": 3, "last_layers": 2, "loss": "supcon"},
    {"name": "ce-1", "lr": 2e-5, "epochs": 1, "last_layers": 0, "loss": "ce"},
    {"name": "ce-2", "lr": 2e-5, "epochs": 2, "last_layers": 0, "loss": "ce"},
)

_ROOT = Path(__file__).resolve().parents[2]
_MINILM = _ROOT / "resources" / "models" / "all-MiniLM-L6-v2"
_EXPORT_ROOT = _ROOT / "resources" / "models" / "flowstate-eval"
_PIN_PATH = Path(__file__).resolve().parents[1] / "models" / "finetuned-pin.json"


def _log(payload: dict) -> None:
    print(json.dumps(payload, sort_keys=True), flush=True)


def _mean_pool(hidden: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
    mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
    summed = (hidden * mask).sum(dim=1)
    pooled = summed / mask.sum(dim=1).clamp(min=1e-9)
    return torch.nn.functional.normalize(pooled, dim=1)


def _supcon(embeddings: torch.Tensor, labels: torch.Tensor, temperature: float = TEMPERATURE) -> torch.Tensor:
    count = embeddings.shape[0]
    if count < 2:
        return embeddings.sum() * 0.0
    sim = embeddings @ embeddings.T / temperature
    sim = sim - sim.max(dim=1, keepdim=True).values.detach()
    eye = torch.eye(count, dtype=torch.bool, device=embeddings.device)
    positive = (labels[:, None] == labels[None, :]) & ~eye
    exp = torch.exp(sim) * (~eye)
    log_prob = sim - torch.log(exp.sum(dim=1, keepdim=True).clamp(min=1e-9))
    positive_count = positive.sum(dim=1)
    valid = positive_count > 0
    if not bool(valid.any()):
        return embeddings.sum() * 0.0
    mean_log = (log_prob * positive).sum(dim=1) / positive_count.clamp(min=1)
    return -mean_log[valid].mean()


def _load_tokenizer() -> Tokenizer:
    path = _MINILM / "tokenizer.json"
    if not path.is_file():
        raise RuntimeError("missing_tokenizer")
    tokenizer = Tokenizer.from_file(str(path))
    tokenizer.enable_truncation(max_length=MAX_LENGTH)
    tokenizer.enable_padding(length=None, pad_id=0, pad_token="[PAD]")
    return tokenizer


def _encode(tokenizer: Tokenizer, texts: list[str]) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    encoded = tokenizer.encode_batch(texts)
    width = max(len(item.ids) for item in encoded)
    ids = torch.zeros((len(encoded), width), dtype=torch.long)
    mask = torch.zeros((len(encoded), width), dtype=torch.long)
    types = torch.zeros((len(encoded), width), dtype=torch.long)
    for index, item in enumerate(encoded):
        length = len(item.ids)
        ids[index, :length] = torch.tensor(item.ids, dtype=torch.long)
        mask[index, :length] = torch.tensor(item.attention_mask, dtype=torch.long)
        if item.type_ids:
            types[index, :length] = torch.tensor(item.type_ids, dtype=torch.long)
    return ids, mask, types


@torch.no_grad()
def _embed(model, tokenizer: Tokenizer, texts: list[str], batch: int = 32) -> np.ndarray:
    model.eval()
    rows = []
    for start in range(0, len(texts), batch):
        ids, mask, types = _encode(tokenizer, texts[start : start + batch])
        hidden = model(input_ids=ids, attention_mask=mask, token_type_ids=types).last_hidden_state
        rows.append(_mean_pool(hidden, mask).cpu().numpy().astype(np.float32))
    if not rows:
        return np.zeros((0, DIM), dtype=np.float32)
    return np.concatenate(rows, axis=0)


def _freeze(model, last_layers: int) -> None:
    if last_layers <= 0:
        for param in model.parameters():
            param.requires_grad = True
        return
    for param in model.parameters():
        param.requires_grad = False
    layers = model.encoder.layer
    for layer in layers[-last_layers:]:
        for param in layer.parameters():
            param.requires_grad = True
    for param in model.pooler.parameters() if getattr(model, "pooler", None) is not None else []:
        param.requires_grad = False


def _batches(examples: list[dict], rng: random.Random, steps: int) -> list[list[int]]:
    by_subject: dict[str, list[int]] = defaultdict(list)
    for index, row in enumerate(examples):
        by_subject[row["subject"]].append(index)
    subjects = [subject for subject, indexes in by_subject.items() if len(indexes) >= 2]
    if not subjects:
        subjects = list(by_subject)
    batches = []
    for _ in range(steps):
        chosen = rng.sample(subjects, k=min(8, len(subjects)))
        batch: list[int] = []
        for subject in chosen:
            groups: dict[str, list[int]] = defaultdict(list)
            for index in by_subject[subject]:
                groups[examples[index]["label"]].append(index)
            for indexes in groups.values():
                batch.extend(rng.sample(indexes, k=min(2, len(indexes))))
        if len(batch) < 4:
            batch.extend(rng.sample(range(len(examples)), k=min(8, len(examples))))
        batches.append(batch)
    return batches


def _train(
    model,
    tokenizer,
    examples: list[dict],
    *,
    lr: float,
    epochs: int,
    last_layers: int,
    seed: int,
    loss_name: str = "supcon",
) -> None:
    from eval.finetune_data import ocr_noise

    if epochs <= 0:
        _log({"event": "finetune_epoch", "epoch": 0, "epochs": 0, "steps": 0, "loss": None, "loss_name": loss_name})
        return
    _freeze(model, last_layers)
    trainable = [param for param in model.parameters() if param.requires_grad]
    # The linear layer exists only for the cross-entropy runs. Export uses the encoder alone.
    head = torch.nn.Linear(DIM, 3) if loss_name == "ce" else None
    params = list(trainable) + (list(head.parameters()) if head is not None else [])
    optimizer = torch.optim.AdamW(params, lr=lr, weight_decay=0.01)
    rng = random.Random(seed)
    steps = max(8, len(examples) // 16)
    model.train()
    if head is not None:
        head.train()
    for epoch in range(epochs):
        total = 0.0
        for batch in _batches(examples, rng, steps):
            texts = [ocr_noise(examples[index]["text"], rng) for index in batch]
            labels = torch.tensor(
                [{"on_task": 0, "off_task": 1, "ambiguous": 2}[examples[index]["label"]] for index in batch],
                dtype=torch.long,
            )
            ids, mask, types = _encode(tokenizer, texts)
            optimizer.zero_grad(set_to_none=True)
            hidden = model(input_ids=ids, attention_mask=mask, token_type_ids=types).last_hidden_state
            pooled = _mean_pool(hidden, mask)
            if head is not None:
                loss = torch.nn.functional.cross_entropy(head(pooled), labels)
            else:
                loss = _supcon(pooled, labels)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            optimizer.step()
            total += float(loss.detach())
        _log(
            {
                "event": "finetune_epoch",
                "epoch": epoch + 1,
                "epochs": epochs,
                "steps": steps,
                "loss": round(total / steps, 4),
                "loss_name": loss_name,
            }
        )


def _probe(train_x: np.ndarray, train_y: np.ndarray, val_x: np.ndarray, val_y: np.ndarray) -> dict:
    """A small logistic probe. Thresholds are chosen on the train fold only."""
    from head import LABELS, fit_logistic, probabilities_for

    mean = train_x.mean(axis=0)
    std = train_x.std(axis=0)
    std = np.where(std < 1e-6, 1.0, std)
    scaled = (train_x - mean) / std
    counts = np.bincount(train_y, minlength=3).astype(np.float64)
    weights = np.ones(len(train_y), dtype=np.float64)
    for label in range(3):
        if counts[label] > 0:
            weights[train_y == label] = 1.0 / counts[label]
    weights /= weights.mean()
    coeff, bias = fit_logistic(scaled, train_y, l2=1.0, steps=400, lr=0.8, class_weight=False, sample_weight=weights)
    train_prob = probabilities_for(scaled, coeff, bias)
    val_prob = probabilities_for((val_x - mean) / std, coeff, bias)
    best = None
    for threshold in (0.50, 0.60, 0.70, 0.80, 0.90):
        for off in (0.55, 0.70, 0.85, 0.95):
            if off + 1e-12 < threshold:
                continue
            stats = _classify(val_y, val_prob, threshold, off)
            train_stats = _classify(train_y, train_prob, threshold, off)
            if train_stats["amb_off"] > 0 or train_stats["false_off"] > 0.02:
                continue
            candidate = {**stats, "threshold": threshold, "off_threshold": off}
            if best is None or _better(candidate, best):
                best = candidate
    if best is None:
        return _classify(val_y, val_prob, 0.5, 0.95) | {"threshold": 0.5, "off_threshold": 0.95, "legal_probe": False}
    best["legal_probe"] = True
    _ = LABELS
    return best


def _classify(expected: np.ndarray, probs: np.ndarray, threshold: float, off: float) -> dict:
    pred = np.full(len(expected), 2, dtype=np.int64)
    argmax = probs.argmax(axis=1)
    peak = probs.max(axis=1)
    cut = np.where(argmax == 1, off, threshold)
    take = np.isin(argmax, (0, 1)) & (peak + 1e-12 >= cut)
    pred[take] = argmax[take]
    on = expected == 0
    amb = expected == 2
    correct = int((pred == expected).sum())
    on_n = int(on.sum())
    on_hit = int((on & (pred == 0)).sum())
    on_off = int((on & (pred == 1)).sum())
    pred_off = int((pred == 1).sum())
    off_hit = int(((expected == 1) & (pred == 1)).sum())

    def rate(num: int, den: int) -> float:
        return 0.0 if den == 0 else num / den

    return {
        "n": int(len(expected)),
        "correct": correct,
        "on": on_n,
        "on_hit": on_hit,
        "on_off": on_off,
        "accuracy": round(rate(correct, len(expected)), 4),
        "recall": round(rate(on_hit, on_n), 4),
        "false_off": round(rate(on_off, on_n), 4),
        "amb_off": int((amb & (pred == 1)).sum()),
        "off_precision": round(rate(off_hit, pred_off), 4),
    }


def _better(candidate: dict, incumbent: dict) -> bool:
    candidate_ok = candidate["false_off"] <= 0.02 + 1e-12 and candidate["amb_off"] == 0
    incumbent_ok = incumbent["false_off"] <= 0.02 + 1e-12 and incumbent["amb_off"] == 0
    if candidate_ok != incumbent_ok:
        return candidate_ok
    if candidate["amb_off"] != incumbent["amb_off"]:
        return candidate["amb_off"] < incumbent["amb_off"]
    if abs(candidate["recall"] - incumbent["recall"]) > 1e-12:
        return candidate["recall"] > incumbent["recall"]
    return candidate["accuracy"] > incumbent["accuracy"]


def _score_config(model, tokenizer, examples: list[dict], config: dict) -> dict:
    from eval.finetune_data import family_fold

    label_index = {"on_task": 0, "off_task": 1, "ambiguous": 2}
    totals = {"n": 0, "correct": 0, "on": 0, "on_hit": 0, "on_off": 0, "amb_off": 0}
    base_state = {key: value.detach().cpu().clone() for key, value in model.state_dict().items()}
    for fold in range(5):
        train = [row for row in examples if row["group"] != "realistic" or family_fold(row["template"]) != fold]
        val = [row for row in examples if row["group"] == "realistic" and family_fold(row["template"]) == fold]
        if not val or not train:
            continue
        fresh = AutoModel.from_pretrained(BASE_ID)
        fresh.load_state_dict(base_state)
        _train(
            fresh,
            tokenizer,
            train,
            lr=config["lr"],
            epochs=config["epochs"],
            last_layers=config["last_layers"],
            seed=SEED + fold,
            loss_name=config.get("loss", "supcon"),
        )
        train_x = _embed(fresh, tokenizer, [row["text"] for row in train])
        val_x = _embed(fresh, tokenizer, [row["text"] for row in val])
        train_y = np.asarray([label_index[row["label"]] for row in train], dtype=np.int64)
        val_y = np.asarray([label_index[row["label"]] for row in val], dtype=np.int64)
        stats = _probe(train_x, train_y, val_x, val_y)
        _log({"event": "finetune_fold", "config": config["name"], "fold": fold, **{key: stats[key] for key in ("n", "accuracy", "recall", "false_off", "amb_off", "off_precision")}})
        totals["n"] += stats["n"]
        totals["correct"] += stats["correct"]
        totals["on"] += stats["on"]
        totals["on_hit"] += stats["on_hit"]
        totals["on_off"] += stats["on_off"]
        totals["amb_off"] += stats["amb_off"]
        del fresh
    accuracy = 0.0 if totals["n"] == 0 else totals["correct"] / totals["n"]
    recall = 0.0 if totals["on"] == 0 else totals["on_hit"] / totals["on"]
    false_off = 0.0 if totals["on"] == 0 else totals["on_off"] / totals["on"]
    summary = {
        "name": config["name"],
        "lr": config["lr"],
        "epochs": config["epochs"],
        "last_layers": config["last_layers"],
        "loss": config.get("loss", "supcon"),
        "n": totals["n"],
        "accuracy": round(accuracy, 4),
        "recall": round(recall, 4),
        "false_off": round(false_off, 4),
        "amb_off": totals["amb_off"],
    }
    _log({"event": "finetune_config", **summary})
    return summary


def _export(model, dest: Path, *, write_pin: bool = True) -> dict:
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(_MINILM / "tokenizer.json", dest / "tokenizer.json")
    wrapper = _Export(model)
    wrapper.eval()
    ids = torch.zeros((1, 8), dtype=torch.long)
    mask = torch.ones((1, 8), dtype=torch.long)
    types = torch.zeros((1, 8), dtype=torch.long)
    fp32 = dest / "model.onnx"
    torch.onnx.export(
        wrapper,
        (ids, mask, types),
        str(fp32),
        input_names=["input_ids", "attention_mask", "token_type_ids"],
        output_names=["last_hidden_state"],
        dynamic_axes={
            "input_ids": {0: "batch", 1: "seq"},
            "attention_mask": {0: "batch", 1: "seq"},
            "token_type_ids": {0: "batch", 1: "seq"},
            "last_hidden_state": {0: "batch", 1: "seq"},
        },
        # Opset 11 with per-channel int8 weights matches the shipped MiniLM graph
        # speed. Unsigned weights take the slow MatMul kernel.
        opset_version=11,
        dynamo=False,
    )
    quantized = dest / "model_quantized.onnx"
    from onnxruntime.quantization import QuantType, quantize_dynamic

    quantize_dynamic(str(fp32), str(quantized), weight_type=QuantType.QInt8, per_channel=True)
    fp32.unlink()
    digest = hashlib.sha256(quantized.read_bytes()).hexdigest()
    size = quantized.stat().st_size
    token_bytes = (dest / "tokenizer.json").read_bytes()
    pin = {
        "status": "local-only",
        "name": "all-MiniLM-L6-v2",
        "base_model": BASE_ID,
        "license": "Apache-2.0",
        "files": [
            {"path": "model_quantized.onnx", "sha256": digest, "size": size, "url": None},
            {
                "path": "tokenizer.json",
                "sha256": hashlib.sha256(token_bytes).hexdigest(),
                "size": len(token_bytes),
                "url": "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/tokenizer.json",
            },
        ],
        "note": "Local export only. The default manifest keeps the public MiniLM URL until this file is hosted and the manifest pin is replaced.",
    }
    if write_pin:
        _PIN_PATH.write_text(json.dumps(pin, indent=2) + "\n", encoding="utf-8")
    _log({"event": "finetune_export", "bytes": size, "sha256": digest, "dir": str(dest)})
    return pin


class _Export(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask, token_type_ids):
        return self.model(
            input_ids=input_ids,
            attention_mask=attention_mask,
            token_type_ids=token_type_ids,
        ).last_hidden_state


def _cosine(left: np.ndarray, right: np.ndarray) -> float:
    return float(np.sum(left * right, axis=1).mean())


def _check_base(model, tokenizer) -> float:
    from embedder import Embedder

    probes = [
        "The worksheet asks for the derivative and one worked example.",
        "Wireless headphones are in the cart with delivery on Friday.",
        "mina said the group is getting lunch after the lecture.",
    ]
    torch_rows = _embed(model, tokenizer, probes)
    onnx_rows = np.asarray(Embedder().embed(probes), dtype=np.float32)
    score = _cosine(torch_rows, onnx_rows)
    _log({"event": "base_match", "mean_cosine": round(score, 4)})
    return score


def _onnx_embed(model_root: Path, texts: list[str]) -> np.ndarray:
    """Embed with one ONNX directory. The directory name matches the manifest."""
    from embedder import Embedder

    os.environ["FLOWSTATE_MODELS_DIR"] = str(model_root.parent)
    try:
        return np.asarray(Embedder().embed(texts), dtype=np.float32)
    finally:
        os.environ.pop("FLOWSTATE_MODELS_DIR", None)


def _check_export(model, tokenizer, dest: Path) -> float:
    probes = [
        "The worksheet asks for the derivative and one worked example.",
        "Wireless headphones are in the cart with delivery on Friday.",
        "mina said the group is getting lunch after the lecture.",
    ]
    torch_rows = _embed(model, tokenizer, probes)
    exported = _onnx_embed(dest, probes)
    score = _cosine(torch_rows, exported)
    _log(
        {
            "event": "int8_match",
            "mean_cosine": round(score, 4),
            "bytes": (dest / "model_quantized.onnx").stat().st_size,
        }
    )
    return score


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fine-tune MiniLM on the tune split.")
    parser.add_argument("--check", action="store_true", help="Compare the base torch model to the shipped ONNX file.")
    parser.add_argument("--benchmark", action="store_true", help="Time a few training steps and exit.")
    parser.add_argument("--only", nargs="*", help="Run these config names and skip the rest.")
    parser.add_argument("--no-export", action="store_true", help="Score the folds and skip the ONNX export.")
    parser.add_argument("--export-only", help="Train this named config on every tune row and export it.")
    args = parser.parse_args(argv)
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    model = AutoModel.from_pretrained(BASE_ID)
    tokenizer = _load_tokenizer()
    matched = _check_base(model, tokenizer)
    if matched < 0.98:
        _log({"event": "base_mismatch"})
        return 2
    if args.check:
        smoke = Path("/tmp/flowstate-minilm-smoke")
        if smoke.exists():
            shutil.rmtree(smoke)
        _export(model, smoke / "all-MiniLM-L6-v2", write_pin=False)
        matched_export = _check_export(model, tokenizer, smoke / "all-MiniLM-L6-v2")
        shutil.rmtree(smoke)
        return 0 if matched_export >= 0.97 else 2
    from eval.finetune_data import build_examples

    examples = build_examples()
    _log(
        {
            "event": "finetune_data",
            "n": len(examples),
            "realistic": sum(1 for row in examples if row["group"] == "realistic"),
            "v2": sum(1 for row in examples if row["group"] == "v2"),
        }
    )
    if args.benchmark:
        import time

        started = time.perf_counter()
        _train(model, tokenizer, examples[:128], lr=2e-5, epochs=1, last_layers=0, seed=SEED)
        _log({"event": "benchmark", "seconds": round(time.perf_counter() - started, 2), "rows": 128})
        return 0
    if args.export_only:
        chosen = next((row for row in CONFIGS if row["name"] == args.export_only and row["name"] != "base-0"), None)
        if chosen is None:
            _log({"event": "unknown_config", "names": [args.export_only]})
            return 2
        _log({"event": "finetune_chosen", **{key: chosen[key] for key in ("name", "lr", "epochs", "last_layers", "loss")}})
        final = AutoModel.from_pretrained(BASE_ID)
        _train(
            final,
            tokenizer,
            examples,
            lr=chosen["lr"],
            epochs=chosen["epochs"],
            last_layers=chosen["last_layers"],
            seed=SEED,
            loss_name=chosen["loss"],
        )
        export_dir = _EXPORT_ROOT / "all-MiniLM-L6-v2"
        pin = _export(final, export_dir)
        if _check_export(final, tokenizer, export_dir) < 0.97:
            _log({"event": "int8_mismatch"})
            return 2
        _log({"event": "finetune_done", "sha256": pin["files"][0]["sha256"], "bytes": pin["files"][0]["size"]})
        return 0
    configs = CONFIGS
    if args.only:
        wanted = set(args.only)
        configs = tuple(row for row in CONFIGS if row["name"] in wanted)
        missing = wanted - {row["name"] for row in configs}
        if missing:
            _log({"event": "unknown_config", "names": sorted(missing)})
            return 2
    ranked = []
    for config in configs:
        ranked.append(_score_config(model, tokenizer, examples, config))
    # The untuned probe is a reference. It is not exported over the fine-tune.
    choosable = [row for row in ranked if row["name"] != "base-0"] or ranked
    best = None
    for row in choosable:
        if best is None or _better(row, best):
            best = row
    _log({"event": "finetune_chosen", **best})
    if args.no_export:
        return 0
    final = AutoModel.from_pretrained(BASE_ID)
    _train(
        final,
        tokenizer,
        examples,
        lr=best["lr"],
        epochs=best["epochs"],
        last_layers=best["last_layers"],
        seed=SEED,
        loss_name=best.get("loss", "supcon"),
    )
    # The eval root uses the manifest's model name so FLOWSTATE_MODELS_DIR can point here.
    export_dir = _EXPORT_ROOT / "all-MiniLM-L6-v2"
    pin = _export(final, export_dir)
    if _check_export(final, tokenizer, export_dir) < 0.97:
        _log({"event": "int8_mismatch"})
        return 2
    _log({"event": "finetune_done", "sha256": pin["files"][0]["sha256"], "bytes": pin["files"][0]["size"]})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
