"use client";
// The pill on the left opens a 320px branch panel. Both render inside <div data-switchboard>,
// styled by the stylesheet <SwitchboardHead /> inlines in <head>, so the host app's CSS can't reach it.
// The shell is rendered on the server too (panel closed by default); boot.ts's pre-paint script and the
// attributes it sets on <html> decide what is visible, and the first client layout effect (before paint)
// brings in the remembered state: hidden/open, the cached branch list, scroll and collapsed groups.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { flushSync } from "react-dom";
import { shareableView, STATUS_LABEL, commentsDefault, validateBranchName, type Branch, type BranchesResponse, type MetaUpdate } from "../contract.ts";
import { fetchBranches, postCreate, postDelete, postForget, postMeta, postStart, postStop } from "./api.ts";
import {
  IconAlert,
  IconBranch,
  IconCaret,
  IconChat,
  IconColumns,
  IconClock,
  IconDots,
  IconLink,
  IconSearch,
  IconSliders,
  IconLock,
  IconOk,
  IconWarn,
  IconX,
  StatusIcon,
} from "./icons.tsx";
import { optionKeyLabel } from "./keys.ts";
import { startOpeners } from "./openers.ts";
import { DOCK_WIDTH, HIDDEN_KEY } from "./boot.ts";
import { buildTree, byNewest, flatRow, longTime, shortTime, type Row } from "./tree.ts";
import { Comments, CompareFrameComments, OPEN_THREAD_KEY, readName } from "./comments.tsx";
import { COMPARE_PARAM, Compare, followCompareStage, inCompareFrame, stageOrigin } from "./compare.tsx";
import { Menu, type MenuAction } from "./menu.tsx";
import { errText, noUrlMessage, samePage, trimSlash } from "./nav.ts";
import { branchOnThisHost, readCache, readUi, remember, rowHost, writeCache, writeUi } from "./remembered.ts";
import { Tooltips } from "./tooltips.tsx";
import { SetupSection } from "./setup-section.tsx";
import { SETUP_EVENT, readSetupSource, setupLink, valueOf, type Setup, type SetupSource } from "./setup.ts";

export interface SwitchboardProps {
  /** Where the routes live, e.g. "/switchboard/api". */
  apiBase: string;
  /** "owner/name", for the GitHub links. */
  githubRepo: string;
  /** Shown/copied by "Copy localhost command". */
  devCommand: string;
  /** The branch list read on the server, so the first paint (and the server HTML) already has the rows. */
  initial?: BranchesResponse | null;
  /**
   * Optional path on the target branch's site to enter through, with `{path}` standing for the page
   * being opened (path, query and hash, URL-encoded). For a host whose sign-in doesn't carry across
   * origins, e.g. "/app/api/sign-in?next={path}" signs in on arrival and continues to the page.
   * Used when switching, opening in a new tab and copying a branch link. Without it: the page itself.
   */
  enterVia?: string;
}

const POLL_MS = 30_000;
/** How long the pointer rests on a row before that branch's page is requested ahead of the click. */
const WARM_AFTER_MS = 80;
/** How often to re-read the list while a branch is deploying. */
const BUILD_POLL_MS = 5_000;
const TOAST_MS = 2800;
const MAX_TOASTS = 3;


// ---------- entry ----------

export function Switchboard(props: SwitchboardProps): ReactElement | null {
  return <Panel {...props} />;
}

// ---------- toasts ----------

interface Toast {
  id: number;
  msg: string;
  err: boolean;
  out: boolean;
}

// ---------- panel ----------



/** boot: the server render and hydration (open, empty, data-boot); ready: remembered state applied; clean: ?clean, render nothing. */
type Mode = "boot" | "ready" | "clean";

function Panel({ apiBase, githubRepo, devCommand, initial = null, enterVia }: SwitchboardProps): ReactElement | null {
  // The panel's root: it carries data-switchboard so every style scopes to it.
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The same element as state, for the comment pins that are drawn into it.
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setRootEl(el);
  }, []);
  const [mode, setMode] = useState<Mode>("boot");
  // True when this page is a frame of the compare view (see compare.tsx).
  const [framed, setFramed] = useState(false);
  /** The branch this page is on, read fresh: for a compare frame, which loads nothing else. */
  const findOwnBranch = useCallback(async (): Promise<Branch | null> => {
    const d = await fetchBranches(apiBase, readName() || undefined);
    const parent = stageOrigin();
    if (parent !== location.origin && !d.branches.some((branch) => branch.url && new URL(branch.url).origin === parent)) return null;
    const name = d.current ?? branchOnThisHost(d.branches);
    return name ? (d.branches.find((b) => b.name === name) ?? null) : null;
  }, [apiBase]);
  // open: Switchboard shows at all (⌥H). docked: the branch panel is open beside the pill.
  const [open, setOpenState] = useState(true);
  const [docked, setDockedState] = useState(false);
  const [query, setQuery] = useState("");
  const pillRef = useRef<HTMLButtonElement>(null);
  // Which section the panel shows. Setup exists only when the prototype handed over its controls (setup.ts).
  const [tab, setTab] = useState<"branches" | "setup" | "comments" | "compare">("branches");
  // The branch being compared with this page, or null. The stage stays up whichever section the panel shows.
  const [compareWith, setCompareWith] = useState<string | null>(null);
  // The left side of a comparison, when it isn't the branch this page is on.
  const [compareLeft, setCompareLeft] = useState<string | null>(null);
  // How the Option key is written here: ⌥, or Alt off a Mac. Set after the first render so it matches the server's.
  const [optKey, setOptKey] = useState("⌥");
  // Remember which section is open, for a reload and for the branch you switch to.
  useEffect(() => {
    if (mode === "ready") writeUi({ tab: tab === "setup" || tab === "comments" ? tab : null });
  }, [mode, tab]);
  // Set by ⌥C, cleared by the pill: whether the comments section opens straight into placing a comment.
  const [placeOnOpen, setPlaceOnOpen] = useState(false);
  // Counts ⌥C presses made while comparing, for the compare view to act on.
  const [placeSignal, setPlaceSignal] = useState(0);
  const [setupSrc, setSetupSrc] = useState<SetupSource | null>(null);
  const [setup, setSetup] = useState<Setup>({});
  const [data, setData] = useState<BranchesResponse | null>(initial);
  // True while `data` is the server's or the cached list: its `current` is another page's, so the highlight comes from location.host.
  const [fromCache, setFromCache] = useState(initial !== null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(initial === null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [archOpen, setArchOpen] = useState(false);
  // The row just clicked: shown selected at once, before the navigation starts.
  const [navigating, setNavigating] = useState<string | null>(null);
  // The branch whose local server was started from the list and that should open once it is ready.
  const goWhenReady = useRef<string | null>(null);
  const savedScroll = useRef<number | null>(null);
  const [menu, setMenu] = useState<{ name: string; anchor: HTMLElement } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // "New branch" form (local mode): null when closed. Opened from a row's menu; newFrom is that row's branch.
  const [newName, setNewName] = useState<string | null>(null);
  // The form opens with a suggested start ("parent-"); a name problem is only shown once the name has been typed in.
  const [newTyped, setNewTyped] = useState(false);
  const [newFrom, setNewFrom] = useState("main");
  // "Delete branch" confirmation (local mode): the branch waiting for a yes, or null.
  const [delName, setDelName] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const newInputRef = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => Date.now());

  // Remember which click opens which dialog from the moment the page is up, so a comment left inside one can reopen it.
  useEffect(() => startOpeners(), []);

  // Inside a frame of the compare view nothing is drawn, but scrolling and page changes are shared with the stage.
  useEffect(() => (inCompareFrame() ? followCompareStage() : undefined), []);

  // First client render (before paint): apply what the visitor left behind. Runs once per page load; the
  // set-state calls here are the point (the server render can't know any of it), so the rule is off for this block.
  /* eslint-disable react-hooks/set-state-in-effect */
  useLayoutEffect(() => {
    if (new URLSearchParams(location.search).has("clean") || inCompareFrame()) {
      setFramed(inCompareFrame());
      setMode("clean");
      return;
    }
    let hidden = false;
    let panelOpen = false;
    try {
      const v = localStorage.getItem(HIDDEN_KEY);
      hidden = v === "1";
      panelOpen = v === "0";
    } catch (e) {
      console.warn("Switchboard: couldn't read the remembered panel state.", e);
    }
    const ui = readUi();
    const cached = readCache(apiBase);
    // A comment opened from another page of this branch: land with the comments section showing.
    let toThread = false;
    try {
      toThread = !!sessionStorage.getItem(OPEN_THREAD_KEY);
    } catch {
      // Storage is blocked: open as usual.
    }
    setOpenState(toThread || !hidden);
    setDockedState(toThread || panelOpen);
    // A link to a comparison: `?compare=left..right`. Start it, then take the parameter out of the address bar.
    const shared = new URLSearchParams(location.search).get(COMPARE_PARAM)?.split("..");
    if (shared && shared.length === 2 && shared[0] && shared[1]) {
      setCompareLeft(shared[0]);
      setCompareWith(shared[1]);
      setOpenState(true);
      setDockedState(true);
      setTab("compare");
      // Later, not now: in development this effect runs twice, and the second run must still find the parameter.
      setTimeout(() => {
        const url = new URL(location.href);
        if (!url.searchParams.has(COMPARE_PARAM)) return;
        url.searchParams.delete(COMPARE_PARAM);
        history.replaceState(history.state, "", url.pathname + url.search + url.hash);
      }, 0);
    } else if (toThread) setTab("comments");
    else if (ui.tab && !shared) setTab(ui.tab);
    setOptKey(optionKeyLabel());
    setOtherOpen(ui.other);
    setArchOpen(ui.arch);
    savedScroll.current = ui.scroll;
    // The server's list is already showing; otherwise use this origin's last list.
    document.head.querySelector("style[data-switchboard-cur]")?.remove(); // boot.ts's host highlight; React takes over
    setNow(Date.now());
    if (cached && !initial) {
      setData(cached);
      setFromCache(true);
      setLoading(false);
    }
    setMode("ready");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `initial` is only the first render's value
  }, [apiBase]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const active = mode === "ready";

  const listRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef<BranchesResponse | null>(null);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  const currentRef = useRef<string | null>(null);
  const loadSeq = useRef(0);
  const pending = useRef(0);
  const toastId = useRef(0);

  // ----- toasts -----
  const dismissToast = useCallback((id: number) => {
    setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, out: true } : t)));
    setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), 160);
  }, []);
  const toast = useCallback(
    (msg: string, err = false) => {
      const id = ++toastId.current;
      setToasts((ts) => [...ts, { id, msg, err, out: false }].slice(-MAX_TOASTS));
      setTimeout(() => dismissToast(id), TOAST_MS);
    },
    [dismissToast],
  );

  // ----- data -----
  const load = useCallback(async () => {
    const id = ++loadSeq.current;
    try {
      const res = await fetchBranches(apiBase, readName() || undefined);
      // Ignore a stale answer, and don't overwrite a change that's still saving.
      if (id !== loadSeq.current || pending.current > 0) return;
      setData(res);
      setFromCache(false);
      setError(null);
    } catch (e) {
      if (id === loadSeq.current) setError(errText(e));
    } finally {
      if (id === loadSeq.current) setLoading(false);
    }
  }, [apiBase]);

  // On mount, whenever the panel opens or closes, and on window focus. load() only sets state after its
  // fetch resolves, never synchronously, so this is not the cascading-render case the rule warns about.
  useEffect(() => {
    if (!active) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [active, open, docked, load]);
  useEffect(() => {
    if (!active) return;
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, load]);
  // Remember the live list for the next page load (never the cached copy again).
  useEffect(() => {
    if (data && !fromCache) writeCache(apiBase, data);
  }, [apiBase, data, fromCache]);
  // The list is back from the cache or the fetch: put the scroll where the visitor left it, once.
  useLayoutEffect(() => {
    if (mode === "ready" && data && savedScroll.current !== null && listRef.current) {
      listRef.current.scrollTop = savedScroll.current;
      savedScroll.current = null;
    }
  }, [mode, data, otherOpen, archOpen]);
  // A back/forward restore from the page cache keeps old state: un-press the clicked row.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setNavigating(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  // Every 30 s while open and the tab is visible; the same tick refreshes the relative times.
  useEffect(() => {
    if (!active || !open) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [active, open, load]);

  // While any branch is deploying, re-read the list every 5 s (no tab-visibility gate: it's a short wait).
  const anyBuilding = !!data?.branches.some((b) => b.deploy === "building");
  useEffect(() => {
    if (!active || !anyBuilding) return;
    const t = setInterval(() => void load(), BUILD_POLL_MS);
    return () => clearInterval(t);
  }, [active, anyBuilding, load]);

  // ----- new branch (local mode) -----
  const closeNew = useCallback(() => {
    setNewName(null);
    setCreateError(null);
  }, []);
  const closeDelete = useCallback(() => {
    setDelName(null);
    setDelError(null);
  }, []);
  const submitDelete = useCallback(async () => {
    if (deleting || delName === null) return;
    setDeleting(true);
    setDelError(null);
    try {
      await postDelete(apiBase, delName);
      closeDelete();
      toast(`${delName} deleted`);
      void load();
    } catch (e) {
      setDelError(errText(e));
    } finally {
      setDeleting(false);
    }
  }, [apiBase, closeDelete, delName, deleting, load, toast]);
  const localServers = data?.localServers === true;
  const canStart = data?.canStart === true;
  const submitNew = useCallback(async () => {
    const name = (newName ?? "").trim();
    if (creating || validateBranchName(name) !== null) return;
    setCreating(true);
    setCreateError(null);
    try {
      const made = await postCreate(apiBase, name, newFrom);
      closeNew();
      toast(`${made.name} created. ${localServers ? "Starting its local server…" : "Deploying a preview…"}`);
      void load();
    } catch (e) {
      setCreateError(errText(e));
    } finally {
      setCreating(false);
    }
  }, [apiBase, closeNew, creating, load, localServers, newFrom, newName, toast]);
  // Focus the field when the form opens (and again after a failed submit re-enables it).
  const formOpen = newName !== null;
  useEffect(() => {
    const el = newInputRef.current;
    if (!formOpen || creating || !el) return;
    el.focus();
    // The field may open with the parent's name already in it: put the caret after that.
    el.setSelectionRange(el.value.length, el.value.length);
  }, [formOpen, creating, newFrom]);

  /** Optimistic change of status/comments: apply now, confirm with the server, roll back and toast on failure. */
  const change = useCallback(
    async (name: string, patch: Pick<MetaUpdate, "status" | "comments">, okMsg: string) => {
      const before = dataRef.current?.branches.find((b) => b.name === name);
      if (!before) return;
      const apply = (p: Partial<Branch>) =>
        setData((d) => (d ? { ...d, branches: d.branches.map((b) => (b.name === name ? { ...b, ...p } : b)) } : d));
      const undo: Partial<Branch> = {};
      if (patch.status !== undefined) undo.status = before.status;
      if (patch.comments !== undefined) undo.comments = before.comments;
      if (patch.status !== undefined && patch.comments === undefined) {
        // A new status puts comments back on the status rule, as the server does.
        undo.comments = before.comments;
        apply({ ...patch, comments: commentsDefault(patch.status) });
      } else apply(patch);
      pending.current++;
      try {
        const saved = await postMeta(apiBase, { branch: name, ...patch });
        setData((d) => (d ? { ...d, branches: d.branches.map((b) => (b.name === name ? saved : b)) } : d));
        toast(okMsg);
      } catch (e) {
        apply(undo);
        toast(errText(e), true);
      } finally {
        pending.current--;
      }
    },
    [apiBase, toast],
  );

  // ----- open / hide -----
  /** ⌥H: show or hide all of Switchboard (the pill and the panel). */
  const setOpen = useCallback(
    (v: boolean) => {
      setOpenState(v);
      remember(v, docked);
      if (!v) {
        setMenu(null);
        if (rootRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      }
    },
    [docked],
  );
  /** The pill's Branches button: open or close the branch panel. */
  const setDocked = useCallback((v: boolean) => {
    setDockedState(v);
    remember(true, v);
    if (v) {
      // Move focus to the current row (or the first) once the slide starts.
      setTimeout(() => {
        const rows = listRef.current?.querySelectorAll<HTMLElement>(".sb-row");
        (listRef.current?.querySelector<HTMLElement>(".sb-row[data-cur]") ?? rows?.[0])?.focus();
      }, 60);
    } else {
      setMenu(null);
      setQuery("");
    }
  }, []);

  // Keep the host's room for the panel in sync: html[data-switchboard-dock] and --switchboard-dock.
  // boot.ts already set them before the first paint; this follows later changes (⌥H, the ✕ button).
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    if (open) delete root.dataset.switchboardOff;
    else root.dataset.switchboardOff = "hidden";
    if (open && docked) root.dataset.switchboardDock = "open";
    else delete root.dataset.switchboardDock;
    root.style.setProperty("--switchboard-dock", open && docked ? DOCK_WIDTH : "0px");
    return () => {
      delete root.dataset.switchboardDock;
      root.style.removeProperty("--switchboard-dock");
    };
  }, [active, open, docked]);

  // ----- setup: the prototype's own controls -----
  const syncSetup = useCallback(() => {
    const src = readSetupSource();
    setSetupSrc(src);
    setSetup(src ? { ...src.get() } : {});
  }, []);
  useEffect(() => {
    if (!active) return;
    // Reading what the prototype registered is the point of this effect; it runs once and then on the prototype's event.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    syncSetup();
    window.addEventListener(SETUP_EVENT, syncSetup);
    return () => window.removeEventListener(SETUP_EVENT, syncSetup);
  }, [active, syncSetup]);

  /** A pill button: open the panel on that section, or close the panel when it already shows it. */
  // Opening a section by hand moves the keyboard into it (the branch list does this itself, onto the current
  // branch). Not on load, and not when ⌥C is about to place a comment: then the keyboard belongs on the page.
  const wantSectionFocus = useRef(false);
  useEffect(() => {
    if (!wantSectionFocus.current || !docked || tab === "branches") return;
    wantSectionFocus.current = false;
    const t = setTimeout(() => {
      const panel = rootRef.current?.querySelector<HTMLElement>(".sb-panel");
      if (!panel || panel.contains(document.activeElement)) return;
      const items = [...panel.querySelectorAll<HTMLElement>("button:not([disabled]), input, select, textarea")];
      items.find((el) => el.offsetParent !== null && !el.classList.contains("sb-close"))?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [tab, docked]);

  const openSection = (s: "branches" | "setup" | "comments" | "compare"): void => {
    if (docked && tab === s) return setDocked(false);
    wantSectionFocus.current = true;
    setPlaceOnOpen(false);
    setTab(s);
    if (!docked) setDocked(true);
  };

  // ----- navigation + actions -----
  const goTo = useCallback(
    (b: Branch) => {
      if (b.name === currentRef.current || navigating) return;
      if (!b.url) {
        if (canStart && b.deploy === "local") {
          // No server is running for this branch: start one, and go there once it answers (see the effect below).
          goWhenReady.current = b.name;
          toast(`Starting ${b.name}. You'll go there when it's ready.`);
          postStart(apiBase, b.name)
            .then(() => load())
            .catch((e: unknown) => {
              goWhenReady.current = null;
              toast(errText(e));
            });
          return;
        }
        toast(noUrlMessage(b, localServers));
        return;
      }
      const list = listRef.current;
      const page = samePage(b.url, false, `${!open ? 1 : docked ? 0 : 2}.${Math.round(list?.scrollTop ?? 0)}.${otherOpen ? 1 : 0}.${archOpen ? 1 : 0}.${tab === "setup" ? "s" : tab === "comments" ? "c" : "b"}`, enterVia);
      // Take the setup along, every control spelled out, so the same situation shows on the branch you land on.
      const src = readSetupSource();
      const url = src ? setupLink(src, page, true) : page;
      // Mark the pressed row, then leave at once. The browser paints it while the next page is on its way.
      flushSync(() => setNavigating(b.name));
      location.assign(url);
    },
    [toast, navigating, open, docked, otherOpen, archOpen, tab, enterVia, canStart, localServers, apiBase, load],
  );

  // A branch started from the list: open it as soon as its server answers, or say that it didn't start.
  useEffect(() => {
    const want = goWhenReady.current;
    if (!want || !data) return;
    const b = data.branches.find((x) => x.name === want);
    if (!b || b.deploy === "broken") {
      goWhenReady.current = null;
      if (b) toast(`${b.name} didn't start. Its log is in the repo's .git/switchboard-logs folder.`);
    } else if (b.url && b.deploy === "ready") {
      goWhenReady.current = null;
      // goTo paints the pressed row at once, which React can't do from inside an effect: leave on the next task.
      setTimeout(() => goTo(b), 0);
    }
  }, [data, goTo, toast]);

  // ----- warm-up: opening a branch is a full page load on another address, so start that address working early -----
  const warmed = useRef(new Set<string>());
  const warmTimer = useRef<number | null>(null);
  const warm = useCallback(
    (b: Branch) => {
      if (!b.url || b.name === currentRef.current || warmed.current.has(b.name)) return;
      // An entry path (a sign-in, say) may do more than show a page, so it is never requested ahead of a click.
      if (enterVia) return;
      if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
      warmed.current.add(b.name);
      // Best effort and never read: it only gets the other server to build this page before the click.
      // A failure changes nothing here; opening the branch reports whatever is wrong with it.
      fetch(samePage(b.url, false), { mode: "no-cors", credentials: "include", cache: "no-store" }).catch(() => {
        warmed.current.delete(b.name);
      });
    },
    [enterVia],
  );
  const cancelWarm = useCallback(() => {
    if (warmTimer.current !== null) window.clearTimeout(warmTimer.current);
    warmTimer.current = null;
  }, []);
  /** Resting the pointer on a row for a moment warms that branch; passing over rows does nothing. */
  const onListPointerOver = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const name = (e.target as HTMLElement).closest<HTMLElement>(".sb-row")?.dataset.b;
      cancelWarm();
      const b = name ? data?.branches.find((x) => x.name === name) : undefined;
      if (b) warmTimer.current = window.setTimeout(() => warm(b), WARM_AFTER_MS);
    },
    [cancelWarm, data, warm],
  );
  useEffect(() => cancelWarm, [cancelWarm]);

  const copy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast(`${label} copied`);
      } catch (e) {
        // Fallback for pages where the async clipboard is blocked.
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
          ok = document.execCommand("copy");
        } catch {
          ok = false;
        }
        ta.remove();
        if (ok) toast(`${label} copied`);
        else toast(`Couldn't copy ${label.toLowerCase()}: ${errText(e)}`, true);
      }
    },
    [toast],
  );

  const runAction = useCallback(
    (b: Branch, a: MenuAction) => {
      const noUrl = () => toast(noUrlMessage(b));
      switch (a.type) {
        case "status":
          if (b.status !== a.status) void change(b.name, { status: a.status }, `${b.name} is now ${STATUS_LABEL[a.status]}`);
          break;
        case "direct":
          if (b.url) window.open(samePage(b.url, true, undefined, enterVia), "_blank", "noopener");
          else noUrl();
          break;
        case "github":
          window.open(
            `https://github.com/${githubRepo}/tree/${b.name.split("/").map(encodeURIComponent).join("/")}`,
            "_blank",
            "noopener",
          );
          break;
        case "inspect":
          if (b.inspect) window.open(b.inspect, "_blank", "noopener");
          break;
        case "vercel":
          if (b.url) window.open(b.url, "_blank", "noopener");
          else noUrl();
          break;
        case "link":
          if (b.url) void copy(samePage(b.url, false, undefined, enterVia), "Link");
          else noUrl();
          break;
        case "cmd":
          void copy(devCommand, "Localhost command");
          break;
        case "branch":
          // A branch off a lab branch starts with that branch's name, which also nests it under it in the list.
          setNewFrom(b.name);
          setNewTyped(false);
          setNewName(b.group === "lab" ? `${b.name.slice(4)}-` : "");
          setCreateError(null);
          setDelName(null);
          break;
        case "compare":
          if (b.name === currentRef.current) toast("You're on this branch. Pick another one to compare with.");
          else if (!b.url) noUrl();
          else {
            setCompareWith(b.name);
            setPlaceOnOpen(false);
            setTab("compare");
            setDocked(true);
          }
          break;
        case "stop":
          postStop(apiBase, b.name)
            .then(() => {
              toast(`${b.name} stopped. It starts again when you open it.`);
              return load();
            })
            .catch((e: unknown) => toast(errText(e), true));
          break;
        case "forget":
          postForget(apiBase, b.name)
            .then(() => {
              toast(`${b.name} is off the list. Opening it again adds it back.`);
              return load();
            })
            .catch((e: unknown) => toast(errText(e), true));
          break;
        case "delete":
          setDelName(b.name);
          setDelError(null);
          setNewName(null);
          break;
      }
    },
    [change, copy, devCommand, githubRepo, toast, enterVia, setDocked, apiBase, load],
  );

  // ----- menu open/close -----
  const closeMenu = useCallback(() => {
    // Hand focus back to the row the menu came from.
    menu?.anchor.closest<HTMLElement>(".sb-row")?.focus();
    setMenu(null);
  }, [menu]);
  const menuBranch = menu ? data?.branches.find((b) => b.name === menu.name) : undefined;

  // ----- global keys: ⌥H hides, ⌥B ⌥S ⌥C open sections, Esc closes the menu, then the panel -----
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inField = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      // Option keys type glyphs on a Mac, so match the physical key. All of them are ignored inside text fields.
      const option = e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
      if (option && e.code === "KeyH") {
        // ⌥H hides and shows all of Switchboard, the pill included.
        if (inField) return;
        e.preventDefault();
        setOpen(!open);
        return;
      }
      if (option && (e.code === "KeyB" || (e.code === "KeyS" && setupSrc))) {
        // ⌥B opens and closes the branch list, ⌥S the prototype's configuration (when it has one),
        // showing Switchboard first if it was hidden.
        if (inField) return;
        e.preventDefault();
        const section = e.code === "KeyB" ? "branches" : "setup";
        if (open && docked && tab === section) setDocked(false);
        else {
          if (!open) setOpen(true);
          wantSectionFocus.current = true;
          setPlaceOnOpen(false);
          setTab(section);
          setDocked(true);
        }
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyC") {
        // ⌥C leaves a comment: it opens the comments section ready to place one, showing Switchboard first if it
        // was hidden. With the section already open, the section's own ⌥C handler starts and stops placing.
        // While comparing, the comment goes to whichever side is clicked: the compare view takes it from here.
        if (inField || (open && docked && tab === "comments" && !compareWith)) return;
        e.preventDefault();
        if (!open) setOpen(true);
        if (compareWith) setPlaceSignal((n) => n + 1);
        setPlaceOnOpen(true);
        setTab("comments");
        setDocked(true);
        return;
      }
      if (e.key === "Escape") {
        if (menu) {
          e.preventDefault();
          closeMenu();
        } else if (open && docked && rootRef.current?.contains(document.activeElement)) {
          // Esc closes the branch panel and hands focus back to the pill; ⌥H is what hides Switchboard.
          e.preventDefault();
          setDocked(false);
          pillRef.current?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, open, docked, tab, menu, setupSrc, compareWith, setOpen, setDocked, closeMenu]);

  // A press outside the menu closes it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.anchor.contains(target) && !rootRef.current?.querySelector(".sb-menu")?.contains(target)) setMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [menu]);

  // ----- derived lists -----
  // This page's branch: the fetched answer; until it arrives, the cached branch whose URL is on this host.
  const current = mode === "boot" ? null : data ? (fromCache ? branchOnThisHost(data.branches) : (data.current ?? branchOnThisHost(data.branches))) : null;
  // Set when this page is an older deployment of its branch (the hosted list): where the newer one is.
  const newer = !fromCache && data?.newer ? data.newer : null;
  useEffect(() => {
    currentRef.current = current;
  }, [current]);
  // While a click is navigating, that row takes the highlight.
  const shownCurrent = navigating ?? current;
  // A search shows every matching branch as one flat list, full names, newest first.
  const q = query.trim().toLowerCase();
  const foundRows = useMemo(
    () => (q ? byNewest((data?.branches ?? []).filter((b) => b.name.toLowerCase().includes(q))).map(flatRow) : null),
    [data, q],
  );
  const { mainRows, labRows, otherRows, archivedRows } = useMemo(() => {
    const all = data?.branches ?? [];
    const live = (b: Branch) => b.status !== "archived";
    const asRow = flatRow;
    return {
      mainRows: all.filter((b) => b.group === "main").map(asRow),
      labRows: buildTree(all.filter((b) => b.group === "lab" && live(b))),
      otherRows: buildTree(all.filter((b) => b.group === "other" && live(b))),
      archivedRows: byNewest(all.filter((b) => b.group !== "main" && b.status === "archived")).map(asRow),
    };
  }, [data]);
  // Roving tabindex: the current row, else the first row.
  const focusName = useMemo(() => {
    const visible = (
      foundRows ?? [...mainRows, ...labRows, ...(otherOpen ? otherRows : []), ...(archOpen ? archivedRows : [])]
    ).map((r) => r.branch.name);
    return current && visible.includes(current) ? current : (visible[0] ?? null);
  }, [foundRows, mainRows, labRows, otherRows, archivedRows, otherOpen, archOpen, current]);

  // ----- panel events (delegated) -----
  const findBranch = (name: string | undefined): Branch | undefined => data?.branches.find((b) => b.name === name);
  const openMenuFor = (rowEl: HTMLElement): void => {
    const anchor = rowEl.querySelector<HTMLElement>(".sb-more");
    const name = rowEl.dataset.b;
    if (!anchor || !name) return;
    setMenu((m) => (m && m.anchor === anchor ? null : { name, anchor }));
  };

  const onListClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-other]")) {
      writeUi({ other: !otherOpen });
      return setOtherOpen(!otherOpen);
    }
    if (t.closest("[data-arch]")) {
      writeUi({ arch: !archOpen });
      return setArchOpen(!archOpen);
    }
    const row = t.closest<HTMLElement>(".sb-row");
    if (!row) return;
    if (t.closest(".sb-more")) return openMenuFor(row);
    const b = findBranch(row.dataset.b);
    if (b) goTo(b);
  };
  const onListContextMenu = (e: ReactMouseEvent<HTMLDivElement>): void => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".sb-row");
    if (!row) return;
    e.preventDefault();
    openMenuFor(row);
  };
  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>(".sb-row") ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!rows.length) return;
      e.preventDefault();
      e.stopPropagation();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (e.key === "Enter" && i >= 0) {
      e.preventDefault();
      const b = findBranch(rows[i]?.dataset.b);
      if (b) goTo(b);
    } else if ((e.key === "ArrowRight" || e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && i >= 0) {
      e.preventDefault();
      e.stopPropagation();
      const row = rows[i];
      if (row) openMenuFor(row);
    }
  };

  // ----- render -----
  const rowEl = ({ branch: b, depth, guides, label }: Row): ReactElement => {
    const isCur = b.name === shownCurrent;
    const isMain = b.group === "main";
    const statusText = isMain ? "main is locked" : b.status ? STATUS_LABEL[b.status] : "No status";
    return (
      <div className="sb-node" key={b.name}>
        {guides.map((g, i) => (
          <span key={i} className={`sb-g sb-g-${g}`} aria-hidden="true" />
        ))}
        <div
          className="sb-row"
          role="treeitem"
          aria-level={depth + 1}
          tabIndex={focusName === b.name ? 0 : -1}
          data-b={b.name}
          data-tip={b.name}
          data-tip-trunc={label === b.name ? "" : undefined}
          data-cur={isCur ? "" : undefined}
          data-host={rowHost(b)}
          data-go={navigating === b.name ? "" : undefined}
          data-local={b.deploy === "local" ? "" : undefined}
          aria-current={isCur ? "true" : undefined}
          aria-selected={isCur}
        >
          <span className="sb-top">
            <span
              className="sb-ic"
              data-tip={`${statusText} · last edited ${longTime(b.updatedAt, now)}`}
              aria-label={isMain ? "Locked" : statusText}
              role="img"
            >
              {isMain ? <IconLock /> : <StatusIcon status={b.status} />}
            </span>
            <span className="sb-nm">{label}</span>
            {b.openComments ? (
              <span
                className="sb-cc"
                role="img"
                aria-label={`${b.openComments === 1 ? "1 open comment" : `${b.openComments} open comments`}${b.unreadComments ? `, ${b.unreadComments} new for you` : ""}`}
                data-new={b.unreadComments ? "" : undefined}
                data-tip={`${b.openComments === 1 ? "1 open comment" : `${b.openComments} open comments`}${b.unreadComments ? `, ${b.unreadComments} new for you` : ""}`}
              >
                <IconChat />
                {b.openComments}
              </span>
            ) : null}
            <span className="sb-when" suppressHydrationWarning>
              {shortTime(b.updatedAt, now)}
            </span>
            <button
              className="sb-more"
              tabIndex={-1}
              aria-label={`Actions for ${b.name}`}
              aria-haspopup="menu"
              aria-expanded={menu?.name === b.name}
              data-tip="Actions"
            >
              <IconDots />
            </button>
          </span>
          {/* The second line appears only when there is a fact to report about the branch's build. */}
          {b.deploy === "building" ? (
            <span className="sb-chips">
              <span className="sb-chip">
                <IconClock />
                {localServers ? "Starting" : "Deploying"}
              </span>
            </span>
          ) : b.deploy === "broken" ? (
            <span className="sb-chips">
              <span className="sb-chip sb-bad">
                <IconWarn />
                Build failed
              </span>
            </span>
          ) : b.deploy === "local" ? (
            <span className="sb-chips">
              <span className="sb-chip" data-tip={canStart ? "Click the branch to start its local server" : (b.worktree ?? "Only on this computer")}>
                {canStart ? "Not started" : "Not deployed"}
              </span>
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  const section = (flag: "data-other" | "data-arch", label: string, rows: Row[], expanded: boolean): ReactElement | null => {
    if (!rows.length) return null;
    const attr = { [flag]: "" };
    return (
      <>
        <button className="sb-sec" aria-expanded={expanded} {...attr}>
          <span className="sb-car">
            <IconCaret />
          </span>
          {label} <span className="sb-n">{rows.length}</span>
        </button>
        {expanded ? rows.map(rowEl) : null}
      </>
    );
  };

  /** The inline "New branch" form: fixed "lab/" prefix, name field, Create and Cancel. */
  const newForm = (): ReactElement => {
    const name = (newName ?? "").trim();
    const problem = name === "" ? null : validateBranchName(name);
    const msg = createError ?? (newTyped ? problem : null);
    return (
      <form
        className="sb-new"
        aria-label="New branch"
        onSubmit={(e) => {
          e.preventDefault();
          void submitNew();
        }}
        onKeyDown={(e) => {
          // Keep keys inside the form: the panel's own handlers (row arrows, Esc hides the panel) must not see them.
          e.stopPropagation();
          if (e.key === "Escape" && !creating) {
            e.preventDefault();
            closeNew();
          }
        }}
      >
        <div className="sb-new-from">
          New branch from <b>{newFrom}</b>
        </div>
        <div className="sb-new-row">
          <span aria-hidden="true">lab/</span>
          <input
            ref={newInputRef}
            type="text"
            value={newName ?? ""}
            placeholder="branch-name"
            aria-label="Branch name, after lab/"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={creating}
            onChange={(e) => {
              setNewName(e.target.value);
              setNewTyped(true);
              setCreateError(null);
            }}
          />
        </div>
        {msg || creating ? (
          <div className={`sb-new-msg${msg ? " sb-bad" : ""}`} role={msg ? "alert" : "status"}>
            {msg ?? "Creating the branch…"}
          </div>
        ) : null}
        <div className="sb-new-act">
          <button className="sb-btn" type="button" disabled={creating} onClick={closeNew}>
            Cancel
          </button>
          <button className="sb-btn sb-primary" type="submit" disabled={creating || name === "" || problem !== null}>
            Create
          </button>
        </div>
      </form>
    );
  };

  /** The inline "Delete branch" confirmation: what goes, what stays, Delete and Cancel. */
  const deleteForm = (): ReactElement => (
    <form
      className="sb-new"
      aria-label="Delete branch"
      onSubmit={(e) => {
        e.preventDefault();
        void submitDelete();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !deleting) {
          e.preventDefault();
          closeDelete();
        }
      }}
    >
      <div className="sb-new-from">
        Delete <b>{delName}</b>?
      </div>
      <div className="sb-new-msg">
        Its copy on this computer{localServers ? " and its local server are" : " is"} removed. Its commits are kept in git and can be restored.
      </div>
      {delError || deleting ? (
        <div className={`sb-new-msg${delError ? " sb-bad" : ""}`} role={delError ? "alert" : "status"}>
          {delError ?? "Deleting the branch…"}
        </div>
      ) : null}
      <div className="sb-new-act">
        <button className="sb-btn" type="button" disabled={deleting} onClick={closeDelete} autoFocus>
          Cancel
        </button>
        <button className="sb-btn sb-del" type="submit" disabled={deleting}>
          Delete
        </button>
      </div>
    </form>
  );

  const showSkeleton = loading && !data;

  // ----- compare -----
  /** A page's address (this page unless `path` is given) on another origin. Compare adds each side's configuration. */
  const pageOn = useCallback(
    (base: string, path?: string): string => {
      const target = new URL(path ?? location.href, location.origin);
      const page = target.pathname + shareableView(target.search);
      if (enterVia && base !== location.origin) return trimSlash(base) + enterVia.replace("{path}", encodeURIComponent(page));
      return trimSlash(base) + page;
    },
    [enterVia],
  );
  /** A link to exactly this view: the branch, the page, the configuration and, while comparing, the two branches. */
  const viewLink = (): string => {
    const address = location.origin + location.pathname + shareableView(location.search);
    const link = setupSrc ? setupLink(setupSrc, address, true) : address;
    const left = compareLeft ?? current;
    if (!compareWith || !left) return link;
    const url = new URL(link);
    url.searchParams.set(COMPARE_PARAM, `${left}..${compareWith}`);
    return url.toString();
  };

  // ----- comments -----
  // Comments belong to this page's branch, and are on or off per branch (the status rule, or the menu's switch).
  const currentBranch = current ? (data?.branches.find((b) => b.name === current) ?? null) : null;
  const commentsOff = currentBranch !== null && !currentBranch.comments;
  const showCommentsTab = open && docked && tab === "comments";

  // ----- setup tab -----
  const showSetup = open && docked && tab === "setup" && setupSrc !== null;
  // Any section other than the branch list.
  const showCompareTab = open && docked && tab === "compare";
  const showAlt = showSetup || showCommentsTab || showCompareTab;
  const setupChanged = setupSrc !== null && setupSrc.controls.some((c) => valueOf(c, setup) !== c.default);
  // A frame of the compare view draws no pill or panel, only its own branch's comments.
  if (mode === "clean") return framed ? <CompareFrameComments apiBase={apiBase} findBranch={findOwnBranch} /> : null;

  return (
    <div data-switchboard="" ref={setRoot}>
      {/* The pill is all that shows until its Branches button opens the panel. boot.ts's html attributes place and hide it before React runs. */}
      <div className="sb-pill" role="toolbar" aria-orientation="vertical" aria-label="Switchboard">
        <button
          ref={pillRef}
          type="button"
          className="sb-pill-b"
          aria-label="Branches"
          aria-expanded={open && docked && !showAlt}
          data-on={open && docked && !showAlt ? "" : undefined}
          data-tip="Branches"
          data-kbd="⌥ B"
          onClick={() => openSection("branches")}
        >
          <IconBranch />
        </button>
        <button
          type="button"
          className="sb-pill-b"
          aria-label={commentsOff ? "Comments, off on this branch" : "Comments"}
          aria-expanded={showCommentsTab}
          data-on={showCommentsTab ? "" : undefined}
          data-dim={commentsOff ? "" : undefined}
          data-tip={commentsOff ? "Comments are off here" : "Comments"}
          data-kbd="⌥ C"
          onClick={() => openSection("comments")}
        >
          <IconChat />
          {currentBranch?.unreadComments ? <i className="sb-pill-dot" aria-hidden="true" /> : null}
        </button>
        <button
          type="button"
          className="sb-pill-b"
          aria-label={compareWith ? `Compare, comparing with ${compareWith}` : "Compare"}
          aria-expanded={showCompareTab}
          data-on={showCompareTab ? "" : undefined}
          data-tip="Compare with another branch"
          onClick={() => openSection("compare")}
        >
          <IconColumns />
          {compareWith ? <i className="sb-pill-dot" aria-hidden="true" /> : null}
        </button>
        {setupSrc ? (
          <button
            type="button"
            className="sb-pill-b"
            aria-label={setupChanged ? "Prototype configuration, changed from the default" : "Prototype configuration"}
            aria-expanded={showSetup}
            data-on={showSetup ? "" : undefined}
            data-tip="Prototype configuration"
            data-kbd="⌥ S"
            onClick={() => openSection("setup")}
          >
            <IconSliders />
            {setupChanged ? <i className="sb-pill-dot" aria-hidden="true" /> : null}
          </button>
        ) : null}
        <span className="sb-pill-sep" aria-hidden="true" />
        {/* The address bar alone doesn't say which setup is showing, so this link spells it out: same branch, same page, same situation. */}
        <button
          type="button"
          className="sb-pill-b"
          aria-label="Copy a link to exactly this view"
          data-tip={compareWith ? "Copy a link to this comparison" : setupSrc ? "Copy a link to this view: branch, page and setup" : "Copy a link to this page on this branch"}
          onClick={() => void copy(viewLink(), compareWith ? "Link to this comparison" : "Link")}
        >
          <IconLink />
        </button>
      </div>
      <aside
        className="sb-panel"
        data-open={open && docked}
        data-boot={mode === "boot" ? "" : undefined}
        aria-label="Switchboard branches"
        onKeyDown={onPanelKeyDown}
      >
        <div className="sb-head">
          {/* The tags sit beside the heading, not inside it: a screen reader reads the heading as "Branches". */}
          <div className="sb-head-t" hidden={showAlt}>
            <h2>Branches</h2>
            {/* Always rendered; CSS shows it when boot.ts marked <html> as localhost (no hydration mismatch). */}
            <span className="sb-tag sb-local">
              <i aria-hidden="true" />
              Local
            </span>
            {data?.source === "mock" ? <span className="sb-tag sb-mock">Mock data</span> : null}
          </div>
          {showSetup ? <h2>Prototype configuration</h2> : null}
          {showCommentsTab ? <h2>Comments</h2> : null}
          {showCompareTab ? <h2>Compare</h2> : null}
          <button className="sb-close" type="button" aria-label="Close the panel" data-tip="Close" onClick={() => setDocked(false)}>
            <IconX />
          </button>
        </div>
        {showSetup && setupSrc ? (
          <SetupSection src={setupSrc} setup={setup} changed={setupChanged} onChanged={syncSetup} onReset={() => toast("Setup back to the default")} />
        ) : null}
        {/* While comparing, the Comments section belongs to the two sides (see Compare); otherwise to this page. */}
        {showCommentsTab && !(open && compareWith) ? (
          <Comments
            apiBase={apiBase}
            branch={fromCache ? null : currentBranch}
            layer={rootEl}
            now={now}
            toast={toast}
            copy={copy}
            placeOnOpen={placeOnOpen}
            onSeen={() => void load()}
            onToggle={(on) => currentBranch && void change(currentBranch.name, { comments: on }, `Comments ${on ? "on" : "off"} for ${currentBranch.name}`)}
          />
        ) : null}
        <Compare
          branches={data?.branches ?? []}
          current={current}
          other={open ? compareWith : null}
          onOther={setCompareWith}
          leftPick={compareLeft}
          onLeft={setCompareLeft}
          setupSrc={setupSrc}
          canStart={canStart}
          onStart={(name) => {
            toast(`Starting ${name}.`);
            postStart(apiBase, name)
              .then(() => load())
              .catch((e: unknown) => toast(errText(e), true));
          }}
          now={now}
          copy={copy}
          placeSignal={placeSignal}
          showSection={showCompareTab}
          showComments={showCommentsTab}
          layer={rootEl}
          pageOn={pageOn}
        />
        <label className="sb-search" hidden={showAlt}>
          <IconSearch />
          <input
            type="text"
            value={query}
            placeholder="Search branches"
            aria-label="Search branches"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Esc clears a search first; with nothing typed it falls through and closes the panel.
              if (e.key === "Escape" && query !== "") {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
        </label>
        <div
          ref={listRef}
          className="sb-scroll"
          hidden={showAlt}
          role="tree"
          aria-label="Branches"
          onClick={onListClick}
          onContextMenu={onListContextMenu}
          onPointerOver={onListPointerOver}
          onPointerLeave={cancelWarm}
          onScroll={(e) => writeUi({ scroll: e.currentTarget.scrollTop })}
        >
          {newer ? (
            <div className="sb-error sb-older" role="status">
              <span className="sb-ic" aria-hidden="true">
                <IconClock />
              </span>
              <span className="sb-msg">This is an older version of {current ?? "this branch"}.</span>
              <button className="sb-btn" type="button" onClick={() => location.assign(samePage(newer, false, "0.0.0.0.b", enterVia))}>
                Open the newest
              </button>
            </div>
          ) : null}
          {error ? (
            <div className="sb-error" role="alert">
              <span className="sb-ic" aria-hidden="true">
                <IconWarn />
              </span>
              <span className="sb-msg">{error}</span>
              <button className="sb-btn" type="button" onClick={() => void load()}>
                Retry
              </button>
            </div>
          ) : null}
          {showSkeleton ? (
            <div aria-busy="true" aria-label="Loading branches">
              {[0, 1, 2].map((i) => (
                <div className="sb-skel" key={i}>
                  <i />
                  <i />
                  <i />
                </div>
              ))}
            </div>
          ) : null}
          {data && data.canCreate && newName !== null ? newForm() : null}
          {data && data.canDelete && delName !== null ? deleteForm() : null}
          {data && foundRows ? (
            foundRows.length ? (
              foundRows.map(rowEl)
            ) : (
              <div className="sb-empty">
                <b>No branch matches</b>
                Nothing in this prototype is named like “{query.trim()}”.
              </div>
            )
          ) : data ? (
            <>
              {mainRows.map(rowEl)}
              <div className="sb-gap" />
              {labRows.length ? (
                labRows.map(rowEl)
              ) : (
                <div className="sb-empty">
                  <span className="sb-e-ic">
                    <IconBranch />
                  </span>
                  <b>No lab branches yet</b>
                  {data?.canCreate ? "Make one from main: open its ⋯ menu and pick New branch from here." : "Branches you push as lab/… show up here."}
                </div>
              )}
              {section("data-other", "Other", otherRows, otherOpen)}
              {section("data-arch", "Archived", archivedRows, archOpen)}
            </>
          ) : null}
        </div>
        {/* The panel has no show or hide button: the shortcut is the only way, so its keys sit here. The tooltip says what they do. */}
        <div className="sb-foot">
          <span className="sb-foot-keys" role="note" aria-label="Option H hides and shows Switchboard" data-tip="Hides and shows Switchboard">
            <kbd className="sb-kbd">{optKey}</kbd>
            <kbd className="sb-kbd">H</kbd>
          </span>
        </div>
      </aside>

      {menu && menuBranch ? (
        <Menu
          key={menu.name}
          branch={menuBranch}
          anchor={menu.anchor}
          canCreate={data?.canCreate === true}
          canDelete={data?.canDelete === true && menuBranch.name !== data.current}
          canStop={canStart && menuBranch.group === "lab" && menuBranch.url !== null && menuBranch.deploy === "ready" && menuBranch.name !== current}
          canForget={data?.canForget === true && menuBranch.name !== current}
          canGithub={!!githubRepo}
          onClose={closeMenu}
          onPick={(a) => {
            closeMenu();
            runAction(menuBranch, a);
          }}
        />
      ) : null}

      <div className="sb-toasts" aria-live="polite" role="status">
        {toasts.map((t) => (
          <div key={t.id} className={`sb-toast${t.err ? " sb-err" : ""}${t.out ? " sb-out" : ""}`}>
            <span className="sb-t-ic" aria-hidden="true">
              {t.err ? <IconAlert /> : <IconOk />}
            </span>
            <span className="sb-t-tx">{t.msg}</span>
            <button className="sb-t-x" type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
              <IconX />
            </button>
          </div>
        ))}
      </div>

      <Tooltips host={rootEl} active={active} optKey={optKey} />
    </div>
  );
}
