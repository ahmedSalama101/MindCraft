// One source for the security policy. Each host serves its own build of the same export pipeline, and
// scripts/csp.mjs writes this policy into each page as a <meta> tag, so there is no second copy to drift
// from. Neither host sets a CSP HTTP header: scripts/headers.mjs writes six static headers to vercel.json
// and deliberately no CSP.
// Nothing here reads a secret: the provider host list is a public file.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export const providers = JSON.parse(readFileSync("lib/allowed-hosts.json", "utf8"));
/** The one host a bookmark's page title is read through (lib/page-title.ts). Its own file, because it is not
 *  a model provider: a host added here is a host the app will talk to for something other than AI. */
export const previewHosts = JSON.parse(readFileSync("lib/preview-hosts.json", "utf8"));

/**
 * The one stylesheet the note editor injects at runtime, allowed by hash.
 *
 * CodeMirror 6 builds its own stylesheet in JavaScript and appends it as a <style> element, so it can never
 * be a file served from 'self'. The sheet is deterministic for a given extension set - the same modules
 * always produce the same text - so its SHA-256 is stable and can be allowed here instead of opening
 * style-src to 'unsafe-inline' or a nonce. `lib/editor/codemirror-styles.test.ts` mounts the editor's real
 * extension set (lib/editor/codemirror-setup.ts) in jsdom and fails with the new hash whenever the sheet
 * changes, so this constant cannot go stale without a red test.
 */
export const CODEMIRROR_STYLE_HASH = "'sha256-3P3NKdruYv8j+QVHjJ26ImRTPpyvT5QZcnNvDXycfbQ='";

/** SHA-256 of every inline script in a page, which is how the policy allows Next.js's bootstrap
 *  without ever using 'unsafe-inline'. */
export const inlineHashes = (html) =>
  [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:json|ld\+json)")[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);

/**
 * The policy itself. `frame-ancestors` is only meaningful in a header (browsers ignore it in a meta
 * tag), so it is added for the Vercel header and left out of the meta tag.
 */
export function csp(hashes, { header = false } = {}) {
  const list = [...new Set(hashes)];
  const parts = [
    "default-src 'none'",
    `script-src 'self' ${list.join(" ")}`.trim(),
    `style-src 'self' ${CODEMIRROR_STYLE_HASH}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${[...providers, ...previewHosts].map((h) => "https://" + h).join(" ")}`.trim(),
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ];
  if (header) parts.push("frame-ancestors 'none'");
  return parts.join("; ");
}
