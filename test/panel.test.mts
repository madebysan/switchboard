// The panel itself, in a real browser. The server tests never draw anything; these load the built script on a page,
// as a prototype would, against the made-up branch list, and use it the way a person does.
//
// They need Google Chrome installed (the installed one is used, with its sandbox on) and are run with
// `npm run test:panel`. Nothing here talks to the network beyond this computer.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { buildScript } from "../scripts/build.mts";

const PAGE = (title: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <script src="/switchboard.js" data-api="/switchboard/api"></script>
    <style>body { font: 16px system-ui; margin: 0; } main { padding: 40px; }</style>
  </head>
  <body>
    <main>
      <h1 id="title">${title}</h1>
      <p id="intro">A page to try the panel on.</p>
      <button id="plain" type="button" onclick="this.dataset.pressed = '1'">A page button</button>
      <button id="open-modal" type="button" onclick="document.getElementById('modal').showModal()">Open dialog</button>
      <a id="other" href="/second">Second page</a>
      <dialog id="modal"><p id="modal-text">Inside a modal dialog.</p><button type="button" onclick="this.closest('dialog').close()">Close</button></dialog>
    </main>
    <script>
      // The prototype's own situation controls, handed to the panel.
      var setup = { rows: "roomy", loading: false };
      window.switchboard.registerSetup({
        controls: [
          { id: "rows", label: "Row height", group: "data", kind: "choice", default: "roomy", options: [{ value: "roomy", label: "Roomy" }, { value: "tight", label: "Tight" }] },
          { id: "loading", label: "Show as loading", group: "conditions", kind: "switch", default: false },
        ],
        get: function () { return setup; },
        set: function (patch) { setup = Object.assign({}, setup, patch); document.body.dataset.rows = setup.rows; window.switchboard.setupChanged(); },
        reset: function () { setup = { rows: "roomy", loading: false }; document.body.dataset.rows = "roomy"; window.switchboard.setupChanged(); },
      });
    </script>
  </body>
</html>`;

let server: Server;
let browser: Browser;
let origin = "";
let scratch = "";

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

before(async () => {
  // The made-up branch list, in development: no git, no storage, nothing outside this process.
  const env = process.env as Record<string, string | undefined>;
  env.SWITCHBOARD_MOCK = "1";
  env.NODE_ENV = "development";
  delete env.SWITCHBOARD_VERCEL_TOKEN;
  scratch = await mkdtemp(path.join(tmpdir(), "sb-panel-"));
  const script = await readFile(await buildScript(path.join(scratch, "switchboard.js")), "utf8");
  const { createSwitchboardRoutes } = await import("../src/server/handlers.ts");
  const routes = createSwitchboardRoutes({ project: "panel-test" });

  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", origin);
      if (url.pathname === "/switchboard.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(script);
      if (url.pathname.startsWith("/switchboard/api/")) {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers[k] = v;
        const request = new Request(`${origin}${url.pathname}${url.search}`, { method: req.method, headers, ...(req.method === "POST" ? { body: await bodyOf(req) } : {}) });
        const answer = await (req.method === "POST" ? routes.POST(request) : routes.GET(request));
        return res.writeHead(answer.status, { "content-type": "application/json" }).end(await answer.text());
      }
      res.writeHead(200, { "content-type": "text/html" }).end(PAGE(url.pathname === "/second" ? "Second page" : "First page"));
    })().catch((e: unknown) => {
      res.writeHead(500).end(String(e));
    });
  });
  await new Promise<void>((done) => server.listen(0, done));
  const address = server.address();
  origin = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, headless: true });
});

after(async () => {
  await browser?.close();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(scratch, { recursive: true, force: true });
});

/** A fresh browser profile on the test page, with the panel's script loaded. */
async function open(pathname = "/"): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(`${origin}${pathname}`);
  await page.getByRole("toolbar", { name: "Switchboard" }).waitFor();
  return page;
}

const api = async <T,>(page: Page, pathname: string, body?: unknown): Promise<T> =>
  page.evaluate(
    async ([p, b]) => {
      const res = await fetch(`/switchboard/api${p}`, b === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      return res.json();
    },
    [pathname, body] as const,
  ) as Promise<T>;

test("the pill shows on load, and Option-B opens the list with the branches nested under their parents", async () => {
  const page = await open();
  for (const name of ["Branches", "Compare", "Prototype configuration", "Copy a link to exactly this view"]) {
    await page.getByRole("toolbar", { name: "Switchboard" }).getByRole("button", { name }).waitFor();
  }
  await page.keyboard.press("Alt+KeyB");
  const tree = page.getByRole("tree", { name: "Branches" });
  await tree.getByRole("treeitem").first().waitFor();
  const rows = await tree.getByRole("treeitem").evaluateAll((els) => els.map((el) => [el.querySelector(".sb-nm")?.textContent, el.getAttribute("aria-level"), el.getAttribute("aria-current")]));
  const byName = Object.fromEntries(rows.map(([name, level, current]) => [name, { level, current }]));
  assert.equal(byName["main"]?.current, "true", "this page is main");
  assert.equal(byName["checkout-flow-v2"]?.level, "1");
  assert.equal(byName["compact-sheet"]?.level, "2", "a branch named after another sits under it");
  // The heading is read as "Branches", without the tag beside it.
  assert.equal(await page.locator("[data-switchboard] .sb-head h2").first().textContent(), "Branches");
  await page.context().close();
});

test("keyboard: arrows move through the list, right arrow opens a branch's menu, Escape closes it", async () => {
  const page = await open();
  await page.keyboard.press("Alt+KeyB");
  await page.getByRole("tree", { name: "Branches" }).getByRole("treeitem").first().waitFor();
  const focused = (): Promise<string | null> => page.evaluate(() => document.activeElement?.querySelector(".sb-nm")?.textContent ?? document.activeElement?.getAttribute("role") ?? null);
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "treeitem");
  const first = await focused();
  await page.keyboard.press("ArrowDown");
  const second = await focused();
  assert.notEqual(second, first, "focus moved to the next branch");
  await page.keyboard.press("ArrowRight");
  const menu = page.getByRole("menu").first();
  await menu.waitFor();
  assert.ok(await menu.getByRole("menuitem", { name: /Copy link/ }).isVisible());
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await page.context().close();
});

test("a status set from a branch's menu is saved and shown", async () => {
  const page = await open();
  await page.keyboard.press("Alt+KeyB");
  const row = page.getByRole("treeitem").filter({ hasText: "tour-rewrite" });
  await row.waitFor();
  await row.hover();
  await page.getByRole("button", { name: "Actions for lab/tour-rewrite" }).click();
  await page.getByRole("menuitem", { name: /Change status/ }).click();
  await page.getByRole("menuitemradio", { name: /Archived/ }).click();
  await page.waitForFunction(async () => {
    const list = await (await fetch("/switchboard/api/branches")).json();
    return list.branches.find((b: { name: string }) => b.name === "lab/tour-rewrite")?.status === "archived";
  });
  await page.context().close();
});

test("search narrows the list", async () => {
  const page = await open();
  await page.keyboard.press("Alt+KeyB");
  await page.getByRole("treeitem").first().waitFor();
  await page.getByRole("textbox", { name: "Search branches" }).fill("banner");
  await page.waitForFunction(() => document.querySelectorAll('[data-switchboard] [role="treeitem"]').length === 1);
  assert.match((await page.getByRole("treeitem").first().textContent()) ?? "", /remove-banner/);
  await page.context().close();
});

test("a comment: turned on, placed with a click, posted, listed, and still there after a reload", async () => {
  const page = await open("/?tab=details&code=discard#private-fragment");
  await api(page, "/branches/meta", { branch: "main", comments: true });
  await page.reload();
  await page.getByRole("toolbar", { name: "Switchboard" }).waitFor();
  await page.locator("#title").evaluate((el) => {
    const child = document.createElement("span");
    child.setAttribute("data-switchboard-private", "");
    child.textContent = "private detail";
    el.append(child);
  });
  const sent = page.waitForRequest((r) => r.url().includes("/api/comments") && r.method() === "POST" && r.postDataJSON().type === "create");
  await page.keyboard.press("Alt+KeyC");
  await page.getByRole("button", { name: "Click anything on the page" }).waitFor();
  await page.locator("#title").click();
  const card = page.locator(".sb-c-pop");
  await card.waitFor();
  // The first comment asks for a name, then the comment.
  await card.getByRole("textbox", { name: "Your name" }).fill("Tester");
  await card.getByRole("textbox", { name: "Comment" }).fill("Is this the right title?");
  await card.getByRole("button", { name: "Post" }).click();
  await page.locator(".sb-c-item").filter({ hasText: "Is this the right title?" }).waitFor();
  const request = await sent;
  assert.equal(request.postDataJSON().view, "?tab=details");
  assert.doesNotMatch(request.postData() ?? "", /private detail|discard|private-fragment|nearby/);
  assert.doesNotMatch(request.url(), /Tester|reader=/);
  assert.equal(await page.locator("#title").evaluate((el) => (el as HTMLElement).dataset.pressed ?? null), null);
  await page.reload();
  await page.keyboard.press("Alt+KeyB");
  await page.getByRole("toolbar", { name: "Switchboard" }).getByRole("button", { name: /^Comments/ }).click();
  await page.locator(".sb-c-item").filter({ hasText: "Is this the right title?" }).waitFor();
  // Its pin is on the page, and opening it shows the card, which Escape closes.
  await page.getByRole("button", { name: "Comment 1 by Tester" }).click();
  await page.locator(".sb-c-pop").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".sb-c-pop").waitFor({ state: "detached" });
  await page.context().close();
});

test("a comment without a mouse: Tab to something, Enter places it there, and the page does not act on the key", async () => {
  const page = await open();
  await api(page, "/branches/meta", { branch: "main", comments: true });
  await page.reload();
  await page.getByRole("toolbar", { name: "Switchboard" }).waitFor();
  await page.keyboard.press("Alt+KeyC");
  await page.getByRole("button", { name: "Click anything on the page" }).waitFor();
  await page.locator("#plain").focus();
  await page.keyboard.press("Enter");
  const card = page.locator(".sb-c-pop");
  await card.waitFor();
  assert.match((await card.locator(".sb-c-quote").textContent()) ?? "", /A page button/);
  assert.equal(await page.locator("#plain").evaluate((el) => (el as HTMLElement).dataset.pressed ?? null), null, "the button was not pressed");
  // Tab stays inside the card.
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".sb-c-pop") !== null), true);
  assert.equal(await page.locator("html").getAttribute("data-switchboard-placing"), null, "placing ends when the draft opens");
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await page.context().close();
});

test("a comment inside a modal dialog can be typed", async () => {
  const page = await open();
  await api(page, "/branches/meta", { branch: "main", comments: true });
  await page.reload();
  await page.getByRole("toolbar", { name: "Switchboard" }).waitFor();
  await page.locator("#open-modal").click();
  await page.keyboard.press("Alt+KeyC");
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-switchboard-placing"));
  await page.locator("#modal-text").click();
  const card = page.locator("#modal .sb-c-pop");
  await card.waitFor();
  await card.getByRole("textbox", { name: "Comment" }).fill("Typed inside the dialog");
  assert.equal(await card.getByRole("textbox", { name: "Comment" }).inputValue(), "Typed inside the dialog");
  await page.context().close();
});

test("Prototype configuration: Option-S opens it with focus inside, and a choice reaches the page", async () => {
  const page = await open();
  await page.keyboard.press("Alt+KeyS");
  await page.getByRole("button", { name: "Tight" }).waitFor();
  await page.waitForFunction(() => document.activeElement?.closest("[data-switchboard] .sb-panel") !== null);
  await page.getByRole("button", { name: "Tight" }).click();
  await page.waitForFunction(() => document.body.dataset.rows === "tight");
  assert.equal(await page.getByRole("button", { name: "Tight" }).getAttribute("aria-pressed"), "true");
  await page.context().close();
});

test("Compare: two branches load side by side, and neither is called unreachable", async () => {
  const page = await open("/?compare=main..lab/checkout-flow-v2");
  const frames = page.locator("[data-switchboard] iframe");
  await frames.nth(1).waitFor();
  assert.equal(await frames.count(), 2);
  for (const i of [0, 1]) {
    const frame = frames.nth(i).contentFrame();
    await frame.locator("#title").waitFor();
    // Inside a comparison a side shows the page, not a second panel.
    assert.equal(await frame.locator("[data-switchboard] .sb-pill").isVisible(), false);
  }
  // A side that didn't answer would say so after seven seconds.
  await page.waitForTimeout(7600);
  assert.equal(await page.locator(".sb-cmp-stuck").count(), 0);
  await page.getByRole("button", { name: "Stop comparing" }).first().click();
  await frames.first().waitFor({ state: "detached" });
  await page.context().close();
});

test("Option-H hides all of Switchboard and brings it back", async () => {
  const page = await open();
  const pill = page.getByRole("toolbar", { name: "Switchboard" });
  await page.keyboard.press("Alt+KeyH");
  await pill.waitFor({ state: "hidden" });
  await page.keyboard.press("Alt+KeyH");
  await pill.waitFor({ state: "visible" });
  await page.context().close();
});
