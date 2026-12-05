# ADR-0007: The PWA connects to the backend

- Status: accepted
- Date: 2026-12-05
- Relation to ADR-0006: narrows it for multi-device features only; it does not overturn it.

## Decision

The owner chose to connect the backend to the PWA. Until now the server existed and was tested but nothing in the product used it (ADR-0006: the static app must never *require* it). That changes in one direction only: the app gains an account, sync between devices and server-side retrieval, and keeps working offline without them.

The hosting targets are chosen:

- **Frontend:** Vercel. It serves the Next.js app on its own origin, which also removes the two constraints GitHub Pages imposes: a shared `*.github.io` origin, and a CSP that has to be injected as a meta tag because a static host cannot set headers.
- **Database:** Neon (Postgres), chosen by the owner's delegate over Supabase: 1 GB per project instead of 500 MB, 5 GB of object storage, and no manual resume after idling because it scales to zero and wakes on its own.
- **API:** not decided yet. It needs Postgres and file storage, which Vercel does not provide, so the API runs either as serverless functions on Vercel against Neon, or as the existing Docker Compose service on a host that runs containers. `docs/HOSTING.md` holds the comparison; the decision is the owner's because it is the one that can cost money.

## Criteria

The connection is done when all of these hold:

1. A person can create an account in the PWA, sign in, and see the same notes on a second device.
2. With no network the app still opens, reads and writes notes exactly as it does today, and the changes sync when it reconnects. ADR-0006 stays true.
3. A note edited on two devices does not silently lose one side: the API's `If-Match` revision check is used, and the loser is shown a conflict instead of being overwritten.
4. The AI key never leaves the device unless the user turns on server-side retrieval, and the app says which notes went to the server when it does.
5. Signing out and deleting an account really delete the notes and the attachment bytes on the server, verified by a test.

## First step

Deploy nothing until the owner approves the host and the free tier. The first step is a Vercel project for the PWA pointed at the existing `main` build, with no API calls yet, to prove the CSP header and the custom origin work on a phone. The API connection comes after that, behind a flag that is off by default so the live app cannot regress.

## What this does not decide

- Whether the API is serverless or a container (see `docs/HOSTING.md`).
- Any paid plan. Everything above fits a free tier as documented; crossing one is a separate decision with the owner.
- Email verification, password reset and billing, which are not built and are listed as missing in `docs/API_REFERENCE.md`.
