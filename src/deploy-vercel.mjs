// Usage: node <this file> [--prod] [--api /switchboard/api] [-- <more arguments for `vercel deploy`>]
// Deploys the branch you are on with the Vercel command line, for a prototype with no connected git repository.
// It does the two things a plain `vercel deploy` leaves out:
//   1. tells the deployment which branch it is (SWITCHBOARD_BRANCH), so it can add itself to Switchboard's list;
//   2. asks the new deployment for the list once, so the branch shows up for everyone without being opened first.
// With a connected git repository none of this is needed: the platform names the branch, and pushing deploys it.
import { execFileSync, spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const split = args.indexOf("--");
const own = split < 0 ? args : args.slice(0, split);
const extra = split < 0 ? [] : args.slice(split + 1);
const prod = own.includes("--prod");
const apiAt = own.indexOf("--api");
const api = (apiAt >= 0 ? own[apiAt + 1] : undefined) ?? "/switchboard/api";

// On Windows the Vercel command line is a .cmd file, which only starts through the shell.
const onWindows = process.platform === "win32";
// A branch name goes onto that command line, so it has to be one git itself would call plain.
const plainName = /^[A-Za-z0-9._\/-]+$/;

function fail(message) {
  console.error(`Switchboard deploy: ${message}`);
  process.exit(1);
}

let branch = "";
try {
  branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
} catch {
  fail("this folder isn't a git repository, so there is no branch to name.");
}
if (!branch) fail("git isn't on a branch here (a detached checkout). Switch to the branch you want to deploy.");
if (!plainName.test(branch)) fail(`the branch name "${branch}" has characters this command doesn't pass on (letters, digits, . _ / - only). Deploy it by hand with SWITCHBOARD_BRANCH set.`);

console.error(`Deploying ${branch}${prod ? " as the live site" : ""}…`);
const deploy = spawnSync(
  "vercel",
  ["deploy", "--yes", "-e", `SWITCHBOARD_BRANCH=${branch}`, "-b", `SWITCHBOARD_BRANCH=${branch}`, ...(prod ? ["--prod"] : []), ...extra],
  { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"], shell: onWindows },
);
if (deploy.error) fail(`couldn't run the Vercel command line (${deploy.error.message}). Is it installed and signed in?`);
if (deploy.status !== 0) fail("the deploy failed; see the output above.");
// `vercel deploy` prints the new deployment's address on standard output.
const url = (deploy.stdout.match(/https:\/\/[^\s"]+/g) ?? []).pop();
if (!url) fail("the deploy finished but printed no address, so the branch could not be added to the list. Open it once in a browser instead.");

// Ask through the command line, which gets past the login in front of previews.
const ping = spawnSync("vercel", ["curl", `${api}/branches`, "--deployment", url], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: onWindows });
let listed = false;
try {
  const body = JSON.parse(ping.stdout.slice(ping.stdout.indexOf("{")));
  listed = Array.isArray(body.branches) && body.branches.some((b) => b.name === branch);
  if (!listed && typeof body.error === "string") console.error(`Switchboard said: ${body.error}`);
} catch {
  // Not JSON: the route isn't there, or the answer was a login page.
}
console.log(url);
console.error(listed ? `${branch} is on Switchboard's list.` : `${branch} is deployed, but could not be added to the list from here. Open ${url} once in a browser.`);
