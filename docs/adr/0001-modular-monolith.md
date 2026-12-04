# ADR-0001: Modular monolith, not microservices

- Status: accepted
- Date: 2026-12-04

## Decision

One API deployable plus one database, with domain modules and explicit boundaries inside a single process. Microservices are rejected for now: a single maintainer cannot operate them and the product has one user. Revisit when a domain needs independent scaling or a separate owner.

## Consequences

Enforced in code review and referenced from ARCHITECTURE.md. Revisit only with evidence from a real constraint, recorded here.
