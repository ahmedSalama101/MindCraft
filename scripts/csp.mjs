// Post-build: inject a strict Content-Security-Policy <meta> into every exported HTML file.
// Inline scripts that Next.js emits are allowed by SHA-256 hash, so 'unsafe-inline' is never used for scripts.
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const hosts = JSON.parse(readFileSync("lib/allowed-hosts.json", "utf8"));
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

for (const file of walk("out").filter((f) => f.endsWith(".html"))) {
  let html = readFileSync(file, "utf8");
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:json|ld\+json)")[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  const csp = [
    "default-src 'none'",
    `script-src 'self' ${[...new Set(hashes)].join(" ")}`,
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${hosts.map((h) => "https://" + h).join(" ")}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}"/><meta name="referrer" content="no-referrer"/>`;
  html = html.replace(/<head>/, `<head>${meta}`);
  writeFileSync(file, html);
  console.log(`CSP injected: ${file} (${hashes.length} inline script hashes)`);
}
