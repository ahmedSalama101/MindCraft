# MC-ARCH-001 T-5 review: the server retrieval foundation

Status: written **before** the code, 2026-12-11. Base: `origin/main` at `72afd25` (the sidebar tag cloud),
plus the sync patches delivered earlier and not yet applied (see section 1).

## 1. Re-audit: what changed since the architecture audit (`183216f`)

Twenty commits and 61 files have landed. What that does to the findings I reported at 09:58:

| Finding at the audit | Now | Evidence |
| --- | --- | --- |
| Sync, accounts and a server connection in the app: **MISSING** | still missing on `main`; built and delivered as patches (batch endpoint, outbox, pull, switch off by default) | `services/api/api/routers/sync.py` and `lib/sync/` exist only in the patches, not in `origin/main` |
| AI: eleven features, no writes | **twelve**, and the assistant can now write a note into the notebook | `lib/ai.ts` (`write: "Write notes"`), `lib/ai-write.ts`, `components/AIPanel.tsx` |
| Import: backup JSON and single `.md` files | **plus an Obsidian vault importer** (`lib/vault-import.ts`, `lib/zip.ts`) | landed in the same merge as AI writing |
| Lists: a 50-row cap on search results | **gone**; lists are windowed (`lib/virtual.ts`, `components/VirtualList.tsx`) | the `feat/virtual-lists` merge |
| Graph: verified, unchanged | **improved** (a hub no longer throws notes out of the picture) | `d43dd8d` |
| Documentation drift: seven items repaired by T-1, gate on `main` | the seven are fixed and the gate runs; **new drift has appeared** for the features above, which no document describes yet | `docs/ARCHITECTURE.md`, `docs/MASTER_PRODUCT_SPEC.md`, `README.md` still list the older surfaces |
| Two ADRs numbered 0030 | **still colliding on `main`** (`0030-sync-contract.md` and `0030-virtualised-lists.md`); the fix is in a pending patch | `git ls-tree origin/main docs/adr` |
| Retrieval: browser only, server `mode=hybrid` answers 400 | unchanged, and this is what T-5 builds | `api/routers/search.py` |

Counts on `main`: 8 migrations, 16 tables, 50 routes. With the pending sync patch: 9, 17 and 51.

## 2. The one question I must not answer: who pays for the embeddings (ADR-0037)

Three shapes, and this change has to work under all three:

1. **The server's key.** The operator sets `EMBEDDING_API_KEY` on the API. Notes are embedded on the way
   in, search works for everyone on that server, and the bill is the operator's. Cheapest for the person,
   most expensive for whoever runs the instance, and it means note text reaches a provider the person did
   not choose.
2. **The person's key, held on the server.** Each workspace stores its own provider key, encrypted at
   rest, and the API embeds with it. The bill is theirs and the provider is their choice, at the cost of
   the server holding a key that can spend their money.
3. **The device's key, as today.** The browser already embeds with the person's own key and keeps the
   vectors in IndexedDB (`lib/semantic.ts`). Server-side retrieval would then send only the query vector,
   and no note text would leave the device at all.

What T-5 does about it: **ingestion and the query are both behind one `configured()` check.** No key means
no embeddings, no vectors, and search answers from full text alone with `partial: true`. Nothing in the
schema, the migration or the fusion knows which shape is in force; the key is a deployment setting, and
when shape 2 is chosen a per-workspace row added by a later migration.

The cost, so the choice can be made: shape 1 embeds every note once per workspace, and again after a model
change. A 10,000-note corpus of about 60 words is roughly 600,000 tokens, on the order of a cent at current
embedding prices, per embedding pass. Shape 2 is the same money per workspace, paid by its owner. Shape 3
costs the person what it costs today and needs no server key, but the server can then only search what a
device has already embedded and synced, and it cannot embed a note that never syncs.

One dimension, 1536, is what the migration fixes. Both providers the app already offers can produce it
(Gemini's embedding model takes an output dimension; OpenAI's large model is 1536), so fixing it does not
choose between them. A different dimension later is a new generation and its own migration, which is what
the `generation` column exists for.

### Decided, 2026-12-11 at 11:09

The owner chose option A: his own embedding key, revisited when the project takes money or a second workspace needs embeddings. Recorded as accepted in `docs/adr/0037-embedding-key-ownership.md`, with the two rejected options and their costs kept in its text. Nothing in the code below changes: the single `configured()` gate is the seam the decision fills.

## 3. What T-5 builds

- **Migration `0010_retrieval`**: `create extension vector`, `chunks`, `embeddings` with a `generation`
  column, and an HNSW index on cosine distance. Down drops both tables and leaves the extension in place,
  because another database may be using it. It revises `0009_note_changes`, which is in the pending sync
  patch: the chain has to stay linear, and two migrations revising `0008` would give Alembic two heads.
- **`api/services/chunking.py`**: the editor's own idea of a block, ported. Headings set a path; a
  paragraph, a list or a fence is a block; blocks are packed up to a character budget and a fence is never
  split. Fixed character windows are rejected because they cut a heading away from the text under it, and
  the heading is what a citation has to name.
- **`api/services/embeddings.py`**: one provider call, batched, key from the environment, a timeout, and no
  note text in any log line. `configured()` is the only gate.
- **Fusion**: reciprocal rank fusion at k=60, the constant the app already ships (`lib/retrieval.ts`), as a
  pure function over two ranked lists of note ids.
- **`mode=hybrid`**: the FTS and vector legs, fused, with `partial: true` when either leg was missing.

## 4. What could break

| Risk | What I do about it |
| --- | --- |
| A migration that presumes a provider or a key | The schema has no key, no provider and no enabled flag; only `generation` and `model`, which are facts about the vectors that exist |
| HNSW index creation where pgvector is missing or too old | The migration fails loudly at `create extension`, which is the honest outcome for an instance that cannot do this |
| Chunking that splits a fence or loses a heading | Pure tests for a fence, a long paragraph and nested headings, and a cap that falls back rather than hangs |
| Fusion letting one leg dominate | RRF with the app's own constant, and a test where the legs disagree and the disagreement is visible |
| Search getting slower | The FTS path is untouched, the vector leg runs only when embeddings exist, and `bench_search.py` keeps measuring the FTS path in CI |
| The doc-truth gate failing on a new table | The table is documented in the same commit, which is the rule the gate enforces |

## 5. What I am not sure about

- **Chunk size.** 1,200 characters is the app's per-passage answer budget, so it is where I start.
  Retrieval quality may want smaller chunks and more of them; that is an evaluation question, not a guess
  to lock in now.
- **Whether ingestion belongs on the note write path.** It does here, synchronously, when configured,
  because a job table is a separate decision (ADR-0034). A large import will therefore embed inside the
  request; if that proves slow, the job table is the answer and this is the place it plugs in.
- **Whether `partial: true` is enough of a signal.** It is the field the app's answer layer already
  understands (`MASTER_ARCHITECTURE.md` section 3.4). The wording that shows it is not built.

## 6. Test plan

Pure, runs anywhere: chunking (heading paths, fence integrity, the cap) and fusion (order, ties, one empty
leg). Database, runs where Postgres with pgvector is reachable: the migration applies and downgrades, a
note's chunks and vectors land, one workspace never sees another's chunks, a stale generation is excluded,
and hybrid returns the fused order.

The gate must fail: break the fence rule in chunking and the fusion constant, and check that a named test
fails.

## 7. Rollback

One migration whose down drops two tables, one module per concern, one router change, and the
documentation the gate demands. Nothing existing changes shape: with no embeddings configured, search is
exactly what it is today.
