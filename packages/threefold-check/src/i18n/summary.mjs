// The short text summary of a report, the output a command prints, and the exit code.
// Both command lines use this file: bin/threefold-check.mjs (stand-alone) and cli/commands/check.mjs
// (`threefold check`, which adds --upload). One code path, so the two cannot drift (docs/open-source.md, OS-4).
import { renderPrComment } from "./pr-comment.mjs";
import { hostedProductLabel } from "./fix-list.mjs";

/** The summary never prints more lines than this, however many findings the report holds. */
export const SUMMARY_MAX_LINES = 40;

/**
 * The one line the free command prints last, after its results, that points to threefold (Jyoutir, 3 Dec 2026, issue 138, D2:
 * "yes add the line"; docs/review.md). It names the paid step, asks nothing, and sends nothing: `?ref=oss` only lets the
 * site count visits from the free tool (docs/open-source.md, section 10). Only the stand-alone `threefold-check` prints it:
 * never with --json or --pr-comment, and never from `threefold check`, whose users already have threefold.
 */
export const CLOSING_LINE = "The data for your market: https://threefold.eco/?ref=oss";

/** Exit codes: the public contract with the check ids and the JSON report (docs/open-source.md, section 9). */
export const EXIT = { ok: 0, findings: 1, error: 2 };

const TOP_FINDINGS = 3;
const TOP_FIXES = 4;
const MAX_MARKETS = 4;
const LINE_WIDTH = 140;
const SEVERITY_ORDER = ["blocker", "error", "warn"];

/** 0 for `complete` and `complete_static`, 1 for `incomplete`. */
export function exitCode(report) {
  return report.verdict === "incomplete" ? EXIT.findings : EXIT.ok;
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const clip = (text, width) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

function place(finding) {
  if (!finding.file) return "";
  return finding.line ? `${finding.file}:${finding.line}` : finding.file;
}

function findingLine(finding, full) {
  const where = place(finding);
  const line = `  ${where ? `${where}  ` : ""}${oneLine(finding.message)}`;
  return full ? line : clip(line, LINE_WIDTH);
}

function counts(summary) {
  const parts = [];
  if (summary.fail) parts.push(`${plural(summary.fail, "check")} ${summary.fail === 1 ? "fails" : "fail"}`);
  if (summary.warn) parts.push(`${plural(summary.warn, "check")} ${summary.warn === 1 ? "warns" : "warn"}`);
  if (summary.unverified) parts.push(`${plural(summary.unverified, "runtime check")} did not run`);
  parts.push(`${plural(summary.pass, "check")} ${summary.pass === 1 ? "passes" : "pass"}`);
  return parts.join(", ");
}

/** The checks a developer must act on: failures first, then warnings, the most severe first, then the most findings. */
function groups(report) {
  const rank = (check) => (check.status === "fail" ? 0 : 1) * 10 + (SEVERITY_ORDER.indexOf(check.severity) + 1 || SEVERITY_ORDER.length + 1);
  return report.checks
    .filter((check) => check.verify !== "human" && (check.status === "fail" || check.status === "warn"))
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank(a.check) - rank(b.check) || b.check.findings.length - a.check.findings.length || a.index - b.index)
    .map(({ check }) => check);
}

function groupHeader(check) {
  const label = check.status === "fail" ? (check.severity === "blocker" ? "blocker" : "error") : "warn";
  const listed = Object.entries(check.listed_under ?? {}).map(([id, count]) => `${count} listed under ${id}`);
  const tail = [...(check.findings.length || !listed.length ? [plural(check.findings.length, "finding")] : []), ...listed].join(", ");
  return `${label.padEnd(8)}${check.id}  ${check.name}${check.beta ? " (beta)" : ""}: ${tail}`;
}

/**
 * The ranked fix list that ends the summary: highest impact first, each with the line that proves it. A fix that needs
 * the hosted tools carries a mark. `full` lists every fix with its remedy and the reason for the mark.
 */
function fixLines(report, full) {
  const fixes = report.fix_list ?? [];
  if (fixes.length === 0) return [];
  const shown = full ? fixes : fixes.slice(0, TOP_FIXES);
  const hosted = hostedProductLabel();
  const lines = ["", `Fix first, highest impact first${fixes.some((f) => f.needs_hosted) ? ` (marked [needs ${hosted}] = the free check cannot finish it)` : ""}:`];
  for (const fix of shown) {
    const mark = fix.needs_hosted ? ` [needs ${hosted}]` : "";
    lines.push(full ? `  ${fix.rank}. ${fix.id}  ${fix.evidence}${mark}` : `  ${fix.rank}. ${clip(`${fix.id}  ${fix.evidence}`, LINE_WIDTH - mark.length - 5)}${mark}`);
    if (full) {
      if (fix.fix) lines.push(`     fix: ${fix.fix}`);
      if (fix.hosted) lines.push(`     needs ${hosted}: ${fix.hosted}`);
    }
  }
  if (shown.length < fixes.length) lines.push(`  ${plural(fixes.length - shown.length, "more fix", "more fixes")}: --full`);
  return lines;
}

/**
 * The summary: the verdict first, then the findings grouped by check with counts, the first few of each
 * with `file:line`, and how to see the rest. It prints no absolute path.
 *
 * @param {object} report - The report from `runChecks`
 * @param {{ full?: boolean, legal?: boolean, closing?: boolean }} [options] - `full` lists every finding with its fix and has no
 *   line limit. `legal` says that the legal review items were asked for. `closing` ends it with CLOSING_LINE.
 * @returns {string} At most SUMMARY_MAX_LINES lines unless `full` is set. No trailing newline.
 */
export function renderSummary(report, { full = false, legal = false, closing = false } = {}) {
  const { project, summary } = report;
  const head = [];
  const markets = Object.entries(report.market_verdicts ?? {});
  head.push(`${report.verdict}  ${project.name || "project"}: ${counts(summary)}`);
  head.push(`platforms ${project.platforms.join(", ")}; base locale ${project.baseLocale || "en"}; ${markets.length ? `markets ${project.markets.join(", ")}` : "no market given (--markets de-DE,ja-JP)"}`);
  const shownMarkets = full ? markets : markets.slice(0, MAX_MARKETS);
  for (const [market, verdict] of shownMarkets) {
    head.push(`  ${market.padEnd(8)}${verdict.verdict.padEnd(17)}${verdict.fail} fail, ${verdict.warn} warn, ${verdict.pass} pass`);
  }
  if (markets.length > shownMarkets.length) head.push(`  ${plural(markets.length - shownMarkets.length, "more market")}: --full`);

  const acted = groups(report);
  const total = acted.reduce((sum, check) => sum + check.findings.length, 0);
  const unverified = report.checks.filter((check) => check.status === "unverified").map((check) => check.id);

  const foot = [];
  if (report.verdict === "complete") foot.push(summary.warn ? `No check fails. ${plural(summary.warn, "warning")} above ${summary.warn === 1 ? "does" : "do"} not change the verdict.` : "Every check that applies passed, the runtime checks included.");
  if (report.verdict === "complete_static") foot.push(`Every static check passed. Not run: ${unverified.join(", ")} (runtime checks: they need a running app).`);
  for (const { id, reason } of report.requested_not_run ?? []) foot.push(`Asked for but not run: ${id} (${oneLine(reason)}), so the verdict is incomplete.`);
  if (legal) foot.push(`${plural(report.human_review.length, "legal review item")} for a person to read${full ? "" : ": --full lists them"}. Not legal advice.`);
  else foot.push("Legal review items are off: --legal turns them on.");
  if (report.skipped_experimental?.length) {
    const ids = report.skipped_experimental.map((c) => c.id).join(", ");
    foot.push(`Experimental (beta) checks skipped (${ids}): --experimental turns them on.`);
  }
  if (closing) foot.push(CLOSING_LINE);

  const body = [];
  let shown = 0;
  if (full) {
    for (const check of acted) {
      body.push("", groupHeader(check));
      for (const finding of check.findings) {
        body.push(findingLine(finding, true));
        if (finding.fix) body.push(`    fix: ${oneLine(finding.fix)}`);
      }
      shown += check.findings.length;
    }
    const notes = report.checks.flatMap((check) => (check.notes ?? []).map((note) => ({ check, note })));
    if (notes.length) {
      body.push("", "notes (not defects: they change no verdict)");
      for (const { check, note } of notes) body.push(`  ${check.id}  ${findingLine(note, true).trim()}`);
    }
    if (legal && report.human_review.length) {
      body.push("", "legal review (a person must read each; this tool does not certify compliance)");
      for (const item of report.human_review) {
        body.push(`  ${item.id}  ${item.file ? `${item.file}  ` : ""}${oneLine(item.message)}`);
        if (item.fix) body.push(`    fix: ${oneLine(item.fix)}`);
      }
    }
  } else if (acted.length) {
    // The budget: the head, two blank lines, the foot and the "shown of" line are fixed. The rest is for
    // the groups: one header each, then findings in turn (one for each group, then a second, then a third).
    let budget = Math.max(1, SUMMARY_MAX_LINES - head.length - foot.length - 3 - fixLines(report, false).length);
    const listed = acted.length > budget ? acted.slice(0, budget - 1) : acted;
    budget -= listed.length + (listed.length < acted.length ? 1 : 0);
    const take = listed.map(() => 0);
    for (let round = 0; round < TOP_FINDINGS && budget > 0; round++) {
      for (let i = 0; i < listed.length && budget > 0; i++) {
        if (listed[i].findings.length > take[i]) {
          take[i]++;
          budget--;
        }
      }
    }
    body.push("");
    listed.forEach((check, i) => {
      body.push(groupHeader(check));
      for (const finding of check.findings.slice(0, take[i])) body.push(findingLine(finding, false));
      shown += take[i];
    });
    if (listed.length < acted.length) body.push(`${plural(acted.length - listed.length, "more check")} with findings: --full`);
  }

  if (acted.length) {
    foot.unshift(full || shown === total
      ? `${plural(total, "finding")}${full ? "" : ". --full adds the fix for each"}. --json is for your agent.`
      : `${shown} of ${plural(total, "finding")} shown. --full lists all with the fix for each, --json is for your agent.`);
  }
  return [...head, ...body, ...fixLines(report, full), ...(acted.length || body.length ? [""] : []), ...foot].join("\n");
}

/**
 * What a command prints on stdout for a report: the JSON report and nothing else, the pull request comment, or the summary.
 * @param {object} report
 * @param {{ json?: boolean, full?: boolean, legal?: boolean, prComment?: boolean, baseline?: object | null, closing?: boolean }} [options]
 *   `closing` adds CLOSING_LINE to the summary only (renderSummary). `prComment` prints the Markdown a pull request gets (pr-comment.mjs); `baseline` is the base branch's report, so the comment can say what is new.
 */
export function renderOutput(report, { json = false, full = false, legal = false, prComment = false, baseline = null, closing = false } = {}) {
  if (json) return JSON.stringify(report, null, 2);
  return prComment ? renderPrComment(report, { baseline }) : renderSummary(report, { full, legal, closing });
}
