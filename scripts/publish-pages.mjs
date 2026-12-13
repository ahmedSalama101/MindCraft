// The release path for the GitHub Pages site: the pre-deploy check runs first and a failure stops here,
// before gh-pages is cloned, copied or pushed. Nothing about the artifact changes between the check and
// the copy, so a tree that passes is the tree that ships.
//
// Usage:
//   node scripts/publish-pages.mjs                     # check, stage and commit locally; no push
//   node scripts/publish-pages.mjs --push              # the same, then push to gh-pages
//   node scripts/publish-pages.mjs --dir out --base-path /MindCraft --build-id 1796889111 --push
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runPredeployCheck } from "./predeploy-check.mjs";

function parseArgs(argv) {
  const args = {
    dir: "out",
    basePath: "/MindCraft",
    branch: "gh-pages",
    remote: "origin",
    push: false,
    workDir: "",
    buildId: process.env.NEXT_PUBLIC_BUILD_ID || String(Math.floor(Date.now() / 1000)),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--dir") args.dir = argv[++i];
    else if (flag === "--base-path") args.basePath = argv[++i];
    else if (flag === "--branch") args.branch = argv[++i];
    else if (flag === "--remote") args.remote = argv[++i];
    else if (flag === "--build-id") args.buildId = argv[++i];
    else if (flag === "--work-dir") args.workDir = argv[++i];
    else if (flag === "--push") args.push = true;
    else if (flag === "--help" || flag === "-h") args.help = true;
    else throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// How many builds' hashed assets the branch carries. Three, not eight: the window that actually creates a
// stale client is the ten minutes of HTTP caching on the HTML, and a slow publish is a worse failure than
// a client three deploys behind. An HTML a device still holds asks for the chunk names
// that HTML was built with; when those files are gone the entry chunk 404s and the app never leaves its
// loading state, with the site itself healthy. This is a local-first PWA whose clients are offline for
// days, so a stale client is normal, not exceptional.
const KEEP_BUILDS = 3;
const ASSET_LOG = ".builds.json";

/** Every file under `dir`, as paths relative to it, `/` separated. */
function listFiles(dir, prefix = "") {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

/**
 * Record this build's asset names and drop the ones only much older builds used.
 *
 * The previous tree is kept whole before the new one is copied over it, so this is the only place files are
 * removed: a file survives while any of the last KEEP_BUILDS builds used it. That keeps the promise a stale
 * client needs (its HTML's assets are still here) without growing the branch forever.
 */
export function retainAssets(work, outDir, buildId, keep, carried) {
  const nextDir = join(work, "_next");
  const logPath = join(nextDir, ASSET_LOG);
  let log = [];
  try {
    log = JSON.parse(readFileSync(logPath, "utf8"));
    if (!Array.isArray(log)) log = [];
  } catch {
    log = [];
  }
  // This build's own files, not everything sitting in the tree: a file the new build did not ship has to
  // age out like any other, or nothing would ever be dropped.
  const files = listFiles(join(outDir, "_next")).filter((path) => path !== ASSET_LOG);
  // A branch that has never recorded a build keeps what it already carries, so the assets an earlier deploy
  // left behind survive this rule's first run and then age out normally.
  if (log.length === 0 && carried.length > 0) log = [{ buildId: "carried", files: carried }];
  const retained = [{ buildId, files }, ...log.filter((entry) => entry && entry.buildId !== buildId)].slice(0, keep);
  const keepSet = new Set(retained.flatMap((entry) => entry.files ?? []));
  keepSet.add(ASSET_LOG);
  let removed = 0;
  // Every file in the tree, not only this build's: the ones an older build left behind are exactly what
  // this is for.
  for (const path of listFiles(nextDir)) {
    if (keepSet.has(path)) continue;
    rmSync(join(nextDir, path), { force: true });
    removed += 1;
  }
  writeFileSync(logPath, `${JSON.stringify(retained)}\n`);
  const bytes = listFiles(nextDir).reduce((sum, path) => sum + statSync(join(nextDir, path)).size, 0);
  return { kept: retained.map((entry) => entry.buildId), removed, bytes };
}

function main(args) {
  const outDir = resolve(args.dir);

  // 1. The gate. A tree that cannot be served never reaches gh-pages.
  return runPredeployCheck({ dir: outDir, basePath: args.basePath }).then((check) => {
    if (!check.ok) {
      console.error("\nPRE-DEPLOY CHECK FAILED, so gh-pages was not touched:");
      for (const failure of check.failures) console.error(` - ${failure}`);
      process.exit(1);
    }
    console.log(`Pre-deploy check passed (${check.checked} assets 200).`);

    // 2. A scratch clone of the branch that will receive the files.
    const work = args.workDir || mkdtempSync(join(tmpdir(), "publish-pages-"));
    const remoteUrl = git(process.cwd(), "remote", "get-url", args.remote).trim();
    if (existsSync(join(work, ".git"))) {
      git(work, "fetch", "--depth", "1", remoteUrl, args.branch);
      git(work, "reset", "--hard", "FETCH_HEAD");
    } else {
      git(process.cwd(), "clone", "--quiet", "--depth", "1", "--branch", args.branch, remoteUrl, work);
    }

    const carried = existsSync(join(work, "_next")) ? listFiles(join(work, "_next")) : [];
    // 3. Replace the branch's pages with the checked tree, but keep the hashed assets earlier builds
    //    shipped. Only the pages and payloads are replaced; `_next` accumulates and is trimmed below.
    for (const entry of readdirSync(work)) {
      if (entry === ".git" || entry === "_next") continue;
      rmSync(join(work, entry), { recursive: true, force: true });
    }
    cpSync(outDir, work, { recursive: true });
    writeFileSync(join(work, "build-id.txt"), `${args.buildId}\n`);
    const assets = retainAssets(work, outDir, args.buildId, KEEP_BUILDS, carried);
    console.log(
      `Assets: ${assets.removed} file(s) from builds older than the last ${KEEP_BUILDS} dropped, ` +
        `${(assets.bytes / 1e6).toFixed(1)} MB across builds ${assets.kept.join(", ")}.`,
    );

    git(work, "add", "-A");
    const dirty = git(work, "status", "--porcelain").trim();
    if (!dirty) {
      console.log("Nothing to publish: the branch already holds this exact tree.");
      return;
    }
    git(
      work,
      "-c",
      "user.name=MindCraft release",
      "-c",
      "user.email=release@users.noreply.github.com",
      "commit",
      "--quiet",
      "-m",
      `Deploy ${args.basePath} build ${args.buildId}`,
    );
    const sha = git(work, "rev-parse", "--short", "HEAD").trim();
    console.log(`Staged and committed ${sha} in ${work} (build ${args.buildId}, ${dirty.split("\n").length} paths).`);

    if (!args.push) {
      console.log("Not pushed: this was a dry run. Re-run with --push to publish to gh-pages.");
      return;
    }
    git(work, "push", "--quiet", remoteUrl, `HEAD:${args.branch}`);
    console.log(`Pushed ${sha} to ${args.branch}.`);
  });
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
    console.log("usage: node scripts/publish-pages.mjs [--dir out] [--base-path /MindCraft] [--build-id N] [--push]");
    process.exit(0);
  }
  await main(args);
}
