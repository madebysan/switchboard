// The Prototype configuration section: the prototype's own controls (see setup.ts), drawn in Switchboard's look.
import type { ReactElement } from "react";
import { scenarioSetup, valueOf, type Setup, type SetupControl, type SetupSource } from "./setup.ts";

/** Headings for the setup groups every prototype shares; any other group shows under its own name. */
const SETUP_GROUP: Record<string, string> = { start: "Starting point", data: "Data", conditions: "Loading and failures" };

interface SetupSectionProps {
  /** The prototype's controls and how to read and change them. */
  src: SetupSource;
  /** The current value of every control. */
  setup: Setup;
  /** True when any control is off its default: the reset is offered. */
  changed: boolean;
  /** Called after a choice was applied, so the panel reads the setup again. */
  onChanged: () => void;
  /** Called after everything was put back to the default. */
  onReset: () => void;
}

/** Scenarios first, then each group of controls, then the reset. */
export function SetupSection({ src, setup, changed, onChanged, onReset }: SetupSectionProps): ReactElement {
  const apply = (patch: Setup): void => {
    src.set(patch);
    onChanged();
  };
  const groups: string[] = [];
  for (const c of src.controls) if (!groups.includes(c.group ?? "")) groups.push(c.group ?? "");
  const label = (c: SetupControl): ReactElement => (
    <span className="sb-set-l">
      {valueOf(c, setup) !== c.default ? <i className="sb-set-dot" role="img" aria-label="Changed from the default" /> : null}
      {c.label}
    </span>
  );
  return (
    <div className="sb-scroll sb-setup">
      {src.scenarios?.length ? (
        <div className="sb-set-g">
          <div className="sb-set-h">Scenario</div>
          {src.scenarios.map((s) => {
            const full = scenarioSetup(src, s.sets);
            const on = src.controls.every((c) => valueOf(c, setup) === full[c.id]);
            return (
              <button key={s.id} type="button" className="sb-scen" aria-pressed={on} data-on={on ? "" : undefined} onClick={() => apply(full)}>
                <b>{s.label}</b>
                {s.caption ? <span>{s.caption}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {groups.map((g) => (
        <div className="sb-set-g" key={g}>
          {g ? <div className="sb-set-h">{SETUP_GROUP[g] ?? g}</div> : null}
          {src.controls
            .filter((c) => (c.group ?? "") === g)
            .map((c) => {
              const v = valueOf(c, setup);
              const why = src.unavailable?.(c.id, setup) ?? null;
              if (c.kind === "switch") {
                return (
                  <div className="sb-set-c" key={c.id}>
                    <div className="sb-set-row">
                      {label(c)}
                      <button
                        type="button"
                        className="sb-set-sw"
                        role="switch"
                        aria-checked={v === true}
                        aria-label={c.label}
                        disabled={why !== null}
                        onClick={() => apply({ [c.id]: v !== true })}
                      />
                    </div>
                    <p className="sb-set-cap">{why ?? (v === true ? c.captions?.on : c.captions?.off) ?? ""}</p>
                  </div>
                );
              }
              return (
                <div className="sb-set-c" key={c.id}>
                  {label(c)}
                  <div className="sb-seg" role="group" aria-label={c.label}>
                    {(c.options ?? []).map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={v === o.value}
                        data-on={v === o.value ? "" : undefined}
                        disabled={why !== null}
                        onClick={() => apply({ [c.id]: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <p className="sb-set-cap">{why ?? c.options?.find((o) => o.value === v)?.caption ?? ""}</p>
                </div>
              );
            })}
        </div>
      ))}
      <div className="sb-set-foot">
        <button
          className="sb-btn"
          type="button"
          disabled={!changed}
          onClick={() => {
            src.reset();
            onChanged();
            onReset();
          }}
        >
          Reset everything
        </button>
      </div>
    </div>
  );
}
