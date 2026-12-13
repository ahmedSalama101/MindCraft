"""The API scope matrix, transcribed case for case from the scope matrix document.

Every cell of every table is one parametrised case. The tables are:

  T1  the scope ladder: actor is the workspace owner, only the token's scope varies (69 cases)
  T2  the role gate: actor is a member, the token holds admin, only the role varies (36 cases)
  T3  minting: what a caller may hand on, and the lifetime cap (15 cases)
  T4  what a route-level matrix cannot express: eleven scope cases and one workspace-ownership case (12 cases)

The four tables hold 132 cases in all (69 + 36 + 15 + 12).

The model under test: scopes are one ordered ladder (read < write < admin), a token holding a
scope holds every scope below it, expansion happens once in the principal, and role and scope
are independent gates.

The scope model is implemented: the ladder is `ALL_SCOPES`/`SCOPE_LADDER` in `api/core/deps.py`,
the role gate is `require_workspace`/`require_note`, and minting is guarded in `routers/tokens.py`.
These cases are the specification and they run green in the `api-postgres` CI job, which is the only
job with a database. A finer scope vocabulary is proposed in `docs/adr/0033-fine-grained-scopes.md`;
when it lands it joins this matrix rather than replacing it.
"""
from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from tests.helpers import auth, register

PASSWORD = "correct horse battery"
LADDER = {"read": ["read"], "write": ["read", "write"], "admin": ["read", "write", "admin"]}


class World:
    """One owner, one note, one attachment, one tag, and a member whose role the case picks."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        self.owner = register(client, f"owner-{uuid.uuid4().hex[:8]}@example.com")
        self.workspace = self.owner["workspace_id"]
        note = client.post(
            f"/api/v1/workspaces/{self.workspace}/notes",
            json={"title": "N", "body": "a note body"},
            headers=auth(self.owner["access_token"]),
        )
        assert note.status_code == 201, note.text
        self.note = note.json()["id"]
        self.revision = note.json()["revision"]
        upload = client.post(
            f"/api/v1/notes/{self.note}/attachments",
            files={"file": ("f.txt", b"hello", "text/plain")},
            headers=auth(self.owner["access_token"]),
        )
        assert upload.status_code == 201, upload.text
        self.attachment = upload.json()["id"]
        tag = client.post(
            f"/api/v1/workspaces/{self.workspace}/tags",
            json={"name": "T"},
            headers=auth(self.owner["access_token"]),
        )
        assert tag.status_code == 201, tag.text
        self.tag = tag.json()["id"]

    def token(self, scopes: list[str]) -> str:
        response = self.client.post(
            "/api/v1/tokens",
            json={"name": "matrix", "scopes": scopes},
            headers=auth(self.owner["access_token"]),
        )
        assert response.status_code == 201, response.text
        return response.json()["token"]

    def member(self, role: str) -> tuple[dict, str]:
        """A second user, joined to the workspace with this role, holding an admin-scope token."""
        email = f"member-{uuid.uuid4().hex[:8]}@example.com"
        user = register(self.client, email)
        added = self.client.post(
            f"/api/v1/workspaces/{self.workspace}/members",
            json={"email": email, "role": role},
            headers=auth(self.owner["access_token"]),
        )
        assert added.status_code == 201, added.text
        minted = self.client.post(
            "/api/v1/tokens",
            json={"name": "member-admin", "scopes": ["read", "write", "admin"]},
            headers=auth(user["access_token"]),
        )
        assert minted.status_code == 201, minted.text
        return user, minted.json()["token"]

    def child_token(self) -> str:
        """The id of a token this world owns, for the revoke row."""
        response = self.client.post(
            "/api/v1/tokens",
            json={"name": "child", "scopes": ["admin"]},
            headers=auth(self.owner["access_token"]),
        )
        assert response.status_code == 201, response.text
        return response.json()["id"]

    def backup(self) -> bytes:
        """A real export, so the import row tests authorisation rather than the parser."""
        response = self.client.get(f"/api/v1/workspaces/{self.workspace}/export", headers=auth(self.owner["access_token"]))
        assert response.status_code == 200, response.text
        return response.content

    # -- one callable per route in the tables -------------------------------------------------
    def call(self, route: str, bearer: str) -> object:
        c, h, W, N, F, T = self.client, auth(bearer), self.workspace, self.note, self.attachment, self.tag
        if_match = {**h, "If-Match": str(self.revision)}
        calls = {
            "GET /auth/me": lambda: c.get("/api/v1/auth/me", headers=h),
            "GET /tokens": lambda: c.get("/api/v1/tokens", headers=h),
            "GET /workspaces/{W}": lambda: c.get(f"/api/v1/workspaces/{W}", headers=h),
            "GET /workspaces/{W}/notes": lambda: c.get(f"/api/v1/workspaces/{W}/notes", headers=h),
            "GET /notes/{N}": lambda: c.get(f"/api/v1/notes/{N}", headers=h),
            "GET /notes/{N}/backlinks": lambda: c.get(f"/api/v1/notes/{N}/backlinks", headers=h),
            "GET /workspaces/{W}/search": lambda: c.get(f"/api/v1/workspaces/{W}/search", params={"q": "note"}, headers=h),
            "GET /workspaces/{W}/tags": lambda: c.get(f"/api/v1/workspaces/{W}/tags", headers=h),
            "GET /workspaces/{W}/export": lambda: c.get(f"/api/v1/workspaces/{W}/export", headers=h),
            "GET /attachments/{F}": lambda: c.get(f"/api/v1/attachments/{F}", headers=h),
            "POST /workspaces/{W}/notes": lambda: c.post(f"/api/v1/workspaces/{W}/notes", json={"title": "new"}, headers=h),
            "PATCH /notes/{N}": lambda: c.patch(f"/api/v1/notes/{N}", json={"title": "renamed"}, headers=if_match),
            "DELETE /notes/{N}": lambda: c.delete(f"/api/v1/notes/{N}", headers=h),
            "DELETE /notes/{N}?purge": lambda: c.delete(f"/api/v1/notes/{N}", params={"purge": "true"}, headers=if_match),
            "POST /notes/{N}/attachments": lambda: c.post(
                f"/api/v1/notes/{N}/attachments",
                files={"file": ("g.txt", b"more", "text/plain")},
                headers=h,
            ),
            "DELETE /attachments/{F}": lambda: c.delete(f"/api/v1/attachments/{F}", headers=h),
            "POST /workspaces/{W}/import": lambda: c.post(
                f"/api/v1/workspaces/{W}/import",
                files={"file": ("backup.json", self.backup(), "application/json")},
                headers=h,
            ),
            "POST /workspaces/{W}/tags": lambda: c.post(f"/api/v1/workspaces/{W}/tags", json={"name": "T2"}, headers=h),
            "DELETE /tags/{T}": lambda: c.delete(f"/api/v1/tags/{T}", headers=h),
            "POST /workspaces": lambda: c.post("/api/v1/workspaces", json={"name": "Second"}, headers=h),
            "PATCH /workspaces/{W}": lambda: c.patch(f"/api/v1/workspaces/{W}", json={"name": "Renamed"}, headers=h),
            "DELETE /tokens/{child}": lambda: c.delete(f"/api/v1/tokens/{self.child_token()}", headers=h),
            "DELETE /workspaces/{W}": lambda: c.delete(f"/api/v1/workspaces/{W}", headers=h),
        }
        return calls[route]()

    def call_token_delete(self, bearer: str) -> object:
        """Row 22: revoke a token the caller can see, so the target exists whatever the caller is."""
        target = self.child_token()
        return self.client.delete(f"/api/v1/tokens/{target}", headers=auth(bearer))


# -- Table 1: the scope ladder, actor is the owner ------------------------------------------
T1_ROUTES = [
    "GET /auth/me",
    "GET /tokens",
    "GET /workspaces/{W}",
    "GET /workspaces/{W}/notes",
    "GET /notes/{N}",
    "GET /notes/{N}/backlinks",
    "GET /workspaces/{W}/search",
    "GET /workspaces/{W}/tags",
    "GET /workspaces/{W}/export",
    "GET /attachments/{F}",
    "POST /workspaces/{W}/notes",
    "PATCH /notes/{N}",
    "DELETE /notes/{N}",
    "DELETE /notes/{N}?purge",
    "POST /notes/{N}/attachments",
    "DELETE /attachments/{F}",
    "POST /workspaces/{W}/import",
    "POST /workspaces/{W}/tags",
    "DELETE /tags/{T}",
    "POST /workspaces",
    "PATCH /workspaces/{W}",
    "DELETE /tokens/{child}",
    "DELETE /workspaces/{W}",
]

READ_ONLY = {
    "GET /auth/me",
    "GET /tokens",
    "GET /workspaces/{W}",
    "GET /workspaces/{W}/notes",
    "GET /notes/{N}",
    "GET /notes/{N}/backlinks",
    "GET /workspaces/{W}/search",
    "GET /workspaces/{W}/tags",
    "GET /workspaces/{W}/export",
    "GET /attachments/{F}",
}
ADMIN_ONLY = {"DELETE /workspaces/{W}"}


def _t1_expected(route: str, scope: str) -> int:
    if route in READ_ONLY:
        return 200
    if route in ADMIN_ONLY:
        return 403 if scope in {"read", "write"} else 204
    if scope == "read":
        return 403
    if route == "DELETE /tokens/{child}":
        return 204
    return {"POST /workspaces/{W}/notes": 201, "PATCH /notes/{N}": 200, "DELETE /notes/{N}": 204,
            "DELETE /notes/{N}?purge": 204, "POST /notes/{N}/attachments": 201,
            "DELETE /attachments/{F}": 204, "POST /workspaces/{W}/import": 200,
            "POST /workspaces/{W}/tags": 201, "DELETE /tags/{T}": 204, "POST /workspaces": 201,
            "PATCH /workspaces/{W}": 200}[route]


@pytest.mark.parametrize("scope", ["read", "write", "admin"])
@pytest.mark.parametrize("route", T1_ROUTES)
def test_t1_scope_ladder(db_client, route, scope):
    world = World(db_client)
    token = world.token(LADDER[scope])
    response = world.call(route, token)
    assert response.status_code == _t1_expected(route, scope), f"{route} with {scope}: {response.text}"


# -- Table 2: the role gate, actor is a member holding admin scope ---------------------------
T2_ROUTES = [
    "GET /workspaces/{W}",
    "GET /notes/{N}",
    "GET /workspaces/{W}/export",
    "GET /attachments/{F}",
    "POST /workspaces/{W}/notes",
    "PATCH /notes/{N}",
    "DELETE /notes/{N}?purge",
    "POST /notes/{N}/attachments",
    "POST /workspaces/{W}/import",
    "DELETE /workspaces/{W}",
    "GET /auth/me",
    "DELETE /tokens/{child}",
]


def _t2_expected(route: str, role: str) -> int:
    if route in {"GET /workspaces/{W}", "GET /notes/{N}", "GET /workspaces/{W}/export", "GET /attachments/{F}"}:
        return 200
    if route in {"GET /auth/me", "DELETE /tokens/{child}"}:
        return 200 if route == "GET /auth/me" else 204
    if route == "DELETE /workspaces/{W}":
        return 204 if role == "owner" else 403
    if role == "viewer":
        return 403
    return {"POST /workspaces/{W}/notes": 201, "PATCH /notes/{N}": 200, "DELETE /notes/{N}?purge": 204,
            "POST /notes/{N}/attachments": 201, "POST /workspaces/{W}/import": 200}[route]


@pytest.mark.parametrize("role", ["viewer", "editor", "owner"])
@pytest.mark.parametrize("route", T2_ROUTES)
def test_t2_role_gate(db_client, route, role):
    world = World(db_client)
    user, token = world.member(role)
    if route == "DELETE /tokens/{child}":
        # Table 2 row 12 is B revoking B's own token, so the target has to belong to B.
        target = db_client.post(
            "/api/v1/tokens",
            json={"name": "child", "scopes": ["admin"]},
            headers=auth(user["access_token"]),
        ).json()["id"]
        response = db_client.delete(f"/api/v1/tokens/{target}", headers=auth(token))
    elif route == "GET /auth/me":
        response = db_client.get("/api/v1/auth/me", headers=auth(token))
    else:
        response = world.call(route, token)
    assert response.status_code == _t2_expected(route, role), f"{route} as {role}: {response.text}"


# -- Table 3: minting ------------------------------------------------------------------------
def _mint(client: TestClient, bearer: str, scopes: list[str], lifetime: int | None = None):
    payload: dict = {"name": "child", "scopes": scopes}
    if lifetime is not None:
        payload["expires_in_days"] = lifetime
    return client.post("/api/v1/tokens", json=payload, headers=auth(bearer))


def _instant(value: str) -> datetime:
    """Parse either rendering of the same moment: trailing Z, or a local offset."""
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _token_with_lifetime(client: TestClient, session: str, days: int | None) -> tuple[str, str | None]:
    payload: dict = {"name": "parent", "scopes": ["read", "write", "admin"]}
    if days is not None:
        payload["expires_in_days"] = days
    response = client.post("/api/v1/tokens", json=payload, headers=auth(session))
    assert response.status_code == 201, response.text
    return response.json()["token"], response.json().get("expires_at")


@pytest.mark.parametrize(
    "case,caller,requested,lifetime,expected",
    [
        ("T3.1", "session", ["read"], None, 201),
        ("T3.2", "session", ["read", "write", "admin"], None, 201),
        ("T3.3", "session", ["nonsense"], None, 422),
        ("T3.4", "read", ["read"], None, 201),
        ("T3.5", "read", ["write"], None, 403),
        ("T3.6", "read", ["admin"], None, 403),
        ("T3.7", "read", ["read", "admin"], None, 403),
        ("T3.8", "write", ["read"], None, 201),
        ("T3.9", "write", ["read", "write"], None, 201),
        ("T3.10", "write", ["admin"], None, 403),
        ("T3.11", "admin", ["read", "write", "admin"], None, 201),
        ("T3.12", "short", ["read"], 365, 201),
        ("T3.13", "short", ["read"], None, 201),
        ("T3.14", "short", ["read"], 1, 201),
        ("T3.15", "forever", ["read"], 365, 201),
    ],
)
def test_t3_minting(db_client, case, caller, requested, lifetime, expected):
    world = World(db_client)
    session = world.owner["access_token"]
    if caller == "session":
        response = _mint(db_client, session, requested, lifetime)
    elif caller in {"read", "write", "admin"}:
        response = _mint(db_client, world.token(LADDER[caller]), requested, lifetime)
    elif caller == "short":
        parent, parent_expiry = _token_with_lifetime(db_client, session, 1)
        response = _mint(db_client, parent, requested, lifetime)
        if response.status_code == 201:
            # Compare instants, not strings: a session-minted token renders with Z and a
            # token-minted one with the local offset, which is a separate rendering defect.
            child_expiry = _instant(response.json()["expires_at"])
            if lifetime is None or lifetime > 1:
                assert child_expiry == _instant(parent_expiry), f"{case}: child outlives its parent"
    else:  # forever
        parent, _ = _token_with_lifetime(db_client, session, None)
        response = _mint(db_client, parent, requested, lifetime)
        if response.status_code == 201:
            child_expiry = datetime.fromisoformat(response.json()["expires_at"].replace("Z", "+00:00"))
            assert child_expiry > datetime.now(UTC) + timedelta(days=360), f"{case}: lifetime was dropped"
    assert response.status_code == expected, f"{case}: {response.text}"


# -- Table 4: what a route matrix cannot express ---------------------------------------------
def _owner_id(world: World) -> uuid.UUID:
    me = world.client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"]))
    assert me.status_code == 200, me.text
    return uuid.UUID(me.json()["id"])


def test_the_workspace_survives_the_creator_leaving_it(db_client):
    """An owner_id check would make this workspace undeletable by anyone, which is worse than a
    promoted owner deleting something they were promoted to own."""
    world = World(db_client)
    second = register(db_client, f"second-{uuid.uuid4().hex[:8]}@example.com")
    added = db_client.post(
        f"/api/v1/workspaces/{world.workspace}/members",
        json={"email": second["email"], "role": "editor"},
        headers=auth(world.owner["access_token"]),
    )
    assert added.status_code == 201, added.text
    second_id = db_client.get("/api/v1/auth/me", headers=auth(second["access_token"])).json()["id"]
    promoted = db_client.patch(
        f"/api/v1/workspaces/{world.workspace}/members/{second_id}",
        json={"role": "owner"},
        headers=auth(world.owner["access_token"]),
    )
    assert promoted.status_code == 200, promoted.text
    me = db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()
    left = db_client.delete(
        f"/api/v1/workspaces/{world.workspace}/members/{me['id']}",
        headers=auth(world.owner["access_token"]),
    )
    assert left.status_code == 204, left.text
    deleted = db_client.delete(f"/api/v1/workspaces/{world.workspace}", headers=auth(second["access_token"]))
    assert deleted.status_code == 204, deleted.text


def test_t4_1_attachment_route_needs_read_scope(db_client):
    from api.core.deps import Principal
    from api.core.errors import Forbidden
    from api.db.base import get_session
    from api.db.models import User
    from api.routers.attachments import _attachment_for

    world = World(db_client)
    principal = Principal(user=User(id=_owner_id(world)), scopes=frozenset(), kind="token", quota_key="t")
    generator = db_client.app.dependency_overrides[get_session]()
    session = next(generator)
    try:
        with pytest.raises(Forbidden):
            _attachment_for(session, principal, uuid.UUID(world.attachment))
    finally:
        generator.close()


def test_t4_2_attachment_route_returns_the_row_with_read_scope(db_client):
    from api.core.deps import Principal
    from api.db.base import get_session
    from api.db.models import User
    from api.routers.attachments import _attachment_for

    world = World(db_client)
    principal = Principal(user=User(id=_owner_id(world)), scopes=frozenset({"read"}), kind="token", quota_key="t")
    generator = db_client.app.dependency_overrides[get_session]()
    session = next(generator)
    try:
        row = _attachment_for(session, principal, uuid.UUID(world.attachment))
    finally:
        generator.close()
    assert str(row.id) == world.attachment


def test_t4_3_has_scope_expands_the_ladder():
    from api.core.deps import Principal, has_scope
    from api.db.models import User

    principal = Principal(user=User(id=uuid.uuid4()), scopes=frozenset({"read", "write"}), kind="token", quota_key="t")
    assert has_scope(principal, "read") is True


def test_t4_4_has_scope_refuses_a_higher_scope():
    from api.core.deps import Principal, has_scope
    from api.db.models import User

    principal = Principal(user=User(id=uuid.uuid4()), scopes=frozenset({"read", "write"}), kind="token", quota_key="t")
    assert has_scope(principal, "admin") is False


def test_t4_5_a_session_holds_every_scope():
    from api.core.deps import Principal, has_scope
    from api.db.models import User

    principal = Principal(user=User(id=uuid.uuid4()), scopes=frozenset({"read", "write", "admin"}), kind="session", quota_key="s")
    assert has_scope(principal, "admin") is True


def test_t4_6_has_scope_checks_a_sessions_scopes():
    """A session principal answers from its scopes like a token does: a session holding only
    read does not hold write or admin."""
    from api.core.deps import Principal, has_scope
    from api.db.models import User

    principal = Principal(user=User(id=uuid.uuid4()), scopes=frozenset({"read"}), kind="session", quota_key="s")
    assert has_scope(principal, "read") is True
    assert has_scope(principal, "write") is False
    assert has_scope(principal, "admin") is False


def test_t4_7_a_session_token_claiming_read_cannot_revoke_a_token(db_client):
    """The security repro: a session JWT carrying scopes=["read"] must not revoke a token,
    because revoke needs write."""
    from api.core.security import create_access_token

    world = World(db_client)
    owner_id = db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()["id"]
    read_session = create_access_token(uuid.UUID(owner_id), scopes=["read"])
    child = world.child_token()
    revoked = db_client.delete(f"/api/v1/tokens/{child}", headers=auth(read_session))
    assert revoked.status_code == 403, revoked.text


def test_t4_8_an_unclaimed_session_holds_everything_and_an_unrecognized_claim_holds_nothing(db_client):
    """A session JWT that claims no scopes keeps the full ladder; one that claims a name the
    ladder does not know holds nothing, rather than widening to everything."""
    from api.core.deps import ALL_SCOPES, _session_principal
    from api.core.security import create_access_token
    from api.db.base import get_session

    world = World(db_client)
    owner_id = uuid.UUID(db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()["id"])
    # The generator has to be closed, not just dropped: an open session sits idle in transaction
    # and its read lock blocks the next case's TRUNCATE, which is what made this file hang.
    sessions = get_session()
    try:
        session = next(sessions)
        unclaimed = _session_principal(session, create_access_token(owner_id))
        assert unclaimed.scopes == ALL_SCOPES
        bogus = _session_principal(session, create_access_token(owner_id, scopes=["bogus"]))
        assert bogus.scopes == frozenset()
    finally:
        sessions.close()


def test_t4_9_a_session_token_claiming_read_is_held_to_read_on_the_routes(db_client):
    """The security repro end to end: a session JWT claiming read can read, but the routes no
    longer let it past the write and admin scope checks just because it is a session."""
    from api.core.security import create_access_token

    world = World(db_client)
    owner_id = db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()["id"]
    read_session = create_access_token(uuid.UUID(owner_id), scopes=["read"])
    assert world.call("GET /notes/{N}", read_session).status_code == 200
    assert world.call("PATCH /notes/{N}", read_session).status_code == 403
    audit = db_client.get(f"/api/v1/workspaces/{world.workspace}/audit", headers=auth(read_session))
    assert audit.status_code == 403, audit.text


def test_t4_10_a_narrowed_session_cannot_mint_a_wider_token(db_client):
    """Minting is not a way around the claim: a session whose token says ["read"] may not create
    an api token holding admin, and may still mint one that holds no more than it does."""
    from api.core.security import create_access_token

    world = World(db_client)
    owner_id = uuid.UUID(db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()["id"])
    read_session = create_access_token(owner_id, scopes=["read"])
    wider = db_client.post(
        "/api/v1/tokens", json={"name": "wider", "scopes": ["admin"]}, headers=auth(read_session)
    )
    assert wider.status_code == 403, wider.text
    same = db_client.post(
        "/api/v1/tokens", json={"name": "same", "scopes": ["read"]}, headers=auth(read_session)
    )
    assert same.status_code == 201, same.text


def test_t4_11_listing_tokens_and_your_own_audit_needs_read(db_client):
    """GET /tokens and GET /audit/me read the account's private history, so they ask for the read
    scope like their sibling routes, while a session that claims nothing still passes."""
    from api.core.security import create_access_token

    world = World(db_client)
    owner_id = uuid.UUID(db_client.get("/api/v1/auth/me", headers=auth(world.owner["access_token"])).json()["id"])
    unclaimed = create_access_token(owner_id)
    assert db_client.get("/api/v1/tokens", headers=auth(unclaimed)).status_code == 200
    assert db_client.get("/api/v1/audit/me", headers=auth(unclaimed)).status_code == 200

    nothing = create_access_token(owner_id, scopes=["bogus"])
    assert db_client.get("/api/v1/tokens", headers=auth(nothing)).status_code == 403
    assert db_client.get("/api/v1/audit/me", headers=auth(nothing)).status_code == 403

    read_session = create_access_token(owner_id, scopes=["read"])
    assert db_client.get("/api/v1/tokens", headers=auth(read_session)).status_code == 200
    assert db_client.get("/api/v1/audit/me", headers=auth(read_session)).status_code == 200
