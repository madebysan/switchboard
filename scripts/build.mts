// Usage: node scripts/build.mts [out-file | --notices]
// Bundles the panel into one self-contained script (React included) for hosts that add Switchboard with a script
// tag instead of importing its components. Default output: dist/switchboard.js. With no out-file it also builds
// the routes as one server function, dist/switchboard-api.mjs. The output is never committed here;
// the helper (scripts/helper.mts) builds the script when it starts.
import { build, type BuildOptions } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNotices, switchboardNotice } from "./notices.mts";

const root = path.resolve(import.meta.dirname, "..");

async function bundle(outfile: string, options: BuildOptions): Promise<{ target: string; notices: string }> {
  const target = path.resolve(outfile);
  const { outputFiles, metafile } = await build({
    absWorkingDir: root,
    outfile: target,
    bundle: true,
    minify: true,
    legalComments: "eof",
    logLevel: "warning",
    ...options,
    metafile: true,
    write: false,
  });
  const [file] = outputFiles;
  if (!file || outputFiles.length !== 1) throw new Error("Expected one JavaScript bundle.");
  // esbuild preserves inline comments. Add the complete package licence texts before writing anything.
  const notices = bundleNotices(metafile);
  const contents = `${file.text}\n/*! Third-party notices for bundled and minified code\n\n${notices}\n*/\n`;
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
  return { target, notices };
}

function panel(outfile = path.join(root, "dist", "switchboard.js")) {
  return bundle(outfile, {
    entryPoints: ["src/script/entry.tsx"],
    format: "iife",
    banner: { js: switchboardNotice },
    target: "es2020",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
}

/** The API function includes its own storage client and all its dependencies. */
function server(outfile = path.join(root, "dist", "switchboard-api.mjs")) {
  return bundle(outfile, {
    entryPoints: ["src/script/function.ts"],
    format: "esm",
    platform: "node",
    target: "node20",
    // CommonJS dependencies call require(), which ES modules don't provide.
    banner: { js: `${switchboardNotice}\nimport { createRequire as __sbRequire } from "node:module"; const require = __sbRequire(import.meta.url);` },
  });
}

export async function buildScript(outfile?: string): Promise<string> {
  return (await panel(outfile)).target;
}

export async function buildFunction(outfile?: string): Promise<string> {
  return (await server(outfile)).target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  const updateNotices = arg === "--notices";
  const client = await panel(updateNotices ? undefined : arg);
  console.log(`Built ${client.target}`);
  if (!arg || updateNotices) {
    const api = await server();
    console.log(`Built ${api.target}`);
    if (updateNotices) {
      const sections = [
        "# Third-party notices",
        "Switchboard’s [MIT licence](LICENSE) covers its own code. The JavaScript files include the following notices for the code they bundle and minify.",
        "## Browser panel",
        `~~~text\n${client.notices}\n~~~`,
        "## Server function",
        `~~~text\n${api.notices}\n~~~`,
      ];
      await writeFile(path.join(root, "THIRD_PARTY_NOTICES.md"), sections.join("\n\n") + "\n");
      console.log("Updated THIRD_PARTY_NOTICES.md");
    }
  }
}
