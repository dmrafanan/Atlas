from __future__ import annotations

import json
from datetime import date
from hashlib import sha256
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import fitz

from atlas.models import DocumentMetadata, PageText


def _clean_page_text(text: str, metadata: Dict[str, str], page_number: int) -> str:
    ignored_exact = {
        "NORTHSTAR TECHNOLOGIES",
        metadata["title"],
        f"VERSION {metadata['version']}  |  EFFECTIVE {metadata['effective_date']}",
        "SUPERSEDED",
        f"Northstar Technologies | {metadata['document_id']}",
        f"Page {page_number}",
    }
    lines = [line.strip() for line in text.splitlines()]
    cleaned = [line for line in lines if line and line not in ignored_exact]
    return "\n".join(cleaned).strip()


def extract_pdf(
    path: Path,
    *,
    default_groups: Optional[List[str]] = None,
    filename: Optional[str] = None,
    max_pages: Optional[int] = None,
) -> Tuple[DocumentMetadata, List[PageText]]:
    """Read Atlas PDFs or ordinary text PDFs without rewriting the source file.

    Ordinary PDFs receive a content-based ID, version 1.0, and the import date.
    Explicit Atlas metadata remains authoritative, including its access scope.
    """
    try:
        document = fitz.open(path)
    except (fitz.FileDataError, fitz.EmptyFileError) as exc:
        raise ValueError("This file is not a readable PDF.") from exc

    with document:
        if not document.is_pdf:
            raise ValueError("This file is not a PDF.")
        if document.needs_pass:
            raise ValueError("This PDF is password-protected. Import an unlocked copy.")
        if max_pages is not None and len(document) > max_pages:
            raise ValueError(f"This PDF exceeds the {max_pages}-page import limit.")

        pdf_metadata = document.metadata or {}
        try:
            embedded = json.loads(pdf_metadata.get("subject") or "")
        except (json.JSONDecodeError, TypeError):
            embedded = None
        is_atlas = isinstance(embedded, dict) and "document_id" in embedded
        if is_atlas:
            values = dict(embedded)
            groups = values.get("allowed_groups", "")
            if isinstance(groups, str):
                values["allowed_groups"] = [g.strip() for g in groups.split(",") if g.strip()]
            values["source_path"] = str(path)
            try:
                metadata = DocumentMetadata.model_validate(values)
            except ValueError as exc:
                raise ValueError("This PDF has incomplete or invalid Atlas metadata.") from exc
        else:
            display_name = Path(filename or path.name).stem.replace("_", " ").strip()
            title = str(pdf_metadata.get("title") or "").strip() or display_name or "Untitled PDF"
            metadata = DocumentMetadata(
                document_id=f"pdf-{sha256(path.read_bytes()).hexdigest()[:24]}",
                title=title,
                version="1.0",
                effective_date=date.today(),
                status="active",
                allowed_groups=default_groups if default_groups is not None else ["employees"],
                source_path=str(path),
            )
        if not metadata.allowed_groups or any(not g.strip() for g in metadata.allowed_groups):
            raise ValueError("A PDF must have at least one non-empty access group.")

        pages = []
        for page_number, page in enumerate(document, start=1):
            raw_text = page.get_text("text", sort=not is_atlas)
            text = (
                _clean_page_text(raw_text, embedded, page_number)
                if is_atlas else raw_text.strip()
            )
            if not text:
                if page.get_images() or page.get_drawings():
                    raise ValueError(
                        f"Page {page_number} has no extractable text. "
                        "Scanned or image-only pages need OCR before import."
                    )
                # Blank separator pages do not become evidence; page numbers stay original.
                continue
            pages.append(PageText(page_number=page_number, text=text))
        if not pages:
            raise ValueError(
                "This PDF has no extractable text. Scanned PDFs need OCR before import."
            )

    return metadata, pages
