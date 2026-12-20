// Usage: node scripts/install-script.mts <prototype-folder> [--function <path>]
// For a prototype that isn't a Next.js app and is going to be deployed. Builds Switchboard and copies four files in:
//   <prototype>/switchboard.js   the panel, loaded by one script tag
//   <prototype>/<function path>  the routes as one server function (default: api/switchboard.mjs)
//   <prototype>/switchboard-deploy.mjs  a deploy helper for the Vercel command line
//   <prototype>/switchboard-setup.mjs   a setup helper for the Vercel command line
// These are copies: never edit them, change the code here and run this again. Where a function file has to live
// depends on the hosting provider, so --function sets it.
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFunction, buildScript } from "./build.mts";
import { switchboardNotice } from "./notices.mts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flagAt = argv.indexOf("--function");
const functionPath = flagAt >= 0 ? argv[flagAt + 1] : "api/switchboard.mjs";
const targetArg = argv.find((a, i) => !a.startsWith("--") && (flagAt < 0 || i !== flagAt + 1));
if (!targetArg || !functionPath || path.isAbsolute(functionPath) || functionPath.split(/[\\/]/).includes("..")) {
  console.error("Usage: node scripts/install-script.mts <prototype-folder> [--function <path inside the prototype>]");
  process.exit(1);
}
const target = path.resolve(targetArg);
try {
  if (!(await stat(target)).isDirectory()) throw new Error("not a folder");
} catch (err) {
  console.error(`Can't use ${target}: is that the prototype's folder?`, err);
  process.exit(1);
}

const outputs = ["switchboard.js", functionPath, "switchboard-deploy.mjs", "switchboard-setup.mjs"];
const targets = outputs.map((name) => path.resolve(target, name));
const lower = targets.map((file) => file.toLowerCase());
if (lower.some((file, i) => file === target.toLowerCase() || lower.some((other, j) =>
  i !== j && (other === file || other.startsWith(file + path.sep)))) ||
  functionPath.split(/[\\/]/).some((part) => /^(\.git|\.env.*)$/i.test(part))) {
  console.error("Pick a separate server function file inside the prototype.");
  process.exit(1);
}

const stamp = (body: string): string => createHash("sha256").update(body.replace(/\r\n/g, "\n")).digest("hex");
const inspect = (file: string) => lstat(file).catch((err: NodeJS.ErrnoException) => {
  if (err.code === "ENOENT") return null;
  throw err;
});

// Check every destination before writing any of them. A modified copy belongs to the user.
const existing = new Set<string>();
for (const file of targets) {
  let current = target;
  for (const part of path.relative(target, file).split(path.sep)) {
    current = path.join(current, part);
    const info = await inspect(current);
    if (!info) break;
    if (current !== file && info.isDirectory()) continue;
    if (current === file && info.isFile() && info.nlink === 1) {
      const contents = await readFile(file, "utf8");
      const header = /^\/\/ Switchboard generated ([a-f0-9]{64})\r?\n/.exec(contents);
      if (header && stamp(contents.slice(header[0].length)) === header[1]) {
        existing.add(file);
        continue;
      }
    }
    console.error(`Can't install: ${current} isn't an unchanged Switchboard copy. Back it up and move it first. No files were written.`);
    process.exit(1);
  }
}

// Compile both bundles off to the side. A failed build leaves the prototype untouched.
const temp = await mkdtemp(path.join(tmpdir(), "switchboard-install-"));
try {
  const sources = [
    await buildScript(path.join(temp, "panel.js")),
    await buildFunction(path.join(temp, "api.mjs")),
    path.join(root, "src", "deploy-vercel.mjs"),
    path.join(root, "src", "setup-vercel.mjs"),
  ];
  const bodies = await Promise.all(sources.map((file) => readFile(file, "utf8")));
  for (const [i, file] of targets.entries()) {
    // The two standalone hosting helpers travel without the repository's LICENSE file.
    const body = i < 2 ? bodies[i]! : `${switchboardNotice}\n${bodies[i]}`;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `// Switchboard generated ${stamp(body)}\n${body}`, { flag: existing.has(file) ? "w" : "wx" });
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

console.log(`Copied Switchboard into ${target}:
  switchboard.js
  ${functionPath}
  switchboard-deploy.mjs   (deploys a branch with the Vercel command line and adds it to the list)
  switchboard-setup.mjs    (sets the Vercel project up, once)

1) In the <head> of every page:
   <script src="/switchboard.js" data-api="/switchboard/api" data-local-api="http://localhost:4180/api"></script>
   On this computer the panel talks to the helper (npm run helper); deployed, to the function.

2) To deploy on Vercel, in the prototype's folder:
   node switchboard-setup.mjs     (once: storage, the project's name, the routing rule)
   node switchboard-deploy.mjs    (each branch; --prod for the live site)
   Another provider: INSTALL.md says what it needs.`);
