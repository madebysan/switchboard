// Pure helpers: branch tree + sort, display names, relative time.
import type { Branch } from "../contract.ts";

/** One column of tree line left of a row: a line passing through, a branch off it, the last branch, or nothing. */
export type Guide = "pass" | "tee" | "elbow" | "none";

export interface Row {
  branch: Branch;
  /** 0-3: how far the row is indented. Deeper branches stay at 3. */
  depth: number;
  /** The tree lines to draw left of the row, outermost first; one per level of indent. */
  guides: Guide[];
  /** The name to show: under its parent a branch drops the parent's name ("orders-bulk" under "orders" is "bulk"). */
  label: string;
}

/** A flat row: no indent, full name. */
export function flatRow(branch: Branch): Row {
  return { branch, depth: 0, guides: [], label: displayName(branch) };
}

const MAX_DEPTH = 3;

/** Epoch ms of a branch's last deploy; 0 when the time can't be read. */
function stamp(b: Branch): number {
  const t = Date.parse(b.updatedAt);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Order branches as a tree by `parent`. A branch whose parent isn't in `items` becomes a root.
 * Siblings sort by the newest update anywhere in their subtree, newest first. Depth is capped at 3.
 */
export function buildTree(items: Branch[]): Row[] {
  const names = new Set(items.map((b) => b.name));
  const kids = new Map<string | null, Branch[]>();
  for (const b of items) {
    const key = b.parent !== null && b.parent !== b.name && names.has(b.parent) ? b.parent : null;
    const list = kids.get(key);
    if (list) list.push(b);
    else kids.set(key, [b]);
  }

  // Newest stamp in a subtree. `visiting` guards against a parent cycle in bad data.
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const fresh = (b: Branch): number => {
    const hit = memo.get(b.name);
    if (hit !== undefined) return hit;
    if (visiting.has(b.name)) return stamp(b);
    visiting.add(b.name);
    let best = stamp(b);
    for (const k of kids.get(b.name) ?? []) best = Math.max(best, fresh(k));
    visiting.delete(b.name);
    memo.set(b.name, best);
    return best;
  };
  const newestFirst = (a: Branch, c: Branch) => fresh(c) - fresh(a);

  const byName = new Map(items.map((b) => [b.name, b]));
  const labelOf = (b: Branch): string => {
    const full = displayName(b);
    const parent = b.parent === null ? undefined : byName.get(b.parent);
    const prefix = parent ? `${displayName(parent)}-` : null;
    return prefix && full.startsWith(prefix) && full.length > prefix.length ? full.slice(prefix.length) : full;
  };

  const out: Row[] = [];
  const seen = new Set<string>();
  // `ended` says, for each ancestor below the root, whether it was its parent's last child: null for a root row.
  const walk = (b: Branch, depth: number, ended: boolean[] | null, last: boolean): void => {
    if (seen.has(b.name)) return;
    seen.add(b.name);
    const lines: Guide[] = ended === null ? [] : [...ended.map((e): Guide => (e ? "none" : "pass")), last ? "elbow" : "tee"];
    // Past the depth cap a row keeps its outer lines and its own branch line.
    const guides = lines.length > MAX_DEPTH ? [...lines.slice(0, MAX_DEPTH - 1), ...lines.slice(-1)] : lines;
    out.push({ branch: b, depth: Math.min(depth, MAX_DEPTH), guides, label: labelOf(b) });
    const below = [...(kids.get(b.name) ?? [])].sort(newestFirst);
    below.forEach((k, i) => walk(k, depth + 1, ended === null ? [] : [...ended, last], i === below.length - 1));
  };
  for (const b of [...(kids.get(null) ?? [])].sort(newestFirst)) walk(b, 0, null, true);
  // Anything left is part of a parent cycle: show it as a root rather than dropping it.
  for (const b of [...items].sort(newestFirst)) walk(b, 0, null, true);
  return out;
}

/** Newest first, flat. */
export function byNewest(items: Branch[]): Branch[] {
  return [...items].sort((a, c) => stamp(c) - stamp(a));
}

/** "lab/checkout-flow" shows as "checkout-flow"; other branches keep their full name. */
export function displayName(b: Branch): string {
  return b.group === "lab" ? b.name.replace(/^lab\//, "") : b.name;
}

function minutesSince(iso: string, now: number): number | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / 60000));
}

/** now, 12m, 3h, 1d, 2w. Empty when the time can't be read. */
export function shortTime(iso: string, now: number): string {
  const m = minutesSince(iso, now);
  if (m === null) return "";
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  if (m < 10080) return `${Math.floor(m / 1440)}d`;
  return `${Math.floor(m / 10080)}w`;
}

/** just now, 12m ago, 3h ago, 1d ago, 2w ago: for the tooltip. */
export function longTime(iso: string, now: number): string {
  const m = minutesSince(iso, now);
  if (m === null) return "at an unknown time";
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  if (m < 10080) return `${Math.floor(m / 1440)}d ago`;
  return `${Math.floor(m / 10080)}w ago`;
}
