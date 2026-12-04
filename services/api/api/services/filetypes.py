"""What a file claims to be and what its bytes say it is. Magic bytes win over the extension."""
from __future__ import annotations

import zipfile
from io import BytesIO

MAX_FILENAME = 180

SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
    (b"%PDF-", "application/pdf"),
)

TEXT_EXTENSIONS = {
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".json": "application/json",
}


def clean_filename(name: str) -> str:
    name = (name or "file").replace("\\", "/").split("/")[-1]
    name = "".join(char for char in name if char.isprintable()).strip()
    name = name.lstrip(".")
    if not name:
        name = "file"
    return name[:MAX_FILENAME]


def sniff(data: bytes, filename: str) -> str | None:
    """Returns the detected MIME type, or None when the bytes are not an accepted type."""
    if not data:
        return None
    for signature, mime in SIGNATURES:
        if data.startswith(signature):
            return mime
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(BytesIO(data)) as archive:
                names = archive.namelist()[:50]
        except zipfile.BadZipFile:
            return None
        if any(name.startswith("word/") for name in names):
            return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        return "application/zip"
    extension = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension in TEXT_EXTENSIONS:
        sample = data[:8192]
        if b"\x00" in sample:
            return None
        try:
            sample.decode("utf-8")
        except UnicodeDecodeError:
            return None
        return TEXT_EXTENSIONS[extension]
    return None


def is_inline_safe(mime_type: str) -> bool:
    """Only these may ever be rendered in place. Everything else downloads."""
    return mime_type in {"image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"}
