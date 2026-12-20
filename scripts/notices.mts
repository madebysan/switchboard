// Use the dependencies that actually contributed code to this bundle, including transitive packages.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Metafile } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();
const licence = read(path.join(root, "LICENSE"));
export const switchboardNotice = `/*! Switchboard\n${licence}\n*/`;

// These MIT components have no separate licence file in their npm distributions.
const termsStart = licence.indexOf("Permission is hereby granted");
if (termsStart === -1) throw new Error("The MIT permission text is missing. Review the dependency notices.");
const mitTerms = licence.slice(termsStart);
const mitWithAttribution = (attribution: string) => `MIT License\n\n${attribution}\n\n${mitTerms}`;

export function bundleNotices(meta: Metafile): string {
  const directories = new Set<string>();
  for (const output of Object.values(meta.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (!bytesInOutput) continue;
      const file = input.replaceAll("\\", "/");
      const dir = file.match(/^((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
      if (!dir) continue;
      directories.add(dir);
      // Undici distributes two other MIT components inside its own package.
      for (const part of ["lib/web/fetch", "lib/llhttp"]) {
        if (dir.endsWith("/undici") && file.startsWith(`${dir}/${part}/`)) directories.add(`${dir}/${part}`);
      }
    }
  }

  const groups = new Map<string, string[]>();
  for (const relative of [...directories].sort()) {
    const dir = path.resolve(root, relative);
    const part = relative.match(/\/undici\/(lib\/.*)$/)?.[1];
    const packageDir = part ? path.resolve(root, relative.slice(0, -part.length)) : dir;
    const pkg = JSON.parse(read(path.join(packageDir, "package.json"))) as { name: string; version: string; license: string };
    const id = `${pkg.name}@${pkg.version}`;
    const label = part ? `${id}/${part}` : id;
    const files = readdirSync(dir).sort();
    const licences = files.filter((file) => /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/i.test(file));
    const notices = files.filter((file) => /^notice(?:\.(?:md|txt))?$/i.test(file));
    const texts = licences.map((file) => read(path.join(dir, file)));
    if (!texts.length && id === "is-node-process@1.2.0" && pkg.license === "MIT") {
      texts.push(mitWithAttribution("is-node-process contributors (https://github.com/mswjs/is-node-process/tree/v1.2.0)"));
    }
    if (!texts.length && part === "lib/llhttp" && id === "undici@6.29.2") {
      texts.push(mitWithAttribution("Copyright Fedor Indutny, 2018."));
    }
    if (!texts.length || texts.some((text) => !text)) throw new Error(`Missing licence for ${label}. Review it before distributing this bundle.`);
    const text = [...texts, ...notices.map((file) => read(path.join(dir, file)))].join("\n\n");
    const names = groups.get(text) ?? [];
    names.push(label);
    groups.set(text, names);
  }

  const sections = [...groups].map(([text, names]) => `${names.join(", ")}\n\n${text}`);
  const body = sections.join("\n\n");
  if (body.includes("*/")) throw new Error("A dependency notice cannot be embedded as a JavaScript comment.");
  return body;
}
