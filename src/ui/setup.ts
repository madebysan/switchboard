// A prototype's own setup controls, shown in Switchboard's Setup tab.
// The prototype owns the list of controls and what each one does (rebuilding mock data, faking a slow load).
// Switchboard only draws the list and passes choices back. The prototype hands its list over once, in the browser:
//
//   registerSetup({ controls, scenarios, get, set, reset });
//
// and calls setupChanged() if its setup changes by any other route (a setup link, its own shortcut).
// The shapes match the control list a prototype config panel is built from, so an existing list can be passed as it is.

export interface SetupOption {
  value: string;
  label: string;
  /** One line saying what this option shows. */
  caption?: string;
}

export interface SetupControl {
  /** Short and stable: it appears in setup links. */
  id: string;
  /** The question, two or three words: "Starting point". */
  label: string;
  /** "start", "data", "conditions", or a section name of the prototype's own. Controls are grouped by it, in first-seen order. */
  group?: string;
  kind: "choice" | "switch";
  /** choice only */
  options?: readonly SetupOption[];
  /** switch only */
  captions?: { on: string; off: string };
  default: string | boolean;
}

/** control id -> current value */
export type Setup = Record<string, string | boolean>;

/** A named situation: every control at its default, except the ones in `sets`. */
export interface SetupScenario {
  id: string;
  label: string;
  caption?: string;
  sets: Setup;
}

export interface SetupSource {
  controls: readonly SetupControl[];
  scenarios?: readonly SetupScenario[];
  /** The current value of every control. */
  get(): Setup;
  /** Apply these values. The prototype decides how (in place, or a reload) and may ask first when work would be lost. */
  set(patch: Setup): void;
  /** Put every control back to its default. */
  reset(): void;
  /** A short reason a control can't be used in this setup, or null. The control shows disabled with it. */
  unavailable?(id: string, setup: Setup): string | null;
}

export const SETUP_EVENT = "switchboard:setup";

declare global {
  interface Window {
    __switchboardSetup?: SetupSource;
  }
}

/** Hands the prototype's controls to Switchboard. Returns a function that takes them away again. */
export function registerSetup(source: SetupSource): () => void {
  window.__switchboardSetup = source;
  window.dispatchEvent(new Event(SETUP_EVENT));
  return () => {
    if (window.__switchboardSetup === source) delete window.__switchboardSetup;
    window.dispatchEvent(new Event(SETUP_EVENT));
  };
}

/** Tells Switchboard the setup changed outside its Setup tab. */
export function setupChanged(): void {
  window.dispatchEvent(new Event(SETUP_EVENT));
}

export function readSetupSource(): SetupSource | null {
  return typeof window === "undefined" ? null : (window.__switchboardSetup ?? null);
}

/** The value a control has in `setup`, falling back to its default. */
export function valueOf(control: SetupControl, setup: Setup): string | boolean {
  return setup[control.id] ?? control.default;
}

/** Every control at its default, with `sets` on top: the full setup a scenario stands for. */
export function scenarioSetup(source: SetupSource, sets: Setup): Setup {
  const full: Setup = {};
  for (const c of source.controls) full[c.id] = c.default;
  return { ...full, ...sets };
}

/**
 * The page's address plus one `setup` parameter listing only the controls that differ from default,
 * as readable pairs: `?setup=data:empty,load:on`. An all-default setup gives the plain address.
 * The prototype reads the parameter on load, applies it, and removes it from the address bar.
 * With `full`, every control is listed, defaults too. A branch switch uses that, so the branch you land on
 * shows exactly this setup instead of keeping whatever it had saved for a control left at default here.
 */
export function setupLink(source: SetupSource, href: string, full = false): string {
  const setup = source.get();
  const pairs = source.controls
    .filter((c) => full || valueOf(c, setup) !== c.default)
    .map((c) => {
      const v = valueOf(c, setup);
      return `${c.id}:${typeof v === "boolean" ? (v ? "on" : "off") : v}`;
    });
  const url = new URL(href);
  url.searchParams.delete("setup");
  if (pairs.length === 0) return url.toString();
  // Kept readable: the pairs only hold ids and option values, so the colons and commas need no escaping.
  const sep = url.search ? "&" : "?";
  return `${url.origin}${url.pathname}${url.search}${sep}setup=${pairs.join(",")}${url.hash}`;
}

/** Reads a `setup` parameter back into values for the controls it names. Unknown ids and values are dropped. */
export function parseSetupParam(source: Pick<SetupSource, "controls">, param: string): Setup {
  const out: Setup = {};
  for (const pair of param.split(",")) {
    const i = pair.indexOf(":");
    if (i < 1) continue;
    const id = pair.slice(0, i);
    const raw = pair.slice(i + 1);
    const c = source.controls.find((x) => x.id === id);
    if (!c) continue;
    if (c.kind === "switch") {
      if (raw === "on" || raw === "off") out[id] = raw === "on";
    } else if (c.options?.some((o) => o.value === raw)) {
      out[id] = raw;
    }
  }
  return out;
}
