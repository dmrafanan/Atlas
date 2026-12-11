"""Reconstruct official TweetSumm splits from the original TWCS CSV.

All downloads and reconstructed text stay in ignored local data directories.
No conversations enter the RAG corpus. Run with --download, or supply --twcs.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import re
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

RAW = ROOT / "data" / "support" / "raw"
BASE = "https://raw.githubusercontent.com/guyfe/Tweetsumm/main/tweet_sum_data_files"
FILES = {
    "train": "final_train_tweetsum.jsonl", "validation": "final_valid_tweetsum.jsonl",
    "test": "final_test_tweetsum.jsonl",
}


def download(url: str, destination: Path):
    if destination.exists():
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(destination.suffix + ".part")
    try:
        with urllib.request.urlopen(url, timeout=60) as response, temporary.open("wb") as out:
            shutil.copyfileobj(response, out)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def redact(text: str) -> str:
    text = html.unescape(text)
    text = re.sub(r"https?://\S+", "[link]", text)
    text = re.sub(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b", "[email]", text)
    text = re.sub(r"(?<!\w)@[\w]+", "[handle]", text)
    # Catch long identifiers even when immediately attached to a word, a common
    # pattern in real tweets (for example a phone number followed by "is").
    return re.sub(r"(?<!\d)\+?\d[\d ()-]{6,}\d(?!\d)", "[number]", text)


def reconstruct(twcs: Path, annotations: dict) -> list:
    entries, seen = [], set()
    for split, path in annotations.items():
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            case_id = entry["conversation_id"]
            if case_id in seen:
                raise ValueError("Conversation appears in more than one official split.")
            seen.add(case_id)
            entries.append((split, entry))
    required = {str(t["tweet_id"]) for _, e in entries for t in e["tweet_ids_sentence_offset"]}
    tweets = {}
    with twcs.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if not {"tweet_id", "inbound", "text"}.issubset(reader.fieldnames or []):
            raise ValueError("Choose the original Customer Support on Twitter twcs.csv file.")
        for row in reader:
            if row["tweet_id"] in required:
                tweets[row["tweet_id"]] = row
    missing = required - tweets.keys()
    if missing:
        raise ValueError(f"The CSV is missing {len(missing)} referenced tweets. Nothing imported.")
    records = []
    for split, entry in entries:
        messages = []
        for reference in entry["tweet_ids_sentence_offset"]:
            row = tweets[str(reference["tweet_id"])]
            messages.append({
                "role": "customer" if row["inbound"].lower() == "true" else "agent",
                "text": redact(row["text"]),
            })
        summaries = [redact(" ".join(a["abstractive"])) for a in entry["annotations"]
                     if isinstance(a.get("abstractive"), list) and a["abstractive"]]
        records.append({
            "id": entry["conversation_id"], "split": split,
            "source": "TweetSumm / Customer Support on Twitter",
            "provenance": "Real historical public support conversation; locally redacted",
            "messages": messages, "reference_summaries": summaries,
        })
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--twcs", type=Path)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--output", type=Path, default=ROOT / "data/support/historical.jsonl")
    args = parser.parse_args()
    if not args.download and args.twcs is None:
        parser.error("Supply --twcs /path/to/twcs.csv or --download.")
    annotations = {split: RAW / name for split, name in FILES.items()}
    for split, path in annotations.items():
        if args.download:
            download(f"{BASE}/{FILES[split]}", path)
        if not path.exists():
            parser.error(f"Missing annotations: {path}. Run with --download.")
    twcs = args.twcs or RAW / "twcs.csv"
    if not twcs.exists() and args.download:
        archive = RAW / "twcs.zip"
        download("https://www.kaggle.com/api/v1/datasets/download/"
                 "thoughtvector/customer-support-on-twitter", archive)
        with zipfile.ZipFile(archive) as zipped:
            names = [n for n in zipped.namelist() if Path(n).name == "twcs.csv"]
            if len(names) != 1:
                raise ValueError("The archive does not contain one original twcs.csv.")
            with zipped.open(names[0]) as source, twcs.open("wb") as target:
                shutil.copyfileobj(source, target)
    records = reconstruct(twcs, annotations)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=args.output.parent, delete=False,
                                     encoding="utf-8") as handle:
        for record in records:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
        temporary = Path(handle.name)
    temporary.replace(args.output)
    manifest = {
        "source": "https://github.com/guyfe/Tweetsumm",
        "upstream": "https://www.kaggle.com/datasets/thoughtvector/customer-support-on-twitter",
        "terms": "TweetSumm README: CDLA-Sharing-1.0; original tweets: CC BY-NC-SA-4.0. "
                 "Review upstream terms before redistribution or commercial use.",
        "usage": "Local historical case browsing and held-out evaluation only; excluded from RAG.",
        "annotation_sha256": {split: hashlib.sha256(p.read_bytes()).hexdigest()
                              for split, p in annotations.items()},
        "counts": {split: sum(r["split"] == split for r in records) for split in FILES},
    }
    args.output.with_suffix(".manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"imported": len(records), "splits": manifest["counts"]}))


if __name__ == "__main__":
    main()
