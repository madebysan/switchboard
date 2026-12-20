// The Comments section of the panel, and the pins it draws on the page while it is open.
// Everything shown belongs to the branch this page is on: a comment left on one branch never shows on another.
// The panel holds the list, the thread and the composer; the page only gets the numbered pins and, while placing
// a comment, an outline around the element under the pointer.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { shareableView, COMMENT_AUTHOR_MAX, COMMENT_BODY_MAX, type Branch, type CommentAction, type CommentAnchor, type CommentOpenerStep, type CommentThread } from "../contract.ts";
import { captureAnchor, describeAnchor, locateAnchor, resolveAnchor } from "./anchor.ts";
import { fetchComments, postComment } from "./api.ts";
import { openerSteps, replayOpeners } from "./openers.ts";
import { agentBrief } from "./brief.ts";
import { fromStage, isCompareMessage, stageOrigin, type CompareMessage } from "./compare.tsx";
import { optionKeyLabel } from "./keys.ts";
import { NAME_KEY } from "./boot.ts";
import { IconCheck, IconChevronRight, IconPlus, IconX } from "./icons.tsx";
import { longTime, shortTime } from "./tree.ts";

/** The commenter's name, typed once and remembered in this browser. */
export { NAME_KEY } from "./boot.ts";
/** A thread to open after moving to its page: set before the navigation, read once on the other side. */
export const OPEN_THREAD_KEY = "switchboard.thread";

export interface CommentsProps {
  apiBase: string;
  /** The branch this page is on, or null while Switchboard doesn't know yet. */
  branch: Branch | null;
  /** Where the pins are drawn: Switchboard's root element, so its styles reach them. */
  layer: HTMLElement | null;
  now: number;
  toast: (msg: string, err?: boolean) => void;
  copy: (text: string, label: string) => Promise<void>;
  /**
   * True inside a frame of the compare view: only the page layer is drawn (pins, cards, the outline), there is no
   * panel, and the compare stage in the parent window says when to show, when to place and which thread to open.
   */
  embedded?: boolean;
  /** True when the section was opened with ⌥C: go straight to placing a comment. */
  placeOnOpen: boolean;
  /** Called after a thread was marked read or unread, so counts elsewhere can be read again. */
  onSeen?: () => void;
  /** Switch comments on or off for this branch. */
  onToggle: (on: boolean) => void;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function readStored(storage: "local" | "session", key: string): string {
  try {
    return (storage === "local" ? localStorage : sessionStorage).getItem(key) ?? "";
  } catch {
    return "";
  }
}

/**
 * The saved name. It is kept in this browser's storage and also in a cookie: on one computer every branch runs on
 * its own port, storage is per port and cookies are not, so the cookie is what stops each branch asking again.
 */
export function readName(): string {
  const stored = readStored("local", NAME_KEY);
  if (stored) return stored;
  try {
    const hit = document.cookie.split("; ").find((c) => c.startsWith("switchboard_name="));
    return hit ? decodeURIComponent(hit.slice("switchboard_name=".length)) : "";
  } catch {
    return "";
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
    document.cookie = `switchboard_name=${encodeURIComponent(name)}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    // Storage is blocked: the name lasts until the page reloads.
  }
}

/** The element under a point that a comment can be left on: the page's own, never Switchboard's or a dev overlay's. */
function pick(x: number, y: number): Element | null {
  const el = document.elementFromPoint(x, y);
  if (!el || el === document.documentElement || el.closest("[data-switchboard], nextjs-portal")) return null;
  return el;
}

const inSwitchboard = (target: EventTarget | null): boolean => target instanceof Element && target.closest("[data-switchboard]") !== null;

/**
 * The page's open modal, if it has one: a native modal dialog, else an element marked aria-modal (what dialog
 * libraries render). A modal blocks or takes focus from everything outside it, so pins and cards are drawn inside it.
 */
function findModal(): HTMLElement | null {
  const usable = (el: HTMLElement): boolean => !el.closest("[data-switchboard]") && el.getClientRects().length > 0;
  const native = [...document.querySelectorAll<HTMLElement>("dialog[open]")].filter((el) => el.matches(":modal") && usable(el));
  const marked = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(usable);
  return native[native.length - 1] ?? marked[marked.length - 1] ?? null;
}

export function Comments({ apiBase, branch, layer, now, toast, copy, embedded = false, placeOnOpen, onSeen, onToggle }: CommentsProps): ReactElement {
  const branchName = branch?.name ?? null;
  const enabled = branch?.comments === true;
  const [threads, setThreads] = useState<CommentThread[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => readStored("session", OPEN_THREAD_KEY) || null);
  const [placing, setPlacing] = useState(false);
  // Opened with ⌥C: start placing as soon as the branch is known to have comments on.
  const wantPlace = useRef(placeOnOpen);
  const [draft, setDraft] = useState<CommentAnchor | null>(null);
  const [draftText, setDraftText] = useState("");
  // The clicks that opened the dialog (or section) the draft sits in, saved with it so it can be reopened later.
  const [draftOpener, setDraftOpener] = useState<CommentOpenerStep[]>([]);
  const [replyText, setReplyText] = useState("");
  const [name, setName] = useState(readName);
  const [nameText, setNameText] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [path, setPath] = useState(() => location.pathname);
  // Threads on this page whose element can't be found any more.
  const [detached, setDetached] = useState<ReadonlySet<string>>(() => new Set());
  // Embedded: whether the stage wants the pins showing. Outside a frame the section being open is what shows them.
  const [stageShows, setStageShows] = useState(false);
  // This component only ever mounts in the browser, after the first render, so reading the platform here is safe.
  const [optKey] = useState(optionKeyLabel);
  const pins = useRef(new Map<string, HTMLElement>());
  const outline = useRef<HTMLDivElement>(null);
  // Where the pins and cards are drawn while the page has a modal open: a holder placed inside that modal.
  const [modalLayer, setModalLayer] = useState<HTMLElement | null>(null);

  // Only while pins or a card are on the page: the lookup scans the document.
  const drawn = layer !== null && branch !== null && (!embedded || stageShows);
  useEffect(() => {
    if (!drawn) return;
    let host: HTMLElement | null = null;
    let holder: HTMLElement | null = null;
    let first = true;
    const sync = (): void => {
      const next = findModal();
      if (first || next !== host || (holder && !holder.isConnected)) {
        first = false;
        holder?.remove();
        holder = null;
        host = next;
        if (host) {
          holder = document.createElement("div");
          holder.setAttribute("data-switchboard", "");
          holder.className = "sb-in-modal";
          host.appendChild(holder);
        }
        setModalLayer(holder);
      }
      // A modal that is moved with a transform becomes the frame its children are placed in; undo that offset.
      if (holder) {
        const r = holder.getBoundingClientRect();
        holder.style.setProperty("--sb-modal-x", `${Math.round(-r.left)}px`);
        holder.style.setProperty("--sb-modal-y", `${Math.round(-r.top)}px`);
      }
    };
    const timer = setInterval(sync, 250);
    return () => {
      clearInterval(timer);
      holder?.remove();
    };
  }, [drawn]);

  // ----- data: this branch's threads, re-read every so often while the section is open -----
  const load = useCallback(async () => {
    if (!branchName) return;
    try {
      setThreads(await fetchComments(apiBase, branchName, name || undefined));
      setLoadError(null);
    } catch (e) {
      setLoadError(errText(e));
    }
  }, [apiBase, branchName, name]);

  useEffect(() => {
    if (!branchName) return;
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 15000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [branchName, load]);

  // The page can change under the panel without a reload (client-side routing), so keep reading the address.
  useEffect(() => {
    const t = setInterval(() => setPath(location.pathname), 400);
    try {
      sessionStorage.removeItem(OPEN_THREAD_KEY);
    } catch {
      // Storage is blocked: nothing to clear.
    }
    return () => clearInterval(t);
  }, []);

  const act = useCallback(
    async (action: CommentAction, okMsg?: string): Promise<boolean> => {
      setBusy(true);
      try {
        setThreads(await postComment(apiBase, action, name || undefined));
        // Counts beside the branches follow what just changed.
        onSeen?.();
        if (okMsg) toast(okMsg);
        return true;
      } catch (e) {
        toast(errText(e), true);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [apiBase, toast, name, onSeen],
  );

  /** Mark a thread read or unread for this reader. Quiet: no toast, and a failure only shows in the console. */
  const markSeen = useCallback(
    (id: string, seen: boolean): void => {
      if (!name) return;
      postComment(apiBase, { type: "seen", id, reader: name, seen }, name)
        .then((next) => {
          setThreads(next);
          onSeen?.();
        })
        .catch((e: unknown) => console.error("Switchboard: couldn't mark the comment read.", e));
    },
    [apiBase, name, onSeen],
  );

  const all = threads ?? [];
  const here = all.filter((t) => t.page === path);
  const openHere = here.filter((t) => !t.resolved);
  const openElsewhere = all.filter((t) => t.page !== path && !t.resolved);
  const resolved = all.filter((t) => t.resolved);
  const current = selected ? (all.find((t) => t.id === selected) ?? null) : null;
  // Pins: every open thread on this page, plus the selected one even when it is resolved.
  const pinned = here.filter((t) => !t.resolved || t.id === selected);
  // The open thread's card shows beside its pin, so only while that pin is on this page and no new comment is being written.
  const shown = current && current.page === path && !draft ? current : null;

  // ----- embedded: take orders from the compare stage, and tell it what this side has -----
  const toStage = useCallback((message: CompareMessage): void => {
    window.parent.postMessage(message, stageOrigin());
  }, []);
  const threadsRef = useRef<CommentThread[]>([]);
  useEffect(() => {
    threadsRef.current = threads ?? [];
  }, [threads]);
  useEffect(() => {
    if (!embedded) return;
    const onMessage = (e: MessageEvent): void => {
      if (!fromStage(e) || !isCompareMessage(e.data)) return;
      const m = e.data;
      if (m.switchboard === "comments") {
        setStageShows(m.show);
        if (!m.show) {
          setPlacing(false);
          setDraft(null);
          setSelected(null);
        }
      } else if (m.switchboard === "place") {
        // Stopping must leave a comment being written alone: the other side stopping is what sends it here.
        if (m.on) {
          setDraft(null);
          setSelected(null);
        }
        setPlacing(m.on && enabled);
      } else if (m.switchboard === "open") {
        const t = threadsRef.current.find((x) => x.id === m.id);
        if (!t) return;
        setDraft(null);
        setPlacing(false);
        setSelected(t.id);
        const show = (): void => resolveAnchor(t.anchor)?.scrollIntoView({ block: "center", behavior: "smooth" });
        if (!resolveAnchor(t.anchor) && t.opener?.length) void replayOpeners(t.opener, () => resolveAnchor(t.anchor) !== null).then(show, () => undefined);
        else show();
      }
    };
    window.addEventListener("message", onMessage);
    toStage({ switchboard: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [embedded, enabled, toStage]);
  useEffect(() => {
    if (embedded && branchName && threads) toStage({ switchboard: "threads", branch: branchName, enabled, threads });
  }, [embedded, branchName, enabled, threads, toStage]);
  useEffect(() => {
    if (embedded) toStage({ switchboard: "placing", on: placing, placed: draft !== null });
  }, [embedded, placing, draft, toStage]);

  // ----- pins: follow their elements as the page scrolls, resizes and re-renders -----
  useEffect(() => {
    if (!branchName) return;
    const elements = new Map<string, Element | null>();
    let lastLookup = 0;
    let frame = 0;
    const tick = (time: number): void => {
      if (time - lastLookup > 400) {
        lastLookup = time;
        const lost = new Set<string>();
        for (const t of pinned) {
          const el = resolveAnchor(t.anchor);
          elements.set(t.id, el);
          if (!el) lost.add(t.id);
        }
        if (draft) elements.set("draft", resolveAnchor(draft));
        setDetached((prev) => (prev.size === lost.size && [...lost].every((id) => prev.has(id)) ? prev : lost));
      }
      const place = (id: string, anchor: CommentAnchor): void => {
        const pin = pins.current.get(id);
        if (!pin) return;
        const spot = locateAnchor(anchor, elements.get(id) ?? null);
        pin.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
        pin.style.visibility = "visible";
        pin.toggleAttribute("data-detached", !spot.attached);
      };
      for (const t of pinned) place(t.id, t.anchor);
      if (draft) place("draft", draft);
      // The card (a new comment, or the open thread) sits beside its pin, to the right, and always on screen.
      const cardAnchor = draft ?? shown?.anchor;
      const pop = pins.current.get("pop");
      if (pop && cardAnchor) {
        const spot = locateAnchor(cardAnchor, elements.get(draft ? "draft" : (shown?.id ?? "")) ?? null);
        const w = pop.offsetWidth;
        const h = pop.offsetHeight;
        const fitsRight = spot.x + 36 + w <= window.innerWidth - 8;
        const fitsBelow = spot.y + 14 + h <= window.innerHeight - 8;
        // Without room on the right it goes under the point (or over it), so it never covers what the comment is about.
        const x = fitsRight ? spot.x + 36 : Math.max(8, Math.min(spot.x - w / 2, window.innerWidth - w - 8));
        const y = fitsRight ? Math.max(8, Math.min(spot.y - 26, window.innerHeight - h - 8)) : fitsBelow ? spot.y + 14 : Math.max(8, spot.y - 38 - h);
        pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        pop.style.visibility = "visible";
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // `pinned` is rebuilt every render; its ids and the draft say when the loop has to restart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchName, pinned.map((t) => t.id).join(","), draft, shown?.id]);

  // ----- placing a comment: the next click on the page picks its element -----
  useEffect(() => {
    if (!placing) return;
    document.documentElement.setAttribute("data-switchboard-placing", "");
    const box = outline.current;
    const onMove = (e: PointerEvent): void => {
      const el = inSwitchboard(e.target) ? null : pick(e.clientX, e.clientY);
      if (!box) return;
      if (!el) {
        box.style.visibility = "hidden";
        return;
      }
      const r = el.getBoundingClientRect();
      box.style.visibility = "visible";
      box.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`;
      box.style.width = `${Math.round(r.width)}px`;
      box.style.height = `${Math.round(r.height)}px`;
    };
    // The page must not react to the click that places a comment: no navigation, no menu opening.
    const swallow = (e: Event): void => {
      if (inSwitchboard(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const placeOn = (el: Element, x: number, y: number): void => {
      setSelected(null);
      setDraftOpener(openerSteps(el));
      setDraft(captureAnchor(el, x, y));
      setDraftText("");
      setPlacing(false);
    };
    const frame = (el: Element | null): void => {
      if (!box) return;
      if (!el) {
        box.style.visibility = "hidden";
        return;
      }
      const r = el.getBoundingClientRect();
      box.style.visibility = "visible";
      box.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`;
      box.style.width = `${Math.round(r.width)}px`;
      box.style.height = `${Math.round(r.height)}px`;
    };
    const onClick = (e: MouseEvent): void => {
      if (inSwitchboard(e.target)) return;
      swallow(e);
      const el = pick(e.clientX, e.clientY);
      if (el) placeOn(el, e.clientX, e.clientY);
    };
    // Without a mouse: Tab to something on the page, then Enter or Space leaves the comment on it.
    const focused = (): Element | null => {
      const el = document.activeElement;
      return el && el !== document.body && el !== document.documentElement && !inSwitchboard(el) && !el.closest("nextjs-portal") ? el : null;
    };
    const onFocus = (): void => frame(focused());
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setPlacing(false);
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      const el = focused();
      if (!el) return;
      // The page must not act on the key either: no link followed, no button pressed.
      e.preventDefault();
      e.stopImmediatePropagation();
      const r = el.getBoundingClientRect();
      placeOn(el, r.left + r.width / 2, r.top + r.height / 2);
    };
    // A button acts when Space is let go, so that is kept from the page too.
    const onKeyUp = (e: KeyboardEvent): void => {
      if ((e.key === "Enter" || e.key === " ") && focused()) swallow(e);
    };
    const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup"] as const;
    for (const ev of blocked) document.addEventListener(ev, swallow, true);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    document.addEventListener("focusin", onFocus, true);
    return () => {
      window.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("focusin", onFocus, true);
      document.documentElement.removeAttribute("data-switchboard-placing");
      if (box) box.style.visibility = "hidden";
      for (const ev of blocked) document.removeEventListener(ev, swallow, true);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [placing]);

  // An opened comment takes the keyboard too, so its card can be read and answered without a mouse.
  useEffect(() => {
    if (!selected) return;
    const t = setTimeout(() => {
      const card = pins.current.get("pop");
      if (card && !card.contains(document.activeElement)) card.querySelector<HTMLElement>("button:not([disabled]), textarea")?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [selected]);

  // Esc closes an open card wherever the keyboard is, unless something else (a field, a menu) is using the key.
  const cardOpen = draft !== null || selected !== null;
  useEffect(() => {
    if (!cardOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && pins.current.get("pop")?.contains(t)) return;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      setDraft(null);
      setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cardOpen]);

  // A new comment's card opens ready to type in: the name first if there isn't one yet, otherwise the comment.
  useEffect(() => {
    if (!draft) return;
    const t = setTimeout(() => pins.current.get("pop")?.querySelector<HTMLElement>("input, textarea")?.focus(), 0);
    return () => clearTimeout(t);
  }, [draft]);

  useEffect(() => {
    if (!enabled || !wantPlace.current) return;
    const t = setTimeout(() => {
      wantPlace.current = false;
      setPlacing(true);
    }, 0);
    return () => clearTimeout(t);
  }, [enabled]);

  // ⌥C starts a comment, and pressed again backs out of placing one. A bare C is left alone: it is a letter people type.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent): void => {
      // Opening the section at document level can mount this window listener during the same keypress.
      // That shortcut already requested placement. Toggling it again could rearm it over the new draft.
      if (e.defaultPrevented || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.code !== "KeyC") return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      e.preventDefault();
      setSelected(null);
      setDraft(null);
      setPlacing((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  /**
   * Keys inside a card. Esc closes it. Tab stays inside it: the card floats over the page, and walking out of it
   * with Tab would leave it open somewhere behind the focus.
   */
  const cardKeys = (e: ReactKeyboardEvent<HTMLElement>, close: () => void): void => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), textarea, input, a[href]")];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  /** Closing a comment's card puts focus back on its pin, where the keyboard was before it opened. */
  const closeShown = (): void => {
    const id = selected;
    setSelected(null);
    if (id) setTimeout(() => pins.current.get(id)?.focus(), 0);
  };

  const open = (t: CommentThread): void => {
    if (t.page !== location.pathname) {
      // The thread lives on another page of this branch: go there, and open it on arrival.
      try {
        sessionStorage.setItem(OPEN_THREAD_KEY, t.id);
      } catch {
        // Storage is blocked: the page still opens, the thread just isn't selected.
      }
      const target = new URL(`${t.page}${t.view}`, location.origin);
      // A comment names a page of this prototype. One that resolves to another site is not followed.
      if (target.origin !== location.origin) return;
      location.assign(target.href);
      return;
    }
    setSelected(t.id);
    setReplyText("");
    setConfirmDelete(false);
    if (t.unread) markSeen(t.id, true);
    const show = (): void => resolveAnchor(t.anchor)?.scrollIntoView({ block: "center", behavior: "smooth" });
    // Left inside a dialog or an expanded section that isn't open now: replay the clicks that opened it first.
    if (!resolveAnchor(t.anchor) && t.opener?.length) {
      void replayOpeners(t.opener, () => resolveAnchor(t.anchor) !== null).then(show, (e: unknown) => console.error("Switchboard: couldn't reopen where the comment was left.", e));
    } else show();
  };

  /** The name to sign with: the saved one, or the one being typed, which is then saved. */
  const signer = (): string | null => {
    const n = (name || nameText).trim();
    if (!n) return null;
    if (!name) {
      setName(n);
      saveName(n);
    }
    return n;
  };

  const post = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const author = signer();
    if (!author || !draft || !branchName || !draftText.trim() || busy) return;
    const ok = await act({ type: "create", branch: branchName, page: location.pathname, view: shareableView(location.search), anchor: draft, ...(draftOpener.length ? { opener: draftOpener } : {}), author, body: draftText }, "Comment added");
    if (ok) {
      setDraft(null);
      setDraftText("");
    }
  };

  const reply = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const author = signer();
    if (!author || !current || !enabled || !replyText.trim() || busy) return;
    if (await act({ type: "reply", id: current.id, author, body: replyText })) setReplyText("");
  };

  /** The name field, shown above a composer until a name is saved. */
  const nameField = name ? null : (
    <div className="sb-new-row sb-c-name">
      <input
        type="text"
        value={nameText}
        placeholder="Your name"
        aria-label="Your name"
        maxLength={COMMENT_AUTHOR_MAX}
        autoComplete="name"
        // A display name, not a sign-in: password managers leave it alone.
        data-1p-ignore=""
        data-lpignore="true"
        onChange={(e) => setNameText(e.target.value)}
      />
    </div>
  );
  const canSign = (name || nameText).trim() !== "";
  /** ⌘↵ or Ctrl↵ sends, as in most comment boxes. */
  const sendOnCmdEnter = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
  };

  const item = (t: CommentThread, elsewhere: boolean): ReactElement => (
    <button key={t.id} type="button" className="sb-c-item" data-resolved={t.resolved ? "" : undefined} data-on={t.id === selected ? "" : undefined} onClick={() => open(t)}>
      <span className="sb-c-n">{t.resolved ? <IconCheck /> : t.n}</span>
      <span className="sb-c-main">
        <span className="sb-c-meta">
          {t.unread ? <i className="sb-c-new" role="img" aria-label="New for you" /> : null}
          <b>{t.author}</b>
          <span data-tip={longTime(t.replies[t.replies.length - 1]?.createdAt ?? t.createdAt, now)}>{shortTime(t.replies[t.replies.length - 1]?.createdAt ?? t.createdAt, now)}</span>
          {t.replies.length ? <span>{t.replies.length === 1 ? "1 reply" : `${t.replies.length} replies`}</span> : null}
        </span>
        <span className="sb-c-text">{t.body}</span>
        {elsewhere ? <span className="sb-c-where">{t.page}</span> : null}
        {!elsewhere && !t.resolved && detached.has(t.id) ? (
          t.opener?.length ? (
            // Not lost: it sits in a dialog or a section that is closed right now, and opening the comment reopens it.
            <span className="sb-c-where">{t.opener[t.opener.length - 1]?.opens ? `Inside “${t.opener[t.opener.length - 1]?.opens}”` : "Inside a section that is closed now"}</span>
          ) : (
            <span className="sb-c-where sb-bad">Its element isn&apos;t on the page any more</span>
          )
        ) : null}
      </span>
      {elsewhere ? (
        <span className="sb-c-go" aria-hidden="true">
          <IconChevronRight />
        </span>
      ) : null}
    </button>
  );

  let body: ReactElement;
  if (!branch) {
    body = (
      <div className="sb-set-g">
        <div className="sb-set-h">One moment</div>
        <p className="sb-note">Switchboard doesn&apos;t know which branch this page is on yet.</p>
      </div>
    );
  } else {
    const nothing = threads !== null && openHere.length === 0 && openElsewhere.length === 0;
    body = (
      <>
        <div className="sb-set-row sb-c-switch">
          <span className="sb-set-l">Comments on this branch</span>
          <button
            type="button"
            className="sb-set-sw"
            role="switch"
            aria-checked={enabled}
            aria-label="Comments on this branch"
            onClick={() => {
              setPlacing(false);
              setDraft(null);
              onToggle(!enabled);
            }}
          />
        </div>
        {enabled ? null : <p className="sb-note">Off: comments can be read, but not added, answered or resolved. They turn on by themselves when a branch is In review.</p>}
        <div className="sb-c-bar" hidden={!enabled}>
          <button
            className="sb-btn sb-primary"
            type="button"
            aria-pressed={placing}
            onClick={() => {
              setDraft(null);
              setSelected(null);
              setPlacing(!placing);
            }}
          >
            {placing ? (
              "Click anything on the page"
            ) : (
              <>
                <IconPlus />
                Add comment
              </>
            )}
          </button>
          <span className="sb-c-hint">{placing ? (
              "Esc cancels"
            ) : (
              <>
                <kbd>{optKey}</kbd> <kbd>C</kbd>
              </>
            )}</span>
        </div>
        {placing ? (
          <p className="sb-note" role="status">
            Or press Tab until what you mean is outlined, then Enter.
          </p>
        ) : null}
        {loadError ? (
          <div className="sb-error" role="alert">
            <span className="sb-msg">{loadError}</span>
            <button className="sb-btn" type="button" onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}
        {threads === null && !loadError ? <p className="sb-note">Loading comments…</p> : null}
        {nothing ? (
          <p className="sb-note">
            No open comments on <b>{branch.name}</b>.{enabled ? " Press Add comment, then click the part of the page you mean." : ""}
          </p>
        ) : null}
        {openHere.length ? (
          <div className="sb-c-group">
            <div className="sb-set-h">This page</div>
            {openHere.map((t) => item(t, false))}
          </div>
        ) : null}
        {openElsewhere.length ? (
          <div className="sb-c-group">
            <div className="sb-set-h">Other pages</div>
            {openElsewhere.map((t) => item(t, true))}
          </div>
        ) : null}
        {resolved.length ? (
          <div className="sb-c-group">
            <button className="sb-c-more" type="button" aria-expanded={showResolved} onClick={() => setShowResolved(!showResolved)}>
              <IconChevronRight />
              Resolved
              <span>{resolved.length}</span>
            </button>
            {showResolved ? resolved.map((t) => item(t, t.page !== path)) : null}
          </div>
        ) : null}
        {openHere.length + openElsewhere.length ? (
          <div className="sb-set-foot">
            <button className="sb-btn" type="button" onClick={() => void copy(agentBrief([...openHere, ...openElsewhere], location.origin, document.title), "All open comments")}>
              Copy all comments
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      {embedded ? null : (
        <div className="sb-scroll sb-comments" data-off={branch && !enabled ? "" : undefined}>
          {body}
        </div>
      )}
      {layer && branch && (!embedded || stageShows)
        ? createPortal(
            <div className="sb-c-layer" data-off={enabled ? undefined : ""}>
              <div className="sb-c-outline" ref={outline} />
              {pinned.map((t) => (
                <button
                  key={t.id}
                  ref={(el) => {
                    if (el) pins.current.set(t.id, el);
                    else pins.current.delete(t.id);
                  }}
                  type="button"
                  className="sb-c-pin"
                  data-on={t.id === selected ? "" : undefined}
                  data-resolved={t.resolved ? "" : undefined}
                  aria-label={`Comment ${t.n} by ${t.author}`}
                  onClick={() => open(t)}
                >
                  {t.n}
                </button>
              ))}
              {shown ? (
                <div
                  className="sb-c-pop"
                  role="dialog"
                  aria-label={`Comment ${shown.n}`}
                  ref={(el) => {
                    if (el) pins.current.set("pop", el);
                    else pins.current.delete("pop");
                  }}
                  onKeyDown={(e) => cardKeys(e, closeShown)}
                >
                  <div className="sb-c-bar">
                    <span className="sb-c-n">{shown.n}</span>
                    <span className="sb-c-grow" />
                    {enabled ? (
                      <button className="sb-btn" type="button" disabled={busy} onClick={() => void act({ type: "resolve", id: shown.id, resolved: !shown.resolved }, shown.resolved ? "Reopened" : "Resolved")}>
                        {shown.resolved ? "Reopen" : "Resolve"}
                      </button>
                    ) : (
                      <span className="sb-c-hint">Read only</span>
                    )}
                    <button className="sb-close" type="button" aria-label="Close the comment" onClick={() => setSelected(null)}>
                      <IconX />
                    </button>
                  </div>
                  <p className="sb-c-quote">
                    {describeAnchor(shown.anchor)}
                    {detached.has(shown.id) ? <span className="sb-bad"> · its element isn&apos;t on the page any more</span> : null}
                  </p>
                  <div className="sb-c-msgs">
                    {[{ id: shown.id, author: shown.author, body: shown.body, createdAt: shown.createdAt }, ...shown.replies].map((m) => (
                      <div className="sb-c-msg" key={m.id}>
                        <div className="sb-c-meta">
                          <b>{m.author}</b>
                          <span data-tip={longTime(m.createdAt, now)}>{shortTime(m.createdAt, now)}</span>
                        </div>
                        <p>{m.body}</p>
                      </div>
                    ))}
                  </div>
                  <form className="sb-c-reply" onSubmit={(e) => void reply(e)}>
                    {enabled ? nameField : null}
                    <textarea
                      className="sb-c-input"
                      hidden={!enabled}
                      value={replyText}
                      placeholder={shown.resolved ? "Reply to reopen" : "Reply"}
                      aria-label="Reply"
                      maxLength={COMMENT_BODY_MAX}
                      rows={2}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={sendOnCmdEnter}
                    />
                    <div className="sb-c-acts">
                      <button className="sb-c-link" type="button" onClick={() => void copy(agentBrief([{ ...shown, resolved: false }], location.origin, document.title), "Comment")}>
                        Copy
                      </button>
                      {name && !shown.resolved ? (
                        <button
                          className="sb-c-link"
                          type="button"
                          onClick={() => {
                            markSeen(shown.id, false);
                            setSelected(null);
                          }}
                        >
                          Mark unread
                        </button>
                      ) : null}
                      <button
                        className={`sb-c-link${confirmDelete ? " sb-bad" : ""}`}
                        type="button"
                        hidden={!enabled}
                        disabled={busy}
                        onBlur={() => setConfirmDelete(false)}
                        onClick={() => {
                          if (!confirmDelete) return setConfirmDelete(true);
                          void act({ type: "delete", id: shown.id }, "Comment deleted").then((ok) => {
                            if (ok) setSelected(null);
                          });
                        }}
                      >
                        {confirmDelete ? "Delete for everyone?" : "Delete"}
                      </button>
                      <span className="sb-c-grow" />
                      <button className="sb-btn sb-primary" type="submit" hidden={!enabled} disabled={busy || !replyText.trim() || !canSign}>
                        Reply
                      </button>
                    </div>
                  </form>
                </div>
              ) : null}
              {draft ? (
                <form
                  className="sb-c-pop"
                  aria-label="New comment"
                  ref={(el) => {
                    if (el) pins.current.set("pop", el);
                    else pins.current.delete("pop");
                  }}
                  onSubmit={(e) => void post(e)}
                  onKeyDown={(e) => cardKeys(e, () => setDraft(null))}
                >
                  <p className="sb-c-quote">{describeAnchor(draft)}</p>
                  {nameField}
                  <textarea
                    className="sb-c-input"
                    value={draftText}
                    placeholder="Leave a comment"
                    aria-label="Comment"
                    maxLength={COMMENT_BODY_MAX}
                    rows={3}
                    onChange={(e) => setDraftText(e.target.value)}
                    onKeyDown={sendOnCmdEnter}
                  />
                  <div className="sb-new-act">
                    <button className="sb-btn" type="button" onClick={() => setDraft(null)}>
                      Cancel
                    </button>
                    <button className="sb-btn sb-primary" type="submit" disabled={busy || !draftText.trim() || !canSign}>
                      {busy ? "Posting…" : "Post"}
                    </button>
                  </div>
                </form>
              ) : null}
              {draft ? (
                <span
                  className="sb-c-pin"
                  data-on=""
                  aria-hidden="true"
                  ref={(el) => {
                    if (el) pins.current.set("draft", el);
                    else pins.current.delete("draft");
                  }}
                >
                  <IconPlus />
                </span>
              ) : null}
            </div>,
            modalLayer ?? layer,
          )
        : null}
    </>
  );
}


/**
 * What a page draws when it is a frame of the compare view: no pill and no panel, only its own branch's comments
 * on the page, driven by the stage. The comments are this side's branch's, saved through this side's own routes.
 */
export function CompareFrameComments({ apiBase, findBranch }: { apiBase: string; findBranch: () => Promise<Branch | null> }): ReactElement {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState<{ msg: string; err: boolean } | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let live = true;
    const read = (): void => {
      findBranch()
        .then((b) => {
          if (!live) return;
          // Keep the same object while nothing changed, so the comments below don't restart their work.
          setBranch((prev) => (prev && b && prev.name === b.name && prev.comments === b.comments ? prev : b));
          setNow(Date.now());
        })
        .catch((e: unknown) => console.error("Switchboard: a compare frame couldn't read its branch.", e));
    };
    const first = setTimeout(read, 0);
    // The branch's comments switch can be flipped from the panel outside while this frame is open.
    const every = setInterval(read, 5000);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [findBranch]);

  const toast = useCallback((msg: string, err = false): void => {
    setNote({ msg, err });
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 3500);
  }, []);
  const copy = useCallback(
    async (text: string, label: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(text);
        toast(`${label} copied`);
      } catch (e) {
        toast(`Couldn't copy: ${errText(e)}`, true);
      }
    },
    [toast],
  );
  const noToggle = useCallback((): void => {}, []);

  return (
    <div data-switchboard="" ref={setRoot}>
      <Comments apiBase={apiBase} branch={branch} layer={root} now={now} toast={toast} copy={copy} embedded placeOnOpen={false} onToggle={noToggle} />
      {note ? (
        <div className="sb-toasts" aria-live="polite" role="status">
          <div className={`sb-toast${note.err ? " sb-err" : ""}`}>
            <span className="sb-t-tx">{note.msg}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
