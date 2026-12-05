"""Attachment and backup bytes, keyed by content hash.

Same content stored twice costs one copy: the key is derived from the sha256, so a second upload
of identical bytes points at the same object. Two backends implement the same four operations:

* `local` (default) writes under `STORAGE_DIR`, which is right for development and for a host with
  a real disk. A free Render instance has no persistent disk, so anything written there is lost on
  the next restart or deploy.
* `s3` speaks the S3 API to any compatible store (AWS S3, Cloudflare R2, Backblaze B2, MinIO, a
  Neon-backed bucket, anything with an endpoint), configured by `S3_*`. Use it wherever the disk
  is not durable.

`STORAGE_BACKEND` picks one. The module-level functions below are what the routers call, so
switching backends changes no route code.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import threading
from pathlib import Path

from api.core.config import Settings, get_settings


class StorageError(RuntimeError):
    pass


def content_key(sha256: str) -> str:
    """Two-level fan-out keeps prefixes small on real object stores."""
    return f"sha256/{sha256[:2]}/{sha256[2:4]}/{sha256}"


def sha256_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class LocalStorage:
    """Bytes on the local disk, under STORAGE_DIR."""

    name = "local"

    def _root(self) -> Path:
        # Read the setting per call: STORAGE_DIR is configuration, and a cached path would make a
        # changed value (a test fixture, a redeploy with a new mount) silently keep writing to the
        # old directory.
        return Path(get_settings().storage_dir)

    def _path(self, key: str) -> Path:
        return self._root() / key

    def put_bytes(self, data: bytes, sha256: str) -> str:
        key = content_key(sha256)
        path = self._path(key)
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

    def read_bytes(self, key: str) -> bytes:
        try:
            with open(self._path(key), "rb") as handle:
                return handle.read()
        except FileNotFoundError as exc:
            raise StorageError("Stored bytes are missing") from exc

    def delete_bytes(self, key: str) -> None:
        path = self._path(key)
        if path.exists():
            path.unlink()

    def reset(self) -> None:
        """Tests only: wipe the storage directory."""
        root = self._root()
        if root.exists():
            shutil.rmtree(root)


class S3Storage:
    """Bytes in an S3-compatible bucket, under S3_PREFIX.

    The bucket must already exist and must allow `PutObject`, `GetObject`, `HeadObject` and
    `DeleteObject` for the credentials in `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`. See
    docs/DEPLOYMENT.md for the policy. No bucket is created here on purpose: creating buckets is
    an infrastructure decision, not something an API process should do at runtime.
    """

    name = "s3"

    def __init__(
        self,
        *,
        bucket: str,
        endpoint_url: str | None,
        region: str | None,
        access_key_id: str | None,
        secret_access_key: str | None,
        prefix: str = "",
    ) -> None:
        if not bucket:
            raise StorageError("S3_BUCKET is required when STORAGE_BACKEND=s3")
        self._bucket = bucket
        self._endpoint_url = endpoint_url or None
        self._region = region or None
        self._access_key_id = access_key_id or None
        self._secret_access_key = secret_access_key or None
        self._prefix = prefix.strip("/")
        self._client = None
        self._lock = threading.Lock()

    def _s3(self):
        """Built on first use so importing the app never opens a connection."""
        if self._client is None:
            with self._lock:
                if self._client is None:
                    import boto3

                    self._client = boto3.client(
                        "s3",
                        endpoint_url=self._endpoint_url,
                        region_name=self._region,
                        aws_access_key_id=self._access_key_id,
                        aws_secret_access_key=self._secret_access_key,
                    )
        return self._client

    def _object_key(self, key: str) -> str:
        return f"{self._prefix}/{key}" if self._prefix else key

    def put_bytes(self, data: bytes, sha256: str) -> str:
        key = content_key(sha256)
        object_key = self._object_key(key)
        if self._exists(object_key, len(data)):
            return key
        try:
            self._s3().put_object(Bucket=self._bucket, Key=object_key, Body=data)
        except Exception as exc:  # botocore raises a wide family of client errors
            raise StorageError(f"Could not store bytes: {exc}") from exc
        return key

    def _exists(self, object_key: str, size: int) -> bool:
        from botocore.exceptions import ClientError

        try:
            head = self._s3().head_object(Bucket=self._bucket, Key=object_key)
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code in {"404", "NoSuchKey", "NotFound"}:
                return False
            raise StorageError(f"Could not check stored bytes: {exc}") from exc
        return head.get("ContentLength") == size

    def read_bytes(self, key: str) -> bytes:
        from botocore.exceptions import ClientError

        try:
            response = self._s3().get_object(Bucket=self._bucket, Key=self._object_key(key))
            return response["Body"].read()
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code in {"404", "NoSuchKey", "NotFound"}:
                raise StorageError("Stored bytes are missing") from exc
            raise StorageError(f"Could not read stored bytes: {exc}") from exc

    def delete_bytes(self, key: str) -> None:
        try:
            self._s3().delete_object(Bucket=self._bucket, Key=self._object_key(key))
        except Exception as exc:
            raise StorageError(f"Could not delete stored bytes: {exc}") from exc

    def reset(self) -> None:
        """Tests only: empty the prefix."""
        client = self._s3()
        paginator = client.get_paginator("list_objects_v2")
        prefix = f"{self._prefix}/" if self._prefix else ""
        for page in paginator.paginate(Bucket=self._bucket, Prefix=prefix):
            for item in page.get("Contents", []):
                client.delete_object(Bucket=self._bucket, Key=item["Key"])


def _build(settings: Settings):
    backend = (settings.storage_backend or "local").strip().lower()
    if backend == "local":
        return LocalStorage()
    if backend == "s3":
        return S3Storage(
            bucket=settings.s3_bucket,
            endpoint_url=settings.s3_endpoint_url,
            region=settings.s3_region,
            access_key_id=settings.s3_access_key_id,
            secret_access_key=settings.s3_secret_access_key,
            prefix=settings.s3_prefix,
        )
    raise StorageError(f"Unknown STORAGE_BACKEND {settings.storage_backend!r}; use 'local' or 's3'")


_state: dict = {"backend": None}
_state_lock = threading.Lock()


def get_backend():
    backend = _state["backend"]
    if backend is None:
        with _state_lock:
            if _state["backend"] is None:
                _state["backend"] = _build(get_settings())
            backend = _state["backend"]
    return backend


def reset_backend() -> None:
    """Tests only: forget the chosen backend so a changed setting takes effect."""
    with _state_lock:
        _state["backend"] = None


def put_bytes(data: bytes, sha256: str) -> str:
    return get_backend().put_bytes(data, sha256)


def read_bytes(key: str) -> bytes:
    return get_backend().read_bytes(key)


def delete_bytes(key: str) -> None:
    return get_backend().delete_bytes(key)


def reset_root() -> None:
    """Tests only: wipe stored bytes."""
    get_backend().reset()
