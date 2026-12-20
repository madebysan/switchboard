// All Switchboard CSS. Inlined in <head> by <SwitchboardHead />.
// Every selector starts with `§`, which becomes `[data-switchboard]` below, and every class is prefixed `sb-`,
// so nothing leaks into the host and host resets (Tailwind preflight etc.) can't reach in.
// The look ("Ledger", see DESIGN.md): a near-white panel, grey blocks without outlines, sharp corners, mono
// capitals for small labels, and orange only for keyboard focus, a failure and "changed from the default".
// z-index sits in the 2147483000 range.

const SOURCE = `
§ {
  --sb-font: "IBM Plex Sans", -apple-system, system-ui, "Segoe UI", sans-serif;
  --sb-mono: "Source Code Pro", ui-monospace, "SF Mono", Menlo, monospace;
  --sb-canvas: #fbfbfb;
  --sb-paper: #fbfbfb;
  --sb-card: #efefef;
  --sb-card-hover: #e6e6e6;
  --sb-ink: #1f1f1f;
  --sb-muted: #646464;
  --sb-faint: #9c9c9c;
  --sb-line: #dcdcdc;
  --sb-line-2: #bebebe;
  /* the edge of a control someone has to find: a field, a switch that is off, the chosen half of a pair. 3:1 on the panel */
  --sb-edge: #8a8a8a;
  --sb-hover: #e6e6e6;
  --sb-hover-c: rgba(31,31,31,.07);
  --sb-sel-c: #d1d1d1;
  --sb-sel-chip: #bfbfbf;
  --sb-sel-ink: #1f1f1f;
  --sb-accent: #f54e00;
  --sb-ease: cubic-bezier(0.23, 1, 0.32, 1);
  --sb-pop-shadow: 0 0 0 1px #b4b4b4, 0 12px 28px -8px rgba(31,31,31,.28);
  --sb-prog-dot: #b36b00;
  --sb-rev-dot: #23874b;
  --sb-appr-dot: #1f1f1f;
  --sb-arch-dot: #7c7c7c;
  --sb-bad: #d23f00;
  --sb-bad-hover: #b02f25;
  --sb-bad-soft: #fdecea;
  --sb-bad-ink: #8c2a22;
  /* on an ink surface: the pill, a primary button, a tooltip */
  --sb-ink-hover: #3a3a3a;
  --sb-on-ink: #fff;
  --sb-on-ink-muted: rgba(255,255,255,.72);
  --sb-on-ink-hover: rgba(255,255,255,.1);
  --sb-on-ink-line: rgba(255,255,255,.18);
  /* status icons on the current branch's darker block, each still 3:1 */
  --sb-prog-dot-sel: #8f5600;
  --sb-rev-dot-sel: #1c6e3d;
  --sb-arch-dot-sel: #5e5e5e;
  --sb-accent-ring: rgba(245,78,0,.18);
  --sb-shade-1: rgba(0,0,0,.04);
  --sb-shade-2: rgba(0,0,0,.06);
  --sb-shade-3: rgba(0,0,0,.18);
  --sb-pill-shadow: 0 10px 28px -6px rgba(0,0,0,.45);
  /* corners: chips; blocks, buttons, fields, menus; the pill. "-in" is the corner of something sitting inside that shape */
  --sb-r-1: 2px;
  --sb-r-2: 4px;
  --sb-r-2-in: 3px;
  --sb-r-3: 8px;
  --sb-r-3-in: 5px;
  /* type sizes: mono labels, times, captions, body, branch names */
  --sb-fs-label: 10.5px;
  --sb-fs-xs: 11px;
  --sb-fs-sm: 12px;
  --sb-fs-md: 13px;
  --sb-fs-name: 14px;
  /* motion: hover and fades, state changes, the panel's slide */
  --sb-t-fast: 120ms;
  --sb-t: 150ms;
  --sb-t-slide: 240ms;
  font-family: var(--sb-font);
  font-size: var(--sb-fs-md);
  line-height: 1.4;
  font-weight: 400;
  font-style: normal;
  letter-spacing: normal;
  text-transform: none;
  text-align: left;
  color: var(--sb-ink);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
§, § *, § *::before, § *::after { box-sizing: border-box; }
/* resets for host stylesheets: buttons, headings, svg, inputs */
§ button { font: inherit; color: inherit; margin: 0; padding: 0; background: none; border: 0; border-radius: 0; text-transform: none; letter-spacing: inherit; appearance: none; -webkit-appearance: none; cursor: pointer; text-align: left; }
§ h2 { margin: 0; padding: 0; font: inherit; letter-spacing: inherit; color: inherit; }
§ svg { display: block; max-width: none; max-height: none; }
§ span, § div, § aside { margin: 0; }
§ :focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }

§ .sb-kbd { font-family: var(--sb-font); font-size: var(--sb-fs-xs); font-weight: 500; color: var(--sb-muted); background: var(--sb-paper); border: 1px solid var(--sb-line-2); border-radius: var(--sb-r-2); padding: 0 4px; min-width: 18px; height: 18px; line-height: 16px; display: inline-block; text-align: center; font-variant-numeric: tabular-nums; }
§ .sb-st { width: 14px; height: 14px; flex: none; display: block; }
§ .sb-ic { width: 14px; height: 14px; flex: none; display: inline-grid; place-items: center; color: var(--sb-faint); }
§ .sb-ic svg { width: 14px; height: 14px; }
§ .sb-ic.sb-bad { color: var(--sb-bad); }

/* tooltip: dark chip with optional shortcut caps */
§ .sb-tip { position: fixed; z-index: 2147483200; pointer-events: none; display: flex; align-items: center; gap: 6px; max-width: 360px; padding: 4px 8px; border-radius: var(--sb-r-2); background: var(--sb-ink); color: var(--sb-on-ink); font-size: var(--sb-fs-sm); line-height: 18px; font-weight: 450; box-shadow: 0 4px 12px var(--sb-shade-3); opacity: 0; transform: scale(.97); transition: opacity var(--sb-t-fast) ease-out, transform var(--sb-t-fast) ease-out; overflow-wrap: anywhere; left: 0; top: 0; }
§ .sb-tip[data-on] { opacity: 1; transform: none; }
§ .sb-tip .sb-kbd { background: var(--sb-on-ink-hover); border-color: var(--sb-on-ink-line); color: var(--sb-on-ink-muted); height: 16px; line-height: 14px; min-width: 16px; font-size: var(--sb-fs-label); }
§ .sb-tip .sb-k { display: inline-flex; gap: 2px; flex: none; }


/* panel */
§ .sb-panel { position: fixed; top: 0; left: 0; bottom: 0; z-index: 2147482000; width: 320px; max-width: 100vw; background: var(--sb-canvas); border-right: 1px solid var(--sb-line-2); display: flex; flex-direction: column; transform: translateX(-100%); visibility: hidden; transition: transform var(--sb-t-slide) var(--sb-ease), visibility 0s var(--sb-t-slide); transform-origin: left center; font-size: var(--sb-fs-md); }
§ .sb-panel[data-open="true"] { transform: none; visibility: visible; transition: transform var(--sb-t-slide) var(--sb-ease), visibility 0s; }
§ .sb-head { height: 44px; flex: none; padding: 0 8px 0 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
§ .sb-head-t { display: flex; align-items: center; gap: 8px; min-width: 0; }
§ .sb-head h2 { display: flex; align-items: center; gap: 8px; font-family: var(--sb-mono); font-size: var(--sb-fs-md); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; line-height: 1.4; }
§ .sb-tag { display: inline-flex; align-items: center; gap: 5px; height: 19px; padding: 0 6px; font-size: var(--sb-fs-label); font-weight: 500; color: var(--sb-muted); background: var(--sb-card); border-radius: var(--sb-r-1); line-height: 1; letter-spacing: .04em; }
§ .sb-tag i { width: 6px; height: 6px; border-radius: 50%; background: var(--sb-rev-dot); }
§ .sb-tag.sb-mock { padding: 0 7px; }
§ .sb-scroll { flex: 1; overflow: auto; padding: 2px 10px 12px; scrollbar-width: thin; }
§ .sb-gap { height: 0; }
§ .sb-close { width: 26px; height: 26px; flex: none; display: grid; place-items: center; border: 0; border-radius: var(--sb-r-2-in); background: none; color: var(--sb-muted); cursor: pointer; padding: 0; }
§ .sb-close:hover { background: var(--sb-hover); color: var(--sb-ink); }
§ .sb-close svg { width: 16px; height: 16px; }
§ .sb-search { flex: none; display: flex; align-items: center; gap: 6px; height: 30px; margin: 0 10px 6px; padding: 0 8px; border-radius: var(--sb-r-2); background: var(--sb-card); color: var(--sb-muted); }
§ .sb-search svg { width: 16px; height: 16px; flex: none; }
§ .sb-search input { flex: 1; min-width: 0; height: 100%; margin: 0; padding: 0; border: 0; outline: none; background: none; box-shadow: none; font: inherit; font-size: var(--sb-fs-md); color: var(--sb-ink); }
§ .sb-search input::placeholder { color: var(--sb-muted); }
§ .sb-search:focus-within { box-shadow: 0 0 0 2px var(--sb-accent); }
/* The pill: the one thing on screen until the panel is opened. It sits on the left edge, and moves out beside the panel when that opens. */
§ .sb-pill { position: fixed; left: 12px; top: 50%; transform: translateY(-50%); z-index: 2147482001; display: flex; flex-direction: column; gap: 2px; padding: 4px; border-radius: var(--sb-r-3); background: var(--sb-paper); box-shadow: var(--sb-pop-shadow); transition: left var(--sb-t-slide) var(--sb-ease); }
html[data-switchboard-dock="open"] § .sb-pill { left: min(332px, calc(100vw - 54px)); }
html[data-switchboard-off] § .sb-pill { display: none; }
§ .sb-pill-b { display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: var(--sb-r-3-in); background: none; color: var(--sb-muted); cursor: pointer; padding: 0; }
§ .sb-pill-b svg { width: 16px; height: 16px; }
§ .sb-pill-b:hover { background: var(--sb-card); color: var(--sb-ink); }
/* The open section is a light grey block, the grey of a scenario card, with its icon in ink. */
§ .sb-pill-b[data-on] { background: var(--sb-card); color: var(--sb-ink); }
/* A pill button whose section needs a step first (comments not set up, or off on this branch): quieter until it is open. */
§ .sb-pill-b[data-dim]:not([data-on]) svg { opacity: .45; }
§ .sb-pill-b:active { transform: scale(.95); }
§ .sb-pill-b { position: relative; }
§ .sb-pill-dot { position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--sb-accent); box-shadow: 0 0 0 2px var(--sb-paper); }
§ .sb-pill-b[data-on] .sb-pill-dot { box-shadow: 0 0 0 2px var(--sb-card); }
§ [hidden] { display: none !important; }
/* setup tab: the prototype's own controls, in Switchboard's look */
§ .sb-setup { padding-top: 0; }
§ .sb-set-g { padding: 4px 4px 10px; }
§ .sb-set-g + .sb-set-g { border-top: 1px solid var(--sb-line); padding-top: 12px; }
§ .sb-set-h { font-family: var(--sb-mono); font-size: var(--sb-fs-label); font-weight: 500; letter-spacing: .05em; text-transform: uppercase; color: var(--sb-muted); line-height: 1; margin-bottom: 10px; }
§ .sb-set-c + .sb-set-c { margin-top: 14px; }
/* ----- compare: the stage covers the page beside the panel, under the panel and the pill ----- */
§ .sb-cmp { position: fixed; top: 0; right: 0; bottom: 0; left: var(--switchboard-dock, 0px); z-index: 2147481500; display: flex; flex-direction: column; background: var(--sb-card); color: var(--sb-ink); font-size: var(--sb-fs-sm); }
html[data-switchboard-off] § .sb-cmp { display: none; }
§ .sb-cmp-heads { flex: none; display: flex; align-items: center; gap: 1px; height: 36px; background: var(--sb-canvas); border-bottom: 1px solid var(--sb-line-2); }
§ .sb-cmp-heads span { flex: 1; min-width: 0; padding: 0 12px 0 56px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sb-muted); }
§ .sb-cmp-heads span + span { padding-left: 12px; }
§ .sb-cmp-heads b { font-family: var(--sb-mono); font-weight: 500; color: var(--sb-ink); }
§ .sb-cmp-heads .sb-btn { margin-right: 8px; }
§ .sb-cmp-body { flex: 1; min-height: 0; display: flex; gap: 1px; background: var(--sb-line-2); position: relative; }
§ .sb-cmp-pane { flex: 1; min-width: 0; position: relative; overflow: hidden; background: var(--sb-card); }
§ .sb-cmp-pane iframe { position: absolute; left: 0; top: 0; border: 0; background: var(--sb-paper); transform-origin: 0 0; }
§ .sb-cmp-stuck { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); width: min(320px, calc(100% - 32px)); margin: 0; padding: 12px; border: 1px solid var(--sb-line-2); border-radius: var(--sb-r-3); background: var(--sb-paper); color: var(--sb-muted); font-size: var(--sb-fs-md); line-height: 1.4; }
§ .sb-cmp-stuck b { font-family: var(--sb-mono); font-weight: 500; color: var(--sb-ink); }
§ .sb-cmp-stuck a { color: var(--sb-ink); text-decoration: underline; }
/* Overlay and Difference: one pane, the other branch laid over this one. */
§ .sb-cmp:not([data-view="side"]) .sb-cmp-pane { position: absolute; inset: 0; background: none; }
§ .sb-cmp:not([data-view="side"]) .sb-cmp-pane:first-child { background: var(--sb-card); }
§ .sb-cmp[data-view="diff"] .sb-cmp-pane + .sb-cmp-pane { mix-blend-mode: difference; }
/* A dropdown: the browser's own arrow is replaced by a chevron drawn 10px in from the right edge. */
§ .sb-select-wrap { position: relative; display: block; }
§ .sb-select-wrap::after { content: ""; position: absolute; right: 11px; top: 50%; width: 6px; height: 6px; margin-top: -5px; border-right: 1.5px solid var(--sb-muted); border-bottom: 1.5px solid var(--sb-muted); transform: rotate(45deg); pointer-events: none; }
§ .sb-select { display: block; width: 100%; height: 28px; margin: 0; padding: 0 28px 0 8px; border: 1px solid var(--sb-edge); border-radius: var(--sb-r-2); background: var(--sb-paper); color: var(--sb-ink); font: inherit; font-family: var(--sb-mono); font-size: var(--sb-fs-sm); outline: none; cursor: pointer; appearance: none; -webkit-appearance: none; text-overflow: ellipsis; }
§ .sb-select:focus-visible { border-color: var(--sb-accent); box-shadow: 0 0 0 2px var(--sb-accent-ring); }
§ .sb-cmp-cfg { margin-top: 12px; }
§ .sb-cmp-cfg-h { margin-bottom: 8px; font-family: var(--sb-mono); font-size: var(--sb-fs-xs); color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-cmp-cfg-r + .sb-cmp-cfg-r { margin-top: 10px; }
§ .sb-range { display: block; width: 100%; margin: 4px 0 0; accent-color: var(--sb-ink); }
/* A branch row's comment count: quiet by default, ink with an orange dot when something is new for the reader. */
§ .sb-cc { flex: none; display: inline-flex; align-items: center; gap: 3px; position: relative; font-family: var(--sb-mono); font-size: var(--sb-fs-xs); line-height: 1; color: var(--sb-muted); }
§ .sb-cc svg { width: 11px; height: 11px; }
§ .sb-cc[data-new] { color: var(--sb-ink); font-weight: 500; }
§ .sb-cc[data-new]::after { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--sb-accent); }
§ .sb-c-new { flex: none; align-self: center; width: 6px; height: 6px; border-radius: 50%; background: var(--sb-accent); }
/* ----- comments: the section in the panel ----- */
§ .sb-comments { padding-top: 0; }
§ .sb-c-switch { padding: 2px 4px 10px; }
/* The comments list has no rules between its groups: the headings and the gaps are enough. */
§ .sb-comments .sb-set-foot { border-top: 0; padding-top: 4px; }
§ .sb-c-item[data-off] { background: none; color: var(--sb-muted); box-shadow: inset 0 0 0 1px var(--sb-line); }
/* Comments off on this branch: everything stays readable, in grey, and nothing can be added. */
§ .sb-comments[data-off] .sb-c-item { background: none; color: var(--sb-muted); box-shadow: inset 0 0 0 1px var(--sb-line); }
§ .sb-comments[data-off] .sb-c-item[data-on] { background: var(--sb-card); }
§ .sb-comments[data-off] .sb-c-n { background: var(--sb-line-2); color: var(--sb-ink); }
§ .sb-comments[data-off] .sb-c-meta b { color: var(--sb-muted); }
§ .sb-c-layer[data-off] .sb-c-pin:not([data-on]):not(:hover) { background: var(--sb-muted); }
§ .sb-comments > .sb-note { margin-left: 4px; margin-right: 4px; }
§ .sb-c-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 4px 10px; }
§ .sb-c-bar .sb-btn svg { width: 12px; height: 12px; margin-right: 5px; }
§ .sb-c-hint { font-size: var(--sb-fs-xs); color: var(--sb-muted); }
§ .sb-c-hint kbd { font-family: var(--sb-mono); font-size: var(--sb-fs-xs); padding: 1px 5px; border: 1px solid var(--sb-line-2); border-radius: var(--sb-r-1); color: var(--sb-muted); }
§ .sb-c-group { padding: 0 0 8px; }
§ .sb-c-group .sb-set-h { margin: 8px 4px 8px; }
§ .sb-c-item { display: flex; align-items: flex-start; gap: 8px; width: 100%; margin: 0 0 2px; padding: 8px; border: 0; border-radius: var(--sb-r-2); background: var(--sb-card); color: var(--sb-ink); font: inherit; text-align: left; cursor: pointer; }
§ .sb-c-item:hover { background: var(--sb-hover); }
§ .sb-c-item[data-resolved] { background: none; color: var(--sb-muted); }
§ .sb-c-item[data-resolved]:hover { background: var(--sb-card); }
§ .sb-c-n { flex: none; display: grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 999px; background: var(--sb-ink); color: var(--sb-on-ink); font-family: var(--sb-mono); font-size: var(--sb-fs-xs); font-weight: 500; line-height: 1; }
§ .sb-c-item[data-resolved] .sb-c-n { background: var(--sb-line-2); color: var(--sb-ink); }
§ .sb-c-n svg { width: 10px; height: 10px; }
§ .sb-c-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
§ .sb-c-meta { display: flex; align-items: baseline; gap: 6px; font-size: var(--sb-fs-xs); line-height: 16px; color: var(--sb-muted); }
§ .sb-c-meta b { font-size: var(--sb-fs-sm); font-weight: 500; color: var(--sb-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
§ .sb-c-item[data-resolved] .sb-c-meta b { color: var(--sb-muted); }
§ .sb-c-text { font-size: var(--sb-fs-sm); line-height: 17px; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
§ .sb-c-where { font-family: var(--sb-mono); font-size: var(--sb-fs-xs); line-height: 16px; color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-c-where.sb-bad, § .sb-c-quote .sb-bad { color: var(--sb-bad); }
§ .sb-c-go { flex: none; align-self: center; color: var(--sb-faint); }
§ .sb-c-go svg { width: 12px; height: 12px; }
§ .sb-c-more { display: flex; align-items: center; gap: 6px; width: 100%; height: 28px; margin-top: 4px; padding: 0 4px; border: 0; background: none; color: var(--sb-muted); font-family: var(--sb-mono); font-size: var(--sb-fs-label); font-weight: 500; letter-spacing: .05em; text-transform: uppercase; cursor: pointer; }
§ .sb-c-more:hover { color: var(--sb-ink); }
§ .sb-c-more svg { width: 10px; height: 10px; transition: transform var(--sb-t-fast) ease-out; }
§ .sb-c-more[aria-expanded="true"] svg { transform: rotate(90deg); }
§ .sb-c-more span { margin-left: auto; }
§ .sb-c-quote { margin: 0 4px 10px; padding: 6px 8px; border-left: 2px solid var(--sb-line-2); font-family: var(--sb-mono); font-size: var(--sb-fs-xs); line-height: 16px; color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-c-quote b { font-weight: 500; color: var(--sb-ink); }
§ .sb-c-msgs { padding: 0 4px; }
§ .sb-c-msg { padding: 0 0 12px; }
§ .sb-c-msg p { margin: 2px 0 0; font-size: var(--sb-fs-md); line-height: 19px; white-space: pre-wrap; overflow-wrap: anywhere; }
§ .sb-c-reply, § form.sb-set-g { padding-left: 4px; padding-right: 4px; }
§ .sb-c-reply { padding-top: 10px; padding-bottom: 12px; border-top: 1px solid var(--sb-line); }
§ .sb-c-name { margin-bottom: 6px; }
§ .sb-c-input { display: block; width: 100%; margin: 0; padding: 6px 8px; border: 1px solid var(--sb-line-2); border-radius: var(--sb-r-2); background: var(--sb-paper); color: var(--sb-ink); font: inherit; font-size: var(--sb-fs-md); line-height: 19px; resize: vertical; outline: none; box-shadow: none; }
§ .sb-c-input:focus { border-color: var(--sb-accent); box-shadow: 0 0 0 2px var(--sb-accent-ring); }
§ .sb-c-input::placeholder { color: var(--sb-muted); }
/* ----- comments: on the page. Pins sit under the panel and the pill; the outline shows what a new comment would attach to. ----- */
§ .sb-c-layer { position: fixed; inset: 0; z-index: 2147481000; pointer-events: none; }
/* Inside the page's own modal (see findModal): the holder marks where the modal places its children, the layer is moved back over the whole window. */
§.sb-in-modal { position: fixed; left: 0; top: 0; width: 0; height: 0; }
§.sb-in-modal .sb-c-layer { inset: auto; left: var(--sb-modal-x, 0px); top: var(--sb-modal-y, 0px); width: 0; height: 0; }
§ .sb-c-pin { position: absolute; left: 2px; top: -26px; visibility: hidden; display: grid; place-items: center; min-width: 24px; height: 24px; padding: 0 6px; border: 2px solid var(--sb-on-ink); border-radius: 999px; background: var(--sb-ink); color: var(--sb-on-ink); font-family: var(--sb-mono); font-size: var(--sb-fs-xs); font-weight: 500; line-height: 1; box-shadow: var(--sb-pill-shadow); cursor: pointer; pointer-events: auto; }
§ .sb-c-pin:hover, § .sb-c-pin[data-on] { background: var(--sb-accent); }
§ .sb-c-pin[data-resolved]:not([data-on]) { background: var(--sb-muted); }
/* A pin whose element is gone: hollow, at the spot where it was left. */
§ .sb-c-pin[data-detached]:not([data-on]):not(:hover) { background: var(--sb-paper); color: var(--sb-ink); border-color: var(--sb-ink); }
§ .sb-c-pin svg { width: 10px; height: 10px; }
/* The new-comment box: a small card beside the pin, so the comment is written where it is left. */
§ .sb-c-pop { position: absolute; left: 0; top: 0; visibility: hidden; width: 280px; max-width: calc(100vw - 16px); margin: 0; padding: 10px; border: 1px solid var(--sb-line-2); border-radius: var(--sb-r-3); background: var(--sb-paper); color: var(--sb-ink); font-size: var(--sb-fs-md); box-shadow: var(--sb-pop-shadow); pointer-events: auto; }
§ .sb-c-pop .sb-c-quote { margin: 0 0 8px; }
§ .sb-c-pop .sb-c-bar { padding: 0 0 8px; justify-content: flex-start; }
§ .sb-c-grow { flex: 1; }
§ .sb-c-pop .sb-c-msgs { padding: 0; max-height: 40vh; overflow: auto; scrollbar-width: thin; }
§ .sb-c-pop .sb-c-reply { padding: 10px 0 0; }
§ .sb-c-acts { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
§ .sb-c-link { padding: 0; border: 0; background: none; color: var(--sb-muted); font: inherit; font-size: var(--sb-fs-xs); cursor: pointer; }
§ .sb-c-link:hover { color: var(--sb-ink); text-decoration: underline; }
§ .sb-c-link.sb-bad { color: var(--sb-bad); }
§ .sb-c-item[data-on], § .sb-c-item[data-on]:hover { background: var(--sb-sel-c); color: var(--sb-sel-ink); }
§ .sb-c-outline { position: absolute; left: 0; top: 0; visibility: hidden; border: 2px solid var(--sb-accent); border-radius: var(--sb-r-1); background: var(--sb-accent-ring); }
/* Hidden with the rest of Switchboard, except inside a compare frame, where the pins are all there is. */
html[data-switchboard-off]:not([data-switchboard-off="frame"]) § .sb-c-layer { display: none; }
html[data-switchboard-placing], html[data-switchboard-placing] * { cursor: crosshair !important; }
html[data-switchboard-placing] § .sb-panel, html[data-switchboard-placing] § .sb-panel *, html[data-switchboard-placing] § .sb-pill * { cursor: default !important; }
/* A paragraph of explanation in a section: what this is and what to do next. */
§ .sb-note { margin: 0 0 10px; font-size: var(--sb-fs-sm); line-height: 17px; color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-note b { font-weight: 500; color: var(--sb-ink); }
§ .sb-note code { font-family: var(--sb-mono); font-size: var(--sb-fs-xs); color: var(--sb-ink); background: var(--sb-card); border-radius: var(--sb-r-1); padding: 1px 4px; }
§ .sb-set-l { display: flex; align-items: center; gap: 6px; font-size: var(--sb-fs-md); font-weight: 500; line-height: 18px; margin-bottom: 6px; }
§ .sb-set-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
§ .sb-set-row .sb-set-l { margin-bottom: 0; }
§ .sb-set-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--sb-accent); flex: none; }
§ .sb-set-cap { margin: 6px 0 0; font-size: var(--sb-fs-sm); line-height: 16px; color: var(--sb-muted); min-height: 16px; }
§ .sb-seg { display: flex; padding: 2px; border-radius: var(--sb-r-2); background: var(--sb-card); }
§ .sb-seg button { flex: 1; min-width: 0; height: 24px; padding: 0 6px; text-align: center; border: 0; border-radius: var(--sb-r-2-in); background: none; color: var(--sb-muted); font-size: var(--sb-fs-sm); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
§ .sb-seg button:hover { color: var(--sb-ink); }
§ .sb-seg button[data-on] { background: var(--sb-paper); color: var(--sb-ink); box-shadow: 0 0 0 1px var(--sb-edge); }
§ .sb-seg button:disabled, § .sb-set-sw:disabled { opacity: .5; cursor: default; }
§ .sb-set-sw { position: relative; width: 30px; height: 18px; flex: none; border: 0; border-radius: 999px; background: var(--sb-edge); padding: 0; cursor: pointer; transition: background var(--sb-t) ease-out; }
/* The switch is drawn small; the area that takes a click is a little larger than it. */
§ .sb-set-sw::before { content: ""; position: absolute; inset: -4px -2px; }
§ .sb-set-sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--sb-paper); transition: transform var(--sb-t) var(--sb-ease); }
§ .sb-set-sw[aria-checked="true"] { background: var(--sb-ink); }
§ .sb-set-sw[aria-checked="true"]::after { transform: translateX(12px); }
§ .sb-scen { display: block; width: 100%; padding: 8px 10px; margin-bottom: 4px; border: 0; border-radius: var(--sb-r-2); background: var(--sb-card); color: var(--sb-ink); text-align: left; font-size: var(--sb-fs-md); line-height: 18px; cursor: pointer; }
§ .sb-scen:hover { background: var(--sb-card-hover); }
§ .sb-scen[data-on] { background: var(--sb-sel-c); }
§ .sb-scen b { display: block; font-weight: 500; }
§ .sb-scen span { display: block; font-size: var(--sb-fs-sm); line-height: 16px; color: var(--sb-muted); }
§ .sb-scen[data-on] span { color: var(--sb-ink); }
§ .sb-set-foot { display: flex; justify-content: space-between; gap: 8px; padding: 12px 4px 4px; border-top: 1px solid var(--sb-line); }
§ .sb-set-foot .sb-btn:disabled { opacity: .5; cursor: default; }
§ .sb-pill-sep { height: 1px; margin: 3px 6px; background: var(--sb-line); }
§ .sb-foot { flex: none; display: flex; padding: 6px 14px 10px; color: var(--sb-muted); }
§ .sb-foot-keys { display: inline-flex; align-items: center; gap: 4px; }
§ .sb-sec { display: flex; align-items: center; gap: 4px; width: 100%; height: 28px; margin-top: 10px; padding: 0 6px; border-radius: var(--sb-r-2); font-family: var(--sb-mono); font-size: var(--sb-fs-label); font-weight: 500; letter-spacing: .04em; text-transform: uppercase; color: var(--sb-muted); background: none; border: 0; text-align: left; cursor: pointer; }
§ .sb-sec + .sb-sec { margin-top: 2px; }
§ .sb-sec:hover { color: var(--sb-muted); background: var(--sb-hover-c); }
§ .sb-sec .sb-n { font-weight: 450; font-variant-numeric: tabular-nums; color: var(--sb-faint); margin-left: 2px; }
§ .sb-sec .sb-car { width: 12px; height: 12px; display: grid; place-items: center; transition: transform var(--sb-t) var(--sb-ease); }
§ .sb-sec .sb-car svg { width: 10px; height: 10px; }
§ .sb-sec[aria-expanded="true"] .sb-car { transform: rotate(90deg); }

/* rows: each branch is a block. Tree lines drop from under the parent's status icon and turn into each child at icon height. */
§ .sb-node { display: flex; align-items: stretch; }
§ .sb-g { position: relative; width: 24px; flex: none; }
§ .sb-g::before, § .sb-g::after { content: ""; position: absolute; left: 16px; border: 0 solid var(--sb-line-2); }
§ .sb-g-pass::before, § .sb-g-tee::before { top: -4px; bottom: 0; border-left-width: 1px; }
§ .sb-g-tee::after, § .sb-g-elbow::before { top: -4px; height: 23px; width: 8px; border-left-width: 1px; border-bottom-width: 1px; }
§ .sb-row { position: relative; flex: 1; min-width: 0; padding: 10px 12px 10px 9px; margin-bottom: 4px; border-radius: var(--sb-r-2); background: var(--sb-card); color: var(--sb-ink); cursor: pointer; transition: background-color var(--sb-t-fast) ease-out; }
§ .sb-row:hover { background: var(--sb-card-hover); }
/* The branch you are on: a darker sage block, with a medium-weight name. Its icons take deeper shades so they still reach 3:1. */
/* On the darker block of the current branch the orange ring is too close in tone; ink reads. */
§ .sb-row[data-cur]:focus-visible { outline-color: var(--sb-ink); }
§ .sb-row[data-cur] { background: var(--sb-sel-c); color: var(--sb-sel-ink); --sb-prog-dot: var(--sb-prog-dot-sel); --sb-rev-dot: var(--sb-rev-dot-sel); --sb-arch-dot: var(--sb-arch-dot-sel); }
§ .sb-row[data-cur] .sb-nm { font-weight: 500; }
§ .sb-row:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
§ .sb-row .sb-top { display: flex; align-items: center; gap: 8px; height: 18px; }
§ .sb-row .sb-ic { cursor: default; color: var(--sb-muted); }
§ .sb-row .sb-nm { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--sb-fs-name); line-height: 18px; font-weight: 400; transition: color var(--sb-t-fast) ease-out; }
§ .sb-row .sb-when { flex: none; font-family: var(--sb-mono); font-size: var(--sb-fs-xs); line-height: 1; font-weight: 500; color: var(--sb-muted); font-variant-numeric: tabular-nums; white-space: nowrap; transition: opacity var(--sb-t-fast) ease-out; }
§ .sb-row[data-cur] .sb-when { color: var(--sb-sel-ink); }
§ .sb-more { width: 24px; height: 24px; border-radius: var(--sb-r-1); border: 0; background: none; color: var(--sb-muted); cursor: pointer; flex: none; line-height: 1; opacity: 0; transition: opacity var(--sb-t-fast) ease-out; padding: 0; display: grid; place-items: center; }
§ .sb-more svg { width: 16px; height: 16px; display: block; }
§ .sb-row .sb-more { position: absolute; right: 6px; top: 7px; pointer-events: none; }
§ .sb-row:hover .sb-more, § .sb-row:focus-visible .sb-more, § .sb-row:has(.sb-more[aria-expanded="true"]) .sb-more, § .sb-more:focus-visible { opacity: 1; pointer-events: auto; }
§ .sb-row:hover .sb-when, § .sb-row:focus-visible .sb-when, § .sb-row:has(.sb-more[aria-expanded="true"]) .sb-when { opacity: 0; }
§ .sb-more:hover, § .sb-more[aria-expanded="true"] { background: var(--sb-hover-c); color: var(--sb-ink); }
/* No hover on a touch screen: keep the menu button on show, beside the time, with a finger-sized target. */
@media (hover: none) {
  § .sb-row .sb-more { position: static; opacity: 1; pointer-events: auto; width: 32px; height: 32px; margin: -7px -6px -7px 2px; }
  § .sb-row .sb-when { opacity: 1 !important; }
}
§ .sb-row .sb-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 0 22px; }
§ .sb-chip { display: inline-flex; align-items: center; gap: 4px; height: 19px; padding: 0 6px; border-radius: var(--sb-r-1); background: var(--sb-paper); color: var(--sb-muted); font-family: var(--sb-mono); font-size: var(--sb-fs-label); line-height: 1; font-weight: 500; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; }
§ .sb-chip svg { width: 11px; height: 11px; flex: none; }
§ .sb-chip.sb-bad { background: var(--sb-accent); color: var(--sb-on-ink); }
§ .sb-row[data-cur] .sb-chip:not(.sb-bad) { background: var(--sb-sel-chip); color: var(--sb-sel-ink); }

/* new-branch form: sits at the top of the list */
§ .sb-new { margin: 2px 0 6px; padding: 8px; border-radius: var(--sb-r-2); background: var(--sb-paper); border: 1px solid var(--sb-line-2); box-shadow: 0 1px 1px var(--sb-shade-1); }
§ .sb-new-from { margin: 0 0 6px 2px; font-size: var(--sb-fs-sm); line-height: 16px; color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-new-from b { font-weight: 550; color: var(--sb-ink); }
§ .sb-new-row { display: flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px; border-radius: var(--sb-r-2); border: 1px solid var(--sb-line-2); background: var(--sb-paper); color: var(--sb-muted); font-size: var(--sb-fs-md); }
§ .sb-new-row:focus-within { border-color: var(--sb-accent); box-shadow: 0 0 0 2px var(--sb-accent-ring); }
§ .sb-new-row input { flex: 1; min-width: 0; height: 100%; margin: 0; padding: 0; border: 0; outline: none; background: none; box-shadow: none; font: inherit; color: var(--sb-ink); }
§ .sb-new-row input::placeholder { color: var(--sb-muted); }
§ .sb-new-msg { margin-top: 6px; font-size: var(--sb-fs-sm); line-height: 16px; color: var(--sb-muted); overflow-wrap: anywhere; }
§ .sb-new-msg.sb-bad { color: var(--sb-bad); }
§ .sb-new-act { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
§ .sb-btn:disabled { opacity: .5; cursor: default; }
§ .sb-btn.sb-primary { background: var(--sb-ink); color: var(--sb-on-ink); border-color: var(--sb-ink); }
§ .sb-btn.sb-primary:hover:not(:disabled) { background: var(--sb-ink-hover); }
§ .sb-btn.sb-del { background: var(--sb-bad); color: var(--sb-on-ink); border-color: var(--sb-bad); }
§ .sb-btn.sb-del:hover:not(:disabled) { background: var(--sb-bad-hover); }
§ .sb-mi.sb-danger, § .sb-mi.sb-danger > svg { color: var(--sb-bad); }
§ .sb-row[data-local] .sb-nm { color: var(--sb-muted); }
§ .sb-row[data-local] { cursor: default; }

/* empty, error, loading */
§ .sb-empty { padding: 20px 12px; text-align: center; color: var(--sb-muted); font-size: var(--sb-fs-md); line-height: 1.5; }
§ .sb-empty b { display: block; color: var(--sb-ink); font-size: var(--sb-fs-md); font-weight: 500; margin-bottom: 2px; overflow-wrap: anywhere; }
§ .sb-empty .sb-e-ic { display: grid; place-items: center; width: 32px; height: 32px; margin: 0 auto 10px; border-radius: var(--sb-r-2); border: 1px dashed var(--sb-line-2); color: var(--sb-faint); }
§ .sb-empty .sb-e-ic svg { width: 16px; height: 16px; }
§ .sb-error { display: flex; align-items: flex-start; gap: 8px; margin: 4px 0 6px; padding: 8px 8px 8px 10px; border-radius: var(--sb-r-2); background: var(--sb-bad-soft); color: var(--sb-bad-ink); font-size: var(--sb-fs-sm); line-height: 16px; }
§ .sb-error .sb-ic { color: var(--sb-bad); height: 16px; }
§ .sb-error .sb-msg { flex: 1; min-width: 0; overflow-wrap: anywhere; }
/* The same block, said calmly: this page is an older deployment of its branch. */
§ .sb-error.sb-older { background: var(--sb-hover); color: var(--sb-ink); align-items: center; }
§ .sb-error.sb-older .sb-ic { color: var(--sb-muted); }
§ .sb-btn { height: 24px; padding: 0 10px; border-radius: var(--sb-r-2); border: 1px solid var(--sb-line-2); background: var(--sb-paper); color: var(--sb-ink); font-size: var(--sb-fs-sm); font-weight: 500; cursor: pointer; box-shadow: 0 1px 1px var(--sb-shade-1); display: inline-flex; align-items: center; flex: none; }
§ .sb-btn:hover { background: var(--sb-card); }
§ .sb-skel { display: flex; align-items: center; gap: 8px; height: 38px; margin-bottom: 4px; padding: 0 9px; border-radius: var(--sb-r-2); background: var(--sb-card); }
§ .sb-skel i { display: block; border-radius: var(--sb-r-2); background: var(--sb-shade-2); animation: sb-pulse 1.4s ease-in-out infinite; }
§ .sb-skel i:nth-child(1) { width: 14px; height: 14px; border-radius: 50%; flex: none; }
§ .sb-skel i:nth-child(2) { height: 10px; flex: 1; max-width: 160px; }
§ .sb-skel i:nth-child(3) { width: 18px; height: 10px; flex: none; margin-left: auto; }
@keyframes sb-pulse { 50% { opacity: .5; } }

/* toasts */
§ .sb-toasts { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; display: flex; flex-direction: column; gap: 8px; pointer-events: none; width: 360px; max-width: calc(100vw - 32px); }
§ .sb-toast { pointer-events: auto; display: flex; align-items: flex-start; gap: 10px; background: var(--sb-paper); color: var(--sb-ink); font-size: var(--sb-fs-md); line-height: 18px; padding: 10px 8px 10px 12px; border-radius: var(--sb-r-2); box-shadow: var(--sb-pop-shadow); animation: sb-tin var(--sb-t) var(--sb-ease); overflow-wrap: anywhere; }
§ .sb-toast .sb-t-ic { width: 16px; height: 18px; display: grid; place-items: center; flex: none; color: var(--sb-rev-dot); }
§ .sb-toast .sb-t-ic svg { width: 16px; height: 16px; }
§ .sb-toast.sb-err .sb-t-ic { color: var(--sb-bad); }
§ .sb-toast .sb-t-tx { flex: 1; min-width: 0; }
§ .sb-toast .sb-t-x { width: 18px; height: 18px; flex: none; border: 0; background: none; border-radius: var(--sb-r-2); color: var(--sb-faint); cursor: pointer; display: grid; place-items: center; padding: 0; }
§ .sb-toast .sb-t-x:hover { background: var(--sb-hover); color: var(--sb-ink); }
§ .sb-toast .sb-t-x svg { width: 12px; height: 12px; }
§ .sb-toast.sb-out { opacity: 0; transform: translateY(4px); transition: opacity var(--sb-t) ease-out, transform var(--sb-t) ease-out; }
@keyframes sb-tin { from { opacity: 0; transform: translateY(8px) scale(.98); } }

/* row menu */
§ .sb-menu { position: fixed; z-index: 2147483100; width: 280px; max-height: 70vh; overflow: auto; background: var(--sb-paper); border-radius: var(--sb-r-2); padding: 4px; box-shadow: var(--sb-pop-shadow); opacity: 0; transform: scale(.97); transition: opacity var(--sb-t-fast) ease-out, transform var(--sb-t) var(--sb-ease); font-size: var(--sb-fs-md); }
§ .sb-menu[data-open] { opacity: 1; transform: none; }
§ .sb-mi { display: flex; flex-wrap: wrap; align-items: center; width: 100%; min-height: 30px; padding: 0 8px; border: 0; border-radius: var(--sb-r-2); background: none; text-align: left; font-size: var(--sb-fs-md); line-height: 18px; cursor: pointer; gap: 0 8px; color: var(--sb-ink); }
§ .sb-mi:hover, § .sb-mi:focus, § .sb-mi:focus-visible { background: var(--sb-hover); outline: none; }
§ .sb-mi > svg { width: 14px; height: 14px; flex: none; color: var(--sb-muted); display: block; }
§ .sb-mi .sb-mi-l { flex: 1; min-width: 0; }
§ .sb-mi .sb-sc { font-size: var(--sb-fs-sm); color: var(--sb-faint); min-width: 12px; text-align: right; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
§ .sb-mi .sb-chk { width: 14px; height: 14px; color: var(--sb-ink); flex: none; display: grid; place-items: center; }
§ .sb-mi .sb-chk svg { width: 14px; height: 14px; }
§ .sb-sub { width: 200px; }
§ .sb-mi .sb-mi-v { font-size: var(--sb-fs-sm); color: var(--sb-muted); }
§ .sb-mi .sb-chev { width: 14px; height: 14px; color: var(--sb-faint); flex: none; display: grid; place-items: center; }
§ .sb-mi .sb-chev svg { width: 14px; height: 14px; }
§ .sb-mi[data-sub-open] { background: var(--sb-hover); }
§ .sb-msep { height: 1px; background: var(--sb-line); margin: 4px -4px; }

/* pre-paint state (boot.ts sets the html attributes; data-boot marks the not-yet-hydrated shell) */
html[data-switchboard-dock="open"]:not([data-switchboard-off]) { --switchboard-dock: 376px; }
/* Make room for the docked panel: pad the host's <body>. On narrow screens the panel overlays the page instead. */
@media (min-width: 48rem) {
  html:not([data-switchboard-off]) body { padding-left: var(--switchboard-dock, 0px); box-sizing: border-box; }
}
html[data-switchboard-off="clean"] § { display: none; }
/* Touch-only devices (phones, tablets) have no ⌥H, so the panel could never be hidden there: it is not shown at all. */
@media (hover: none) and (pointer: coarse) {
  § { display: none !important; }
  html { --switchboard-dock: 0px !important; }
}
/* Before React runs the shell is closed; show it at once, without the slide, when the visitor left the panel open. */
html[data-switchboard-dock="open"]:not([data-switchboard-off]) § .sb-panel[data-boot] { transform: none; visibility: visible; transition: none; }
§ .sb-local { display: none; }
html[data-switchboard-local] § .sb-local { display: inline-flex; }
html[data-switchboard-cached] § .sb-skel i { visibility: hidden; }
§ .sb-row[data-go] { cursor: default; }

@media (prefers-reduced-motion: reduce) {
  § *, § *::before, § *::after { transition-duration: .01ms !important; transition-delay: 0s !important; animation-duration: .01ms !important; }
  § .sb-menu, § .sb-toast { transition: none; animation: none; }
  § .sb-skel i { animation: none; }
}
`;

/** The finished stylesheet text, every selector scoped under [data-switchboard]. */
export const SWITCHBOARD_CSS: string = SOURCE.replaceAll("§", "[data-switchboard]");
