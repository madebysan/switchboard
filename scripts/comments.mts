// Read and answer a prototype's comments from the command line, for a coding agent or a person in a terminal.
// It talks to the prototype's own Switchboard routes, so it works the same for a local server and a deployed branch.
//
//   node scripts/comments.mts list    <prototype-url> [--branch NAME] [--all]
//   node scripts/comments.mts brief   <prototype-url> [--branch NAME]
//   node scripts/comments.mts reply   <prototype-url> <thread-id> --as NAME --body TEXT
//   node scripts/comments.mts resolve <prototype-url> <thread-id>
//   node scripts/comments.mts reopen  <prototype-url> <thread-id>
//
// <prototype-url> is where the branch runs, e.g. http://localhost:4101. The branch is the one that address serves
// unless --branch names another. --api changes the routes' path (default /switchboard/api).
// list prints JSON (open threads; --all adds resolved ones). brief prints the open threads as Markdown.
// Errors go to stderr as one plain sentence, with exit code 1.
import type { BranchesResponse, CommentAction, CommentThread } from "../src/contract.ts";
import { agentBrief } from "../src/ui/brief.ts";

const USAGE = `Usage:
  node scripts/comments.mts list    <prototype-url> [--branch NAME] [--all]
  node scripts/comments.mts brief   <prototype-url> [--branch NAME]
  node scripts/comments.mts reply   <prototype-url> <thread-id> --as NAME --body TEXT
  node scripts/comments.mts resolve <prototype-url> <thread-id>
  node scripts/comments.mts reopen  <prototype-url> <thread-id>
Options: --api PATH (default /switchboard/api)`;

class UsageError extends Error {}

function parse(argv: string[]): { words: string[]; flags: Record<string, string | true> } {
  const words: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (!a.startsWith("--")) words.push(a);
    else if (a === "--all") flags.all = true;
    else {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${a} needs a value.`);
      flags[a.slice(2)] = value;
    }
  }
  return { words, flags };
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new Error(`Couldn't reach ${new URL(url).origin}. Is the prototype running there? (${e instanceof Error ? e.message : String(e)})`);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error(`${url} didn't answer with JSON (HTTP ${res.status}). Check the address and --api.`);
  }
  if (!res.ok) {
    const why = typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : `HTTP ${res.status}`;
    throw new Error(why);
  }
  return body as T;
}

async function main(): Promise<void> {
  const { words, flags } = parse(process.argv.slice(2));
  const [command, address, threadId] = words;
  if (!command || !address) throw new UsageError("Say what to do and where the prototype runs.");
  let origin: string;
  try {
    origin = new URL(address).origin;
  } catch {
    throw new UsageError(`"${address}" isn't a web address. Use something like http://localhost:4100.`);
  }
  const api = `${origin}${typeof flags.api === "string" ? flags.api : "/switchboard/api"}`.replace(/\/+$/, "");
  const post = (action: CommentAction): Promise<{ threads: CommentThread[] }> =>
    call(`${api}/comments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) });

  if (command === "list" || command === "brief") {
    let branch = typeof flags.branch === "string" ? flags.branch : null;
    if (!branch) {
      const info = await call<BranchesResponse>(`${api}/branches`);
      // The branch this address serves: named by the server, or the one whose address this is.
      branch = info.current ?? info.branches.find((b) => b.url !== null && new URL(b.url).host === new URL(origin).host)?.name ?? null;
      if (!branch) throw new Error(`Couldn't tell which branch ${origin} serves. Name it with --branch.`);
    }
    const { threads } = await call<{ threads: CommentThread[] }>(`${api}/comments?branch=${encodeURIComponent(branch)}`);
    if (command === "brief") {
      const text = agentBrief(threads, origin, `${branch} at ${origin}`);
      console.log(text || `No open comments on ${branch}.`);
    } else {
      const text = JSON.stringify({ branch, threads: flags.all ? threads : threads.filter((t) => !t.resolved) }, null, 2);
      // JSON escapes most control characters but not these, and a terminal can still act on them.
      console.log(text.replace(/[\u007f-\u009f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
    }
    return;
  }

  if (!threadId) throw new UsageError(`${command} needs a thread id. Run list to see them.`);
  if (command === "reply") {
    if (typeof flags.as !== "string" || typeof flags.body !== "string") throw new UsageError("reply needs --as NAME and --body TEXT.");
    await post({ type: "reply", id: threadId, author: flags.as, body: flags.body });
    console.log(`Replied to ${threadId} as ${flags.as}.`);
  } else if (command === "resolve" || command === "reopen") {
    await post({ type: "resolve", id: threadId, resolved: command === "resolve" });
    console.log(`${command === "resolve" ? "Resolved" : "Reopened"} ${threadId}.`);
  } else {
    throw new UsageError(`Unknown command "${command}".`);
  }
}

try {
  await main();
} catch (e) {
  if (e instanceof UsageError) console.error(`${e.message}\n\n${USAGE}`);
  else console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
