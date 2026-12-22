// Where a comment sits: capturing the element it was left on, and finding that element again later.
// A selector alone breaks as soon as the markup shifts, so each anchor also keeps a description of the selected element.
// When the selector no longer points at the same thing, the description helps find it again. When
// nothing matches, the comment falls back to where the click was on the page and reads as "detached".
import { descriptiveText, singleLine, type CommentAnchor } from "../contract.ts";

const PRIVATE_TEXT = "[data-switchboard-private],input,textarea,select,script,style,[contenteditable],[hidden],[aria-hidden=true]";
/** Ids a UI library makes up per render. They change on every load, so a selector built on one never matches again. */
const GENERATED_ID = /^(radix-|headlessui-|react-aria|mui-|base-ui|floating-ui|_r_)|[:«»]/;
const DIALOG_ROLES = ["dialog", "alertdialog"];

// Cut first, then trim again: a cut that lands just after a space must not leave it, or the same text read twice differs.
// Control characters become spaces, as they do in a stored comment, so the two still compare equal.
const trim = (text: string, limit = 160): string => singleLine(text).replace(/\s+/g, " ").trim().slice(0, limit).trimEnd();

/** The text a person sees in an element, without what they typed into fields. */
export function textFor(element: Element): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node && text.length <= 320; node = walker.nextNode()) {
    if (!node.parentElement?.closest(PRIVATE_TEXT)) text += `${node.textContent ?? ""} `;
  }
  return trim(descriptiveText(text));
}

function unique(selector: string): Element | null {
  const found = document.querySelectorAll(selector);
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** A dialog is portaled to <body>, where its position among siblings shifts; inside one, selectors start at the dialog. */
function dialogScope(element: Element): string | undefined {
  const role = element.getAttribute("role");
  return role && DIALOG_ROLES.includes(role) ? `[role="${role}"]` : undefined;
}

/** A selector that survives markup changes: an anchor a prototype set on purpose, a real id, or a test id. */
function stableFor(element: Element, preferred?: string): string | undefined {
  if (element.closest(PRIVATE_TEXT)) return undefined;
  for (const attr of ["data-comment-anchor", "id", "data-testid", "data-test", "data-cy"]) {
    const value = element.getAttribute(attr);
    if (!value || value.length > 500 || descriptiveText(value) !== value) continue;
    if (attr === "id" && GENERATED_ID.test(value)) continue;
    const selector = attr === "id" ? `#${CSS.escape(value)}` : `[${attr}="${CSS.escape(value)}"]`;
    if (selector.length <= 2000 && (!preferred || selector === preferred) && unique(selector) === element) return selector;
  }
  return undefined;
}

export function selectorFor(element: Element): string {
  const parts: string[] = [];
  let node: Element | null = element;
  while (node && node !== document.body && parts.length < 12) {
    const stable = stableFor(node);
    if (stable) {
      parts.unshift(stable);
      break;
    }
    const dialog = node !== element ? dialogScope(node) : undefined;
    if (dialog) {
      parts.unshift(dialog);
      break;
    }
    const current: Element = node;
    const siblings = current.parentElement ? [...current.parentElement.children].filter((s) => s.tagName === current.tagName) : [];
    parts.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`);
    node = current.parentElement;
  }
  return parts.join(" > ");
}

function labelFor(element: Element): string {
  if (element.closest(PRIVATE_TEXT)) return "";
  const labelled = (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => {
      const el = id ? document.getElementById(id) : null;
      return el ? textFor(el) : "";
    })
    .join(" ");
  return trim(descriptiveText(element.getAttribute("aria-label") || labelled || element.getAttribute("alt") || ""));
}

function nearbyFor(element: Element): string {
  const parent = element.parentElement?.closest("li,article,tr,[data-comment-anchor]") ?? element.parentElement;
  return parent && parent !== document.body && parent !== document.documentElement ? textFor(parent) : "";
}

/** Everything about a clicked element that a comment keeps. `x`/`y` are the click, in viewport pixels. */
export function captureAnchor(element: Element, x: number, y: number): CommentAnchor {
  const rect = element.getBoundingClientRect();
  const clamp = (v: number): number => Math.max(0, Math.min(1, v));
  let scopeEl = element.parentElement;
  let scope: string | undefined;
  while (scopeEl && scopeEl !== document.body && !(scope = stableFor(scopeEl) ?? dialogScope(scopeEl))) scopeEl = scopeEl.parentElement;
  const style = getComputedStyle(element);
  const anchor: CommentAnchor = {
    selector: selectorFor(element),
    text: textFor(element),
    x: clamp((x - rect.left) / (rect.width || 1)),
    y: clamp((y - rect.top) / (rect.height || 1)),
    pageX: x + window.scrollX,
    pageY: y + window.scrollY,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    styles: ["display", "width", "height", "font-size", "color", "padding", "gap"].map((k) => `${k}: ${style.getPropertyValue(k)}`).join("; ").slice(0, 500),
  };
  if (element.tagName.length <= 32) anchor.tag = element.tagName.toLowerCase();
  const role = trim(element.getAttribute("role") ?? "", 80);
  if (role) anchor.role = role;
  const label = labelFor(element);
  if (label) anchor.label = label;
  const classes = element.closest(PRIVATE_TEXT) ? "" : trim(element.getAttribute("class") ?? "", 200);
  if (classes) anchor.classes = classes;
  if (scope) anchor.scope = scope;
  return anchor;
}

/** Whether an element still is what the comment was left on: same kind, same words, same surroundings. */
function matches(element: Element, anchor: CommentAnchor): boolean {
  if (!anchor.text && !anchor.label && !anchor.nearby) return false;
  return (
    (!anchor.text || textFor(element) === trim(anchor.text)) &&
    (!anchor.tag || element.tagName.toLowerCase() === anchor.tag) &&
    (!anchor.role || element.getAttribute("role") === anchor.role) &&
    (!anchor.label || labelFor(element) === trim(anchor.label)) &&
    (!anchor.nearby || nearbyFor(element) === trim(anchor.nearby))
  );
}

function search(scope: Element, anchor: CommentAnchor, deep: boolean): Element | null {
  const candidates = [...(deep && anchor.tag ? scope.querySelectorAll(anchor.tag) : scope.children)].filter((c) => matches(c, anchor));
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/** The element a comment belongs to now, or null when it can't be told apart or is gone. */
export function resolveAnchor(anchor: CommentAnchor): Element | null {
  try {
    let element = anchor.selector ? unique(anchor.selector) : null;
    if (element && stableFor(element, anchor.selector)) return element;
    if (element && !matches(element, anchor)) element = null;
    if (element) return element;
    if (!anchor.tag || !(anchor.text || anchor.label || anchor.nearby)) return null;
    if (anchor.scope) {
      // A scope can match more than once (stacked dialogs): try the topmost first.
      for (const scope of [...document.querySelectorAll(anchor.scope)].reverse()) {
        const found = search(scope, anchor, true);
        if (found) return found;
      }
      return null;
    }
    return search(document.body, anchor, true);
  } catch {
    // A selector the browser can't parse: treat the comment as detached rather than failing the page.
    return null;
  }
}

export interface AnchorSpot {
  /** Viewport pixels. */
  x: number;
  y: number;
  /** False when the element couldn't be found and this is only where the click used to be. */
  attached: boolean;
}

/** Where to draw a comment's pin right now. Pass the element from resolveAnchor to skip looking it up again. */
export function locateAnchor(anchor: CommentAnchor, element: Element | null): AnchorSpot {
  if (element?.isConnected) {
    const rect = element.getBoundingClientRect();
    if (rect.width && rect.height) return { x: rect.left + rect.width * anchor.x, y: rect.top + rect.height * anchor.y, attached: true };
  }
  return {
    x: (anchor.pageX * window.innerWidth) / (anchor.viewportWidth || window.innerWidth) - window.scrollX,
    y: anchor.pageY - window.scrollY,
    attached: false,
  };
}

/** A short name for the element, for lists and briefs: `h1 "Orders"`. */
export function describeAnchor(anchor: CommentAnchor): string {
  const words = anchor.text || anchor.label || "";
  return `${anchor.tag ?? "element"}${words ? ` "${words.length > 60 ? `${words.slice(0, 57)}…` : words}"` : ""}`;
}
