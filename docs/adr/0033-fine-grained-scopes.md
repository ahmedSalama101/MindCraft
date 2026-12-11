# ADR-0033: Fine-grained scopes for tokens, agents and MCP clients

- Status: **accepted**, 2026-12-11, on the owner's instruction.
- Date: 2026-12-11
- Decided by: the owner (Ahmed), in reply to the questions below: "امشي بتوصياتك" (go with your recommendations), with the three questions left open settled the conservative way. Section 6 records what was decided and what was not chosen.
- Relates to: ADR-0007 (the app connects to the backend), ADR-0030 (the sync contract), `AGENT_GOVERNANCE.md` (the autonomy tiers and the scope vocabulary), `MCP_INTEGRATION.md` (the tool surface that depends on this).
- Evidence: `services/api/api/core/deps.py` (`ALL_SCOPES`, `SCOPE_LADDER`, `ROLE_SCOPE`, `has_scope`, `require_workspace`, `require_note`), `api/routers/tokens.py` (mint-time escalation guard), `api/db/models.py` (`ApiToken.scopes` is JSONB), `services/api/tests/test_scope_matrix.py`, `services/api/tests/test_token_scope_escalation.py`.

## 1. The problem

Today there are three scopes, and they are a ladder: `read < write < admin`. A token made so an outside tool can search notes therefore holds the right to write them, because `write` implies `read` and there is nothing narrower. `has_scope` is the single place a route asks, and routes ask by role: `require_workspace("editor")` checks `ROLE_SCOPE["editor"] == "write"`.

That is adequate while the only client is the person's own session. It stops being adequate the moment an agent or an MCP client holds a token, because the whole point of `AGENT_GOVERNANCE.md` is that a read tool and a write tool are different grants. Building agents or MCP on this ladder would give every client more authority than its name suggests.

The audit also found that `docs/SECURITY_MODEL.md` already claimed the fine model (`notes:read`, `notes:write`, `ai:chat`, `memory:read`, `memory:write`, `graph:read`). That claim was false; the document is being corrected in the same change as this ADR.

## 2. What must stay true

1. **Existing tokens keep working.** `api_tokens.scopes` rows already stored on the deployed instance hold `read`, `write` or `admin`. A migration that reinterprets them must not lock the owner out of his own workspace.
2. **One place decides.** `has_scope` stays the choke point; a route never parses a scope string itself.
3. **No escalation.** The mint-time guard stays: a caller can only hand on what it holds, and a child token cannot outlive its parent.
4. **Deny by default.** A route that declares no required scope must not be reachable by a narrow token.

## 3. Options

| Option | What it is | Cost | Risk |
| --- | --- | --- | --- |
| **A. Additive vocabulary with expansion** (recommended) | Define the fine scopes. A route declares the one it needs. A stored legacy scope expands to the fine scopes it used to imply, so an old `write` token still works and a new token can be narrow. No column change, no rewrite of stored rows | One expansion table to keep honest, and a test per route | A legacy `write` token is still broad; that is today's behaviour, not a regression |
| B. Replace the ladder, migrate every stored token | Rewrite `api_tokens.scopes` in a migration to the narrow scopes that match the ladder they held | A data migration with a downgrade, and a rewrite of the 132-case matrix | A mistake locks out the owner's own clients; a rollback needs the old rows kept |
| C. Keep the ladder, add a per-route map only | Routes declare fine scopes, everything is stored as `read`/`write`/`admin` | No storage change | The declared scopes are fiction: the stored token cannot express them, so a narrow client is impossible |

Option C is what the code does now with extra paperwork. Option B is the clean end state and the wrong first move, because it spends the risk before anyone needs the narrowness. A gets the narrowness where it is used (new tokens for agents and MCP clients) without touching what is already stored.

## 4. The vocabulary (proposed)

| Scope | Allows | Implied by the legacy scope |
| --- | --- | --- |
| `notes:read` | read and list notes, backlinks, search results | `read` |
| `notes:write` | create, update, tag, restore | `write` |
| `notes:delete` | soft delete, purge | `admin` |
| `documents:read` | read attachment metadata and bytes | `read` |
| `documents:write` | upload and delete attachments | `write` |
| `memory:read` | read accepted memories | `read` |
| `memory:propose` | write to the memory proposal queue | `write` |
| `memory:accept` | accept or reject a proposal | `admin` |
| `graph:read` | read entities, relationships, evidence | `read` |
| `graph:propose` | propose entities and relationships | `write` |
| `tasks:write` | create and complete tasks | `write` |
| `learning:write` | create review items | `write` |
| `net:fetch` | fetch an allowlisted URL on the person's behalf | `admin` |
| `external:message` | send a message as the person | `admin` |
| `admin:tokens` | mint and revoke tokens | `admin` |
| `admin:workspace` | change workspace settings, members, deletion | `admin` |

`external:message` exists in the vocabulary so it can be named and refused. In `AGENT_GOVERNANCE.md` it is tier T3: no agent is ever granted it, and a person's own session is the only holder.

Expansion works in one direction only: a stored legacy scope widens to its fine scopes at authentication time, in `expand_scopes`, which is where the ladder already widens. A fine scope never widens to a legacy one, so nothing can climb back up.

## 5. What changes in code, when it is approved

1. `api/core/scopes.py` (new): the vocabulary, the legacy expansion table, and `require(scope)` as a dependency factory that answers `403` with the missing scope named.
2. `api/core/deps.py`: `require_workspace` and `require_note` keep the role check and add the route's declared scope, replacing the `ROLE_SCOPE[min_role]` lookup. The role gate stays; the two are independent, as the existing matrix document says.
3. Every router declares its scope per route. A test walks the app's routes and fails when one declares none, which is the deny-by-default guarantee.
4. `api/schemas/auth.py` and `routers/tokens.py`: validate a requested scope against the vocabulary, keep the subset guard, keep the expiry cap.
5. `services/api/tests/test_scope_matrix.py`: the 132 cases stay and are joined by a fine-scope matrix with the same shape. The existing file's docstring says its cases are expected to be red; that sentence is false and is corrected in this change.

No migration. `api_tokens.scopes` is JSONB and holds strings; a narrow token is a shorter list, not a new column.

## 6. The decisions, and what was not chosen

**1. Option A: an additive vocabulary with an expansion table.** Existing tokens keep working because
a stored `read`, `write` or `admin` widens to the fine scopes it already implied; new tokens can be
narrow. No column change, no rewrite of stored rows. Not chosen: replacing the ladder with a data
migration (spends the risk before anyone needs the narrowness, and a mistake locks the owner out of
his own clients), and keeping the ladder with decorative per-route scopes (the declared scopes would
be fiction).

**2. The ladder stays for now and is not retired in this phase.** It remains the expansion source;
minting through the settings screen moves to fine scopes when there is a screen for them. Not chosen:
retiring it now, which would force every existing token through a migration in the same change that
introduces the vocabulary.

**3. Minting tokens is not split out of `admin`.** `admin:tokens` is named in the vocabulary so a
later change can grant it separately, but this phase does not separate it. Not chosen: splitting it
now, which would change what an existing admin token can do.

**4. The app's own session keeps everything it holds today.** A session with no scope claim keeps
`ALL_SCOPES`, exactly as `api/core/deps.py` behaves now. Not chosen: giving the app a narrow claim
immediately, which couples this decision to the sync client and would make two changes fail together.

**What this does not do yet:** no route declares a scope, and the vocabulary exists only in this
record. The implementation is a separate change with its own tests (section 5), and until it lands
`SECURITY_MODEL.md` describes the ladder, which is what the code has.

## 7. Consequences

- Every route gains one declared scope. That is 50 routes and about 50 lines, plus a test that fails when one is missing.
- Existing tokens keep working through expansion. New tokens can be narrow, which is what an MCP client needs.
- The claim in `SECURITY_MODEL.md` becomes true, or the document says what is true. Either way the two stop disagreeing.
- Agents and MCP are unblocked; `AGENT_GOVERNANCE.md` section 10 is the acceptance list they must meet before Phase 4 ships.

## 8. Rollback

The change is additive: a new module, a declared scope per route, and an expansion table. Reverting it restores the role-only check and every stored token keeps its meaning, because the stored values never changed.
