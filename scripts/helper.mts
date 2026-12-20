// The Switchboard helper: for a prototype that has no server of its own to host Switchboard's routes
// (plain HTML, a static site, any stack that isn't Next.js). It runs beside the prototype on this computer and gives
// it everything a Next.js host gets from its route file: the branch list, statuses, comments, new and deleted
// branches, and a local server per branch. It also serves the panel itself as one script.
//
//   node scripts/helper.mts <prototype-repo> --main http://localhost:5173 --serve "python3 -m http.server {port}"
//
// Then the prototype needs one line in its <head>, on every page:
//
//   <script src="http://localhost:4180/switchboard.js" data-api="http://localhost:4180/api"></script>
//
// --main   where the main branch's own server runs (required): the address the prototype is opened at.
// --serve  the command that serves one branch's working copy, with {port} where the port goes. Without it,
//          branches can be listed and labelled but not started from the panel.
// --install  the command that installs a working copy's packages, e.g. "npm install": run before a branch's server
//            starts, and again only when its lockfiles change.
// --copy   files git doesn't carry that the prototype needs, comma-separated, e.g. ".env,.env.local": copied from
//          the prototype's folder into each branch's working copy.
// --pass-env  extra environment variable names to pass to the branch server, comma-separated.
// --port   the helper's own port (default 4180).  --first-port  where branch servers start (default: main's port + 1).
// --lanes  where branch working copies go (default: <prototype-repo>/.lanes).  --project  a name for it (default: the folder's).
// Local use only: it answers pages on this computer (localhost) and nothing else.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildScript } from "./build.mts";

const USAGE = `Usage: node scripts/helper.mts <prototype-repo> --main http://localhost:5173 [--serve "command {port}"] [--install "command"] [--copy a,b] [--pass-env NAME,OTHER] [--port 4180] [--first-port N] [--lanes DIR] [--project NAME]`;

function fail(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
}

const words: string[] = [];
const flags: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i] ?? "";
  if (!a.startsWith("--")) words.push(a);
  else {
    const value = process.argv[++i];
    if (value === undefined) fail(`${a} needs a value.`);
    flags[a.slice(2)] = value;
  }
}
const repoArg = words[0];
if (!repoArg) fail("Say which prototype this is for: the path to its repo.");
const repo = path.resolve(repoArg);
if (!flags.main) fail("Say where the main branch runs, e.g. --main http://localhost:5173.");
let mainOrigin: string;
try {
  mainOrigin = new URL(flags.main).origin;
} catch {
  fail(`"${flags.main}" isn't a web address.`);
}
const port = Number(flags.port ?? 4180);
const mainPort = Number(new URL(mainOrigin).port || 80);
const firstPort = Number(flags["first-port"] ?? mainPort + 1);
if (![port, firstPort].every((n) => Number.isInteger(n) && n > 0 && n < 65536)) fail("--port and --first-port must be port numbers.");

// The routes read git from the working directory and only offer local mode in development.
try {
  process.chdir(repo);
} catch {
  fail(`Can't open ${repo}. Is that the prototype's folder?`);
}
(process.env as Record<string, string>).NODE_ENV = "development";
delete process.env.SWITCHBOARD_VERCEL_TOKEN;
delete process.env.SWITCHBOARD_MOCK;

const { createSwitchboardRoutes } = await import("../src/server/handlers.ts");
const { splitCommand, localRawBranches, repoPaths } = await import("../src/server/local.ts");
const { root } = await repoPaths(repo);
const routes = createSwitchboardRoutes({
  project: flags.project ?? path.basename(repo),
  projectId: "",
  teamId: "",
  local: {
    lanesDir: flags.lanes ? path.resolve(flags.lanes) : path.join(repo, ".lanes"),
    ...(flags.serve
      ? {
          serve: {
            command: splitCommand(flags.serve),
            directory: path.relative(root, process.cwd()),
            passEnv: flags["pass-env"]?.split(","),
            firstPort,
            ...(flags.install ? { install: splitCommand(flags.install) } : {}),
            ...(flags.copy ? { copy: flags.copy.split(",").map((f) => f.trim()).filter(Boolean) } : {}),
          },
        }
      : {}),
  },
});

const script = await readFile(await buildScript(), "utf8");

const isLocal = (origin: string | undefined): origin is string => {
  if (!origin) return false;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  } catch {
    return false;
  }
};

/**
 * The pages that may talk to the helper: the prototype's main branch and the branches it is running. Another app
 * on this computer, on some other port, is not one of them.
 */
async function prototypePages(): Promise<Set<string>> {
  const pages = new Set([mainOrigin]);
  try {
    for (const b of await localRawBranches(mainOrigin)) if (b.url) pages.add(new URL(b.url).origin);
  } catch {
    // The list can't be read just now: main alone is still right.
  }
  return pages;
}

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = req.headers.origin;
  // The prototype's own pages call the helper from their ports; nothing else may.
  const ours = isLocal(origin) && (await prototypePages()).has(new URL(origin).origin);
  if (ours) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, x-switchboard-reader");
  }
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const refuse = (status: number, error: string): void => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, error }));
  };
  // The helper is for this computer only. A request that reached it under another name (a site pointing its own
  // address at 127.0.0.1) is turned away, and so is a change sent by a page that isn't on this computer.
  let calledAs = "";
  try {
    calledAs = new URL(`http://${req.headers.host ?? ""}`).hostname;
  } catch {
    calledAs = "";
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(calledAs)) return refuse(403, "The Switchboard helper only answers on this computer.");
  if (req.method === "POST") {
    if (origin !== undefined && !ours) return refuse(403, "The Switchboard helper only takes changes from this prototype's own pages.");
    if (req.headers["sec-fetch-site"] === "cross-site" && !ours) return refuse(403, "The Switchboard helper only takes changes from this prototype's own pages.");
    if (!(req.headers["content-type"] ?? "").toLowerCase().includes("application/json")) return refuse(415, "Send changes as JSON (Content-Type: application/json).");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  if (req.method === "GET" && url.pathname === "/switchboard.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" }).end(script);
    return;
  }
  if (!url.pathname.startsWith("/api/") || (req.method !== "GET" && req.method !== "POST")) {
    res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, error: "Not found." }));
    return;
  }
  // The routes take main's address from the request's own, so they are asked as if the request came to main's server.
  const request = new Request(`${mainOrigin}${url.pathname}${url.search}`, {
    method: req.method,
    headers: {
      "content-type": req.headers["content-type"] ?? "application/json",
      "x-switchboard-reader": String(req.headers["x-switchboard-reader"] ?? ""),
    },
    ...(req.method === "POST" ? { body: (await bodyOf(req)).toString("utf8") } : {}),
  });
  const answer = await (req.method === "GET" ? routes.GET(request) : routes.POST(request));
  let text = await answer.text();
  if (req.method === "GET" && url.pathname === "/api/branches" && answer.ok) {
    // One helper answers for every branch's page, so "the branch this page is on" is the one whose address is asking.
    const body = JSON.parse(text) as { current: string | null; branches: { name: string; url: string | null }[] };
    const page = origin ?? req.headers.referer;
    if (page) {
      const host = new URL(page).host;
      body.current = body.branches.find((b) => b.url !== null && new URL(b.url).host === host)?.name ?? null;
      text = JSON.stringify(body);
    }
  }
  res.writeHead(answer.status, { "content-type": "application/json", "cache-control": "no-store" }).end(text);
}

const server = createServer((req, res) => {
  handle(req, res).catch((e: unknown) => {
    console.error("Switchboard helper error", e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "The Switchboard helper hit an unexpected error. Check its terminal." }));
  });
});
server.on("error", (e: NodeJS.ErrnoException) => {
  fail(e.code === "EADDRINUSE" ? `Port ${port} is already in use. Pick another with --port.` : `The helper couldn't start: ${e.message}`);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Switchboard helper for ${repo}`);
  console.log(`  main branch: ${mainOrigin}`);
  console.log(`  add to every page's <head>:`);
  console.log(`  <script src="http://localhost:${port}/switchboard.js" data-api="http://localhost:${port}/api"></script>`);
});
