// Small helpers for moving between branches: the address of this page on another branch, and the words for when
// a branch has no address to go to.
import { shareableView, type Branch } from "../contract.ts";
import { HANDOFF_PARAM, NAME_PARAM } from "./boot.ts";
import { readName } from "./comments.tsx";

/** Base URL without a trailing slash, so the page's own path can be appended. */
export function trimSlash(u: string): string {
  return u.replace(/\/+$/, "");
}

/** The page the visitor is on, to land on the same page in another branch. */
export function samePage(base: string, withClean: boolean, handoff?: string, enterVia?: string): string {
  let search = shareableView(location.search);
  let fragment = "";
  if (withClean && !new URLSearchParams(search).has("clean")) search = search ? `${search}&clean` : "?clean";
  // A branch switch carries the panel's state to the other origin; boot.ts there applies it and strips it.
  if (handoff) {
    search = `${search ? `${search}&` : "?"}${HANDOFF_PARAM}=${handoff}`;
    // Each branch is its own address, and the commenter's name is kept per address: it goes along, so it isn't asked again.
    const name = readName();
    if (name) fragment = `#${NAME_PARAM}=${encodeURIComponent(name)}`;
  }
  const page = location.pathname + search;
  // enterVia: go through the host's entry path (e.g. a sign-in) and let it continue to the page.
  return trimSlash(base) + (enterVia ? enterVia.replace("{path}", encodeURIComponent(page)) : page) + fragment;
}

/** Why a branch can't be opened: still deploying, never deployed (local mode), or no working deploy. */
export function noUrlMessage(b: Branch, localServers = false): string {
  if (b.deploy === "local") return `${b.name} isn't ${localServers ? "started" : "deployed"} yet${b.worktree ? `. It lives in ${b.worktree}` : ""}`;
  if (b.deploy === "building") return `${b.name} is still ${localServers ? "starting" : "deploying"}`;
  return `${b.name} has no working deployment yet`;
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
