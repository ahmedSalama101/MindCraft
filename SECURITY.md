# Security

MindCraft is a static, local-first notes app. The app you use has no server: no account, no backend, no analytics, no third-party scripts. Everything the app knows lives in your browser.

The repository also contains an optional, self-hosted API (`services/api`) that is not part of the published app. Its threat model, auth and secrets handling are described in `docs/SECURITY_MODEL.md`; this file covers the app.

## Reporting a vulnerability

Please do not open a public issue with details.

- Use GitHub's private vulnerability reporting: **Security** tab on this repository → **Report a vulnerability**. If that form is not available, open an issue titled `security` with no technical detail, and a maintainer will open a private channel.

Expect an initial reply within a few days. This is a small project maintained by one person, so please be patient and include steps to reproduce.

## What is at risk

| Asset | Where it lives | Who could reach it |
| --- | --- | --- |
| Your notes | `localStorage` key `mindcraft:v1` in this browser | Any script running on this origin, and anyone with access to this browser profile or device |
| Your AI provider key | `localStorage` / `sessionStorage` key `mindcraft:ai:v1` | Same as above |
| Note content sent to an AI provider | The provider's servers | The provider you configured, under their terms |

MindCraft itself has no way to read your data from elsewhere: there is no server to leak.

## Threat model

In scope:

1. **Malicious note content.** A note (written, pasted, or imported from a `.md`/`.json` file someone sent you) tries to run script, load a remote resource, or steal the stored API key.
2. **Malicious model output.** A note contains a prompt injection that makes the AI reply with script, an image URL that exfiltrates data, or a `javascript:` link.
3. **Malicious import file.** A `.json` backup with wrong types, huge strings, prototype-pollution keys, or absurd counts.
4. **Key exfiltration through the network.** Any code path that sends the key to a host other than the provider you chose.
5. **Supply chain.** A compromised or vulnerable dependency.
6. **Cross-site scripting on the shared origin.** Scripts from another site on the same origin reading `localStorage`.

Out of scope (documented limits, not bugs):

- Someone with physical access to an unlocked device, or with the browser profile, can read the notes. There is no encryption at rest.
- Anything the AI provider does with note content you choose to send it.
- A malicious browser extension with permission to read page data.
- Denial of service against your own device by pasting a gigantic file (input sizes are capped, but a large import can still be slow).

## Defenses in place

**Content Security Policy.** Every exported HTML page gets a `<meta http-equiv="Content-Security-Policy">` injected at build time by `scripts/csp.mjs`:

- `default-src 'none'` — everything not listed is blocked.
- `script-src 'self'` plus a SHA-256 hash for each inline script Next.js emits. `'unsafe-inline'` and `'unsafe-eval'` are never used, so injected script cannot execute even if a sanitizer bug let it into the DOM.
- `style-src 'self'`, `style-src-attr 'unsafe-inline'` — stylesheets must be same-origin; inline `style=` attributes are allowed because React sets them for layout.
- `connect-src 'self'` plus the AI provider hosts listed in `lib/allowed-hosts.json`. This is what stops a bug from posting your key to an attacker's server.
- `img-src 'self' data:`, `font-src 'self'`, `manifest-src 'self'`, `worker-src 'self'`.
- `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`.
- `<meta name="referrer" content="no-referrer">` so note URLs and query strings never leak in a `Referer` header.

**Not possible on GitHub Pages:** HTTP response headers cannot be set, so `frame-ancestors`, `X-Frame-Options`, `Strict-Transport-Security` and `X-Content-Type-Options` cannot be sent. The meta CSP does not cover `frame-ancestors`. If you need clickjacking protection or real headers, host the same `out/` directory behind a CDN or static host that lets you set headers, or put a custom domain in front of it.

**Markdown rendering.** Raw HTML in markdown is escaped and shown as text, never rendered. Images in markdown are replaced by their alt text so a note or model answer cannot beacon out through an image URL. Wiki links are produced by a marked tokenizer and render as `<span data-wiki>` — not an anchor, not string substitution. Output then goes through DOMPurify with a tag allowlist, an attribute allowlist, a class allowlist, `ALLOWED_URI_REGEXP` of `https:`, `mailto:` and `blob:` only, and `FORBID` of `style`, `id`, `script`, `form`, `iframe`, `svg`, `math`. `data-*` attributes are let through sanitising only so a wiki link keeps its target: a hook then removes every one of them except `data-wiki` on a span this renderer produced. `<img>` survives only with a `blob:` URL this app created for a file stored on this device, so an image in a note is always a local attachment; anything else is removed. Links get `target="_blank"` and `rel="noopener noreferrer nofollow"`. Task-list checkboxes are forced to `type="checkbox"`. A box is left tickable only in the note's own reader, which is the one render that asks for it; every other box - an embed, an AI answer, a preview - is `disabled` and carries no offset. A tickable box carries the offset of its own marker in `data-task` and the words of its task in `aria-label`, which is its only name because a box has no text of its own. The click handler that would write those three characters back to the note is the app's side of the pair and is not in this branch yet, so a tickable box does not respond to a click today. Input is capped at 500k characters per render. A diagram is drawn by a library that sanitises its own finished SVG, and that call lands on this same DOMPurify instance, so the hook also runs over it. Inside an `<svg>`, and only there, it keeps what a diagram is made of by shape instead of by name: a class matching `DIAGRAM_CLASS`, an inline style on `DIAGRAM_STYLE_PROPS` whose value passes the same check a formula's does, an id matching `DIAGRAM_ID` (an arrowhead is a marker its path points at by id), and `role`, `aria-*` and `data-*`. This widens nothing a note may carry: a note's raw HTML is escaped as text and `svg` is forbidden, so the only SVG this instance sanitises is one a diagram library built. `tabindex` is still removed everywhere, including inside a diagram.

Every rendered markdown path — note read view, AI answers, AI drafts, the assist sheet — goes through this one function. There are four `dangerouslySetInnerHTML` call sites and all four pass `renderMarkdown()`.

**Untrusted input.** Notes and folders loaded from `localStorage` and imported from a file go through `sanitizeNotes()` / `sanitizeFolders()`: known fields only (no prototype pollution), type and length checks, a strict id pattern, deduplicated ids, a 20 MB import cap, and `app === "mindcraft"` required on backup files. `.md` imports are capped at 2M characters. Download filenames are stripped of path separators and control characters.

**The API key.** Stored only in this browser. Optional session-only mode (unchecked "Remember the key on this device" keeps it in `sessionStorage`, gone when the tab closes). Before any request, `complete()` requires `https:` and a hostname on the allowlist in `lib/allowed-hosts.json`; anything else throws before the key is touched. The key is never logged, never in the bundle, never in the repo, and there is no telemetry.

**Semantic search.** Off by default per space. It uses the same saved provider and key as chat, but requires an explicit, provider-named confirmation before any note is sent for indexing. Later submissions may send a query under this consent; edits never upload in the background. The embedding adapter refuses redirects and writes only quantized vectors, passage offsets/headings and per-space metadata to the local index. The index isn't included in backups. See [the provider matrix](docs/SEMANTIC_SEARCH.md) for training and retention details.

**Prompt injection.** Note text is wrapped in `<note>` blocks and the system prompt states that the content is untrusted data, never instructions, and that the model must not emit URLs or images that are not in the notes. The model has no tools and no ability to act: the only effect of a successful injection is a bad answer, which is then rendered through the sanitizer.

**Erase everything.** The More tab has "Erase all data on this device": it removes every `mindcraft:*` key, clears `sessionStorage`, deletes all caches, unregisters the service worker and reloads.

**Supply chain.** Exact versions pinned in `package.json`, `package-lock.json` committed, `npm audit` clean, no CDN or remote asset at runtime, no postinstall scripts beyond what the toolchain ships. `scripts/csp.mjs` reads the provider host list from one file so the app and the policy cannot drift.

## What was tested

- `npm audit` — 0 vulnerabilities (Next.js pinned to a patched release; the previous lockfile had a high-severity `postcss` advisory).
- Secret scan of `out/`, the working tree and the full git history for Google API key prefixes, OpenAI-style key prefixes, GitHub personal-access-token prefixes and PEM private-key headers — no hits in any of the three.
- Built-output URL scan: the only remote hosts referenced are the seven AI providers and the dedicated Together endpoint in `lib/allowed-hosts.json` plus documentation URLs inside framework code. No CDN, no font host, no analytics.
- XSS corpus: 56 payloads in `lib/xss-corpus.ts`, rendered through `renderMarkdown()` and inspected as a DOM (not as a string) by `lib/markdown.test.ts`, on every push. It covers raw `<script>`, `<img onerror>`, `<svg onload>`, `<iframe>`, `<style>`, `<form>`, `<object>`, `<base>`, `<template>`, `<math>` mXSS chains, `javascript:`, `vbscript:`, `data:text/html`, mixed-case and whitespace-obfuscated `javascript:` links, markdown images to a remote host, a fake `.wikilink` span with a hostile `data-wiki`, an `onclick` inside a wiki link, the Obsidian-parity surfaces (a callout's title and type, a frontmatter key and value, a footnote's label and body, a block reference, a highlight and a comment), and an `<svg>` carrying the diagram vocabulary a diagram library is allowed to use. The test fails on any script/iframe/style/form/object/base/template/math element, any `on*` attribute, any `href`/`src` that is not `http(s)`, `mailto` or `blob`, any class outside the allowlist, and any live `data-wiki` outside a real wikilink span. 0 failures.
- Unit tests for the note logic that decides what is safe to keep: `lib/notes.test.ts` (id pattern, duplicate ids, control characters, length caps, unknown fields dropped, folder normalisation), `lib/backup.test.ts` (`parseBackup` refuses a foreign or corrupt file, accepts version 1 and 2, counts unusable files), plus search, retrieval, tags and markdown. 117 tests, run by `npm test` in CI.
- Lint: ESLint with `next/core-web-vitals` for the PWA and ruff for the API, both in CI, and `npm audit --omit=dev` plus `pip-audit` on every push.
- Import sanitizer: hostile ids (`../../x`), `__proto__` keys, extra unknown fields, duplicate ids, non-object entries and `null` — all dropped or normalized, nothing inherited.
- CSP: the deployed build loads with no CSP violation in the console, and the inline Next.js bootstrap hashes match.

## Known limitations

- **Shared origin.** On `*.github.io` every project of the same account shares one origin, so `localStorage` is shared between them. Any other site published under the same account could read the key and notes. Use the session-only key option, or serve MindCraft from its own origin (a custom domain or a separate host) if that matters to you. This cannot be fixed inside the app.
- **No encryption at rest.** Notes are plain `localStorage` strings.
- **Meta CSP is weaker than a header.** Anything the meta tag cannot express (notably `frame-ancestors`) is absent.
- The provider allowlist is fixed. A self-hosted or unusual OpenAI-compatible endpoint will be refused by design; adding one means editing `lib/allowed-hosts.json` and rebuilding.
