"""Attachment bytes on local disk, keyed by content hash.

Same content stored twice costs one copy: the key is derived from the sha256, so a second upload
of identical bytes points at the same file. Swapping in S3 later means implementing the same
three functions.
"""
from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path

from api.core.config import get_settings


class StorageError(RuntimeError):
    pass


def content_key(sha256: str) -> str:
    """Two-level fan-out keeps directories small on real disks."""
    return f"sha256/{sha256[:2]}/{sha256[2:4]}/{sha256}"


def _root() -> Path:
    return Path(get_settings().storage_dir)


def put_bytes(data: bytes, sha256: str) -> str:
    key = content_key(sha256)
    path = _root() / key
    if path.exists() and path.stat().st_size == len(data):
        return key
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".part")
    with open(temporary, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    temporary.replace(path)
    return key


def read_bytes(key: str) -> bytes:
    path = _root() / key
    try:
        with open(path, "rb") as handle:
            return handle.read()
    except FileNotFoundError as exc:
        raise StorageError("Stored bytes are missing") from exc


def delete_bytes(key: str) -> None:
    path = _root() / key
    if path.exists():
        path.unlink()


def reset_root() -> None:
    """Tests only: wipe the storage directory."""
    root = _root()
    if root.exists():
        shutil.rmtree(root)


def sha256_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
