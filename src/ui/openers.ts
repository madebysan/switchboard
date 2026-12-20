// Reopening dialogs. Prototypes open dialogs, sheets and drawers from their own state without changing the address,
// so a comment left inside one can't be reached by its link alone. This remembers which click opened which dialog
// (or expanded which section), the comment stores those clicks, and they are replayed when the comment is opened.
//
// Recording starts when Switchboard mounts, so a dialog opened before the Comments section is still known. It keeps
// element references in memory only; they become selectors when a comment is saved.
//
// Replay is deliberately narrow: only clicks that were seen opening a dialog or expanding a section, each checked
// against its recorded text before it is clicked, and only when someone opens that comment. Nothing inside the
// dialog (Save, Delete) is ever replayed. Carried over from the earlier comments tool.
import { descriptiveText, type CommentOpenerStep } from "../contract.ts";
import { selectorFor, textFor } from "./anchor.ts";

/** What counts as a modal surface: ARIA dialogs (Radix, Base UI, vaul, native). */
export const DIALOG = '[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open]';
/** The element a click "belongs to": the nearest control, not the icon inside it. */
const CONTROL =
  'button,a[href],[role="button"],[role="menuitem"],[role="tab"],[role="option"],[role="row"],[role="gridcell"],tr,li,summary,label,[tabindex]';
const OPEN_WINDOW_MS = 1500;

export interface OpenerRegistry {
  /**
   * The clicks, outermost first, that revealed `element`: each opened a dialog
   * around it (`dialog` set) or expanded a section it sits in.
   */
  chain(element: Element): { opener: Element; text: string; dialog?: Element }[];
}

const visible = (element: Element): boolean => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

/**
 * Clicks that reveal content in place: an accordion, "Expand", "Show more",
 * a tab. Only these are recorded for sections; a Save or Delete that happens
 * to re-render the page must never become a step to replay.
 */
const DISCLOSE_TEXT = /^(expand|show|more|see |view |details|open)\b/i;
const NEVER = /\b(save|delete|remove|submit|confirm|apply|create|add|send|deactivate|terminate|reset|cancel|close|collapse|sign|log ?out|pay|buy|rotate|shuffle)\b/i;
function discloses(control: Element): boolean {
  if (control.matches('[type="submit"]')) return false;
  const text = stepText(control);
  if (NEVER.test(text) && !DISCLOSE_TEXT.test(text)) return false;
  return (
    control.hasAttribute("aria-expanded") ||
    control.matches('summary,[role="tab"]') ||
    DISCLOSE_TEXT.test(text)
  );
}

/** Start recording. `isOwn` excludes clicks on Switchboard itself. */
export function recordOpeners(isOwn: (element: Element) => boolean): OpenerRegistry {
  // What the clicked control read AT CLICK TIME: "Expand" often becomes "Collapse".
  type Click = { element: Element; text: string };
  const openers = new WeakMap<Element, Click>(); // dialog -> the click that opened it
  const revealed = new WeakMap<Element, Click>(); // section content -> the click that expanded it
  const seen = new WeakSet<Element>();
  let last: { element: Element; text: string; at: number; discloses: boolean } | null = null;
  const recent = (): boolean => !!last && performance.now() - last.at < OPEN_WINDOW_MS;
  const markOpen = (): void => {
    for (const dialog of document.querySelectorAll(DIALOG)) {
      if (seen.has(dialog) || !visible(dialog)) continue;
      seen.add(dialog);
      if (last && recent() && !dialog.contains(last.element)) openers.set(dialog, { element: last.element, text: last.text });
    }
  };
  markOpen(); // dialogs already open at load have no known opener
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || isOwn(target)) return;
      const element = target.closest(CONTROL) ?? target;
      last = { element, text: stepText(element), at: performance.now(), discloses: discloses(element) };
    },
    true,
  );
  new MutationObserver((mutations) => {
    if (!last || !recent()) return;
    markOpen();
    if (!last.discloses) return;
    for (const mutation of mutations) {
      if (mutation.type === "childList") {
        for (const node of mutation.addedNodes)
          if (node instanceof Element && !isOwn(node) && !node.matches(DIALOG) && !node.contains(last.element))
            revealed.set(node, { element: last.element, text: last.text });
      } else if (
        mutation.target instanceof Element &&
        ["hidden", "data-state", "aria-hidden"].includes(mutation.attributeName ?? "") &&
        mutation.target !== last.element &&
        !mutation.target.contains(last.element) &&
        visible(mutation.target)
      )
        revealed.set(mutation.target, { element: last.element, text: last.text });
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["open", "data-state", "role", "aria-modal", "style", "class", "hidden", "aria-hidden"],
  });
  return {
    chain(element) {
      const steps: { opener: Element; text: string; dialog?: Element }[] = [];
      let node: Element | null = element;
      while (node && steps.length < 6) {
        const click: Click | undefined = openers.get(node) ?? revealed.get(node);
        if (click) {
          const step = { opener: click.element, text: click.text };
          steps.unshift(openers.has(node) ? { ...step, dialog: node } : step);
          node = click.element.parentElement;
        } else node = node.parentElement;
      }
      return steps;
    },
  };
}

/** The dialog's own name: its labelling element, aria-label, or first heading. */
export function dialogTitle(element: Element): string | undefined {
  const dialog = element.closest(DIALOG);
  if (!dialog || dialog.closest("[data-switchboard-private]")) return undefined;
  const labelledBy = dialog.getAttribute("aria-labelledby");
  const label = labelledBy && document.getElementById(labelledBy.split(" ")[0] ?? "");
  const heading = dialog.querySelector("h1,h2,h3,[data-slot$='title']");
  const text =
    (label && textFor(label)) ||
    dialog.getAttribute("aria-label") ||
    (heading && textFor(heading)) ||
    "";
  return descriptiveText(text).replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
}

export type OpenerStep = CommentOpenerStep;

/** Is a dialog with this name on screen? */
export function dialogOpen(title: string): boolean {
  return [...document.querySelectorAll(DIALOG)].some((dialog) => visible(dialog) && dialogTitle(dialog) === title);
}

const normalize = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);

/** Separate adjacent text nodes so a label and its timestamp remain distinct words. */
export function stepText(element: Element): string {
  return normalize(textFor(element));
}

/**
 * Close enough to be the same control: most words shared. A row's text
 * drifts ("1m ago" becomes "5m ago"), so exact equality would miss it.
 */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  const words = (t: string): string[] => t.toLowerCase().split(" ").filter(Boolean);
  const x = words(a), y = new Set(words(b));
  if (!x.length || !y.size) return 0;
  return x.filter((w) => y.has(w)).length / Math.max(x.length, y.size);
}
const ALIKE = 0.7;

function findStep(step: OpenerStep): Element | null {
  const score = (element: Element): number => (step.text ? likeness(step.text, stepText(element)) : 1);
  try {
    const bySelector = [...document.querySelectorAll(step.selector)].filter((e) => visible(e) && score(e) >= ALIKE);
    if (bySelector[0]) return bySelector[0];
  } catch {
    /* A selector from another layout may no longer parse; fall back to text. */
  }
  if (!step.text) return null;
  // The layout moved but the control is still there: the one visible control that reads like it.
  const scored = [...document.querySelectorAll(CONTROL)]
    .filter(visible)
    .map((element) => ({ element, value: score(element) }))
    .filter((c) => c.value >= ALIKE);
  const innermost = scored.filter((c) => !scored.some((o) => o !== c && c.element.contains(o.element)));
  const best = Math.max(0, ...innermost.map((c) => c.value));
  const top = innermost.filter((c) => c.value === best);
  return top.length === 1 ? (top[0]?.element ?? null) : null;
}

function press(element: Element): void {
  element.scrollIntoView({ block: "center", inline: "nearest" });
  const rect = element.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, button: 0 };
  element.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true }));
  element.dispatchEvent(new MouseEvent("mousedown", at));
  element.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
  element.dispatchEvent(new MouseEvent("mouseup", at));
  if (element instanceof HTMLElement) element.click();
  else element.dispatchEvent(new MouseEvent("click", at));
}

const openDialogs = (): number => [...document.querySelectorAll(DIALOG)].filter(visible).length;

async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return check();
}

/**
 * Replay the steps until `done()` holds (the comment's target is on screen).
 * Returns true when it got there.
 */
export async function replayOpeners(steps: OpenerStep[], done: () => boolean): Promise<boolean> {
  for (const step of steps) {
    if (done()) return true;
    // Already open, e.g. the address itself opened this sheet: clicking again could close it.
    if (step.opens && dialogOpen(step.opens)) continue;
    // Wait for the page to settle (a view change may still be rendering).
    const element = await until(() => !!findStep(step), 2500).then(() => findStep(step));
    if (!element) return false;
    if (step.kind === "expand") {
      // Already expanded: clicking again would collapse it.
      if (element.getAttribute("aria-expanded") === "true") continue;
      press(element);
      await until(done, 1200);
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    const before = openDialogs();
    press(element);
    if (!(await until(() => openDialogs() > before || done(), 2500))) return done();
    await new Promise((resolve) => setTimeout(resolve, 250)); // let the open animation place it
  }
  return until(done, 1500);
}

let registry: OpenerRegistry | null = null;

/** Start the one recorder for this page, if it isn't running. Safe to call more than once. */
export function startOpeners(): void {
  if (registry || typeof document === "undefined") return;
  registry = recordOpeners((element) => element.closest("[data-switchboard]") !== null);
}

/** The clicks that lead to `element`, as steps a comment can store. Empty when it is reachable by its address alone. */
export function openerSteps(element: Element): CommentOpenerStep[] {
  if (!registry) return [];
  return registry.chain(element).map((step) => {
    const out: CommentOpenerStep = { selector: selectorFor(step.opener), text: step.text, kind: step.dialog ? "dialog" : "expand" };
    const opens = step.dialog ? dialogTitle(step.dialog) : undefined;
    if (opens) out.opens = opens;
    return out;
  });
}
