import { cutText } from "#core/cut-text.mjs";
import { readFile } from "node:fs/promises";

let checkStatusCache = null;
async function getCheckStatus() {
  if (!checkStatusCache) {
    try {
      const raw = await readFile(new URL("./data/check-status.json", import.meta.url), "utf8");
      checkStatusCache = JSON.parse(raw);
    } catch {
      checkStatusCache = { checks: {} };
    }
  }
  return checkStatusCache;
}
// i18n Check Engine: orchestrates context creation, check execution,
// C2 verdict aggregation, and report generation.
import { basename, isAbsolute, relative, sep } from "node:path";
import { createProjectContext } from "./context.mjs";
import { isWebLocaleJsonFile } from "./resolve-target.mjs";
import { getApplicableChecks, unknownChecksMessage } from "./checks/index.mjs";
import { renderMarkdownReport } from "./report.mjs";
import { buildFixList } from "./fix-list.mjs";

/**
 * The project's path as a report may hold it: relative to the folder the command ran in ("." for that
 * folder itself). A report is uploaded and pasted into issues, so it must not name the user's home folder
 * (docs/open-source.md, section 8, gate 4). A project outside that folder would need "../" steps that can
 * name the same folders, so it gets its folder name alone.
 * @param {string} root - Absolute path of the project
 * @param {string} [cwd]
 */
export function reportPath(root, cwd = process.cwd()) {
  const path = relative(cwd, root);
  if (path === "") return ".";
  return path.startsWith("..") || isAbsolute(path) ? basename(root) : path.split(sep).join("/");
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A file that holds one locale's copy: a locale dictionary, an ARB file, an .lproj folder, an Android values-*
// folder or store metadata. Only such a file names its market in its path; "src/api/get_user_by_id.ts" does not.
const isLocaleResourceFile = (file) =>
  isWebLocaleJsonFile(file) || /\.arb$/i.test(file) || /\.lproj\//i.test(file) || /(?:^|\/)values-[^/]+\//i.test(file) || /(?:^|\/)(?:metadata|screenshots)\//i.test(file);

/**
 * The markets a finding belongs to, or null when it names none (a general finding counts for every market).
 * A locale resource file belongs to the markets whose locale it names as whole path segments ("locales/es.json",
 * "values-pt-rBR", "de.lproj"): a market whose region it also names wins over one that shares only the language.
 * Any other file belongs to no market by its path. A message belongs to the markets whose full tag it names.
 */
function findingMarkets(finding, markets) {
  if (finding.file && isLocaleResourceFile(finding.file)) {
    const segments = finding.file.toLowerCase().split(/[/._+-]/);
    let best = 0;
    let owners = [];
    for (const market of markets) {
      const [lang, ...rest] = market.toLowerCase().split("-");
      const region = rest.at(-1);
      let score = 0;
      segments.forEach((s, i) => {
        if (s !== lang) return;
        const next = segments[i + 1];
        score = Math.max(score, region && (next === region || next === `r${region}`) ? 2 : 1);
      });
      if (score > best) [best, owners] = [score, [market]];
      else if (score && score === best) owners.push(market);
    }
    if (owners.length) return owners;
  }
  if (finding.message) {
    const owners = markets.filter((m) => new RegExp(`(?<![\\w-])${escapeRegExp(m)}(?![\\w-])`, "i").test(finding.message));
    if (owners.length) return owners;
  }
  return null;
}

/**
 * Execute all applicable i18n checks against a project directory.
 *
 * @param {string} projectDir - Path to project directory
 * @param {object} options - Options: markets, baseLocale, excludePaths, runtime, url, runtimeResults,
 *   legal (default true; false leaves out the checks that only a person can settle, `verify: "human"`),
 *   experimental (default false; true includes checks calibrated as "beta" in check-status.json),
 *   checks (optional list of check ids to run; explicitly named checks bypass the beta gate)
 * @returns {Promise<{ report: object, markdown: string }>}
 */
export async function runChecks(projectDir, options = {}) {
  const ctx = await createProjectContext(projectDir, {
    markets: options.markets,
    baseLocale: options.baseLocale,
    excludePaths: options.excludePaths
  });

  // Attach pre-computed runtime results if provided
  ctx.runtimeResults = options.runtimeResults || {};

  // If runtime web was requested and url provided, runner can be invoked
  if (options.runtime === "web" && options.url) {
    try {
      const { runWebRuntimeCheck } = await import("./runners/web.mjs");
      ctx.runtimeResults.web = await runWebRuntimeCheck({ url: options.url, markets: ctx.markets });
    } catch (err) {
      ctx.runtimeResults.web = [{
        id: "CHK-RUN-WEB01",
        status: "unverified",
        message: `Web runtime check failed: ${err.message}`
      }];
    }
  }

  const requestedChecks = Array.isArray(options.checks)
    ? new Set(options.checks.map((id) => String(id).trim()).filter(Boolean))
    : typeof options.checks === "string" && options.checks.trim()
      ? new Set(options.checks.split(",").map((id) => id.trim()).filter(Boolean))
      : null;
  if (requestedChecks) {
    const badChecks = unknownChecksMessage([...requestedChecks]);
    if (badChecks) throw new Error(badChecks);
  }
  const includeExperimental = options.experimental === true;
  const checkStatusData = options.checkStatus || (await getCheckStatus());

  const projectChecks = getApplicableChecks(ctx);
  const candidateChecks = projectChecks.filter((check) => {
    if (options.legal === false && check.verify === "human") return false;
    if (requestedChecks && requestedChecks.size > 0 && !requestedChecks.has(check.id)) return false;
    return true;
  });

  const applicableChecks = [];
  const skippedExperimental = [];
  for (const check of candidateChecks) {
    const isBeta = checkStatusData.checks?.[check.id]?.status === "beta";
    const explicitlyRequested = requestedChecks?.has(check.id) ?? false;
    if (isBeta && !includeExperimental && !explicitlyRequested) {
      skippedExperimental.push({
        id: check.id,
        name: check.name,
        platform: check.platform,
        reason: "beta (pass --experimental to run)"
      });
      continue;
    }
    applicableChecks.push(check);
  }

  const checkResults = [];
  const humanReviewItems = [];

  let passCount = 0;
  let failCount = 0;
  let warnCount = 0;
  let unverifiedCount = 0;
  let naCount = 0;
  /** @type {Map<string, string>} the message of each check that answered not_applicable */
  const notApplicable = new Map();

  for (const check of applicableChecks) {
    let findings = [];
    try {
      findings = await check.run(ctx);
    } catch (err) {
      findings = [{
        id: check.id,
        status: "fail",
        message: `Check execution error: ${err.message}`
      }];
    }

    if (!Array.isArray(findings)) findings = [findings];
    findings = findings.map((finding) => typeof finding?.snippet === "string"
      ? { ...finding, snippet: cutText(finding.snippet, 240) }
      : finding);

    if (check.verify === "human") {
      // Human review items are segregated into "still needs a person"
      const allNA = findings.length > 0 && findings.every((f) => f.status === "not_applicable");
      if (allNA) {
        naCount++;
        notApplicable.set(check.id, findings[0].message);
        checkResults.push({
          id: check.id,
          name: check.name,
          platform: check.platform,
          verify: check.verify,
          severity: check.severity,
          source: check.source,
          status: "not_applicable",
          findings: []
        });
        continue;
      }
      for (const f of findings) {
        if (f.status === "not_applicable") continue;
        humanReviewItems.push({
          id: check.id,
          name: check.name,
          file: f.file,
          snippet: f.snippet,
          message: f.message,
          fix: f.fix,
          source: check.source
        });
      }
      checkResults.push({
        id: check.id,
        name: check.name,
        platform: check.platform,
        verify: check.verify,
        severity: check.severity,
        source: check.source,
        status: "review",
        findings
      });
      continue;
    }

    // Automated checks. An "info" finding is a note: it is kept in `notes` and never changes a status or a count.
    const notes = findings.filter((f) => f?.status === "info");
    findings = findings.filter((f) => f?.status !== "info");
    let status = "pass";
    const hasFail = findings.some((f) => f.status === "fail");
    const hasUnverified = findings.some((f) => f.status === "unverified");
    const hasWarn = findings.some((f) => f.status === "warn");
    const isNA = findings.length === 1 && findings[0].status === "not_applicable";

    if (isNA) {
      status = "not_applicable";
      naCount++;
      notApplicable.set(check.id, findings[0].message);
    } else if (hasFail) {
      status = "fail";
      failCount++;
    } else if (hasUnverified) {
      status = "unverified";
      unverifiedCount++;
    } else if (hasWarn) {
      status = "warn";
      warnCount++;
    } else {
      status = "pass";
      passCount++;
    }

    const isBeta = checkStatusData.checks?.[check.id]?.status === "beta";
    checkResults.push({
      id: check.id,
      name: check.name,
      platform: check.platform,
      verify: check.verify,
      severity: check.severity,
      source: check.source,
      beta: isBeta,
      status,
      findings: findings.filter((f) => f.status !== "pass" && f.status !== "not_applicable"),
      ...(notes.length ? { notes } : {})
    });
  }

  // One defect, one finding. A check with `yieldsTo` reports a defect that a more specific check reports
  // too. A finding of both at the same place stays with the specific check and is named there. Each
  // check keeps its status, so the verdict and the counts of checks do not change.
  const place = (f) => `${f.file}:${f.line}:${f.column}`;
  for (const check of applicableChecks) {
    const own = check.yieldsTo && checkResults.find((c) => c.id === check.id);
    const other = own && checkResults.find((c) => c.id === check.yieldsTo);
    if (!other) continue;
    const there = new Map(other.findings.filter((f) => f.file && f.line).map((f) => [place(f), f]));
    const kept = own.findings.filter((f) => {
      const same = f.file && f.line ? there.get(place(f)) : null;
      if (same) same.also_reported_by = [...(same.also_reported_by ?? []), own.id];
      return !same;
    });
    if (kept.length < own.findings.length) own.listed_under = { [other.id]: own.findings.length - kept.length };
    own.findings = kept;
  }

  // A finding that names another check in `listed_under` is a defect that check lists too: CHK-CORE-002 counts a
  // catalogue's missing keys in one finding and CHK-IOS-001 lists each key (BUG-504). It leaves the list, and is counted
  // under that check, when that check ran and has a failing finding in the same file. Otherwise it stays, so a run of
  // one check loses nothing.
  for (const own of checkResults) {
    const moved = {};
    own.findings = own.findings.filter((f) => {
      const other = typeof f.listed_under === "string" && f.file ? checkResults.find((c) => c.id === f.listed_under) : null;
      if (!other || other === own || !other.findings.some((o) => o.status === "fail" && o.file === f.file)) return true;
      moved[other.id] = (moved[other.id] ?? 0) + 1;
      return false;
    });
    for (const [id, count] of Object.entries(moved)) own.listed_under = { ...own.listed_under, [id]: (own.listed_under?.[id] ?? 0) + count };
  }

  // Verified coverage: share of applicable automated checks that actually ran
  const automatedApplicable = passCount + failCount + warnCount + unverifiedCount;
  const automatedRan = passCount + failCount + warnCount;
  const verified_coverage = automatedApplicable > 0
    ? Number((automatedRan / automatedApplicable).toFixed(4))
    : 1.0;

  // A check named in --checks that did not apply, or that found nothing in the project to check, has not
  // checked anything: a CI step that gates on it must not pass as "complete".
  const requestedNotRun = requestedChecks && requestedChecks.size > 0
    ? [...requestedChecks].filter((id) => !applicableChecks.some((check) => check.id === id) || notApplicable.has(id)).map((id) => ({
      id,
      reason: notApplicable.get(id)
        ?? (projectChecks.some((check) => check.id === id)
          ? "legal review checks are off (--legal turns them on)"
          : "it does not apply to this project's platforms or markets")
    }))
    : [];

  // C2 Verdict calculation
  let verdict = "complete";
  if (failCount > 0 || requestedNotRun.length > 0) {
    verdict = "incomplete";
  } else if (unverifiedCount > 0) {
    verdict = "complete_static";
  } else {
    verdict = "complete";
  }
  // Compute per-market verdicts
  const market_verdicts = {};
  // Checks read the normalised tags (ctx.markets); the report keeps the codes the caller typed (ctx.requestedMarkets).
  ctx.markets.forEach((market, index) => {
    const typed = ctx.requestedMarkets[index];
    const mLower = market.toLowerCase();
    const mLang = mLower.split("-")[0];

    let mPass = 0;
    let mFail = 0;
    let mWarn = 0;
    let mUnverified = 0;

    for (const c of checkResults) {
      if (c.verify === "human" || c.status === "not_applicable") continue;

      // Check if check has market constraint
      const origCheck = applicableChecks.find((ac) => ac.id === c.id);
      if (origCheck?.markets) {
        const appliesToM = origCheck.markets.some((om) => {
          const omLower = om.toLowerCase();
          return omLower === mLower || omLower === mLang;
        });
        if (!appliesToM) continue;
      }

      // Check if findings belong to another market
      if (c.status === "fail") {
        const mFindings = (c.findings || []).filter((f) => {
          const owners = findingMarkets(f, ctx.markets);
          // General failure applies to all markets
          return owners === null || owners.includes(market);
        });
        if (mFindings.length > 0 || (c.findings || []).length === 0) {
          mFail++;
        } else {
          mPass++;
        }
      } else if (c.status === "unverified") {
        mUnverified++;
      } else if (c.status === "warn") {
        mWarn++;
      } else if (c.status === "pass") {
        mPass++;
      }
    }

    const mAutomatedApplicable = mPass + mFail + mWarn + mUnverified;
    const mAutomatedRan = mPass + mFail + mWarn;
    const mCoverage = mAutomatedApplicable > 0 ? Number((mAutomatedRan / mAutomatedApplicable).toFixed(4)) : 1.0;

    let mVerdict = "complete";
    if (mFail > 0) mVerdict = "incomplete";
    else if (mUnverified > 0) mVerdict = "complete_static";

    const mHumanCount = humanReviewItems.filter((hr) => {
      const hrCheck = applicableChecks.find((ac) => ac.id === hr.id);
      if (hrCheck?.markets) {
        return hrCheck.markets.some((om) => om.toLowerCase() === mLower || om.toLowerCase() === mLang);
      }
      return true;
    }).length;

    market_verdicts[typed] = {
      verdict: mVerdict,
      verified_coverage: mCoverage,
      pass: mPass,
      fail: mFail,
      warn: mWarn,
      unverified: mUnverified,
      human_review_count: mHumanCount
    };
  });

  const report = {
    verdict,
    verified_coverage,
    market_verdicts,
    summary: {
      pass: passCount,
      fail: failCount,
      warn: warnCount,
      unverified: unverifiedCount,
      not_applicable: naCount,
      total_checks: applicableChecks.length
    },
    human_review: humanReviewItems,
    checks: checkResults,
    fix_list: buildFixList({ checks: checkResults }),
    ...(skippedExperimental.length ? { skipped_experimental: skippedExperimental } : {}),
    ...(requestedNotRun.length ? { requested_not_run: requestedNotRun } : {}),
    project: {
      name: basename(ctx.root),
      path: reportPath(ctx.root),
      markets: ctx.requestedMarkets,
      baseLocale: ctx.baseLocale,
      platforms: Array.from(ctx.platforms)
    },
    generated_at: new Date().toISOString()
  };

  const markdown = renderMarkdownReport(report);

  return { report, markdown, ctx };
}
