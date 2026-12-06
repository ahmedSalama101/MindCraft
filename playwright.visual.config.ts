import { defineConfig } from "@playwright/test";

/**
 * The visual harness (ADR-0020, PR 0). It is its own config, not a project of the main one, on purpose:
 * pixel baselines depend on the machine that drew them, so they must never be part of `npm run test:e2e`,
 * which gates every PR. `npm run visual:check` compares, `npm run visual -- --update-snapshots` rewrites.
 *
 * Baselines live in e2e/visual-baseline/ under stable names (no platform suffix), and are meant to be
 * produced on the CI runner image (ubuntu-24.04) so that font rasterisation matches the machine that
 * compares them.
 */
const port = Number(process.env.E2E_PORT ?? 4174);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "visual.spec.ts",
  snapshotPathTemplate: "{testDir}/visual-baseline/{arg}{ext}",
  timeout: 45_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  // No retries: a screenshot that differs once is a difference, and a flaky harness must show itself.
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: { baseURL, trace: "retain-on-failure" },
  projects: [{ name: "visual" }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "node e2e/serve.mjs out", url: baseURL, reuseExistingServer: !process.env.CI, timeout: 30_000, env: { PORT: String(port) } },
});
