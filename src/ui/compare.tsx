// Compare: this page on one branch beside the same page on another. Either side can be any branch; the left starts
// as the branch you are on.
// The panel holds the controls (which branch, how to lay the two out, at what width). The page area is covered by
// a stage with two frames, each a live copy of the prototype with Switchboard hidden inside it. Because Switchboard
// is installed in both, the frames report their scrolling and page changes to the stage, which passes them across,
// so the two sides stay on the same page at the same scroll position.
import { NAME_PARAM } from "./boot.ts";
import { readName } from "./comments.tsx";
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { shareableView, type Branch, type CommentThread } from "../contract.ts";
import { setupLink, valueOf, type Setup, type SetupSource } from "./setup.ts";
import { agentBrief } from "./brief.ts";
import { displayName, longTime, shortTime } from "./tree.ts";

/** Frames are named with this prefix. A page that finds itself in a window so named hides its own Switchboard. */
export const COMPARE_FRAME = "switchboard-compare";

/** A link to a comparison carries the two branches in this parameter: `?compare=main..lab/idea`. */
export const COMPARE_PARAM = "compare";

/** Whether this page is running inside a compare frame. */
export function inCompareFrame(): boolean {
  try {
    return window.parent !== window && window.name.startsWith(COMPARE_FRAME);
  } catch {
    return false;
  }
}

/** What a frame tells the stage, and what the stage tells a frame. Anything else arriving as a message is ignored. */
export type CompareMessage =
  // From a frame to the stage.
  | { switchboard: "scroll"; x: number; y: number }
  | { switchboard: "page"; path: string }
  /** The frame's comments are ready to be told what to do. */
  | { switchboard: "ready" }
  /** The frame's branch and its comments, sent whenever they change. */
  | { switchboard: "threads"; branch: string; enabled: boolean; threads: CommentThread[] }
  /** Whether the frame is waiting for a click to place a comment; `placed` when that click just happened. */
  | { switchboard: "placing"; on: boolean; placed: boolean }
  // From the stage to a frame.
  | { switchboard: "scrollTo"; x: number; y: number }
  | { switchboard: "go"; path: string }
  /** Show or hide the frame's pins. */
  | { switchboard: "comments"; show: boolean }
  /** Start or stop waiting for a click to place a comment. */
  | { switchboard: "place"; on: boolean }
  /** Open one of the frame's threads beside its pin. */
  | { switchboard: "open"; id: string };

export function isCompareMessage(data: unknown): data is CompareMessage {
  return typeof data === "object" && data !== null && typeof (data as { switchboard?: unknown }).switchboard === "string";
}

/**
 * Restrict messages to the page that framed this one. Without an origin or referrer, only allow this site.
 * A cross-origin parent must also be a listed branch before the frame shares comments.
 */
export function stageOrigin(): string {
  const origin = location.ancestorOrigins?.[0];
  if (origin && origin !== "null") return origin;
  return document.referrer ? new URL(document.referrer).origin : location.origin;
}

/** True when a message came from the page that framed this one. */
export function fromStage(e: MessageEvent): boolean {
  const stage = stageOrigin();
  return e.source === window.parent && e.origin === stage;
}

export function followCompareStage(): () => void {
  // After the stage moves this frame, its own scroll events are echoes and must not be sent back.
  let quietUntil = 0;
  let lastPath = "";
  const page = (): string => location.pathname + shareableView(location.search);
  const send = (message: CompareMessage): void => window.parent.postMessage(message, stageOrigin());
  const onScroll = (): void => {
    if (performance.now() < quietUntil) return;
    send({ switchboard: "scroll", x: window.scrollX, y: window.scrollY });
  };
  const onMessage = (e: MessageEvent): void => {
    if (!fromStage(e) || !isCompareMessage(e.data)) return;
    if (e.data.switchboard === "scrollTo") {
      quietUntil = performance.now() + 150;
      window.scrollTo(e.data.x, e.data.y);
    } else if (e.data.switchboard === "go" && typeof e.data.path === "string" && e.data.path.startsWith("/") && e.data.path !== page()) {
      const target = new URL(e.data.path, location.origin);
      // Only ever to another page of this prototype.
      if (target.origin === location.origin) location.assign(target.href);
    }
  };
  // Client-side routing changes the address without a load event, so the path is read on a timer.
  const tick = setInterval(() => {
    if (page() === lastPath) return;
    lastPath = page();
    send({ switchboard: "page", path: lastPath });
  }, 300);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("message", onMessage);
  return () => {
    clearInterval(tick);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("message", onMessage);
  };
}

interface SideComments {
  branch: string;
  enabled: boolean;
  threads: CommentThread[];
}

type View = "side" | "overlay" | "diff";
const VIEWS: { id: View; label: string; caption: string }[] = [
  { id: "side", label: "Side by side", caption: "One branch on the left, the other on the right." },
  { id: "overlay", label: "Overlay", caption: "The right branch on top of the left one. Fade it to see what moved." },
  { id: "diff", label: "Difference", caption: "Black where the two match. Anything lit is different." },
];
const WIDTHS: { id: number; label: string }[] = [
  { id: 0, label: "Fit" },
  { id: 1440, label: "1440" },
  { id: 1024, label: "1024" },
  { id: 390, label: "390" },
];

export interface CompareProps {
  branches: readonly Branch[];
  /** The branch this page is on. */
  current: string | null;
  /** The right-hand branch, or null when none is chosen. Owned by the panel so a branch's menu can set it. */
  other: string | null;
  onOther: (name: string | null) => void;
  /** Whether the Compare section is the one showing in the panel. The stage stays up whichever section shows. */
  showSection: boolean;
  /**
   * Whether the Comments section is the one showing. While comparing, this component fills it: each side's own
   * comments, and Add comment for either side.
   */
  showComments: boolean;
  /** Where the stage is drawn: Switchboard's root element. */
  layer: HTMLElement | null;
  /** The left-hand branch the person picked, or null for the branch this page is on. Owned by the panel, for links. */
  leftPick: string | null;
  onLeft: (name: string | null) => void;
  /** The prototype's configuration controls, when it has any: each side can be given its own choices. */
  setupSrc: SetupSource | null;
  /** Whether a branch with no server running can be started (local mode with local servers). */
  canStart: boolean;
  /** Start a branch's local server. The list is read again until it answers. */
  onStart: (name: string) => void;
  now: number;
  copy: (text: string, label: string) => Promise<void>;
  /** Goes up by one each time ⌥C is pressed while comparing: start placing a comment on either side. */
  placeSignal: number;
  /** The address of a page (this one unless `path` is given) on another origin, without any setup. */
  pageOn: (base: string, path?: string) => string;
}

export function Compare({ branches, current, other, onOther, leftPick, onLeft, setupSrc, showSection, showComments, layer, pageOn, canStart, onStart, now, copy, placeSignal }: CompareProps): ReactElement | null {
  const [view, setView] = useState<View>("side");
  const [width, setWidth] = useState(0);
  const [fade, setFade] = useState(50);
  const [together, setTogether] = useState(true);
  const [box, setBox] = useState({ w: 0, h: 0 });
  // The two addresses, fixed when a comparison starts so the frames don't reload as the panel re-renders.
  const [urls, setUrls] = useState<{ key: string; a: string; b: string } | null>(null);
  // Each side's prototype configuration. They start as the page's own and stay equal until "Same on both sides" is off.
  const [same, setSame] = useState(true);
  const [setups, setSetups] = useState<{ a: Setup; b: Setup }>({ a: {}, b: {} });
  // The page each frame is on now, so changing one side's configuration reloads it where it is.
  const paths = useRef<{ a: string | null; b: string | null }>({ a: null, b: null });
  const setLeftPick = onLeft;
  // What each side last reported: its branch, whether comments are on there, and its threads.
  const [sides, setSides] = useState<{ a: SideComments | null; b: SideComments | null }>({ a: null, b: null });
  const [placing, setPlacing] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const showCommentsRef = useRef(showComments);
  const frameA = useRef<HTMLIFrameElement>(null);
  const frameB = useRef<HTMLIFrameElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const togetherRef = useRef(together);
  useEffect(() => {
    togetherRef.current = together;
  }, [together]);

  const left = leftPick ?? current;
  const leftBranch = left ? (branches.find((b) => b.name === left) ?? null) : null;
  const otherBranch = other ? (branches.find((b) => b.name === other) ?? null) : null;
  // This page's own branch is served from here even if the list has no address for it.
  const leftUrl = left && left === current ? location.origin : (leftBranch?.url ?? null);
  const otherUrl = other && other === current ? location.origin : (otherBranch?.url ?? null);
  // The addresses are part of the key: a list read a moment later can name a newer deployment of a branch, and the
  // frames then have to move to it.
  const key = left && other && left !== other && leftUrl && otherUrl ? `${left}\n${other}\n${leftUrl}\n${otherUrl}` : null;
  const comparing = key !== null && urls?.key === key;

  /** A page on one side's origin, with that side's configuration spelled out. */
  const address = (base: string, path: string | undefined, setup: Setup): string => {
    let url = pageOn(base, path);
    // A side at another address has its own remembered name; pass this one along so a comment there doesn't ask again.
    const name = readName();
    if (name && base !== location.origin) {
      const u = new URL(url);
      u.hash = `${NAME_PARAM}=${encodeURIComponent(name)}`;
      url = u.toString();
    }
    return setupSrc ? setupLink({ ...setupSrc, get: () => setup }, url, true) : url;
  };
  /** Change one side's configuration (or both, while they are kept the same) and reload that side where it is. */
  const configure = (frame: "a" | "b", patch: Setup): void => {
    const next = { a: same || frame === "a" ? { ...setups.a, ...patch } : setups.a, b: same || frame === "b" ? { ...setups.b, ...patch } : setups.b };
    setSetups(next);
    setUrls((prev) =>
      prev && leftUrl && otherUrl
        ? {
            ...prev,
            ...(next.a !== setups.a ? { a: address(leftUrl, paths.current.a ?? undefined, next.a) } : {}),
            ...(next.b !== setups.b ? { b: address(otherUrl, paths.current.b ?? undefined, next.b) } : {}),
          }
        : prev,
    );
  };

  // Both sides chosen: fix the two addresses (in a later tick, so the frames don't reload as the panel re-renders).
  useEffect(() => {
    if (!key || !leftUrl || !otherUrl || urls?.key === key) return;
    const t = setTimeout(() => {
      const now = setupSrc?.get() ?? {};
      paths.current = { a: null, b: null };
      setSetups({ a: now, b: now });
      setUrls({ key, a: address(leftUrl, undefined, now), b: address(otherUrl, undefined, now) });
      // New frames: what the old ones reported no longer applies.
      setSides({ a: null, b: null });
      setPlacing(false);
    }, 0);
    return () => clearTimeout(t);
    // `address` only reads props that are already listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, leftUrl, otherUrl, urls, pageOn, setupSrc]);

  // A side that says nothing within a few seconds did not load: its address refused to be shown inside another page
  // (a login wall in front of it, or a rule against framing). Say so instead of leaving a blank half.
  const alive = useRef({ a: false, b: false });
  const [stuck, setStuck] = useState({ a: false, b: false });
  const urlA = urls?.a;
  const urlB = urls?.b;
  // Each side is timed on its own: reloading one side must not put the other, which has nothing new to say, in doubt.
  useEffect(() => {
    if (!urlA) return;
    alive.current.a = false;
    const clear = setTimeout(() => setStuck((prev) => (prev.a ? { ...prev, a: false } : prev)), 0);
    const check = setTimeout(() => setStuck((prev) => (alive.current.a === prev.a ? { ...prev, a: !alive.current.a } : prev)), 7000);
    return () => {
      clearTimeout(clear);
      clearTimeout(check);
    };
  }, [urlA]);
  useEffect(() => {
    if (!urlB) return;
    alive.current.b = false;
    const clear = setTimeout(() => setStuck((prev) => (prev.b ? { ...prev, b: false } : prev)), 0);
    const check = setTimeout(() => setStuck((prev) => (alive.current.b === prev.b ? { ...prev, b: !alive.current.b } : prev)), 7000);
    return () => {
      clearTimeout(clear);
      clearTimeout(check);
    };
  }, [urlB]);

  // The stage's size, to scale a fixed-width frame down into its half.
  useEffect(() => {
    const el = body.current;
    if (!comparing || !el) return;
    const measure = (): void => setBox({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [comparing]);

  // Each side is spoken to at its own address, and only listened to from it: a side that has wandered off to
  // another site (a login wall, a link out) neither receives the stage's messages nor gets to send any.
  // Kept in a ref: the listener below is set up once per comparison, and must always see the current addresses.
  const origins = useRef<{ a: string | null; b: string | null }>({ a: null, b: null });
  useEffect(() => {
    origins.current = { a: urlA ? new URL(urlA).origin : null, b: urlB ? new URL(urlB).origin : null };
  }, [urlA, urlB]);
  const post = (frame: "a" | "b", message: CompareMessage): void => {
    const to = origins.current[frame];
    if (to) (frame === "a" ? frameA : frameB).current?.contentWindow?.postMessage(message, to);
  };

  // Pass scrolling and page changes from one frame to the other, and keep track of each side's comments.
  useEffect(() => {
    if (!comparing) return;
    const onMessage = (e: MessageEvent): void => {
      const from = e.source === frameA.current?.contentWindow ? "a" : e.source === frameB.current?.contentWindow ? "b" : null;
      if (!from || !isCompareMessage(e.data)) return;
      if (e.origin !== origins.current[from]) return;
      const to = from === "a" ? "b" : "a";
      const m = e.data;
      if (!alive.current[from]) {
        alive.current[from] = true;
        setStuck((prev) => (prev[from] ? { ...prev, [from]: false } : prev));
      }
      if (m.switchboard === "page") paths.current[from] = m.path;
      if (m.switchboard === "ready") post(from, { switchboard: "comments", show: showCommentsRef.current });
      else if (m.switchboard === "threads") setSides((prev) => ({ ...prev, [from]: { branch: m.branch, enabled: m.enabled, threads: m.threads } }));
      else if (m.switchboard === "placing") {
        // A click on one side placed the comment, or Esc there backed out: the other side stops waiting too.
        if (!m.on) {
          post(to, { switchboard: "place", on: false });
          setPlacing(false);
        }
      } else if (!togetherRef.current) return;
      else if (m.switchboard === "scroll") post(to, { switchboard: "scrollTo", x: m.x, y: m.y });
      else if (m.switchboard === "page") post(to, { switchboard: "go", path: m.path });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [comparing]);

  // Pins show on both sides while the Comments section is open.
  useEffect(() => {
    showCommentsRef.current = showComments;
    if (!comparing) return;
    post("a", { switchboard: "comments", show: showComments });
    post("b", { switchboard: "comments", show: showComments });
  }, [comparing, showComments]);

  const place = (on: boolean): void => {
    setPlacing(on);
    post("a", { switchboard: "place", on });
    post("b", { switchboard: "place", on });
  };
  // Esc pressed in the panel backs out of placing, the same as pressing it on one of the sides.
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      place(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // `place` only posts to the two frames.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placing]);

  // ⌥C while comparing: wait for a click on either side. The first value is the one this component mounted with.
  const seenSignal = useRef(placeSignal);
  useEffect(() => {
    if (placeSignal === seenSignal.current || !comparing) return;
    seenSignal.current = placeSignal;
    // A moment later: the sides may only just have been told to show their pins.
    const t = setTimeout(() => place(true), 150);
    return () => clearTimeout(t);
    // `place` only posts to the two frames.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeSignal, comparing]);

  const side = view === "side";
  const paneW = side ? Math.max(0, (box.w - 1) / 2) : box.w;
  const frameW = width === 0 ? paneW : width;
  const scale = frameW > 0 && paneW > 0 ? Math.min(1, paneW / frameW) : 1;
  const frameStyle = (top: boolean): CSSProperties => ({
    width: `${Math.round(frameW)}px`,
    height: `${Math.round(box.h / scale)}px`,
    transform: `translateX(${Math.max(0, Math.round((paneW - frameW * scale) / 2))}px) scale(${scale})`,
    ...(top && view === "overlay" ? { opacity: fade / 100 } : {}),
  });

  const running = (b: Branch): boolean => b.name === current || b.url !== null;
  /** A side that was picked while its branch has no server yet: it is being started, and compares once it answers. */
  const starting = [leftBranch, otherBranch].filter((b): b is Branch => b !== null && !running(b)).map((b) => b.name);
  const picker = (id: string, label: string, value: string | null, taken: string | null, onPick: (name: string | null) => void): ReactElement => (
    <div className="sb-set-c">
      <label className="sb-set-l" htmlFor={id}>
        {label}
      </label>
      <span className="sb-select-wrap">
      <select
        id={id}
        className="sb-select"
        value={value ?? ""}
        onChange={(e) => {
          const name = e.target.value || null;
          const picked = name ? branches.find((b) => b.name === name) : undefined;
          if (picked && !running(picked) && canStart) onStart(picked.name);
          onPick(name);
        }}
      >
        <option value="">Choose a branch…</option>
        {branches.map((b) => (
          <option key={b.name} value={b.name} disabled={(!running(b) && !canStart) || b.name === taken}>
            {b.name}
            {b.name === current ? " (this page)" : ""}
            {running(b) ? "" : canStart ? " (starts when picked)" : " (not running)"}
          </option>
        ))}
      </select>
      </span>
    </div>
  );
  const section = showSection ? (
    <div className="sb-scroll sb-setup">
      <div className="sb-set-g">
        <div className="sb-set-h">Branches to compare</div>
        {picker("sb-cmp-left", "Left", left, other, setLeftPick)}
        {picker("sb-cmp-right", "Right", other, left, onOther)}
        <div className="sb-new-act">
          <button
            className="sb-btn"
            type="button"
            disabled={!left || !other}
            onClick={() => {
              setLeftPick(other);
              onOther(left);
            }}
          >
            Swap sides
          </button>
        </div>
        <p className="sb-set-cap">
          {comparing
            ? "Both show the page you are on."
            : starting.length
              ? `Starting ${starting.join(" and ")}. The comparison opens when ${starting.length === 1 ? "it is" : "they are"} ready.`
              : "Pick two branches to see the same page on each."}
        </p>
      </div>
      {comparing ? (
        <>
          <div className="sb-set-g">
            <div className="sb-set-h">View</div>
            <div className="sb-set-c">
              <div className="sb-seg" role="group" aria-label="View">
                {VIEWS.map((v) => (
                  <button key={v.id} type="button" aria-pressed={view === v.id} data-on={view === v.id ? "" : undefined} onClick={() => setView(v.id)}>
                    {v.label}
                  </button>
                ))}
              </div>
              <p className="sb-set-cap">{VIEWS.find((v) => v.id === view)?.caption}</p>
            </div>
            {view === "overlay" ? (
              <div className="sb-set-c">
                <label className="sb-set-l" htmlFor="sb-cmp-fade">
                  {otherBranch ? displayName(otherBranch) : other} on top: {fade}%
                </label>
                <input id="sb-cmp-fade" className="sb-range" type="range" min={0} max={100} step={5} value={fade} onChange={(e) => setFade(Number(e.target.value))} />
              </div>
            ) : null}
            <div className="sb-set-c">
              <span className="sb-set-l">Width</span>
              <div className="sb-seg" role="group" aria-label="Width">
                {WIDTHS.map((w) => (
                  <button key={w.id} type="button" aria-pressed={width === w.id} data-on={width === w.id ? "" : undefined} onClick={() => setWidth(w.id)}>
                    {w.label}
                  </button>
                ))}
              </div>
              <p className="sb-set-cap">{width === 0 ? "Each side fills the space it has." : `Each side is ${width}px wide${scale < 1 ? `, shown at ${Math.round(scale * 100)}%` : ""}.`}</p>
            </div>
            <div className="sb-set-c">
              <div className="sb-set-row">
                <span className="sb-set-l">Move together</span>
                <button type="button" className="sb-set-sw" role="switch" aria-checked={together} aria-label="Move together" onClick={() => setTogether(!together)} />
              </div>
              <p className="sb-set-cap">{together ? "Scrolling or changing page on one side does the same on the other." : "Each side scrolls and changes page by itself."}</p>
            </div>
          </div>
          {setupSrc ? (
            <div className="sb-set-g">
              <div className="sb-set-h">Prototype configuration</div>
              <div className="sb-set-c">
                <div className="sb-set-row">
                  <span className="sb-set-l">Same on both sides</span>
                  <button
                    type="button"
                    className="sb-set-sw"
                    role="switch"
                    aria-checked={same}
                    aria-label="Same configuration on both sides"
                    onClick={() => {
                      // Turning it back on brings the right side in line with the left.
                      if (!same && otherUrl) {
                        setSetups({ a: setups.a, b: setups.a });
                        setUrls((prev) => (prev ? { ...prev, b: address(otherUrl, paths.current.b ?? undefined, setups.a) } : prev));
                      }
                      setSame(!same);
                    }}
                  />
                </div>
                <p className="sb-set-cap">{same ? "Both sides show the same situation." : "Each side has its own situation, set below."}</p>
              </div>
              {(same ? (["a"] as const) : (["a", "b"] as const)).map((frame) => (
                <div className="sb-cmp-cfg" key={frame}>
                  {same ? null : <div className="sb-cmp-cfg-h">{frame === "a" ? `Left · ${left}` : `Right · ${other}`}</div>}
                  {setupSrc.controls.map((c) => {
                    const v = valueOf(c, setups[frame]);
                    return c.kind === "switch" ? (
                      <div className="sb-set-row sb-cmp-cfg-r" key={c.id}>
                        <span className="sb-set-l">{c.label}</span>
                        <button type="button" className="sb-set-sw" role="switch" aria-checked={v === true} aria-label={c.label} onClick={() => configure(frame, { [c.id]: v !== true })} />
                      </div>
                    ) : (
                      <div className="sb-cmp-cfg-r" key={c.id}>
                        <span className="sb-set-l">{c.label}</span>
                        <div className="sb-seg" role="group" aria-label={c.label}>
                          {(c.options ?? []).map((o) => (
                            <button key={o.value} type="button" aria-pressed={v === o.value} data-on={v === o.value ? "" : undefined} onClick={() => configure(frame, { [c.id]: o.value })}>
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : null}
          <div className="sb-set-foot">
            <button className="sb-btn" type="button" onClick={() => onOther(null)}>
              Stop comparing
            </button>
          </div>
        </>
      ) : null}
    </div>
  ) : null;

  const row = (frame: "a" | "b", t: CommentThread, off: boolean): ReactElement => {
    const last = t.replies[t.replies.length - 1]?.createdAt ?? t.createdAt;
    return (
      <button key={t.id} type="button" className="sb-c-item" data-off={off ? "" : undefined} data-resolved={t.resolved ? "" : undefined} onClick={() => post(frame, { switchboard: "open", id: t.id })}>
        <span className="sb-c-n">{t.n}</span>
        <span className="sb-c-main">
          <span className="sb-c-meta">
            <b>{t.author}</b>
            <span data-tip={longTime(last, now)}>{shortTime(last, now)}</span>
            {t.replies.length ? <span>{t.replies.length === 1 ? "1 reply" : `${t.replies.length} replies`}</span> : null}
          </span>
          <span className="sb-c-text">{t.body}</span>
          <span className="sb-c-where">{t.page}</span>
        </span>
      </button>
    );
  };
  const sideList = (frame: "a" | "b", label: string, name: string | null): ReactElement => {
    const info = sides[frame];
    const all = info?.threads ?? [];
    const open = all.filter((t) => !t.resolved);
    const done = all.filter((t) => t.resolved);
    return (
      <div className="sb-c-group">
        <div className="sb-set-h">
          {label} · {name}
        </div>
        {!info ? <p className="sb-note">Loading comments…</p> : null}
        {info && !info.enabled ? <p className="sb-note">Comments are off on this branch, so they can only be read.</p> : null}
        {info && open.length === 0 ? <p className="sb-note">No open comments.</p> : null}
        {open.map((t) => row(frame, t, info?.enabled !== true))}
        {showResolved ? done.map((t) => row(frame, t, info?.enabled !== true)) : null}
      </div>
    );
  };
  const resolvedCount = [sides.a, sides.b].reduce((n, side) => n + (side?.threads.filter((t) => t.resolved).length ?? 0), 0);
  /** Both sides' open comments as one brief, each under its own branch and address. */
  const briefOfBoth = (): string =>
    ([["a", leftUrl], ["b", otherUrl]] as const)
      .map(([frame, base]) => (sides[frame] && base ? agentBrief(sides[frame].threads, new URL(base).origin, `${sides[frame].branch}`) : ""))
      .filter(Boolean)
      .join("\n\n");
  const canComment = sides.a?.enabled === true || sides.b?.enabled === true;
  const commentsSection =
    showComments && comparing ? (
      <div className="sb-scroll sb-comments">
        <p className="sb-note">You are comparing two branches. A comment is saved on the side you click, to that side&apos;s branch.</p>
        <div className="sb-c-bar">
          <button className="sb-btn sb-primary" type="button" aria-pressed={placing} disabled={!canComment} onClick={() => place(!placing)}>
            {placing ? "Click anything on either side" : "Add comment"}
          </button>
          {placing ? <span className="sb-c-hint">Esc cancels</span> : null}
        </div>
        {placing ? (
          <p className="sb-note" role="status">
            Or press Tab into a side until what you mean is outlined, then Enter.
          </p>
        ) : null}
        {sideList("a", view === "side" ? "Left" : "Under", left)}
        {sideList("b", view === "side" ? "Right" : "On top", other)}
        {resolvedCount ? (
          <div className="sb-c-group">
            <button className="sb-c-more" type="button" aria-expanded={showResolved} onClick={() => setShowResolved(!showResolved)}>
              Resolved
              <span>{resolvedCount}</span>
            </button>
          </div>
        ) : null}
        {briefOfBoth() ? (
          <div className="sb-set-foot">
            <button className="sb-btn" type="button" onClick={() => void copy(briefOfBoth(), "Both branches' open comments")}>
              Copy all comments
            </button>
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <>
      {section}
      {commentsSection}
      {layer && comparing && urls
        ? createPortal(
            <div className="sb-cmp" data-view={view}>
              <div className="sb-cmp-heads">
                <span>
                  <b>{left}</b>
                  {side ? null : " under"}
                </span>
                <span>
                  <b>{other}</b>
                  {side ? null : " on top"}
                </span>
                <button className="sb-btn" type="button" onClick={() => onOther(null)}>
                  Stop comparing
                </button>
              </div>
              <div className="sb-cmp-body" ref={body}>
                <div className="sb-cmp-pane">
                  <iframe ref={frameA} name={`${COMPARE_FRAME}-a`} title={`${left}, this page`} src={urls.a} style={frameStyle(false)} />
                  {stuck.a ? (
                    <p className="sb-cmp-stuck" role="status">
                      <b>{left}</b> didn&apos;t load here. Its address may sit behind a sign-in, or may not allow being shown inside another page.{" "}
                      <a href={urls.a} target="_blank" rel="noreferrer">
                        Open it in a new tab
                      </a>
                    </p>
                  ) : null}
                </div>
                <div className="sb-cmp-pane">
                  <iframe ref={frameB} name={`${COMPARE_FRAME}-b`} title={`${other}, this page`} src={urls.b} style={frameStyle(true)} />
                  {stuck.b ? (
                    <p className="sb-cmp-stuck" role="status">
                      <b>{other}</b> didn&apos;t load here. Its address may sit behind a sign-in, or may not allow being shown inside another page.{" "}
                      <a href={urls.b} target="_blank" rel="noreferrer">
                        Open it in a new tab
                      </a>
                    </p>
                  ) : null}
                </div>
              </div>
            </div>,
            layer,
          )
        : null}
    </>
  );
}
