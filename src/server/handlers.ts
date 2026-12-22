// Web-standard route handlers for Next.js App Router: app/switchboard/api/[...path]/route.ts
// Serves GET {base}/branches and POST {base}/branches/meta, GET and POST {base}/comments,
// plus POST {base}/branches/create, /delete and /start in local mode.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { commentsDefault, validateBranchName } from "../contract.ts";
import type {
  Branch, BranchesResponse, CommentActionResponse, CommentsResponse, CreateBranchResponse, DeleteBranchResponse, ErrorResponse,
  ForgetBranchResponse, MetaUpdateResponse, StartBranchResponse, StopBranchResponse,
} from "../contract.ts";
import {
  applyCommentAction, storedComments, branchOfAction, commentCounts, emptyComments, fileComments, memoryComments, MissingThreadError, parseCommentAction, threadsOf,
} from "./comments.ts";
import type { CommentsStore } from "./comments.ts";
import { ConflictError, createLocalBranch, deleteLocalBranch, isLocalMode, localRawBranches, mainBranchName, repoPaths, startLocalBranch, stopLocalBranch } from "./local.ts";
import type { LocalConfig } from "./local.ts";
import { mockRawBranches, mockStore } from "./mock.ts";
import { applyUpdate, emptyMeta, fileStore, parseMetaUpdate, storedMeta, ValidationError } from "./store.ts";
import { checkChange, readBody, RefusedError } from "./guard.ts";
import { NO_STORAGE, publicStorage, storageFromEnv } from "./storage.ts";
import type { Storage } from "./storage.ts";
import type { MetaStore } from "./store.ts";
import { resolveBranches } from "./tree.ts";
import { applyChecks, checkBranches, forget, memoryRegistry, register, RegistryError, registryRawBranches, selfFromEnv, storedRegistry } from "./registry.ts";
import type { RegistryFile, RegistryStore, Self } from "./registry.ts";
import { groupDeployments, listDeployments, VercelApiError } from "./vercel.ts";
import type { RawBranch, VercelConfig } from "./vercel.ts";

export interface SwitchboardConfig extends VercelConfig {
  /** Validate the host's session on every request that uses shared data. Never sent to the browser. */
  authorize?: (request: Request) => boolean | Promise<boolean>;
  /** Opt-in local mode (development only): real git branches and a "New branch" action. See local.ts. */
  local?: LocalConfig;
  /**
   * Where a deployed prototype keeps its branch list, labels and comments (see storage.ts). Leave it out on Vercel
   * with a connected Blob store, or when SWITCHBOARD_DATA_DIR names a shared folder.
   */
  storage?: Storage;
}

/** The deployed prototype's storage: what the config names, else what the environment offers, else none. */
function storageFor(config: SwitchboardConfig): Storage | null {
  const storage = config.storage ?? storageFromEnv(config.project);
  return storage && publicAccess(config) ? publicStorage(storage, config.project) : storage;
}
/**
 * Where the branch list comes from. "hosted": each deployed branch adds itself to the project's storage (see
 * registry.ts), no account token needed. "vercel": read from the provider's API, when SWITCHBOARD_VERCEL_TOKEN is set.
 */
type Mode = "mock" | "local" | "vercel" | "hosted";
type Handler = (req: Request) => Promise<Response>;

const run = promisify(execFile);

const json = (
  body:
    | BranchesResponse | MetaUpdateResponse | ForgetBranchResponse | CreateBranchResponse | DeleteBranchResponse | StartBranchResponse | StopBranchResponse
    | CommentsResponse | CommentActionResponse | ErrorResponse,
  status = 200,
): Response =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const fail = (error: string, status: number): Response => json({ ok: false, error }, status);

/** Mock when SWITCHBOARD_MOCK=1, or when there is no Vercel token and we're not in production. */
function shouldUseMock(): boolean {
  if (process.env.SWITCHBOARD_MOCK === "1") return true;
  return !process.env.SWITCHBOARD_VERCEL_TOKEN && process.env.NODE_ENV !== "production" &&
    !process.env.VERCEL_ENV && !process.env.SWITCHBOARD_URL && !process.env.SWITCHBOARD_BRANCH;
}

/** Local mode wins over mock when it's configured and the environment allows it (see isLocalMode). */
function modeFor(config: SwitchboardConfig): Mode {
  if (isLocalMode(config)) return "local";
  if (shouldUseMock()) return "mock";
  // Public panels list only deployments that joined their public registry, never the team's account-wide list.
  if (publicAccess(config)) return "hosted";
  // A config that still carries the provider's ids was set up to read the list with a token: without the token it
  // says so (see loadRaw) instead of quietly becoming a different, near-empty list.
  return process.env.SWITCHBOARD_VERCEL_TOKEN || (config.projectId && config.teamId) ? "vercel" : "hosted";
}

function publicAccess(config: SwitchboardConfig): boolean {
  return !config.authorize && process.env.SWITCHBOARD_ACCESS === "public";
}

async function requireAccess(config: SwitchboardConfig, request?: Request): Promise<void> {
  const mode = modeFor(config);
  if (mode === "local" || mode === "mock" || publicAccess(config)) return;
  if (!config.authorize) {
    throw new RefusedError("Switchboard is off on this deployment. Connect your sign-in through authorize, or set SWITCHBOARD_ACCESS=public for a public prototype.", 403);
  }
  if (!request || (await config.authorize(request)) !== true) {
    throw new RefusedError("Sign in to this prototype to use Switchboard.", 403);
  }
}

let testRegistry: RegistryStore | null = null;
/** Tests only: keep the hosted list in memory instead of the Blob store. Pass null to undo. */
export function useRegistryForTests(store: RegistryStore | null): void {
  testRegistry = store;
}
export { memoryRegistry };

function registryFor(config: SwitchboardConfig): RegistryStore {
  if (testRegistry) return testRegistry;
  const storage = storageFor(config);
  if (!storage) throw new Error(`Switchboard can't list branches: ${NO_STORAGE}`);
  return storedRegistry(storage);
}

/** This deployment, as far as its environment says; null when it can't tell (the list is then read without adding to it). */
function selfOrNull(): Self | null {
  try {
    return selfFromEnv(process.env);
  } catch {
    return null;
  }
}

// One change at a time within this server, like comments.
let registryQueue: Promise<unknown> = Promise.resolve();

/** What a real request tells the hosted list: the path of the list route itself, the same on every branch. */
export interface RequestInfo {
  listPath: string;
}

/** Extras the hosted list learns while it is read. */
interface HostedNotes {
  /** The address of a newer deployment of this branch, when this deployment is not the one listed. */
  newer?: string;
}

let pruneFetch: typeof fetch | null = null;
/** Tests only: answer the "is this address still there" checks without the network. Pass null to undo. */
export function usePruneFetchForTests(fetchFn: typeof fetch | null): void {
  pruneFetch = fetchFn;
}

/**
 * The hosted list. With `request` (a real request, not a build) this deployment adds itself first. Branches whose deployment is gone are taken off: their addresses are asked before the
 * list is touched, outside the queue, and the answers are applied to the list as it is afterwards.
 */
async function hostedRawBranches(config: SwitchboardConfig, request: RequestInfo | undefined, notes: HostedNotes): Promise<RawBranch[]> {
  const store = registryFor(config);
  if (!request) return registryRawBranches(await store.read());
  const self = selfFromEnv(process.env);
  const current = await store.read();
  const checks = await checkBranches(current, self.branch, request.listPath, new Date(), pruneFetch ?? fetch);
  const answer = (file: RegistryFile): RawBranch[] => {
    const listed = file.branches[self.branch];
    // A preview of a branch whose live site is listed is not "older": it may well be the newer code.
    const besideLive = listed?.production === true && !self.production;
    if (listed && !besideLive && listed.deployment !== self.deployment && listed.url !== self.url) notes.newer = listed.url;
    return registryRawBranches(file);
  };
  // Nothing to add and nothing was checked, as on almost every refresh: the list just read is the answer. Reading it
  // again would cost another storage operation.
  if (!checks && !register(current, self, new Date())) return answer(current);
  const run = async (): Promise<RawBranch[]> => {
    // Adding this deployment and applying the checks is one change to the list, made on top of whatever the list
    // holds at that moment, so a branch adding itself from another server at the same time is not lost.
    const file = await store.change((before) => {
      const now = new Date();
      const added = register(before, self, now);
      const checked = checks ? applyChecks(added ?? before, checks, now) : null;
      return checked ?? added;
    });
    return answer(file);
  };
  const done = registryQueue.then(run, run);
  registryQueue = done.catch(() => undefined);
  return done;
}

/**
 * Labels in local mode live in a file in the repo's shared git folder (never committed), so every branch's own
 * server sees the same statuses and comments switches, and they survive a restart.
 */
const localStore: MetaStore = fileStore(async () => join((await repoPaths(process.cwd())).commonDir, "switchboard-meta.json"));

/** Comments sit beside the labels: memory in mock mode, the shared git folder in local mode, the Blob store when deployed. */
const mockComments: CommentsStore = memoryComments();
const localComments: CommentsStore = fileComments(async () => join((await repoPaths(process.cwd())).commonDir, "switchboard-comments.json"));

function commentsFor(config: SwitchboardConfig, mode: Mode, forWrite: boolean): CommentsStore | null {
  if (mode === "mock") return mockComments;
  if (mode === "local") return localComments;
  const storage = storageFor(config);
  if (storage) return storedComments(storage);
  if (forWrite) throw new Error(`Switchboard can't save comments: ${NO_STORAGE}`);
  console.warn("Switchboard: no storage is connected, so comments are not read.");
  return null;
}

// One change at a time within this server: each one reads the file, changes it and writes it back.
let commentsQueue: Promise<unknown> = Promise.resolve();

/** The branch this page is served from: Vercel's build env, else git in development. */
async function currentBranch(): Promise<string | null> {
  if (process.env.VERCEL_GIT_COMMIT_REF) return process.env.VERCEL_GIT_COMMIT_REF;
  if (process.env.NODE_ENV !== "development") return null;
  try {
    const { stdout } = await run("git", ["branch", "--show-current"], { cwd: process.cwd() });
    return stdout.trim() || null;
  } catch (err) {
    console.error("Switchboard: could not read the current git branch", err);
    return null;
  }
}

/**
 * CLI deploys don't set VERCEL_GIT_COMMIT_REF, so fall back to matching this deployment's own host
 * (VERCEL_URL, then the request's Host) against each branch's newest deployment URL.
 */
function branchServingThisHost(branches: Branch[], req: Request): string | null {
  // The live site answers on its own address, while VERCEL_URL names the deployment behind it.
  const site = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
  const hosts = [site, process.env.VERCEL_URL, req.headers.get("host")].filter((h): h is string => !!h);
  for (const host of hosts) {
    const hit = branches.find((b) => b.url !== null && new URL(b.url).host === host);
    if (hit) return hit.name;
  }
  return null;
}

function localOrigin(req: Request): string {
  const u = new URL(req.url);
  return `http://localhost${u.port ? `:${u.port}` : ""}`;
}

/** Picks the label store, or throws a user-facing Error when a write can't be saved. */
function storeFor(config: SwitchboardConfig, mode: Mode, forWrite: boolean): MetaStore | null {
  if (mode === "mock") return mockStore;
  if (mode === "local") return localStore;
  const storage = storageFor(config);
  if (storage) return storedMeta(storage);
  if (forWrite) throw new Error(`Switchboard can't save changes: ${NO_STORAGE}`);
  console.warn("Switchboard: no storage is connected, so saved labels are not read.");
  return null;
}


async function loadRaw(config: SwitchboardConfig, mode: Mode, origin: string, request?: RequestInfo, notes: HostedNotes = {}): Promise<RawBranch[]> {
  if (mode === "mock") return mockRawBranches(origin);
  if (mode === "local") return localRawBranches(origin);
  if (mode === "hosted") return hostedRawBranches(config, request, notes);
  const token = process.env.SWITCHBOARD_VERCEL_TOKEN;
  if (!token) {
    throw new VercelApiError(
      "Switchboard can't list branches: SWITCHBOARD_VERCEL_TOKEN isn't set on this Vercel project.",
    );
  }
  return groupDeployments(await listDeployments(config, token));
}

/** Turns any thrown error into a logged, plain-English ErrorResponse. */
function toResponse(err: unknown): Response {
  if (err instanceof ValidationError) return fail(err.message, 400);
  if (err instanceof ConflictError) return fail(err.message, 409);
  if (err instanceof MissingThreadError) return fail(err.message, 404);
  if (err instanceof RefusedError) return fail(err.message, err.status);
  if (err instanceof RegistryError) return fail(err.message, 500);
  if (err instanceof VercelApiError) return fail(err.message, err.message.includes("isn't set") ? 500 : 502);
  console.error("Switchboard error", err);
  const msg = err instanceof Error && err.message.startsWith("Switchboard can't") ? err.message : null;
  return fail(msg ?? "Switchboard hit an unexpected error. Check the server logs.", 500);
}

/** A host may render the list on the server. An authenticated list requires the viewer's request. */
export async function getBranches(
  config: SwitchboardConfig,
  originOrRequest?: string | Request,
  reader?: string,
  info?: RequestInfo,
): Promise<BranchesResponse> {
  const request = typeof originOrRequest === "string" ? undefined : originOrRequest;
  // A build has no viewer. Never embed a private list in static HTML.
  await requireAccess(config, request);
  return readBranches(config, typeof originOrRequest === "string" ? originOrRequest : undefined, reader, info);
}

async function readBranches(
  config: SwitchboardConfig,
  mockOrigin = `http://localhost:${process.env.PORT ?? "3000"}`,
  reader?: string,
  request?: RequestInfo,
): Promise<BranchesResponse> {
  const mode = modeFor(config);
  const notes: HostedNotes = {};
  const raw = await loadRaw(config, mode, mockOrigin, request, notes);
  const store = storeFor(config, mode, false);
  const meta = store ? await store.read() : emptyMeta();
  const comments = commentsFor(config, mode, false);
  const counts = commentCounts(comments ? await comments.read() : emptyComments(), reader);
  // A mock list describes a sample project. The host checkout and deployment may use unrelated names.
  let current: string | null;
  if (mode === "mock") current = raw.find((branch) => branch.group === "main")?.name ?? null;
  else if (mode === "hosted") current = selfOrNull()?.branch ?? null;
  else current = await currentBranch();
  return {
    project: config.project,
    current,
    source: mode,
    ...(mode === "hosted" ? { canForget: true } : {}),
    ...(notes.newer ? { newer: notes.newer } : {}),
    ...(mode === "local" ? { canCreate: true, canDelete: true, ...(config.local?.serve ? { localServers: true, canStart: true } : {}) } : {}),
    branches: resolveBranches(raw, meta.branches).map((b) => {
      const c = counts.get(b.name);
      return { ...b, openComments: c?.open ?? 0, ...(reader ? { unreadComments: c?.unread ?? 0 } : {}) };
    }),
  };
}

/** The name the person comments under, when the request carries one (`X-Switchboard-Reader`). It only decides what reads as unread. */
function readerOf(req: Request): string | undefined {
  const encoded = req.headers.get("x-switchboard-reader");
  let reader = "";
  try {
    reader = encoded ? decodeURIComponent(encoded).trim() : "";
  } catch {
    throw new ValidationError("The reader name is invalid.");
  }
  return reader ? reader.slice(0, 60) : undefined;
}

/** GET {base}/comments?branch=<name>: that branch's threads. */
async function listComments(config: SwitchboardConfig, req: Request): Promise<Response> {
  const branch = new URL(req.url).searchParams.get("branch");
  if (!branch) throw new ValidationError("Say which branch: /comments?branch=<name>.");
  const store = commentsFor(config, modeFor(config), false);
  return json({ threads: threadsOf(store ? await store.read() : emptyComments(), branch, readerOf(req)) });
}

/** POST {base}/comments: add a comment or a reply, resolve, reopen or delete a thread. */
async function changeComments(config: SwitchboardConfig, body: unknown, req: Request): Promise<Response> {
  const action = parseCommentAction(body);
  const mode = modeFor(config);
  const store = commentsFor(config, mode, true);
  if (!store) throw new Error("unreachable: comments store missing");
  // The labels are read once, before the change: whether comments are on doesn't depend on the comments themselves.
  const labels = storeFor(config, mode, false);
  const meta = (labels ? await labels.read() : emptyMeta()).branches;
  const run = async (): Promise<Response> => {
    let branch = "";
    // One step from read to save, so a comment posted from another branch's server at the same moment is kept too.
    const next = await store.change((file) => {
      branch = branchOfAction(file, action);
      if (action.type !== "seen") {
        // Any change needs comments on for the branch (the status rule, unless its switch was flipped): off is
        // read-only. Marking a thread read or unread is not a change to the comments, so it is always allowed.
        // The main line has no status, which reads the same as "in progress" here: off unless switched on.
        const m = meta[branch] ?? {};
        const on = m.comments ?? commentsDefault(m.status ?? "in-progress");
        if (!on) throw new ConflictError(`Comments are off on ${branch}, so they can only be read. Turn them on in the Comments panel first.`);
      }
      return applyCommentAction(file, action, new Date().toISOString(), randomUUID());
    });
    return json({ ok: true, threads: threadsOf(next, branch, action.type === "seen" ? action.reader : readerOf(req)) });
  };
  const result = commentsQueue.then(run, run);
  commentsQueue = result.catch(() => undefined);
  return await result;
}

/** POST {base}/branches/create (local mode): validate the name, make the branch, start its deploy. */
async function createBranch(config: SwitchboardConfig, body: unknown, origin: string): Promise<Response> {
  const local = config.local;
  if (!local) throw new Error("unreachable: local config missing");
  const name = typeof body === "object" && body !== null ? (body as { name?: unknown }).name : undefined;
  if (typeof name !== "string") throw new ValidationError("Send a JSON object like {\"name\": \"my-idea\"}.");
  const problem = validateBranchName(name);
  if (problem) throw new ValidationError(`That name won't work. ${problem}`);
  const main = await mainBranchName((await repoPaths(process.cwd())).root);
  const from = (body as { from?: unknown }).from ?? main ?? "main";
  const fromOk = typeof from === "string" && (from === main || (from.startsWith("lab/") && validateBranchName(from.slice(4)) === null));
  if (!fromOk) throw new ValidationError(`A branch can start from ${main ?? "the main branch"} or from a lab/ branch.`);
  const { branch: full } = await createLocalBranch(local, name, process.cwd(), from);
  const raw = await localRawBranches(origin);
  const branch = resolveBranches(raw, (await localStore.read()).branches).find((b) => b.name === full);
  if (!branch) throw new Error("branch vanished after create");
  return json({ ok: true, branch });
}

/** POST {base}/branches/delete (local mode): remove a lab branch, its worktree and its local server. */
async function deleteBranch(body: unknown): Promise<Response> {
  const branch = typeof body === "object" && body !== null ? (body as { branch?: unknown }).branch : undefined;
  if (typeof branch !== "string") throw new ValidationError("Send a JSON object like {\"branch\": \"lab/my-idea\"}.");
  if (!branch.startsWith("lab/") || validateBranchName(branch.slice(4)) !== null) {
    throw new ValidationError("Only lab/ branches can be deleted from the panel.");
  }
  await deleteLocalBranch(branch);
  return json({ ok: true });
}

/** POST {base}/branches/start (local mode): start the local server of a lab branch that has none running. */
async function startBranch(config: SwitchboardConfig, body: unknown): Promise<Response> {
  const local = config.local;
  if (!local) throw new Error("unreachable: local config missing");
  const branch = typeof body === "object" && body !== null ? (body as { branch?: unknown }).branch : undefined;
  if (typeof branch !== "string") throw new ValidationError("Send a JSON object like {\"branch\": \"lab/my-idea\"}.");
  if (!branch.startsWith("lab/") || validateBranchName(branch.slice(4)) !== null) {
    throw new ValidationError("Only lab/ branches can be started from the panel.");
  }
  await startLocalBranch(local, branch);
  return json({ ok: true });
}

/** POST {base}/branches/stop (local mode): stop the local server Switchboard started for a lab branch. */
async function stopBranch(body: unknown): Promise<Response> {
  const branch = typeof body === "object" && body !== null ? (body as { branch?: unknown }).branch : undefined;
  if (typeof branch !== "string") throw new ValidationError("Send a JSON object like {\"branch\": \"lab/my-idea\"}.");
  if (!branch.startsWith("lab/") || validateBranchName(branch.slice(4)) !== null) {
    throw new ValidationError("Only lab/ branches can be stopped from the panel.");
  }
  await stopLocalBranch(branch);
  return json({ ok: true });
}

/** POST {base}/branches/forget (hosted list): take a branch off the list. Its labels and comments stay. */
async function forgetBranch(config: SwitchboardConfig, body: unknown): Promise<Response> {
  const branch = typeof body === "object" && body !== null ? (body as { branch?: unknown }).branch : undefined;
  if (typeof branch !== "string" || branch === "") throw new ValidationError("Send a JSON object like {\"branch\": \"lab/my-idea\"}.");
  if (selfOrNull()?.branch === branch) {
    throw new ConflictError("This page is running from that branch, so it would add itself back. Remove it from another branch.");
  }
  const store = registryFor(config);
  const run = async (): Promise<Response> => {
    let found = false;
    await store.change((file) => {
      found = file.branches[branch] !== undefined;
      return found ? forget(file, branch) : null;
    });
    return found ? json({ ok: true }) : fail(`No branch named "${branch}" is on the list.`, 404);
  };
  const done = registryQueue.then(run, run);
  registryQueue = done.catch(() => undefined);
  return done;
}

export function createSwitchboardRoutes(config: SwitchboardConfig): { GET: Handler; POST: Handler } {
  const GET: Handler = async (req) => {
    try {
      await requireAccess(config, req);
      const url = new URL(req.url);
      const path = url.pathname.replace(/\/+$/, "");
      if (path.endsWith("/comments")) return await listComments(config, req);
      if (!path.endsWith("/branches")) return fail("Not found.", 404);
      // Another branch asking "are you still there?" (see prune in registry.ts): yes, and nothing else.
      if (url.searchParams.has("ping")) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      const body = await readBranches(config, localOrigin(req), readerOf(req), { listPath: path });
      return json({ ...body, current: body.current ?? branchServingThisHost(body.branches, req) });
    } catch (err) {
      return toResponse(err);
    }
  };

  const POST: Handler = async (req) => {
    try {
      const path = new URL(req.url).pathname.replace(/\/+$/, "");
      const isMeta = path.endsWith("/branches/meta");
      const isCreate = path.endsWith("/branches/create");
      const isDelete = path.endsWith("/branches/delete");
      const isStart = path.endsWith("/branches/start");
      const isStop = path.endsWith("/branches/stop");
      const isComments = path.endsWith("/comments");
      const isForget = path.endsWith("/branches/forget") && modeFor(config) === "hosted";
      // Creating and deleting branches exist only in local mode; everywhere else the routes don't.
      if (!isMeta && !isComments && !isForget && !((isCreate || isDelete || isStart || isStop) && isLocalMode(config))) return fail("Not found.", 404);
      await requireAccess(config, req);
      const localOnly = isCreate || isDelete || isStart || isStop;
      checkChange(req, localOnly);
      const body = await readBody(req);
      if (isComments) return await changeComments(config, body, req);
      if (isForget) return await forgetBranch(config, body);
      if (isCreate) return await createBranch(config, body, localOrigin(req));
      if (isDelete) return await deleteBranch(body);
      if (isStart) return await startBranch(config, body);
      if (isStop) return await stopBranch(body);
      const update = parseMetaUpdate(body);
      const mode = modeFor(config);
      const store = storeFor(config, mode, true);
      if (!store) throw new Error("unreachable: write store missing");
      const raw = await loadRaw(config, mode, localOrigin(req));
      const target = raw.find((b) => b.name === update.branch);
      if (!target) return fail(`No branch named "${update.branch}".`, 404);
      if (target.group === "main" && update.status !== undefined) {
        throw new ValidationError(`${update.branch} has no status; only feature branches can be labelled.`);
      }
      const next = await store.change((file) => applyUpdate(file, update));
      const branch: Branch | undefined = resolveBranches(raw, next.branches).find((b) => b.name === update.branch);
      if (!branch) throw new Error("branch vanished after update");
      return json({ ok: true, branch });
    } catch (err) {
      return toResponse(err);
    }
  };

  return { GET, POST };
}
