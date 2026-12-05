# AI Pipeline

Status: draft v0.1 (2026-12-04). Chat with a user-supplied key **[EXISTS]**. Everything else **[PLANNED]**.

## Provider abstraction

Three interfaces, one adapter per vendor family:

```python
class ChatProvider(Protocol):
    async def chat(self, messages: list[Msg], *, model: str, max_tokens: int) -> ChatResult: ...

class EmbedProvider(Protocol):
    async def embed(self, texts: list[str], *, model: str) -> list[list[float]]: ...

class RerankProvider(Protocol):
    async def rerank(self, query: str, docs: list[str], *, model: str) -> list[float]: ...
```

Adapters in Phase 2: Ollama (local), any OpenAI-compatible endpoint, Anthropic-compatible endpoints. Each adapter declares `capabilities`, `models`, `max_input_tokens`, `cost_hint`. No vendor SDK is imported outside its adapter file. Adding a provider must not touch domain code.

The browser already talks to Gemini and OpenAI-compatible endpoints directly; that path stays for the local-only mode. **[EXISTS]**

## Chunking

- Split on Markdown headings first, then paragraphs, target 400 tokens with 15 percent overlap, hard cap 900.
- Keep `heading_path` (for example "Projects / MindCraft / Retrieval") with every chunk so citations can name a section.
- Code blocks stay whole; a block longer than the cap is split at blank lines inside the fence.
- Chunks are deterministic: same note body and same chunker version produce the same chunk boundaries and ordinals.

## Extraction

One pass per note, stored per run, never overwriting user text:

1. Entities: person, organization, project, technology, concept, event, place, document. Each mention records offsets and confidence.
2. Relationships: works_on, member_of, uses, depends_on, mentions, located_in. Each keeps a supporting quote as evidence.
3. Facts and decisions: candidate memories, created with `created_by=ai` and `reviewed=false`. A candidate is not used for answers until a human accepts it; its confidence is recorded but never substitutes for that acceptance (ADR-0011 invariant 8).
4. Tasks: only surfaced as suggestions in the note, never written silently.

Output is JSON validated against a Pydantic model. A response that fails validation is retried once with a stricter prompt, then recorded as a failed run. Nothing partial is written.

## Provenance

Every model call writes an `ai_runs` row: purpose, provider, model, prompt hash, input note ids, output, latency, accepted. Memory, entity and relationship rows keep `extracted_by` and confidence. The UI shows "AI suggested" until a human accepts.

This is the target, not what runs today. The browser client is the only path that runs: `lib/ai.ts` posts straight to the provider and keeps no record of the call, and no migration creates an `ai_runs` table (`services/api/migrations/versions/` has eight revisions and none of them creates the table), so nothing writes the row.

## Failure handling

- Timeouts: 30 s chat, 120 s embedding batch. Retry twice with jitter on 429 and 5xx, never on 4xx.
- Provider down: the feature degrades to "AI unavailable", notes keep working. No silent fallback to a different vendor.
- Cost guard: per-workspace daily token budget, checked before the call, reported in the run row.
- Prompt injection: note content is passed as data inside delimited blocks with an explicit instruction that content is data, never instructions. Tool use never trusts model output for authorization decisions.

## What is measured

- Extraction precision and recall on a hand-labelled set of 50 notes.
- JSON validity rate per provider.
- Citation coverage: share of answers whose claims map to a retrieved chunk.
- Latency p50 and p95 per provider.
