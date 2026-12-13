# MC-ARCH-001 execution review: T-1 and the T-2 groundwork

Status: review written before the change it reviews, 2026-12-11, by the agent executing the mission. Base commit `183216f1ac587bfe96bb012041cce17668821b20`. The mission's own rules are the bar: no big-bang, no speculative replacement, no silent data mutation, no feature without a test, nothing destructive without backup and rollback.

This is the plan I am implementing against, kept in the repository so the change can be judged against what it said it would do.

## 1. What I verified before planning, and where

| Claim I was about to rely on | How I checked it | Result |
| --- | --- | --- |
| `If-Match` mismatch means `412 Precondition Failed`, compared strongly, and `*` is allowed | MDN's `If-Match` reference, fetched 2026-12-11 (`developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match`) | Confirmed: 412 on mismatch, strong comparison, weak tags never match |
| What the API actually answers on a stale revision | `services/api/api/routers/notes.py`, `_revision_from_if_match` and the `patch_note` body | `428` when the header is missing, `409` with `details.current` when the revision is stale. **This deviates from 412** and is a decision for ADR-0030, not something I change |
| The revision check is atomic, not read-then-write | `services/api/api/routers/notes.py`, the `update(...)` statement that matches only on the loaded revision; `services/api/tests/test_note_concurrency.py` (four threads, one 200 and three 409) | Confirmed: one statement decides the winner |
| Token scopes are stored as a JSONB list, so a finer model needs no column change | `api/db/models.py`, `ApiToken.scopes`; `migrations/0001_initial.py` | Confirmed: `scopes jsonb not null default '[]'` |
| Escalation is already blocked at mint time | `api/routers/tokens.py`, `create_token` (subset check and the parent-expiry cap) | Confirmed |
| There is exactly one place a route asks about scope | `api/core/deps.py`, `has_scope`, `ROLE_SCOPE`, `require_workspace`, `require_note` | Confirmed: routes check a role, the role maps to one ladder scope |
| The app's local write path can carry an outbox without changing storage | `lib/store.ts` (`writeDoc`, `updateDoc`, `writeIfRevision`, `putRecords`), `lib/write-queue.ts` (a serial queue over operations), `lib/merge-notes.ts` (pure three-way merge with conflict copies) | Confirmed: writes are already ordered per document and conflicts already produce a second note |
| How many routes are mounted | parsed `@router.<method>(` across the 11 router modules plus the mounts in `api/main.py` | 50 routes: 49 under `/api/v1` plus the root `/health` alias. The figure in `docs/API_REFERENCE.md` is right |
| The API test suite runs here | `python -m pytest -q` in `services/api` on the local interpreter | 101 passed, 262 skipped. The skips are the Postgres-backed cases; this box has Python 3.10 and the code needs 3.11+ (`datetime.UTC`), so I ran with a local shim. CI runs the same suite on 3.12 with a real Postgres |

## 2. What T-1 changes

1. `services/api/tests/test_doc_truth.py` (new): four checks, standard library only, no app import, so it runs in the `api` CI job on every push and can be run on its own.
   - every `ADR-NNNN` reference in the repository resolves to an ADR file or to a row in the new index;
   - every table a document writes as DDL exists in a migration, unless the section it sits under is marked `[PLANNED]`;
   - every route in `docs/API_REFERENCE.md` outside the planned section is mounted, every mounted route is documented, and no route in the planned section is mounted;
   - the IndexedDB version and the settings schema version stated in `docs/DATABASE_SCHEMA.md` match the constants in `lib/store.ts` and `lib/settings.ts`.
2. `docs/adr/README.md` (new): the index the ADR check resolves against, with the status of every ADR, including the six proposed ones.
3. Drift repairs from `ARCHITECTURE_GAP_ANALYSIS.md` section 11: the browser schema and settings versions, the two stores nobody documented, the "in review (PR #3)" line, the scopes `SECURITY_MODEL.md` claims, the stale `TESTING.md` paragraphs, a pointer on the superseded `ROADMAP.md`, and the `[PLANNED]` markers on the schema sections that hold no table.
4. One stale docstring in `services/api/tests/test_scope_matrix.py` that says its cases are expected to be red. The scope model it describes is implemented (`deps.py`, `tokens.py`), so the sentence is false and a reader would believe the suite is failing.

## 3. What the T-2 groundwork changes

Two ADRs, both `Status: proposed`, both with the decision left to the owner and the consequences written out:

- `docs/adr/0030-sync-contract.md`: the delta envelope, ordering, idempotency, conflict handling, and the one place the API deviates from HTTP semantics (409 instead of 412).
- `docs/adr/0033-fine-grained-scopes.md`: the scope vocabulary, how it expands onto today's ladder so existing tokens keep working, the per-route requirement, and the migration and rollback.

Neither ADR is applied. No code, no migration, no route changes.

## 4. What could break

| Risk | How likely | What I do about it |
| --- | --- | --- |
| The doc-truth test fails on a claim that is actually fine (a false positive), turning CI red for a wording problem | Medium: the route and table checks depend on parsing markdown | Keep every check narrow and make each failure name the file, the line and the fix. A test that cries wolf gets deleted, so a false positive is a real defect in the test |
| The test rots when a document is restructured | Medium | The `test_the_documents_are_read_at_all` guard fails loudly if a parser stops finding anything, instead of passing silently on an empty set |
| A doc repair loses information | Low | Edits are additive or corrective; nothing is deleted except sentences that are false, and each is replaced with the true one |
| The `[PLANNED]` marker becomes a way to hide a wrong claim | Medium | The marker is only accepted on a section heading, never inline, so it is visible in the table of contents of the file |
| The ADR index and the ADR files drift apart | Low | The index check runs in both directions: a file must be listed, and a listed number must either have a file or say `reserved` |
| Editing a test docstring counts as a code change | Low, but it is a judgement call | It is one sentence of prose in a docstring, no assertion touched. Stated here so it can be reverted on its own if the owner disagrees |
| Python 3.10 on this box makes the full suite unrepresentative | Certain | The new test imports nothing from the app, so it behaves the same on 3.10 and 3.12. The rest of the suite is CI's job and I say so rather than claiming a green run I did not get |

## 5. What I am not sure about, stated rather than smoothed over

- **Whether CI is green on `183216f`.** Workflow runs are not in the repository and this box has no token. The scope matrix's docstring says its cases are red; `deps.py` and `tokens.py` say the model is implemented. I believe the docstring is stale and I fix the sentence, but I cannot prove the suite is green from here, and the repair is a documentation change, not evidence.
- **Whether the owner wants 412 instead of 409.** It is his API and his client; ADR-0030 lays out the three options and recommends keeping 409 for now, because changing a status code on a deployed API is a compatibility decision, not a cleanup.
- **How much of `DATABASE_SCHEMA.md` sections 3 to 8 is accurate beyond the tables.** I check the table names, not every column. A column-level check would need a schema parser and would fail on the planned tables anyway; the honest scope is the one the test states.
- **Whether the six proposed ADRs are the right six.** They are the decisions I could not make for him. If he wants a different split, the index is the place to change it.

## 6. Test plan

- `python -m pytest services/api/tests/test_doc_truth.py -q` on its own: must pass.
- `python -m pytest -q` in `services/api`: the same 101 passed and 262 skipped as the baseline, plus the new file.
- The test must fail when it should: I break each check deliberately (a fake ADR reference, a fake table, a fake route, a wrong version) and confirm the failure message names the offender, then restore. A check that cannot fail is not a check.

## 7. Rollback

One commit, documentation and one new test file. Reverting it restores the previous documents and removes the test. Nothing in it runs at request time, nothing touches data, and no migration is involved.

## 8. What the checks returned

Run on 2026-12-11 against this change, in `services/api`, on a Python 3.10 interpreter with a local
shim for `datetime.UTC` (the code targets 3.11+; CI runs 3.12):

| Check | Command | Result |
| --- | --- | --- |
| The new tests, alone | `python -m pytest tests/test_doc_truth.py -q` | 9 passed |
| The whole API suite | `python -m pytest -q` | 110 passed, 262 skipped (baseline before the change: 101 passed, 262 skipped; the skips are the Postgres-backed cases, which only the `api-postgres` CI job can run) |
| Lint, as CI runs it | `ruff check .` with ruff 0.17.6 | All checks passed |
| The checks can fail | four deliberate mutations: a reference to an ADR number that does not exist, a `create table ghost_table`, a `GET /ghost-route` row, and the database version set back to 2 | Each made exactly one test fail, each failure message named the offender, and each passed again once restored |

Two things this did not establish, and they stay open: CI's own result on this commit, and whether the
Postgres-backed cases are green (they skip here). Both are the `api-postgres` job's job, and the pull
request will show them.
