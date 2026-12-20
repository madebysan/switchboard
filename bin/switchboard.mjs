#!/usr/bin/env node
// Check support in plain JavaScript before loading any TypeScript.
import "../scripts/check-node.mjs";

await import("./switchboard.mts");
