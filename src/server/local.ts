// Local mode: real branches read from git on this computer, and a "New branch" action that makes a worktree
// and starts a Vercel preview deploy. Everything here is opt-in: it only runs when the config has `local`,
// NODE_ENV is "development", there is no Vercel token and mock mode is off (see isLocalMode).
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, win32 } from "node:path";
import { promisify } from "node:util";
import type { DeployState } from "../contract.ts";
import { checkProcess, checkServer, portAnswers, processAlive, processStarted, stopProcess } from "./processes.ts";
import type { ProcessCheck, RecordedProcess } from "./processes.ts";
import { withFileLock } from "./storage.ts";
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

/**
 * What the state file keeps for each lab branch that has been created or deployed from here. `pid` is the branch's
 * local server, when Switchboard started one.
 */
export interface LocalBranchState extends RecordedProcess {
  url: string | null;
  deploy: "building" | "ready" | "broken";
  commit: string | null;
  deployedAt: string | null;
  worktree: string;
  /** Path of the deploy log. */
  log: string;
  /** The branch this one was created from, when that isn't main. */
  parent?: string;
  /** A fingerprint of the lockfiles the working copy's packages were last installed from. */
  installed?: string;
  /** While building: the port kept for this branch's server, so no other branch is given it. */
  port?: number;
  /** While building: which attempt this is. One that was overtaken no longer finds its own id here (see updateBuild). */
  build?: string;
  /** While building: the Switchboard process that will record the result, and when it started (see RecordedProcess). */
  builder?: number;
  builderStarted?: string;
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
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, path);
  // Anything this server wrote must show in the very next list it serves.
  rawCache.clear();
}

// One change at a time within this server, so only other branches' servers are ever waited for at the lock.
let stateQueue: Promise<unknown> = Promise.resolve();

/**
 * Reads the state file, lets `fn` change it and saves it as one step, so two changes made at the same moment both
 * land, also from another branch's server. Everything that changes the file goes through here. Keep `fn` short, with
 * no installs, checkouts or waiting for servers, and never call this from inside it: the lock isn't re-entrant.
 */
async function changeState<T>(commonDir: string, fn: (state: LocalStateFile) => T | Promise<T>): Promise<T> {
  const run = (): Promise<T> =>
    withFileLock(stateFilePath(commonDir), async () => {
      const state = await readState(commonDir);
      const before = JSON.stringify(state);
      const result = await fn(state);
      if (JSON.stringify(state) !== before) await writeState(commonDir, state);
      return result;
    });
  const done = stateQueue.then(run, run);
  stateQueue = done.catch(() => undefined);
  return done;
}

/** Merges one branch's fields into the state file and saves it. */
export async function updateState(commonDir: string, name: string, patch: Partial<LocalBranchState> & Pick<LocalBranchState, "worktree" | "log">): Promise<void> {
  await changeState(commonDir, (state) => {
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
  });
}

/** The port of a branch's server: the one kept for it while it starts, else the one in its address. Null when it has none. */
function recordedPort(rec: LocalBranchState | undefined): number | null {
  if (rec?.port !== undefined) return rec.port;
  return (rec?.url && Number(new URL(rec.url).port)) || null;
}

// ---------- builds in progress ----------

/** What a "building" record says about who is building it. */
async function beginBuild(): Promise<{ build: string; builder: number; builderStarted?: string }> {
  return { build: randomUUID(), builder: process.pid, builderStarted: (await processStarted(process.pid)) ?? undefined };
}

/** Clears those fields once the result is in. */
const BUILD_DONE = { port: undefined, build: undefined, builder: undefined, builderStarted: undefined };

/**
 * Saves something about a build in progress. Changes nothing and returns false when that build was overtaken: its
 * branch was deleted, or started again, in the meantime.
 */
async function updateBuild(commonDir: string, branch: string, build: string, patch: Partial<LocalBranchState>): Promise<boolean> {
  return changeState(commonDir, (state) => {
    const rec = state.branches[branch];
    if (rec?.build !== build) return false;
    state.branches[branch] = { ...rec, ...patch };
    return true;
  });
}

/** Puts a branch's record back as it was, for a build that couldn't begin after all. */
async function undoBuild(commonDir: string, branch: string, build: string, before: LocalBranchState | undefined): Promise<void> {
  await changeState(commonDir, (state) => {
    if (state.branches[branch]?.build !== build) return;
    if (before) state.branches[branch] = before;
    else delete state.branches[branch];
  });
}

/** When a build's log last moved. No log at all counts as long ago. */
async function logTime(rec: LocalBranchState): Promise<number> {
  try {
    return (await stat(rec.log)).mtimeMs;
  } catch {
    return 0;
  }
}

/** Whether the Switchboard process that was building this has ended. Older records don't say who that was. */
async function builderGone(rec: LocalBranchState): Promise<boolean> {
  if (rec.builder === undefined) return false;
  if (viaShell) return !processAlive(rec.builder);
  return (await checkProcess({ pid: rec.builder, pidStarted: rec.builderStarted })) === "gone";
}

/** Whether the server recorded for a branch has ended. Records written by hand have none. */
async function serverGone(rec: LocalBranchState): Promise<boolean> {
  if (rec.pid === undefined) return false;
  // Asked for every branch each time the list is read, and Windows is slow to say when a process started: there an id
  // in use is enough. Nothing is signalled on this answer.
  if (viaShell) return !processAlive(rec.pid);
  return (await checkServer(rec, recordedPort(rec))) === "gone";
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
  const stopped = new Set<string>();
  await Promise.all(
    Object.entries(state.branches).map(async ([name, rec]) => {
      if (rec.deploy === "building") logTimes[name] = await logTime(rec);
      if (name === "main") return;
      // A recorded server whose process is gone (a restart of this computer, a crash) is not offered as ready, and a
      // build whose Switchboard is gone is not going to finish.
      const over = rec.deploy === "building" ? await builderGone(rec) : rec.deploy === "ready" && (await serverGone(rec));
      if (over) stopped.add(name);
    }),
  );
  return mergeLocalBranches(rows, state, origin, Date.now(), logTimes, stopped, main ?? "main");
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
  build: string,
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
      await updateBuild(paths.commonDir, branch, build, {
        deploy: url ? "ready" : "broken",
        url,
        commit,
        deployedAt: url ? new Date().toISOString() : null,
        ...BUILD_DONE,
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

/** The first port from `firstPort` up that no branch in the state file uses, or is starting on, and nothing listens on. */
export async function pickPort(firstPort: number, state: LocalStateFile): Promise<number> {
  const taken = new Set<number>();
  for (const rec of Object.values(state.branches)) {
    const port = recordedPort(rec);
    if (port !== null) taken.add(port);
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
async function prepareWorktree(paths: RepoPaths, branch: string, worktree: string, logPath: string, serve: LocalServeConfig, build: string) {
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
      if (!(await updateBuild(paths.commonDir, branch, build, { installed: now }))) throw new Error(`${branch} was deleted or started again while its packages were installing`);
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
async function startServer(paths: RepoPaths, name: string, worktree: string, logPath: string, serve: LocalServeConfig, build: string): Promise<void> {
  const branch = `lab/${name}`;
  const failed = async (e: unknown): Promise<void> => {
    console.error(`Switchboard: couldn't get ${branch} ready`, e);
    try {
      await updateBuild(paths.commonDir, branch, build, { deploy: "broken", url: null, deployedAt: null, ...BUILD_DONE });
    } catch (inner) {
      console.error(`Switchboard: couldn't record that ${branch} failed`, inner);
    }
  };
  if (!serve.directory && !serve.copy?.length && !serve.install?.length) {
    try {
      return await launchServer(paths, name, worktree, logPath, serve, build, false);
    } catch (e) {
      await failed(e);
      throw e;
    }
  }
  void (async () => {
    try {
      const installed = await prepareWorktree(paths, branch, worktree, logPath, serve, build);
      await launchServer(paths, name, worktree, logPath, serve, build, installed);
    } catch (e) {
      await failed(e);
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
  build: string,
  keepLog: boolean,
): Promise<void> {
  const branch = `lab/${name}`;
  // Installing can take minutes, and a program that isn't ours may have taken the port meanwhile: whatever answered
  // there would be mistaken for this branch.
  const port = await changeState(paths.commonDir, async (state) => {
    const rec = state.branches[branch];
    if (rec?.build !== build) return null;
    const kept = rec.port !== undefined && (await portIsFree(rec.port)) ? rec.port : await pickPort(serve.firstPort, state);
    state.branches[branch] = { ...rec, port: kept };
    return kept;
  });
  if (port === null) return;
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
  if (child.pid !== undefined) {
    const pidStarted = (await processStarted(child.pid)) ?? undefined;
    if (!(await updateBuild(paths.commonDir, branch, build, { pid: child.pid, pidStarted }))) {
      if (exited === null) stopProcess(child.pid);
      return;
    }
  }

  const settle = async (ok: boolean, why: string): Promise<void> => {
    try {
      if (!ok) console.error(`Switchboard: the local server of ${branch} didn't start (${why}). See ${logPath}`);
      let commit: string | null = null;
      try {
        commit = await git(worktree, ["rev-parse", "--short", "HEAD"]);
      } catch (e) {
        console.error(`Switchboard: couldn't read the commit of ${branch}`, e);
      }
      await updateBuild(paths.commonDir, branch, build, {
        deploy: ok ? "ready" : "broken",
        url: ok ? `http://localhost:${port}` : null,
        commit,
        deployedAt: ok ? new Date().toISOString() : null,
        ...BUILD_DONE,
      });
    } catch (e) {
      console.error(`Switchboard: couldn't record the local server of ${branch}`, e);
    }
  };
  const deadline = Date.now() + SERVE_START_MS;
  const check = async (): Promise<void> => {
    if (exited !== null) return settle(false, exited);
    const answers = await portAnswers(port);
    // It may have ended while the port was being asked: then the answer came from another program.
    if (exited !== null) return settle(false, exited);
    if (answers) return settle(true, "");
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
  // A whole new record: nothing left from an earlier branch of this name, such as its installed packages, counts.
  const record: LocalBranchState = {
    url: null,
    deploy: "building",
    commit: null,
    deployedAt: null,
    worktree,
    log: logPath,
    ...(from === main ? {} : { parent: from }),
  };
  const begun = await beginBuild();
  if (local.serve) {
    const { firstPort } = local.serve;
    // The port is chosen and kept in one step, before the slow part, so a branch made meanwhile gets another one.
    const before = await changeState(paths.commonDir, async (state) => {
      const rec = state.branches[branch];
      if (rec?.deploy === "building" && !(await buildIsOver(rec))) throw new ConflictError(`A branch named ${branch} already exists.`);
      const port = await pickPort(firstPort, state);
      await emptyLog(logPath);
      state.branches[branch] = { ...record, ...begun, port };
      return rec;
    });
    try {
      await mkdir(local.lanesDir, { recursive: true });
      await git(paths.root, ["worktree", "add", "-b", branch, worktree, from]);
    } catch (e) {
      await undoBuild(paths.commonDir, branch, begun.build, before);
      throw e;
    }
    await startServer(paths, name, worktree, logPath, local.serve, begun.build);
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

  await changeState(paths.commonDir, (state) => {
    state.branches[branch] = { ...record, ...begun };
  });
  await startDeploy(paths, name, worktree, logPath, command, begun.build);
  return { branch, paths };
}

// ---------- start ----------

/** Whether a "building" record will never get its result: its Switchboard ended, or its log stopped moving long ago. */
async function buildIsOver(rec: LocalBranchState): Promise<boolean> {
  return (await builderGone(rec)) || Date.now() - (await logTime(rec)) > STALE_BUILD_MS;
}

/** Starts a build's log over, so a new build isn't taken for a stale one by the log of the last. */
async function emptyLog(logPath: string): Promise<void> {
  await mkdir(dirname(logPath), { recursive: true });
  await writeFile(logPath, "");
}

/** Whether a branch's server is starting or running, by the same rules the list uses. */
async function startingOrRunning(rec: LocalBranchState): Promise<boolean> {
  if (rec.deploy === "building") return !(await buildIsOver(rec));
  const port = recordedPort(rec);
  if (rec.deploy !== "ready" || port === null || !(await portAnswers(port))) return false;
  // Something answers at the old address, maybe another program. A record written by hand has no process to go by.
  return rec.pid === undefined || (await checkServer(rec, port)) !== "gone";
}

/** Stops a recorded server when it is still ours, and waits for it to go. Returns what it was found to be. */
async function stopServer(rec: LocalBranchState): Promise<ProcessCheck> {
  const found = await checkServer(rec, recordedPort(rec));
  if (found === "ours" && rec.pid !== undefined) {
    stopProcess(rec.pid);
    for (let i = 0; i < 30 && processAlive(rec.pid); i++) await new Promise((done) => setTimeout(done, 100));
  }
  return found;
}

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

  const last = (await readState(paths.commonDir)).branches[branch];
  if (last) {
    if (await startingOrRunning(last)) return;
    // A server can be left behind by a start that was cut short, or by one that no longer answers.
    await stopServer(last);
  }

  const checkedOut = worktreeOf(await git(paths.root, ["worktree", "list", "--porcelain"]), branch);
  const worktree = checkedOut ?? join(local.lanesDir, name);
  if (!checkedOut && (await exists(worktree))) throw new ConflictError(`The folder ${worktree} already exists, but ${branch} isn't checked out in it.`);

  const { firstPort } = local.serve;
  const logPath = logFilePath(paths.commonDir, name);
  const begun = await beginBuild();
  // Looking whether it is already starting and saying that it is are one step, so two requests never start two servers.
  const claim = await changeState(paths.commonDir, async (state) => {
    const rec = state.branches[branch];
    if (rec && (await startingOrRunning(rec))) return null;
    // Keep the branch's old address when it is still free, so links to it keep working.
    const old = recordedPort(rec);
    const kept = Object.entries(state.branches).some(([other, r]) => other !== branch && r.port !== undefined && r.port === old);
    const port = old !== null && !kept && (await portIsFree(old)) ? old : await pickPort(firstPort, state);
    await emptyLog(logPath);
    state.branches[branch] = {
      ...rec,
      commit: rec?.commit ?? null,
      worktree,
      log: logPath,
      deploy: "building",
      url: null,
      deployedAt: null,
      pid: undefined,
      pidStarted: undefined,
      // A new working copy has no packages yet, whatever was installed in the one before it.
      ...(checkedOut ? {} : { installed: undefined }),
      ...begun,
      port,
    };
    return { before: rec };
  });
  if (!claim) return;
  if (!checkedOut) {
    try {
      await mkdir(local.lanesDir, { recursive: true });
      await git(paths.root, ["worktree", "add", worktree, branch]);
    } catch (e) {
      await undoBuild(paths.commonDir, branch, begun.build, claim.before);
      throw e;
    }
  }
  await startServer(paths, name, worktree, logPath, local.serve, begun.build);
}

// ---------- delete ----------

/**
 * Stops the local server Switchboard started for a branch. Nothing else changes: the branch, its working copy and
 * its changes stay, and the list shows it as not started until it is opened again.
 */
export async function stopLocalBranch(branch: string, cwd: string = process.cwd()): Promise<void> {
  const paths = await repoPaths(cwd);
  const rec = (await readState(paths.commonDir)).branches[branch];
  // It waits for the server to go, so the list read straight after already shows the branch as stopped.
  const found = rec ? await stopServer(rec) : "gone";
  if (found === "gone") throw new ConflictError(`${branch} isn't running a server that Switchboard started.`);
  if (found === "unknown") throw notConfirmed(branch, rec);
  rawCache.clear();
}

/** Said when a server may be running that can't be told apart from someone else's program. */
const notConfirmed = (branch: string, rec: LocalBranchState | undefined): ConflictError =>
  new ConflictError(`Switchboard can't confirm that process ${rec?.pid} is the server of ${branch}, so it didn't stop it. If it is, end it yourself and try again.`);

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
  if (worktree && (await git(worktree, ["status", "--porcelain", "--untracked-files=normal"])) !== "") {
    throw new ConflictError(`${branch} has changes that aren't committed, in ${worktree}. Commit or discard them, then delete it.`);
  }

  const rec = (await readState(paths.commonDir)).branches[branch];
  if (rec) {
    const found = await stopServer(rec);
    if (found === "unknown") throw notConfirmed(branch, rec);
    // Give the server a moment to stop writing into the folder that is about to go.
    if (found === "ours") await new Promise((done) => setTimeout(done, 700));
  }
  // git refuses a working copy with new files in it, but only when it isn't set to hide them.
  if (worktree) await git(paths.root, ["-c", "status.showUntrackedFiles=normal", "worktree", "remove", worktree]);
  await keepDeleted(paths.root, branch.replace(/^lab\//, ""), await git(paths.root, ["rev-parse", `refs/heads/${branch}`]));
  await git(paths.root, ["branch", "-D", branch]);

  await changeState(paths.commonDir, (state) => {
    delete state.branches[branch];
  });
}

/**
 * Points refs/switchboard/deleted/<name> at a deleted branch's last commit. An earlier branch of the same name that is
 * kept there moves to <name>-<its short commit> first, so its commits stay reachable too.
 */
async function keepDeleted(root: string, name: string, tip: string): Promise<void> {
  const ref = `refs/switchboard/deleted/${name}`;
  const kept = await git(root, ["for-each-ref", "--format=%(objectname)", ref]);
  if (kept && kept !== tip) await keepDeleted(root, `${name}-${await git(root, ["rev-parse", "--short", kept])}`, kept);
  await git(root, ["update-ref", ref, tip]);
}
