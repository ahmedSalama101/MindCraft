"""The S3-compatible storage backend, against an in-memory S3 (moto).

No real bucket and no real credentials are involved: moto intercepts botocore inside the process,
so these tests exercise the same boto3 calls the API makes in production.
"""
import pytest
from moto import mock_aws

from api.core.config import get_settings
from api.services import storage
from api.services.storage import S3Storage, StorageError, content_key, sha256_of

BUCKET = "mindcraft-test-bucket"
DATA = b"attachment bytes for the test"


@pytest.fixture
def s3(monkeypatch):
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    monkeypatch.setenv("S3_BUCKET", BUCKET)
    # moto answers on the standard AWS endpoints, so the fake bucket lives there. The custom
    # endpoint path is covered by test_the_client_gets_the_configured_endpoint.
    monkeypatch.setenv("S3_ENDPOINT_URL", "")
    monkeypatch.setenv("S3_REGION", "us-east-1")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "test-key")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("S3_PREFIX", "mindcraft")
    get_settings.cache_clear()
    storage.reset_backend()
    with mock_aws():
        import boto3

        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket=BUCKET)
        yield client
    storage.reset_backend()
    get_settings.cache_clear()


def object_keys(client) -> list[str]:
    listing = client.list_objects_v2(Bucket=BUCKET)
    return [item["Key"] for item in listing.get("Contents", [])]


def test_the_client_gets_the_configured_endpoint_and_credentials(monkeypatch):
    captured = {}

    class Recorder:
        def __init__(self, *args, **kwargs):
            captured.update(kwargs)

    import boto3

    monkeypatch.setattr(boto3, "client", Recorder)
    backend = S3Storage(
        bucket="b",
        endpoint_url="https://s3.example.test",
        region="eu-central-1",
        access_key_id="key",
        secret_access_key="secret",
        prefix="mindcraft",
    )
    backend._s3()
    assert captured["endpoint_url"] == "https://s3.example.test"
    assert captured["region_name"] == "eu-central-1"
    assert captured["aws_access_key_id"] == "key"
    assert captured["aws_secret_access_key"] == "secret"


def test_the_backend_is_chosen_by_configuration(s3):
    assert isinstance(storage.get_backend(), S3Storage)
    assert storage.get_backend().name == "s3"


def test_bytes_round_trip_through_s3(s3):
    digest = sha256_of(DATA)
    key = storage.put_bytes(DATA, digest)
    assert key == content_key(digest)
    assert storage.read_bytes(key) == DATA
    assert object_keys(s3) == [f"mindcraft/{key}"]


def test_storing_the_same_bytes_twice_keeps_one_object(s3):
    digest = sha256_of(DATA)
    first = storage.put_bytes(DATA, digest)
    second = storage.put_bytes(DATA, digest)
    assert first == second
    assert len(object_keys(s3)) == 1


def test_reading_a_missing_key_raises_storage_error(s3):
    with pytest.raises(StorageError):
        storage.read_bytes(content_key(sha256_of(b"never stored")))


def test_delete_removes_the_object(s3):
    key = storage.put_bytes(DATA, sha256_of(DATA))
    storage.delete_bytes(key)
    assert object_keys(s3) == []
    with pytest.raises(StorageError):
        storage.read_bytes(key)


def test_a_missing_bucket_is_reported_not_swallowed(monkeypatch):
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    monkeypatch.setenv("S3_BUCKET", "bucket-that-does-not-exist")
    get_settings.cache_clear()
    storage.reset_backend()
    with mock_aws():
        with pytest.raises(StorageError):
            storage.put_bytes(DATA, sha256_of(DATA))
    storage.reset_backend()
    get_settings.cache_clear()


def test_s3_without_a_bucket_is_refused_at_startup(monkeypatch):
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    monkeypatch.delenv("S3_BUCKET", raising=False)
    get_settings.cache_clear()
    storage.reset_backend()
    try:
        with pytest.raises(StorageError, match="S3_BUCKET"):
            storage.get_backend()
    finally:
        storage.reset_backend()
        get_settings.cache_clear()


def test_an_unknown_backend_is_refused(monkeypatch):
    monkeypatch.setenv("STORAGE_BACKEND", "ftp")
    get_settings.cache_clear()
    storage.reset_backend()
    try:
        with pytest.raises(StorageError, match="Unknown STORAGE_BACKEND"):
            storage.get_backend()
    finally:
        storage.reset_backend()
        get_settings.cache_clear()


def test_local_follows_a_changed_storage_dir(tmp_path, monkeypatch):
    """A cached root would keep writing to the first directory after the setting changed."""
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    get_settings.cache_clear()
    storage.reset_backend()
    try:
        first = tmp_path / "first"
        second = tmp_path / "second"
        monkeypatch.setenv("STORAGE_DIR", str(first))
        get_settings.cache_clear()
        key_one = storage.put_bytes(b"one", sha256_of(b"one"))
        assert (first / key_one).exists()
        monkeypatch.setenv("STORAGE_DIR", str(second))
        get_settings.cache_clear()
        key_two = storage.put_bytes(b"two", sha256_of(b"two"))
        assert (second / key_two).exists()
        assert not (first / key_two).exists()
    finally:
        storage.reset_backend()
        get_settings.cache_clear()


def test_local_is_the_default(tmp_path, monkeypatch):
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    get_settings.cache_clear()
    storage.reset_backend()
    try:
        backend = storage.get_backend()
        assert backend.name == "local"
        key = storage.put_bytes(DATA, sha256_of(DATA))
        assert storage.read_bytes(key) == DATA
        assert (tmp_path / key).read_bytes() == DATA
    finally:
        storage.reset_backend()
        get_settings.cache_clear()
