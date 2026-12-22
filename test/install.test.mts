import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleNotices } from "../scripts/notices.mts";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Node compatibility is checked before TypeScript loads, including early 23.x", async () => {
  const range = ">=22.18.0 <23.0.0 || >=23.6.0";
  for (const file of ["package.json", "package-lock.json"]) {
    const manifest = JSON.parse(await readFile(join(root, file), "utf8"));
    assert.equal((manifest.packages?.[""] ?? manifest).engines.node, range);
  }
  // Exercise the two real launchers in child processes without installing obsolete runtimes.
  const run = (version: string, entry: string) => spawnSync(process.execPath, ["--input-type=module", "-e", `
    Object.defineProperty(process.versions, "node", { value: ${JSON.stringify(version)} });
    await import(${JSON.stringify(entry)});
  `], { cwd: root, encoding: "utf8" });
  for (const entry of ["./scripts/check-node.mjs", "./bin/switchboard.mjs"]) {
    for (const version of ["20.19.0", "22.17.1", "23.0.0", "23.5.0"]) {
      const result = run(version, entry);
      assert.equal(result.status, 1, version);
      assert.match(result.stderr, /Switchboard needs Node .*23\.6/);
      assert.ok(result.stderr.includes(version));
    }
    for (const version of ["22.18.0", "22.24.0", "23.6.0", "24.0.0", "26.0.0"]) {
      const result = run(version, entry);
      assert.equal(result.status, 0, result.stderr);
      if (entry.includes("/bin/")) assert.match(result.stdout, /switchboard init/);
    }
  }
});

test("bundling stops if a contributing dependency has no licence", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sb-notices-"));
  try {
    const pkg = join(dir, "node_modules", "example");
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, "package.json"), JSON.stringify({ name: "example", version: "1.0.0", license: "MIT" }));
    const inputs = { [join(pkg, "index.js")]: { bytesInOutput: 42 } };
    assert.throws(() => bundleNotices({ inputs: {}, outputs: { out: { imports: [], exports: [], inputs, bytes: 42 } } }), /Missing licence for example@1.0.0/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("script installer checks every output before writing, and updates its own unmodified files", async () => {
  const base = await mkdtemp(join(tmpdir(), "sb-script-"));
  const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [join(root, "scripts/install-script.mts"), dir, ...args], { encoding: "utf8" });
  try {
    for (const name of ["switchboard.js", "api/switchboard.mjs", "switchboard-setup.mjs", "switchboard-deploy.mjs", "functions/custom.mjs"]) {
      const dir = await mkdtemp(join(base, "host-"));
      const file = join(dir, name);
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, "existing file");
      const result = run(dir, ...(name.startsWith("functions/") ? ["--function", name] : []));
      assert.equal(result.status, 1);
      assert.match(result.stderr, /No files were written/);
      assert.equal(await readFile(file, "utf8"), "existing file");
      assert.equal((await readdir(dir)).length, 1);
    }
    const dir = await mkdtemp(join(base, "clean-"));
    if (process.platform !== "win32") {
      await symlink(base, join(dir, "linked"));
      assert.equal(run(dir, "--function", "linked/test.mjs").status, 1);
    }
    assert.equal(run(dir, "--function", "switchboard.js").status, 1);
    for (let i = 0; i < 2; i++) {
      const result = run(dir);
      assert.equal(result.status, 0, result.stderr);
    }
    const text = async (path: string) => (await readFile(join(root, path), "utf8")).replaceAll("\r\n", "\n").trim();
    const own = await text("LICENSE");
    const panel = await readFile(join(dir, "switchboard.js"), "utf8");
    const api = await readFile(join(dir, "api/switchboard.mjs"), "utf8");
    for (const body of [panel, api, await readFile(join(dir, "switchboard-setup.mjs"), "utf8"), await readFile(join(dir, "switchboard-deploy.mjs"), "utf8")]) {
      assert.ok(body.includes(own), "Switchboard's full licence travels with each installed file");
    }
    for (const name of ["react", "react-dom", "scheduler"]) {
      assert.ok(panel.includes(`${name}@`));
      assert.ok(panel.includes(await text(`node_modules/${name}/LICENSE`)));
    }
    assert.doesNotMatch(panel, /@vercel\/blob@/);
    for (const path of ["@vercel/blob/license.md", "undici/LICENSE", "undici/lib/web/fetch/LICENSE", "which/LICENSE", "signal-exit/LICENSE.txt"]) {
      assert.ok(api.includes(await text(`node_modules/${path}`)), path);
    }
    assert.match(api, /is-node-process contributors/);
    assert.match(api, /Copyright Fedor Indutny, 2018/);
    assert.doesNotMatch(api, /react-dom@/);
    const document = await text("THIRD_PARTY_NOTICES.md");
    for (const js of [panel, api]) {
      const notices = js.split("/*! Third-party notices for bundled and minified code\n\n")[1]?.split("\n*/")[0];
      assert.ok(notices && document.includes(notices), "Regenerate THIRD_PARTY_NOTICES.md with npm run notices");
    }
    const file = join(dir, "switchboard-setup.mjs");
    const edited = (await readFile(file, "utf8")) + "\n// my change\n";
    await writeFile(file, edited);
    assert.equal(run(dir).status, 1);
    assert.equal(await readFile(file, "utf8"), edited);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("a nested prototype opts in to file copying and uses the repository's actual state directory", async () => {
  const base = await mkdtemp(join(tmpdir(), "sb-nested-"));
  const dir = join(base, "app");
  try {
    await mkdir(dir);
    execFileSync("git", ["init", "-q", "-b", "main", base]);
    await writeFile(join(dir, ".gitignore"), ".env*\n");
    await writeFile(join(dir, ".env.local"), "DEMO=only");
    const run = (cmd: string) => execFileSync(process.execPath, [join(root, "bin/switchboard.mjs"), cmd], { cwd: dir, encoding: "utf8" });
    run("init");
    assert.deepEqual(JSON.parse(await readFile(join(dir, "switchboard.json"), "utf8")).copy, []);
    const state = join(base, ".git", "switchboard-helper.json");
    await writeFile(state, "{}");
    run("stop");
    await assert.rejects(readFile(state), { code: "ENOENT" });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A prototype with one commit and its switchboard.json, and a way to run the command in it. */
async function prototype(config: object = {}): Promise<{ dir: string; git: (...args: string[]) => string; run: (...args: string[]) => string }> {
  const dir = await mkdtemp(join(tmpdir(), "sb-cli-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "-b", "main");
  await writeFile(join(dir, ".gitignore"), ".lanes/\n");
  await writeFile(join(dir, "switchboard.json"), JSON.stringify({ main: "http://localhost:47601", dev: "node -v {port}", install: "", copy: [], port: 47600, ...config }));
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [join(root, "bin/switchboard.mjs"), ...args], { cwd: dir, encoding: "utf8", timeout: 20_000 });
    return result.stdout + result.stderr;
  };
  return { dir, git, run };
}

test("the command never signals a program that has taken over a saved process id", async () => {
  // The port is one the helper refuses, so a start that gets as far as running it ends at once.
  const { dir, git, run } = await prototype({ port: 70_000 });
  const others = [1, 2].map(() => spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true }));
  try {
    const [a, b] = others.map((c) => c.pid ?? 0);
    assert.ok(a && b);
    const helper = join(dir, ".git", "switchboard-helper.json");
    // What an older version left behind before a restart, and what this one leaves.
    for (const started of [() => ({}), (pid: number) => ({ pidStarted: `${pid} Thu Jan  1 00:00:00 1970` })]) {
      await writeFile(helper, JSON.stringify({ pid: a, port: 47602, ...started(a) }));
      await writeFile(join(dir, ".git", "switchboard-local.json"), JSON.stringify({ branches: { "lab/x": { url: "http://localhost:47603", deploy: "ready", pid: b, worktree: join(dir, ".lanes", "x"), log: "/l", ...started(b) } } }));
      assert.doesNotMatch(run("start"), /already running/);
      await writeFile(helper, JSON.stringify({ pid: a, port: 47602, ...started(a) }));
      assert.match(run("stop"), /Nothing was running/);
      await assert.rejects(readFile(helper), { code: "ENOENT" });
      assert.deepEqual([isAlive(a), isAlive(b)], [true, true]);
    }
    assert.equal(git("status", "--porcelain"), "");
  } finally {
    for (const child of others) child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("clean leaves a working copy with new files alone even when git is set to hide them", async () => {
  const { dir, git, run } = await prototype();
  try {
    git("config", "status.showUntrackedFiles", "no");
    git("worktree", "add", "-q", "-b", "lab/drafts", join(dir, ".lanes", "drafts"));
    git("worktree", "add", "-q", "-b", "lab/empty", join(dir, ".lanes", "empty"));
    await writeFile(join(dir, ".lanes", "drafts", "draft.txt"), "not committed");
    const said = run("clean", "--yes");
    assert.match(said, /drafts: left alone/);
    assert.match(said, /Removed empty/);
    assert.equal(await readFile(join(dir, ".lanes", "drafts", "draft.txt"), "utf8"), "not committed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("stop ends the running helper and the branch servers it started", async () => {
  const { dir, run } = await prototype({ port: 47610, main: "http://localhost:47611", dev: ["node", "-e", "require('node:http').createServer((q, s) => s.end('ok')).listen({port})"] });
  const started = spawn(process.execPath, [join(root, "bin/switchboard.mjs"), "start"], { cwd: dir, stdio: "ignore" });
  const ended = new Promise((done) => started.once("exit", done));
  let pid = 0;
  try {
    const api = "http://localhost:47610/api/branches";
    const until = async <T,>(look: () => Promise<T | false>): Promise<T> => {
      for (let i = 0; i < 100; i++) {
        const found = await look().catch(() => false as const);
        if (found) return found;
        await new Promise((done) => setTimeout(done, 100));
      }
      throw new Error("it never happened");
    };
    await until(async () => (await fetch(api)).ok);
    const made = await fetch(`${api}/create`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "one" }) });
    assert.equal(made.status, 200, await made.clone().text());
    pid = await until(async () => {
      const state = JSON.parse(await readFile(join(dir, ".git", "switchboard-local.json"), "utf8"));
      const rec = state.branches["lab/one"];
      return rec.deploy === "ready" && (rec.pid as number);
    });
    assert.match(run("start"), /already running/);
    assert.match(run("doctor"), /lab\/one has a server running/);
    const said = run("stop");
    assert.match(said, /Stopped Switchboard/);
    assert.match(said, /Stopped the server of lab\/one/);
    await ended;
    await until(async () => !isAlive(pid));
  } finally {
    started.kill();
    if (pid && isAlive(pid)) process.kill(pid);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
