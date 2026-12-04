# ADR-0005: FastAPI and SQLAlchemy 2.0 for the API

- Status: accepted
- Date: 2026-12-04

## Decision

Typed request and response models with Pydantic, OpenAPI generated for contract tests, SQLAlchemy 2.0 with Alembic migrations. Chosen over Django because the API is the product and its admin and template layers are not needed.

## Consequences

Enforced in code review and referenced from ARCHITECTURE.md. Revisit only with evidence from a real constraint, recorded here.
