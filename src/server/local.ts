// Local mode: real branches read from git on this computer, and a "New branch" action that makes a worktree
// and starts a Vercel preview deploy. Everything here is opt-in: it only runs when the config has `local`,
// NODE_ENV is "development", there is no Vercel token and mock mode is off (see isLocalMode).
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, win32 } from "node:path";
import { promisify } from "node:util";
import type { DeployState } from "../contract.ts";
import type { RawBranch } from "./vercel.ts";

const run = promisify(execFile);

export interface LocalConfig {
  /** Absolute folder where new branch worktrees go (one subfolder per branch). */
  lanesDir: string;
  /** Vercel team scope passed to the CLI (`--scope`). Needed unless `serve` is set. */
  scope?: string;
  /** Run each new branch on its own local server instead of deploying it to Vercel. */
  serve?: LocalServeConfig;
}

export interface LocalServeConfig {
  /** The command that starts a server in a branch's worktree. `{port}` in any part becomes the port; PORT is set too. */
  command: readonly string[];
  /** New servers take the first free port from here up. */
  firstPort: number;
  /**
   * The command that installs a working copy's packages, e.g. ["npm", "install"]. It runs in a branch's working
   * copy before its server starts, and again only when one of its lockfiles has changed since.
   */
  install?: readonly string[];
  /**
   * Files that git doesn't carry but the prototype needs to run, e.g. [".env.local"]: copied from the repo's own
   * folder into a branch's working copy when it has none. Paths relative to the repo's folder.
   */
  copy?: readonly string[];
  /** Path of the prototype relative to its git root. */
  directory?: string;
  /** Extra variables for the branch server only. Package installation never receives these. */
  passEnv?: readonly string[];
  /** The files whose change means "install again". Defaults to the usual lockfiles. */
  lockfiles?: readonly string[];
}

/**
 * Splits a command written as one line into its words, the way a shell would for plain cases: spaces separate,
 * and single or double quotes keep a word with spaces in it together ("my folder/serve.js"). No variables, no
 * pipes: the words are handed to the program as they are.
 */
export function splitCommand(text: string): string[] {
  const words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < text.length) word += text[++i];
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (ch === "\\" && i + 1 < text.length) {
      word += text[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || word) words.push(word);
      word = "";
      started = false;
    } else word += ch;
  }
  if (quote) throw new Error(`This command has a quote that is never closed: ${text}`);
  if (started || word) words.push(word);
  return words;
}

/** On Windows the usual commands (npx, npm, pnpm) are .cmd files, which only start through the shell. */
const viaShell = process.platform === "win32";

/** Lockfiles and manifests whose content decides whether a working copy's packages are up to date. */
const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package.json", "requirements.txt", "uv.lock", "poetry.lock", "Gemfile.lock"];

/** Thrown for a request that clashes with what exists (HTTP 409). The message is shown to the user. */
export class ConflictError extends Error {}

/** What the state file keeps for each lab branch that has been created or deployed from here. */
export interface LocalBranchState {
  url: string | null;
  deploy: "building" | "ready" | "broken";
  commit: string | null;
  deployedAt: string | null;
  worktree: string;
  /** Path of the deploy log. */
  log: string;
  /** The branch this one was created from, when that isn't main. */
  parent?: string;
  /** The process id of the branch's local server, when Switchboard started one. */
  pid?: number;
  /** A fingerprint of the lockfiles the working copy's packages were last installed from. */
  installed?: string;
}

export interface LocalStateFile {
  branches: Record<string, LocalBranchState>;
}

/** A "building" record whose log hasn't moved for this long (e.g. the dev server restarted mid-deploy) shows as broken. */
const STALE_BUILD_MS = 15 * 60_000;

/** Local mode: configured, running `next dev`-style development, and not pointed at Vercel or the mock. */
export function isLocalMode(config: { local?: LocalConfig }): boolean {
  return (
    config.local !== undefined &&
    process.env.NODE_ENV === "development" &&
    !process.env.SWITCHBOARD_VERCEL_TOKEN &&
    process.env.SWITCHBOARD_MOCK !== "1"
  );
}

// ---------- git ----------

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", args, { cwd });
    return stdout.trim();
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(`git ${args.join(" ")} failed${stderr ? `: ${stderr}` : ""}`);
  }
}

export interface RepoPaths {
  root: string;
  /** Absolute path of the repo's shared .git folder (the state file and logs live here, never committed). */
  commonDir: string;
}

export async function repoPaths(cwd: string): Promise<RepoPaths> {
  const root = await git(cwd, ["rev-parse", "--show-toplevel"]);
  const common = await git(root, ["rev-parse", "--git-common-dir"]);
  return { root, commonDir: isAbsolute(common) ? common : resolve(root, common) };
}

/**
 * How long a local branch list is reused. A page that renders the list on the server and the panel's own
 * request land within moments of each other, and each read costs several git commands.
 */
const RAW_TTL_MS = 2000;
const rawCache = new Map<string, { at: number; list: Promise<RawBranch[]> }>();

// ---------- state file ----------

export const stateFilePath = (commonDir: string): string => join(commonDir, "switchboard-local.json");
export const logFilePath = (commonDir: string, name: string): string => join(commonDir, "switchboard-logs", `${name}.log`);

/** Reads and validates the state file; a missing file is an empty state, a damaged one throws. */
export async function readState(commonDir: string): Promise<LocalStateFile> {
  let text: string;
  try {
    text = await readFile(stateFilePath(commonDir), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { branches: {} };
    throw err;
  }
  const data: unknown = JSON.parse(text);
  const b = (data as { branches?: unknown } | null)?.branches;
  if (typeof b !== "object" || b === null || Array.isArray(b)) {
    throw new Error(`Switchboard's local state file (${stateFilePath(commonDir)}) has an unexpected shape.`);
  }
  return { branches: b as Record<string, LocalBranchState> };
}

/** Writes the state file atomically: a temp file in the same folder, then a rename. */
export async function writeState(commonDir: string, state: LocalStateFile): Promise<void> {
  const path = stateFilePath(commonDir);
  const tmp = `${path}.${process.pid}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, path);
  // Anything this server wrote must show in the very next list it serves.
  rawCache.clear();
}

/** Merges one branch's fields into the state file and saves it. */
export async function updateState(commonDir: string, name: string, patch: Partial<LocalBranchState> & Pick<LocalBranchState, "worktree" | "log">): Promise<void> {
  const state = await readState(commonDir);
  // Typed as possibly missing on purpose: hosts without noUncheckedIndexedAccess would otherwise
  // reject the defaults below as always overwritten.
  const prev: LocalBranchState | undefined = state.branches[name];
  const base: LocalBranchState = prev ?? {
    url: null,
    deploy: "building",
    commit: null,
    deployedAt: null,
    worktree: patch.worktree,
    log: patch.log,
  };
  state.branches[name] = { ...base, ...patch };
  await writeState(commonDir, state);
}

// ---------- listing ----------

interface GitBranchRow {
  name: string;
  sha: string;
  committedAt: string;
}

/**
 * The name of the repo's main line: what its remote calls the default branch, else the first of the usual names
 * that exists here. Not every repo calls it "main". Null when none of them exists.
 */
export async function mainBranchName(root: string): Promise<string | null> {
  try {
    const head = await git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    const name = head.replace(/^origin\//, "");
    if (name && (await git(root, ["branch", "--list", name])) !== "") return name;
  } catch {
    // No remote, or it names no default branch: fall back to what is here.
  }
  for (const name of ["main", "master", "trunk", "develop"]) {
    if ((await git(root, ["branch", "--list", name])) !== "") return name;
  }
  return null;
}

/** The main line plus every local `lab/*` branch, with the short sha and commit time of each tip. */
async function gitBranchRows(root: string, main: string | null): Promise<GitBranchRow[]> {
  const out = await git(root, [
    "for-each-ref",
    "--format=%(refname:short)\t%(objectname:short)\t%(committerdate:iso-strict)",
    ...(main ? [`refs/heads/${main}`] : []),
    "refs/heads/lab",
  ]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name = "", sha = "", committedAt = ""] = line.split("\t");
      return { name, sha, committedAt };
    });
}

/** The newest of the given times, as a UTC ISO string (the panel sorts these as text, so the format must match). */
const newest = (...times: (string | null)[]): string => {
  const ms = times.map((t) => (t === null ? NaN : Date.parse(t))).filter((n) => !Number.isNaN(n));
  return new Date(ms.length ? Math.max(...ms) : 0).toISOString();
};

/** Pure: joins git's branch rows with the state file into the panel's raw branches. */
export function mergeLocalBranches(
  rows: readonly GitBranchRow[],
  state: LocalStateFile,
  origin: string,
  now: number = Date.now(),
  logTimes: Record<string, number> = {},
  stopped: ReadonlySet<string> = new Set(),
  main: string = "main",
): RawBranch[] {
  return rows.map((row): RawBranch => {
    if (row.name === main) {
      // The main line is this server, unless the state file says where it runs (each branch on its own local
      // server). The state file keeps that under "main" whatever the branch itself is called.
      const mainUrl = state.branches.main?.url ?? origin;
      return { name: row.name, group: "main", deploy: "ready", url: mainUrl, updatedAt: newest(row.committedAt), commit: row.sha };
    }
    const rec = state.branches[row.name];
    // A recorded parent only counts while that branch still exists.
    const parent = rec?.parent && rows.some((r) => r.name === rec.parent) ? { parent: rec.parent } : {};
    if (!rec) {
      return { name: row.name, group: "lab", deploy: "local", url: null, updatedAt: newest(row.committedAt), commit: null, worktree: null };
    }
    // A branch whose local server is no longer running reads as not started; the panel can start it again.
    if (stopped.has(row.name)) {
      return { name: row.name, group: "lab", deploy: "local", url: null, updatedAt: newest(row.committedAt), commit: rec.commit, worktree: rec.worktree, ...parent };
    }
    let deploy: DeployState = rec.deploy;
    const last = logTimes[row.name];
    if (deploy === "building" && last !== undefined && now - last > STALE_BUILD_MS) deploy = "broken";
    return {
      name: row.name,
      group: "lab",
      deploy,
      url: rec.url,
      updatedAt: newest(rec.deployedAt, row.committedAt),
      commit: rec.commit,
      worktree: rec.worktree,
      ...parent,
    };
  });
}

/** The raw branch list for local mode: main and the lab/* branches in the repo `cwd` is inside. Reused for 2 s. */
export function localRawBranches(origin: string, cwd: string = process.cwd()): Promise<RawBranch[]> {
  const key = `${cwd}\n${origin}`;
  const hit = rawCache.get(key);
  if (hit && Date.now() - hit.at < RAW_TTL_MS) return hit.list;
  const list = readLocalRawBranches(origin, cwd);
  rawCache.set(key, { at: Date.now(), list });
  // A failed read is not kept: the next caller tries again and gets the real error.
  list.catch(() => rawCache.delete(key));
  return list;
}

async function readLocalRawBranches(origin: string, cwd: string): Promise<RawBranch[]> {
  const { root, commonDir } = await repoPaths(cwd);
  const main = await mainBranchName(root);
  const [rows, state] = await Promise.all([gitBranchRows(root, main), readState(commonDir)]);
  const logTimes: Record<string, number> = {};
  for (const [name, rec] of Object.entries(state.branches)) {
    if (rec.deploy !== "building") continue;
    try {
      logTimes[name] = (await stat(rec.log)).mtimeMs;
    } catch {
      logTimes[name] = 0; // no log at all: treat as stale
    }
  }
  // A recorded server whose process is gone (a restart of this computer, a crash) is not offered as ready.
  const stopped = new Set<string>();
  for (const [name, rec] of Object.entries(state.branches)) {
    if (name !== "main" && rec.deploy === "ready" && rec.pid !== undefined && !processAlive(rec.pid)) stopped.add(name);
  }
  return mergeLocalBranches(rows, state, origin, Date.now(), logTimes, stopped, main ?? "main");
}

/**
 * Asks a server Switchboard started to stop. It was started as the head of its own group, so the signal goes to the
 * whole group: a wrapper such as a package runner and the real server behind it end together, and the port is freed.
 * (Windows has no groups; there the one process is signalled.)
 */
export function stopProcess(pid: number): void {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, "SIGTERM");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // No such group (it was not started as one): signal the process itself. Already gone: nothing to do.
    if (code !== "ESRCH") throw err;
    try {
      process.kill(pid, "SIGTERM");
    } catch (inner) {
      if ((inner as NodeJS.ErrnoException).code !== "ESRCH") throw inner;
    }
  }
}

/** Whether a process with this id exists. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

// ---------- deploy ----------

/** Removes terminal colour codes so URLs in CLI output parse cleanly. */
const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");

/** The deployment URL from the Vercel CLI's output: the "Preview:" line if present, else the first *.vercel.app URL. */
export function parseDeployUrl(output: string): string | null {
  const text = stripAnsi(output);
  const re = /https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.vercel\.app/;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*Preview:/i.test(line)) {
      const m = re.exec(line);
      if (m) return m[0];
    }
  }
  return re.exec(text)?.[0] ?? null;
}

/** Search the native PATH, including the launchers npm installs on Windows. */
export function vercelCandidates(value: string, platform = process.platform): string[] {
  const windows = platform === "win32";
  const dirs = value.split(windows ? win32.delimiter : delimiter).map((d) => d.trim().replace(/^"|"$/g, "")).filter(Boolean);
  const candidates = dirs.flatMap((d) => windows
    ? ["vercel.exe", "vercel.cmd", "vercel.bat"].map((file) => win32.join(d, file))
    : [join(d, "vercel")]);
  if (platform === "darwin") candidates.push("/opt/homebrew/bin/vercel");
  return candidates;
}

/** The first available Vercel CLI, or null when none is installed. */
export function findVercel(): string | null {
  for (const candidate of vercelCandidates(process.env.PATH ?? "")) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here, try the next one
    }
  }
  return null;
}

const DRY_SCRIPT = "setTimeout(() => console.log('Preview: https://dry-run-example.vercel.app'), 3000)";

/** The command that deploys: the real Vercel CLI, or a 3-second fake when SWITCHBOARD_LOCAL_DRY_DEPLOY=1. */
function deployCommand(scope: string | undefined): { cmd: string; args: string[] } {
  if (process.env.SWITCHBOARD_LOCAL_DRY_DEPLOY === "1") return { cmd: process.execPath, args: ["-e", DRY_SCRIPT] };
  if (!scope) throw new Error("Switchboard can't create a branch: the local config has no Vercel `scope` to deploy to.");
  const vercel = findVercel();
  if (!vercel) {
    throw new Error(
      "Switchboard can't create a branch: the Vercel CLI wasn't found. Install it (npm i -g vercel) and try again.",
    );
  }
  if (viaShell && !/^[a-zA-Z0-9._-]+$/.test(scope)) throw new Error("Switchboard can't deploy with this team name.");
  return { cmd: vercel, args: ["--yes", "--scope", scope] };
}

/** Starts the deploy in the background and records the result when it exits. Never awaited by the request. */
async function startDeploy(
  paths: RepoPaths,
  name: string,
  worktree: string,
  logPath: string,
  command: { cmd: string; args: string[] },
): Promise<void> {
  await mkdir(dirname(logPath), { recursive: true });
  const fd = await open(logPath, "w");
  const cmdScript = viaShell && /\.(cmd|bat)$/i.test(command.cmd);
  const child = spawn(cmdScript ? `"${command.cmd}"` : command.cmd, command.args, {
    cwd: worktree, detached: true, stdio: ["ignore", fd.fd, fd.fd], shell: cmdScript,
  });
  const finish = async (ok: boolean, why: string): Promise<void> => {
    const branch = `lab/${name}`;
    try {
      const output = await readFile(logPath, "utf8");
      const url = ok ? parseDeployUrl(output) : null;
      if (ok && !url) console.error(`Switchboard: deploy of ${branch} finished but no deployment URL was found in ${logPath}`);
      if (!ok) console.error(`Switchboard: deploy of ${branch} failed (${why}). See ${logPath}`);
      let commit: string | null = null;
      try {
        commit = await git(worktree, ["rev-parse", "--short", "HEAD"]);
      } catch (e) {
        console.error(`Switchboard: couldn't read the commit of ${branch}`, e);
      }
      await updateState(paths.commonDir, branch, {
        worktree,
        log: logPath,
        deploy: url ? "ready" : "broken",
        url,
        commit,
        deployedAt: url ? new Date().toISOString() : null,
      });
    } catch (e) {
      console.error(`Switchboard: couldn't record the deploy result of ${branch}`, e);
    }
  };
  let done = false;
  child.on("error", (e) => {
    if (done) return;
    done = true;
    void fd.close();
    void finish(false, e.message);
  });
  child.on("exit", (code, signal) => {
    if (done) return;
    done = true;
    void fd.close();
    void finish(code === 0, code === null ? `killed by ${signal}` : `exit code ${code}`);
  });
  child.unref();
}

// ---------- local servers ----------

/** How long a new branch's server gets to start answering before it shows as broken. */
const SERVE_START_MS = 90_000;

/** Whether nothing is listening on the port yet. */
/** True when something answers on the port, under any of this computer's names: some servers listen on one only. */
async function portAnswers(port: number): Promise<boolean> {
  const tryHost = (host: string): Promise<boolean> =>
    new Promise((done) => {
      const socket = createConnection({ port, host });
      socket.once("connect", () => {
        socket.destroy();
        done(true);
      });
      socket.once("error", () => done(false));
    });
  for (const host of ["localhost", "127.0.0.1", "::1"]) {
    if (await tryHost(host)) return true;
  }
  return false;
}

/** Free means nothing can be bound there by us and nothing answers there: a server on one local name only still counts as taking it. */
async function portIsFree(port: number): Promise<boolean> {
  const bindable = await new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once("error", () => done(false));
    probe.once("listening", () => probe.close(() => done(true)));
    probe.listen(port);
  });
  return bindable && !(await portAnswers(port));
}

/** The first port from `firstPort` up that no branch in the state file uses and nothing listens on. */
export async function pickPort(firstPort: number, state: LocalStateFile): Promise<number> {
  const taken = new Set<number>();
  for (const rec of Object.values(state.branches)) {
    const port = rec.url ? Number(new URL(rec.url).port) : NaN;
    if (!Number.isNaN(port)) taken.add(port);
  }
  for (let port = firstPort; port < firstPort + 200; port++) {
    if (!taken.has(port) && (await portIsFree(port))) return port;
  }
  throw new Error(`Switchboard can't create a branch: no free port between ${firstPort} and ${firstPort + 199}.`);
}

/** Branch processes inherit basic system settings and any names the owner explicitly selects. */
export function serverEnv(port: number, extra: readonly string[] = [], source = process.env): NodeJS.ProcessEnv {
  const keep = new Set([
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMP", "TEMP", "TMPDIR", "LANG", "LC_ALL", "TZ", "TERM",
    "SYSTEMROOT", "WINDIR", "PATHEXT", "COMSPEC", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES",
    "PROGRAMFILES(X86)", "HOMEDRIVE", "HOMEPATH", "USERNAME", "PNPM_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME",
    "NEXT_TELEMETRY_DISABLED", "DO_NOT_TRACK",
  ]);
  const env = Object.fromEntries(Object.entries(source).filter(([name]) => keep.has(name.toUpperCase()) || extra.includes(name)));
  return { ...env, NODE_ENV: "development", PORT: String(port) };
}

/** A fingerprint of a working copy's lockfiles: it changes exactly when its packages need installing again. */
export async function lockfileFingerprint(worktree: string, lockfiles: readonly string[] = LOCKFILES): Promise<string> {
  const hash = createHash("sha256");
  for (const name of lockfiles) {
    try {
      hash.update(`${name}\n`).update(await readFile(join(worktree, name)));
    } catch {
      // Not there: it simply doesn't count.
    }
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * Copies the files git doesn't carry (see LocalServeConfig.copy) from the repo's folder into a working copy that
 * lacks them. A file the working copy already has is left alone. Returns the names it copied.
 */
export async function copyUntracked(root: string, worktree: string, files: readonly string[]): Promise<string[]> {
  const copied: string[] = [];
  for (const rel of files) {
    // Only ever a file inside the repo's folder, into the same place in the working copy.
    if (isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) throw new Error(`Switchboard can't copy "${rel}": it must be a path inside the prototype's folder.`);
    const from = join(root, rel);
    const to = join(worktree, rel);
    const inspect = async (file: string) => lstat(file).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    const source = await inspect(from);
    if (!source || await inspect(to)) continue;
    if (!source.isFile() || (await realpath(from)) !== join(await realpath(root), rel)) {
      throw new Error(`Switchboard can't copy "${rel}": choose a regular file inside the prototype.`);
    }
    if (/^\.env(?:\.|$)/i.test(basename(rel))) {
      for (const cwd of [root, worktree]) {
        if ((await git(cwd, ["check-ignore", "--", rel]).catch(() => "")) === "") {
          throw new Error(`Switchboard can't copy "${rel}": git must ignore it in both working copies.`);
        }
      }
    }
    let parent = worktree;
    for (const part of relative(worktree, dirname(to)).split(/[\\/]/).filter(Boolean)) {
      parent = join(parent, part);
      const entry = await inspect(parent);
      if (entry && !entry.isDirectory()) throw new Error(`Switchboard can't copy through "${part}".`);
      if (!entry) await mkdir(parent);
    }
    await copyFile(from, to, constants.COPYFILE_EXCL);
    copied.push(rel);
  }
  return copied;
}

/** Runs a command in a working copy to its end, writing what it prints to the branch's log. Rejects when it fails. */
function runToEnd(command: readonly string[], worktree: string, logPath: string): Promise<void> {
  return new Promise((done, failed) => {
    const [cmd, ...args] = command;
    if (!cmd) return done();
    void open(logPath, "a").then((fd) => {
      const child = spawn(cmd, args, { cwd: worktree, stdio: ["ignore", fd.fd, fd.fd], env: serverEnv(0), shell: viaShell });
      child.on("error", (e) => {
        void fd.close();
        failed(new Error(`"${command.join(" ")}" couldn't start (${e.message})`));
      });
      child.on("exit", (code) => {
        void fd.close();
        if (code === 0) done();
        else failed(new Error(`"${command.join(" ")}" ended with code ${code ?? "none"}`));
      });
    }, failed);
  });
}

/** Run the install in the prototype's own folder. Copy opted-in files only after installation. */
async function prepareWorktree(paths: RepoPaths, branch: string, worktree: string, logPath: string, serve: LocalServeConfig) {
  const dir = serve.directory || ".";
  if (isAbsolute(dir) || dir.split(/[\\/]/).includes("..")) throw new Error("The prototype must be inside the repository.");
  const cwd = join(worktree, dir);
  if (await realpath(cwd) !== join(await realpath(worktree), dir)) throw new Error("The branch folder must be inside the working copy.");
  let installed = false;
  if (serve.install?.length) {
    const now = await lockfileFingerprint(cwd, serve.lockfiles);
    const before = (await readState(paths.commonDir)).branches[branch]?.installed;
    if (before !== now) {
      await mkdir(dirname(logPath), { recursive: true });
      await writeFile(logPath, `Installing packages: ${serve.install.join(" ")}\n`);
      await runToEnd(serve.install, cwd, logPath);
      await updateState(paths.commonDir, branch, { worktree, log: logPath, installed: now });
      installed = true;
    }
  }
  if (serve.copy?.length) await copyUntracked(join(paths.root, dir), cwd, serve.copy);
  return installed;
}

/**
 * Gets the branch's working copy ready (files git doesn't carry, packages) and starts its server, all in the
 * background: installing can take minutes, and the request that asked must not wait for it. The branch reads as
 * starting until the port answers, and as broken, with the reason in its log, when a step fails.
 */
async function startServer(paths: RepoPaths, name: string, worktree: string, logPath: string, serve: LocalServeConfig, port: number): Promise<void> {
  if (!serve.directory && !serve.copy?.length && !serve.install?.length) return launchServer(paths, name, worktree, logPath, serve, port, false);
  const branch = `lab/${name}`;
  void (async () => {
    try {
      const installed = await prepareWorktree(paths, branch, worktree, logPath, serve);
      await launchServer(paths, name, worktree, logPath, serve, port, installed);
    } catch (e) {
      console.error(`Switchboard: couldn't get ${branch} ready`, e);
      try {
        await updateState(paths.commonDir, branch, { worktree, log: logPath, deploy: "broken", url: null, deployedAt: null });
      } catch (inner) {
        console.error(`Switchboard: couldn't record that ${branch} failed`, inner);
      }
    }
  })();
}

/**
 * Starts the branch's local server in the background and records it as ready once the port answers,
 * or broken if the server exits or never answers. Never awaited by the request.
 */
async function launchServer(
  paths: RepoPaths,
  name: string,
  worktree: string,
  logPath: string,
  serve: LocalServeConfig,
  port: number,
  keepLog: boolean,
): Promise<void> {
  const branch = `lab/${name}`;
  const [cmd, ...args] = serve.command.map((part) => part.replaceAll("{port}", String(port)));
  if (!cmd) throw new Error("Switchboard can't create a branch: the local config's `serve.command` is empty.");
  await mkdir(dirname(logPath), { recursive: true });
  // After an install the log already holds what it printed; the server's output goes after it.
  const fd = await open(logPath, keepLog ? "a" : "w");
  const child = spawn(cmd, args, { cwd: join(worktree, serve.directory || "."), detached: true, stdio: ["ignore", fd.fd, fd.fd], env: serverEnv(port, serve.passEnv), shell: viaShell });
  let exited: string | null = null;
  child.on("error", (e) => {
    exited = e.message;
  });
  child.on("exit", (code, signal) => {
    exited = code === null ? `killed by ${signal}` : `exit code ${code}`;
  });
  child.unref();
  void fd.close();
  if (child.pid !== undefined) await updateState(paths.commonDir, branch, { worktree, log: logPath, pid: child.pid });

  const settle = async (ok: boolean, why: string): Promise<void> => {
    try {
      if (!ok) console.error(`Switchboard: the local server of ${branch} didn't start (${why}). See ${logPath}`);
      let commit: string | null = null;
      try {
        commit = await git(worktree, ["rev-parse", "--short", "HEAD"]);
      } catch (e) {
        console.error(`Switchboard: couldn't read the commit of ${branch}`, e);
      }
      await updateState(paths.commonDir, branch, {
        worktree,
        log: logPath,
        deploy: ok ? "ready" : "broken",
        url: ok ? `http://localhost:${port}` : null,
        commit,
        deployedAt: ok ? new Date().toISOString() : null,
      });
    } catch (e) {
      console.error(`Switchboard: couldn't record the local server of ${branch}`, e);
    }
  };
  const deadline = Date.now() + SERVE_START_MS;
  const check = async (): Promise<void> => {
    if (exited !== null) return settle(false, exited);
    if (await portAnswers(port)) return settle(true, "");
    if (Date.now() > deadline) return settle(false, `nothing answered on port ${port} in time`);
    setTimeout(() => void check(), 500);
  };
  void check();
}

// ---------- create ----------

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/**
 * Makes `lab/<name>` from `from` (main or another lab branch) in `<lanesDir>/<name>`, records "building" and, in the background,
 * either starts the branch's own local server (`local.serve`) or copies the Vercel link and starts a preview deploy. Returns the new branch's full name. Throws ValidationError-style messages
 * (bad name), ConflictError (already exists) or Error (anything else, message starts "Switchboard can't").
 */
export async function createLocalBranch(
  local: LocalConfig,
  name: string,
  cwd: string = process.cwd(),
  from?: string,
): Promise<{ branch: string; paths: RepoPaths }> {
  const branch = `lab/${name}`;
  const worktree = join(local.lanesDir, name);
  const paths = await repoPaths(cwd);
  const main = await mainBranchName(paths.root);
  if (!from) {
    if (!main) throw new Error("Switchboard can't create a branch: this repo has no main branch to start from (it looked for main, master, trunk and develop).");
    from = main;
  }

  if ((await git(paths.root, ["branch", "--list", branch])) !== "") throw new ConflictError(`A branch named ${branch} already exists.`);
  if (await exists(worktree)) throw new ConflictError(`The folder ${worktree} already exists.`);
  if ((await git(paths.root, ["branch", "--list", from])) === "") {
    throw new Error(`Switchboard can't create a branch: the branch to start from, ${from}, isn't in this repo.`);
  }

  // Check everything that can be checked before touching git, so a failure leaves nothing behind.
  const logPath = logFilePath(paths.commonDir, name);
  const parent = from === main ? {} : { parent: from };
  if (local.serve) {
    const port = await pickPort(local.serve.firstPort, await readState(paths.commonDir));
    await mkdir(local.lanesDir, { recursive: true });
    await git(paths.root, ["worktree", "add", "-b", branch, worktree, from]);
    await updateState(paths.commonDir, branch, { worktree, log: logPath, deploy: "building", url: null, commit: null, deployedAt: null, ...parent });
    await startServer(paths, name, worktree, logPath, local.serve, port);
    return { branch, paths };
  }

  // The Vercel link lives in the repo's main folder, also when this server runs from a branch's worktree.
  const mainRoot = basename(paths.commonDir) === ".git" ? dirname(paths.commonDir) : paths.root;
  const linkSource = join(mainRoot, ".vercel", "project.json");
  if (!(await exists(linkSource))) {
    throw new Error(`Switchboard can't create a branch: ${linkSource} is missing. Run \`vercel link\` in the repo first.`);
  }
  const command = deployCommand(local.scope);

  await mkdir(local.lanesDir, { recursive: true });
  await git(paths.root, ["worktree", "add", "-b", branch, worktree, from]);
  await mkdir(join(worktree, ".vercel"), { recursive: true });
  await copyFile(linkSource, join(worktree, ".vercel", "project.json"));

  await updateState(paths.commonDir, branch, {
    worktree,
    log: logPath,
    deploy: "building",
    url: null,
    commit: null,
    deployedAt: null,
    ...parent,
  });
  await startDeploy(paths, name, worktree, logPath, command);
  return { branch, paths };
}

// ---------- start ----------

/**
 * Starts the local server of an existing lab branch that has none running: one that was never started from the panel,
 * or one whose server stopped. Gives the branch a worktree in `<lanesDir>/<name>` if it has none, records "building" and
 * starts the server in the background. Does nothing when the branch is already starting or already answering.
 * Needs `local.serve`. Throws ConflictError with a message for the user when it can't.
 */
export async function startLocalBranch(local: LocalConfig, branch: string, cwd: string = process.cwd()): Promise<void> {
  if (!local.serve) throw new ConflictError("Starting a branch here needs `local.serve` in the Switchboard config.");
  const name = branch.replace(/^lab\//, "");
  const paths = await repoPaths(cwd);
  if ((await git(paths.root, ["branch", "--list", branch])) === "") throw new ConflictError(`There is no branch named ${branch}.`);

  const state = await readState(paths.commonDir);
  const rec = state.branches[branch];
  if (rec?.deploy === "building") return;
  const oldPort = rec?.url ? Number(new URL(rec.url).port) : NaN;
  if (rec?.deploy === "ready" && !Number.isNaN(oldPort) && (await portAnswers(oldPort))) return;

  let worktree = worktreeOf(await git(paths.root, ["worktree", "list", "--porcelain"]), branch);
  if (!worktree) {
    worktree = join(local.lanesDir, name);
    if (await exists(worktree)) throw new ConflictError(`The folder ${worktree} already exists, but ${branch} isn't checked out in it.`);
    await mkdir(local.lanesDir, { recursive: true });
    await git(paths.root, ["worktree", "add", worktree, branch]);
  }
  // Keep the branch's old address when it is still free, so links to it keep working.
  const port = !Number.isNaN(oldPort) && (await portIsFree(oldPort)) ? oldPort : await pickPort(local.serve.firstPort, state);
  const logPath = logFilePath(paths.commonDir, name);
  await updateState(paths.commonDir, branch, { worktree, log: logPath, deploy: "building", url: null, deployedAt: null });
  await startServer(paths, name, worktree, logPath, local.serve, port);
}

// ---------- delete ----------

/**
 * Stops the local server Switchboard started for a branch. Nothing else changes: the branch, its working copy and
 * its changes stay, and the list shows it as not started until it is opened again.
 */
export async function stopLocalBranch(branch: string, cwd: string = process.cwd()): Promise<void> {
  const paths = await repoPaths(cwd);
  const pid = (await readState(paths.commonDir)).branches[branch]?.pid;
  if (pid === undefined || !processAlive(pid)) throw new ConflictError(`${branch} isn't running a server that Switchboard started.`);
  stopProcess(pid);
  // Wait for it to go, so the list read straight after already shows the branch as stopped.
  for (let i = 0; i < 30 && processAlive(pid); i++) await new Promise((done) => setTimeout(done, 100));
  rawCache.clear();
}

/** The folder where `branch` is checked out, from `git worktree list --porcelain`; null when it has none. */
export function worktreeOf(listing: string, branch: string): string | null {
  for (const block of listing.split("\n\n")) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (path && new RegExp(`^branch refs/heads/${branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(block)) return path;
  }
  return null;
}

/**
 * Deletes a lab branch made or listed in local mode: stops its local server, removes its worktree and the branch,
 * and forgets it in the state file. Nothing is lost: it refuses while the worktree has uncommitted changes, and
 * the branch's last commit stays reachable as refs/switchboard/deleted/<name>.
 * Throws ConflictError with a message for the user when it won't delete.
 */
export async function deleteLocalBranch(branch: string, cwd: string = process.cwd()): Promise<void> {
  const paths = await repoPaths(cwd);
  if ((await git(paths.root, ["branch", "--list", branch])) === "") throw new ConflictError(`There is no branch named ${branch}.`);
  if ((await git(paths.root, ["branch", "--show-current"])) === branch) {
    throw new ConflictError(`This page is running from ${branch}. Switch to another branch, then delete it from there.`);
  }
  const worktree = worktreeOf(await git(paths.root, ["worktree", "list", "--porcelain"]), branch);
  if (worktree && (await git(worktree, ["status", "--porcelain"])) !== "") {
    throw new ConflictError(`${branch} has changes that aren't committed, in ${worktree}. Commit or discard them, then delete it.`);
  }

  const pid = (await readState(paths.commonDir)).branches[branch]?.pid;
  if (pid !== undefined) {
    try {
      stopProcess(pid);
      // Give the server a moment to stop writing into the folder that is about to go.
      await new Promise((done) => setTimeout(done, 700));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
    }
  }
  if (worktree) await git(paths.root, ["worktree", "remove", worktree]);
  const tip = await git(paths.root, ["rev-parse", `refs/heads/${branch}`]);
  await git(paths.root, ["update-ref", `refs/switchboard/deleted/${branch.replace(/^lab\//, "")}`, tip]);
  await git(paths.root, ["branch", "-D", branch]);

  const state = await readState(paths.commonDir);
  delete state.branches[branch];
  await writeState(paths.commonDir, state);
}
