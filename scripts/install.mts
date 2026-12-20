// Usage: node scripts/install.mts <target-repo-path> [folder] [--bare-imports]
// Copies contract.ts, ui/, server/ (no tests or fixtures) and deploy-vercel.mjs into <target>/<folder>/ (default "switchboard",
// or "src/switchboard" when the target's "@/" alias points at src/),
// replacing what was there. A host that keeps its own code apart from an upstream's passes a folder such as "overlay/switchboard".
// --bare-imports rewrites the copy's `from "./x.ts"` imports to `from "./x"`, for a host whose tsconfig
// lacks allowImportingTsExtensions and that can't change it.
import { execFileSync } from "node:child_process";
import { cp, lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const bareImports = process.argv.includes("--bare-imports");
const targetArg = args[0];
if (!targetArg) {
  console.error("Usage: node scripts/install.mts <target-repo-path> [folder] [--bare-imports]");
  process.exit(1);
}
const target = path.resolve(targetArg);

// The target must be an existing Node project; fail loud otherwise.
let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
try {
  pkg = JSON.parse(await readFile(path.join(target, "package.json"), "utf8"));
} catch (err) {
  console.error(`Can't read ${path.join(target, "package.json")}: is that a repo path?`, err);
  process.exit(1);
}

// A source archive has no git history. Never identify it by an enclosing project's commit.
const git = (...args: string[]): string => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
let version = "a Switchboard source archive";
try {
  if (git("rev-parse", "--show-toplevel") === root) {
    const sha = git("rev-parse", "--short", "HEAD");
    version = `Switchboard commit ${sha}${git("status", "--porcelain", "--", "src") ? " (with uncommitted changes)" : ""}`;
  }
} catch {
  // The source can also be distributed without git.
}

// Where the host's "@/" import alias points ("" for the repo root, "src" for ./src/*), read from its tsconfig.
// tsconfig may hold comments, so this reads the one line instead of parsing the file.
let aliasBase = "";
try {
  const tsconfig = await readFile(path.join(target, "tsconfig.json"), "utf8");
  const hit = /"@\/\*"\s*:\s*\[\s*"([^"]+)"/.exec(tsconfig);
  if (hit?.[1]) aliasBase = path.posix.normalize(hit[1].replace(/\*$/, "")).replace(/^\.\/|\/$/g, "").replace(/^\.$/, "");
} catch (err) {
  console.warn(`Couldn't read ${path.join(target, "tsconfig.json")}, so the printed imports assume "@/" is the repo root.`, err);
}
const exists = async (p: string): Promise<boolean> => stat(p).then(() => true, () => false);
// The App Router folder: src/app when the host has one and no root app/.
const appDir = !(await exists(path.join(target, "app"))) && (await exists(path.join(target, "src", "app"))) ? "src/app" : "app";

const defaultFolder = path.posix.join(aliasBase, "switchboard");
const folder = (args[1] ?? defaultFolder).replace(/\/+$/, "");
const dest = path.resolve(target, folder);
// Only update a folder this script made, or a new or empty folder.
// Anything else (the prototype's own src/ or app/, a typo, a path that climbs out of the prototype) is refused.
const inside = path.relative(target, dest);
if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) {
  console.error(`Can't install into "${folder}": the folder has to be inside ${target}, and not the prototype's own folder.`);
  process.exit(1);
}
let parent = target;
for (const part of inside.split(path.sep)) {
  parent = path.join(parent, part);
  const entry = await lstat(parent).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (entry && !entry.isDirectory()) {
    console.error(`Can't install through ${parent}. Pick a folder inside the prototype without symbolic links.`);
    process.exit(1);
  }
}
if (await exists(dest)) {
  const entries = await readdir(dest, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      console.error(`Can't install into ${dest}: it contains a symbolic link. Move the link first.`);
      process.exit(1);
    }
  }
  const marker = await readFile(path.join(dest, "README.md"), "utf8").catch(() => "");
  const isCopy = marker.startsWith("# Switchboard (installed copy)") && (await exists(path.join(dest, "contract.ts")));
  const empty = entries.length === 0;
  if (!isCopy && !empty) {
    console.error(`Can't install into ${dest}: it already has files that aren't a Switchboard copy, and installing could overwrite them.
Pick a folder that doesn't exist yet (the default is "${defaultFolder}"), or empty that one yourself first.`);
    process.exit(1);
  }
  if (isCopy) {
    for (const entry of await readdir(dest, { recursive: true, withFileTypes: true })) {
      if (entry.isSymbolicLink() || (entry.isFile() && (await lstat(path.join(entry.parentPath, entry.name))).nlink > 1)) {
        console.error(`Can't update ${dest}: move linked files out of the installed copy first.`);
        process.exit(1);
      }
    }
  }
}
// Leave unrelated files in an installed folder alone.
await mkdir(dest, { recursive: true });

const skip = (src: string): boolean => !/\.test\.tsx?$/.test(src) && !path.relative(root, src).split(path.sep).includes("fixtures");
await cp(path.join(root, "src", "contract.ts"), path.join(dest, "contract.ts"));
await cp(path.join(root, "src", "ui"), path.join(dest, "ui"), { recursive: true, filter: skip });
await cp(path.join(root, "src", "server"), path.join(dest, "server"), { recursive: true, filter: skip });
// The deploy helper for prototypes with no connected git repository (see its header).
await cp(path.join(root, "src", "deploy-vercel.mjs"), path.join(dest, "deploy-vercel.mjs"));
// One-command setup of the hosting project (storage and the rest), also for Vercel.
await cp(path.join(root, "src", "setup-vercel.mjs"), path.join(dest, "setup-vercel.mjs"));
// The copy is the software too: its licence goes with it.
await cp(path.join(root, "LICENSE"), path.join(dest, "LICENSE"));

if (bareImports) {
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (/\.tsx?$/.test(entry.name)) {
        const text = await readFile(file, "utf8");
        const out = text.replace(/(\bfrom\s+"\.{1,2}\/[^"]*?)\.tsx?"/g, '$1"');
        if (out !== text) await writeFile(file, out);
      }
    }
  };
  await walk(dest);
}

await writeFile(
  path.join(dest, "README.md"),
  `# Switchboard (installed copy)\n\nCopied from ${version}.\n\nDo not edit here. Re-run the install script from the Switchboard repo to update:\n\n    node scripts/install.mts <this-repo-path>${folder === defaultFolder ? "" : ` ${folder}`}${bareImports ? " --bare-imports" : ""}\n`,
);

console.log(`Installed ${version} into ${dest}\n`);

const hasBlob = Boolean(pkg.dependencies?.["@vercel/blob"] ?? pkg.devDependencies?.["@vercel/blob"]);
if (!hasBlob) console.log("The target is missing @vercel/blob. Install it (use the target's package manager):\n  npm install @vercel/blob\n");

const ext = bareImports ? "" : ".tsx";
// The import path for the copy: through "@/" when the folder sits inside what the alias points at.
const inAlias = aliasBase === "" || folder.startsWith(`${aliasBase}/`);
const at = inAlias ? `@/${aliasBase === "" ? folder : folder.slice(aliasBase.length + 1)}` : `<path to ${folder}>`;
if (!inAlias) console.log(`The folder ${folder}/ is outside "${aliasBase}/", where this repo's "@/" alias points. Import it by a relative path, or pick a folder inside ${aliasBase}/.\n`);
console.log(`Add these yourself (nothing outside ${folder}/ was touched). Full guide: ${path.join(root, "INSTALL.md")}

1) ${appDir}/switchboard/api/[...path]/route.ts
   import { createSwitchboardRoutes } from "${at}/server/handlers${bareImports ? "" : ".ts"}";
   export const dynamic = "force-dynamic";
   export const { GET, POST } = createSwitchboardRoutes({ project: "<a short name for this prototype>" });

2) ${appDir}/layout.tsx
   import { Switchboard } from "${at}/ui/Switchboard${ext}";
   import { SwitchboardHead } from "${at}/ui/SwitchboardHead${ext}";
   <head>: <SwitchboardHead />
   <body>: <Switchboard apiBase="/switchboard/api" githubRepo="<owner/name>" devCommand="git switch main && npm run dev" />

3) To deploy on Vercel, in the prototype's folder:
   node ${folder}/setup-vercel.mjs     (once: links the project and connects storage; no account token needed)
   then push the branch (git repository connected), or: node ${folder}/deploy-vercel.mjs
   Deployed access starts off. Connect authorize or set SWITCHBOARD_ACCESS=public for a public prototype.
   Local dev runs on mock data until then.
`);
