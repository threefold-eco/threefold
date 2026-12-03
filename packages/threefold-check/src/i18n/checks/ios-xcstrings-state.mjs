// CHK-IOS-001: String Catalog (.xcstrings) translation state
import { genericFallbackStatus, getLocaleCandidates, normalizeTargetLocale } from "../resolve-target.mjs";
import { catalogKeyLines, findLocale as findLocaleCaseInsensitive, hasTranslatableKeys, isTranslatableEntry, translationStates } from "../string-catalog.mjs";

export const check = {
  id: "CHK-IOS-001",
  name: "Xcode String Catalog (.xcstrings) State",
  platform: "ios",
  severity: "blocker",
  verify: "static",
  source: "https://developer.apple.com/documentation/xcode/localizing-and-varying-text-with-a-string-catalog",
  description: "Ensures all keys in .xcstrings catalogs have state: 'translated' for target locales; rejects missing locales, 'new', 'needs_review', or 'stale'.",

  async run(ctx) {
    const xcstringsFiles = ctx.findFiles((f) => f.endsWith(".xcstrings"));
    if (xcstringsFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Xcode String Catalog (.xcstrings) files found." }];
    }

    const findings = [];
    const targetMarkets = ctx.markets.length > 0 ? ctx.markets : [];

    for (const file of xcstringsFiles) {
      const catalog = await ctx.readJson(file);
      if (!catalog || typeof catalog !== "object" || !catalog.strings) continue;
      // Nothing to translate in it (every key stale or not to be translated): CHK-CORE-002 says so once.
      if (!hasTranslatableKeys(catalog)) continue;

      const keyLines = catalogKeyLines((await ctx.readFile(file)) ?? "");
      const sourceLang = String(catalog.sourceLanguage || "en");
      const sourceLangBase = sourceLang.toLowerCase().split("-")[0];
      const strings = catalog.strings;

      // Collect present localizations (preserving exact casing)
      const presentLocales = new Set();
      const presentLower = new Map();
      for (const entry of Object.values(strings)) {
        if (entry?.localizations) {
          for (const loc of Object.keys(entry.localizations)) {
            presentLocales.add(loc);
            if (!presentLower.has(loc.toLowerCase())) presentLower.set(loc.toLowerCase(), loc);
          }
        }
      }

      if (targetMarkets.length > 0) {
        for (const market of targetMarkets) {
          const candidates = getLocaleCandidates(market);
          const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];
          const isSourceSelf = lang === sourceLangBase && genericFallbackStatus(market) === "info";

          let matchedLoc = null;
          let isGeneric = false;

          for (const c of candidates) {
            const exact = presentLocales.has(c) ? c : presentLower.get(c.toLowerCase());
            if (exact) {
              matchedLoc = exact;
              isGeneric = c.toLowerCase() === lang && market.includes("-");
              break;
            }
          }

          if (!matchedLoc) {
            // Source-language keys live directly as catalog keys when no explicit source entries exist.
            if (isSourceSelf) continue;
            findings.push({
              id: this.id,
              status: "fail",
              file,
              message: `no ${lang} translations found in ${file} for market ${market}; expected '${candidates.join("' or '")}' localization entry.`,
              fix: `Add ${lang} localization to Xcode String Catalog ${file}.`
            });
            continue;
          }

          // CHK-CORE-002 already notes a region that shares the bare language's catalogue: one note, not two.
          if (isGeneric && genericFallbackStatus(market) === "warn") {
            findings.push({
              id: this.id,
              status: "warn",
              file,
              message: `Target market '${market}' resolved to generic '${matchedLoc}' localization in ${file}; consider regional copy.`
            });
          }

          // Check translation states for the matched locale
          for (const [key, entry] of Object.entries(strings)) {
            if (!isTranslatableEntry(key, entry, sourceLang)) continue;
            const locData = findLocaleCaseInsensitive(entry?.localizations, matchedLoc);
            if (!locData) {
              // Plain source-language keys omit localizations[sourceLang] even when plural keys define variations there.
              if (isSourceSelf) continue;
              findings.push({
                id: this.id,
                status: "fail",
                file,
                line: keyLines.get(key),
                snippet: `"${key}": { ... }`,
                message: `Key "${key}" has no localization entry for target locale "${matchedLoc}".`,
                fix: `Translate "${key}" into "${matchedLoc}" in ${file} with state: "translated".`
              });
              continue;
            }

            const states = translationStates(locData);
            const state = states.length && states.every((s) => s === "translated") ? "translated" : states.find((s) => s !== "translated");
            if (state !== "translated") {
              findings.push({
                id: this.id,
                status: "fail",
                file,
                line: keyLines.get(key),
                snippet: `"${key}": { state: "${state || "missing"}" }`,
                message: `Key "${key}" in locale "${matchedLoc}" has unverified state "${state || "missing"}" (must be "translated").`,
                fix: `Review and mark translation as "translated" in Xcode String Catalog.`
              });
            }
          }
        }
      } else {
        const targetLocales = Array.from(presentLocales).filter((l) => l !== sourceLang);
        for (const [key, entry] of Object.entries(strings)) {
          if (!isTranslatableEntry(key, entry, sourceLang)) continue;
          for (const loc of targetLocales) {
            const locData = entry?.localizations?.[loc];
            if (!locData) continue;
            const states = translationStates(locData);
            const state = states.length && states.every((s) => s === "translated") ? "translated" : states.find((s) => s !== "translated");
            if (state !== "translated") {
              findings.push({
                id: this.id,
                status: "fail",
                file,
                line: keyLines.get(key),
                snippet: `"${key}": { state: "${state || "missing"}" }`,
                message: `Key "${key}" in locale "${loc}" has unverified state "${state || "missing"}" (must be "translated").`,
                fix: `Review and mark translation as "translated" in Xcode String Catalog.`
              });
            }
          }
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All keys in .xcstrings catalogs have state 'translated'." }];
  }
};
