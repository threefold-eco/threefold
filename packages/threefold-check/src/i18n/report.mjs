// i18n report schema and Markdown renderer
// Follows C2 verdict model: complete | complete_static | incomplete, verified_coverage,
// separate human_review list ("still needs a person"), and evidence snippets.

import { cutText } from "#core/cut-text.mjs";

/**
 * Render structured JSON report to readable Markdown.
 */
export function renderMarkdownReport(report) {
  const { summary, verdict, verified_coverage, human_review, checks, project, generated_at } = report;

  const verdictBadge =
    verdict === "complete"
      ? "✅ **COMPLETE** (Static & Runtime Verified)"
      : verdict === "complete_static"
        ? "🟡 **COMPLETE_STATIC** (Static Verified; Runtime Pending)"
        : "❌ **INCOMPLETE** (Remediation Required)";

  const coveragePct = `${Math.round(verified_coverage * 100)}%`;

  let md = `# threefold i18n Readiness Report\n\n`;
  md += `**Project:** \`${project.name || "project"}\`  \n`;
  md += `**Target Markets:** ${project.markets.length > 0 ? project.markets.join(", ") : "All"}  \n`;
  md += `**Base Locale:** \`${project.baseLocale || "en"}\`  \n`;
  md += `**Detected Platforms:** ${Array.from(project.platforms || []).join(", ")}  \n`;
  md += `**Generated:** ${generated_at}  \n\n`;

  md += `## Verdict: ${verdictBadge}\n\n`;
  md += `- **Verified Coverage:** **${coveragePct}** of applicable automated checks ran\n`;
  md += `- **Passed Checks:** ${summary.pass}\n`;
  md += `- **Failed Checks:** ${summary.fail}\n`;
  md += `- **Warnings:** ${summary.warn}\n`;
  md += `- **Unverified (Runtime):** ${summary.unverified}\n`;
  md += `- **Human Review Items:** ${human_review.length} still need a person\n\n`;

  if (report.market_verdicts && Object.keys(report.market_verdicts).length > 0) {
    md += `### Target Market Readiness\n\n`;
    md += `| Market | Verdict | Coverage | Pass | Fail | Warn | Human Review |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
    for (const [mkt, mv] of Object.entries(report.market_verdicts)) {
      const mvBadge = mv.verdict === "complete" ? "✅ `complete`" : mv.verdict === "complete_static" ? "🟡 `complete_static`" : "❌ `incomplete`";
      const mvCov = `${Math.round(mv.verified_coverage * 100)}%`;
      md += `| \`${mkt}\` | ${mvBadge} | ${mvCov} | ${mv.pass} | ${mv.fail} | ${mv.warn} | ${mv.human_review_count} |\n`;
    }
    md += `\n`;
  }
  // Human Review Section: "Still Needs a Person"
  md += `## 👤 Still Needs a Person (Human Legal & Linguistic Review)\n\n`;
  md += `> **Notice:** Not legal advice. Threefold reports detected text against statutory requirements for counsel review and never certifies compliance.\n\n`;

  if (human_review.length === 0) {
    md += `*No market-specific statutory reviews flagged for current configuration.*\n\n`;
  } else {
    for (const item of human_review) {
      md += `### [${item.id}] ${item.name}\n`;
      md += `- **Status:** Needs Human Review\n`;
      if (item.source) md += `- **Statutory Reference:** [${item.source}](${item.source})\n`;
      if (item.file) md += `- **Location:** \`${item.file}\`${item.line ? `:${item.line}` : ""}\n`;
      if (item.snippet) md += `- **Detected Copy:** \`${cutText(item.snippet, 240)}\`\n`;
      md += `- **Assessment:** ${item.message}\n`;
      if (item.fix) md += `- **Recommended Action:** ${item.fix}\n`;
      md += `\n`;
    }
  }

  // Automated Checks Table
  md += `## 📋 Automated Checks Breakdown\n\n`;
  md += `| Check ID | Platform | Name | Verification | Status | Issues |\n`;
  md += `| :--- | :--- | :--- | :--- | :--- | :--- |\n`;

  for (const c of checks) {
    if (c.verify === "human") continue; // Shown in human review section
    const statusIcon =
      c.status === "pass"
        ? "✅ Pass"
        : c.status === "fail"
          ? "❌ Fail"
          : c.status === "warn"
            ? "⚠️ Warn"
            : c.status === "unverified"
              ? "⏳ Unverified"
              : "⚪ N/A";
    const issuesCount = c.findings ? c.findings.length : 0;
    const nameDisplay = c.beta ? `${c.name} *(beta)*` : c.name;
    md += `| \`${c.id}\` | ${c.platform} | ${nameDisplay} | ${c.verify} | ${statusIcon} | ${issuesCount} |\n`;
  }
  md += `\n`;

  // Detailed Findings and Fix Hints
  const failedOrWarned = checks.filter((c) => c.status === "fail" || c.status === "warn");
  if (failedOrWarned.length > 0) {
    md += `## 🔍 Findings & Remediation Hints\n\n`;
    for (const c of failedOrWarned) {
      md += `### \`${c.id}\`: ${c.name} (${c.status.toUpperCase()})\n`;
      md += `*Source: [${c.source}](${c.source})*\n\n`;
      for (const f of c.findings || []) {
        if (f.file) md += `- **File:** \`${f.file}\`${f.line ? ` (line ${f.line})` : ""}\n`;
        if (f.snippet) md += `  - **Code:** \`${cutText(f.snippet, 240)}\`\n`;
        md += `  - **Issue:** ${f.message}\n`;
        if (f.fix) md += `  - **Fix:** ${f.fix}\n`;
      }
      for (const [id, count] of Object.entries(c.listed_under ?? {})) {
        md += `- ${count} more ${count === 1 ? "finding is" : "findings are"} listed under \`${id}\`: the same place, reported once.\n`;
      }
      md += `\n`;
    }
  }

  return md;
}

/**
 * Report JSON Schema for registry and API validation.
 */
const REPORT_SCHEMA = {
  type: "object",
  required: ["verdict", "verified_coverage", "summary", "checks", "human_review", "project"],
  properties: {
    verdict: {
      type: "string",
      enum: ["complete", "complete_static", "incomplete"],
      description: "Overall readiness verdict"
    },
    verified_coverage: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description: "Share of applicable automated checks verified (static and runtime)"
    },
    market_verdicts: {
      type: "object",
      description: "Readiness verdicts per target market"
    },
    summary: {
      type: "object",
      properties: {
        pass: { type: "integer" },
        fail: { type: "integer" },
        warn: { type: "integer" },
        unverified: { type: "integer" },
        not_applicable: { type: "integer" }
      }
    },
    human_review: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "name", "message"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          file: { type: "string" },
          snippet: { type: "string" },
          message: { type: "string" },
          fix: { type: "string" },
          source: { type: "string" }
        }
      }
    },
    checks: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "name", "platform", "verify", "status"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          platform: { type: "string" },
          verify: { type: "string", enum: ["static", "runtime", "human"] },
          severity: { type: "string" },
          source: { type: "string" },
          status: { type: "string", enum: ["pass", "fail", "warn", "unverified", "not_applicable", "review"] },
          findings: { type: "array" },
          notes: { type: "array", description: "Information that is not a defect: it changes no status and no count" },
          listed_under: { type: "object", description: "Findings of this check that another check lists (check id to count): one defect is one finding" }
        }
      }
    },
    project: {
      type: "object",
      properties: {
        name: { type: "string" },
        markets: { type: "array", items: { type: "string" } },
        baseLocale: { type: "string" },
        platforms: { type: "array", items: { type: "string" } }
      }
    },
    generated_at: { type: "string" }
  }
};
