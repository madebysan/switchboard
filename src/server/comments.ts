// Page comments: threads pinned to elements of the prototype, kept per branch.
// Switchboard stores them itself, beside the branch labels: one JSON file in the prototype's own Vercel Blob store,
// or in the repo's git folder in local mode. There is no separate comments service.
import { changeText, withFileLock } from "./storage.ts";
import type { Storage } from "./storage.ts";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { COMMENT_AUTHOR_MAX, COMMENT_BODY_MAX, descriptiveText, plainLines, shareableView, singleLine } from "../contract.ts";
import type { CommentAction, CommentAnchor, CommentOpenerStep, CommentThread } from "../contract.ts";
import { ValidationError } from "./store.ts";

export interface CommentsFile {
  version: 1;
  threads: CommentThread[];
  /** Per reader name, per thread id: the time of the newest message they have seen. */
  seen?: Record<string, Record<string, string>>;
}

export interface CommentsStore {
  read(): Promise<CommentsFile>;
  write(file: CommentsFile): Promise<void>;
  /**
   * Reads the comments, applies `fn` and saves the result as one step, so two people commenting at the same moment
   * both keep their comment. `fn` may run more than once; null changes nothing. Resolves to the comments afterwards.
   */
  change(fn: (file: CommentsFile) => CommentsFile | null | Promise<CommentsFile | null>): Promise<CommentsFile>;
}

export const emptyComments = (): CommentsFile => ({ version: 1, threads: [] });

/** Thrown when a thread isn't there any more; the message is plain English and shown to the user. */
export class MissingThreadError extends Error {}

function parseCommentsFile(data: unknown, where: string): CommentsFile {
  const d = data as { version?: unknown; threads?: unknown } | null;
  if (typeof d !== "object" || d === null || d.version !== 1 || !Array.isArray(d.threads)) {
    throw new Error(`Switchboard can't read its comments (${where}): the file has an unexpected shape.`);
  }
  const seen = (d as { seen?: unknown }).seen;
  return { version: 1, threads: d.threads as CommentThread[], ...(typeof seen === "object" && seen !== null ? { seen: seen as CommentsFile["seen"] } : {}) };
}

/** In memory, for mock mode and tests. */
export function memoryComments(initial: CommentsFile = emptyComments()): CommentsStore {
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

/** A JSON file on this computer, for local mode. `pathOf` is asked each time so the file can sit in the shared git folder. */
export function fileComments(pathOf: () => Promise<string>): CommentsStore {
  const store: CommentsStore = {
    // One branch's server at a time: each has its own process, and they share this file.
    async change(fn) {
      return withFileLock(await pathOf(), async () => {
        const before = await store.read();
        const next = await fn(before);
        if (next) await store.write(next);
        return next ?? before;
      });
    },
    async read() {
      const path = await pathOf();
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (e) {
        if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT") return emptyComments();
        throw e;
      }
      return parseCommentsFile(JSON.parse(text), path);
    },
    async write(file) {
      const path = await pathOf();
      await mkdir(dirname(path), { recursive: true });
      // Write beside it, then swap: another branch's server never reads half a file.
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(file, null, 2));
      await rename(tmp, path);
    },
  };
  return store;
}

/** The comments in a deployed prototype's storage (see storage.ts), as comments.json. */
export function storedComments(storage: Storage): CommentsStore {
  return {
    async read() {
      const text = await storage.read("comments.json");
      return text === null ? emptyComments() : parseCommentsFile(JSON.parse(text), "comments.json");
    },
    async write(file) {
      await storage.write("comments.json", JSON.stringify(file));
    },
    async change(fn) {
      const parse = (text: string | null): CommentsFile => (text === null ? emptyComments() : parseCommentsFile(JSON.parse(text), "comments.json"));
      const after = await changeText(storage, "comments.json", async (text) => {
        const next = await fn(parse(text));
        return next ? JSON.stringify(next) : null;
      });
      return parse(after);
    },
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function text(v: unknown, what: string, max: number, clean = singleLine): string {
  const t = typeof v === "string" ? clean(v).trim() : "";
  if (t === "") throw new ValidationError(`${what} can't be empty.`);
  if (t.length > max) throw new ValidationError(`${what} is too long (${max} characters at most).`);
  return t;
}

const optional = (v: unknown, max: number): string | undefined => (typeof v === "string" && v ? singleLine(v).slice(0, max) : undefined);

function num(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ValidationError(`The comment's position is missing "${what}".`);
  return v;
}

/** Rebuilds an anchor from a request body, keeping only the fields the contract names and capping their size. */
function parseAnchor(v: unknown): CommentAnchor {
  if (!isRecord(v) || typeof v.selector !== "string" || v.selector.length > 2000) {
    throw new ValidationError("The comment needs the element it was left on.");
  }
  const clamp = (n: number): number => Math.max(0, Math.min(1, n));
  const anchor: CommentAnchor = {
    selector: singleLine(v.selector),
    text: typeof v.text === "string" ? descriptiveText(singleLine(v.text)).slice(0, 160) : "",
    x: clamp(num(v.x, "x")),
    y: clamp(num(v.y, "y")),
    pageX: num(v.pageX, "pageX"),
    pageY: num(v.pageY, "pageY"),
    viewportWidth: num(v.viewportWidth, "viewportWidth"),
    viewportHeight: num(v.viewportHeight, "viewportHeight"),
  };
  const extra: [keyof CommentAnchor, number][] = [["tag", 32], ["role", 80], ["label", 160], ["classes", 200], ["styles", 500], ["scope", 2000]];
  for (const [key, max] of extra) {
    const value = optional(v[key], max);
    if (value !== undefined) (anchor as unknown as Record<string, unknown>)[key] = key === "label" ? descriptiveText(value) : value;
  }
  return anchor;
}

/** The clicks that reopen a dialog, rebuilt from a request body: at most six, each capped, anything malformed dropped. */
function parseOpener(v: unknown): CommentOpenerStep[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const steps: CommentOpenerStep[] = [];
  for (const raw of v.slice(0, 6)) {
    if (!isRecord(raw) || typeof raw.selector !== "string" || raw.selector.length > 2000) continue;
    const step: CommentOpenerStep = { selector: singleLine(raw.selector), text: typeof raw.text === "string" ? descriptiveText(singleLine(raw.text)).slice(0, 160) : "" };
    const opens = optional(raw.opens, 120);
    if (opens !== undefined) step.opens = descriptiveText(opens);
    if (raw.kind === "dialog" || raw.kind === "expand") step.kind = raw.kind;
    steps.push(step);
  }
  return steps.length ? steps : undefined;
}

/** Checks a POST body against the contract's CommentAction. Throws ValidationError. */
export function parseCommentAction(body: unknown): CommentAction {
  if (!isRecord(body) || typeof body.type !== "string") {
    throw new ValidationError("Send a JSON object with a \"type\": create, reply, resolve or delete.");
  }
  const id = (): string => text(body.id, "The thread's id", 64);
  switch (body.type) {
    case "create": {
      const page = text(body.page, "The page", 500).split(/[?#]/, 1)[0] ?? "";
      // One leading slash only: "//host" and "/\\host" are other sites as far as a browser is concerned.
      if (!/^\/(?![/\\])/.test(page)) throw new ValidationError("The page must be a path, like \"/orders\".");
      const opener = parseOpener(body.opener);
      return {
        type: "create",
        ...(opener ? { opener } : {}),
        branch: text(body.branch, "The branch", 200),
        page,
        view: typeof body.view === "string" ? shareableView(body.view) : "",
        anchor: parseAnchor(body.anchor),
        author: text(body.author, "Your name", COMMENT_AUTHOR_MAX),
        body: text(body.body, "The comment", COMMENT_BODY_MAX, plainLines),
      };
    }
    case "reply":
      return { type: "reply", id: id(), author: text(body.author, "Your name", COMMENT_AUTHOR_MAX), body: text(body.body, "The reply", COMMENT_BODY_MAX, plainLines) };
    case "resolve":
      if (typeof body.resolved !== "boolean") throw new ValidationError("\"resolved\" must be true or false.");
      return { type: "resolve", id: id(), resolved: body.resolved };
    case "delete":
      return { type: "delete", id: id() };
    case "seen":
      if (typeof body.seen !== "boolean") throw new ValidationError("\"seen\" must be true or false.");
      return { type: "seen", id: id(), reader: text(body.reader, "Your name", COMMENT_AUTHOR_MAX), seen: body.seen };
    default:
      throw new ValidationError(`Unknown comment action "${body.type}". Use create, reply, resolve or delete.`);
  }
}

/** The newest message of a thread: when it was written and by whom. */
function latest(t: CommentThread): { at: string; by: string } {
  const last = t.replies[t.replies.length - 1];
  return last ? { at: last.createdAt, by: last.author } : { at: t.createdAt, by: t.author };
}

/** Whether a thread has something new for this reader: its newest message is someone else's and later than what they saw. */
export function isUnread(file: CommentsFile, t: CommentThread, reader: string): boolean {
  if (t.resolved) return false;
  const { at, by } = latest(t);
  const saw = file.seen?.[reader]?.[t.id];
  // Marked unread on purpose: an empty time means "seen nothing", even of the reader's own words.
  if (saw === "") return true;
  return by !== reader && (saw === undefined || at > saw);
}

/** The threads of one branch, oldest first. With a reader, each says whether it is unread for them. */
export function threadsOf(file: CommentsFile, branch: string, reader?: string): CommentThread[] {
  // Older installations stored raw URLs and surrounding text. Filter on read without rewriting their files.
  const own = file.threads.filter((t) => t.branch === branch).sort((a, b) => a.n - b.n).map((t) => {
    const safe = { ...t, page: t.page.split(/[?#]/, 1)[0] || "/", view: shareableView(t.view), anchor: parseAnchor(t.anchor) };
    if (t.opener) safe.opener = parseOpener(t.opener);
    return safe;
  });
  return reader ? own.map((t) => ({ ...t, unread: isUnread(file, t, reader) })) : own;
}

/** Per branch: how many comments are open, and how many of those are unread for the reader (when one is named). */
export function commentCounts(file: CommentsFile, reader?: string): Map<string, { open: number; unread: number }> {
  const out = new Map<string, { open: number; unread: number }>();
  for (const t of file.threads) {
    if (t.resolved) continue;
    const c = out.get(t.branch) ?? { open: 0, unread: 0 };
    c.open++;
    if (reader && isUnread(file, t, reader)) c.unread++;
    out.set(t.branch, c);
  }
  return out;
}

/** The branch a change belongs to: named by a new comment, or read from the thread it touches. */
export function branchOfAction(file: CommentsFile, action: CommentAction): string {
  if (action.type === "create") return action.branch;
  const thread = file.threads.find((t) => t.id === action.id);
  if (!thread) throw new MissingThreadError("That comment isn't there any more. Someone may have deleted it.");
  return thread.branch;
}

/** Applies one change, returning a new file. `now` is an ISO time and `newId` a fresh id, passed in so this stays pure. */
/** Ceilings on what one prototype keeps. There is no sign-in, so nothing else stops the file growing without end. */
export const THREADS_MAX = 2000;
export const REPLIES_MAX = 200;
const READERS_MAX = 500;

export function applyCommentAction(file: CommentsFile, action: CommentAction, now: string, newId: string): CommentsFile {
  if (action.type === "create") {
    if (file.threads.length >= THREADS_MAX) {
      throw new ValidationError(`This prototype already holds ${THREADS_MAX} comments, the most it keeps. Delete old ones to make room.`);
    }
    const n = file.threads.reduce((max, t) => (t.branch === action.branch ? Math.max(max, t.n) : max), 0) + 1;
    const thread: CommentThread = {
      id: newId,
      n,
      branch: action.branch,
      page: action.page,
      view: action.view,
      anchor: action.anchor,
      ...(action.opener ? { opener: action.opener } : {}),
      author: action.author,
      body: action.body,
      createdAt: now,
      resolved: false,
      replies: [],
    };
    return { ...file, threads: [...file.threads, thread] };
  }
  branchOfAction(file, action);
  if (action.type === "delete") return { ...file, threads: file.threads.filter((t) => t.id !== action.id) };
  if (action.type === "seen") {
    const thread = file.threads.find((t) => t.id === action.id);
    // What each name has read is kept per name; a flood of made-up names is not.
    if (!file.seen?.[action.reader] && Object.keys(file.seen ?? {}).length >= READERS_MAX) return file;
    const mine = { ...(file.seen?.[action.reader] ?? {}), [action.id]: action.seen && thread ? latest(thread).at : "" };
    return { ...file, seen: { ...(file.seen ?? {}), [action.reader]: mine } };
  }
  return {
    ...file,
    threads: file.threads.map((t) => {
      if (t.id !== action.id) return t;
      if (action.type === "resolve") return { ...t, resolved: action.resolved };
      if (t.replies.length >= REPLIES_MAX) throw new ValidationError(`This comment already has ${REPLIES_MAX} replies, the most it keeps. Start a new comment.`);
      // A reply to a resolved thread reopens it: someone still has something to say.
      return { ...t, resolved: false, replies: [...t.replies, { id: newId, author: action.author, body: action.body, createdAt: now }] };
    }),
  };
}
