// Pre-deploy gate for the GitHub Pages build: it judges the artifact, not the docs.
//
// Twice a root deploy went out that could not work, and both times every existing check looked at the
// source instead of at what was about to be published:
//
//   1. The Pages site is served at /MindCraft/, so an export built without NEXT_PUBLIC_BASE_PATH
//      references /_next/... and every asset 404s while the HTML still answers 200. The page is blank.
//   2. Pages runs Jekyll unless the publish tree carries .nojekyll, and Jekyll drops directories that
//      start with an underscore. Without the file, _next/ is never published and every chunk 404s.
//
// So this stages the export the way Pages serves it (under the base path), requires .nojekyll in the
// publish tree, then fetches the generated HTML and every asset it references over HTTP from that
// staged path, failing on any non-200.
//
// Usage:
//   node scripts/predeploy-check.mjs                      # checks ./out for the /MindCraft site
//   node scripts/predeploy-check.mjs --dir out --base-path /MindCraft
//   node scripts/predeploy-check.mjs --dir /tmp/publish   # any publish tree
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".map": "application/json",
};

/** The base path as a prefix with no trailing slash: "/MindCraft" or "" for a root-served host. */
export function normalizeBase(basePath) {
  if (!basePath || basePath === "/") return "";
  return ("/" + basePath.replace(/^\/+|\/+$/g, "")).replace(/\/+$/, "");
}

/** The rel values that make a <link> load a file rather than hint at an origin or a page. */
const ASSET_RELS = new Set([
  "stylesheet",
  "preload",
  "modulepreload",
  "icon",
  "shortcut",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
  "apple-touch-startup-image",
  "manifest",
  "mask-icon",
]);

/** Attributes of one tag, lowercased names, as a plain object. */
function attributes(source) {
  const found = {};
  for (const m of source.matchAll(/([a-zA-Z-:]+)\s*=\s*"([^"]*)"/g)) found[m[1].toLowerCase()] = m[2];
  return found;
}

/**
 * Every file a page loads: script/link/img/source/video/audio refs and srcset candidates.
 * Page links and origin hints (`<a href>`, `<link rel="preconnect">`) are not files and are left out.
 */
export function assetRefsFromHtml(html) {
  const urls = new Set();
  const add = (url) => {
    if (url && !url.startsWith("data:")) urls.add(url);
  };
  for (const m of html.matchAll(/<(script|link|img|source|video|audio)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = attributes(m[2]);
    if (tag === "link") {
      const rels = (attrs.rel || "").toLowerCase().split(/\s+/).filter(Boolean);
      if (!rels.some((rel) => ASSET_RELS.has(rel))) continue;
      add(attrs.href);
      continue;
    }
    add(attrs.src);
    add(attrs.poster);
    if (attrs.srcset) {
      for (const candidate of attrs.srcset.split(",")) {
        const url = candidate.trim().split(/\s+/)[0];
        add(url);
      }
    }
  }
  return [...urls];
}

/** Every URL a stylesheet points at, so fonts and background images are covered too. */
export function assetRefsFromCss(css) {
  const urls = new Set();
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) urls.add(m[1]);
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']([^"']+)["']/gi)) urls.add(m[1]);
  return [...urls];
}

export function isRootRelative(url) {
  return url.startsWith("/") && !url.startsWith("//");
}

/** Root-relative URLs that do not sit under the base path: on Pages these are the 404s. */
export function prefixOffenders(urls, basePath) {
  const base = normalizeBase(basePath);
  if (!base) return [];
  return urls.filter(isRootRelative).filter((url) => !(url === base || url.startsWith(base + "/")));
}

/** Every file under a directory, as paths relative to it. */
function walkFiles(root, prefix = "") {
  const out = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walkFiles(root, rel));
    else out.push(rel);
  }
  return out;
}

/** A tiny static server: what Pages does for these files, with no Jekyll in the way. */
function serveTree(root) {
  const server = createServer((req, res) => {
    const raw = decodeURIComponent((req.url || "/").split("?")[0].split("#")[0]);
    const target = normalize(join(root, raw));
    if (!target.startsWith(root + sep) && target !== root) {
      res.writeHead(403).end("forbidden");
      return;
    }
    let file = target;
    if (existsSync(file) && !extname(file)) file = join(file, "index.html");
    if (!existsSync(file)) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((done) => {
    server.listen(0, "127.0.0.1", () => done({ server, port: server.address().port }));
  });
}

/**
 * Check one publish tree. Returns { ok, failures, checked, base } and never throws for a bad artifact:
 * the caller decides what to print.
 */
export async function runPredeployCheck({ dir = "out", basePath = "/MindCraft", quiet = false } = {}) {
  const base = normalizeBase(basePath);
  const outDir = resolve(dir);
  const failures = [];
  const say = (line) => {
    if (!quiet) console.log(line);
  };

  say(`Pre-deploy check: dir=${outDir} base=${base || "/"}`);

  // 1. There has to be an export to judge.
  const indexPath = join(outDir, "index.html");
  if (!existsSync(indexPath)) {
    failures.push(
      `no index.html in ${outDir}: build the export first (NEXT_PUBLIC_BASE_PATH=${base} npm run build).`,
    );
  }

  // 2. Jekyll must be off, or _next/ never reaches the CDN.
  if (!existsSync(join(outDir, ".nojekyll"))) {
    failures.push(
      "the publish tree has no .nojekyll, so Pages runs Jekyll and drops _next/: every chunk 404s. " +
        "It is committed at public/.nojekyll and the build copies it into the export; restore it.",
    );
  }

  // 3. The export has to be built for the path it will be served from.
  const html = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : "";
  const htmlRefs = assetRefsFromHtml(html);
  const offenders = prefixOffenders(htmlRefs, base);
  if (base && htmlRefs.length && offenders.length) {
    const sample = [...new Set(offenders)].slice(0, 3).join(", ");
    failures.push(
      `${offenders.length} asset reference(s) in index.html ignore the base path ${base} (${sample}). ` +
        `This export was built without NEXT_PUBLIC_BASE_PATH=${base}; on Pages every one of them 404s.`,
    );
  }
  if (base && htmlRefs.length && !htmlRefs.some((u) => isRootRelative(u) && u.startsWith(`${base}/_next/`))) {
    failures.push(
      `index.html references no ${base}/_next/ asset, so it is not an export built for ${base}.`,
    );
  }

  if (failures.length) return { ok: false, failures, checked: 0, base };

  // 4. Stage it the way Pages serves it, then fetch the HTML and every asset it points at.
  const stage = mkdtempSync(join(tmpdir(), "predeploy-"));
  const served = base ? join(stage, base.slice(1)) : stage;
  cpSync(outDir, served, { recursive: true });
  const { server, port } = await serveTree(stage);
  const origin = `http://127.0.0.1:${port}`;
  const pageUrl = `${origin}${base}/`;

  try {
    const page = await fetch(pageUrl);
    if (page.status !== 200) {
      failures.push(`the staged page ${base}/ answered ${page.status}, not 200.`);
      return { ok: false, failures, checked: 0, base };
    }
    const stagedHtml = await page.text();
    if (!/<title[^>]*>\s*MindCraft/i.test(stagedHtml)) {
      failures.push(`the staged page ${base}/ does not look like the app (no MindCraft <title>).`);
    }

    const wanted = new Set();
    for (const ref of assetRefsFromHtml(stagedHtml)) {
      if (isRootRelative(ref)) wanted.add(ref);
      else if (!ref.startsWith("data:") && !ref.startsWith("#") && !ref.startsWith("mailto:")) wanted.add(ref);
    }

    // Every chunk under _next/, not only the ones the HTML names: the runtime loads more of them later,
    // and a half-copied tree (a missing chunk) blanks the page just as thoroughly as a 404 on all of them.
    const staticDir = join(served, "_next");
    if (existsSync(staticDir)) {
      for (const rel of walkFiles(staticDir)) wanted.add(`${base}/_next/${rel}`);
    }

    const checked = new Set();
    const queue = [...wanted];
    while (queue.length) {
      const ref = queue.shift();
      const url = isRootRelative(ref) ? `${origin}${ref}` : new URL(ref, pageUrl).toString();
      if (checked.has(url)) continue;
      checked.add(url);
      const res = await fetch(url);
      const label = isRootRelative(ref) ? ref : url;
      if (res.status !== 200) {
        failures.push(`${res.status} for ${label}`);
        continue;
      }
      // A truncated copy answers 200 with nothing in it, and the page breaks the same way.
      const body = Buffer.from(await res.arrayBuffer());
      if (body.byteLength === 0) {
        failures.push(`empty file (0 bytes) at ${label}`);
        continue;
      }
      // Stylesheets can point at fonts and images of their own.
      if (url.endsWith(".css")) {
        for (const inner of assetRefsFromCss(body.toString("utf8"))) {
          if (inner.startsWith("data:")) continue;
          const innerUrl = isRootRelative(inner) ? `${origin}${inner}` : new URL(inner, url).toString();
          if (!checked.has(innerUrl)) queue.push(isRootRelative(inner) ? inner : innerUrl);
        }
      }
    }

    if (!failures.length && checked.size < 2) {
      failures.push("the page references no assets to check, which is not a real export.");
    }

    return { ok: failures.length === 0, failures, checked: checked.size, base };
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(stage, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const args = { dir: "out", basePath: "/MindCraft" };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--dir") args.dir = argv[++i];
    else if (flag === "--base-path") args.basePath = argv[++i];
    else if (flag === "--help" || flag === "-h") args.help = true;
    else throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message || error));
    process.exit(2);
  }
  if (args.help) {
    console.log("usage: node scripts/predeploy-check.mjs [--dir out] [--base-path /MindCraft]");
    process.exit(0);
  }
  const result = await runPredeployCheck({ dir: args.dir, basePath: args.basePath });
  if (!result.ok) {
    console.error("\nPRE-DEPLOY CHECK FAILED");
    for (const failure of result.failures) console.error(` - ${failure}`);
    console.error("\nRefusing to publish this tree to gh-pages.");
    process.exit(1);
  }
  console.log(
    `\nPRE-DEPLOY CHECK PASSED: .nojekyll present, staged under ${result.base}/, ` +
      `${result.checked} assets served 200 (html, js, css, icons).`,
  );
}
