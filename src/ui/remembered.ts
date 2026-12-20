// What the panel remembers between page loads in this browser: the last branch list (so the list is there before
// the first request answers), which groups were open and how far the list was scrolled, and whether Switchboard was
// hidden, shown as the pill alone, or shown with the panel open.
import type { Branch, BranchesResponse } from "../contract.ts";
import { BRANCHES_KEY, HIDDEN_KEY, UI_KEY } from "./boot.ts";

/** Last branch list for this apiBase, or null. A bad or old entry is ignored (the live fetch replaces it). */
export function readCache(apiBase: string): BranchesResponse | null {
  try {
    const raw = localStorage.getItem(BRANCHES_KEY + apiBase);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v === "object" && v !== null && Array.isArray((v as { branches?: unknown }).branches)) {
      const data = v as BranchesResponse;
      if (data.source === "local" || data.source === "mock") return data;
      localStorage.removeItem(BRANCHES_KEY + apiBase);
    }
  } catch (e) {
    console.warn("Switchboard: couldn't read the cached branch list.", e);
  }
  return null;
}

export function writeCache(apiBase: string, data: BranchesResponse): void {
  try {
    if (data.source === "local" || data.source === "mock") localStorage.setItem(BRANCHES_KEY + apiBase, JSON.stringify(data));
    else localStorage.removeItem(BRANCHES_KEY + apiBase);
  } catch (e) {
    console.warn("Switchboard: couldn't cache the branch list.", e);
  }
}

export interface UiState {
  other: boolean;
  arch: boolean;
  scroll: number;
  /** The section that was open, when it wasn't the branch list. A comparison is not remembered. */
  tab: "setup" | "comments" | null;
}

export function readUi(): UiState {
  const ui: UiState = { other: false, arch: false, scroll: 0, tab: null };
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(UI_KEY) ?? "null");
    if (typeof v === "object" && v !== null) {
      const o = v as Partial<UiState>;
      ui.other = o.other === true;
      ui.arch = o.arch === true;
      ui.scroll = typeof o.scroll === "number" && o.scroll > 0 ? o.scroll : 0;
      ui.tab = o.tab === "setup" || o.tab === "comments" ? o.tab : null;
    }
  } catch (e) {
    console.warn("Switchboard: couldn't read the remembered list state.", e);
  }
  return ui;
}

export function writeUi(patch: Partial<UiState>): void {
  try {
    sessionStorage.setItem(UI_KEY, JSON.stringify({ ...readUi(), ...patch }));
  } catch (e) {
    console.warn("Switchboard: couldn't remember the list state.", e);
  }
}

/** The host of a branch's deployment URL, for the pre-paint highlight (boot.ts matches it against location.host). */
export function rowHost(b: Branch): string | undefined {
  if (b.url === null) return undefined;
  try {
    return new URL(b.url).host;
  } catch {
    return undefined;
  }
}

/** The branch whose deployment URL is on this page's host: the same rule as the server's branchServingThisHost. */
export function branchOnThisHost(branches: Branch[]): string | null {
  const hit = branches.find((b) => {
    if (b.url === null) return false;
    try {
      return new URL(b.url).host === location.host;
    } catch {
      return false;
    }
  });
  return hit ? hit.name : null;
}

/** Saves what shows on the next page load: nothing (hidden), the pill alone, or the pill with the branch panel open. */
export function remember(shown: boolean, panelOpen: boolean): void {
  try {
    localStorage.setItem(HIDDEN_KEY, !shown ? "1" : panelOpen ? "0" : "2");
  } catch (e) {
    console.warn("Switchboard: couldn't remember the panel state.", e);
  }
}
