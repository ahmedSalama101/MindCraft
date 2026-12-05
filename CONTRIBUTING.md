# Contributing

MindCraft is local-first software. Contributions are welcome if they keep it working on a phone with no server.

## Ground rules

1. The static app must keep building and working without a backend. A change that requires a server to open the app is rejected.
2. No mock features. If a control is in the UI, it does something real or it is not in the UI.
3. Every behaviour change comes with a test, or with a scripted live check recorded in the pull request.
4. Documentation is updated in the same change as the code.
5. No new dependency without a reason in the pull request: what it does, what it costs in bundle size, and its license.

## Development

```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm run build
```

The server lives in `services/api` and runs with `docker compose up` from that directory (see `services/api/README.md`). `docs/PLAN_PHASE1.md` is the plan it was built against, and where the build differs the plan now says so.

## Commits and pull requests

- Conventional commit prefixes: `feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`.
- A pull request states what changed, what was run to verify it, and what is still open.
- Security issues go through private reporting, never a public issue. See SECURITY.md.

## Code style

- TypeScript strict, no `any` in new code without a comment.
- Python: ruff and black, type hints on public functions.
- Comments explain why, not what.

## License of contributions

MindCraft is licensed under the Apache License, Version 2.0 (see `LICENSE`). By opening a pull request you agree that your contribution is licensed under the same terms. Do not add code you cannot license that way, keep the copyright and attribution notices already in `NOTICE`, and add a line to `NOTICE` for any new third-party component whose license requires attribution.
