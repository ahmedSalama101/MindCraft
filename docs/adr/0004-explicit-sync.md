# ADR-0004: Explicit sync, no silent merge

- Status: accepted
- Date: 2026-12-04

## Decision

Device and server stay separate stores until sync is built. When it is, conflicts are detected by revision and resolved by keeping both copies, never by overwriting. Silent merge of user writing is unacceptable.

## Consequences

Enforced in code review and referenced from ARCHITECTURE.md. Revisit only with evidence from a real constraint, recorded here.
