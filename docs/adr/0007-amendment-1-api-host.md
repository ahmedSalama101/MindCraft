# ADR-0007 amendment 1: the API host is decided in fact

- Status: accepted. The owner confirmed the host in writing on 2026-12-05 at 12:06, and this amendment records that decision. Amends ADR-0007, which stays accepted. It belongs on the docs branch with the rest of the ADR set; the supervisor routes that commit. Nothing merges without the owner's approval.
- Date: 2026-12-05
- Amends: `docs/adr/0007-connect-backend.md`, the "**API:** not decided yet" bullet and the "What this does not decide" list.
- Does not amend: the frontend and database choice, the five criteria, or the sync gate in ADR-0009.

## Why this amendment exists

ADR-0007 leaves one hosting question open:

> **API:** not decided yet. It needs Postgres and file storage, which Vercel does not provide, so the API runs either as serverless functions on Vercel against Neon, or as the existing Docker Compose service on a host that runs containers. `docs/HOSTING.md` holds the comparison; the decision is the owner's because it is the one that can cost money.

and it sets one constraint on the first step:

> Deploy nothing until the owner approves the host and the free tier.

On the day this was written the deploy configuration and the running service matched neither sentence. This amendment records what is true so the record stops contradicting itself. It does not approve anything by itself: the owner's written confirmation of the host came at 12:06 on 2026-12-05 and is recorded below, and this amendment commits no money.

## What the code and the deploy configuration say

1. `.github/workflows/deploy-api.yml` exists on `main` and runs on every push to `main`. It POSTs the service's Render deploy hook, taken from the `RENDER_DEPLOY_HOOK` repository secret, and fails on purpose when the secret is missing rather than reporting a deploy that did not happen. Its header comment says the service was created from a public Git URL, so Render's own auto-deploy does not see pushes and the hook is used instead.
2. `services/api/Dockerfile` is the image that workflow deploys: `python:3.12-slim`, `uvicorn api.main:app` on port 8000, a `HEALTHCHECK` against `/api/v1/ready`, and an entrypoint that applies Alembic migrations.
3. The service is live. `GET https://mindcraft-api.onrender.com/api/v1/health` returns `{"status":"ok","database":true,"migration":"0005_external_ids"}`. `GET /api/v1/ready` returns `{"status":"ready","database":true,"migration":"0005_external_ids"}`. `/openapi.json` reports `MindCraft API` version `0.2.0`, which is the version string in `services/api/api/main.py`, and lists `/api/v1/auth/register`, `/api/v1/auth/login`, `/api/v1/health`, `/api/v1/ready` and `/health`.
4. The live database is at the code's migration head: `0005_external_ids` is the highest revision in `services/api/migrations/versions`, so the deployed schema is not behind `main`.
5. `docs/DEPLOYMENT.md` §2 already describes the service under "### Render (the live API)": the `mindcraft-api` service in Frankfurt on the free plan, built from that Dockerfile, deployed by the hook workflow, no persistent disk, sleeping after inactivity. The region, the plan and the sleep behaviour are that document's claims; they are not visible from the repository or from the endpoint. The first health request in this session failed with a 503 and succeeded on retry, which is consistent with an instance waking up, not proof of the plan.
6. There is no `render.yaml` anywhere in the repository. The service's configuration, meaning the instance type, region, environment variables and CORS allowlist, exists only in the Render dashboard.
7. CORS: the default allowlist in `services/api/api/core/config.py` is `https://mindcraft-topaz.vercel.app`, `http://localhost:3000` and `http://127.0.0.1:3000`. A preflight from the GitHub Pages origin `https://ahmedsalama101.github.io` against the live service returns HTTP 400 `Disallowed CORS origin`. That origin is not on the list, and ADR-0007 chose Vercel partly to get away from the shared `*.github.io` origin, so this is consistent with the decision rather than a defect in it.

## How the host was chosen

Taken from the conversation of 2026-12-05, not from memory:

- **09:12.** The owner asked whether Render costs money. The answer corrected an earlier statement: Render has a free web instance, 0.1 CPU and 512 MB of memory, 750 instance hours a month per workspace, the service stops after 15 minutes idle, and the filesystem is ephemeral. The pricing documentation link went with it.
- **09:13.** The owner assented to Render with a one-word go-ahead, in reply to that answer.
- **09:13.** The plan was put to him in full: a web service built from the repository on the free plan, Frankfurt alongside the database, Neon for the database and attachment storage, Vercel for the frontend. The same message said that work had started.
- **09:14.** The owner replied to continue.
- **09:22.** The API was reported live on the free plan, on the Render account the owner already had, with no card and no payment method.

ADR-0007's "Deploy nothing until the owner approves the host and the free tier" was therefore met in substance: the host and the free tier were named to him and he assented twice before the service was reported live. It was missed in strict sequence: the sentence saying work had started went out about a minute before his explicit continue. Nothing was paid and no account was created.

The owner's written confirmation of the host followed on 2026-12-05 at 12:06. In substance, relayed by the supervisor rather than quoted verbatim: the API on the Render free instance in Frankfurt, Neon for the database and the attachments, Vercel for the frontend, and nothing paid anywhere. That is the owner's decision, recorded here with its date and time, and it is the basis on which this amendment is accepted.

## Decision

The open question in ADR-0007 is closed as what the deployment already does:

- The API runs as a **container on Render**, from `services/api/Dockerfile`, deployed by `.github/workflows/deploy-api.yml` on every push to `main`.
- The database is **Neon**, as ADR-0007 chose. The live service's environment holds a `DATABASE_URL` of scheme `postgresql+psycopg` with `sslmode=require`, pointing at `ep-fragrant-rain-bharqj7w.c-10.eu-central-1.aws.neon.tech` under role `neondb_owner`: a Neon endpoint in AWS `eu-central-1`, which is Frankfurt, the same region as the Render service. Read from the live service environment by the supervisor on 2026-12-05, and confirmed from outside the same day: the host resolves to Neon's `c-10.eu-central-1.aws.neon.tech` and presents a certificate for `*.c-10.eu-central-1.aws.neon.tech`. The connection string and its password stay in the service environment and are not recorded here or in the repository.
- Attachment bytes are in Neon object storage, not on the instance. The live service sets `STORAGE_BACKEND=s3`, bucket `mindcraft-files`, endpoint `https://br-broad-hall-bhmrj2q8.storage.c-10.eu-central-1.aws.neon.tech`, region `eu-central-1`, prefix `mindcraft`, with `ENVIRONMENT=production`. `STORAGE_DIR` is not set, which is correct for this backend. Read from the live service environment by the supervisor on 2026-12-05. The risk that made this necessary is still there and belongs in the record: the free instance has no persistent disk, so anything ever written locally would be lost on the next restart or deploy, and that is why the backend is S3 rather than `local`.
- The service environment holds exactly `DATABASE_URL`, `ENVIRONMENT`, `JWT_SECRET`, `PORT`, `S3_ACCESS_KEY_ID`, `S3_BUCKET`, `S3_ENDPOINT_URL`, `S3_PREFIX`, `S3_REGION`, `S3_SECRET_ACCESS_KEY` and `STORAGE_BACKEND`, from the same read. `CORS_ALLOWED_ORIGINS` is not among them, so the allowlist in force is the code default in `services/api/api/core/config.py`, which is the Vercel origin plus localhost. That is why a preflight from the GitHub Pages origin is refused: the deployed service is running the code default rather than a configured allowlist, and that default happens to be the canonical origin named below.
- The canonical frontend is the Vercel deployment, `https://mindcraft-topaz.vercel.app`. The owner answered on 2026-12-05 that the Vercel version is the one in use, which is the frontend ADR-0007 already chose. The GitHub Pages site, `https://ahmedsalama101.github.io/MindCraft/`, is still live and serving a different, older build: the supervisor reports v0.7.2 from `23cc089`, and independently the two origins share only 4 of their 8 script chunks, so they are not the same build. Two origins serve the app and one of them is old. The live API allows the Vercel origin and refuses the Pages origin with HTTP 400, which is now consistent by decision rather than by accident. The GitHub Pages site is being shut down on the owner's approval of 2026-12-05 at 12:06, so the app ends with one canonical origin. It was still serving HTTP 200 at 12:07:31 that day; the moment it actually goes dark should be read from the site itself, not from when the work started. The reason belongs in the record for whoever reads this in three months and finds the Pages URL in old commits and old READMEs: two live copies of the same app, one of them at v0.7.2, is a worse state than one canonical origin, because nobody looking at either URL can tell which one is real.
- The in-process rate limiter (`api/core/rate_limit.py`) resets on restart and does not span instances. On a single instance that is a known limit already recorded in `docs/HOSTING.md`; it becomes a defect the moment a second instance exists.
- The free instance sleeps after a spell of inactivity, so the first request after a quiet period returns HTTP 503 and the retry succeeds. Observed on 2026-12-05: the first `GET /api/v1/health` of the session returned 503 and the immediate retry returned 200 with the health body. This is user-visible behaviour, not an outage: a client has to treat one 503 followed by a successful retry as a wake-up, and the app must not report a server error for it.

## What is reachable today

The server-side attachment path is live and tested, including byte-identical reads, but nothing in the app calls it: the frontend has no API client at all, so an attachment exists on the server only when someone calls the API directly with a token. This is a statement about today, not a promise about sync. ADR-0009's gate still decides when the app is allowed to call the API.

## Cost

Nothing has been paid anywhere, there is no card on file, and no paid add-on exists on any part of this deployment: the API runs on the free Render instance, the database and the object storage are on Neon's free plan, and no disk was added. The Neon plan is the weaker line in this paragraph and it is marked as such rather than smoothed over: it comes from `docs/HOSTING.md`'s plan description and the owner's confirmation that nothing is paid, not from a billing page. The owner's cost decision has therefore not been made in advance, and this amendment commits no money.

What remains open, and stays with the owner:

- whether to pay for an instance that does not sleep;
- what happens when the database or the object storage outgrows the free allowance. That is a spend when it arrives, and a decision then, not now.

## What this does not decide

- What the connection string holds beyond the host, the role and the TLS requirement. The credentials stay in the service environment and are not recorded here.
- Whether the API stays on Render permanently. `docs/HOSTING.md` remains the comparison if the owner wants to move it; this amendment records the current host, not a permanent one.
- Whose account the object storage bucket belongs to, and what it costs if it outgrows the free allowance. The bucket exists today; ownership and any spend are the owner's.
- When the GitHub Pages site actually goes dark. The decision to shut it down is made and recorded above, and the `gh-pages` branch is kept as history rather than deleted: deleting it would destroy the only record of how the static site was published and would gain nothing, because a disabled Pages site does not rebuild from it.
- The sync gate. ADR-0009 stands unchanged: no sync before the canonical document model, tag rules and link rules are unified and client/server compatibility is verified.

## Record corrections this amendment asks for

1. `docs/DEPLOYMENT.md` status line: "The static app path is live. The server path is planned." The second sentence is false and contradicts the document's own §2. Both paths are live; the heading of §2 should say so instead of "Server (Phase 1, planned)".
2. `docs/DEPLOYMENT.md` §1b: "Vercel (prepared, not deployed)", and `docs/DEPLOY_VERCEL.md`'s status line: "Nothing here has been run against a live Vercel or Neon account yet". `https://mindcraft-topaz.vercel.app/` serves the app at the domain root, with `vercel.json`'s security headers and `server: Vercel`, and the repository has Vercel's own checks running on its pull requests. A Vercel production deployment exists, and the Neon half of that line is stale too: the five migrations ran against the Neon endpoint recorded above.
3. `docs/HOSTING.md` status line: "Nothing here has been signed up for, and nothing here costs anything until the owner says so." A free Render service exists, so the first clause is stale. The cost clause stays true.
4. `README.md`: "There is no MindCraft server." A server exists and answers. Nothing in the app calls it, so the privacy claim that sentence supports still holds, but the sentence as written does not. Suggested replacement: "The app needs no server. An API exists for the sync work described in ADR-0007; nothing in the app calls it yet."
5. A `render.yaml` (or equivalent) should hold the service definition, so the deployed configuration is reviewable and reproducible from the repository. Until it does, the environment cannot be reviewed from code, and that is the one gap this amendment cannot close by itself.
6. `README.md`'s "Live app" line and `docs/DEPLOYMENT.md` §1 both present the GitHub Pages URL as the live app. The canonical app is `https://mindcraft-topaz.vercel.app`, per the owner's answer on 2026-12-05, and both should point there. The Pages site is on an older build (v0.7.2 from `23cc089` per the supervisor; a different build from the Vercel one in any case) and is being shut down, so the docs should stop describing it as the live app.
