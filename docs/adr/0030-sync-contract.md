# ADR-0030: The sync contract

- Status: **accepted**, 2026-12-11, on the owner's instruction.
- Date: 2026-12-11
- Decided by: the owner (Ahmed), in reply to the four questions below: "امشي بتوصياتك" (go with your recommendations). The recommendations are what this record adopts; the alternatives stay in section 6 as the record of what was not chosen.
- Relates to: ADR-0004 (explicit sync, no silent merge), ADR-0006 (the app stands alone), ADR-0007 (the app connects to the backend, with five acceptance criteria), ADR-0033 (the scopes a sync client holds).
- Evidence for every claim here: `services/api/api/routers/notes.py` (`If-Match`, the atomic revision update, the 409 body), `services/api/tests/test_note_concurrency.py`, `lib/store.ts`, `lib/write-queue.ts`, `lib/merge-notes.ts`.

## 1. The problem this settles

Two stores hold the same notes and neither knows about the other. The device has a whole notebook per space in IndexedDB; the server has one row per note with a revision. ADR-0007 says they will meet. Nobody has written down what crosses the wire, in what order, what happens when both sides changed the same note, or what a client does when the server says no.

Without that, the first person to connect a device either duplicates every note or loses one, and both failures are silent.

## 2. What already exists, and therefore what this contract must fit

| Fact | Where | Consequence for the contract |
| --- | --- | --- |
| Every local write ends in a committed IndexedDB transaction, ordered per document by a serial queue | `lib/store.ts`, `lib/write-queue.ts` | The outbox can be built from writes that already exist; nothing needs a second write path |
| A local merge already keeps both copies when two tabs edit one note | `lib/merge-notes.ts` (pure, tested) | The conflict outcome the person sees can be the same one they already get between two tabs |
| `PATCH /notes/{id}` requires `If-Match: <revision>` and answers `428` without it | `routers/notes.py`, `_revision_from_if_match` | A sync client cannot write blind; it must hold the revision it last saw |
| A stale revision answers `409` with `error.details.current` holding the server's note | same file, plus `test_note_concurrency.py` | The client can resolve a conflict in one round trip instead of re-reading |
| The winner of two simultaneous writes is decided by one SQL statement, not read-then-write | same file | The server needs no locks or advisory leases for this |
| `POST /workspaces/{wid}/notes` creates a row with a **new** server id | same file, `create_note` | A note created offline has a device id and no server id; the contract needs a mapping or a client-chosen id |

That last row is the one real gap: the server's `notes` table has no `external_id` column for notes, although the backup importer uses `external_id` for the notes it imports (`api/services/backup.py`). Checked on the commit named above: the column exists on the import path, and the notes API does not expose it.

## 3. The contract (proposed)

One unit of sync is one note delta. Never a notebook, never a whole space.

```
POST /api/v1/workspaces/{wid}/sync
{
  "client_id": "…",                      // stable per device install, generated once
  "since": 41,                           // the last server cursor this client applied
  "deltas": [
    { "note_id": "…",                    // device id for a new note, server id afterwards
      "op": "upsert" | "delete" | "restore",
      "base_revision": 7,                // 0 for a note the server has never seen
      "client_updated_at": 1765453200000,
      "title": "…", "body": "…", "folder": "…",
      "properties": {}, "tags": ["…"], "pinned": false }
  ]
}
```

The answer, per delta, plus the server's own changes since the cursor:

```
{ "results": [ { "note_id": "…", "status": "applied", "revision": 8 }
             , { "note_id": "…", "status": "conflict", "current": { …full note… } }
             , { "note_id": "…", "status": "rejected", "field": "body", "reason": "…" } ],
  "changes": [ { …full note… } ],
  "cursor": 57,
  "has_more": false }
```

Rules, each with the failure it prevents:

1. **Per-note order, not global order.** The outbox sends a note's deltas in the order they happened and may interleave different notes. A global order would make one slow note block every other.
2. **Idempotent on `(note_id, base_revision)`.** A retried delta that already applied answers `applied` with the same revision. Without this, a dropped response duplicates a note.
3. **`base_revision: 0` means create.** The server assigns the revision and returns its id; the client stores the mapping. A second attempt with `base_revision: 0` for a note the server already has by that device id is a conflict, not a second note.
4. **A conflict never overwrites.** The server returns its copy; the client keeps its own text as a second note using the existing merge helper and names it so the person can see it. This is ADR-0004 and it is already how two tabs behave.
5. **Deletes are tombstones until acknowledged.** A delete is a delta, not a disappearance. The device keeps the row with `deletedAt` set, which it already does.
6. **The local write path never waits on the network.** The outbox is written in the same transaction as the note, and drained opportunistically. If it never drains, the app is exactly the app it is today.
7. **A client that cannot authenticate keeps working.** No server, no token, no problem: the flag is off, or the token expired, and everything local still functions (ADR-0006).

## 4. What syncs in Phase 1, and what does not

| Data | Phase 1 | Why |
| --- | --- | --- |
| Notes: title, body, folder, properties, pinned, tags, deleted state | yes | The corpus, and the only thing a second device needs to be useful |
| Folders (as the set of folder names in use) | yes, derived from notes | A folder is a string on a note; there is no folder table to sync |
| Attachment bytes | no, backup file only | 25 MB per file against a free tier; a separate decision with its own cost |
| Per-note revisions (the device's version history) | no | The server has no revisions table; the backup file carries them |
| Settings and preferences | no | ADR-0012 amendment 1 keeps them device-level until this contract proves itself |
| Spaces | one space per workspace in Phase 1 | Multi-space mapping needs its own decision; one space keeps the first version honest |

## 5. 409 or 412: the question, and the answer

RFC 9110 says a failed `If-Match` is `412 Precondition Failed`; MDN's reference says the same (checked 2026-12-11, `developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match`). The API answers `409 Conflict` today, with the current note in `error.details.current`, and `services/api/tests/test_note_concurrency.py` asserts it.

| Option | What it means | Cost |
| --- | --- | --- |
| **A. Keep 409** (recommended for now) | Document the deviation in `API_REFERENCE.md`, keep the tests, keep the useful body | A reader who knows HTTP expects 412 and may treat 409 as retryable |
| B. Move to 412 | Standards-correct; keep the same body | Any existing client that special-cases 409 breaks; the tests change; the API is already deployed |
| C. Answer 412 and keep 409 behind a version | Both work during a transition | Two behaviours to test and document for the life of v1 |

My recommendation is A, with one addition: state the deviation in the contract document rather than leaving it to be discovered. The body carries more information than the status code, and the client is not yet written, so the cost of B is small now and grows later; if he wants the standard, now is the cheapest moment to take it.

## 6. The decisions, and what was not chosen

All four were put to the owner on 2026-12-11 and he took the recommendation on each. The rejected
options stay here so a later reader can see what was weighed rather than only what won.

**1. A stale revision answers 409, not 412.** The deviation from RFC 9110 is documented in
`API_REFERENCE.md` rather than left to be discovered, because the body carries the current note and
that is worth more to a client than the status code. Not chosen: moving to 412 (standards-correct,
breaks any client that special-cases 409, and the API is already deployed), and answering both behind
a version (two behaviours to test for the life of v1). Revisit if a client ever treats 409 as
retryable.

**2. One batch endpoint, not the existing note routes driven by an outbox.** `POST
/workspaces/{wid}/sync` takes the deltas and returns the changes in one round trip, which is what a
phone coming back online needs, and it gives the server one place to apply the ordering rule.
Not chosen: reusing `POST`/`PATCH /notes`, which needs no new route but turns a reconnect into N
requests and has no cursor. The single-note routes stay, for edits made while online.

**3. The device's id is the note's identity on the server.** The delta carries `client_note_id` and
the server stores it as `notes.external_id`, which already exists with a unique index per workspace
and is already how the backup importer keeps the PWA id. That makes the outbox idempotent with no
mapping table, and it needs no change to the ids the app already generates (`lib/notes.ts`, `uid()`).
Not chosen: a client-supplied uuid, which would have required the device to renumber every existing
note.

**4. A tombstone lives 30 days**, matching the retention already stated in `DATABASE_SCHEMA.md`
section 9, so a phone that was off for a month still converges. Not chosen: keeping tombstones
forever (an unbounded table of deletions) or deleting them immediately (a device offline for a week
would resurrect what someone deleted).

**Settled by the implementation, not by the ADR:** a pull needs the `editor` role because the same
call can write. A read-only device would need its own scope, and that belongs with ADR-0033's
vocabulary rather than here.

## 7. Consequences

- The server gains a sync endpoint, a cursor and a client id, and the notes table gains the external id it already uses on the import path.
- The app gains an outbox, a client id, and a "connect a server" setting that is off by default.
- Nothing about local-only changes. The first version of this contract ships behind a flag and is proven on two browser contexts before it is offered to anyone.
- This contract forbids a silent merge and forbids server-first storage in Phase 1. Both are deliberate.

## 8. Rollback

The feature is behind a setting that is off by default. Turning it off stops the outbox and leaves the local notebook untouched, because the outbox never owns a note: the note is in `docs`/`workspace:<spaceId>` exactly as today. The server side is additive: a new route and a nullable column, removable by its own migration.
