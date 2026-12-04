# ADR-0002: License, Apache-2.0

- Status: accepted
- Date: 2026-12-04
- Supersedes: the earlier proposed status of this ADR (MIT with Apache-2.0 preferred)

## Context

The repository was published under MIT. The master product prompt prefers Apache-2.0 for its explicit patent grant, which matters for a project that may grow integrations and contributions from companies. The repository already had public commits under MIT, so the change needed the owner's decision rather than a maintainer's convenience.

The owner approved the change on 2026-12-04.

## Decision

MindCraft is licensed under the Apache License, Version 2.0.

- `LICENSE` holds the canonical Apache-2.0 text, unmodified, fetched from `https://www.apache.org/licenses/LICENSE-2.0.txt` (11358 bytes, sha256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`).
- `NOTICE` carries the copyright line and third-party attribution for the components distributed with the app and the API.
- `package.json` declares `"license": "Apache-2.0"`; the in-app footer and the README name Apache-2.0.
- Commits made before this date remain available under MIT, which is irrevocable for those commits. This ADR records the date so the change is not later mistaken for a claim about older releases.

## Consequences

- Contributions after 2026-12-04 are inbound under Apache-2.0 section 5 unless stated otherwise.
- Distributors must include the License and preserve the NOTICE file, as section 4 requires.
- No dependency blocks the change: the runtime dependencies are MIT, BSD-3-Clause, dual MPL-2.0/Apache-2.0 (DOMPurify), and one LGPL library used unmodified (psycopg). All are compatible with an Apache-2.0 project; the LGPL component is used as a library, not modified, and is noted in NOTICE.
- A future relicense would need the same owner decision and a new ADR, and would not retroactively change prior releases.
