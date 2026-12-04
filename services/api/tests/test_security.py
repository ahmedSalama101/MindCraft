"""Security primitives: hashing and tokens. No database needed."""
import time
import uuid

import jwt
import pytest

from api.core.config import get_settings
from api.core.errors import AppError
from api.core.security import (
    TokenError,
    create_access_token,
    decode_token,
    hash_password,
    hash_refresh_token,
    new_api_token,
    new_refresh_token,
    verify_password,
)


@pytest.fixture(autouse=True)
def _secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-secret-not-for-production")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_password_round_trip():
    digest = hash_password("correct horse battery")
    assert digest != "correct horse battery"
    assert verify_password("correct horse battery", digest)
    assert not verify_password("wrong password here", digest)


def test_password_hash_is_salted():
    assert hash_password("same password twice") != hash_password("same password twice")


def test_short_password_rejected():
    with pytest.raises(AppError) as exc:
        hash_password("short")
    assert exc.value.code == "weak_password"
    assert exc.value.status_code == 422


def test_missing_hash_never_verifies():
    assert verify_password("anything at all", None) is False


def test_access_token_round_trip():
    user_id = uuid.uuid4()
    token = create_access_token(user_id, scopes=["notes:read"])
    payload = decode_token(token)
    assert payload["sub"] == str(user_id)
    assert payload["scopes"] == ["notes:read"]
    assert payload["type"] == "access"


def test_expired_token_is_rejected():
    token = create_access_token(uuid.uuid4(), ttl_minutes=-1)
    with pytest.raises(TokenError):
        decode_token(token)


def test_wrong_token_type_is_rejected():
    token = create_access_token(uuid.uuid4())
    with pytest.raises(TokenError):
        decode_token(token, expected_type="refresh")


def test_tampered_token_is_rejected():
    token = create_access_token(uuid.uuid4())
    head, payload, signature = token.split(".")
    forged = ".".join([head, payload, signature[:-3] + "abc"])
    with pytest.raises(TokenError):
        decode_token(forged)


def test_token_signed_with_another_secret_is_rejected():
    token = jwt.encode({"sub": str(uuid.uuid4()), "type": "access", "exp": int(time.time()) + 60}, "other-secret", algorithm="HS256")
    with pytest.raises(TokenError):
        decode_token(token)


def test_refresh_tokens_are_unique_and_stored_hashed():
    first_plain, first_hash = new_refresh_token()
    second_plain, second_hash = new_refresh_token()
    assert first_plain != second_plain
    assert first_plain not in first_hash
    assert first_hash == hash_refresh_token(first_plain)
    assert first_hash != second_hash


def test_api_tokens_have_prefix_and_hash():
    plaintext, digest = new_api_token()
    assert plaintext.startswith("mc_")
    assert plaintext not in digest
    assert len(digest) == 64
