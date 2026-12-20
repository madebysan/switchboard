# Situation controls

The default controls, copy rules and shape for [Switchboard's situation controls](../SKILL.md#situation-controls). The skill owns the workflow; this file owns what to propose and how to declare it.

## Shape

One data file declares every control. Switchboard draws them, marks the ones changed from their default, builds the setup link and resets them, all from this list. In TypeScript (adapt to the project's language):

```ts
import { registerSetup, setupChanged, parseSetupParam, type SetupControl, type SetupScenario } from "@/switchboard/ui/setup.ts";
// With the script tag: window.switchboard.registerSetup, .setupChanged, .parseSetupParam

const controls: SetupControl[] = [
  {
    id: "data",                 // short and stable: it appears in setup links
    label: "Orders",            // the question, two or three words
    group: "data",              // "start", "data", "conditions", or a section of the prototype's own
    kind: "choice",             // or "switch"
    options: [
      { value: "typical", label: "Typical", caption: "The usual list of recent orders." },
      { value: "empty", label: "Empty", caption: "A new shop with no orders yet." },
    ],
    default: "typical",
  },
  { id: "load", label: "Show as loading", group: "conditions", kind: "switch", default: false,
    captions: { on: "Tables show their loading state.", off: "Tables show their data." } },
];

const scenarios: SetupScenario[] = [
  { id: "first-day", label: "First day", caption: "No orders have come in yet.", sets: { data: "empty" } },
];

registerSetup({
  controls,
  scenarios,
  get: () => readSetup(),                              // every control's current value
  set: (patch) => saveSetup({ ...readSetup(), ...patch }), // apply it: rebuild mock data in place, or reload
  reset: () => saveSetup(defaults()),
  unavailable: (id, setup) => (id === "rows" && setup.data === "empty" ? "There are no rows while Orders is empty." : null),
});
```

Call `setupChanged()` whenever the setup changes some other way. On load, read `?setup=` with `parseSetupParam`, save it, apply it, and remove the parameter from the address so a reload doesn't rebuild the data again. Keep the setup in one browser-storage key; nothing else stores it.

## Default controls

Propose these first, then drop what the prototype can't show.

| Control | Options (default first) | What it changes |
| --- | --- | --- |
| Starting point | In use, First use, Empty | How far along the account is: populated, set up with nothing done yet, or nothing set up |
| Data | Typical, Sparse, Stress | Size and quality of the mock data |
| Loading | Normal, Slow, Fail | How lists and pages load: at once, after a visible delay, or with the error state |
| Simulated failures | One switch per failure, all off | Makes a named action fail, for actions started while it is on |

- **Sparse** is one or two items with optional fields left blank. **Stress** is all of: enough rows to need paging or scrolling, very long names and unbroken strings, very large and zero numbers, missing optional fields, and the oldest and newest plausible dates. Generate it from the same builder as Typical.
- **Simulated failures** change no data. Name each by what the reviewer sees ("Install fails") and put the mechanism in the caption.
- **Scenarios**: three to five, named in the product's words ("New customer", "Busy account", "Everything failing"). Switchboard shows them above the controls.
- **Per-section controls** only when the prototype has sections with their own data; give each section its own `group`.
- When one control makes another meaningless, return a short reason from `unavailable` instead of hiding it.
- When a choice rebuilds data and the reviewer has made changes in this browser that the rebuild discards, ask before applying it, naming what is lost ("This rebuilds the data, so the changes made in this browser are lost.") with a button that names the action ("Replace data"). Choices that change no data never ask.

## Copy rules

- Labels are plain questions or nouns a non-engineer understands: "Starting point", not "Seed stage".
- Captions say what the reviewer will see, in one short line: "No items: every list is empty."
- Setup links carry control ids and option values only, never names, emails or other personal data. Unknown ids and values in an old link are ignored, not an error.
