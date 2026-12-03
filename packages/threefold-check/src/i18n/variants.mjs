// Variant rules for regional language dialects (e.g. es-ES vs es-MX, pt-PT vs pt-BR, fr-CA vs fr-FR, de-CH vs de-AT, zh-TW vs mainland, en-GB vs en-US).
// Exported for reuse by Track C (i18n checker) and Track D (variant_lint service).
import { readdir, readFile } from "node:fs/promises";

const dataDirUrl = new URL("./data/", import.meta.url);
let allRulesCache = null;

// A word boundary that counts accented letters as letters (JavaScript's \b does not).
const UNICODE_BOUNDARY = "(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))";

async function getAllRules() {
  if (!allRulesCache) {
    const entries = await readdir(dataDirUrl);
    const variantFiles = entries
      .filter((file) => file.startsWith("variants-") && file.endsWith(".json"))
      .sort();
    const rules = [];
    for (const file of variantFiles) {
      const raw = await readFile(new URL(`./data/${file}`, import.meta.url), "utf8");
      const data = JSON.parse(raw);
      if (Array.isArray(data.rules)) {
        rules.push(...data.rules);
      }
    }
    allRulesCache = rules;
  }
  return allRulesCache;
}

/** The country or region of a locale tag in English ("es-MX" is "Mexico", "es-419" is "Latin America"), or the tag when it has none. */
function regionName(variant) {
  const region = variant.split("-").find((part, i) => i > 0 && /^(?:[A-Za-z]{2}|\d{3})$/.test(part));
  if (!region) return variant;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(region.toUpperCase()) ?? variant;
  } catch {
    // A region code Intl cannot read: the tag is the name.
    return variant;
  }
}

/**
 * Lint a given string against regional dialect rules.
 *
 * @param {string} text - Copy or text snippet to lint
 * @param {string} variant - BCP 47 locale tag (e.g. "es-ES", "es-MX", "es-AR", "es-419")
 * @returns {Promise<{ valid: boolean, variant: string, issues: Array<{ ruleId: string, name: string, matchedText: string, index: number, message: string, severity: string, suggestion: string, source: string }> }>}
 */
export async function lintVariant(text, variant) {
  if (typeof text !== "string" || !variant) {
    return { valid: true, variant: variant || "", issues: [] };
  }

  const normalizedVariant = String(variant).trim().replace(/_/g, "-");
  const rules = await getAllRules();
  const issues = [];

  for (const rule of rules) {
    const applies = rule.appliesTo.some((tag) => {
      if (tag === normalizedVariant) return true;
      if (tag.toLowerCase() === normalizedVariant.toLowerCase()) return true;
      // e.g. es-MX applies when target is es-MX or es-419 applies to Latin America
      return false;
    });

    if (!applies) continue;
    // A rule with a `uses` list names, for each country it covers, the word that country uses instead. The word is flagged only
    // for a country on the list, and the message says which word that country uses.
    const use = rule.uses ? Object.entries(rule.uses).find(([tag]) => tag.toLowerCase() === normalizedVariant.toLowerCase())?.[1] : undefined;
    if (rule.uses && !use) continue;

    // Global flag to match every instance. \b in a JavaScript regex only knows ASCII letters, so
    // "os" would match inside "desafíos" (í is not a word character to it): boundaries are made
    // Unicode-aware, with the u flag.
    const base = rule.flags ? (rule.flags.includes("g") ? rule.flags : `${rule.flags}g`) : "gi";
    const flags = base.includes("u") ? base : `${base}u`;
    const patternStr = rule.pattern.includes("\\b")
      ? rule.pattern.replaceAll("\\b", UNICODE_BOUNDARY)
      : rule.pattern;
    const regex = new RegExp(patternStr, flags);
    let match;
    while ((match = regex.exec(text)) !== null) {
      const matchedText = match[0];
      // The acronym for an operating system is not the Spanish pronoun.
      if (rule.id === "VAR-ES-VOSOTROS-LATAM" && matchedText === "OS") continue;
      const index = match.index;
      const fill = (text) => text.replace(/\{match\}/g, matchedText).replace(/\{use\}/g, use ?? "").replace(/\{country\}/g, regionName(normalizedVariant));
      const message = fill(rule.message);

      issues.push({
        ruleId: rule.id,
        name: rule.name,
        matchedText,
        index,
        message,
        severity: rule.severity || "warn",
        suggestion: fill(rule.suggestion || ""),
        source: rule.source || ""
      });

      if (regex.lastIndex === index) {
        regex.lastIndex++;
      }
    }
  }

  return {
    valid: issues.length === 0,
    variant: normalizedVariant,
    issues
  };
}
