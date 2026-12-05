import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** jsdom because the markdown sanitiser needs a real DOM to sanitise into; fake-indexeddb because the
 *  storage and attachment code runs against IndexedDB. Nothing here mocks the app's own modules. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "jsdom",
    include: ["lib/**/*.test.ts"],
    setupFiles: ["lib/test-setup.ts"],
  },
});
