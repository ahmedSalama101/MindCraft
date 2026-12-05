# Deploy the PWA on Vercel

Status: prepared 2026-12-05. Nothing here has been run against a live Vercel or Neon account yet; what was
verified locally is listed at the end.

This is the first step of the hosting plan. It serves the same static export that runs on GitHub Pages from
Vercel instead, with real HTTP security headers. The app still needs no server, no account and no database,
and every note stays in the browser.

The Neon part is here because it is free and takes a minute, and it creates the database the next step will
use. Nothing in this step connects to it or writes to it.

## Cost

Both plans are free, and neither needs a card.

| Service | Plan | What it includes |
| --- | --- | --- |
| Vercel | Hobby, 0 USD/month | 100 GB bandwidth per month, HTTPS included. https://vercel.com/pricing |
| Neon | Free | 100 projects; each project gets 100 compute-hours and 1 GB of Postgres storage per month; compute scales to zero after 5 idle minutes; no card, and free projects are not paused for inactivity. https://neon.com/pricing |

Vercel's Hobby plan is the free personal plan; the Pro plan (20 USD/month) is the one for a business. MindCraft
fits Hobby today. The pricing above is from the two pages as they read on 2026-12-05.

Hobby is for personal, non-commercial use, and Vercel's terms allow Hobby content to be used for model training
and shared for product development unless that is opted out in the team settings. That is acceptable while the
only thing hosted is the open-source app itself and every note stays in the browser: no user content ever
reaches Vercel. Revisit it before anything private is served from this project, and check the opt-out when the
account is created.

## What is already in the repository

| File | What it does |
| --- | --- |
| `vercel.json` | Committed build settings and headers. Generated, never hand-edited. |
| `scripts/csp-policy.mjs` | The one policy shared by the meta tag (GitHub Pages) and the HTTP header (Vercel), so they cannot drift. |
| `scripts/headers.mjs` | Writes `vercel.json` from a root build; `--check` fails when the committed file no longer matches. |
| `package.json` | `headers:write` and `headers:check`, and `engines.node: 22.x` so Vercel and CI build on the same Node. |
| `next.config.mjs` | Pins the Next build id to the package version, so a build is reproducible and the committed hashes match the build Vercel runs. |
| `.github/workflows/ci.yml` | The `vercel` job builds with no base path and runs `headers:check` on every push. |

Headers sent on every path:

- `Content-Security-Policy`: `default-src 'none'`; scripts only from the site plus the SHA-256 hashes of the inline
  bootstrap scripts; styles from the site; images from the site, `data:` and `blob:`; connections only to the site
  and the AI providers in `lib/allowed-hosts.json`; `frame-ancestors 'none'`; no forms, no objects.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`,
  `Cross-Origin-Opener-Policy: same-origin`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`.
- `Cache-Control: no-cache, must-revalidate` on `/sw.js` so an update can never be pinned to a stale service
  worker, and `public, max-age=31536000, immutable` on `/_next/static/(.*)`.

The header is stricter than the meta tag on GitHub Pages, which cannot express `frame-ancestors` at all.

## Build settings

`vercel.json` sets these, so the import screen only has to agree with it.

| Setting | Value |
| --- | --- |
| Framework preset | Other (`framework: null` in `vercel.json`) |
| Root directory | repository root |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `out` |
| Node.js version | 22.x, from `engines` in `package.json` |

## Environment variables

| Name | Value on Vercel | Why |
| --- | --- | --- |
| `NEXT_PUBLIC_BASE_PATH` | Do not add it, or leave it empty | The app is served at the domain root. `/MindCraft` is only for the GitHub Pages sub-path. Setting it on Vercel produces a blank page. |
| `DATABASE_URL` | Not in this project | It belongs to the API project when the API is deployed, is server-side only, and is never prefixed `NEXT_PUBLIC_`. |

There is nothing to paste into the repository and no secret involved in this deploy. The AI key is typed into
the app on the device and goes only to the provider the user picks.

`vercel.json` is generated from a build with no base path. `scripts/headers.mjs` refuses to run while
`NEXT_PUBLIC_BASE_PATH` is set, because the base path changes the inline scripts and therefore their hashes.

Any change to app code changes the inline payload and therefore the hashes: run `npm run headers:write` and
commit `vercel.json` in the same change. The `vercel` CI job fails when that was forgotten, so a deploy with a
stale policy cannot reach production.

## Part 1: Vercel (four screens, about two minutes)

1. On the phone, open https://vercel.com and choose **Sign Up**, then **Continue with GitHub**. Approve the
   authorization. This creates a free Hobby account.
2. Choose **Add New**, then **Project**. Pick **MindCraft** from the repository list. If it is not listed, choose
   **Adjust GitHub App Permissions** and tick the repository, then come back.
3. Confirm the settings: Framework Preset **Other**, Root Directory **./**, Install Command **npm ci**, Build
   Command **npm run build**, Output Directory **out**. Leave Environment Variables empty.
4. Choose **Deploy** and wait about a minute. The production URL looks like
   `https://mindcraft-<random>.vercel.app`.

Send back: the production URL, and the build log if the build fails. Nothing else is needed.

## Part 2: Neon (optional today, free)

The database the API will use in the next step. Creating it now connects nothing.

1. Open https://neon.com and choose **Sign up with GitHub**.
2. Create a project named `mindcraft` and pick the region closest to you. Frankfurt (AWS `eu-central-1`) is the
   nearest of the usual choices to Cairo.
3. Open **Connect** in the project dashboard and copy the connection string. Keep it in Neon's dashboard.

Do not send the connection string to anyone, and not in chat either: it contains the database password. When the
API is deployed, paste it into the API project's environment variables directly. It is never committed, and it
never goes into the browser app.

## How to know it worked

On the phone, at the production URL:

- the app loads and the list shows **Welcome to MindCraft**
- **+ Note** creates a note, typing works, and the note is still there after a reload
- the browser offers **Add to Home Screen**
- from any shell: `curl -sI https://<url>/ | grep -i content-security-policy` prints the policy, and
  `curl -sI https://<url>/ | grep -i x-frame-options` prints `DENY`

## If something goes wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| The build fails with `next: not found` | The install command skipped dev dependencies. | Install Command must be `npm ci`. |
| The page loads unstyled and the console shows CSP errors | `vercel.json` hashes are stale for the build. | Unset `NEXT_PUBLIC_BASE_PATH`, run `npm run build && npm run headers:write`, commit, redeploy. |
| A note URL returns 404 on reload | Trailing slash mismatch. | `vercel.json` sets `trailingSlash: true`; keep it. |
| The app opens at `/MindCraft/` and stays blank | `NEXT_PUBLIC_BASE_PATH` was added to the project. | Remove the variable and redeploy. |
| The AI actions fail with a network error | The provider refuses browser requests. | Use Gemini, or an endpoint that allows CORS; the app names the refused host. |

## Rolling back

Vercel keeps every deployment: **Deployments**, pick the previous one, **Promote**. GitHub Pages keeps serving
https://ahmedsalama101.github.io/MindCraft/ throughout; this is a second host, not a replacement.

## What was verified locally, and what was not

Verified on 2026-12-05 by serving `out/` with the exact headers from `vercel.json` and loading it at 390x844 in
Chrome: the app renders, the stylesheet loads, `+ Note` opens the editor, a note survives a reload, the service
worker registers at the root scope, and there is no CSP violation, page error or failed request. The headers
were read back with `curl` on the same server.

Not verified: a real Vercel build, a real deployment, and anything on Neon, because that needs the accounts. The
first deploy is the test.
