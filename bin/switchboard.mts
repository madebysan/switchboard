#!/usr/bin/env node
// The `switchboard` command: Switchboard on this computer, for any prototype, without remembering options.
//
//   switchboard init     look at the prototype and write switchboard.json (how to run it, install it, what to copy)
//   switchboard start    run the helper: the panel's script, the routes, and a server per branch
//   switchboard doctor   check the setup and say, in plain words, what is missing
//   switchboard stop     stop the helper and every branch server it started
//   switchboard clean    remove the branch working copies (the branches themselves stay)
//
// Run it in the prototype's folder, or give the folder as the last word. Local use only.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, appendFileSync, readdirSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { checkServer, processStarted, stopProcess } from "../src/server/processes.ts";
import type { ProcessCheck, RecordedProcess } from "../src/server/processes.ts";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Piped into something that stops reading early (`switchboard doctor | head`): end quietly, not with a stack trace.
process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EPIPE") process.exit(0);
});
const CONFIG = "switchboard.json";
const HELPER_STATE = "switchboard-helper.json";

interface Config {
  /** Where the prototype's main branch runs: the address you open it at. */
  main: string;
  /**
   * The command that serves one branch's working copy; {port} becomes its port. One line, with quotes around a
   * word that has spaces in it, or a list of words.
   */
  dev: string;
  /** The command that installs a working copy's packages; "" when there is nothing to install. Same two forms. */
  install: string;
  /** Files git doesn't carry that the prototype needs to run. */
  copy: string[];
  /** Additional variable names the branch server may inherit. */
  passEnv?: string[];
  /** The helper's own port. */
  port: number;
}

const argv = process.argv.slice(2);
const command = argv[0] ?? "help";
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const dirArg = argv.slice(1).find((a) => !a.startsWith("--"));
const dir = path.resolve(dirArg ?? ".");

const ok = (text: string): void => console.log(`✓ ${text}`);
const note = (text: string): void => console.log(`· ${text}`);
const bad = (text: string): void => console.log(`✗ ${text}`);
function stop(text: string): never {
  console.error(`✗ ${text}`);
  process.exit(1);
}

function git(args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** The repo's shared git folder, where Switchboard keeps its local state (never committed). */
function commonDir(): string | null {
  const common = git(["rev-parse", "--git-common-dir"]);
  return common ? path.resolve(dir, common) : null;
}

function readConfig(): Config | null {
  const file = path.join(dir, CONFIG);
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    stop(`${CONFIG} isn't valid JSON. Fix it, or delete it and run \`switchboard init\` again.`);
  }
  const c = raw as Partial<Config>;
  // A command may be written as a list of words; it travels as one line with each word quoted.
  const line = (v: unknown): unknown => (Array.isArray(v) && v.every((w) => typeof w === "string") ? v.map((w) => JSON.stringify(w)).join(" ") : v);
  c.dev = line(c.dev) as string;
  c.install = line(c.install) as string;
  if (typeof c.main !== "string" || typeof c.dev !== "string") stop(`${CONFIG} needs "main" (an address) and "dev" (a command). Run \`switchboard init\` to see an example.`);
  try {
    new URL(c.main);
  } catch {
    stop(`"main" in ${CONFIG} isn't a web address: ${c.main}`);
  }
  if (!c.dev.includes("{port}")) stop(`"dev" in ${CONFIG} needs {port} where the port goes, e.g. "npx vite --port {port}".`);
  if (c.passEnv !== undefined && (!Array.isArray(c.passEnv) || !c.passEnv.every((name) => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))) {
    stop(`"passEnv" in ${CONFIG} must list environment variable names only.`);
  }
  return {
    passEnv: c.passEnv,
    main: c.main,
    dev: c.dev,
    install: typeof c.install === "string" ? c.install : "",
    copy: Array.isArray(c.copy) ? c.copy.filter((f): f is string => typeof f === "string") : [],
    port: typeof c.port === "number" ? c.port : 4180,
  };
}

/** True when something listens on the port, under any of this computer's names: some servers answer on one only. */
async function answers(port: number): Promise<boolean> {
  const tryHost = (host: string): Promise<boolean> =>
    new Promise((done) => {
      const socket = createConnection({ port, host });
      socket.once("connect", () => {
        socket.destroy();
        done(true);
      });
      socket.once("error", () => done(false));
      socket.setTimeout(1500, () => {
        socket.destroy();
        done(false);
      });
    });
  for (const host of ["127.0.0.1", "::1", "localhost"]) {
    if (await tryHost(host)) return true;
  }
  return false;
}

/** The helper `start` left running, from its state file. */
interface HelperState extends RecordedProcess {
  port?: number;
}
function helperState(file: string): HelperState {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) ?? {}) as HelperState;
  } catch {
    // No file, or one that can't be read: nothing is known to run.
    return {};
  }
}
const checkHelper = (helper: HelperState) => checkServer(helper, helper.port ?? null);

/** What `init` proposes, from what is in the folder. */
function detect(): Config {
  const has = (f: string): boolean => existsSync(path.join(dir, f));
  let deps: Record<string, string> = {};
  let scripts: Record<string, string> = {};
  if (has("package.json")) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> };
      deps = { ...pkg.dependencies, ...pkg.devDependencies };
      scripts = pkg.scripts ?? {};
    } catch {
      // An unreadable package.json: fall through to the plain-folder guess.
    }
  }
  const install = has("pnpm-lock.yaml") ? "pnpm install" : has("yarn.lock") ? "yarn install" : has("bun.lock") || has("bun.lockb") ? "bun install" : has("package.json") ? "npm install" : "";
  const copy: string[] = []; // Private files require an explicit choice by the prototype owner.
  if (deps.next) return { main: "http://localhost:3000", dev: "npx next dev -p {port}", install, copy, port: 4180 };
  if (deps.vite) return { main: "http://localhost:5173", dev: "npx vite --port {port} --strictPort", install, copy, port: 4180 };
  if (deps.astro) return { main: "http://localhost:4321", dev: "npx astro dev --port {port}", install, copy, port: 4180 };
  if (scripts.dev) return { main: "http://localhost:3000", dev: "npm run dev -- --port {port}", install, copy, port: 4180 };
  return { main: "http://localhost:8000", dev: "python3 -m http.server {port} --bind 127.0.0.1", install, copy, port: 4180 };
}

const tag = (port: number): string => `<script src="http://localhost:${port}/switchboard.js" data-api="http://localhost:${port}/api"></script>`;

function init(): void {
  if (!git(["rev-parse", "--show-toplevel"])) stop(`${dir} isn't a git repository. Switchboard lists git branches, so run \`git init\` and commit first.`);
  const file = path.join(dir, CONFIG);
  if (existsSync(file) && !flags.has("--force")) stop(`${CONFIG} is already here. Edit it, or run \`switchboard init --force\` to write a fresh one.`);
  const config = detect();
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  ok(`Wrote ${CONFIG}`);
  console.log(`    main     ${config.main}   (where you open the prototype)`);
  console.log(`    dev      ${config.dev}`);
  console.log(`    install  ${config.install || "(nothing to install)"}`);
  console.log(`    copy     ${config.copy.length ? config.copy.join(", ") : "(nothing)"}`);
  const ignore = path.join(dir, ".gitignore");
  const ignored = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  if (ignored.split(/\r?\n/).some((l) => /^\/?\.lanes\/?$/.test(l.trim()))) note("Branch working copies (.lanes/) are already kept out of git");
  else {
    appendFileSync(ignore, `${ignored && !ignored.endsWith("\n") ? "\n" : ""}# branch working copies made by Switchboard\n.lanes/\n`);
    ok("Branch working copies (.lanes/) kept out of git (.gitignore)");
  }
  console.log(`
Check these settings. Private files stay here unless you list them in "copy". Then:

  1. Add this to the <head> of every page (in development only):
     ${tag(config.port)}
  2. Include that line, .gitignore and ${CONFIG} in the prototype so every branch carries them
  3. Start the prototype as you always do, at ${config.main}
  4. In another terminal:  switchboard start`);
}

/** Said for a process an earlier version started: `switchboard stop` leaves it running too. */
const unconfirmed = (pid: number | undefined, name: string): string =>
  `Process ${pid} may be ${name}, but Switchboard can't confirm it. If it is, end it yourself and try again.`;

async function start(): Promise<void> {
  const config = readConfig();
  if (!config) stop(`No ${CONFIG} here. Run \`switchboard init\` first.`);
  const common = commonDir();
  if (!common) stop(`${dir} isn't a git repository.`);
  const stateFile = path.join(common, HELPER_STATE);
  const running = helperState(stateFile);
  // A leftover file, from a restart of this computer say, is replaced below.
  const found = await checkHelper(running);
  if (found === "unknown") stop(unconfirmed(running.pid, "Switchboard"));
  if (found === "ours") stop(`Switchboard is already running for this prototype (process ${running.pid}). Stop it with \`switchboard stop\`.`);
  const args = [path.join(here, "scripts", "helper.mts"), dir, "--main", config.main, "--serve", config.dev, "--port", String(config.port)];
  if (config.install) args.push("--install", config.install);
  if (config.passEnv?.length) args.push("--pass-env", config.passEnv.join(","));
  if (config.copy.length) args.push("--copy", config.copy.join(","));
  const child = spawn(process.execPath, args, { stdio: "inherit" });
  const forget = (): void => {
    try {
      rmSync(stateFile, { force: true });
    } catch {
      // Nothing to remove.
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => {
    forget();
    process.exit(code ?? 0);
  });
  if (child.pid === undefined) return;
  const pidStarted = (await processStarted(child.pid)) ?? undefined;
  writeFileSync(stateFile, JSON.stringify({ pid: child.pid, pidStarted, port: config.port }));
}

interface LocalBranch extends RecordedProcess {
  worktree?: string;
  url?: string | null;
}
interface LocalState {
  branches?: Record<string, LocalBranch>;
}
const checkBranch = (b: LocalBranch) => checkServer(b, (b.url && URL.canParse(b.url) && Number(new URL(b.url).port)) || null);

function localState(common: string): LocalState {
  try {
    return JSON.parse(readFileSync(path.join(common, "switchboard-local.json"), "utf8")) as LocalState;
  } catch {
    return {};
  }
}

async function stopAll(): Promise<void> {
  const common = commonDir();
  if (!common) stop(`${dir} isn't a git repository.`);
  let found = 0;
  const end = async (what: string, name: string, server: RecordedProcess, check: Promise<ProcessCheck>, signal: (pid: number) => void): Promise<ProcessCheck> => {
    const state = await check;
    if (state === "gone" || server.pid === undefined) return "gone";
    found++;
    if (state === "unknown") {
      note(`Left process ${server.pid} running: it may be ${name}, but Switchboard can't confirm it. If it is, end it yourself.`);
      return state;
    }
    try {
      signal(server.pid);
      ok(what);
    } catch (e) {
      bad(`Couldn't stop ${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return state;
  };
  const stateFile = path.join(common, HELPER_STATE);
  const helper = helperState(stateFile);
  // Only the helper itself: it is not the head of a group.
  const state = await end("Stopped Switchboard", "Switchboard", helper, checkHelper(helper), (pid) => process.kill(pid, "SIGTERM"));
  // Kept while it may still be running, so the next `start` knows.
  if (state !== "unknown") rmSync(stateFile, { force: true });
  for (const [name, b] of Object.entries(localState(common).branches ?? {})) {
    await end(`Stopped the server of ${name}`, `the server of ${name}`, b, checkBranch(b), stopProcess);
  }
  if (found === 0) note("Nothing was running");
}

async function clean(): Promise<void> {
  const common = commonDir();
  if (!common) stop(`${dir} isn't a git repository.`);
  const helper = helperState(path.join(common, HELPER_STATE));
  const helperFound = await checkHelper(helper);
  if (helperFound === "unknown") stop(unconfirmed(helper.pid, "Switchboard"));
  if (helperFound === "ours") stop("Switchboard is running for this prototype. Run `switchboard stop` first.");
  const lanes = path.join(dir, ".lanes");
  const copies = existsSync(lanes) ? readdirSync(lanes, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
  if (copies.length === 0) return note("No branch working copies to remove");
  if (!flags.has("--yes")) {
    console.log(`This would remove ${copies.length} working ${copies.length === 1 ? "copy" : "copies"} in .lanes/ (the branches themselves stay in git):`);
    for (const name of copies) console.log(`    ${name}`);
    console.log("A copy with changes that aren't committed is left alone. Run `switchboard clean --yes` to go ahead.");
    return;
  }
  for (const name of copies) {
    const target = path.join(lanes, name);
    const servers = Object.values(localState(common).branches ?? {}).filter((b) => b.worktree === target);
    const states = await Promise.all(servers.map(checkBranch));
    const unknown = servers[states.indexOf("unknown")];
    if (unknown) {
      bad(`${name}: left alone. ${unconfirmed(unknown.pid, "its server")}`);
      continue;
    }
    if (states.includes("ours")) {
      bad(`${name}: its server is still running. Run \`switchboard stop\` first.`);
      continue;
    }
    // Plain `git worktree remove` refuses a copy with uncommitted changes, which is what we want. Git must not be set to
    // hide new files, or it doesn't see those.
    if (git(["-c", "status.showUntrackedFiles=normal", "worktree", "remove", target]) === null) bad(`${name}: left alone (it has changes that aren't committed, or git doesn't know it as a working copy)`);
    else ok(`Removed ${name}`);
  }
}

async function doctor(): Promise<void> {
  let problems = 0;
  const fail = (text: string): void => {
    bad(text);
    problems++;
  };
  // The launcher checks the version before loading this file.
  ok(`Node ${process.versions.node}`);

  const common = commonDir();
  if (!common) {
    fail(`${dir} isn't a git repository. Run \`git init\` and commit first.`);
    return finish(problems);
  }
  ok("A git repository");
  // The branch every other one starts from. It isn't always called main.
  const remote = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.replace(/^origin\//, "");
  const mainBranch = [remote, "main", "master", "trunk", "develop"].find((name) => name && git(["branch", "--list", name]));
  if (mainBranch) ok(`The main branch is ${mainBranch}`);
  else fail("No main branch found (looked for main, master, trunk and develop). Commit something on one of those first.");

  const config = readConfig();
  if (!config) {
    fail(`No ${CONFIG}. Run \`switchboard init\`.`);
    return finish(problems);
  }
  ok(`${CONFIG} is readable`);

  const mainPort = Number(new URL(config.main).port || 80);
  if (await answers(mainPort)) ok(`The prototype answers at ${config.main}`);
  else fail(`Nothing answers at ${config.main}. Start the prototype there, or correct "main" in ${CONFIG}.`);

  if (await answers(config.port)) ok(`Switchboard is running on port ${config.port}`);
  else fail(`Switchboard isn't running. Start it with \`switchboard start\`.`);

  if (git(["check-ignore", "-q", ".lanes/x"]) !== null) ok("Branch working copies (.lanes/) are kept out of git");
  else fail("Branch working copies would be committed: add `.lanes/` to .gitignore (or run `switchboard init --force`).");

  for (const f of config.copy) {
    if (existsSync(path.join(dir, f))) ok(`${f} is here to copy into branches`);
    else fail(`"copy" in ${CONFIG} names ${f}, which isn't in this folder.`);
  }
  if (config.install === "" && existsSync(path.join(dir, "package.json"))) fail(`This prototype has a package.json but "install" in ${CONFIG} is empty: a new branch would have no packages.`);

  // The tag: looked for in the usual places a <head> lives. Not finding it is a hint, not proof.
  const places = ["index.html", "app/layout.tsx", "src/app/layout.tsx", "pages/_document.tsx", "src/app.html", "public/index.html"].filter((f) => existsSync(path.join(dir, f)));
  const tagged = places.some((f) => readFileSync(path.join(dir, f), "utf8").includes("switchboard.js"));
  if (tagged) ok("The script tag is in the page");
  else if (places.length) fail(`The script tag wasn't found in ${places.join(", ")}. Add to the <head>:\n    ${tag(config.port)}`);
  else note(`Couldn't find the page's <head> to check for the script tag. It should contain:\n    ${tag(config.port)}`);

  for (const [name, b] of Object.entries(localState(common).branches ?? {})) {
    if ((await checkBranch(b)) !== "gone") ok(`${name} has a server running`);
  }
  finish(problems);
}

function finish(problems: number): void {
  console.log(problems === 0 ? "\nEverything is in place." : `\n${problems} thing${problems === 1 ? "" : "s"} to fix.`);
  process.exitCode = problems === 0 ? 0 : 1;
}

switch (command) {
  case "init":
    init();
    break;
  case "start":
    await start();
    break;
  case "stop":
    await stopAll();
    break;
  case "clean":
    await clean();
    break;
  case "doctor":
    await doctor();
    break;
  default:
    console.log(`Switchboard: branches, comments, compare and configuration inside a prototype.

  switchboard init     write ${CONFIG} for the prototype in this folder
  switchboard start    run Switchboard beside the prototype
  switchboard doctor   check the setup and say what is missing
  switchboard stop     stop Switchboard and the branch servers it started
  switchboard clean    remove branch working copies (the branches stay)

Give a folder as the last word to act on a prototype somewhere else.`);
    if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}
