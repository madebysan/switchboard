import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
