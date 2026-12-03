// The pull request comment of `threefold check`: what this pull request adds that a developer would be sorry to ship
// abroad. Three kinds of problem lead: hardcoded strings, missing plurals and broken international SEO tags. A finding
// counts as new when the base branch's report has no finding of the same check in the same file with the same
// message (the line number is left out, because an unrelated edit above moves it). Without a base report the comment
// says "found in this branch" and never claims a pull request introduced anything.
// Pure text: no network, no file read except `loadBaseline`. The Action (action/run.mjs) posts it; the same text prints
// from `threefold check --pr-comment [--baseline base.json]`.
import { cutText } from "#core/cut-text.mjs";
import { readFile } from "node:fs/promises";

/** The line the Action looks for to update its own comment instead of adding another. */
export const PR_COMMENT_MARKER = "<!-- threefold-i18n-check -->";

/** The three kinds the comment leads with, and the checks that make each one. */
export const PROBLEM_KINDS = [
  { id: "strings", title: "Hardcoded strings", checks: ["CHK-CORE-001", "CHK-WEB-002"], ok: "no hardcoded UI strings" },
  { id: "plurals", title: "Missing plurals", checks: ["CHK-CORE-005", "CHK-AND-003"], ok: "no missing plural forms" },
  { id: "seo", title: "International SEO tags", checks: ["CHK-WEB-003", "CHK-WEB-004"], ok: "no broken hreflang or html lang tags" },
];

const MAX_SHOWN = 5;
const MAX_COMMENT_CHARS = 60_000;
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const clip = (text, width) => cutText(text, width, { ellipsis: "…" });

/** Inline code that no text can break out of: the fence is longer than any run of backticks inside. Nothing in a code span pings a user or renders HTML. */
function code(text) {
  const body = oneLine(text);
  const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${body.startsWith("`") || body.endsWith("`") ? ` ${body} ` : body}${fence}`;
}

/** The identity of a finding across two runs. */
export const findingKey = (checkId, finding) => `${checkId}\u0000${finding.file ?? ""}\u0000${oneLine(finding.message)}`;

/** The findings of a report that count as problems: a check that failed or warned, not a legal review item. */
function problemFindings(report) {
  return report.checks.filter((check) => check.verify !== "human" && (check.status === "fail" || check.status === "warn")).flatMap((check) => check.findings.filter((f) => f.status !== "pass" && f.status !== "not_applicable").map((finding) => ({ check, finding })));
}

/**
 * Count and list the problems of each kind, with the new ones apart from the ones the base already had.
 * @param {object} report - the report of the branch under review
 * @param {object | null} baseline - the report of the base branch, or null when it could not be scanned
 */
export function summarisePullRequest(report, baseline = null) {
  const known = baseline ? new Set(problemFindings(baseline).map(({ check, finding }) => findingKey(check.id, finding))) : null;
  const here = problemFindings(report);
  const mark = ({ check, finding }) => ({ check: check.id, name: check.name, file: finding.file ?? null, line: finding.line ?? null, message: oneLine(finding.message), fix: finding.fix ? oneLine(finding.fix) : null, isNew: known ? !known.has(findingKey(check.id, finding)) : null });
  const all = here.map(mark);
  const kinds = PROBLEM_KINDS.map((kind) => {
    const items = all.filter((item) => kind.checks.includes(item.check));
    const ran = report.checks.some((check) => kind.checks.includes(check.id) && check.status !== "not_applicable");
    return { ...kind, ran, items, new: known ? items.filter((item) => item.isNew) : items, existing: known ? items.filter((item) => !item.isNew).length : 0 };
  });
  const led = new Set(PROBLEM_KINDS.flatMap((kind) => kind.checks));
  const others = all.filter((item) => !led.has(item.check));
  const otherNew = known ? others.filter((item) => item.isNew).length : others.length;
  const totalNew = kinds.reduce((sum, kind) => sum + kind.new.length, 0);
  return { compared: Boolean(known), kinds, others: others.length, otherNew, totalNew, anyNew: totalNew + otherNew };
}

const place = (item) => (item.file ? `${item.file}${item.line ? `:${item.line}` : ""}` : "");

function section(kind, compared) {
  const lines = [`### ${kind.title} (${kind.new.length} ${compared ? "new" : "found"})`, ""];
  for (const item of kind.new.slice(0, MAX_SHOWN)) {
    lines.push(`- ${place(item) ? `${code(place(item))} ` : ""}${code(clip(item.message, 220))}`);
    if (item.fix) lines.push(`  - Fix: ${code(clip(item.fix, 200))}`);
  }
  if (kind.new.length > MAX_SHOWN) lines.push(`- ${kind.new.length - MAX_SHOWN} more: run ${code("npx threefold check . --full")} to list them all.`);
  lines.push("");
  return lines;
}

/**
 * The comment, as Markdown. At most 60,000 characters (GitHub refuses 65,536).
 * @param {object} report - the branch under review
 * @param {{ baseline?: object | null, markets?: string[] }} [options]
 */
export function renderPrComment(report, { baseline = null } = {}) {
  const s = summarisePullRequest(report, baseline);
  const markets = report.project.markets ?? [];
  const lines = [PR_COMMENT_MARKER];

  if (s.compared) {
    lines.push(s.anyNew === 0 ? "## threefold check: this pull request adds no new i18n problems" : `## threefold check: this pull request adds ${s.anyNew} new i18n problem${s.anyNew === 1 ? "" : "s"}`);
  } else {
    lines.push("## threefold check: i18n problems in this branch", "", "> The base branch could not be scanned, so these problems are not split into new and old.");
  }
  lines.push("");

  lines.push(s.compared ? "| Problem | New in this pull request | Already in the base branch |" : "| Problem | Found |", s.compared ? "| :--- | ---: | ---: |" : "| :--- | ---: |");
  for (const kind of s.kinds) {
    const shown = kind.ran ? String(kind.new.length) : "not applicable";
    lines.push(s.compared ? `| ${kind.title} | ${shown} | ${kind.ran ? kind.existing : "–"} |` : `| ${kind.title} | ${shown} |`);
  }
  lines.push("");

  for (const kind of s.kinds) if (kind.new.length) lines.push(...section(kind, s.compared));

  if (s.otherNew) lines.push(`${s.otherNew} more ${s.compared ? "new " : ""}finding${s.otherNew === 1 ? "" : "s"} in other checks (store limits, missing keys, placeholders and more): run ${code("npx threefold check .")}.`, "");
  if (s.compared && s.anyNew === 0) {
    const clean = s.kinds.filter((kind) => kind.ran).map((kind) => kind.ok);
    lines.push(clean.length ? `Nothing new: ${clean.join(", ")}.` : "No checks that apply to this project found anything new.", "");
  }

  const { summary } = report;
  lines.push(`Whole project: **${report.verdict}** (${summary.fail} failing, ${summary.warn} warning, ${summary.pass} passing checks${markets.length ? `; markets ${markets.join(", ")}` : "; no target market given"}).`);
  if (report.requested_not_run?.length) lines.push(`Asked for but not run, so the verdict is incomplete: ${report.requested_not_run.map((c) => code(c.id)).join(", ")}.`);
  lines.push("Legal review items are never marked as passed here: they need a person. Run `npx threefold check . --legal` to list them. Not legal advice.");
  lines.push("", "<sub>The scan ran on this runner. Your source code was not uploaded.</sub>");

  const text = lines.join("\n");
  return text.length > MAX_COMMENT_CHARS ? `${cutText(text, MAX_COMMENT_CHARS - 80, { by: "unit" })}\n\n_The comment was cut: run \`npx threefold check . --full\` for the rest._` : text;
}

/** Read the base branch's report (`threefold check --json`) from a file. Throws a plain message when it is not a report. */
export async function loadBaseline(path) {
  let report;
  try {
    report = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the baseline report ${path}: ${error.code ?? error.message}`);
  }
  if (!report || !Array.isArray(report.checks)) throw new Error(`${path} is not a threefold check --json report`);
  return report;
}
