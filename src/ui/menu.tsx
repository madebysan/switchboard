// The ⋯ menu of a branch: its status, and what can be done with it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { STATUSES, STATUS_LABEL, type Branch, type Status } from "../contract.ts";
import { IconBranch, IconCheck, IconChevronRight, IconColumns, IconExternal, IconHide, IconLink, IconPlus, IconStop, IconTerminal, IconTriangle, IconX, StatusIcon } from "./icons.tsx";

/** Single-key shortcuts shown in the menu, in STATUSES order: 1-4. */
export const STATUS_KEYS: readonly string[] = ["1", "2", "3", "4"];

export type MenuAction =
  | { type: "status"; status: Status }
  | { type: "direct" | "github" | "link" | "vercel" | "inspect" | "cmd" | "branch" | "delete" | "compare" | "stop" | "forget" };

export interface MenuProps {
  branch: Branch;
  anchor: HTMLElement;
  /** Whether the server can create branches: shows "New branch from here". */
  canCreate: boolean;
  /** Whether this branch can be deleted from here: shows "Delete branch…". */
  canDelete: boolean;
  /** Whether this branch has a local server Switchboard can stop: shows "Stop server". */
  canStop: boolean;
  /** The hosted list: a branch whose deployment is gone can be taken off the list. */
  canForget: boolean;
  /** Whether the host named its GitHub repo: shows "Open on GitHub". */
  canGithub: boolean;
  onPick: (a: MenuAction) => void;
  onClose: () => void;
}

/**
 * The ⋯ menu. Fixed-positioned under its anchor; keyboard: ↑↓ Home End, 1-4 status, Tab closes.
 * Statuses sit behind one "Change status" row that opens a flyout to its right (hover, click, → or Enter);
 * in the flyout ↑↓ move, ← or Esc go back to the row.
 */
export function Menu({ branch, anchor, canCreate, canDelete, canStop, canForget, canGithub, onPick, onClose }: MenuProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const statusRowRef = useRef<HTMLButtonElement>(null);
  const [sub, setSub] = useState<false | "hover" | "key">(false);
  const isMain = branch.group === "main";

  // Main-menu items only (the flyout's items are inside it and navigate on their own).
  const items = (): HTMLElement[] =>
    ref.current ? [...ref.current.querySelectorAll<HTMLElement>(":scope > .sb-mi")] : [];
  const subItems = (): HTMLElement[] =>
    subRef.current ? [...subRef.current.querySelectorAll<HTMLElement>(".sb-mi")] : [];

  // Place under the anchor (flip above when short on room), focus the first item, then fade in.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth || 280;
    const h = el.offsetHeight;
    const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    let top = r.bottom + 4;
    let vert = "top";
    if (top + h > window.innerHeight - 8) {
      top = Math.max(8, r.top - 4 - h);
      vert = "bottom";
    }
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.transformOrigin = `${vert} ${r.right - left > w / 2 ? "right" : "left"}`;
    items()[0]?.focus();
    const raf = requestAnimationFrame(() => el.setAttribute("data-open", ""));
    return () => cancelAnimationFrame(raf);
  }, [anchor]);

  // Place the flyout beside the status row: right of the menu, or left when there's no room.
  useLayoutEffect(() => {
    const el = subRef.current;
    const row = statusRowRef.current;
    const menuEl = ref.current;
    if (!sub || !el || !row || !menuEl) return;
    const m = menuEl.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const w = el.offsetWidth || 200;
    const h = el.offsetHeight;
    let left = m.right + 4;
    if (left + w > window.innerWidth - 8) left = Math.max(8, m.left - 4 - w);
    const top = Math.min(r.top - 4, window.innerHeight - h - 8);
    el.style.left = `${left}px`;
    el.style.top = `${Math.max(8, top)}px`;
    if (sub === "key") subItems()[0]?.focus();
    el.setAttribute("data-open", "");
  }, [sub]);

  // A resize moves the anchor out from under the menu: close, like the prototype.
  useEffect(() => {
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
  }, [onClose]);

  const closeSub = (): void => {
    setSub(false);
    statusRowRef.current?.focus();
  };

  const pickFrom = (t: HTMLElement | null): void => {
    const el = t?.closest<HTMLElement>(".sb-mi");
    if (!el) return;
    const st = el.dataset.st;
    if (st) onPick({ type: "status", status: st as Status });
    else if (el.dataset.act === "status-menu") setSub("key");
    else if (el.dataset.act) onPick({ type: el.dataset.act } as MenuAction);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    // Single-key shortcuts: 1-4 set status (not on main). They work from either level.
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      const n = isMain ? -1 : STATUS_KEYS.indexOf(e.key);
      if (n >= 0) {
        e.preventDefault();
        e.stopPropagation();
        const status = STATUSES[n];
        if (status) onPick({ type: "status", status });
        return;
      }
    }
    const inSub = !!subRef.current?.contains(document.activeElement);
    const it = inSub ? subItems() : items();
    const i = it.indexOf(document.activeElement as HTMLElement);
    if (inSub && (e.key === "ArrowLeft" || e.key === "Escape")) closeSub();
    else if (!inSub && e.key === "ArrowRight" && document.activeElement === statusRowRef.current) setSub("key");
    else if (e.key === "ArrowDown") it[(i + 1) % it.length]?.focus();
    else if (e.key === "ArrowUp") it[(i - 1 + it.length) % it.length]?.focus();
    else if (e.key === "Home") it[0]?.focus();
    else if (e.key === "End") it[it.length - 1]?.focus();
    else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Hover and keyboard share one highlight: pointing at an item focuses it. Pointing at the status row
  // opens the flyout; pointing at another main item closes it.
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".sb-mi");
    if (!t) return;
    if (document.activeElement !== t) t.focus({ preventScroll: true });
    const inSub = !!subRef.current?.contains(t);
    if (t === statusRowRef.current) {
      if (!sub) setSub("hover");
    } else if (!inSub && sub) setSub(false);
  };

  const item = (act: MenuAction["type"], icon: ReactElement, label: string): ReactElement => (
    <button className="sb-mi" role="menuitem" data-act={act}>
      {icon}
      <span className="sb-mi-l">{label}</span>
    </button>
  );

  return (
    <div
      ref={ref}
      className="sb-menu"
      role="menu"
      aria-label={`Actions for ${branch.name}`}
      onClick={(e) => pickFrom(e.target as HTMLElement)}
      onKeyDown={onKeyDown}
      onPointerMove={onPointerMove}
    >
      {isMain ? (
        <>
          {canCreate ? item("branch", <IconPlus />, "New branch from here") : null}
          {canGithub ? item("github", <IconBranch />, "Open on GitHub") : null}
          {item("vercel", <IconTriangle />, "Open live site")}
          {branch.inspect ? item("inspect", <IconTriangle />, "Open in Vercel") : null}
          {item("cmd", <IconTerminal />, "Copy localhost command")}
        </>
      ) : (
        <>
          <button
            ref={statusRowRef}
            className="sb-mi"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={!!sub}
            data-act="status-menu"
            data-sub-open={sub ? "" : undefined}
          >
            {branch.status ? <StatusIcon status={branch.status} /> : <StatusIcon status="in-progress" />}
            <span className="sb-mi-l">Change status</span>
            <span className="sb-mi-v">{branch.status ? STATUS_LABEL[branch.status] : "None"}</span>
            <span className="sb-chev">
              <IconChevronRight />
            </span>
          </button>
          {sub ? (
            <div ref={subRef} className="sb-menu sb-sub" role="menu" aria-label="Status">
              {STATUSES.map((s, i) => (
                <button key={s} className="sb-mi" role="menuitemradio" aria-checked={branch.status === s} data-st={s}>
                  <StatusIcon status={s} />
                  <span className="sb-mi-l">{STATUS_LABEL[s]}</span>
                  <span className="sb-chk">{branch.status === s ? <IconCheck /> : null}</span>
                  <span className="sb-sc">{STATUS_KEYS[i]}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="sb-msep" role="separator" />
          {canCreate ? item("branch", <IconPlus />, "New branch from here") : null}
          {item("direct", <IconExternal />, "Open clean view")}
          {canGithub ? item("github", <IconBranch />, "Open on GitHub") : null}
          {branch.inspect ? item("inspect", <IconTriangle />, "Open in Vercel") : null}
          {item("compare", <IconColumns />, "Compare with this page")}
          {item("link", <IconLink />, "Copy link")}
          {canStop ? item("stop", <IconStop />, "Stop server") : null}
          {canForget ? item("forget", <IconHide />, "Remove from list") : null}
          {canDelete ? (
            <>
              <div className="sb-msep" role="separator" />
              <button className="sb-mi sb-danger" role="menuitem" data-act="delete">
                <IconX />
                <span className="sb-mi-l">Delete branch…</span>
              </button>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
