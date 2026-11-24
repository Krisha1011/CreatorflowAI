"""File-type detection by content (magic bytes). Text loading lives in pipeline.py."""

import io
import zipfile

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
