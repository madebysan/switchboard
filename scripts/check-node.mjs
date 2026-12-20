// Node enabled TypeScript by default at different points on the 22 and 23 release lines.
const [major, minor] = process.versions.node.split(".").map(Number);
if (!(major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18))) {
  console.error(`Switchboard needs Node 22.18+ on the 22.x line, or Node 23.6 or newer. This is Node ${process.versions.node}.
Update Node (https://nodejs.org), or switch versions and run this command again.`);
  process.exit(1);
}
