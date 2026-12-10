// The release path for the GitHub Pages site: the pre-deploy check runs first and a failure stops here,
// before gh-pages is cloned, copied or pushed. Nothing about the artifact changes between the check and
// the copy, so a tree that passes is the tree that ships.
//
// Usage:
//   node scripts/publish-pages.mjs                     # check, stage and commit locally; no push
//   node scripts/publish-pages.mjs --push              # the same, then push to gh-pages
//   node scripts/publish-pages.mjs --dir out --base-path /MindCraft --build-id 1796889111 --push
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

    // 3. Replace the branch contents with the checked tree, keeping only .git.
    for (const entry of readdirSync(work)) {
      if (entry !== ".git") rmSync(join(work, entry), { recursive: true, force: true });
    }
    cpSync(outDir, work, { recursive: true });
    writeFileSync(join(work, "build-id.txt"), `${args.buildId}\n`);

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
