# ADR-0037: Who owns the embeddings, and where the key lives

- Status: **accepted**, 2026-12-11, on the owner's instruction.
- Date: 2026-12-11
- Decided by: the owner (Ahmed), recorded from his answer at 11:09 on 11 Dec 2026: he wants **his own embedding key now**, and the question revisited when monetisation is real.
- Relates to: `RETRIEVAL_DESIGN.md`, `MASTER_ARCHITECTURE.md` section 7, migration `0010_retrieval`, `api/services/embeddings.py`.
- Evidence: `services/api/api/services/embeddings.py` (the single `configured()` gate), `api/services/retrieval.py` (`index_note`, `vector_search`), `api/routers/search.py` (`_run_hybrid`, `partial`), `services/api/tests/test_retrieval.py`.

## 1. The problem

Hybrid search needs vectors, vectors need a model, and a model needs a key and someone to pay for it. T-5 built the storage, the chunking and the fusion so that none of that is decided in the schema: there is one place that asks whether embeddings exist, `configured()` in `api/services/embeddings.py`, and it reads `EMBEDDING_API_KEY`. Nothing else in the code, the migration or the API response names a provider.

That left one question open, and it is not an engineering question: whose key, and who pays.

## 2. What must stay true

1. **One gate.** `configured()` stays the only place that decides whether the vector leg runs. Every caller asks it; none reads the environment itself.
2. **No provider in the schema.** No provider name, key, or enable flag in `chunks` or `embeddings`. Changing the answer must not need a migration.
3. **Search never fails because of it.** With no key, hybrid answers from full text and says `"partial": true`. A missing key is a quieter answer, not an error.
4. **No note text in logs, ever**, whichever key is in use.

## 3. Options, and what each costs

| Option | What it is | Cost | Risk |
| --- | --- | --- | --- |
| **A. The owner's own key** (chosen) | He creates a key with a provider and it is set on the server as `EMBEDDING_API_KEY`. | Zero to the project. A settings screen is not needed for one user. | His key, his spend, and it is one key for the whole server: with more than one person on it, they share his key. He also carries the provider's account and any rate limit. |
| B. Our key, billed to us | The project holds a key and meters each workspace against it. | Roughly 2 to 4 US cents per million characters embedded once, plus re-embedding the whole corpus whenever the model changes. Needs a spend cap, a queue, and a per-workspace quota so one workspace cannot eat the budget. | Cost grows with adoption and is invisible until the bill arrives; a runaway re-embed is a real invoice. |
| C. A local model on the server | Embeddings computed in-process, no third-party key. | A few hundred MB in the API image, slower first search, and at this size worse quality than a hosted model. | Quality regression that is hard to attribute to retrieval, and a heavier image on every deploy. |

Option B is the right end state and the wrong first move: it spends money before there is revenue, and it needs a quota system to be safe. Option C trades quality and image size for a cost that does not exist yet at this scale. Option A costs the project nothing and is reversible in one environment variable.

## 4. The decision

**The owner's own key.** `EMBEDDING_API_KEY` holds his key, the single `configured()` gate is unchanged, and the vector leg turns on when it is set and stays quiet when it is not. Nothing else in T-5 changes: same schema, same fusion, same `partial` flag.

What this decision does **not** build, stated plainly: a per-user key store. Today the key is one server-wide environment variable, which is exactly right for one person and exactly wrong for several. Multi-user support means a table of per-workspace keys and a change to `configured()`'s callers, and that is a separate ticket.

## 5. When this is revisited

**This decision is revisited when the project starts taking money, or when a second person's notes are on the same server, whichever comes first.** Concretely, it is reopened if any of these becomes true: a paying customer exists; a second workspace needs embeddings and its owner is not the key's owner; the provider's bill reaches a level he would notice; or the provider changes its terms, price or free tier. Until one of those happens, the answer stands and no one needs to re-argue it.

## 6. What was not chosen

- **Our key, billed to us** (option B): correct at scale, but it needs a spend cap, a queue and a quota before it is safe, and it spends money before the project earns any. Kept here as the shape to move to when the revisit condition above fires.
- **A local model on the server** (option C): no per-token cost, but a heavier image and worse results at this corpus size. Kept as the fallback if a hosted key ever becomes unacceptable on cost or on data-location grounds.
