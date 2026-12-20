// Calls to the Switchboard routes. Every failure throws an Error with a plain-English message;
// callers show it (inline row or toast). Nothing is swallowed here.
import type { Branch, BranchesResponse, CommentAction, CommentThread, CreateBranchResponse, MetaUpdate } from "../contract.ts";

/** Join the API base and a path without doubling slashes. */
function endpoint(apiBase: string, path: string): string {
  return `${apiBase.replace(/\/+$/, "")}${path}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** Read JSON from a response; a non-JSON body becomes a clear error rather than a silent empty value. */
async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Switchboard returned something that isn't JSON (HTTP ${res.status}).`);
  }
}

/** Pull the server's `{ ok: false, error }` message out of a failed response, else fall back to the status. */
function errorMessage(body: unknown, status: number): string {
  if (isRecord(body) && typeof body.error === "string" && body.error) return body.error;
  return `Switchboard answered HTTP ${status}.`;
}

/** fetch() that turns a network failure into a readable message. */
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: "no-store" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`Couldn't reach Switchboard: ${why}`);
  }
}

/** GET {apiBase}/branches */
export async function fetchBranches(apiBase: string, reader?: string): Promise<BranchesResponse> {
  const res = await send(endpoint(apiBase, "/branches"), { method: "GET", headers: readerHeaders(reader) });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  if (!isRecord(body) || !Array.isArray(body.branches)) {
    throw new Error("Switchboard sent a branch list in an unexpected shape.");
  }
  return body as unknown as BranchesResponse;
}

/** POST {apiBase}/branches/meta; returns the branch as the server now has it. */
export async function postMeta(apiBase: string, update: MetaUpdate): Promise<Branch> {
  const res = await send(endpoint(apiBase, "/branches/meta"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(update),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  if (!isRecord(body) || !isRecord(body.branch)) {
    throw new Error("Switchboard confirmed the change but sent back an unexpected shape.");
  }
  return body.branch as unknown as Branch;
}

/** POST {apiBase}/branches/create (local mode); returns the new branch, in the "building" state. */
export async function postCreate(apiBase: string, name: string, from: string): Promise<Branch> {
  const res = await send(endpoint(apiBase, "/branches/create"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, from }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  if (!isRecord(body) || !isRecord(body.branch)) {
    throw new Error("Switchboard created the branch but sent back an unexpected shape.");
  }
  return (body as unknown as CreateBranchResponse).branch;
}

/** Keep the reader name out of access logs. Encode names outside the HTTP header character set. */
function readerHeaders(reader?: string): Record<string, string> {
  return reader ? { "x-switchboard-reader": encodeURIComponent(reader) } : {};
}

function threadsFrom(body: unknown): CommentThread[] {
  if (!isRecord(body) || !Array.isArray(body.threads)) throw new Error("Switchboard sent comments in an unexpected shape.");
  return body.threads as CommentThread[];
}

/** GET {apiBase}/comments?branch=<name>: that branch's threads, oldest first. */
export async function fetchComments(apiBase: string, branch: string, reader?: string): Promise<CommentThread[]> {
  const res = await send(endpoint(apiBase, `/comments?branch=${encodeURIComponent(branch)}`), { method: "GET", headers: readerHeaders(reader) });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  return threadsFrom(body);
}

/** POST {apiBase}/comments: one change; returns the branch's threads after it. */
export async function postComment(apiBase: string, action: CommentAction, reader?: string): Promise<CommentThread[]> {
  const res = await send(endpoint(apiBase, "/comments"), {
    method: "POST",
    headers: { "content-type": "application/json", ...readerHeaders(reader) },
    body: JSON.stringify(action),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  return threadsFrom(body);
}

/** POST {apiBase}/branches/start (local mode with local servers): starts the local server of a branch that has none running. */
export async function postStart(apiBase: string, branch: string): Promise<void> {
  const res = await send(endpoint(apiBase, "/branches/start"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branch }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
}

/** POST {apiBase}/branches/stop (local mode with local servers): stops a branch's local server; the branch stays. */
export async function postStop(apiBase: string, branch: string): Promise<void> {
  const res = await send(endpoint(apiBase, "/branches/stop"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branch }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
}

/** POST {apiBase}/branches/forget (hosted list): takes a branch off the list. */
export async function postForget(apiBase: string, branch: string): Promise<void> {
  const res = await send(endpoint(apiBase, "/branches/forget"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branch }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
}

/** POST {apiBase}/branches/delete (local mode): removes a lab branch, its worktree and its local server. */
export async function postDelete(apiBase: string, branch: string): Promise<void> {
  const res = await send(endpoint(apiBase, "/branches/delete"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branch }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(body, res.status));
}
