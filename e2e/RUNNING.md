# Running the end-to-end suite

The suite drives the real static export. Build it first, then run Playwright:

```
npx next build
node scripts/csp.mjs
npx playwright test
```

## Two workers, not more

This box cannot run more than two Chromium workers. Above two, pages stall and the suite
reports 50 second timeouts with broken video zips that look like app bugs and are not: the
machine is out of the capacity the pages need, so nothing on them answers.

So:

- two workers is the ceiling: `npx playwright test --workers=2`
- the heaviest files run at one: `writing-island`, `mobile`, `graph-perf`, `search-perf`
- a batch of files that all mount the app is about 60 to 90 seconds at two workers. Past that,
  split the batch rather than raising the worker count.
- a test that fails inside a batch and passes when its own file runs alone at one worker is
  the box, not the app. Re-run it alone before believing it, and before reporting it.
