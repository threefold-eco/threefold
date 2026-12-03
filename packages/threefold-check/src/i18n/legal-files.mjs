// Shared candidate file selection and market-scope helpers for CHK-LEG-* checks.
// Keeps legal checks fast on large repos (avoiding 100k+ non-UI data/curriculum JSON dumps)
// while normalizing market codes (e.g. "jp" -> "ja-JP", "mx" -> "es-MX") consistently.
import { isWebLocaleJsonFile, normalizeTargetLocale } from "./resolve-target.mjs";

const LEGAL_OR_UI_CODE_EXT =
  /\.(?:html|jsx|tsx|vue|svelte|astro|mdx|js|ts|swift|kt|dart|arb|strings|xcstrings|stringsdict|xml)$/i;

const LEGAL_OR_UI_DATA_SEGMENT =
  /(?:^|\/)[^/]*(?:legal|impressum|privacy|datenschutz|terms|policy|consent|gdpr|dsgvo|tokushoho|profeco|arrepentimiento|widerruf|desistimiento|footer|checkout|billing|pricing|pay|order|notice|disclosure|domain|app|config|i18n|locale|locales|translation|translations|lang|strings|messages|copy|ui|web|store|fastlane|metadata)[^/]*(?:\/|$)/i;

/**
 * Parse a normalized BCP-47 tag into lowercase `{ lang, region }` via `Intl.Locale`, handling script
 * subtags (e.g. `es-Latn-MX` -> `{ lang: "es", region: "mx" }`).
 * @param {string} tag
 */
export function parseLocaleTag(tag) {
  const clean = String(tag ?? "").trim().replace(/_/g, "-");
  if (!clean) return { lang: "", region: "" };
  try {
    const loc = new Intl.Locale(clean);
    return { lang: (loc.language ?? "").toLowerCase(), region: (loc.region ?? "").toLowerCase() };
  } catch {
    const parts = clean.toLowerCase().split("-");
    const lang = parts[0] ?? "";
    const region = parts.slice(1).find((p) => /^[a-z]{2}$|^\d{3}$/.test(p)) ?? "";
    return { lang, region };
  }
}

/**
 * Filter project files to UI, markup, code, localization catalogs, docs, and locale/legal data files.
 * @param {{ files: string[] }} ctx
 * @param {{ includeText?: boolean, includeMarkdown?: boolean }} [opts]
 */
export function legalCandidateFiles(ctx, { includeText = true, includeMarkdown = true } = {}) {
  const out = [];
  for (const file of ctx.files) {
    if (LEGAL_OR_UI_CODE_EXT.test(file)) {
      out.push(file);
      continue;
    }
    if (includeMarkdown && /\.md$/i.test(file)) {
      out.push(file);
      continue;
    }
    if (/\.json$/i.test(file)) {
      if (isWebLocaleJsonFile(file) || LEGAL_OR_UI_DATA_SEGMENT.test(file)) out.push(file);
      continue;
    }
    if (includeText && /\.txt$/i.test(file)) {
      if (LEGAL_OR_UI_DATA_SEGMENT.test(file)) out.push(file);
    }
  }
  return out;
}

/**
 * Match a target market against a check's declared market entry without raw prefix collisions
 * (e.g. "ar-SA" never matches Argentina "ar"; "de-AT"/"ch" never match Germany "de-DE"/"de").
 * @param {string} targetMarket
 * @param {string} checkMarket
 * @param {{ jurisdiction?: boolean }} [opts]
 */
export function marketMatchesDeclared(targetMarket, checkMarket, { jurisdiction = false } = {}) {
  const tRaw = String(targetMarket ?? "").trim().replace(/_/g, "-").toLowerCase();
  const cRaw = String(checkMarket ?? "").trim().replace(/_/g, "-").toLowerCase();
  if (!tRaw || !cRaw) return false;
  if (tRaw === cRaw) return true;
  const t = parseLocaleTag(normalizeTargetLocale(targetMarket));
  const c = parseLocaleTag(normalizeTargetLocale(checkMarket));
  if (c.region && t.region) return t.lang === c.lang && t.region === c.region;
  if (!jurisdiction && !c.region && c.lang && t.lang === c.lang) return true;
  return false;
}

/**
 * Check whether any target market in ctx.markets matches the given language/region/exact codes.
 * Empty ctx.markets means "all markets in scope" (existing convention across legal checks).
 * @param {{ markets: string[] }} ctx
 * @param {{ langs?: string[], regions?: string[], exact?: string[] }} spec
 */
export function marketInScope(ctx, { langs = [], regions = [], exact = [] } = {}) {
  if (!ctx.markets || ctx.markets.length === 0) return true;
  const langSet = new Set(langs.map((x) => x.toLowerCase()));
  const regionSet = new Set(regions.map((x) => x.toLowerCase()));
  const exactSet = new Set(exact.map((x) => x.toLowerCase()));

  for (const raw of ctx.markets) {
    const rawLower = String(raw).trim().replace(/_/g, "-").toLowerCase();
    if (exactSet.has(rawLower)) return true;
    const norm = normalizeTargetLocale(raw).toLowerCase();
    if (exactSet.has(norm)) return true;
    const { lang, region } = parseLocaleTag(norm);
    if (lang && langSet.has(lang)) return true;
    if (region && regionSet.has(region)) return true;
  }
  return false;
}
