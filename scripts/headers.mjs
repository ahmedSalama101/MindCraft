// Writes (or checks) vercel.json from the same policy the meta tag uses, so the deploy carries a real
// HTTP Content-Security-Policy - including frame-ancestors, which a meta tag cannot express - plus the
// other headers a static host never got to set on GitHub Pages.
//
// Vercel reads vercel.json before it builds, so the file is committed. `--check` recomputes it from a
// fresh `out/` and fails when the two disagree: that is the signal to run `npm run headers:write`.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { csp, inlineHashes } from "./csp-policy.mjs";

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

if (process.env.NEXT_PUBLIC_BASE_PATH) {
  console.error(
    `NEXT_PUBLIC_BASE_PATH is set to "${process.env.NEXT_PUBLIC_BASE_PATH}". vercel.json is generated from a` +
      " root build: the base path changes the inline scripts Next.js emits, so their hashes would be wrong for" +
      " Vercel and the app would load with a broken Content-Security-Policy.\n" +
      "Unset it and build again: `npm run build && npm run headers:write`.",
  );
  process.exit(2);
}

const pages = walk("out").filter((f) => f.endsWith(".html"));
if (!pages.length) {
  console.error("No exported HTML in out/. Run `npm run build` first.");
  process.exit(2);
}

// One header serves every page, so it allows the union of the inline scripts across all of them.
const hashes = pages.flatMap((f) => inlineHashes(readFileSync(f, "utf8")));
const policy = csp(hashes, { header: true });

const security = [
  { key: "Content-Security-Policy", value: policy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const config = {
  $schema: "https://openapi.vercel.sh/vercel.json",
  framework: null,
  installCommand: "npm ci",
  buildCommand: "npm run build",
  outputDirectory: "out",
  trailingSlash: true,
  headers: [
    { source: "/(.*)", headers: security },
    // The service worker must never be served from a stale cache, or an update can be pinned forever.
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] },
    // Hashed build output never changes under the same name.
    { source: "/_next/static/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
  ],
};

const text = JSON.stringify(config, null, 2) + "\n";

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync("vercel.json", "utf8");
  } catch {
    console.error("vercel.json is missing. Run `npm run headers:write`.");
    process.exit(1);
  }
  if (current !== text) {
    console.error("vercel.json does not match the policy in scripts/csp-policy.mjs.");
    console.error("Run `npm run headers:write` and commit the result. The usual cause is a change to the");
    console.error("provider host list or to the inline scripts Next.js emits.");
    process.exit(1);
  }
  console.log(`vercel.json matches the policy (${new Set(hashes).size} inline script hashes across ${pages.length} pages).`);
} else {
  writeFileSync("vercel.json", text);
  console.log(`vercel.json written (${new Set(hashes).size} inline script hashes across ${pages.length} pages).`);
}
