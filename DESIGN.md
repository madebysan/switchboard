# Design

Switchboard's look is called Ledger: a near-white panel holding grey blocks with no outlines, sharp corners, small labels in mono capitals, and a darker grey block for the thing you are on. Orange is kept for keyboard focus, a failed build and "changed from the default". A white pill on the left edge is the way in.

This file is the design system for everything Switchboard draws: the pill, the branch panel, the Setup tab, and the comments and compare surfaces as they move in. It has three layers, and a change should start at the highest one that covers it.

## How to change the look

1. **Tokens first.** Every colour, corner, type size and timing is a `--sb-` variable in the token block at the top of `src/ui/styles.ts`. To make the panel warmer, tighter or slower, change the token, and every surface follows. A test fails if a rule below that block writes a raw colour, corner, size or timing.
2. **Then components.** If a token can't express the change, change the component's one rule (the tables below say which class that is). Don't restyle a component for one screen; add a named variant if a second look is truly needed.
3. **Then rules.** If the change is about behaviour or about what may appear where, it belongs in Rules, with who decided it and when.

A new surface is built from the components here. If it needs something that isn't here, add the component to this file in the same change.

## Tokens

### Colour

| Token | Value | Used for |
| --- | --- | --- |
| `--sb-canvas`, `--sb-paper` | `#fbfbfb` | The panel; menus, forms and buttons on it |
| `--sb-card` | `#efefef` | A block: branch row, scenario, search field, segmented track |
| `--sb-card-hover`, `--sb-hover` | `#e6e6e6` | A hovered block or menu row |
| `--sb-sel-c` | `#d1d1d1` | The selected block: the branch you are on, the active scenario |
| `--sb-ink` | `#1f1f1f` | Text; the pill; primary buttons; tooltips |
| `--sb-muted` | `#646464` | Secondary text, times, captions, labels (4.5:1 on a block) |
| `--sb-faint` | `#9c9c9c` | Decoration only: never text that must be read |
| `--sb-line` | `#dcdcdc` | Dividers inside the panel |
| `--sb-line-2` | `#bebebe` | Tree lines and dividers |
| `--sb-edge` | `#8a8a8a` | The edge of a control someone has to find: a dropdown, a switch that is off, the chosen half of a pair. 3.3:1 on the panel |
| `--sb-accent` | `#f54e00` | Keyboard focus, a failed build, the changed-from-default dot |
| `--sb-bad`, `-hover`, `-soft`, `-ink` | `#d23f00`, `#b02f25`, `#fdecea`, `#8c2a22` | Delete, and the load-error banner |

### On ink

For anything drawn on the pill, a primary button or a tooltip.

| Token | Value | Used for |
| --- | --- | --- |
| `--sb-on-ink` | `#fff` | Text and icons; the lit pill button's fill |
| `--sb-on-ink-muted` | white at 72% | A resting pill icon |
| `--sb-on-ink-hover` | white at 10% | A hovered pill button |
| `--sb-on-ink-line` | white at 18% | The pill's divider |
| `--sb-ink-hover` | `#3a3a3a` | A hovered primary button |

### Status

Status is shown by a coloured dot. Colour is the only visual cue, so the status is always also in the row's tooltip and its accessible label. Each colour reaches 3:1 on a block.

| Status | On a block | On the selected block |
| --- | --- | --- |
| In progress | `--sb-prog-dot` `#b36b00` | `--sb-prog-dot-sel` `#8f5600` |
| In review | `--sb-rev-dot` `#23874b` | `--sb-rev-dot-sel` `#1c6e3d` |
| Approved | `--sb-appr-dot` `#1f1f1f` | the same |
| Archived | `--sb-arch-dot` `#7c7c7c` | `--sb-arch-dot-sel` `#5e5e5e` |

### Type

Switchboard loads no fonts. `--sb-font` is IBM Plex Sans and `--sb-mono` is Source Code Pro, each falling back to the system's.

| Token | Size | Used for |
| --- | --- | --- |
| `--sb-fs-label` | 10.5px | Mono capitals: group headings, chips, tags |
| `--sb-fs-xs` | 11px | Times, key caps |
| `--sb-fs-sm` | 12px | Captions, buttons, segmented options |
| `--sb-fs-md` | 13px | Body: menus, forms, control labels |
| `--sb-fs-name` | 14px | Branch names |

Names are regular weight; the selected one is medium (500). Bold is kept for a panel title and for the name inside a confirmation.

### Corners, motion, size

| Token | Value | Used for |
| --- | --- | --- |
| `--sb-r-1` | 2px | Chips, tags |
| `--sb-r-2`, `--sb-r-2-in` | 4px, 3px | Blocks, buttons, fields, menus; and what sits inside one |
| `--sb-r-3`, `--sb-r-3-in` | 8px, 5px | The pill; and its buttons |
| `--sb-t-fast` | 120ms | Hover, fades |
| `--sb-t` | 150ms | State changes: a switch, a toast |
| `--sb-t-slide` | 240ms | The panel and the pill moving |
| `--sb-ease` | strong ease-out | Every movement |
| panel | 320px wide | `--switchboard-dock` is 376px: the panel plus the pill's gutter |
| block gap | 4px | Between blocks in a list |

Reduced-motion settings turn every transition off.

## Components

| Component | Class | What it is |
| --- | --- | --- |
| Pill | `.sb-pill` | The white bar on the left edge. One button per section, a divider, then actions |
| Pill button | `.sb-pill-b` | 34px square icon button; a grey block while its section is open; an orange dot (`.sb-pill-dot`) when something differs from the default |
| Panel | `.sb-panel` | The docked surface: a head, one section's body, the shortcut footer |
| Panel head | `.sb-head` | Mono-capital title, optional tags, the close button (`.sb-close`) |
| Tag | `.sb-tag` | A small fact about the whole panel: Local, Mock data |
| Search field | `.sb-search` | A block-coloured field with an icon; orange ring while focused |
| Block row | `.sb-row` | A branch: status dot, name, time, and ⋯ on hover. Selected with `data-cur` |
| Tree guides | `.sb-g` | The lines that join a child branch to its parent |
| Chip | `.sb-chip` | A second-line fact on a block: Starting, Build failed (`.sb-bad`), Not started |
| Group heading | `.sb-set-h`, `.sb-sec` | Mono capitals above a group; `.sb-sec` is the collapsible kind |
| Scenario | `.sb-scen` | A block with a title and a caption; selected with `data-on` |
| Segmented control | `.sb-seg` | Two to four exclusive options on a block-coloured track |
| Switch | `.sb-set-sw` | On is ink, off is `--sb-edge` |
| Changed dot | `.sb-set-dot` | 6px orange dot before a label that differs from its default |
| Caption | `.sb-set-cap` | One muted line under a control, saying what the current choice shows |
| Button | `.sb-btn` | 24px high, outlined. `.sb-primary` is ink, `.sb-del` is red |
| Form card | `.sb-new` | The one outlined surface: a short form inside the list (new branch, delete) |
| Menu | `.sb-menu`, `.sb-mi` | A row's actions, with key hints |
| Key cap | `.sb-kbd` | A keyboard key |
| Tooltip | `.sb-tip` | Ink chip from a `data-tip` attribute |
| Toast | `.sb-toast` | A short confirmation or error, bottom right |
| Empty and error | `.sb-empty`, `.sb-error` | Nothing to show, and a failed load with Retry |

## Rules

- **Pill and panel:** a small white pill (the panel's paper, with a hairline and a soft shadow) sits at the vertical centre of the left edge. It is all that shows by default. Its Branches button opens the branch panel: 320px wide, docked on the left, pushing the host page by setting `--switchboard-dock` (376px: the panel plus the pill's gutter) on `<html>`, with the pill moving out beside it. The panel closes from its ✕, from the pill, or with Esc while focus is in it, and stays as it was across a branch switch. The pill gets a button per section as each is built (comments, compare, setup); today it has Branches, Comments, Compare, Prototype configuration (when the prototype has controls) and Copy link. ⌥H hides and shows all of Switchboard and is the only way to do that; the two keys sit at the bottom of the panel, and their tooltip says what they do.
- **Search:** a field at the top of the panel filters branches by name. While it has text the list is flat, with full names, newest first. Esc clears it.
- **Touch-only devices:** phones and tablets get no panel at all. They have no ⌥H, so it could not be hidden, and the panel would cover most of a phone.
- **A branch is a block,** not a line: status dot, name, and how long ago it was last edited. No outline; blocks are separated by a 4px gap.
- **Only facts Switchboard already has go on a block:** status, last-edited time, and the build's state. Nothing is inferred from what a branch contains.
- **Second line only when needed:** a chip appears under the name for a build in progress, a failed build, or a branch that was never deployed (Not started when the panel can start its local server by a click). Otherwise a block is one line.
- **Status is a dot,** never a text label: amber (In progress), green (In review), ink (Approved), grey (Archived), and a lock for main. Its tooltip gives the status and the last-edited time. The shaped icons (half ring, check, ×) were dropped as too busy in a list; the same dot is used in the ⋯ menu.
- **Nesting:** a child is indented 24px. A line drops from under its parent's status icon and turns into the child at the height of the child's icon; the line carries on past a nested group to reach a later sibling. Under its parent a branch drops the parent's name (`orders-bulk` under `orders` shows as `bulk`); the tooltip has the full name. Indent stops at three levels.
- **Hover:** the block darkens and ⋯ takes the place of the time. The name does not change colour.
- **Menu:** Change status (a flyout, keys 1–4), Open clean view, Open on GitHub (only when a repository is named), Compare with this page, Copy link. On main: Open on GitHub, Open live site, Copy localhost command. In local mode every menu also has New branch from here, which opens the name form at the top of the list, and lab branches have Delete branch… (red, last), which asks for a yes in the same place. A lab branch whose local server Switchboard is running, other than the current one, has Stop server. On a deployed prototype whose branches add themselves to the list, every branch but the current one has Remove from list.
- **Shortcuts:** Option plus the section's letter: ⌥B Branches, ⌥C leave a comment, ⌥S Prototype configuration, each shown in its pill button's tooltip. ⌥H hides and shows all of Switchboard and is the only way to do that; its keys sit at the bottom of the panel. None of them fire while typing in a field. (⌥B used to hide everything.)
- **Pill buttons:** muted icons on paper; hover is the card grey; the open section is a light grey block, the card grey of a scenario card, with its icon in ink (the darker grey of the current branch was tried and was too heavy).
- **Compare:** the panel holds the choices (a Left and a Right branch, each a dropdown, with Swap sides; then the view, the width and Move together); the page area is covered by a stage with one frame per branch, each headed by its branch name in mono. The stage sits beside the panel and under the pill, and stays up while another section is open; the pill's Compare button carries an orange dot while a comparison is running. Stop comparing is in both the panel and the stage's header. (san, 2026-12-19.)
- **Counts and unread:** a branch row shows its open comments as a small mono count with the chat icon, before the time. Muted by default; ink with an orange dot when something is new for the reader. The same dot marks a new thread in the list and the pill's Comments button. Orange stays the "needs your attention" colour.
- **Dropdowns:** `.sb-select` inside `.sb-select-wrap`: mono text, the browser's arrow replaced by a chevron 10px in from the right edge.
- **Comments while comparing:** the Comments section lists the two sides under their own headings (Left · branch, Right · branch) and has one Add comment for both; the pins, the composer and the thread card are drawn inside the side they belong to. A side whose branch has comments off shows its comments greyed and takes no new ones. (san, 2026-12-19.)
- **Comments section:** the Comments button is always on the pill and opens the section; its icon is dimmed on a branch with comments off. The panel holds Add comment and the list of all the branch's comments (This page, Other pages, Resolved folded away). Writing and reading happen on the page, in a small card beside the pin: a new comment is written there, and clicking a comment in the list or its pin goes to it and opens its thread there, with replies, Resolve, Copy and Delete. The list's footer has Copy all comments (every open comment on the branch, as a brief for an agent). The open comment is marked in the list. The page holds the pins (ink circles numbered per branch, orange when selected or hovered, hollow when their element is gone) and, while placing, an orange outline on the element under the pointer. A pin sits up and to the right of the clicked point so it never covers it. Pins show only while the section is open. Comments follow the status (on while In review); the "Comments on this branch" switch at the top of the section is the override, and the only place to change it. Off is read-only, not hidden: the list and pins go grey, threads still open, and Add comment, Reply, Resolve and Delete are gone. (comments are dealt with in the panel, like Setup, and only ever for the branch you are on.)
- **Setup tab** (shown to people as "Prototype configuration")**:** shows only when the prototype has handed over its controls (`src/ui/setup.ts`). Switchboard draws them in its own look; the prototype still owns what each control does. Order: Scenario, then each group in the order the prototype lists them, then Reset everything. The pill's link button is the one way to share a view: it copies the branch, the page and the setup together. A choice is a segmented control with a caption for the selected option; a switch is a row with a caption. A control that differs from its default gets an orange dot, and so does the pill's Setup button. A control the prototype says can't be used shows disabled, with the reason as its caption. The setup travels with a branch switch: comparing the same situation on two branches is the point, so it replaces what the other branch had saved.
- **One panel, one section at a time:** the pill's section buttons share the panel. Clicking the lit one closes the panel; clicking another swaps the section.

## History

- 2026-12-19: the design system took this shape (tokens, components, rules) so that comments, setup and compare are built from the same parts. All raw values in the stylesheet moved onto tokens.
- 2026-12-19: the pill replaced the always-open panel.
- 2026-12-19: the palette went from olive sage to plain greys, and orange left hover and the current branch (a grey-blue was tried and was too blue; an ink block for the current branch was tried and dropped).
- 2026-12-18: Ledger replaced the first grey, outlined look.
