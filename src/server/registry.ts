// The branch list without asking the hosting provider for it: each deployed branch adds itself.
// The first time a deployment's panel loads, its route writes "branch X is at this address" into the project's
// shared storage; every branch's panel reads the same file. Nothing here needs an account token, so it works on any
// host that tells a deployment its branch and its address (or is told through SWITCHBOARD_BRANCH and SWITCHBOARD_URL).
import { changeText } from "./storage.ts";
import type { Storage } from "./storage.ts";
import { groupOf } from "./vercel.ts";
import type { RawBranch } from "./vercel.ts";

export interface RegisteredBranch {
  url: string;
  commit: string | null;
  /** When the deployment now listed was first seen, as an ISO time. */
  updatedAt: string;
  /** The id of the deployment now listed. */
  deployment: string;
  /** Ids of every deployment of this branch seen so far, oldest first: one of these is never "newer" again. */
  seen: string[];
  /** True when the listed deployment is the live site; a preview of the same branch does not replace it. */
  production?: true;
  /** When another branch's route last checked that this address still answers, as an ISO time. */
  checkedAt?: string;
}

export interface RegistryFile {
  version: 1;
  branches: Record<string, RegisteredBranch>;
}

export interface RegistryStore {
  read(): Promise<RegistryFile>;
  write(file: RegistryFile): Promise<void>;
  /**
   * Reads the list, applies `fn` and saves the result as one step, so two branches adding themselves at the same
   * moment both end up on it. `fn` may run more than once; null changes nothing. Resolves to the list afterwards.
   */
  change(fn: (file: RegistryFile) => RegistryFile | null | Promise<RegistryFile | null>): Promise<RegistryFile>;
}

/** What a deployment knows about itself. */
export interface Self {
  branch: string;
  url: string;
  commit: string | null;
  deployment: string;
  production: boolean;
}

/** Thrown when a deployment can't say what it is; `message` is safe to show to the user. */
export class RegistryError extends Error {}

const SEEN_MAX = 40;

export const emptyRegistry = (): RegistryFile => ({ version: 1, branches: {} });

export function memoryRegistry(initial: RegistryFile = emptyRegistry()): RegistryStore {
  let file = initial;
  return {
    read: async () => file,
    write: async (f) => {
      file = f;
    },
    change: async (fn) => {
      file = (await fn(file)) ?? file;
      return file;
    },
  };
}

function parseRegistry(data: unknown): RegistryFile {
  const d = data as { version?: unknown; branches?: unknown } | null;
  if (typeof d !== "object" || d === null || d.version !== 1 || typeof d.branches !== "object" || d.branches === null) {
    throw new Error("branches.json has an unexpected shape");
  }
  return { version: 1, branches: d.branches as Record<string, RegisteredBranch> };
}

/** The branch list in a deployed prototype's storage (see storage.ts), as branches.json. */
export function storedRegistry(storage: Storage): RegistryStore {
  return {
    async read() {
      const text = await storage.read("branches.json");
      return text === null ? emptyRegistry() : parseRegistry(JSON.parse(text));
    },
    async write(file) {
      await storage.write("branches.json", JSON.stringify(file));
    },
    async change(fn) {
      const parse = (text: string | null): RegistryFile => (text === null ? emptyRegistry() : parseRegistry(JSON.parse(text)));
      const after = await changeText(storage, "branches.json", async (text) => {
        const next = await fn(parse(text));
        return next ? JSON.stringify(next) : null;
      });
      return parse(after);
    },
  };
}

type Env = Record<string, string | undefined>;

const first = (...values: (string | undefined | false)[]): string | undefined => values.find((v): v is string => typeof v === "string" && v !== "");

/** An address as a web origin, or null when it isn't one. Bare hosts (what platforms put in their variables) get https. */
function originOf(value: string): string | null {
  try {
    const u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Works out which branch this deployment is and where it is reached, from the environment.
 * SWITCHBOARD_BRANCH, SWITCHBOARD_URL and SWITCHBOARD_COMMIT always win; after them come the variables hosting
 * platforms set on their own. The address a request came to is never used: a request can claim any address, and
 * the list would then send everyone who clicks the branch wherever it said.
 */
export function selfFromEnv(env: Env): Self {
  const production = env.VERCEL_ENV === "production" || (env.NETLIFY === "true" && env.CONTEXT === "production");
  const branch = first(
    env.SWITCHBOARD_BRANCH,
    env.VERCEL_GIT_COMMIT_REF,
    env.NETLIFY === "true" && env.BRANCH,
    env.CF_PAGES_BRANCH,
    env.RENDER_GIT_BRANCH,
    // The live site with no branch named is the main line.
    production && "main",
  );
  if (!branch) {
    throw new RegistryError(
      "Switchboard can't tell which branch this deployment is. Set SWITCHBOARD_BRANCH to the branch name when you deploy it.",
    );
  }
  const address = first(
    env.SWITCHBOARD_URL,
    env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL,
    // The per-branch address only exists for deployments made from a connected git repository.
    env.VERCEL_GIT_COMMIT_REF && env.VERCEL_BRANCH_URL,
    env.VERCEL_URL,
    env.NETLIFY === "true" && (production ? env.URL : env.DEPLOY_PRIME_URL),
    env.CF_PAGES_URL,
    env.RENDER_EXTERNAL_URL,
  );
  const url = address ? originOf(address) : null;
  if (!url) {
    throw new RegistryError(
      "Switchboard can't tell this deployment's address. Set SWITCHBOARD_URL to the address this branch is reached at (for example https://my-branch.example.com).",
    );
  }
  const sha = first(env.SWITCHBOARD_COMMIT, env.VERCEL_GIT_COMMIT_SHA, env.NETLIFY === "true" && env.COMMIT_REF, env.CF_PAGES_COMMIT_SHA, env.RENDER_GIT_COMMIT);
  const commit = sha ? sha.slice(0, 7) : null;
  const deployment = first(env.SWITCHBOARD_DEPLOYMENT, env.VERCEL_DEPLOYMENT_ID, env.NETLIFY === "true" && env.DEPLOY_ID) ?? `${commit ?? ""}@${url}`;
  return { branch, url, commit, deployment, production };
}

/**
 * Adds this deployment to the list. Returns the new file, or null when nothing changes: it is already listed, it is
 * an older deployment of its branch opened again, or it is a preview of a branch whose live site is listed.
 */
export function register(file: RegistryFile, self: Self, now: Date): RegistryFile | null {
  const entry = file.branches[self.branch];
  if (entry) {
    if (entry.deployment === self.deployment) {
      if (entry.url === self.url) return null;
      return { version: 1, branches: { ...file.branches, [self.branch]: { ...entry, url: self.url } } };
    }
    if (entry.seen.includes(self.deployment)) return null;
    if (entry.production && !self.production) return null;
  }
  const next: RegisteredBranch = {
    url: self.url,
    commit: self.commit,
    updatedAt: now.toISOString(),
    deployment: self.deployment,
    seen: [...(entry?.seen ?? []), self.deployment].slice(-SEEN_MAX),
    ...(self.production ? { production: true as const } : {}),
  };
  return { version: 1, branches: { ...file.branches, [self.branch]: next } };
}

/** Takes a branch off the list. Its labels and comments are kept, so it comes back whole if it is opened again. */
export function forget(file: RegistryFile, branch: string): RegistryFile {
  const branches = { ...file.branches };
  delete branches[branch];
  return { version: 1, branches };
}

const CHECK_EVERY_MS = 10 * 60 * 1000;
const CHECK_TIMEOUT_MS = 1500;

/** True only when the address clearly says the deployment is gone. A login wall, an error or a slow answer is not that. */
async function isGone(address: string, fetchFn: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchFn(address, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    return res.status === 404 || res.status === 410;
  } catch {
    return false;
  }
}

/** What a round of "are you still there?" found, per branch, with the deployment each answer was about. */
export interface Checks {
  gone: Record<string, string>;
  alive: Record<string, string>;
}

/**
 * Asks the listed branches that are due whether Switchboard still answers at their address. Each one's own route
 * is asked (`listPath` is that route's path, the same on every branch); "not found", twice in a row, means the
 * deployment was deleted. Every address is asked at most once every ten minutes. This only looks: the answers
 * are applied afterwards, to the list as it is then (see applyChecks). Returns null when nothing was due.
 */
export async function checkBranches(file: RegistryFile, selfBranch: string, listPath: string, now: Date, fetchFn: typeof fetch = fetch): Promise<Checks | null> {
  const due = Object.entries(file.branches).filter(
    ([name, b]) => name !== selfBranch && (!b.checkedAt || now.getTime() - Date.parse(b.checkedAt) >= CHECK_EVERY_MS),
  );
  if (due.length === 0) return null;
  const checks: Checks = { gone: {}, alive: {} };
  await Promise.all(
    due.map(async ([name, b]) => {
      const address = `${b.url}${listPath}?ping=1`;
      const gone = (await isGone(address, fetchFn)) && (await isGone(address, fetchFn));
      (gone ? checks.gone : checks.alive)[name] = b.deployment;
    }),
  );
  return checks;
}

/**
 * Applies a round of checks to the list as it is now, which may have moved on while the addresses were being
 * asked: a branch is only taken off, or marked as checked, when it still lists the deployment the answer was about.
 * Returns the new file, or null when nothing changes.
 */
export function applyChecks(file: RegistryFile, checks: Checks, now: Date): RegistryFile | null {
  const branches = { ...file.branches };
  let changed = false;
  for (const [name, deployment] of Object.entries(checks.gone)) {
    if (branches[name]?.deployment !== deployment) continue;
    delete branches[name];
    changed = true;
  }
  for (const [name, deployment] of Object.entries(checks.alive)) {
    const b = branches[name];
    if (!b || b.deployment !== deployment) continue;
    branches[name] = { ...b, checkedAt: now.toISOString() };
    changed = true;
  }
  return changed ? { version: 1, branches } : null;
}

export function registryRawBranches(file: RegistryFile): RawBranch[] {
  return Object.entries(file.branches).map(([name, b]) => ({
    name,
    // The live site is the main line, whatever its branch is called.
    group: b.production ? "main" : groupOf(name),
    // A listed deployment answered a request, so it is up. Builds in progress aren't known here.
    deploy: "ready",
    url: b.url,
    updatedAt: b.updatedAt,
    commit: b.commit,
    inspect: null,
  }));
}
