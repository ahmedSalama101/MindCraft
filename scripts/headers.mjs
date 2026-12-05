// Writes (or checks) vercel.json: the static build settings plus the headers a static host never got to set
// on GitHub Pages.
//
// The Content-Security-Policy is deliberately NOT here. scripts/csp.mjs injects it into every exported page as
// a meta tag, in the same build that produced those pages, so the SHA-256 hashes of the inline scripts always
// match the HTML they are served with. A hash list committed to vercel.json cannot work: Vercel builds the site
// itself, and its output differs from any build made here. Measured on the PR #6 preview (commit c4cee36): of
// the seven inline scripts in the served HTML, six matched the committed hashes and one did not, so the app
// failed to hydrate and the page ended on Chrome's error screen. The one thing a meta tag cannot express,
// frame-ancestors, is covered here by X-Frame-Options: DENY.
import { readFileSync, writeFileSync } from "node:fs";

const security = [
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
    console.error("vercel.json does not match scripts/headers.mjs. Run `npm run headers:write` and commit the result.");
    process.exit(1);
  }
  console.log("vercel.json matches scripts/headers.mjs.");
} else {
  writeFileSync("vercel.json", text);
  console.log("vercel.json written.");
}
