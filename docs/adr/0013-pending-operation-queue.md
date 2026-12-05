# ADR-0013: Pending-operation queue

- Status: proposed (the supervisor asked that it stay proposed while new work is frozen)
- Date: 2026-12-05
- Relates to: ADR-0004, ADR-0009, ADR-0011, ADR-0012, ADR-0014

## Context

Phase 1B includes a pending-operation queue, designed to be ready for sync and not to sync (ADR-0009). Sync is gated and the owner has frozen new work, so nothing here is built yet. What has to be decided now is what the queue is, what it is allowed to touch, and how it behaves next to the destructive operations of ADR-0008, 0011, 0012 and 0014 (migration, import, erase, export). A queue that replays writes while a migration is half done could destroy the data the migration protects.

## Options considered

1. An operation log that is the source of truth, with notes derived from it (event sourcing). Rejected for now: it is a large change to a local-first app whose notes are already stored as records (ADR-0012), and ADR-0014 rejected event sourcing for the same reason.
2. An outbox: notes stay the source of truth, and the queue records "this note changed" intents for a later sender. Chosen.
3. No queue, and diff local state against the server at sync time. Rejected as the only mechanism: it cannot say that a delete happened offline unless tombstones exist, and it gives no place to show pending or failed items to the user. (Soft delete from ADR-0011 gives tombstones, and this ADR uses them. The queue still earns its place for visibility, retry and ordering.)

## Decision

- The queue is an outbox. The local store is always the source of truth. The queue never writes notes, folders or attachments. "Replay" means sending to the server, never re-applying an operation to local data. This is the main safety rule: nothing in the queue can overwrite local data.
- Anything the server sends back that changes local data goes through the command dispatcher of ADR-0014, with the per-note revision check of ADR-0012. A conflict keeps both copies (ADR-0004).
- An entry is `{ seq, opId, deviceId, noteId, command, baseRev, resultRev, payload, createdAt, state, attempts, lastError }`. `seq` is an auto-increment key. `opId` is a random id used as the idempotency key. `state` is `pending`, `sending`, `acked`, `conflict` or `failed`. The `payload` is the resulting note state (a state-based operation), not a keystroke log, so replaying or dropping an intermediate entry never produces a half-state.
- Atomic with the write. The dispatcher commit of ADR-0014 writes the note, its meta and its queue entry in one IndexedDB transaction. Either all three exist or none does. An entry can never exist without its change, or the reverse.
- Storage: a `queue` object store in the `mindcraft` database, created in the same version 2 upgrade as the ADR-0012 stores. This needs a small amendment to ADR-0012's store list, and I am recording it here so it is not forgotten.
- Coalescing: edits to the same note that are still `pending` (not yet `sending`) merge into one entry. The merged entry keeps the earliest `baseRev` and `createdAt` and takes the latest payload and `resultRev`. This bounds the queue to about one pending edit per note. Deletes and restores are separate entries. An undo creates a new entry. The queue never rewrites an entry in `sending` or later states.
- Ordering: entries for one note are sent in `seq` order, one at a time. Different notes are independent.
- Retry: network errors and 5xx responses retry with exponential backoff and jitter (1 s up to a cap of 5 min), and pause while the browser reports offline. A 409 stops that note's entries, marks the entry `conflict`, and surfaces it to the user (ADR-0004). Other 4xx responses mark the entry `failed`. Nothing is ever dropped automatically after any number of attempts (ADR-0011 invariant 5). `failed` and `conflict` entries stay until the user resolves them.
- **Hard prerequisite for turning the flag on, next to the ADR-0009 gate.** The server must deduplicate operations by `opId` and honour `If-Match` with `baseRev` atomically (ADR-0007 criterion 3). Without both, retry is unsafe and the queue must not be switched on. State on 2026-12-05, from the supervisor: `If-Match` exists, but its check is read-compare-write with no lock, so two concurrent writers can both succeed, and that is being fixed now. Deduplication by `opId` does not exist, and it has not been added because the owner approved a specific backend scope that does not include it. So adding it needs the owner's approval when sync is authorised. I have not checked the API code myself. This sentence is here so nobody has to rediscover the requirement.
- Visibility: the UI shows the pending count and a failed or conflicted count somewhere reachable, so a stuck queue is never invisible.
- Draining happens in one tab at a time (a Web Locks lock `mindcraft-queue-drain`). Other tabs only enqueue.
- Phase 1B scope: the schema, the API, the dispatcher integration and the tests ship, behind a flag that is off by default. With the flag off nothing is recorded, so the queue cannot grow with no consumer. It is switched on only when the sync gate of ADR-0009 passes and the sync ADR exists. The initial upload of existing notes is done by a snapshot step defined in that sync ADR. It is not done by inventing queue entries for old notes.

### Interaction with migration, import, erase and export

These are the destructive operations (ADR-0011). The queue must never run during any of them.

- One exclusive Web Locks lock, `mindcraft-destructive`, is taken by migration (ADR-0012), import and erase (ADR-0014), and by the streaming export when it produces a copy that gates one of them. The queue drain takes the same lock in shared mode for each batch. While a destructive operation holds it, no entry is sent or marked, and the drain waits. A destructive operation cannot start while a batch is in flight, because it waits for the shared holders to finish.
- The export that D9 builds has two consumers: the user's download and the `mindcraft-backup` copy (ADR-0012 rule 11). The copy must be complete and verified before any destructive step proceeds. Because the lock is held for the whole operation, the queue cannot change anything between the copy and the destructive step.
- Migration: while `migration.state` is anything but `verified`, nothing is recorded and nothing is sent. The persist gate (ADR-0014 path 1) is also closed during the copy, so no edit can create an entry. The queue never contains entries from before the switch, because it is off in 1B, and later the snapshot step covers existing notes. A half-migrated state therefore can't be replayed.
- Import and erase: import takes the lock exclusively, and the imported notes reach the server through the snapshot reconciliation of the sync ADR, not through synthesized entries. Erase clears the queue store as one of its steps and is verified by read-back like the other stores (ADR-0014 path 3).
- The queue is not primary data. It records intent, and every entry can be derived from the notes plus the server state, because deletes are soft and carry a tombstone. Losing the queue (erase, eviction, a restored backup) loses no note. The worst case is an offline delete that is not propagated, so the note reappears after the next sync, which errs on the side of keeping data. For that reason it is not part of the backup format in 1B. When sync lands, the sync ADR decides whether backup includes it, and until then restore followed by a full reconcile is the rule.

## Consequences

- Unsynced work is visible, retried safely, and cannot overwrite local data.
- The cost is one extra write per edit (the queue entry), in the same transaction as the note and meta puts. That number decides whether the queue is cheap, and it is not measured. A measurement at 10k notes is required before the flag is turned on: edit p50 and p95 with and without the extra put, on the same device class as ADR-0012's table, including a phone.
- ADR-0012 needs its store list amended (adds `queue`). ADR-0014's dispatcher section already hands committed commands to the queue and needs only the atomic-transaction detail from here.
- The `mindcraft-destructive` lock is a new rule for every destructive path. Reviewers check that each one takes it.
- Tests required: crash between the note write and the entry (no partial state); coalescing keeps the earliest base and latest payload; a 409 stops only that note; nothing is dropped after many failures; the drain waits while a migration, import or erase holds the lock; the drain never runs while the migration state is not verified; two tabs enqueue and only one drains; undo creates a new entry.

## What this does not decide

- The sync protocol, the wire format, and the server's dedupe storage (the sync ADR).
- Whether the backup format carries the queue, and the snapshot-upload step for existing notes (the sync ADR).
- Attachment upload ordering relative to the note that links them. Attachments are not in this queue in 1B.
- Conflict resolution UI (ADR-0004 sets the rule, the sync ADR the design).
