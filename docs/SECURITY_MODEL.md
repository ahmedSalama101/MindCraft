# Security Model and Threat Model

Status: draft v0.2 (2026-12-05). Browser controls **[EXISTS]**. Server controls **[BACKEND ONLY]**: they ship in `services/api` and are tested in CI, and the PWA does not call them yet.

## Assets

Notes and attachments (private user content), AI provider keys, API tokens, password hashes, audit logs, memory and entity records (which can reveal relationships), and the integrity of generated answers.

## Trust boundaries

1. Device: the browser is trusted for the user's own data; the AI key lives only there in local mode.
2. Network: HTTPS only. The server is untrusted infrastructure from the client's point of view.
3. Server: trusted to enforce authorization, untrusted with model output.
4. Model providers: untrusted. Their output is data, never instructions, never authorization.
5. Imported content: untrusted. Markdown, HTML, PDFs, emails and web pages are data.

## Threats and controls

| Threat | Vector | Control |
| --- | --- | --- |
| XSS in rendered Markdown | note body, imported file | DOMPurify with an allowlist, no raw HTML, CSP without unsafe-inline, remote images blocked. **[EXISTS]** |
| Stored XSS in AI output | model response | rendered through the same sanitizer, never `innerHTML` raw |
| Prompt injection | imported note, web page, email | content passed as delimited data, explicit instruction that content is data, no tool call authorized by model output, no secrets in prompts |
| Cross-workspace data leak | missing filter in a query | workspace_id on every row and every query, service layer enforces scope, tests that assert 403 across workspaces |
| Broken object level authorization | guessed ids | every read checks membership of the object's workspace, not just authentication |
| SQL injection | query params | SQLAlchemy parameter binding only, no string-built SQL |
| SSRF | URL import, provider base URL | allowlist of schemes and hosts, block private ranges, no redirects to internal addresses |
| Path traversal | attachment names, storage keys | server-generated storage keys, original name kept as metadata only |
| Malicious upload | attachment | size cap, magic-byte sniffing, content type allowlist, served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` |
| Credential theft | token in logs | tokens hashed at rest, never logged, redacted in errors |
| Rate abuse | AI endpoints | per-token limits, per-workspace daily budget |
| Data loss | device wipe | export with attachments, documented restore, server backup with pg_dump |
| Supply chain | dependency | pinned versions, lockfile committed, audit in CI, no postinstall scripts from untrusted packages |
| Model data leakage | sending private notes to a provider | user chooses provider and key, per-note AI access flag, no provider-side retention assumed beyond their terms, clear warning in setup |

## Authorization model

Roles per workspace: owner, editor, viewer. API tokens carry one of three scopes: `read`, `write` or `admin` (`services/api/api/core/deps.py:26`). The role ladder maps onto them, viewer to `read`, editor to `write`, owner to `admin` (`deps.py:27`), and there are no per-domain scopes. A token without the scope an endpoint needs gets 403, not an empty result, so failures are visible.

## Audit

Writes, AI reads of note content, memory creation, memory deletion, token creation and export are logged with actor, action, target and time. Audit logs are append-only through the API.

## Prompt injection policy

Content from notes, imports, web pages and email is always fenced as data. A model asking to call a tool with elevated parameters is a signal, not a command. Tool execution requires an explicit user action or a pre-authorized automation rule with its own scope. This mirrors the rules this agent itself runs under, and it is enforced in code, not in the prompt alone.

## Reporting

Vulnerabilities go through GitHub private vulnerability reporting, documented in SECURITY.md. **[EXISTS]**
