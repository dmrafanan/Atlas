"""Generate the fictional Northstar Technologies PDF corpus.

Source documents live in data/source so policy content remains reviewable in
version control. A page break marker in a source file maps exactly to a PDF page,
which makes evaluation citations deterministic.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Dict, List, Tuple

from reportlab.lib.colors import Color, HexColor
from reportlab.lib.pagesizes import LETTER
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "data" / "source"
OUTPUT_DIR = ROOT / "output" / "pdf"
RAW_DIR = ROOT / "data" / "raw"
PAGE_BREAK = "<!-- PAGE BREAK -->"

NAVY = HexColor("#17324D")
BLUE = HexColor("#246BFD")
INK = HexColor("#1D2939")
MUTED = HexColor("#667085")
LINE = HexColor("#D0D5DD")
PAPER = HexColor("#F8FAFC")
WARNING = HexColor("#B42318")


def parse_source(path: Path) -> Tuple[Dict[str, str], List[str]]:
    raw = path.read_text(encoding="utf-8")
    if not raw.startswith("---\n"):
        raise ValueError(f"{path} is missing front matter")

    _, front_matter, body = raw.split("---\n", 2)
    metadata: Dict[str, str] = {}
    for line in front_matter.splitlines():
        if not line.strip():
            continue
        key, value = line.split(":", 1)
        metadata[key.strip()] = value.strip()

    required = {
        "document_id",
        "title",
        "version",
        "effective_date",
        "status",
        "allowed_groups",
    }
    missing = required - metadata.keys()
    if missing:
        raise ValueError(f"{path} is missing metadata: {sorted(missing)}")

    pages = [page.strip() for page in body.split(PAGE_BREAK)]
    if any(not page for page in pages):
        raise ValueError(f"{path} contains an empty page")
    return metadata, pages


def wrap_text(text: str, font: str, size: float, max_width: float) -> List[str]:
    words = text.split()
    if not words:
        return [""]

    lines: List[str] = []
    current = words[0]
    for word in words[1:]:
        candidate = f"{current} {word}"
        if stringWidth(candidate, font, size) <= max_width:
            current = candidate
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines


def draw_header(pdf: canvas.Canvas, metadata: Dict[str, str], page_number: int) -> None:
    width, height = LETTER
    pdf.setFillColor(NAVY)
    pdf.rect(0, height - 72, width, 72, fill=1, stroke=0)

    pdf.setFillColor(Color(1, 1, 1, alpha=0.72))
    pdf.setFont("Helvetica-Bold", 8)
    pdf.drawString(48, height - 27, "NORTHSTAR TECHNOLOGIES")

    pdf.setFillColorRGB(1, 1, 1)
    pdf.setFont("Helvetica-Bold", 16)
    pdf.drawString(48, height - 51, metadata["title"])

    pdf.setFont("Helvetica", 8)
    pdf.drawRightString(
        width - 48,
        height - 27,
        f"VERSION {metadata['version']}  |  EFFECTIVE {metadata['effective_date']}",
    )

    if metadata["status"] == "superseded":
        pdf.setFillColor(WARNING)
        pdf.roundRect(width - 143, height - 59, 95, 18, 4, fill=1, stroke=0)
        pdf.setFillColorRGB(1, 1, 1)
        pdf.setFont("Helvetica-Bold", 8)
        pdf.drawCentredString(width - 95.5, height - 53, "SUPERSEDED")

    pdf.setStrokeColor(LINE)
    pdf.line(48, 42, width - 48, 42)
    pdf.setFillColor(MUTED)
    pdf.setFont("Helvetica", 8)
    pdf.drawString(48, 28, f"Northstar Technologies | {metadata['document_id']}")
    pdf.drawRightString(width - 48, 28, f"Page {page_number}")


def draw_page(
    pdf: canvas.Canvas,
    metadata: Dict[str, str],
    page_markdown: str,
    page_number: int,
) -> None:
    width, height = LETTER
    draw_header(pdf, metadata, page_number)

    left = 54
    right = width - 54
    cursor_y = height - 104
    max_width = right - left

    blocks = [block.strip() for block in page_markdown.split("\n\n") if block.strip()]
    for block in blocks:
        if block.startswith("# "):
            text = block[2:].strip()
            font, size, color = "Helvetica-Bold", 19, NAVY
            before, after, leading = 0, 15, 23
        elif block.startswith("## "):
            text = block[3:].strip()
            font, size, color = "Helvetica-Bold", 11, BLUE
            before, after, leading = 5, 7, 15
        else:
            text = " ".join(line.strip() for line in block.splitlines())
            font, size, color = "Helvetica", 10, INK
            before, after, leading = 0, 11, 15

        cursor_y -= before
        lines = wrap_text(text, font, size, max_width)
        required_height = len(lines) * leading + after
        if cursor_y - required_height < 58:
            raise ValueError(
                f"{metadata['document_id']} page {page_number} overflows; "
                "shorten the source content"
            )

        pdf.setFont(font, size)
        pdf.setFillColor(color)
        for line in lines:
            pdf.drawString(left, cursor_y, line)
            cursor_y -= leading
        cursor_y -= after

    if metadata["status"] == "superseded":
        pdf.saveState()
        pdf.setFillColor(Color(0.71, 0.14, 0.09, alpha=0.08))
        pdf.setFont("Helvetica-Bold", 54)
        pdf.translate(width / 2, height / 2)
        pdf.rotate(35)
        pdf.drawCentredString(0, 0, "SUPERSEDED")
        pdf.restoreState()


def generate_pdf(source_path: Path) -> Path:
    metadata, pages = parse_source(source_path)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    output_path = OUTPUT_DIR / f"{metadata['document_id']}.pdf"
    pdf = canvas.Canvas(str(output_path), pagesize=LETTER, pageCompression=1)
    pdf.setTitle(metadata["title"])
    pdf.setAuthor("Northstar Technologies - Fictional Portfolio Corpus")
    pdf.setSubject(json.dumps(metadata, sort_keys=True))
    pdf.setKeywords("fictional, portfolio, enterprise knowledge assistant")

    for page_number, page_markdown in enumerate(pages, start=1):
        draw_page(pdf, metadata, page_markdown, page_number)
        pdf.showPage()
    pdf.save()

    shutil.copy2(output_path, RAW_DIR / output_path.name)
    return output_path


def main() -> None:
    paths = sorted(SOURCE_DIR.glob("*.md"))
    if not paths:
        raise SystemExit(f"No corpus sources found in {SOURCE_DIR}")

    generated = [generate_pdf(path) for path in paths]
    print(f"Generated {len(generated)} PDF documents:")
    for path in generated:
        print(f"  - {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
