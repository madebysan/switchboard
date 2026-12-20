// Inline SVG icons on a 16px grid, with a 1.5px stroke and round caps.
// Every icon is decorative: the element that holds it carries the label.
import type { ReactElement } from "react";
import type { Status } from "../contract.ts";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** New-branch glyph: a plus. */
export function IconPlus(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}

/** Hide-panel glyph: the same window with an arrow pointing into the sidebar. */
export function IconHide(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
      <path d="M6.25 2.75v10.5M11 6.25L9.25 8 11 9.75" />
    </svg>
  );
}

export function IconLock(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <rect x="3.25" y="7.25" width="9.5" height="6.5" rx="1.5" />
      <path d="M5.25 7.25V5.5a2.75 2.75 0 015.5 0v1.75" />
    </svg>
  );
}

/** Deploy is building. */
export function IconClock(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 5v3l2 1.25" />
    </svg>
  );
}

/** Deploy is broken. */
export function IconWarn(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M7.13 2.75a1 1 0 011.74 0l5.2 9a1 1 0 01-.87 1.5H2.8a1 1 0 01-.87-1.5z" />
      <path d="M8 6.25v2.75" />
      <circle cx="8" cy="11" r=".6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconDots(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.5" cy="8" r="1.25" />
    </svg>
  );
}

export function IconCheck(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke} strokeWidth={1.75}>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** Section caret (rotates when expanded). */
export function IconCaret(): ReactElement {
  return (
    <svg viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
      <path d="M3.5 2.2v5.6L7.4 5z" />
    </svg>
  );
}

/** Chevron pointing right: a menu row that opens a submenu. */
export function IconChevronRight(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M6.5 4.5 10 8l-3.5 3.5" />
    </svg>
  );
}

export function IconSearch(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <circle cx="7" cy="7" r="4" />
      <path d="M10 10l3.5 3.5" />
    </svg>
  );
}

export function IconX(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/** Toast: success. */
export function IconOk(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path d="M5 8.2l2 2 4-4.4" fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Toast: error. */
export function IconAlert(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path d="M8 4.6v4.1" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" />
      <circle cx="8" cy="11.2" r=".95" fill="#fff" />
    </svg>
  );
}

/** Open clean view. */
export function IconExternal(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M9.5 2.75h3.75V6.5M13.25 2.75L7.5 8.5" />
      <path d="M12 9.75v2.5a1 1 0 01-1 1H3.75a1 1 0 01-1-1V5a1 1 0 011-1h2.5" />
    </svg>
  );
}

/** Branch glyph: used for "Open on GitHub" and the empty state. */
export function IconBranch(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <circle cx="4.5" cy="3.75" r="1.5" />
      <circle cx="4.5" cy="12.25" r="1.5" />
      <circle cx="11.5" cy="6.25" r="1.5" />
      <path d="M4.5 5.25v5.5M11.5 7.75c0 2.25-2 2.75-5.25 3.5" />
    </svg>
  );
}

export function IconLink(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M6.75 9.25a2.75 2.75 0 003.9 0l2-2a2.75 2.75 0 00-3.9-3.9l-.6.6" />
      <path d="M9.25 6.75a2.75 2.75 0 00-3.9 0l-2 2a2.75 2.75 0 003.9 3.9l.6-.6" />
    </svg>
  );
}

/** Vercel deployment (triangle). */
export function IconTriangle(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke} strokeLinecap="butt">
      <path d="M8 2.75l5.75 10H2.25z" />
    </svg>
  );
}

/** Copy localhost command. */
export function IconTerminal(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
      <path d="M4.75 6.25L6.75 8l-2 1.75M8.5 10h2.75" />
    </svg>
  );
}

/** Compare: two panes side by side. */
export function IconColumns(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <path d="M8 3v10" />
    </svg>
  );
}

/** Stop a branch's server: a square. */
export function IconStop(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
    </svg>
  );
}

/** Setup: two sliders. */
export function IconSliders(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" />
      <circle cx="10" cy="4.5" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </svg>
  );
}

/** Comments. */
export function IconChat(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...stroke} strokeLinecap="butt">
      <path d="M2.75 4.25a1.5 1.5 0 011.5-1.5h7.5a1.5 1.5 0 011.5 1.5v5.5a1.5 1.5 0 01-1.5 1.5H7.25l-3 2.25v-2.25a1.5 1.5 0 01-1.5-1.5z" />
    </svg>
  );
}

/** The 14px status icons use partial fills for work in progress and a check or cross for final states. */
const STATUS_COLOR: Record<Status, string> = {
  "in-progress": "var(--sb-prog-dot)",
  "in-review": "var(--sb-rev-dot)",
  approved: "var(--sb-appr-dot)",
  archived: "var(--sb-arch-dot)",
};

/**
 * A branch's status as a coloured dot: amber in progress, green in review, ink approved, grey archived.
 * The row's label and tooltip say the status in words, so colour is never the only cue.
 * `status` null draws a small grey ring (a non-main branch the server sent without a status).
 */
export function StatusIcon({ status }: { status: Status | null }): ReactElement {
  return (
    <svg className="sb-st" viewBox="0 0 14 14" aria-hidden="true">
      {status ? <circle cx="7" cy="7" r="4" fill={STATUS_COLOR[status]} /> : <circle cx="7" cy="7" r="3.25" fill="none" stroke="var(--sb-arch-dot)" strokeWidth="1.5" />}
    </svg>
  );
}
