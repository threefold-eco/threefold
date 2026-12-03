#!/usr/bin/env node
// threefold-check: the file `npx threefold-check` runs. It stops with one line on a Node older than the package
// supports, before the scanner loads, and otherwise runs the command in cli.mjs. Importing it (the tests do)
// only loads cli.mjs: the version stop is for a person who runs the command.
//
//   node modules/product/i18n/bin/threefold-check.mjs . --markets de-DE,ja-JP
//
// Exit codes: 0 `complete` or `complete_static`, 1 `incomplete`, 2 a usage error, a folder it cannot read, or a Node that is too old.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unsupportedNodeMessage } from "./node-floor.mjs";

const invokedPath = process.argv[1] ? (() => { try { return realpathSync(process.argv[1]); } catch { return resolve(process.argv[1]); } })() : null;
const selfPath = (() => { try { return realpathSync(fileURLToPath(import.meta.url)); } catch { return fileURLToPath(import.meta.url); } })();
const invoked = invokedPath !== null && invokedPath === selfPath;

if (invoked) {
  const tooOld = unsupportedNodeMessage(process.versions.node);
  if (tooOld) {
    process.stderr.write(`${tooOld}\n`);
    // As in cli.mjs: with --json the reason is also on stdout as JSON, so an agent that parses stdout reads it.
    if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify({ error: { code: "unsupported_node", message: tooOld } }, null, 2)}\n`);
    process.exit(2);
  }
}

export const { main, USAGE } = await import("./cli.mjs");

if (invoked) process.exitCode = await main(process.argv.slice(2));
