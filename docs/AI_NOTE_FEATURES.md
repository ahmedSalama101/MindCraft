# Four AI features for notes

Checked December 10, 2026. These are the features added after semantic search: a weekly review, suggested
tags, near-duplicate merging, and translation. Each has its own switch in **AI → Setup → AI features**, and
each is **off until that switch is turned on**: the shared key alone sends nothing.

The shared provider and key are the ones the semantic work already introduced (`lib/ai.ts`,
`docs/SEMANTIC_SEARCH.md`). Nothing here adds a second key, a second endpoint, or a server.

## What each one sends, and what it costs

The panel shows the size of a request before it is made, in characters and in approximate tokens (four
characters to a token, labelled `~`). These are the caps the code enforces, not estimates:

| Feature | Where | Sends | Cap per use |
|---|---|---|---|
| Weekly review | AI → Review | The week's notes, cut per note, plus the open tasks read from them | 20 notes, 1,200 characters each, 12,000 characters total, 40 tasks → ~3k tokens |
| Suggested tags | AI → Note tools | One note's title, its existing tags, its visible text | 2,000 characters → ~500 tokens |
| Find duplicates | AI → Duplicates | **Nothing** to find pairs (local word-run comparison). One request per merge proposal, carrying both notes | 4,000 characters of each note → ~2k tokens per proposal |
| Translate | AI → Note tools | One note's visible text | 12,000 characters → ~3k tokens |

Frontmatter and `%%comments%%` are masked before anything is sent, with the same `indexableText` the search
uses. A note's own properties are never uploaded as prose.

## What a feature may change

- **Weekly review** is shown, copied, or saved as a new note. No existing note is touched.
- **Tags** arrive as a proposal with checkboxes. Only the names left ticked are appended, as one `#a #b` line
  at the end of the note, through the same unchanged-since-it-was-read check as every other AI edit
  (`lib/assist.ts`). A name the note already carries is never written twice.
- **A merge** is proposed into an editable box. Creating the merged note is a separate confirmation that
  names the note and both originals, and that approval covers **that pair only**: the next pair is asked
  about again. Nothing is merged, moved to the Trash, archived or emptied by the feature itself. Moving the
  originals to the Trash is offered afterwards, as its own question, and only for the pair just saved.
- **A translation** is shown, copied, or saved as a new note. The note it came from is never rewritten.

## Where the code is

- `lib/review.ts`: the window, the open-task scanner (code and comments are not tasks), the plan and the caps.
- `lib/auto-tags.ts`: the request, the reply parser (a candidate is a tag only if `tagsIn` reads it back as
  exactly itself, so there is one rule for what a tag is), and the additive write.
- `lib/duplicates.ts`: local word-run comparison, the pair score, the merge request.
- `lib/translate.ts`: script detection, direction, and the prompt that keeps Markdown, code, links and tags.
- `components/WeeklyReview.tsx`, `components/DuplicatesPanel.tsx`, `components/NoteExtras.tsx`: the screens.
  The first two are loaded on demand (`next/dynamic`), so a device with the features off never downloads
  them, and nothing runs at boot.

`lib/ai.ts` records the default: `OFF_BY_DEFAULT` lists these four, and `featureOn` reads a missing switch as
off for them. The older features (Ask, Draft, Summarize, Make tasks, Related notes) keep their old reading, on
unless turned off, so an existing install does not lose them.

## Tests

- `lib/review.test.ts`, `lib/auto-tags.test.ts`, `lib/duplicates.test.ts`, `lib/translate.test.ts`,
  `lib/ai-features.test.ts` cover the rules above, including the caps and the tag rule.
- `e2e/ai-note-features.spec.ts` drives the built app: the four switches start off and their screens are not
  offered; the review is written and saved; a merge is refused with Cancel and created only when the same
  pair is approved.
