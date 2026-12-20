// Fixture branches for running the panel without a Vercel token (local dev), plus a shared in-memory store.
import type { RawBranch } from "./vercel.ts";
import { groupOf } from "./vercel.ts";
import { memoryStore } from "./store.ts";
import type { MetaStore } from "./store.ts";
import type { DeployState } from "../contract.ts";

/** One shared store so a POST is visible to the next GET while the dev server runs. */
export const mockStore: MetaStore = memoryStore({
  version: 1,
  branches: {
    "lab/checkout-flow-v2": { status: "in-review", comments: true },
    "lab/tour-rewrite": { status: "approved", comments: true },
    "lab/old-map-idea": { status: "archived" },
    "dependabot/npm_and_yarn/next-16.4.7": { status: "in-review" },
  },
});

interface MockSpec {
  name: string;
  deploy: Exclude<DeployState, "local">;
  minsAgo: number;
  /** True: the branch's URL points at the local dev server so clicking reloads locally. */
  local: boolean;
}

const SPECS: MockSpec[] = [
  { name: "main", deploy: "ready", minsAgo: 45, local: true },
  { name: "lab/checkout-flow-v2", deploy: "ready", minsAgo: 180, local: true },
  { name: "lab/checkout-flow-v2-compact-sheet", deploy: "building", minsAgo: 12, local: false },
  { name: "lab/remove-banner", deploy: "broken", minsAgo: 1500, local: false },
  { name: "lab/tour-rewrite", deploy: "ready", minsAgo: 4320, local: true },
  { name: "lab/old-map-idea", deploy: "ready", minsAgo: 30240, local: false },
  { name: "dependabot/npm_and_yarn/next-16.4.7", deploy: "ready", minsAgo: 2880, local: false },
  { name: "teammate/sync-2026-12-16", deploy: "ready", minsAgo: 1000, local: false },
];

/** A stable 7-char hex string derived from the branch name. */
function fakeSha(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(16).padStart(7, "0").slice(0, 7);
}

/** Mock branches; `origin` is the origin of the request being served, e.g. "http://localhost:3000". */
export function mockRawBranches(origin: string, now: number = Date.now()): RawBranch[] {
  return SPECS.map((s) => ({
    name: s.name,
    group: groupOf(s.name),
    deploy: s.deploy,
    url: s.local ? origin : null,
    updatedAt: new Date(now - s.minsAgo * 60_000).toISOString(),
    commit: fakeSha(s.name),
  }));
}
