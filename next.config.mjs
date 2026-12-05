import { readFileSync } from "node:fs";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

// The CSP that Vercel serves allows Next's inline bootstrap scripts by their SHA-256 hash, and those hashes
// live in a committed vercel.json. Next otherwise generates a random build id for every build, that id lands
// in the inline payload, and the hashes change - so a committed hash could never match the build Vercel runs.
// Pinning the build id to the package version makes a build reproducible: the same source always produces the
// same hashes. When app code changes the inline payload, `npm run headers:write` regenerates vercel.json, and
// the `vercel` CI job fails if that was forgotten.
const buildId = `v${version}`;

/** @type {import('next').NextConfig} */
export default {
  output: "export",
  basePath,
  images: { unoptimized: true },
  trailingSlash: true,
  generateBuildId: async () => buildId,
};
