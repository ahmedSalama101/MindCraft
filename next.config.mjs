import { readFileSync } from "node:fs";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
// The version and the commit the build came from, so About can answer "which build is this" without
// anyone guessing. The commit is set by CI; a local build simply has none.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
/** @type {import('next').NextConfig} */
export default {
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_BUILD_COMMIT: process.env.GITHUB_SHA ?? "",
  },
  output: "export",
  basePath,
  images: { unoptimized: true },
  trailingSlash: true,
};
