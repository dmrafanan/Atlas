"""Render PDF pages and contact sheets for visual quality assurance."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import List, Optional

import fitz
from PIL import Image, ImageOps


def render_pdf(pdf_path: Path, output_dir: Path) -> Path:
    document_dir = output_dir / pdf_path.stem
    document_dir.mkdir(parents=True, exist_ok=True)
    page_paths = []

    with fitz.open(pdf_path) as document:
        for page_number, page in enumerate(document, start=1):
            pixmap = page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
            page_path = document_dir / f"page-{page_number:02d}.png"
            pixmap.save(page_path)
            page_paths.append(page_path)

    pages = [Image.open(path).convert("RGB") for path in page_paths]
    thumb_width = 612
    thumbnails = []
    for page in pages:
        height = int(page.height * (thumb_width / page.width))
        thumbnail = page.resize((thumb_width, height))
        thumbnails.append(ImageOps.expand(thumbnail, border=2, fill="#98A2B3"))

    gap = 24
    sheet_width = sum(image.width for image in thumbnails) + gap * (len(thumbnails) + 1)
    sheet_height = max(image.height for image in thumbnails) + gap * 2
    sheet = Image.new("RGB", (sheet_width, sheet_height), "#EAECF0")
    x = gap
    for image in thumbnails:
        sheet.paste(image, (x, gap))
        x += image.width + gap

    contact_sheet = output_dir / f"{pdf_path.stem}-contact-sheet.png"
    sheet.save(contact_sheet)
    return contact_sheet


def main(argv: Optional[List[str]] = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path, default=Path("output/pdf"), nargs="?")
    parser.add_argument("--output", type=Path, default=Path("tmp/pdfs"))
    args = parser.parse_args(argv)

    pdf_paths = sorted(args.input.glob("*.pdf")) if args.input.is_dir() else [args.input]
    if not pdf_paths:
        raise SystemExit(f"No PDFs found at {args.input}")

    for pdf_path in pdf_paths:
        contact_sheet = render_pdf(pdf_path, args.output)
        print(contact_sheet)


if __name__ == "__main__":
    main()
