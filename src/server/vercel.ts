// Reads the project's deployments from the Vercel REST API and folds them into one entry per git branch.
import type { DeployState, Group } from "../contract.ts";

/** The slice of a Vercel deployment (GET /v7/deployments) that Switchboard reads. */
export interface VercelDeployment {
  uid: string;
  url: string | null;
  /** Creation time, ms since epoch. */
  created: number;
  state?: string;
  readyState?: string;
  target?: string | null;
  /** Branch aliases such as "proj-git-lab-foo-team.vercel.app", when the API returns them. */
  alias?: string[];
  meta?: Record<string, string | undefined>;
  /** The deployment's page in the Vercel dashboard. */
  inspectorUrl?: string | null;
}

export interface RawBranch {
  name: string;
  group: Group;
  deploy: DeployState;
  url: string | null;
  updatedAt: string;
  commit: string | null;
  /** The newest deployment's page in the Vercel dashboard, when Vercel reports one. */
  inspect?: string | null;
  /** Local mode only. */
  worktree?: string | null;
  /** Local mode only: the branch this one was created from, when Switchboard made it. */
  parent?: string;
}

export interface VercelConfig {
  /** The project's name. It names the saved labels, comments and branch list. */
  project: string;
  /** The provider's ids for the project and team. Only needed when the list is read with SWITCHBOARD_VERCEL_TOKEN. */
  projectId?: string;
  teamId?: string;
}

const MAX_DEPLOYMENTS = 300;
const PAGE_SIZE = 100;

/** Maps a Vercel deployment state to the panel's three states. */
export function mapDeployState(state: string | undefined): Exclude<DeployState, "local"> {
  switch (state) {
    case "READY":
      return "ready";
    case "QUEUED":
    case "INITIALIZING":
    case "BUILDING":
      return "building";
    default:
      // ERROR, CANCELED, BLOCKED, DELETED, or anything unknown: not usable.
      return "broken";
  }
}

export function groupOf(name: string): Group {
  if (name === "main") return "main";
  if (name.startsWith("lab/")) return "lab";
  return "other";
}

/** The branch a deployment belongs to: Git-integration deploys use githubCommitRef, CLI deploys gitCommitRef. */
export function branchOf(d: VercelDeployment): string | null {
  const ref = d.meta?.githubCommitRef ?? d.meta?.gitCommitRef;
  if (ref) return ref;
  // A production deploy with no ref (e.g. a plain CLI deploy) is the main line.
  return d.target === "production" ? "main" : null;
}

function stateOf(d: VercelDeployment): string | undefined {
  return d.readyState ?? d.state;
}

/**
 * The address to open a deployment at. The live site's own address wins for the production deployment (its
 * per-deployment address sits behind the provider's login, the site's own does not); then a stable branch alias
 * (contains "-git-"); then the per-deployment address.
 */
function urlOf(d: VercelDeployment): string | null {
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (d.target === "production" && site) return `https://${site}`;
  const alias = d.alias?.find((a) => a.includes("-git-"));
  const host = alias ?? d.url;
  return host ? `https://${host}` : null;
}

/** Groups deployments by branch, newest first within each branch; skips deployments with no branch. */
export function groupDeployments(deployments: VercelDeployment[]): RawBranch[] {
  const byBranch = new Map<string, VercelDeployment[]>();
  for (const d of deployments) {
    const name = branchOf(d);
    if (!name) continue;
    const list = byBranch.get(name) ?? [];
    list.push(d);
    byBranch.set(name, list);
  }

  const out: RawBranch[] = [];
  for (const [name, list] of byBranch) {
    list.sort((a, b) => b.created - a.created);
    const newest = list[0];
    if (!newest) continue;
    // The deployment that is building this very page counts as ready: the page's own HTML is built
    // while Vercel still lists it as BUILDING, and without this its row would point at an older build.
    const self = process.env.VERCEL_URL;
    const newestReady = list.find((d) => stateOf(d) === "READY" || (self !== undefined && d.url === self));
    const sha = newest.meta?.githubCommitSha ?? newest.meta?.gitCommitSha;
    out.push({
      name,
      // The production deployment is the main line, whatever its branch is called.
      group: newest.target === "production" ? "main" : groupOf(name),
      deploy: mapDeployState(stateOf(newest)),
      url: newestReady ? urlOf(newestReady) : null,
      updatedAt: new Date(newest.created).toISOString(),
      commit: sha ? sha.slice(0, 7) : null,
      // Only a real https address is passed on: the panel opens it in a new tab.
      inspect: typeof newest.inspectorUrl === "string" && newest.inspectorUrl.startsWith("https://") ? newest.inspectorUrl : null,
    });
  }
  return out;
}

interface DeploymentsPage {
  deployments: VercelDeployment[];
  pagination?: { next?: number | null };
}

/** Thrown for Vercel API failures; `message` is safe to show to the user. */
export class VercelApiError extends Error {}

/** Fetches up to ~300 newest deployments, paging with `until`. `fetchFn` is injectable for tests. */
export async function listDeployments(
  config: VercelConfig,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<VercelDeployment[]> {
  const { projectId, teamId } = config;
  if (!projectId || !teamId) {
    throw new VercelApiError("Switchboard can't list branches: with SWITCHBOARD_VERCEL_TOKEN set, the route's config also needs projectId and teamId.");
  }
  const all: VercelDeployment[] = [];
  let until: number | null = null;
  while (all.length < MAX_DEPLOYMENTS) {
    const params = new URLSearchParams({
      projectId,
      teamId,
      limit: String(PAGE_SIZE),
    });
    if (until !== null) params.set("until", String(until));
    const res = await fetchFn(`https://api.vercel.com/v7/deployments?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      console.error(`Vercel API returned ${res.status} listing deployments for ${config.project}`);
      if (res.status === 401 || res.status === 403) {
        throw new VercelApiError(
          "Switchboard can't list branches: Vercel rejected SWITCHBOARD_VERCEL_TOKEN (expired, or no access to this team).",
        );
      }
      throw new VercelApiError(`Switchboard can't list branches: Vercel answered with an error (${res.status}).`);
    }
    const page = (await res.json()) as DeploymentsPage;
    all.push(...page.deployments);
    const next = page.pagination?.next ?? null;
    if (next === null || page.deployments.length === 0) break;
    until = next;
  }
  return all;
}
