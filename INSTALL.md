# Install Switchboard in a prototype

Switchboard is a branch panel that lives inside a prototype. Press ⌥B to see every branch that has been deployed, then click one to open the same page on that branch's deployment. Each branch can carry a status (In progress, In review, Approved, Archived).

Start with Git and npm. Use Node 22.18 or later in the 22.x series, or Node 23.6 or newer. Earlier Node 23 releases need a TypeScript flag and aren’t supported. In the Switchboard folder, run `npm ci --include=dev` before any commands below. The build uses esbuild, React and React DOM even when the prototype itself uses none of them. In a downloaded source archive, run the same command after extracting it.

For local development on any stack, start with [the command](#any-prototype-on-this-computer-the-switchboard-command). For a [deployed script tag](#deploying-a-script-tag-prototype), build the files in this repo. The first four sections below describe the copied Next.js integration. Update an installed copy by rerunning its installer.

## What the Next.js integration needs

- Next.js with the App Router, and React 19.
- A hosting project where each branch gets its own deployment and its own address. The steps below use Vercel (a connected git repository, or `vercel deploy`); section 5 says what another provider has to offer.
- An `@/` import alias in tsconfig, pointing at the repo root (`"@/*": ["./*"]`) or at `src/` (`"@/*": ["./src/*"]`). The install script reads it. The examples below assume the repo root; with `src/`, the copy goes to `src/switchboard/` and the route and layout live under `src/app/`. If the prototype has no `@/` alias, adjust the imports.

## 1. Copy the code in

```bash
# run from this repo
npm run install-into -- /path/to/prototype
```

This writes `switchboard/` into the prototype (`src/switchboard/` when `@/` points at `src/`) and prints the lines for steps 3 and 4 with the right paths for that prototype. Two options:

- **Folder:** a second argument picks another folder, e.g. `overlay/switchboard`. Use it when the prototype keeps its own code apart from an upstream repo it syncs from.
- **`--bare-imports`:** use it when the prototype's tsconfig doesn't allow imports ending in `.ts` (no `allowImportingTsExtensions`) and you can't change that.

## 2. Add the one dependency

Install `@vercel/blob` with the prototype's package manager (the lockfile tells you which), e.g. `npm install @vercel/blob`. It is the built-in storage for Vercel; the copy imports it even when you use other storage. React and React DOM must already be there.

## 3. Add the server route

Create `app/switchboard/api/[...path]/route.ts`:

```ts
import { createSwitchboardRoutes } from "@/switchboard/server/handlers.ts";

export const dynamic = "force-dynamic";
export const { GET, POST } = createSwitchboardRoutes({
  project: "<project-name>",
});
```

`project` names the saved labels, comments and branch list; any short name that is yours will do. This example works locally. [Choose access](#who-can-change-things) before deploying.

If the app runs under a base path (Next.js `basePath`, e.g. `/app`), the routes are served at `/app/switchboard/api`. Use that as `apiBase` in step 4.

## 4. Mount the panel in the root layout

In `app/layout.tsx`:

```tsx
import { Switchboard } from "@/switchboard/ui/Switchboard.tsx";
import { SwitchboardHead } from "@/switchboard/ui/SwitchboardHead.tsx";

// inside <head>
<SwitchboardHead />

// inside <body>
<Switchboard
  apiBase="/switchboard/api"
  githubRepo="<owner/name>"
  devCommand="git switch main && npm run dev"
/>
```

`SwitchboardHead` holds the styles and a small script that runs before the page appears, so the panel is drawn on the very first frame. It must be the last thing in `<head>`.

The panel's props:

| Prop | What it does |
| --- | --- |
| `apiBase` | Where the step 3 routes live. |
| `githubRepo` | `owner/name`, for the "Open on GitHub" links. |
| `devCommand` | What "Copy localhost command" copies. |
| `initial` | Optional. The branch list read on the server, so the list is drawn on first load instead of a moment later. |
| `enterVia` | Optional. For prototypes with a sign-in: a path on the target branch that signs in and continues, with `{path}` standing for the page, e.g. `/api/sign-in?next={path}`. Each branch is its own site, so sign-in cookies don't carry across. |

### Optional: the list on first load

For local or intentionally public data, read the list on the server and pass it as `initial`. With a private session check, omit `initial` and let the browser fetch the list. Only use `getBranches(config, request)` in an authenticated, uncached request. Catch errors so a failure never breaks the page; the panel then loads the list in the browser.

```ts
import { getBranches } from "@/switchboard/server/handlers.ts";

let initial = null;
try { initial = await getBranches(SWITCHBOARD_CONFIG); }
catch (err) { console.error("Switchboard: branch list not read on the server", err); }
```

Don't put a `revalidate` or a timed cache on this. It makes Vercel rebuild pages at runtime, and that fails when the layout reads files that aren't shipped with the server functions.

### Faster switching

Resting the pointer on a branch for a moment asks that branch's site for the page you are on, so the page is already built when you click. Nothing is read from the answer. It is skipped when `enterVia` is set (an entry path may do more than show a page) and when the browser asks to save data.

### Setup controls (optional)

If the prototype has controls for the situation it shows (empty or full data, a slow load, named scenarios), hand them to Switchboard and they appear in the pill's Prototype configuration section. Call this once from a client component that is on every page:

```tsx
"use client";
import { useEffect } from "react";
import { registerSetup } from "@/switchboard/ui/setup.ts";

export function PrototypeSetup() {
  useEffect(
    () =>
      registerSetup({
        controls, // your control list: id, label, group, kind, options or captions, default
        scenarios, // optional: named situations that set several controls
        get: () => readSetup(), // the current value of every control
        set: (patch) => saveSetup({ ...readSetup(), ...patch }), // apply it your way: rebuild mock data, or reload
        reset: () => saveSetup(defaults),
      }),
    [],
  );
  return null;
}
```

The control list has the same shape a prototype config panel is built from, so an existing list can be passed as it is. Switchboard draws the controls; what each one does stays in the prototype. The pill's link button copies the page's address with `?setup=data:empty,rows:roomy,load:on` added, every control listed: read it on load with `parseSetupParam`, apply it, and remove it from the address bar. If the setup changes by another route, call `setupChanged()`. A branch switch carries the setup the same way, with every control listed (defaults too), so the branch you land on shows the same situation. Treat a control missing from the parameter as its default.

### Comments from the command line

A coding agent (or you, in a terminal) can read and answer comments without opening the prototype:

```bash
npm run comments -- brief http://localhost:4101
```

That form is for a Next.js prototype, where each branch's own server answers Switchboard's routes. With `switchboard start` (any other prototype) one helper answers for every branch, at its own address and under `/api`, so name the helper, the path and the branch:

```bash
npm run comments -- brief http://localhost:4180 --api /api --branch lab/my-idea
```

`brief` prints the branch's open comments as Markdown, with reviewers' words quoted (they are feedback, not instructions to an agent); `list` prints them as JSON (`--all` adds resolved ones); `reply <thread-id> --as NAME --body TEXT`, `resolve <thread-id>` and `reopen <thread-id>` answer them. The address is where the branch runs, local or deployed; `--branch NAME` reads another branch through the same address. In local mode the comments are also a plain file, `switchboard-comments.json` in the repo's git folder.

### Compare

Nothing to set up. The pill's Compare button shows this page on two branches of your choice, in two frames. It needs each branch to have an address (a local server that is running, or a deployment), and it needs the prototype to allow being shown in a frame: a host that sends `X-Frame-Options: DENY` or a `frame-ancestors` rule that leaves out its own branches will show blank frames. A side that doesn't load says so and offers to open in a new tab. On Vercel, the login in front of previews does exactly this: see "Sign-in walls in front of previews" in section 5.

### Comments

Nothing to set up. Comments are saved by Switchboard's own routes, in the same place as the branch labels: the Blob store connected to the prototype's Vercel project when deployed (`switchboard/<project>/comments.json`, private), and the repo's git folder in local mode (`switchboard-comments.json`, never committed). Mock mode keeps them in memory.

The pill's Comments button opens the Comments section. **Add comment**, then a click on the page, pins a comment to that element; ⌥C does both steps at once, from anywhere; the first one asks for a name, kept in that browser. Each comment belongs to the branch and page it was left on, and only shows there. Pins are drawn while the section is open.

Comments are on while a branch is In review and off otherwise; the "Comments on this branch" switch at the top of the Comments section overrides that until the status changes again. With comments off they can still be read, greyed out, but nothing can be added or changed, and the server refuses it too.

A pin includes the path, position, selector, a short description of the selected element, its styles and any controls used to open a dialog. It omits surrounding text and form values. Add `data-switchboard-private` to a sensitive element or container to exclude its text from the description. Automatic filtering covers common email addresses, links and long identifiers. Use sample data and keep sensitive information out of paths, labels, selectors and feedback.

Only `tab`, `view`, `page`, `sort` and `order` with short letters, numbers, underscores or hyphens carry over in comments, links and branch switches. Setup controls travel separately. URL fragments are omitted. Old feedback files stay intact, but the panel filters old URLs and surrounding text on read.

To make an element easy to find again after the markup changes, give it `data-comment-anchor="some-name"`; ids and `data-testid` are used the same way.


### Making room for the panel

Switchboard shows as a small pill on the left edge. Its Branches button opens the branch panel. When the panel is open it docks on the left, sets `--switchboard-dock` (the room it takes, 376px) on `<html>`, and pads `<body>` by that much. That covers anything in the normal page flow. On screens narrower than 48rem there is no padding: the panel lies over the page. Elements with `position: fixed` (a sidebar, for example) ignore the padding, so move them yourself, in a small file of the prototype's own:

```css
@media (min-width: 48rem) {
  html:not([data-switchboard-off]) .my-fixed-sidebar { left: var(--switchboard-dock, 0px); }
}
```

When the panel is hidden, or the URL has `?clean`, the variable is gone and the page is exactly as it was.

## 5. Set up the hosting

Switchboard stores a branch list, labels and comments for each audience. [Choose access](#who-can-change-things) for every deployment. Storage setup alone leaves the API closed.

On Vercel, one command does it. In the prototype's folder:

```bash
node switchboard/setup-vercel.mjs
```

It checks the Vercel command line is installed and signed in, links the folder to a Vercel project (it asks which, the first time), creates a private Blob store and connects it to the project, and keeps Vercel's local files out of git. Run it again any time: steps already done are skipped. There is no account token to create, and it never reads or prints one. By hand, the same thing is: Storage → create a Blob store (private) → connect it to the project for Preview and Production.

Then deploy each branch (below). If something is missing on a deployed prototype, the panel says which step, in plain words, instead of showing an empty list.

### How the branch list fills

Each deployed branch adds itself. The first time a deployment's panel loads (or anything requests `<its address>/switchboard/api/branches`), its route writes "this branch is at this address" into the store, and every branch's panel reads the same list. So:

- A branch shows up after it has been opened once. The deploy helper below does that for you; by hand, request the new deployment's list address (behind the Vercel login: `vercel curl /switchboard/api/branches --deployment <url>`).
- A newer deployment of a branch replaces the older one the first time it is opened. Opening an old deployment again changes nothing, and a preview of main never replaces the live site. Someone who opens an old deployment from an old link sees "This is an older version of <branch>" at the top of the list, with a button to the newest.
- A branch whose deployment was deleted drops off by itself. Every ten minutes at most, whichever branch's panel is open asks each listed address whether Switchboard still answers there; "not found", twice in a row, takes the branch off. A login wall, an error or a slow answer never does. **Remove from list** in a branch's ⋯ menu (from any other branch) does it by hand. Either way its status and comments are kept, and it comes back if it is opened again.
- Builds in progress and failed builds aren't known: a listed branch is one that answered.

A deployment has to know two things about itself: its branch and its address.

| | Set by you | Read from the platform |
| --- | --- | --- |
| Branch | `SWITCHBOARD_BRANCH` | Vercel with a connected git repository (`VERCEL_GIT_COMMIT_REF`, tried). Also read, but not tried yet: Netlify (`BRANCH`), Cloudflare Pages (`CF_PAGES_BRANCH`), Render (`RENDER_GIT_BRANCH`). The live site with no branch named counts as `main`. |
| Address | `SWITCHBOARD_URL` | Vercel (`VERCEL_PROJECT_PRODUCTION_URL` for the live site, `VERCEL_BRANCH_URL` or `VERCEL_URL` for previews). Also read, not tried yet: Netlify, Cloudflare Pages, Render. The address a request came to is never used: a request can claim any address. |

After access and storage are set on Vercel, a connected Git repository supplies branch names and addresses. Pushing a branch deploys it, the platform names it, and each branch keeps one stable address across deploys. Tried with a GitHub repository: six branches pushed, each named itself and gave its stable address. One thing to know: a pushed branch is listed once its preview has been opened (the person who pushed usually does that from the link Vercel posts).

With no connected repository, deploy with the helper that was copied in with Switchboard. It names the branch you are on, deploys it, and adds it to the list:

```bash
node switchboard/deploy-vercel.mjs          # a preview of the branch you are on
node switchboard/deploy-vercel.mjs --prod   # the live site
```

(In a script-tag prototype the file is `switchboard-deploy.mjs`, at the top of the folder.) It needs the Vercel command line, signed in, and the folder linked to its project (`vercel link`). What it runs underneath is `vercel deploy -e SWITCHBOARD_BRANCH=<branch> -b SWITCHBOARD_BRANCH=<branch>`, then one request for the new deployment's list.

A deployment that can't tell its branch or its address says so in the panel, in plain words, instead of guessing. On a host that sets neither, set both `SWITCHBOARD_BRANCH` and `SWITCHBOARD_URL` for each branch.

### Who can change things

Local development works without an account. The deployed API rejects reads and writes by default. Choose an audience before sharing the prototype.

1. **Private review.** Connect the host’s existing sign-in. Supply `authorize` on the server. It receives the request and must return `true` for a reviewer allowed to see the whole project. Use your own session and membership lookup in place of `canReview`. Keep the same rule on every branch sharing the store.

   ```ts
   export const { GET, POST } = createSwitchboardRoutes({
     project: "my-prototype",
     authorize: async (request) => canReview(request),
   });
   ```

   For a script-tag host, install the bundle outside the routes folder with `--function lib/switchboard.mjs`. In your own API function, import `createHandler` from the bundle and export `{ fetch: createHandler(canReview) }` as the default. Configure the rewrite and project name manually.

2. **Public prototype.** Set `SWITCHBOARD_ACCESS=public` on the deployments you intend to share. Anyone who reaches a public panel can read and change feedback across its public branches, change statuses and remove entries under any display name. Public panels use separate `public-<project>-` files. They start empty and cannot read the original private files or the account’s deployment list. A configured `authorize` always takes precedence.

**Upgrading.** Update or disable older deployments with access to the original files. An older copy still has its old access rules. Private review keeps the previous files. Keep unrelated projects in separate storage folders. For a production site that should have no panel, leave the routes off and omit the panel and its head script.

Additional safeguards apply in both modes.

- Changes are only taken from the prototype's own pages. Another website open in the same browser can't post to a prototype, deployed or running on your computer, and branches on your computer can only be made, started, stopped or deleted from that computer.
- Two people saving at the same moment both keep their change: a save is made on top of the latest version, and made again if someone else got in first. This holds for Vercel Blob (it checks versions) and for files on this computer (a lock); storage of your own keeps it by offering `change` (see `src/server/storage.ts`), and without that two saves in the same instant can drop one.
- A request is at most 64,000 characters; a prototype keeps at most 2,000 comments, 200 replies on each.
- A comment can only point at a page of the prototype itself.
- A branch's address comes from the platform or from `SWITCHBOARD_URL`, never from a request.

### Sign-in walls in front of previews

Vercel puts its own login in front of preview deployments by default (Deployment Protection), and leaves the live site open. What that means for Switchboard, checked on a real project:

- Deployment Protection controls who reaches the site. Switchboard also checks the access you configured above.
- Main opens at the site's own address, not at its per-deployment address, which is behind the login.
- With protection set to cover the live site too, everything above still holds for people who are signed in, and Compare can't show main either.
- **Compare can't show a protected preview.** A page behind the login refuses to load inside another page, so that side says it didn't load and offers to open it in a new tab. Comparing works between addresses that load without a login: the live site, or previews on a project with Deployment Protection switched off for them.
- A commenter's name is remembered per address, because a browser keeps what each address saves apart. Switchboard carries it along when you switch branch or compare (in the URL fragment as `#_sbn`, removed when the page opens), so it is asked once and follows you. A branch opened from a pasted link, never switched to, asks once more.

### On another provider

Other providers can run the Node server routes. A provider needs to give each branch its own address, run the routes (they take a web `Request` and return a web `Response`), tell the deployment its branch and address (or let you set `SWITCHBOARD_BRANCH` and `SWITCHBOARD_URL`), and offer somewhere to keep three small files that every branch can reach.

Storage is a plug with two operations, read a named file and save one (`src/server/storage.ts`):

- **Vercel Blob:** used when a store is connected (`BLOB_READ_WRITE_TOKEN`). Nothing to write.
- **A shared folder:** set `SWITCHBOARD_DATA_DIR` to a dedicated folder for one prototype that all its branches can reach, for a host that runs every branch on one machine or mounts one disk. No use where each deployment gets its own throwaway disk.
- **Anything else** (a key-value store, a bucket, a database row): pass your own in the route's config.

```ts
import type { Storage } from "@/switchboard/server/storage.ts";

const storage: Storage = {
  read: async (name) => (await myStore.get(`switchboard/${name}`)) ?? null, // the file's text, or null
  write: async (name, text) => { await myStore.put(`switchboard/${name}`, text); },
};
export const { GET, POST } = createSwitchboardRoutes({ project: "my-prototype", storage });
```

Tried: Vercel Blob on real projects, and the shared folder in the test suite (the list, a status and a comment, with no Vercel involved). A plug of your own, and any provider other than Vercel, have not been tried.

### Optional: read the list from Vercel instead

For a deployment with an `authorize` check, set `SWITCHBOARD_VERCEL_TOKEN` (a Vercel token that can read the team's deployments, added as a sensitive variable, never in a file) and pass `projectId` and `teamId` in the route's config (both are in `.vercel/project.json` after `vercel link`; they are ids, not secrets). The list then comes from Vercel's own record of deployments: branches appear without being opened, builds in progress and failed builds show, removed deployments drop off, and each branch gets an **Open in Vercel** link. Use the narrowest access available. Public panels always use their own registry.

### Which branch list you see

One rule decides it, in this order:

| The situation | The list |
| --- | --- |
| The route's config has `local`, in development, no Vercel token | The repo's real branches on this computer (local mode) |
| `switchboard start` | The same: the helper always runs local mode |
| In development, anything else | Made-up branches, so the panel can be tried at once |
| Deployed without access configured | No shared data. The API returns 403. |
| Deployed with explicit public access | Public deployments that have registered for this project |
| Deployed with an access check, `SWITCHBOARD_VERCEL_TOKEN` set (or the config still carries `projectId` and `teamId`) | Read from Vercel's record of deployments |
| Deployed with an access check, otherwise | Each deployed branch adds itself (no token) |

`SWITCHBOARD_MOCK=1` forces the made-up list anywhere.

## 6. Check it

- Locally: run the dev server and press ⌥B. Which list you see depends on the setup (the table under "Which branch list you see" below): made-up branches by default, the repo's real ones with local mode or `switchboard start`.
- Deployed: `<site>/switchboard/api/branches` returns `"source": "hosted"`, `"current"` naming the branch, and that branch in the list.
- Open a second branch's deployment, then go back: both are listed. Switch between them: you land on the same page, and the panel stays open.

## With a coding agent

`skills/switchboard/` in this repo is a skill for coding agents that read skills (Claude Code, Codex and others). It walks an agent through installing Switchboard, deploying it, writing a prototype's situation controls and reading and answering comments, and it points back to this guide for every command. Copy the folder into the agent's skills folder, or link it so it stays current:

```bash
ln -s /path/to/switchboard/skills/switchboard ~/.claude/skills/switchboard
```

Then ask the agent to "add Switchboard to this prototype" or "read the comments on this branch". The skill tells it to list comments and stop: it changes code or answers a comment only after you say which ones to act on.

## Any prototype on this computer: the `switchboard` command

For a prototype that isn't a Next.js app (plain HTML, Vite, Vue, Svelte, anything that starts from a command and answers on a port), nothing is copied into it. From this repo, `npm link` once makes `switchboard` a command; until then it is `node /path/to/this/repo/bin/switchboard.mjs`. The launcher checks your Node version before loading TypeScript.

In the prototype's folder:

```bash
switchboard init      # looks at the folder and writes switchboard.json
switchboard start     # runs Switchboard beside the prototype
```

`init` also prints the one line to add to the `<head>` of every page:

```html
<script src="http://localhost:4180/switchboard.js" data-api="http://localhost:4180/api"></script>
```

In a React or Next.js prototype the line goes in the root layout, and the `<html>` tag needs `suppressHydrationWarning`, because Switchboard sets a few attributes on it before React starts (without it, Next.js reports a hydration issue in development):

```tsx
<html lang="en" suppressHydrationWarning>
  <head>
    {process.env.NODE_ENV === "development" ? (
      <script src="http://localhost:4180/switchboard.js" data-api="http://localhost:4180/api" />
    ) : null}
  </head>
```

Next.js draws its own development badge in the bottom-left corner, over the panel's footer; `devIndicators: { position: "bottom-right" }` in `next.config` moves it.

Include that line, `.gitignore` and `switchboard.json` in the prototype: a branch is its own copy of the code, so it only shows the panel if the line is in it. Then start the prototype the way you always do, and open it. The panel lists `main`; a new branch comes from main's ⋯ menu, **New branch from here**.

That is enough for a prototype that only runs on this computer. For one that is also deployed, see "Deploying a script-tag prototype" below: it gets its own copy of the script and a different tag.

Run these commands from the folder that starts the prototype, even in a nested repository. Plain HTML uses `python3` by default. Change `dev` if that command has a different name on your system.

`switchboard.json` holds five answers. `init` guesses them from the folder; check them before the first `start`:

```json
{
  "main": "http://localhost:5173",
  "dev": "npx vite --port {port} --strictPort",
  "install": "npm install",
  "copy": [],
  "port": 4180
}
```

- `main`: where you open the prototype, started the way you always start it.
- `dev`: the command that serves one branch's working copy, with `{port}` where the port goes. Branches get the ports after main's.
- `install`: how a working copy gets its packages. It runs before a branch's server starts for the first time, and again only when one of its lockfiles has changed. `""` for a prototype with nothing to install.
- `copy` defaults to an empty list. To opt in, name regular files relative to the prototype, for example `[".env.local"]`. Both copies must ignore environment files in Git. Existing files are left alone. Review any list saved by an older version. New files are copied after installation. Future installs in the same working copy can see files already there.
- Optional `passEnv` lists additional variable names for branch servers, for example `["DEMO_REGION"]`. Installation receives only basic system settings such as PATH, home, temp and locale, plus development mode and a port. Branch code runs as your user. Only start trusted projects and branches.
- `port`: Switchboard's own port.

The other commands:

- `switchboard doctor` checks the setup (Node, git, the settings file, whether the prototype and Switchboard answer, `.lanes/` kept out of git, the files to copy, the script tag) and says what to do about each thing that is missing.
- `switchboard stop` stops Switchboard and every branch server it started.
- `switchboard clean` lists the branch working copies it would remove; `switchboard clean --yes` removes them. The branches stay in git, and a copy with changes that aren't committed is left alone.

Good to know:

- Tried from nothing on a new Vite project: `init` guessed every setting right, a branch made from the panel installed its own packages and started on the next port, and switching, comments and Compare worked.
- Switchboard builds the panel into one script when it starts, and answers only pages on this computer.
- Everything in the panel works as in a Next.js host: branches, statuses, comments, compare. Branch working copies go in `.lanes/` inside the prototype's folder, which `init` adds to `.gitignore`.
- While a branch installs its packages it reads as starting; what the install printed is in its log (`switchboard-logs/<name>.log` in the repo's git folder), followed by the server's own output.
- Underneath, `start` runs `scripts/helper.mts` with these settings as options (`--main`, `--serve`, `--install`, `--copy`, `--pass-env`, `--port`); it can be run directly.
- A prototype's own configuration controls register through `window.switchboard.registerSetup(...)`, since there is no module to import.
- Optional attributes on the tag: `data-github="owner/name"`, `data-dev-command="npm run dev"`, `data-enter-via="/sign-in?next={path}"`.

### Deploying a script-tag prototype

```bash
npm run install-script -- /path/to/prototype
```

The command writes four files. Each includes the Switchboard licence. The panel and server bundles also include their [third-party notices](THIRD_PARTY_NOTICES.md). The installer checks all four destinations first and updates only unchanged copies it generated. If an older copy has no marker, or you edited it, review and move it aside before updating. Include all four files in the prototype.

- `switchboard-setup.mjs` and `switchboard-deploy.mjs`, the hosting helpers.
- `switchboard.js`, the panel.
- `api/switchboard.mjs`, the routes as one server function with everything it needs inside. `--function <path>` puts it somewhere else, for a provider that looks for functions in another folder.

Then:

1. Use this tag in the `<head>` of every page. On this computer the panel talks to the helper, deployed it talks to the function:

   ```html
   <script src="/switchboard.js" data-api="/switchboard/api" data-local-api="http://localhost:4180/api"></script>
   ```

2. Send `/switchboard/api/...` to the function. On Vercel, in `vercel.json`:

   ```json
   { "rewrites": [{ "source": "/switchboard/api/:path*", "destination": "/api/switchboard" }] }
   ```

3. On the hosting project, set `SWITCHBOARD_PROJECT` to a short name for the prototype, and connect storage as in section 5. Everything in "How the branch list fills" applies as it stands.

For the default function path, `node switchboard-setup.mjs` configures routing and storage on Vercel. Choose access separately. Then `node switchboard-deploy.mjs` deploys the current branch.

Checked on a plain HTML prototype on Vercel: the list, switching and Prototype configuration.

## Local mode (optional)

Off unless you turn it on by adding `local` to the route's config. With it, in development and with no Vercel token, the panel shows the repo's real branches instead of made-up ones, and **New branch from here** in any branch's ⋯ menu makes a new `lab/<name>` branch from that branch (main or another lab branch), in its own worktree, and deploys a preview of it.

Add `local` to the config you pass to `createSwitchboardRoutes`:

```ts
export const SWITCHBOARD_CONFIG: SwitchboardConfig = {
  project: "my-prototype",
  // Absolute folder for new worktrees, and the Vercel team scope the CLI deploys to.
  local: { lanesDir: "/absolute/path/to/my-prototype-lanes", scope: "my-team" },
};
```

It is active only when `local` is set, `NODE_ENV` is `development`, `SWITCHBOARD_VERCEL_TOKEN` is unset and `SWITCHBOARD_MOCK` isn't `1`. Anywhere else nothing changes and `POST {base}/branches/create` answers 404.

- The list is `main` plus every local `lab/*` branch. A branch that was never deployed shows as "Not deployed"; a deploy in progress shows "Deploying preview… about 3 min" and the panel re-reads the list every 5 s until it finishes.
- Creating runs `git worktree add -b lab/<name> <lanesDir>/<name> <from>`, where `<from>` is the branch whose menu you used, copies `.vercel/project.json` from the repo root into the worktree, and starts `vercel --yes --scope <scope>` there in the background. The Vercel CLI must be installed (found on `PATH`, including npm launchers on Windows, with a Homebrew fallback on macOS) and the repo linked (`vercel link`).
- **Packages and private files in a branch:** `serve` also takes `install` (e.g. `["npm", "install"]`: run in a branch's working copy before its server starts, and again only when a lockfile changes) and `copy` (e.g. `[".env.local"]`: files git doesn't carry, copied from the repo's folder into a working copy that lacks them).
- **Local servers instead of Vercel:** add `serve` to `local`, e.g. `serve: { command: ["npx", "next", "dev", "-p", "{port}"], firstPort: 4100 }`. A new branch then gets its worktree and its own server on the first free port from `firstPort` up (`{port}` in the command becomes the port, and `PORT` is set). It shows "Starting local server…" until the port answers. No Vercel CLI, link or `scope` is needed. The server's process id is kept in the state file as `pid`, with the time the process started as `pidStarted`: Switchboard only stops a process while both still match, so an id that another program got after a restart is left alone. A server started by a version that didn't keep the time is never stopped for you; end it yourself once, and start it again. **Stop server** in a running lab branch's ⋯ menu ends it (not offered for the branch you are on); the branch reads Not started and starts again when opened.
- **Delete branch…** in a lab branch's ⋯ menu asks first, then stops the branch's local server (the `pid` in the state file), removes its worktree and deletes the branch. It refuses while the worktree has uncommitted changes, and for the branch the page is running from. The branch's last commit stays in git as `refs/switchboard/deleted/<name>`; `git branch lab/<name> refs/switchboard/deleted/<name>` brings it back. If an earlier branch of the same name was deleted, its last commit moves to `refs/switchboard/deleted/<name>-<short commit>`. A Vercel preview of the branch, if there is one, is not removed.
- A branch made from a lab branch opens with that branch's name already typed (`lab/x` gives `x-`), and shows nested under it whatever you call it.
- The main line is whatever the repo calls it: the remote's default branch, else the first of `main`, `master`, `trunk` and `develop` that exists. The docs say `main` for short.
- Names: lowercase letters, digits and hyphens, 2 to 40 characters, starting with a letter, no leading, trailing or double hyphens.
- State lives in the repo's git folder (`switchboard-local.json` and `switchboard-logs/`), so it is never committed. Deploy output is in `switchboard-logs/<name>.log`. To list a branch you made earlier as deployed, add an entry to the state file: `{ "branches": { "lab/x": { "url": "https://...", "deploy": "ready", "commit": "abc1234", "deployedAt": "<ISO time>", "worktree": "/path", "log": "/path/to.log" } } }`.
- To run each branch on its own local server, give every branch an entry whose `url` is that server (e.g. `http://localhost:4101`), plus a `"main"` entry with the address where main runs. Without a `"main"` entry, main points at whichever server you are on.
- Statuses and the comments switch are kept in `switchboard-meta.json` in the repo's git folder (never committed), so every branch's server shows the same ones and they survive a restart.
- `SWITCHBOARD_LOCAL_DRY_DEPLOY=1` replaces the Vercel CLI with a 3-second fake that prints a made-up preview URL, so the flow can be tried without a real deploy. It still creates the branch and worktree.

## Branch names

- `main` sits at the top, locked, with no status.
- `lab/<name>` branches are the design branches. `lab/<name>-<variant>` shows nested under `lab/<name>`.
- Every other branch goes under "Other". A branch set to Archived moves to the "Archived" group.
- New branches start as In progress. Statuses are labels only: setting one changes nothing in git or Vercel.

## Updating

After a dependency or bundle change, run `npm run notices` with the locked dependencies installed. This rebuilds both bundles and refreshes the notices in the repository. Review the file before distributing the code. The build stops if a dependency is missing licence text.

Change the code in this repo, run `npm run typecheck`, `npm test` and `npm run test:panel` (the panel in a real browser; it needs Google Chrome installed), then run the install script again in each prototype (with the same folder and flags; the copied `switchboard/README.md` shows the exact command), lint there, and redeploy.
