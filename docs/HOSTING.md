# Hosting the API: the options

Status: draft (2026-12-05). The options this decision was made from. Option B is the one taken: the API runs on Render's free plan, with the database and attachments on Neon (ADR-0007 and its amendment). The rest is kept as the record of what was weighed.

The frontend and the database are decided (ADR-0007): **Vercel** serves the PWA, **Neon** holds Postgres. What is open is where the FastAPI service runs. It needs a Postgres connection and somewhere to keep attachment bytes, and Vercel itself provides neither a database nor a disk.

Facts below are from each provider's own pricing page on 2026-12-05, with the page linked. Where a page did not state something, this document says so instead of guessing.

## Option A: the API as Vercel Functions, Neon for Postgres, Neon Object Storage for attachments

- **Free tier, Vercel Hobby:** $0. 1M function invocations a month and 360 GB-hours of provisioned function memory included; 1M CDN requests and 100 GB of fast data transfer a month. Source: https://vercel.com/pricing
- **Free tier, Neon Free:** permanent free plan, no credit card. Per project: 1 GB Postgres storage, 5 GB network transfer a month, 100 CU-hours of compute, 5 GB of Object Storage, 1M function invocations. Up to 100 projects, 20 GB of storage in total across them. Compute scales to zero after 5 minutes idle and starts again on the next query in a few hundred milliseconds; there is no pause or restore step and the connection string stays the same. Source: https://neon.com/pricing
- **Cold starts:** two of them. A Vercel function starts cold on the first request after a quiet period; Neon's compute wakes from zero on the first query. Both are typically sub-second to a couple of seconds on a small database. Every request after that is warm.
- **What it changes in the code:** the API has to fit a function shape: one ASGI entry point, no background threads, no long-lived in-process state. The rate-limit counters live in process memory (`api/core/rate_limit.py`), so they need a shared store (Neon, or Upstash) to work across instances. Attachment bytes move from the local disk to Object Storage. That is real work, not a config change.
- **What it needs from the owner:** a Vercel account, a Neon account, and a decision later if either free tier turns out to be too small. No card is needed for Neon Free; Vercel Hobby is free.

## Option B: the API as the existing Docker service on Render, Neon for Postgres

- **Render Hobby workspace:** $0 for the workspace itself plus compute. 25 services, 5 GB of bandwidth a month, custom domains, CDN, DDoS mitigation. Source: https://render.com/pricing
- **Compute cost:** the pricing page lists workspace tiers, not the free instance type, so the per-instance price and the idle spin-down behaviour have to be read from Render's instance documentation before this option can be quoted honestly. Not verified here.
- **Why it is attractive:** the Docker Compose service, the migrations, the entrypoint and the health checks already exist and are tested in CI. Nothing about the API's shape changes, and the attachment bytes can keep living on a disk.
- **What it changes in the code:** almost nothing. The rate-limit counters keep working because there is one process. Attachments need a persistent disk, which is a paid add-on on most hosts.
- **What it needs from the owner:** a Render account, and a decision about paying for a disk if attachments stay on the server.

## Option C: Fly.io

- **Free tier:** none listed. The pricing page bills machines from $2.19 a month for a 256 MB shared-CPU machine, volumes at $0.15 per GB a month, and Managed Postgres from $4 a month on the Developer plan. Source: https://fly.io/docs/about/pricing/
- **Why it is on the list anyway:** it runs the existing container as-is, keeps one process (so the in-process rate limits stay correct), and the monthly cost is small and predictable. It is the option if the owner would rather pay a few dollars than reshape the API for serverless.
- **What it needs from the owner:** a card, and a decision about a small monthly cost.

## Comparison

| | A: Vercel Functions + Neon | B: Docker on Render + Neon | C: Fly + Neon |
| --- | --- | --- | --- |
| Free tier | Yes, both halves | Workspace free, instance cost not verified | No free tier |
| API code changes | Serverless shape, shared rate-limit store, object storage for attachments | Almost none | Almost none |
| Cold starts | Function cold start plus Neon wake | Instance spin-down if a free instance is used | Machine start if stopped |
| Attachments | Neon Object Storage (5 GB free per project) | Needs a disk | Needs a volume |
| Time to first working deploy | Longer: code changes first | Shorter | Shortest |
| Cost when it grows | Per invocation and per CU-hour | Per instance hour | Per machine and per GB |

## Recommendation

Start with **A** for the frontend and the database only: deploy the PWA to Vercel and Neon with no API calls, which is the first step in ADR-0007 and costs nothing. Then choose the API host on evidence: if the rate limits and attachments have to move to shared services anyway, A keeps everything on two providers; if the priority is to get the existing, tested container live with the least change, B does that. C is the honest choice if a small fixed monthly cost is acceptable and reshaping the API is not.

B was chosen and built: Render for the API on its free plan, Neon for the database and attachments. Nothing else here is created, and no account is opened on the owner's behalf without his word.
