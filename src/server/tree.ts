// Pure helpers: branch parent inference and merging stored labels onto the raw branch list.
import { commentsDefault } from "../contract.ts";
import type { Branch, Status } from "../contract.ts";
import type { RawBranch } from "./vercel.ts";

/** What the store keeps per branch; every field is an optional override. */
export interface StoredMeta {
  status?: Status;
  comments?: boolean;
  parent?: string;
}

/**
 * Parent from the name: the longest OTHER lab branch that this name starts with plus "-".
 * Falls back to the main line (`main`, whatever it is called here), which itself has no parent. A stored parent, or
 * the one a local branch was created from, wins.
 */
export function inferParent(name: string, all: readonly string[], main: string = "main"): string | null {
  if (name === main) return null;
  if (name.startsWith("lab/")) {
    let best: string | null = null;
    for (const other of all) {
      if (other === name || !other.startsWith("lab/")) continue;
      if (name.startsWith(other + "-") && (best === null || other.length > best.length)) best = other;
    }
    if (best) return best;
  }
  return main;
}

/** Joins raw branches with stored overrides and applies the defaults; newest first. */
export function resolveBranches(raw: readonly RawBranch[], meta: Record<string, StoredMeta>): Branch[] {
  const names = raw.map((b) => b.name);
  // The main line is whichever branch its source put in the "main" group: it isn't always called main.
  const main = raw.find((b) => b.group === "main")?.name ?? "main";
  const branches = raw.map((b): Branch => {
    const m = meta[b.name] ?? {};
    const isMain = b.group === "main";
    const status = isMain ? null : (m.status ?? "in-progress");
    return {
      ...b,
      parent: isMain ? null : (m.parent ?? b.parent ?? inferParent(b.name, names, main)),
      status,
      comments: m.comments ?? commentsDefault(status),
    };
  });
  return branches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
