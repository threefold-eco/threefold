// The ranked fix list at the end of a report: what to fix first for a new country, each with the line that proves it,
// and a mark on the fixes that need the hosted tools. It reads a finished report and runs no check.

/**
 * The name of the hosted product. The owners have not chosen it, so it is a placeholder here, and this constant is the
 * one place to set it. While it holds a placeholder (`{{...}}`), every line a person reads says "the hosted threefold
 * tools" instead. `skills/localise-app/SKILL.md` carries the same neutral phrase as plain text: change it with this constant.
 */
export const HOSTED_PRODUCT_NAME = "{{PRODUCT_NAME}}";

/** The name printed to a person: the hosted product's name once it is set, and a neutral phrase until then. */
export const hostedProductLabel = () => (HOSTED_PRODUCT_NAME.includes("{{") ? "the hosted threefold tools" : HOSTED_PRODUCT_NAME);

// How much of a country's reach or sales a failing check blocks, from 0 to 100. A check that is not here counts 50.
// Missing translations and a rejected listing come first: nothing else matters when the product is not in the language.
// Then the pages that search engines and shoppers need to find and buy. Housekeeping comes last.
const IMPACT = {
  "CHK-CORE-002": 95, "CHK-IOS-001": 90, "CHK-AND-002": 90, "CHK-WEB-001": 90, "CHK-FLT-001": 90,
  "CHK-STORE-LIMITS": 92, "CHK-CORE-010": 85, "CHK-IOS-002": 85, "CHK-WEB-004": 88, "CHK-SHOP-003": 86, "CHK-SHOP-001": 84,
  "CHK-CORE-004": 80, "CHK-AND-005": 78, "CHK-CORE-001": 75, "CHK-WEB-002": 75, "CHK-CORE-008": 70, "CHK-IOS-003": 70, "CHK-WEB-005": 70,
  "CHK-SHOP-002": 66, "CHK-STORE-SCREENSHOTS": 65, "CHK-STORE-KEYWORDS": 62, "CHK-CORE-005": 60, "CHK-AND-003": 60,
  "CHK-FLT-002": 60, "CHK-RN-001": 60, "CHK-CORE-009": 55, "CHK-WEB-003": 55, "CHK-AND-004": 55, "CHK-IOS-004": 50,
  "CHK-VAR-SPANISH": 50, "CHK-AND-001": 40, "CHK-CORE-003": 20
};
const SEVERITY_BONUS = { blocker: 8, error: 4, warn: 0 };
const WARN_WEIGHT = 0.6;
const FINDING_BONUS_MAX = 10;
const EVIDENCE_WIDTH = 160;

// What the free check cannot settle, because it needs data that only the hosted tools hold.
const HOSTED = {
  "CHK-STORE-KEYWORDS": "Choosing the words that fill the freed characters needs live search demand for each country.",
  "CHK-SHOP-001": "Choosing the price to charge in that country needs its local price levels and competitor prices.",
  "CHK-SHOP-002": "Knowing which payment method most shoppers in that country use needs market data for each country."
};

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const clip = (text, width) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);

/** `file:line  message` for the first finding of a check, or its message alone. */
function evidenceOf(finding) {
  const where = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ""}  ` : "";
  return clip(`${where}${oneLine(finding.message)}`, EVIDENCE_WIDTH);
}

/**
 * The checks that fail or warn, ranked by impact, highest first. A failing check outranks a warning of the same weight.
 * @param {{ checks: Array<{ id: string, name: string, status: string, severity?: string, verify?: string, findings: Array<{ file?: string, line?: number, message?: string, fix?: string }> }> }} report
 * @returns {Array<{ rank: number, id: string, name: string, status: "fail" | "warn", severity: string, impact: number, findings: number, evidence: string, fix: string, needs_hosted: boolean, hosted: string | null }>}
 */
export function buildFixList(report) {
  const items = report.checks
    .filter((check) => check.verify !== "human" && (check.status === "fail" || check.status === "warn") && check.findings.length > 0)
    .map((check) => {
      const impact = Math.round((IMPACT[check.id] ?? 50) * (check.status === "fail" ? 1 : WARN_WEIGHT) + (SEVERITY_BONUS[check.severity] ?? 0) + Math.min(check.findings.length, FINDING_BONUS_MAX));
      const lead = check.findings.find((f) => f.status === check.status) ?? check.findings[0];
      return {
        id: check.id,
        name: check.name,
        status: check.status,
        severity: check.severity ?? "warn",
        impact,
        findings: check.findings.length,
        evidence: evidenceOf(lead),
        fix: oneLine(lead.fix ?? check.findings.find((f) => f.fix)?.fix ?? ""),
        needs_hosted: check.id in HOSTED,
        hosted: HOSTED[check.id] ?? null
      };
    })
    .sort((a, b) => b.impact - a.impact || a.id.localeCompare(b.id));
  return items.map((item, index) => ({ rank: index + 1, ...item }));
}

/** The line that marks a fix as needing the hosted tools. */
export const hostedMark = (item) => (item.needs_hosted ? ` [needs ${hostedProductLabel()}: ${item.hosted}]` : "");
