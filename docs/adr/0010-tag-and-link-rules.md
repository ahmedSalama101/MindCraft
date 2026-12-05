# ADR-0010: One tag rule and one link rule, shared fixtures

- Status: accepted (owner's delegate, 2026-12-05)
- Date: 2026-12-05
- Relates to: ADR-0008, ADR-0009

## Context

Tags and wiki links are parsed twice: `lib/tags.ts` and `lib/markdown.ts` on the client, `services/api/api/services/markup.py` on the server. As of main at the time of writing, they differ:

| Topic | Client | Server |
| --- | --- | --- |
| Tag prefix | start of text, whitespace, or ( （ [ { | anything except a preceding word char, / or # |
| Tag characters | letters, digits, _, /, - | word chars, -, Arabic block; no / |
| Nested `#a/b` | tag `a/b` | tag `a` |
| Tag length | 1 to 60 | 1 to 64 |
| Code | fences and inline code ignored | not ignored |
| Caps | none | 100 tags, 500 links per note |
| Link syntax | `[[target#heading\|label]]`, inline tokens only | whole inner text is the target, so `[[A\|x]]` targets `A\|x` |
| Link whitespace | target trimmed | inner whitespace collapsed |

The same note therefore yields different tags and links on each side. Sync (ADR-0009) cannot start while that is true.

## Options considered

1. Client grammar as the standard, the server adapts. Existing client data keeps every tag. Server tag and link rows are derived data and can be rebuilt.
2. Server grammar as the standard. Nested tags in existing notes would collapse and alias semantics would change: a silent change to what users see. Rejected.
3. A new grammar for both. Rejected: it changes behaviour on both sides with no evidence the old grammar is wrong.
4. Keep both and normalise at sync time. Rejected: it hides the divergence and defeats the gate.

Addendum found while reading the client for ADR-0015: the client has two link parsers, not one. `lib/markdown.ts` tokenizes links inline when rendering, so links inside code are not links. `lib/notes.ts` exports `LINK_RE` and `extractLinks`, the same pattern applied to the raw string, and it is used by backlinks, the graph, retrieval and the rename rewrite in `components/App.tsx`. So a `[[x]]` inside a code span renders as plain text but still counts as a link in backlinks and the graph. The standard in this ADR (code ignored) must be implemented once, in one client module that the renderer, `extractLinks`, backlinks, the graph, retrieval and the rename rewrite all use. That module then reads the shared fixtures.

## Decision

Option 1, chosen by the owner's delegate on 2026-12-05.

- Standard: the client grammar with these settings. Tag length 1 to 64 (raising from 60 only adds tags, none are lost). Code spans and fences ignored. Tags lowercased. Links keep target, optional `#heading`, optional `|label`; the stored target is the trimmed target with inner whitespace collapsed, on both sides. The character-level spec is written in `docs/SPEC_TAGS_LINKS.md` by the implementing PR.
- Single source of truth: `fixtures/tags-links/`, JSON cases (input body, expected tags in order, expected links in order). Both test suites read those files in place. Copies are forbidden; CI fails if either side does not run every file.
- The fixtures must cover: Arabic, nested tags, tags after punctuation, tags in code, trailing punctuation, `#1`, empty tags, aliases, headings, nested brackets, 500-character targets, duplicates, and the caps.
- Caps: the server limits (100 tags, 500 links) become the shared limits. A note over a cap is reported as truncated, never silently cut.
- Derived tag and link rows on the server are rebuilt from note bodies by a reversible, additive migration. Note bodies are not touched.

## Consequences

- Server tag and link tests change. The ones that assert the old grammar are updated in the same PR with the reason in the description.
- Derived data can be rebuilt at any time, so a wrong rule is recoverable. Note bodies are not recoverable, which is why they stay untouched.

## What this does not decide

- Tag hierarchy behaviour in the UI.
- Link resolution (title matching, case folding, duplicates by title). To be settled after reading `findByTitle`; until then this ADR covers extraction only.
- Markdown rendering.
