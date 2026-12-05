# Audit log

Every mutation below writes one `audit_logs` row in the same transaction as the change, so a
failed change leaves no entry and a successful one never loses its entry. `detail` holds
identifiers, roles and field names only: no note bodies, file bytes, passwords or token values.

## What is recorded, and why

| Action | Why it matters |
| --- | --- |
| `user.register` | A new account and its first workspace. The origin of every later actor. |
| `user.password_change` | A credential changed and every other session dropped. The one security event a user must be able to see. |
| `token.create`, `token.revoke` | Long-lived API credentials issued or withdrawn; a leaked token is visible here. |
| `workspace.create`, `workspace.update`, `workspace.delete` | The container everything else hangs from, including its deletion. |
| `member.add`, `member.role_change`, `member.remove` | Who gained, lost or changed access, and to what role. The first question after a surprise change. |
| `note.create`, `note.update`, `note.delete`, `note.restore`, `note.purge` | Content lifecycle. `purge` is irreversible and is its own action, never merged with delete. |
| `attachment.upload`, `attachment.delete`, `attachment.purge` | Files leaving the workspace; filename and size identify the file without keeping its bytes. |
| `workspace.import` | One request that can create many notes and attachments; counts are recorded. |
| `tag.create`, `tag.rename`, `tag.delete` | A rename or delete rewrites every note carrying the tag, so one entry explains a wide diff. |
| `collection.create`, `collection.update`, `collection.delete` | A grouping that holds notes and child collections. Deleting one removes the grouping and its children, never the notes. |
| `collection.note_add`, `collection.note_remove` | Membership changes: what a person sees inside a collection, with the note itself untouched. |

## What is deliberately not recorded

- **Failed logins.** The write would be unauthenticated, so anyone could fill the table and put
  attacker-controlled text in it. Rate limiting already covers the guessing case; a real
  failed-login trail needs a sink outside the request path.
- **Reads**, including search and export. Volume would swamp the mutations, and export is already
  a deliberate act the user performs.
- **Saved searches.** Private to one user, and creating one changes nothing for anyone else.
- **Refresh and logout.** Routine token churn; `user.password_change` is the event that matters.

## Reading it

- `GET /api/v1/workspaces/{workspace_id}/audit` — owner only. Filters: `action`, `actor_id`,
  `target_type`, `target_id`, `since`, `until`, `limit` (1-200), `cursor`.
- `GET /api/v1/audit/me` — everything you did, with or without a workspace, including work in a
  workspace you have since left or deleted. This is the feed that survives a workspace deletion.

Both return newest first with `next_cursor` for keyset paging on `(created_at, id)`.

## Known gaps

- Phase 1 states a limit rather than shipping a policy: there is no retention window and no
  export, and rows are never pruned today, so the table grows with every mutation.
