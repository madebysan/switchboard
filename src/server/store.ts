// Holds the per-branch labels: one JSON file in the prototype's storage (or in memory in mock mode).
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { STATUSES } from "../contract.ts";
import type { MetaUpdate, Status } from "../contract.ts";
import { changeText, withFileLock } from "./storage.ts";
import type { Storage } from "./storage.ts";
import type { StoredMeta } from "./tree.ts";

export interface MetaFile {
  version: 1;
  branches: Record<string, StoredMeta>;
}

export interface MetaStore {
  read(): Promise<MetaFile>;
  write(file: MetaFile): Promise<void>;
  /**
   * Reads the labels, applies `fn` and saves the result as one step, so two changes made at the same moment both
   * land. `fn` may run more than once; it returns null to change nothing. Resolves to the labels afterwards.
   */
  change(fn: (file: MetaFile) => MetaFile | null | Promise<MetaFile | null>): Promise<MetaFile>;
}

export const emptyMeta = (): MetaFile => ({ version: 1, branches: {} });

/** Thrown for bad request bodies; the message is plain English and shown to the user. */
export class ValidationError extends Error {}

/** Checks a POST body against the contract's MetaUpdate. Throws ValidationError. */
export function parseMetaUpdate(body: unknown): MetaUpdate {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ValidationError("Send a JSON object like {\"branch\": \"lab/foo\", \"status\": \"in-review\"}.");
  }
  const b = body as Record<string, unknown>;
  if (typeof b.branch !== "string" || b.branch.trim() === "") {
    throw new ValidationError("\"branch\" must be the branch name.");
  }
  const update: MetaUpdate = { branch: b.branch };
  if (b.status !== undefined) {
    if (typeof b.status !== "string" || !STATUSES.includes(b.status as Status)) {
      throw new ValidationError(`Unknown status "${String(b.status)}". Use one of: ${STATUSES.join(", ")}.`);
    }
    update.status = b.status as Status;
  }
  if (b.comments !== undefined) {
    if (typeof b.comments !== "boolean") throw new ValidationError("\"comments\" must be true or false.");
    update.comments = b.comments;
  }
  if (update.status === undefined && update.comments === undefined) {
    throw new ValidationError("Nothing to change: send \"status\" or \"comments\".");
  }
  return update;
}

/** Validates a parsed meta.json; throws if the shape is wrong rather than silently dropping data. */
export function parseMetaFile(data: unknown): MetaFile {
  if (typeof data !== "object" || data === null) throw new Error("meta.json is not an object");
  const d = data as { version?: unknown; branches?: unknown };
  if (d.version !== 1 || typeof d.branches !== "object" || d.branches === null) {
    throw new Error("meta.json has an unexpected shape");
  }
  return { version: 1, branches: d.branches as Record<string, StoredMeta> };
}

/** Applies an update to a meta file, returning a new file. */
export function applyUpdate(file: MetaFile, u: MetaUpdate): MetaFile {
  const prev = file.branches[u.branch] ?? {};
  const next: StoredMeta = { ...prev };
  if (u.status !== undefined) {
    next.status = u.status;
    // A new status puts comments back on the status rule; a switch flipped earlier no longer applies.
    delete next.comments;
  }
  if (u.comments !== undefined) next.comments = u.comments;
  return { version: 1, branches: { ...file.branches, [u.branch]: next } };
}

/** In-memory store for mock mode and tests. */
export function memoryStore(initial: MetaFile = emptyMeta()): MetaStore {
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

/**
 * A JSON file on this computer, for local mode. `pathOf` is asked each time, so the file can sit in the repo's
 * shared git folder: every branch's own server then reads and writes the same labels.
 */
export function fileStore(pathOf: () => Promise<string>): MetaStore {
  const store: MetaStore = {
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
      let text: string;
      try {
        text = await readFile(await pathOf(), "utf8");
      } catch (e) {
        if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT") return emptyMeta();
        throw e;
      }
      return parseMetaFile(JSON.parse(text));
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

/** The labels in a deployed prototype's storage (see storage.ts), as meta.json. */
export function storedMeta(storage: Storage): MetaStore {
  return {
    async read() {
      const text = await storage.read("meta.json");
      return text === null ? emptyMeta() : parseMetaFile(JSON.parse(text));
    },
    async write(file) {
      await storage.write("meta.json", JSON.stringify(file));
    },
    async change(fn) {
      const parse = (text: string | null): MetaFile => (text === null ? emptyMeta() : parseMetaFile(JSON.parse(text)));
      const after = await changeText(storage, "meta.json", async (text) => {
        const next = await fn(parse(text));
        return next ? JSON.stringify(next) : null;
      });
      return parse(after);
    },
  };
}
