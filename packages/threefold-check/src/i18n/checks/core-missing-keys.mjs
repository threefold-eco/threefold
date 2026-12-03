// CHK-CORE-002: Missing keys in target locale dictionaries
import {
  isWebLocaleJsonFile,
  genericFallbackStatus,
  normalizeTargetLocale,
  resolveAndroidTarget,
  resolveIosTarget,
  resolveFlutterTarget,
} from "../resolve-target.mjs";
import { catalogKeyLines, catalogLocales, findLocale, hasTranslatableKeys, isCatalog, isSourceMarket, isTranslatableEntry, matchCatalogLocale } from "../string-catalog.mjs";

const CATALOG_KEYS_SHOWN = 5;

const parseLegacyStringsKeys = (content) => {
  const keys = new Set();
  for (const match of content.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*=/gm)) {
    keys.add(match[1]);
  }
  return keys;
};

export const check = {
  id: "CHK-CORE-002",
  name: "Missing Keys per Locale",
  platform: "core",
  severity: "blocker",
  verify: "static",
  source: "https://github.com/i18next/i18next-parser",
  description: "Ensures all keys present in base locale exist in target locale resource files and flags missing language resources.",

  async run(ctx) {
    const findings = [];

    // 1. JSON Dictionaries (Web / React / Node are checked by CHK-WEB-001; tracked here for applicability)
    const jsonFiles = ctx.findFiles(isWebLocaleJsonFile);

    // 2. Flutter ARB Files
    const arbFiles = ctx.findFiles((f) => f.endsWith(".arb"));
    if (arbFiles.length > 0) {
      const baseLocale = (ctx.baseLocale || "en").toLowerCase();
      const baseArb = arbFiles.find((f) => {
        const name = f.split("/").pop().toLowerCase();
        return name === `app_${baseLocale}.arb` || name === `intl_${baseLocale}.arb` || name.endsWith(`_${baseLocale}.arb`) || name === `${baseLocale}.arb`;
      }) || arbFiles.find((f) => f.toLowerCase().endsWith("_en.arb")) || arbFiles[0];
      const baseData = await ctx.readJson(baseArb);
      const baseKeys = baseData && typeof baseData === "object"
        ? Object.keys(baseData).filter((k) => !k.startsWith("@") && k !== "_meta" && k !== "$schema")
        : [];

      if (ctx.markets.length > 0) {
        for (const market of ctx.markets) {
          const resolved = resolveFlutterTarget(ctx, market);
          const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];

          if (!resolved || !resolved.found) {
            findings.push({
              id: this.id,
              status: "fail",
              message: `No ${lang} Flutter ARB translations found for market ${market}; expected app_${lang}.arb or intl_${lang}.arb matching existing layout.`,
              fix: `Create target ARB file for ${market}.`
            });
            continue;
          }

          if (resolved.isGenericFallback) {
            findings.push({
              id: this.id,
              status: genericFallbackStatus(market, resolved.matchedLocale),
              file: resolved.file,
              message: `Target market '${market}' is using generic '${resolved.matchedLocale}' ARB file (${resolved.file}).`
            });
          }

          const targetData = await ctx.readJson(resolved.file);
          if (targetData && typeof targetData === "object") {
            for (const key of baseKeys) {
              if (!(key in targetData)) {
                findings.push({
                  id: this.id,
                  status: "fail",
                  file: resolved.file,
                  snippet: `"${key}": ...`,
                  message: `Flutter ARB key "${key}" missing in ${resolved.file}.`,
                  fix: `Add "${key}" to ${resolved.file}.`
                });
              }
            }
          }
        }
      }
    }

    // 3. iOS Localizations Check (only when iOS string resources exist so Flutter/RN runner Base.lproj storyboards do not false-positive)
    const iosStringResources = ctx.findFiles((f) => f.endsWith(".xcstrings") || (f.includes(".lproj/") && f.endsWith(".strings")));
    if (ctx.platforms.has("ios") && iosStringResources.length > 0 && ctx.markets.length > 0) {
      const baseLocale = (ctx.baseLocale || "en").toLowerCase();
      const baseLprojRe = new RegExp(`(?:^|/)${baseLocale.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.lproj/Localizable\\.strings$`, "i");
      const baseLprojStrings =
        iosStringResources.find((f) => baseLprojRe.test(f)) ||
        iosStringResources.find((f) => /(?:^|\/)en\.lproj\/Localizable\.strings$/i.test(f));
      const baseLprojKeys = baseLprojStrings ? parseLegacyStringsKeys((await ctx.readFile(baseLprojStrings)) ?? "") : null;

      // A catalogue whose keys are all stale or marked not to be translated has nothing to translate: one note, and no market is missing from it.
      let onlyEmptyCatalogs = true;
      for (const file of iosStringResources) {
        const catalog = file.endsWith(".xcstrings") ? await ctx.readJson(file) : null;
        if (!isCatalog(catalog) || hasTranslatableKeys(catalog)) {
          onlyEmptyCatalogs = false;
          continue;
        }
        findings.push({ id: this.id, status: "info", file, message: `No translatable keys in this catalogue (${file}): every key is stale, marked not to be translated, or has no letters in it.` });
      }

      for (const market of onlyEmptyCatalogs ? [] : ctx.markets) {
        const resolved = await resolveIosTarget(ctx, market);
        const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];

        if (!resolved || !resolved.found) {
          findings.push({
            id: this.id,
            status: "fail",
            message: `No ${lang} iOS translations found for market ${market}; expected ${lang}.lproj or localized entry in String Catalog.`,
            fix: `Add ${lang} localization to Xcode project.`
          });
        } else {
          if (resolved.isGenericFallback) {
            findings.push({
              id: this.id,
              status: genericFallbackStatus(market, resolved.matchedLocale),
              file: resolved.file,
              message: `Target market '${market}' is using generic '${resolved.matchedLocale}' iOS localization (${resolved.file}).`
            });
          } else if (resolved.type === "xcstrings" && resolved.matchedLocale.toLowerCase() !== normalizeTargetLocale(market).toLowerCase()) {
            findings.push({
              id: this.id,
              status: "info",
              file: resolved.file,
              message: `Target market '${market}' is read from the catalogue's '${resolved.matchedLocale}' localization (${resolved.file}), the closest one it holds.`
            });
          }
          if (resolved.type === "lproj" && baseLprojKeys && baseLprojKeys.size > 0) {
            const targetLprojRe = new RegExp(`(?:^|/)${resolved.matchedLocale.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.lproj/localizable\\.strings$`, "i");
            const targetLocalizable = iosStringResources.find((f) => targetLprojRe.test(f));
            if (targetLocalizable && targetLocalizable !== baseLprojStrings) {
              const targetKeys = parseLegacyStringsKeys((await ctx.readFile(targetLocalizable)) ?? "");
              for (const key of baseLprojKeys) {
                if (!targetKeys.has(key)) {
                  findings.push({
                    id: this.id,
                    status: "fail",
                    file: targetLocalizable,
                    snippet: `"${key}" = ...`,
                    message: `iOS strings key "${key}" missing in ${targetLocalizable}.`,
                    fix: `Add "${key}" translation to ${targetLocalizable}.`
                  });
                }
              }
            }
          }
        }
      }

      // A String Catalog holds every language in one file, so a key with no entry for a market is a missing key.
      // One finding for each catalogue and market with the count and the first keys: CHK-IOS-001 lists every key.
      for (const file of iosStringResources.filter((f) => f.endsWith(".xcstrings"))) {
        const catalog = await ctx.readJson(file);
        if (!isCatalog(catalog)) continue;
        const sourceLang = String(catalog.sourceLanguage || ctx.baseLocale || "en");
        const present = catalogLocales(catalog);
        const keyLines = catalogKeyLines((await ctx.readFile(file)) ?? "");
        for (const market of ctx.markets) {
          if (isSourceMarket(market, sourceLang)) continue;
          const matched = matchCatalogLocale(present, market);
          if (!matched) continue; // no entry for the language at all: reported above and by CHK-IOS-001
          let total = 0;
          const missing = [];
          for (const [key, entry] of Object.entries(catalog.strings)) {
            if (!isTranslatableEntry(key, entry, sourceLang)) continue;
            total += 1;
            if (!findLocale(entry?.localizations, matched.locale)) missing.push(key);
          }
          if (missing.length === 0) continue;
          const shown = missing.slice(0, CATALOG_KEYS_SHOWN);
          findings.push({
            id: this.id,
            status: "fail",
            // CHK-IOS-001 lists each of these keys at its own line, so the engine counts them once, there (BUG-504).
            listed_under: "CHK-IOS-001",
            file,
            line: keyLines.get(missing[0]),
            snippet: shown.map((key) => `"${key}"`).join(", "),
            message: `${missing.length} of ${total} translatable keys in ${file} have no '${matched.locale}' entry for market ${market}: ${shown.map((key) => `"${key}"`).join(", ")}${missing.length > shown.length ? ", ..." : ""}.`,
            fix: `Translate them into '${matched.locale}' in the String Catalog. CHK-IOS-001 lists every key.`
          });
        }
      }
    }

    // 4. Android Strings Check (only when a base values/strings.xml exists so Flutter/RN android/ runners without strings.xml do not false-positive)
    const androidStringFiles = ctx.findFiles((f) => /\/values\/[^/]*strings\.xml$/i.test(`/${f}`));
    if (ctx.platforms.has("android") && androidStringFiles.length > 0 && ctx.markets.length > 0) {
      for (const market of ctx.markets) {
        const resolved = resolveAndroidTarget(ctx, market);
        if (!resolved) continue;
        const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];

        if (!resolved.found) {
          const exp = resolved?.expectedDirs ? resolved.expectedDirs.map((d) => `res/${d}/strings.xml`).join(" or ") : `res/values-${lang}/strings.xml`;
          findings.push({
            id: this.id,
            status: "fail",
            message: `No ${lang} Android string resources found for market ${market}; expected ${exp}, matching existing resource layout.`,
            fix: `Create res/values-${lang}/strings.xml with target translations.`
          });
        } else if (resolved.isGenericFallback) {
          findings.push({
            id: this.id,
            status: genericFallbackStatus(market, resolved.matchedQualifier),
            file: resolved.file,
            message: `Target market '${market}' is using generic '${resolved.matchedQualifier}' Android strings (${resolved.file}).`
          });
        }
      }
    }

    if (jsonFiles.length === 0 && arbFiles.length === 0 && iosStringResources.length === 0 && androidStringFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No localized string files detected." }];
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All base keys and target language resources are present." }];
  }
};
