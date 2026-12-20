// Where a deployed prototype keeps Switchboard's three small files: the branch list, the labels and the comments.
// Switchboard only ever needs to read a named file and to save one, so that is the whole interface. Every branch's
// deployment has to reach the same storage. Two are built in (Vercel Blob, and a folder on the server's own disk);
// a host on anything else passes its own as `storage` in the route's config.
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { BlobError, BlobPreconditionFailedError, get, put } from "@vercel/blob";

export interface Storage {
  /** The file's text, or null when it has never been saved. `name` is a plain file name such as "comments.json". */
  read(name: string): Promise<string | null>;
  /** Saves the whole file, replacing what was there. */
  write(name: string, text: string): Promise<void>;
  /**
   * Reads the file, hands its text to `fn`, and saves what `fn` returns, as one step that stays correct when several
   * servers do it at the same moment: nobody's change is lost. `fn` may run more than once, and returns null to leave
   * the file as it is. Resolves to the file's text afterwards. Optional: without it, two saves at the same instant
   * can drop one (see changeText).
   */
  change?(name: string, fn: (text: string | null) => string | null | Promise<string | null>): Promise<string | null>;
}

type ChangeFn = (text: string | null) => string | null | Promise<string | null>;

/** Said when a save keeps colliding with other people's. Plain words; the request can simply be made again. */
const TOO_BUSY = "Switchboard can't save right now: too many changes are arriving at once. Try again.";

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Runs `fn` while holding a lock file beside `target`, so two servers on this computer (one per branch) never
 * read, change and save the same file at once. A lock left behind by a server that died is taken over after ten seconds.
 */
export async function withFileLock<T>(target: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${target}.lock`;
  await mkdir(path.dirname(target), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(lock, "wx");
      await handle.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        if (Date.now() - (await stat(lock)).mtimeMs > 10_000) await rm(lock, { force: true });
      } catch {
        // The lock went away between the two looks: try again at once.
      }
      if (attempt > 200) throw new Error(TOO_BUSY);
      await pause(25);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}

/** Read, change and save through `storage`: safely when it offers `change`, otherwise as two plain steps. */
export async function changeText(storage: Storage, name: string, fn: ChangeFn): Promise<string | null> {
  if (storage.change) return storage.change(name, fn);
  const before = await storage.read(name);
  const next = await fn(before);
  if (next === null) return before;
  await storage.write(name, next);
  return next;
}

/** A public deployment must never open a protected branch's files, even in the same store. */
export function publicStorage(storage: Storage, project: string): Storage {
  if (!project.trim()) throw new Error("Switchboard can't open public storage without a project name. Set SWITCHBOARD_PROJECT.");
  const key = (name: string): string => `public-${encodeURIComponent(project)}-${name}`;
  return {
    read: (name) => storage.read(key(name)),
    write: (name, text) => storage.write(key(name), text),
    ...(storage.change ? { change: (name: string, fn: ChangeFn) => storage.change!(key(name), fn) } : {}),
  };
}

/** Vercel Blob, at switchboard/<project>/<name>. Private: only readable with the store's read-write token. */
export function blobStorage(project: string): Storage {
  const at = (name: string): string => `switchboard/${project}/${name}`;
  return {
    async read(name) {
      const res = await get(at(name), { access: "private", useCache: false });
      // Not found yet, or a 304: nothing saved.
      if (!res || res.statusCode !== 200) return null;
      return new Response(res.stream).text();
    },
    async write(name, text) {
      await put(at(name), text, { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
    },
    // Each save names the version it was made from. If someone else saved in between, the store refuses it, and
    // the change is made again on top of theirs.
    async change(name, fn) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = await get(at(name), { access: "private", useCache: false });
        const found = res !== null && res.statusCode === 200;
        const before = found ? await new Response(res.stream).text() : null;
        const next = await fn(before);
        if (next === null) return before;
        try {
          await put(at(name), next, {
            access: "private",
            addRandomSuffix: false,
            contentType: "application/json",
            // An existing file: only if it is still the version just read. A new file: only if nobody made it meanwhile.
            ...(found ? { allowOverwrite: true, ifMatch: res.blob.etag } : { allowOverwrite: false }),
          });
          return next;
        } catch (e) {
          const lostTheRace = e instanceof BlobPreconditionFailedError || (!found && e instanceof BlobError);
          if (!lostTheRace) throw e;
          await pause(40 * (attempt + 1));
        }
      }
      throw new Error(TOO_BUSY);
    },
  };
}

/**
 * A folder on the server's disk, for a host that runs every branch on one machine (or mounts one shared disk).
 * It is no use on a platform where each deployment has its own throwaway disk.
 */
export function folderStorage(dir: string): Storage {
  const at = (name: string): string => path.join(dir, path.basename(name));
  return {
    async read(name) {
      try {
        return await readFile(at(name), "utf8");
      } catch (e) {
        if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT") return null;
        throw e;
      }
    },
    async write(name, text) {
      await mkdir(dir, { recursive: true });
      // Write beside it, then swap: another branch's server never reads half a file.
      const tmp = `${at(name)}.${process.pid}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, at(name));
    },
    change(name, fn) {
      return withFileLock(at(name), async () => {
        const before = await this.read(name);
        const next = await fn(before);
        if (next === null) return before;
        await this.write(name, next);
        return next;
      });
    },
  };
}

/**
 * The storage a deployment uses when the route's config names none: a folder when SWITCHBOARD_DATA_DIR is set,
 * else Vercel Blob when a store is connected (BLOB_READ_WRITE_TOKEN), else nothing.
 */
export function storageFromEnv(project: string, env: Record<string, string | undefined> = process.env): Storage | null {
  if (env.SWITCHBOARD_DATA_DIR) return folderStorage(env.SWITCHBOARD_DATA_DIR);
  if (env.BLOB_READ_WRITE_TOKEN) return blobStorage(project);
  return null;
}

/** Said wherever something can't be saved or read because no storage is set up. Plain words, with the way out. */
export const NO_STORAGE =
  "this prototype has no storage connected. On Vercel, run Switchboard's setup script in the prototype's folder (`node switchboard/setup-vercel.mjs`, or `node switchboard-setup.mjs` in a script-tag prototype) and deploy again. Anywhere else, set SWITCHBOARD_DATA_DIR to a folder every branch shares, or pass `storage` in the route's config.";
