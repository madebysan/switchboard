// Usage: node <this file>          (run it in the prototype's folder)
// Sets a prototype up on Vercel for Switchboard, in one go. Safe to run again: each step is skipped when it is
// already done. It never asks for, creates or prints an account token.
//   1. checks the Vercel command line is installed and signed in
//   2. links the folder to a Vercel project (asks which, the first time)
//   3. creates a private Blob store and connects it to the project (where the branch list, labels and comments live)
//   4. script-tag prototypes only: names the project for Switchboard and sends /switchboard/api to the function
//   5. keeps Vercel's local files out of git
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const cwd = process.cwd();
const done = (text) => console.log(`✓ ${text}`);
const skip = (text) => console.log(`· ${text}`);
function stop(text) {
  console.error(`✗ ${text}`);
  process.exit(1);
}
// On Windows the Vercel command line is a .cmd file, which only starts through the shell. Every argument below
// is fixed text or the project's own name, which Vercel limits to letters, digits and hyphens.
const vercel = (args, inherit = false) => spawnSync("vercel", args, { cwd, encoding: "utf8", stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });

// 1. The command line.
const version = vercel(["--version"]);
if (version.error || version.status !== 0) stop("The Vercel command line isn't installed. Install it with `npm i -g vercel`, then run this again.");
if (vercel(["whoami"]).status !== 0) stop("The Vercel command line isn't signed in. Run `vercel login`, then run this again.");
done("Vercel command line is installed and signed in");

// 2. The project.
const projectFile = path.join(cwd, ".vercel", "project.json");
if (!existsSync(projectFile)) {
  console.log("This folder isn't linked to a Vercel project yet. Vercel will ask which one (or make a new one):");
  if (vercel(["link"], true).status !== 0 || !existsSync(projectFile)) stop("Linking didn't finish. Run `vercel link` yourself, then run this again.");
  done("Folder linked to a Vercel project");
} else skip("Folder is already linked to a Vercel project");
let projectName = "";
try {
  projectName = JSON.parse(readFileSync(projectFile, "utf8")).projectName ?? "";
} catch {
  stop("Couldn't read .vercel/project.json. Delete the .vercel folder and run this again.");
}
if (!projectName) projectName = path.basename(cwd);

// What is already set on the project (names only; values are never read).
const envList = vercel(["env", "ls"]);
if (envList.status !== 0) stop("Couldn't read the project's settings from Vercel. Check you have access to the project, then run this again.");
const has = (name) => new RegExp(`(^|\\s)${name}(\\s|$)`, "m").test(envList.stdout + envList.stderr);

// 3. Storage.
if (has("BLOB_READ_WRITE_TOKEN")) skip("Storage is already connected");
else {
  const store = vercel(["blob", "create-store", `${projectName}-switchboard`.slice(0, 60), "--access", "private", "--yes", "--environment", "production", "--environment", "preview"]);
  if (store.status !== 0) stop(`Couldn't create the storage:\n${(store.stderr || store.stdout).trim()}\nYou can also do it in the Vercel dashboard: Storage → create a Blob store (private) → connect it to this project.`);
  done("Private storage created and connected (Preview and Production)");
}

// 4. Script-tag prototypes: the function needs the project's name, and requests need to reach it.
const functionFile = ["api/switchboard.mjs", "api/switchboard.js"].find((f) => existsSync(path.join(cwd, f)));
if (functionFile) {
  if (has("SWITCHBOARD_PROJECT")) skip("Project name for Switchboard is already set");
  else {
    const add = vercel(["env", "add", "SWITCHBOARD_PROJECT", "-e", "production,preview", "--no-sensitive", "--value", projectName, "-y"]);
    if (add.status !== 0) stop(`Couldn't set SWITCHBOARD_PROJECT:\n${(add.stderr || add.stdout).trim()}`);
    done(`Project name for Switchboard set to "${projectName}"`);
  }
  const configFile = path.join(cwd, "vercel.json");
  let config = {};
  if (existsSync(configFile)) {
    try {
      config = JSON.parse(readFileSync(configFile, "utf8"));
    } catch {
      stop('vercel.json isn\'t valid JSON, so the routing rule wasn\'t added. Fix the file, or add this to its "rewrites" yourself:\n  { "source": "/switchboard/api/:path*", "destination": "/api/switchboard" }');
    }
  }
  const rewrites = Array.isArray(config.rewrites) ? config.rewrites : [];
  if (rewrites.some((r) => r && r.source === "/switchboard/api/:path*")) skip("Routing rule is already in vercel.json");
  else {
    config.rewrites = [...rewrites, { source: "/switchboard/api/:path*", destination: "/api/switchboard" }];
    writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
    done("Routing rule added to vercel.json (commit it)");
  }
}

// 5. Git.
const ignoreFile = path.join(cwd, ".gitignore");
const ignored = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : "";
const missing = [".vercel", ".env*"].filter((line) => !ignored.split(/\r?\n/).some((l) => l.trim() === line || l.trim() === `/${line}`));
if (missing.length === 0) skip("Vercel's local files are already kept out of git");
else {
  writeFileSync(ignoreFile, `${ignored}${ignored && !ignored.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
  done("Vercel's local files kept out of git (.gitignore)");
}

const deploy = functionFile ? "node switchboard-deploy.mjs" : "node switchboard/deploy-vercel.mjs";
console.log(`
Before deploying, choose access for each environment. Shared data stays off until you connect your sign-in
through authorize or set SWITCHBOARD_ACCESS=public for an intentionally public prototype. See INSTALL.md.
Deploy each branch:
  with a git repository connected to the project: push the branch
  without one: ${deploy}            (add --prod for the live site)`);
