# The AI layer: one architecture, every surface

Status: current as of 2026-12-11. Code: `lib/ai.ts` (config, providers, the request), `lib/ai-models.ts` (which
model each surface asks), `lib/embedding-providers.ts` (embedding models), `lib/retrieval.ts` (what gets sent),
`lib/answer.ts` (answer validation and the sent-line), `lib/ai-write.ts` (writing a note).

MindCraft has no AI server. Every request leaves the browser, straight to the provider the person configured,
with their own key. Nothing is sent until they use a feature, and no feature sends a note the person has not
asked about.

## The four stages every surface goes through

1. **Gate.** `featureOn(cfg, feature)` decides whether the surface is drawn at all. Features in
   `OFF_BY_DEFAULT` (`weekly`, `tags`, `duplicates`, `translate`, `selection`, `hidden`, `write`) are off
   until the person turns them on, and the surface stays visible with a "Turn it on" so an off feature never
   looks like a missing one.
2. **Resolve.** `modelFor(feature, cfg)` in `lib/ai-models.ts` decides which model that feature will ask, and
   why. This is the only place that decides it. `completeFor(feature, …)` is the only way a surface sends a
   request, so a new surface cannot pick its own model by accident.
3. **Send.** `complete(cfg, system, messages, signal, model)` in `lib/ai.ts` makes the request: HTTPS only, a
   hostname on the allow-list, no redirects, no credentials, a 90-second timeout, and the model id it was
   given. It returns the text; it never chooses the model.
4. **Ground and report.** What was sent and what came back are both shown: the sent-line names the notes, the
   approximate tokens, the provider *and the model*; the answer carries its sources and is checked
   (`validateCitations`) before it is trusted.

## The jobs, and the model each asks

The unit is a job, not a button: two features that ask the same thing of a model get the same model, or the
table becomes a list of special cases.

| Job | Features | What it asks of a model |
| --- | --- | --- |
| Answering from your notes | Ask your notes | Read the retrieved passages and write a true answer |
| Writing into your notes | Draft a note, Write notes | Follow a shape exactly, invent nothing |
| Short jobs on one note | Summarize, Make tasks, Related notes, Suggest tags, Translate, Act on a selection | One note in, a short answer out |
| Reviewing the week | Weekly review | Many notes at once: the longest context available |
| Merging duplicates | Find duplicates | Combine without losing a line |
| Semantic search | Hidden links (and the question vector Ask uses) | Embeddings, not chat |

The reason for each job is a sentence in `AI_ROLES` and is shown in AI settings beside the model it resolves
to, so the table explains itself rather than listing model ids.

There is one **chat model** setting and it is the fallback for every chat job. A person can name a different
model for any job; the override is stored per feature (`cfg.models`) and the settings screen writes it per job,
because the job is the thing they are thinking about. An override is reported as "your override" everywhere the
model is shown. The app never invents a model name per role: model ids change, and a guessed id on the
person's key is a 404 they did not cause.

**Embeddings are separate on purpose.** `embeddingConfigOf(cfg)` resolves one model per provider, because the
providers do not offer the same set and not every one of them reads Arabic (see the `language` note on each
entry in `EMBEDDING_PROVIDERS`). The `embed` row in settings reports that model and takes no override: an
embedding model and a chat model are not interchangeable, and a person who typed a chat model id there would
get a dimension error, not an answer.

## Language

Ask answers a question written in a different script from the notes by bridging the query first
(`lib/query-bridge.ts`): the question is translated into the notes' language, the search runs in that language,
and the answer says which language it searched in. The bridge is a short translation job, so it takes the
`translate` row's model. Retrieval itself is script-aware (`lib/lang.ts`), and the embedding entries state which
providers are verified for Arabic, because that is a fact about the provider, not a preference.

## When something goes wrong

Every failure arrives as `AIError` with a sentence a person can act on, and the UI shows it where they are:

| What happened | What they read | What the app offers |
| --- | --- | --- |
| Key rejected (401, 403, or a 400 naming the key) | The provider rejected your API key | A pointer to AI settings |
| Model or endpoint not found (404) | Model or endpoint not found | A one-tap switch to the replacement the provider named (`modelFromMessage`), when its error text names one |
| Rate limit or quota (429) | Rate limit or quota reached | Wait, or check the plan |
| No key, no model, non-HTTPS, host not allowed | What is missing, and which hosts are allowed | The settings screen |
| Timeout (90s) | The request timed out | Nothing: the request is over |
| Network or CORS | Could not reach the provider | Check the connection, base URL, browser CORS |
| Gemini block | The request was blocked, with the reason | Nothing: the provider refused it |
| Empty answer | The model returned an empty answer | Nothing: a retry is the person's call |

Two refusals are treated as content rather than error: an answer that is only a stock "not in your notes"
sentence is never offered for saving as a note and is refused if it arrives anyway (`isStockRefusal`), because
a note made of a refusal looks like a finding and says nothing.

## Adding a surface

1. Add the feature to `AI_FEATURES` in `lib/ai.ts` and decide whether it is off by default.
2. Add its row to `FEATURE_ROLE` and its label to `FEATURE_LABELS` in `lib/ai-models.ts`. A test fails if a
   feature has no role, so this cannot be skipped.
3. Call `completeFor(feature, …)`, not `complete(…)`, and show the returned `choice.model` wherever the surface
   says who answered.
4. Add its switch to AI settings (the list is generated from `AI_FEATURES`).

## Not done, on purpose

- No cost or token estimation beyond the approximate count already shown: a price per model would be a number
  this app cannot keep true.
- No automatic model discovery from the provider: it would mean a request the person did not ask for, and
  providers change their listings.
- No per-role default model names, for the reason above: the chat model is the person's choice.
