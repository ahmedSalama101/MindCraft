# ADR-0006: The static PWA never requires the server

- Status: accepted
- Date: 2026-12-04

## Decision

The owner has a phone and no laptop, and the live app must not break. The server is additive: when it is unreachable, every feature that worked before still works. A change that breaks this is a regression, not a tradeoff.

## Consequences

Enforced in code review and referenced from ARCHITECTURE.md. Revisit only with evidence from a real constraint, recorded here.
