// Post-build: inject a strict Content-Security-Policy <meta> into every exported HTML file.
// Inline scripts that Next.js emits are allowed by SHA-256 hash, so 'unsafe-inline' is never used for scripts.
// The policy itself lives in scripts/csp-policy.mjs. This is the only route a CSP takes to a page: each host
// serves its own build of these exported files, and scripts/headers.mjs sets no CSP header (see its top).
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { csp, inlineHashes } from "./csp-policy.mjs";

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

for (const file of walk("out").filter((f) => f.endsWith(".html"))) {
  let html = readFileSync(file, "utf8");
  const hashes = inlineHashes(html);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp(hashes)}"/><meta name="referrer" content="no-referrer"/>`;
  html = html.replace(/<head>/, `<head>${meta}`);
  writeFileSync(file, html);
  console.log(`CSP injected: ${file} (${hashes.length} inline script hashes)`);
}
