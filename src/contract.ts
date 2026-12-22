// The one contract between Switchboard's panel (src/ui) and its server routes (src/server).
// Both lanes import these types; neither changes them without the other.

/** The four labels a branch can carry. A label only: setting one triggers nothing. */
export type Status = "in-progress" | "in-review" | "approved" | "archived";

export const STATUSES: readonly Status[] = ["in-progress", "in-review", "approved", "archived"];

export const STATUS_LABEL: Record<Status, string> = {
  "in-progress": "In progress",
  "in-review": "In review",
  approved: "Approved",
  archived: "Archived",
};

/**
 * State of the branch's newest Vercel deployment.
 * "local" only appears in local mode: the branch exists on this computer but has never been deployed.
 */
export type DeployState = "ready" | "building" | "broken" | "local";

/** main: the locked production mirror. lab: `lab/*` design branches. other: everything else. */
export type Group = "main" | "lab" | "other";

export interface Branch {
  /** Full git branch name, e.g. "lab/checkout-flow-v2". */
  name: string;
  group: Group;
  /** Parent branch name; null for main. Inferred from the name unless set in the store. */
  parent: string | null;
  /** null for main, which carries no status. */
  status: Status | null;
  /**
   * Whether page comments are on for this branch. It follows the status (see commentsDefault) unless someone
   * flipped the branch's Comments switch; changing the status puts it back on the rule.
   */
  comments: boolean;
  deploy: DeployState;
  /** Absolute https URL of the newest deployment of this branch; null if none is usable. */
  url: string | null;
  /** ISO time of the newest deployment: "last edited" in the panel, and the sort key. */
  updatedAt: string;
  /** Short commit SHA of that deployment, when Vercel reports one. */
  commit: string | null;
  /** How many comments on this branch are still open. */
  openComments?: number;
  /** How many of those have something new for the reader named in the request. Absent when no reader was named. */
  unreadComments?: number;
  /** The newest deployment's page in the Vercel dashboard (build, logs), when Vercel reports one. */
  inspect?: string | null;
  /** Local mode only: the branch's worktree folder on this computer, when it has one. */
  worktree?: string | null;
}

/** GET {apiBase}/branches. The X-Switchboard-Reader header is optional, with it each branch carries its unread comment count. */
export interface BranchesResponse {
  /** Vercel project name, e.g. "my-prototype". */
  project: string;
  /** The branch this page is served from, if known. */
  current: string | null;
  /**
   * "hosted" when each deployed branch adds itself to the project's storage, "vercel" when read from the Vercel API
   * (a token is set), "mock" for made-up branches in development, "local" when read from git on this computer.
   */
  source: "hosted" | "vercel" | "mock" | "local";
  /** True when a branch can be taken off the list by hand (the hosted list only); absent otherwise. */
  canForget?: boolean;
  /**
   * Set when this page is an older deployment of its branch: the address of the newer one. The panel says so and
   * offers to go there.
   */
  newer?: string;
  /** True when the server can create branches (local mode only); absent otherwise. */
  canCreate?: boolean;
  /** True when the server can delete lab branches (local mode only); absent otherwise. */
  canDelete?: boolean;
  /** True when the server can start the local server of a branch that has none running (local mode with local servers); absent otherwise. */
  canStart?: boolean;
  /** True when a new branch gets its own local server instead of a Vercel preview; absent otherwise. */
  localServers?: boolean;
  branches: Branch[];
}

/** Comments are on by default while a branch is In review, and off otherwise (main included). */
export function commentsDefault(status: Status | null): boolean {
  return status === "in-review";
}

/**
 * Where a comment sits on the page: the element it was left on, and enough about that element to find it again
 * after the page's markup changes. x and y are fractions of the element's box.
 */
export interface CommentAnchor {
  selector: string;
  /** The element's text when the comment was left, trimmed. */
  text: string;
  tag?: string;
  role?: string;
  /** The element's accessible label, if it had one. */
  label?: string;
  /** Legacy anchors only. New comments omit surrounding text. */
  nearby?: string;
  classes?: string;
  /** A few computed styles, for the brief an agent reads. */
  styles?: string;
  /** A stable ancestor (an id or a dialog) the selector starts from. */
  scope?: string;
  x: number;
  y: number;
  /** Where the click was on the page, used when the element can't be found any more. */
  pageX: number;
  pageY: number;
  viewportWidth: number;
  viewportHeight: number;
}

/** One click that has to be replayed before a comment's element exists: it opened a dialog or expanded a section. */
export interface CommentOpenerStep {
  selector: string;
  /** What the clicked control said, checked before it is clicked again. */
  text: string;
  /** The name of the dialog the click opened; a step whose dialog is already open is skipped. */
  opens?: string;
  kind?: "dialog" | "expand";
}

export interface CommentReply {
  id: string;
  author: string;
  body: string;
  /** ISO time. */
  createdAt: string;
}

/** A short set of view choices safe to carry between branches and share in a comment. */
export function shareableView(search: string): string {
  if (!search.startsWith("?")) return "";
  const input = new URLSearchParams(search.split("#", 1)[0]);
  const kept = new URLSearchParams();
  for (const key of ["tab", "view", "page", "sort", "order"]) {
    const value = input.get(key);
    if (value && /^[a-zA-Z0-9_-]{1,32}$/.test(value)) kept.set(key, value);
  }
  return kept.size ? `?${kept}` : "";
}

/** Avoid collecting addresses, long identifiers or contact details as element descriptions. */
export function descriptiveText(text: string): string {
  return text.replace(/https?:\/\/\S+|[^\s@]+@[^\s@]+\.[^\s@]+|\b[A-Za-z0-9_-]{28,}\b|\b(?:\d[ -]?){9,}\b/gi, "[redacted]");
}

/** Text for a field that is one line by nature: no line breaks, and no control characters to steer a terminal with. */
export function singleLine(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ");
}

/** A comment's own words, without control characters. Line breaks and tabs stay, so it reads the same in the panel. */
export function plainLines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, " ").replace(/(?![\n\t])\p{Cc}/gu, "");
}

/** One comment and its replies. It belongs to one branch and one page of the prototype. */
export interface CommentThread {
  id: string;
  /** The thread's number within its branch, counting from 1. It is what the pin shows. */
  n: number;
  /** Full branch name. A thread only ever shows on its own branch. */
  branch: string;
  /** The page's path, e.g. "/orders". */
  page: string;
  /** Safe view parameters, e.g. "?tab=2", or an empty string. */
  view: string;
  anchor: CommentAnchor;
  /** The clicks, outermost first, that reveal the element when it sits in a dialog or an expanded section. */
  opener?: CommentOpenerStep[];
  author: string;
  body: string;
  createdAt: string;
  resolved: boolean;
  replies: CommentReply[];
  /** True when the thread has something newer than the named reader last saw, written by someone else. Only set when a reader is named. */
  unread?: boolean;
}

/**
 * GET {apiBase}/comments?branch=<name>: every thread on that branch, oldest first.
 * The optional X-Switchboard-Reader header carries the percent-encoded display name. With it, each thread says whether it is unread for them.
 * There is no sign-in, so this is a convenience, not a record of who read what.
 */
export interface CommentsResponse {
  threads: CommentThread[];
}

/** POST {apiBase}/comments: one change. The answer is the branch's threads after it. */
export type CommentAction =
  | { type: "create"; branch: string; page: string; view: string; anchor: CommentAnchor; opener?: CommentOpenerStep[]; author: string; body: string }
  | { type: "reply"; id: string; author: string; body: string }
  | { type: "resolve"; id: string; resolved: boolean }
  | { type: "delete"; id: string }
  /** Mark a thread read (seen: true) or unread again (seen: false) for one reader. Allowed even when comments are off. */
  | { type: "seen"; id: string; reader: string; seen: boolean };

export interface CommentActionResponse {
  ok: true;
  threads: CommentThread[];
}

export const COMMENT_BODY_MAX = 4000;
export const COMMENT_AUTHOR_MAX = 60;

/** POST {apiBase}/branches/meta: change a branch's label or comments switch. */
export interface MetaUpdate {
  branch: string;
  status?: Status;
  comments?: boolean;
}

export interface MetaUpdateResponse {
  ok: true;
  branch: Branch;
}

/** POST {apiBase}/branches/create: make `lab/<name>` from another branch and deploy a preview of it. Local mode only. */
export interface CreateBranchRequest {
  /** The part after "lab/". */
  name: string;
  /** The branch to start from: "main" or a full `lab/...` name. Defaults to "main". */
  from?: string;
}

export interface CreateBranchResponse {
  ok: true;
  /** The new branch, in the "building" state. */
  branch: Branch;
}

/**
 * POST {apiBase}/branches/delete: remove a lab branch, its worktree and its local server. Local mode only.
 * Refused for main, for the branch serving the page, and for a branch with uncommitted changes.
 * The branch's commits stay reachable under refs/switchboard/deleted/<name>.
 */
export interface DeleteBranchRequest {
  /** Full name, e.g. "lab/my-idea". */
  branch: string;
}

export interface DeleteBranchResponse {
  ok: true;
}

/**
 * POST {apiBase}/branches/start: start the local server of a lab branch that has none running, giving it a
 * worktree first if it has none. Local mode with local servers only. The branch reads as "building" until its
 * server answers, then "ready" with its address.
 */
export interface StartBranchRequest {
  /** Full name, e.g. "lab/my-idea". */
  branch: string;
}

export interface StartBranchResponse {
  ok: true;
}

/**
 * POST {apiBase}/branches/stop: stop the local server Switchboard started for a lab branch. The branch, its working
 * copy and its comments stay; it reads as "Not started" and starts again when opened. Local mode with local servers only.
 */
export interface StopBranchRequest {
  /** Full name, e.g. "lab/my-idea". */
  branch: string;
}

export interface StopBranchResponse {
  ok: true;
}

/**
 * POST {apiBase}/branches/forget: takes a branch off the hosted list, for one whose deployment is gone. Its labels
 * and comments are kept, and it is listed again the next time it is opened.
 */
export interface ForgetBranchRequest {
  branch: string;
}

export interface ForgetBranchResponse {
  ok: true;
}

/** Rules for the part of a new branch name after "lab/". Returns a plain-English problem, or null when it's fine. */
export function validateBranchName(name: string): string | null {
  if (name.length < 2 || name.length > 40) return "Use 2 to 40 characters.";
  if (!/^[a-z]/.test(name)) return "Start with a lowercase letter.";
  if (!/^[a-z0-9-]+$/.test(name)) return "Use only lowercase letters, digits and hyphens.";
  if (name.endsWith("-")) return "Don't end with a hyphen.";
  if (name.includes("--")) return "No double hyphens.";
  return null;
}

/** Every error from the routes has this shape, with a plain-English message. */
export interface ErrorResponse {
  ok: false;
  error: string;
}
