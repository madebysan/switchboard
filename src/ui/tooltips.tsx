// Tooltips for anything in Switchboard marked data-tip (with data-kbd for its keys, e.g. "⌥ B"): a dark chip,
// shown after half a second, and at once when moving from one tip to the next.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";

interface TooltipsProps {
  /** Switchboard's root element: tips are looked for inside it. */
  host: HTMLElement | null;
  /** False while Switchboard is hidden or not yet set up: nothing is listened for. */
  active: boolean;
  /** How this computer writes the Option key ("⌥" or "Alt"). */
  optKey: string;
}

export function Tooltips({ host, active, optKey }: TooltipsProps): ReactElement {
  const tipRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ el: HTMLElement; text: string; kbd: string[] } | null>(null);
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!tip || !el || !tip.el.isConnected) return;
    const r = tip.el.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 6) top = r.top - 6 - h;
    const left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.transformOrigin = `${top < r.top ? "bottom" : "top"} center`;
    el.setAttribute("data-on", "");
  }, [tip]);
  useEffect(() => {
      if (!active || !host) return;
    let target: HTMLElement | null = null;
    let timer = 0;
    let lastHide = 0;
    const hide = () => {
      clearTimeout(timer);
      const el = tipRef.current;
      if (el?.hasAttribute("data-on")) lastHide = performance.now();
      el?.removeAttribute("data-on");
      target = null;
    };
    const truncated = (t: HTMLElement) => {
      const n = t.querySelector<HTMLElement>(".sb-nm");
      return !!n && n.scrollWidth > n.clientWidth + 1;
    };
    const onOver = (e: PointerEvent) => {
      const t = (e.target as Element).closest<HTMLElement>("[data-tip]");
      if (t === target) return;
      hide();
      if (!t || t.closest(".sb-menu")) return;
      if (t.hasAttribute("data-tip-trunc") && !truncated(t)) return;
      target = t;
      const warm = performance.now() - lastHide < 400;
      timer = window.setTimeout(() => {
        if (target === t && t.isConnected) {
          setTip({ el: t, text: t.dataset.tip ?? "", kbd: t.dataset.kbd ? t.dataset.kbd.split(" ") : [] });
        }
      }, warm ? 0 : 500);
    };
    host.addEventListener("pointerover", onOver);
    document.addEventListener("pointerleave", hide);
    const evs = ["pointerdown", "keydown", "wheel"] as const;
    for (const ev of evs) window.addEventListener(ev, hide, true);
    return () => {
      host.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerleave", hide);
      for (const ev of evs) window.removeEventListener(ev, hide, true);
      clearTimeout(timer);
    };
  }, [active, host]);

  return (
    <div ref={tipRef} className="sb-tip" role="tooltip" aria-hidden="true">
      <span>{tip?.text}</span>
      {tip && tip.kbd.length ? (
        <span className="sb-k">
          {tip.kbd.map((k, i) => (
            <kbd className="sb-kbd" key={i}>
              {k === "⌥" ? optKey : k}
            </kbd>
          ))}
        </span>
      ) : null}
    </div>
  );
}
