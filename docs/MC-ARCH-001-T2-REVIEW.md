# MC-ARCH-001 T-2 review: the sync contract, and the server half of it

Status: written 2026-12-11, during the change it reviews. Base: `origin/main` at `42db95b`.
Honest note on ordering: the verification below happened before any code was written, but this
document was compiled at the end of the session rather than before the first line, which is the order
T-1 was done in and the order the mission asks for. The content is the record of what was checked and
what was built; the sequence was not what it should have been.

## 1. What I verified before writing anything

| Claim I was about to build on | How I checked it | Result |
| --- | --- | --- |
| A note already has a place to keep the device's id | `services/api/api/db/models.py` (`Note.external_id`), `migrations/versions/0005_external_ids.py` | Confirmed: `external_id text`, with a unique partial index on `(workspace_id, external_id)`. The backup importer already keys on it, so the device id needed no new column and no renumbering |
| The device's ids are not uuids | `lib/notes.ts`, `uid()` | Confirmed: a base36 string plus a timestamp. A client-supplied uuid would have meant renumbering every existing note, which is why the decision landed on `external_id` |
| A write can be made conditional in one statement | `routers/notes.py`, the `update(...).where(revision == expected)` claim | Confirmed, and `tests/test_note_concurrency.py` proves four threads produce one 200 and three 409 |
| Which side effects a note write must run | `routers/notes.py` `create_note` and `patch_note` | `sync_tags`, `sync_links`, `resolve_title`, `retitle_links`, `clean_explicit_tags`, and one `record(...)` audit row. The sync path calls the same helpers rather than reimplementing them |
| How the audit row is written | `api/core/audit.py` | `record(session, action, principal=..., workspace_id=..., target_type=..., target_id=..., detail=...)`, staged in the transaction that commits the change |
| The migration chain and its downgrade discipline | `migrations/versions/`, `.github/workflows/ci.yml` (`downgrade base` must leave zero tables) | Confirmed: new revision must revises `0008_tag_corrections` and drop only what it created |
| The scope gate a writing route needs | `api/core/deps.py`, `require_workspace` | Confirmed: `require_workspace("editor")` gives a `WorkspaceAccess` with the workspace, role and principal, and refuses a viewer |
| What HTTP says about a failed `If-Match` | MDN's `If-Match` reference, fetched 2026-12-11 | `412 Precondition Failed`. The owner decided to keep the API's `409` and document it (ADR-0030 section 6) |
| The tests can run here at all | a local PostgreSQL 16 through the `pgserver` package, plus a local shim for `datetime.UTC` (this box has Python 3.10, the code needs 3.11+) | Confirmed: the full suite runs, 395 passed |

## 2. What the accepted ADR left open, and how I settled it

Each of these is a real decision, small enough not to need its own ADR, recorded here so it can be
disagreed with:

1. **The cursor is a bigserial on the change log.** `updated_at` ties and `revision` restarts per
   note, so neither can order a workspace. A client's cursor is the highest change id it has applied.
2. **Existing notes get one change row each, in the migration.** Otherwise the first sync needs a
   separate "send everything" path, which is a second implementation of the same thing and the place
   two code paths drift.
3. **The replay key is `(workspace_id, note_id, client_id, base_revision)`, unique where `client_id`
   is not null.** Two devices sending the same base revision are different writes; one device sending
   the same base revision twice is one write answered twice.
4. **A delete is a tombstone with the revision bumped**, so the next delta from a device that had not
   seen the delete conflicts instead of resurrecting the note.
5. **Editing a note deleted elsewhere is a conflict, not a resurrection.** The person's text is not
   lost: the client keeps it as a second note, which is the rule ADR-0004 already sets.
6. **A repeated delete applies rather than erroring.** Deleting something already deleted is not a
   failure; the tombstone is there.
7. **Only an upsert can create, and a create needs a title.** A `restore` of a note the server has
   never seen is a client bug, and saying so is cheaper than guessing.
8. **One commit per delta, not per batch.** A delta that fails validation must not take the ones
   before it down with it; a batch is a convenience, not a transaction.
9. **The endpoint needs the `editor` role**, because the same call writes. A read-only device would
   need a scope, and scopes are ADR-0033's business, which is accepted but not implemented.
10. **The audit trail distinguishes the paths**: a create through sync is `note.create` with
    `detail.via = "sync"`, and an update, delete or restore is `note.sync` with the op. One row per
    mutation, and the row says where it came from.

## 3. What could break

| Risk | How likely | What I did about it |
| --- | --- | --- |
| The backfill in the migration runs on a large table | Low today (the deployed workspace holds a handful of notes) | It is one `insert ... select` with no per-row work. On a corpus where it matters, the same statement is still the cheapest correct thing |
| The partial unique index on the replay key collides for a legitimate second write | Low | The key includes the note, the client and the base revision, which together name one write. Two different writes from one device cannot share a base revision, because the first moves the revision |
| A delta batch half-applies | By design | Each delta commits on its own, and the response says which applied and which did not, so the client retries exactly what failed |
| The new route breaks the documented contract | Certain if the docs were not updated | The doc-truth gate from T-1 fails when a mounted route is undocumented, and it did fail until `API_REFERENCE.md` gained the section |
| The new table breaks the schema test | Certain | `test_models.py` asserts the exact table set; it gained `note_changes`. That is a test changing with the schema, not a test bent to pass |
| A test that cannot fail | Possible | Two deliberate mutations, section 5 |

## 4. What I am not sure about

- **Tombstone retention.** ADR-0030 says 30 days, but nothing deletes old change rows yet. That is a
  job (Phase 1 in the roadmap), and until it exists the table grows. Stated in the report rather than
  left to be discovered.
- **Whether a pull should need `editor`.** It is the honest consequence of one endpoint doing both
  jobs. If a read-only client ever matters, the endpoint should split, and that is a decision for
  ADR-0033's implementation rather than something to guess now.
- **Whether the client will want `changes` to include notes it already has.** It receives every
  change above its cursor, including its own writes echoed back. That is simple and idempotent; a
  server-side filter per client would be smaller on the wire and more state to keep. Phase 1 keeps it
  simple.
- **The 3 pre-existing test failures** in `test_token_lifetime.py` under Python 3.10: they are
  `datetime.fromisoformat("…Z")`, which 3.10 does not parse and 3.12 does. I confirmed they fail on a
  clean `origin/main` in the same environment, so they are not mine, and I did not "fix" them by
  loosening anything.

## 5. What the checks returned

| Check | Result |
| --- | --- |
| `pytest tests/test_sync_decide.py tests/test_sync.py` | 26 passed |
| `pytest` (whole API suite, real PostgreSQL attached) | 395 passed, 3 failed (the pre-existing 3 above) |
| `ruff check .` (0.17.6, as CI runs it) | All checks passed |
| The doc-truth gate from T-1 | failed when the route and the table existed without their documentation, passed once both were written |
| The tests can fail, mutation 1: a stale base overwrites instead of conflicting | 5 failed (`test_a_stale_or_future_base_is_a_conflict[1|2|4|99]`, `test_a_stale_base_returns_the_server_copy_instead_of_overwriting`) |
| The tests can fail, mutation 2: the replay check removed | 1 failed (`test_a_replayed_delta_is_answered_not_applied_twice`) |
| Both restored | 26 passed |

## 6. What is deliberately not in this change

- **The client.** No outbox, no API client, no setting in the app. The endpoint is additive and
  nothing calls it, so the app on `main` behaves exactly as it did.
- **The scope vocabulary.** ADR-0033 is accepted; no route declares a scope yet, and
  `SECURITY_MODEL.md` still describes the ladder, because that is what the code has.
- **Tombstone retention, attachment sync, and the multi-space mapping.** Each is its own decision,
  named in ADR-0030 section 4.
- **Any deploy.** Nothing here touches the live service until someone merges and pushes.

## 7. Rollback

One migration that creates one table and inserts rows into it, one model class, one service module,
one schema module, one router mounted under `/api/v1`, and two test files. `alembic downgrade 0008`
drops the table and leaves the 16 tables that existed before it untouched, which the `downgrade base`
CI job verifies on every push. No existing table, route or response changes shape.
