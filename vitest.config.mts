import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Storage tests run against fake-indexeddb, so they prove the real code path without a browser. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
    setupFiles: ["lib/test-setup.ts"],
  },
});
