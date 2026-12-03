// CHK-WEB-001: Web JSON Key Parity (i18next, next-intl, FormatJS)
import { genericFallbackStatus, getLocaleCandidates, isWebLocaleJsonFile, normalizeTargetLocale, resolveWebJsonTarget } from "../resolve-target.mjs";

/** The directory and the name layout of the locale files the project already has: "locales" and "flat", or "public/locales" and "folder". */
function existingLayout(jsonFiles) {
  const flat = jsonFiles.find((f) => /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*\.json$/i.test(f.split("/").pop()));
  if (flat) return { dir: flat.split("/").slice(0, -1).join("/"), folder: false };
  const parts = jsonFiles[0].split("/");
  const at = parts.findIndex((p) => /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/.test(p));
  return { dir: parts.slice(0, Math.max(at, 0)).join("/"), folder: true, suffix: parts.slice(at + 1).join("/") };
}

/** The file that holds a market's own translations, found without a base dictionary to copy the layout from. */
function ownFile(jsonFiles, market) {
  return getLocaleCandidates(market).map((c) => c.toLowerCase()).flatMap((c) => jsonFiles.filter((f) => f.split("/").pop().toLowerCase() === `${c}.json` || f.toLowerCase().includes(`/${c}/`)))[0] ?? null;
}

function noBaseFindings(id, ctx, jsonFiles, baseLocale) {
  const layout = existingLayout(jsonFiles);
  const path = (locale) => (layout.folder ? `${layout.dir ? `${layout.dir}/` : ""}${locale}/${layout.suffix}` : `${layout.dir ? `${layout.dir}/` : ""}${locale}.json`);
  const findings = [{
    id,
    status: "warn",
    message: `No ${baseLocale} base dictionary found (expected ${path(baseLocale)}), so the keys of the other languages were not compared.`,
    fix: `Add ${path(baseLocale)} with your source text, or pass --base-locale with the language your source dictionary is in.`
  }];
  for (const market of ctx.markets) {
    if (ownFile(jsonFiles, market)) continue;
    const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];
    findings.push({
      id,
      status: "fail",
      message: `no ${lang} translations found; expected ${[...new Set([normalizeTargetLocale(market), lang].map(path))].join(" or ")}, matching the existing locale layout.`,
      fix: `Create ${path(lang)} with the same keys as your ${baseLocale} dictionary.`
    });
  }
  return findings;
}

export const check = {
  id: "CHK-WEB-001",
  name: "Web JSON Key Parity (i18next / next-intl / FormatJS)",
  platform: "web",
  severity: "blocker",
  verify: "static",
  source: "https://www.i18next.com/",
  description: "Ensures base and target JSON translation dictionaries exist for target markets, have identical key parity, and no empty values.",

  async run(ctx) {
    const jsonFiles = ctx.findFiles(isWebLocaleJsonFile);

    if (jsonFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No web localization JSON dictionary files found." }];
    }

    const findings = [];

    const deepTraverse = (obj, prefix = "", map = new Map()) => {
      for (const [k, v] of Object.entries(obj)) {
        if (k === "_meta" || k === "$schema") continue;
        const fullKey = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          deepTraverse(v, fullKey, map);
        } else {
          map.set(fullKey, v);
        }
      }
      return map;
    };

    // Find base dictionary
    const baseLocale = ctx.baseLocale || "en";
    const baseFile = jsonFiles.find((f) => {
      const name = f.split("/").pop();
      return name === `${baseLocale}.json` || name === "en.json" || f.includes(`/${baseLocale}/`) || f.includes("/en/");
    });

    // With no base dictionary the keys cannot be compared. A file that exists for a target market is not
    // the base: it is that market's own translation, so it is still found, and a market with no file is still missing.
    if (!baseFile) return noBaseFindings(this.id, ctx, jsonFiles, baseLocale);

    const baseJson = await ctx.readJson(baseFile);
    if (!baseJson || typeof baseJson !== "object") {
      return [{ id: this.id, status: "fail", file: baseFile, message: "Base JSON dictionary is empty or invalid." }];
    }

    const baseEntries = deepTraverse(baseJson);

    if (ctx.markets.length > 0) {
      for (const market of ctx.markets) {
        const resolved = resolveWebJsonTarget(ctx, market);
        const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];

        if (!resolved || !resolved.found) {
          const exp = resolved?.expectedPaths?.join(" or ") || `locales/${lang}.json or ${market}.json`;
          findings.push({
            id: this.id,
            status: "fail",
            message: `no ${lang} translations found; expected ${exp}, matching the existing locale layout.`,
            fix: `Create ${resolved?.expectedPaths?.[0] || `locales/${lang}.json`} matching ${baseFile}.`
          });
          continue;
        }

        if (resolved.isGenericFallback) {
          findings.push({
            id: this.id,
            status: genericFallbackStatus(market, resolved.matchedLocale),
            file: resolved.file,
            message: `Target market '${market}' resolved to generic '${resolved.matchedLocale}' file (${resolved.file}); ${genericFallbackStatus(market, resolved.matchedLocale) === "warn" ? `consider dedicated locale file for ${market}` : "the region shares this copy, so this is a note, not a gap"}.`
          });
        }

        const targetJson = await ctx.readJson(resolved.file);
        if (!targetJson || typeof targetJson !== "object") {
          findings.push({
            id: this.id,
            status: "fail",
            file: resolved.file,
            message: `Target dictionary ${resolved.file} is empty or invalid JSON.`,
            fix: `Supply valid JSON object in ${resolved.file}.`
          });
          continue;
        }

        const targetEntries = deepTraverse(targetJson);

        for (const [key, baseVal] of baseEntries.entries()) {
          if (!targetEntries.has(key)) {
            findings.push({
              id: this.id,
              status: "fail",
              file: resolved.file,
              snippet: `"${key}": ...`,
              message: `Missing key "${key}" in target dictionary "${market}" (${resolved.file}).`,
              fix: `Add "${key}" to ${resolved.file}.`
            });
          } else {
            const targetVal = targetEntries.get(key);
            if (typeof targetVal === "string" && targetVal.trim() === "") {
              findings.push({
                id: this.id,
                status: "fail",
                file: resolved.file,
                snippet: `"${key}": ""`,
                message: `Empty translation value for key "${key}" in "${resolved.file}".`,
                fix: `Provide translation for "${key}" in ${resolved.file}.`
              });
            }
          }
        }
      }
    } else {
      // Compare all discovered files with base
      for (const file of jsonFiles) {
        if (file === baseFile) continue;
        const targetJson = await ctx.readJson(file);
        if (!targetJson || typeof targetJson !== "object") continue;
        const targetEntries = deepTraverse(targetJson);

        for (const [key, baseVal] of baseEntries.entries()) {
          if (!targetEntries.has(key)) {
            findings.push({
              id: this.id,
              status: "fail",
              file,
              snippet: `"${key}": ...`,
              message: `Missing key "${key}" in ${file}.`,
              fix: `Add "${key}" to ${file}.`
            });
          }
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Web JSON translation keys match across target locales." }];
  }
};
