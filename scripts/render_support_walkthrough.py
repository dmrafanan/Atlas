"""Render an edited, narrated walkthrough from actual local-browser captures."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "output/portfolio-demo"
BUILD = OUT / "render"
BUILD.mkdir(parents=True, exist_ok=True)
PUBLIC = ROOT / "apps/web/public/portfolio"
FONT = "/System/Library/Fonts/Supplemental/Arial.ttf"
BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
CHAPTERS = [
    (
        "A reviewable next step",
        "09-portfolio.png",
        "Atlas is a local customer support prototype for the fictional Harbor Electronics store. "
        "It combines current policy, verified order records, and saved conversations. "
        "This walkthrough edits actual browser captures from a live Gemini session.",
    ),
    (
        "Ask for missing details",
        "02-clarification.png",
        "A customer reports broken headphones and requests a return. No order is selected. "
        "The Gemini agent asks for the order reference rather than inventing a purchase.",
    ),
    (
        "Continue the same case",
        "03-return-draft.png",
        "The customer replies with just the order reference. Atlas keeps the original issue, "
        "checks ownership and delivery, retrieves the returns policy, and prepares a draft. "
        "The policy answer includes numbered citations. No refund is approved or issued.",
    ),
    (
        "Inspect current policy evidence",
        "04-policy-evidence.png",
        "A citation opens the matching policy passage. The server verifies that cited quotes "
        "exist in the supplied evidence. This improves traceability, but quote membership "
        "alone does not prove every generated statement is correct.",
    ),
    (
        "Confirmation and persisted activity",
        "05-tool-activity.png",
        "The draft requires a separate confirmation before staff review. The activity panel "
        "records order lookup, policy retrieval, and return preparation. These simulated "
        "actions cannot issue payments or contact carriers.",
    ),
    (
        "Reopen the saved case",
        "07-restored-case.png",
        "Reloading restores the same conversation and pending review ticket. "
        "Completed request retries replay the saved result without creating another action "
        "or making another model request.",
    ),
    (
        "Measure the failures",
        "11-benchmark.png",
        "The fourteen scenario benchmark preserves failures as well as successes. "
        "The verification run passed six scenarios; eight were incomplete, including "
        "generation failures and an unavailable policy summary. The offline workflow passed "
        "thirteen, but answered one unsupported question incorrectly.",
    ),
    (
        "Explore the recorded preview",
        "10-recorded-replay.png",
        "The portfolio preview lets visitors inspect attributed recordings and download "
        "the full reports. It uses synthetic data, makes no model calls, and creates no tickets. "
        "The full support agent remains a local prototype.",
    ),
]


def run(args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)


def duration(path):
    return float(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ]
        )
    )


def stamp(seconds, separator="."):
    millis = round(seconds * 1000)
    hours, millis = divmod(millis, 3600000)
    minutes, millis = divmod(millis, 60000)
    seconds, millis = divmod(millis, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02}{separator}{millis:03}"


def normalize(source, target, title, number):
    im = Image.open(source).convert("RGB")
    if im.size == (914, 571):
        # Some low-level browser captures include an unused compositor border.
        # Crop only that empty border; never change application content.
        im = im.crop((0, 0, 654, 408))
    if im.height > im.width * 1.4:
        # Use the actual captured answer area, leaving the complete original intact.
        im = im.crop((170, 470, im.width, 980))
    im.thumbnail((1800, 900), Image.Resampling.LANCZOS)
    scale = min(1800 / im.width, 900 / im.height)
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (1920, 1080), "#123d32")
    canvas.paste(im, ((1920 - im.width) // 2, 55 + (900 - im.height) // 2))
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (60, 990), f"{number:02} / {title}", font=ImageFont.truetype(BOLD, 31), fill="#eff5e6"
    )
    draw.text(
        (60, 1034),
        "ACTUAL BROWSER CAPTURES · EDITED WALKTHROUGH · SYNTHETIC DATA",
        font=ImageFont.truetype(FONT, 16),
        fill="#c7dda6",
    )
    canvas.save(target)


def main():
    clips, captions, chapters = [], [], []
    elapsed = 0
    for i, (title, capture, narration) in enumerate(CHAPTERS, 1):
        print(f"Rendering {i}/{len(CHAPTERS)}: {title}", flush=True)
        audio = BUILD / f"{i:02}.aiff"
        run(["say", "-v", "Samantha", "-r", "165", "-o", str(audio), narration])
        seconds = duration(audio) + 1
        frame = BUILD / f"{i:02}.png"
        normalize(OUT / "captures" / capture, frame, title, i)
        clip = BUILD / f"{i:02}.mp4"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-loop",
                "1",
                "-i",
                str(frame),
                "-i",
                str(audio),
                "-t",
                f"{seconds:.3f}",
                "-vf",
                "fps=24,format=yuv420p",
                "-af",
                "apad,loudnorm=I=-17:TP=-1.5:LRA=9",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "21",
                "-threads",
                "2",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                str(clip),
            ]
        )
        actual = duration(clip)
        chapters.append(
            {
                "title": title,
                "start_seconds": round(elapsed, 3),
                "duration_seconds": actual,
                "capture": capture,
                "narration": narration,
            }
        )
        # Split narration into readable short captions rather than one paragraph.
        words = narration.split()
        pieces = [" ".join(words[j : j + 12]) for j in range(0, len(words), 12)]
        for j, text in enumerate(pieces):
            start = elapsed + j * actual / len(pieces)
            end = elapsed + (j + 1) * actual / len(pieces)
            captions.append(f"{stamp(start)} --> {stamp(end)}\n{text}\n")
        elapsed += actual
        clips.append(clip)
    listing = BUILD / "concat.txt"
    listing.write_text("\n".join(f"file '{p}'" for p in clips) + "\n")
    video = OUT / "Atlas-Customer-Support-Walkthrough.mp4"
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(listing),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(video),
        ]
    )
    (OUT / "walkthrough.vtt").write_text("WEBVTT\n\n" + "\n".join(captions))
    (OUT / "chapters.json").write_text(json.dumps(chapters, indent=2) + "\n")
    Image.open(BUILD / "01.png").convert("RGB").save(OUT / "walkthrough-poster.jpg", quality=92)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    shutil.copy2(video, PUBLIC / "walkthrough.mp4")
    for name in ("walkthrough.vtt", "walkthrough-poster.jpg"):
        shutil.copy2(OUT / name, PUBLIC / name)
    print(
        json.dumps(
            {"video": str(video), "seconds": duration(video), "bytes": video.stat().st_size},
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
