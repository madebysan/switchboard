<h1>Switchboard</h1>

<p>A panel inside your coded prototype for switching between git branches,<br>
leaving comments on them and comparing two side by side.</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-3178c6" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-149eca" alt="React">
  <img src="https://img.shields.io/badge/Node.js-5fa04e" alt="Node.js">
</p>

<p><a href="INSTALL.md">Read the install guide</a></p>

![A wireframe prototype with Switchboard docked on the left: switching to a branch that recolours the page, pinning a comment to a card, then comparing the two branches side by side](assets/hero.gif)

Keep each idea on its own Git branch. Open the pill on the left of the prototype to see your alternatives.

- Click a branch to land on the same page of that version, with the panel still open.
- Pin a comment to anything on the page. It stays with that branch and that page.
- Put two branches next to each other, or one over the other, and scroll them together.

## How it works

Each branch runs on its own local server or deployment. Mark it In progress, In review, Approved or Archived. In review turns comments on. Copy open comments into a brief for a teammate or coding agent.

If the prototype offers controls for empty data or slow loading, Switchboard carries your choices across branches so you can compare the same situation.

Press ⌥B for branches, ⌥C to comment, ⌥S for configuration or ⌥H to hide the panel. Use Alt on Windows or Linux.

## Privacy

On your computer, Switchboard keeps comments, statuses and the branch list in the prototype’s Git folder. Your browser remembers your display name. New branches start without private files unless you choose which ones to copy.

Deployed access starts off. Connect your prototype’s sign-in or explicitly enable [public access](INSTALL.md#who-can-change-things). Anyone with access can read feedback and change statuses across the branches that share that storage.

A pin saves the page path, a few view settings and details of the selected element, including text. [Mark private content](INSTALL.md#comments) before sharing a prototype.

## Limits

- Phones and tablets get no panel. It needs a keyboard to hide.
- Comparing can't show a branch that sits behind a login wall, which is how Vercel protects previews by default. That side says so and offers to open in a new tab.
- Deployed use has been tried on Vercel only (December 2026). Other hosts need their own storage plugged in; the guide says how.
- The plain HTML starter uses Python 3. Windows support hasn’t been tested on a Windows machine.

## Install

You need a prototype in Git and Node.js with npm. Use Node 22.18 or later in the 22.x series, or Node 23.6 or newer. Install Switchboard’s dependencies in its own folder. The panel builds when you start it, so include development dependencies.

```bash
git clone https://github.com/madebysan/switchboard.git
cd switchboard
npm ci --include=dev
switchboard_dir="$PWD"
cd /path/to/your/prototype
node "$switchboard_dir/bin/switchboard.mjs" init
```

Check the settings, add the script tag that `init` prints to your pages in development and start the prototype as usual. In the same terminal as `init`, run `node "$switchboard_dir/bin/switchboard.mjs" start`. Open the prototype and press ⌥B (Alt+B on Windows or Linux). The [install guide](INSTALL.md#any-prototype-on-this-computer-the-switchboard-command) covers other stacks and troubleshooting.

Copy the [Switchboard skill](skills/switchboard/SKILL.md) into your coding agent’s skills folder. See the [install guide](INSTALL.md) for Next.js and deployment, or [report an issue](https://github.com/madebysan/switchboard/issues).

---

[MIT](LICENSE). The panel bundles React and the server function bundles the storage client. Both include their [third-party notices](THIRD_PARTY_NOTICES.md).

Made by [santiagoalonso.com](https://santiagoalonso.com)
