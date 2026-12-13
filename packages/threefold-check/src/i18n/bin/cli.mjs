// threefold-check: the i18n scanner as a stand-alone command (docs/open-source.md, OS-4).
// It reads the files under one folder and prints a verdict. It imports only this scanner folder and
// Node built-ins, reads no environment variable, and makes no network call.
// threefold-check.mjs is the file that runs: it checks the Node version first, then loads this one.
//
//   node modules/product/i18n/bin/threefold-check.mjs . --markets de-DE,ja-JP
//
// Exit codes: 0 `complete` or `complete_static`, 1 `incomplete`, 2 a usage error or a folder it cannot read.
import { readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runChecks } from "../engine.mjs";
import { unknownChecksMessage } from "../checks/index.mjs";
import { unknownMarketMessage } from "../resolve-target.mjs";
import { EXIT, exitCode, renderOutput } from "../summary.mjs";
import { loadBaseline } from "../pr-comment.mjs";

export const USAGE = `usage: threefold-check [path] [options]

Checks whether the app in [path] (default: this folder) is ready to ship in another language.
It reads your files on your machine. It sends nothing anywhere.

  --markets <tags>        the markets to check, for example de-DE,ja-JP
  --base-locale <tag>     the language the app is written in (default: en)
  --exclude-paths <list>  folders or patterns to skip, comma-separated, as in .gitignore
  --checks <ids>          only run these check ids, comma-separated
  --experimental          include checks marked beta in the calibrated benchmark
  --full                  every finding, each with its fix
  --json                  the full report as JSON on stdout, and nothing else
  --legal                 add the legal review items (off by default; not legal advice)
  --pr-comment            print the Markdown a pull request gets: hardcoded strings, missing plurals, SEO tags
  --baseline <file>       with --pr-comment: the base branch's --json report, so the comment says what is new
  --version, -v           print the package version
  --help                  this text

exit code: 0 complete or complete_static, 1 incomplete, 2 usage error or unreadable path`;

const OPTIONS = {
  markets: { type: "string" },
  "base-locale": { type: "string" },
  "exclude-paths": { type: "string" },
  checks: { type: "string" },
  experimental: { type: "boolean", default: false },
  full: { type: "boolean", default: false },
  json: { type: "boolean", default: false },
  legal: { type: "boolean", default: false },
  "pr-comment": { type: "boolean", default: false },
  baseline: { type: "string" },
  version: { type: "boolean", short: "v", default: false },
  help: { type: "boolean", short: "h", default: false }
};

function packageVersion() {
  const binDir = dirname(fileURLToPath(import.meta.url));
  for (const rel of ["../../../package.json", "../../../../package.json"]) {
    try {
      const pkg = JSON.parse(readFileSync(join(binDir, rel), "utf8"));
      if (typeof pkg?.version === "string" && pkg.version) return pkg.version;
    } catch {
      // Try next candidate path (staged OSS tarball vs repo layout).
    }
  }
  return "0.0.0";
}

const list = (value) => (value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : []);

/**
 * Run the command. Nothing here ends the process, so a test can call it.
 * @param {string[]} argv - The arguments after the script name
 * @param {{ out?: { write(text: string): unknown }, err?: { write(text: string): unknown } }} [io]
 * @returns {Promise<number>} The exit code
 */
export async function main(argv, { out = process.stdout, err = process.stderr } = {}) {
  const wantsJson = argv.includes("--json");
  // An error goes to stderr as text. With --json it also goes to stdout as JSON, so an agent that
  // parses stdout reads why there is no report.
  const fail = (code, message) => {
    err.write(`threefold-check: ${message}\n`);
    if (wantsJson) out.write(`${JSON.stringify({ error: { code, message } }, null, 2)}\n`);
    return EXIT.error;
  };

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    err.write(`${USAGE}\n\n`);
    // Node adds a hint about `--` after the first sentence. The usage text above already says enough.
    return fail("usage", error.message.split(". ")[0]);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    out.write(`${USAGE}\n`);
    return EXIT.ok;
  }
  if (values.version) {
    out.write(`${packageVersion()}\n`);
    return EXIT.ok;
  }
  if (positionals.length > 1) {
    err.write(`${USAGE}\n\n`);
    return fail("usage", `expected one path, got ${positionals.length}: ${positionals.join(" ")}`);
  }

  const badMarket = unknownMarketMessage(list(values.markets));
  if (badMarket) return fail("usage", badMarket);

  const requestedChecks = list(values.checks);
  if (values.checks !== undefined && requestedChecks.length === 0) {
    return fail("usage", "--checks requires at least one check id (e.g. --checks CHK-CORE-001).");
  }
  const badChecks = unknownChecksMessage(requestedChecks);
  if (badChecks) return fail("usage", badChecks);

  const target = positionals[0] ?? ".";
  try {
    if (!(await stat(resolve(target))).isDirectory()) return fail("read_error", `${target} is not a folder`);
  } catch (error) {
    return fail("read_error", `cannot read ${target}: ${error.code ?? error.message}`);
  }

  let baseline = null;
  if (values.baseline) {
    try {
      baseline = await loadBaseline(values.baseline);
    } catch (error) {
      return fail("read_error", error.message);
    }
  }
  let report;
  try {
    ({ report } = await runChecks(resolve(target), {
      markets: list(values.markets),
      baseLocale: values["base-locale"],
      excludePaths: list(values["exclude-paths"]),
      checks: list(values.checks),
      experimental: values.experimental,
      legal: values.legal
    }));
  } catch (error) {
    return fail("read_error", `the scan of ${target} stopped: ${error.message}`);
  }
  out.write(`${renderOutput(report, { json: values.json, full: values.full, legal: values.legal, prComment: values["pr-comment"], baseline, closing: true })}\n`);
  return exitCode(report);
}
