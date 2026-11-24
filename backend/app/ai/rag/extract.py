"""File-type detection by content (magic bytes) and text extraction."""

import io
import zipfile
from dataclasses import dataclass

from docx import Document as DocxDocument
from pypdf import PdfReader
from pypdf.errors import PdfReadError

ALLOWED = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain",
    "md": "text/markdown",
}


class UnsupportedFile(ValueError):
    pass


def detect_kind(filename: str, data: bytes) -> str:
    """Decide the file kind from its bytes; the extension must agree (no renamed binaries)."""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ALLOWED:
        raise UnsupportedFile("Upload a PDF, DOCX, TXT or MD file")
    if data.startswith(b"%PDF-"):
        kind = "pdf"
    elif data.startswith(b"PK\x03\x04"):
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                if "word/document.xml" not in z.namelist():
                    raise UnsupportedFile("This ZIP file is not a Word document")
        except zipfile.BadZipFile:
            raise UnsupportedFile("The file is damaged") from None
        kind = "docx"
    else:
        if b"\x00" in data[:8192]:
            raise UnsupportedFile("Binary files can't be uploaded as text")
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            raise UnsupportedFile("Text files must be UTF-8") from None
        kind = "md" if ext == "md" else "txt"
    if kind != ext and not (kind == "txt" and ext == "md"):
        raise UnsupportedFile(f"The file's contents don't match its .{ext} extension")
    return kind


@dataclass
class Section:
    """A run of text with where it came from (page for PDFs, heading for DOCX/MD)."""

    text: str
    page: int | None = None
    heading: str | None = None


def extract(kind: str, data: bytes) -> list[Section]:
    if kind == "pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            return [
                Section(text=(page.extract_text() or "").strip(), page=i + 1)
                for i, page in enumerate(reader.pages)
            ]
        except PdfReadError as exc:
            raise UnsupportedFile(f"Couldn't read the PDF: {exc}") from exc
    if kind == "docx":
        doc = DocxDocument(io.BytesIO(data))
        lines: list[str] = []
        for p in doc.paragraphs:
            style = (p.style.name if p.style is not None else "") or ""
            text = p.text.strip()
            if not text:
                continue
            # Turn Word headings into markdown headings so the chunker splits on them.
            if style.lower().startswith("heading"):
                level = "".join(ch for ch in style if ch.isdigit()) or "2"
                lines.append(f"{'#' * min(int(level), 6)} {text}")
            else:
                lines.append(text)
        for table in doc.tables:
            for row in table.rows:
                lines.append(" | ".join(c.text.strip() for c in row.cells))
        return [Section(text="\n\n".join(lines))]
    return [Section(text=data.decode("utf-8"))]
