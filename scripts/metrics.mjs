#!/usr/bin/env node
/**
 * Size metrics for the built static export (ADR-0020, PR 0): the measuring stick for the Tailwind 4
 * migration. Run after `npm run build`.
 *
 *   node scripts/metrics.mjs           writes metrics.json (not committed)
 *   node scripts/metrics.mjs --check   compares with metrics.baseline.json and exits 1 when the CSS grew
 *                                      or the JavaScript moved by more than 1024 bytes (gzip), printing
 *                                      every delta, not only pass or fail
 *   node scripts/metrics.mjs --update-baseline   rewrites metrics.baseline.json (a reviewed act)
 *
 * CSS is every .css file under out/_next/static. JavaScript is the set of chunks each exported HTML page
 * loads with a script tag, counted once per page and once overall.
 */
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, relative } from "node:path";

const OUT = "out";
const BASELINE = "metrics.baseline.json";
const JS_TOLERANCE = 1024;

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files.sort();
}

const size = (file) => {
  const bytes = readFileSync(file);
  return { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
};
const sum = (files) => files.map(size).reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip }), { raw: 0, gzip: 0 });

if (!existsSync(OUT)) {
  console.error(`No ${OUT}/ directory. Run "npm run build" first.`);
  process.exit(2);
}

const staticDir = join(OUT, "_next", "static");
const cssFiles = walk(staticDir).filter((f) => f.endsWith(".css"));

/** A script tag names the path it is served at, which carries the export's base path: the page says
 *  /MindCraft/_next/... while the file on disk is out/_next/.... Looking the tag's path up directly found
 *  nothing, so every JavaScript number in this report was zero and the check could not see the JavaScript
 *  move at all. */
const resolve = (src) => {
  const clean = src.replace(/^\//, "").split("?")[0];
  const direct = join(OUT, clean);
  if (existsSync(direct)) return direct;
  const at = clean.indexOf("_next/");
  if (at > 0) {
    const stripped = join(OUT, clean.slice(at));
    if (existsSync(stripped)) return stripped;
  }
  return null;
};

const pages = walk(OUT).filter((f) => f.endsWith(".html") && !f.includes(`${join(OUT, "_next")}`));
const routes = {};
const allJs = new Set();
for (const page of pages) {
  const html = readFileSync(page, "utf8");
  const srcs = [...html.matchAll(/<script[^>]*\ssrc="([^"]+\.js)"/g)].map((m) => m[1]);
  const files = [...new Set(srcs)].map(resolve).filter(Boolean);
  files.forEach((f) => allJs.add(f));
  routes["/" + relative(OUT, page).replace(/index\.html$/, "").replace(/\.html$/, "")] = { ...sum(files), files: files.length };
}

const metrics = {
  css: { ...sum(cssFiles), files: cssFiles.length },
  js: { ...sum([...allJs]), files: allJs.size },
  routes,
};

// A measurement of nothing is not a pass. This script spent its whole life resolving script tags against the
// export's base path, finding no files, and reporting a half-megabyte "decrease" that read as green.
if (metrics.css.files === 0 || metrics.js.files === 0) {
  console.error(
    `Measured ${metrics.css.files} stylesheet(s) and ${metrics.js.files} script(s) under ${OUT}/. ` +
      "A check that measures nothing reports a large decrease and looks green, so this is a failure, not a result. " +
      "Check how the export names its files before trusting any number.",
  );
  process.exit(3);
}

const args = new Set(process.argv.slice(2));
if (args.has("--update-baseline")) {
  writeFileSync(BASELINE, JSON.stringify(metrics, null, 2) + "\n");
  console.log(`Wrote ${BASELINE}`);
  process.exit(0);
}
writeFileSync("metrics.json", JSON.stringify(metrics, null, 2) + "\n");

const fmt = (n) => (n > 0 ? `+${n}` : `${n}`);
console.log(`CSS  ${metrics.css.files} file(s)  raw ${metrics.css.raw} B  gzip ${metrics.css.gzip} B`);
console.log(`JS   ${metrics.js.files} file(s)  raw ${metrics.js.raw} B  gzip ${metrics.js.gzip} B`);
for (const [route, m] of Object.entries(routes)) console.log(`  ${route}  ${m.files} chunk(s)  gzip ${m.gzip} B`);

if (args.has("--check")) {
  if (!existsSync(BASELINE)) {
    console.error(`No ${BASELINE}. Create it with "node scripts/metrics.mjs --update-baseline".`);
    process.exit(2);
  }
  const base = JSON.parse(readFileSync(BASELINE, "utf8"));
  const dCssRaw = metrics.css.raw - base.css.raw;
  const dCssGz = metrics.css.gzip - base.css.gzip;
  const dJsGz = metrics.js.gzip - base.js.gzip;
  console.log("\nAgainst the baseline:");
  console.log(`  CSS raw   ${fmt(dCssRaw)} B`);
  console.log(`  CSS gzip  ${fmt(dCssGz)} B`);
  console.log(`  JS gzip   ${fmt(dJsGz)} B (tolerance +/- ${JS_TOLERANCE} B)`);
  for (const [route, m] of Object.entries(routes)) {
    const b = base.routes?.[route];
    console.log(`  ${route} JS gzip  ${b ? fmt(m.gzip - b.gzip) + " B" : "new route"}`);
  }
  const failures = [];
  if (dCssRaw > 0 || dCssGz > 0) failures.push("the stylesheet grew");
  if (Math.abs(dJsGz) > JS_TOLERANCE) failures.push(`the JavaScript moved by more than ${JS_TOLERANCE} bytes`);
  if (failures.length) {
    console.error(`\nFAILED: ${failures.join("; ")}.`);
    process.exit(1);
  }
  console.log("\nOK: the CSS did not grow and the JS is within tolerance.");
}
