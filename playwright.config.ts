import { defineConfig, devices } from "@playwright/test";

/**
 * The suite drives the real static export (`out/`), served by `e2e/serve.mjs`, not `next dev`.
 * That is deliberate: the artifact under test is the one CI builds and ships, so a defect that only
 * exists after export or CSP injection cannot hide behind a dev server.
 *
 * Point it at another build with:
 *   E2E_APP_DIR=/path/to/other/out npm run test:e2e
 * or at a server already running with:
 *   E2E_BASE_URL=http://127.0.0.1:5000 npm run test:e2e
 */
const port = Number(process.env.E2E_PORT ?? 4173);
const appDir = process.env.E2E_APP_DIR ?? "out";
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  timeout: 45_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A retry is reported, not hidden: a regression fails both attempts, and a flake shows up in the run.
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [["github"], ["list"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  // Two layouts, because the app is two: below the md breakpoint the header paperclip is gone and
  // attaching a file goes through the editor's menu. `mobile.spec.ts` only runs on the phone project.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: [/mobile\.spec\.ts/, /visual\.spec\.ts/] },
    { name: "phone", use: { ...devices["Pixel 5"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `node e2e/serve.mjs ${appDir}`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        env: { PORT: String(port) },
      },
});
