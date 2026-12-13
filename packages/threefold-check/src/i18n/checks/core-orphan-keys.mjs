// CHK-CORE-003: Orphaned keys in target locale dictionaries
import { arbFileLocale, baseJsonLocale, localeInScope, localeJsonGroup } from "../resolve-target.mjs";

const PLURAL_SUFFIXES = ["zero", "one", "two", "few", "many", "other", "plural"];
const PLURAL_KEY_RE = /^(.+)_(zero|one|two|few|many|other)$/;

/**
 * Return true if `key` exists in `baseKeys`, or if `key` is a CLDR plural variant
 * (`stem_zero|one|two|few|many|other`) whose base stem or any sibling plural form
 * exists in `baseKeys`.
 */
export function hasKeyOrPluralFamily(key, baseKeys) {
  if (baseKeys.has(key)) return true;
  const match = PLURAL_KEY_RE.exec(key);
  if (!match) return false;
  const stem = match[1];
  if (baseKeys.has(stem)) return true;
  return PLURAL_SUFFIXES.some((suffix) => baseKeys.has(`${stem}_${suffix}`));
}

export const check = {
  id: "CHK-CORE-003",
  name: "Orphaned Keys",
  platform: "core",
  severity: "warn",
  verify: "static",
  source: "https://googlesamples.github.io/android-custom-lint-rules/checks/ExtraTranslation.md.html",
  description: "Detects keys in target locale dictionaries that do not exist in the base locale.",

  async run(ctx) {
    const findings = [];

    const flattenKeys = (obj, prefix = "") => {
      const keys = [];
      for (const [k, v] of Object.entries(obj)) {
        if (k === "_meta" || k === "$schema") continue;
        const fullKey = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          keys.push(...flattenKeys(v, fullKey));
        } else {
          keys.push(fullKey);
        }
      }
      return keys;
    };

    const jsonFiles = ctx.findFiles((f) =>
      /\.(json)$/i.test(f) &&
      (f.includes("locale") || f.includes("i18n") || f.includes("message")) &&
      !f.endsWith("package.json") &&
      !f.endsWith("tsconfig.json")
    );

    const jsonGroups = new Map();
    for (const f of jsonFiles) {
      const entry = localeJsonGroup(f);
      if (entry) {
        if (!jsonGroups.has(entry.group)) jsonGroups.set(entry.group, new Map());
        jsonGroups.get(entry.group).set(entry.locale, f);
      }
    }

    for (const [dir, locMap] of jsonGroups.entries()) {
      const baseLoc = baseJsonLocale(locMap, ctx.baseLocale) ?? (dir.includes("*") ? null : locMap.keys().next().value);
      if (!baseLoc) continue;
      const baseFile = locMap.get(baseLoc);
      const baseData = await ctx.readJson(baseFile);
      if (!baseData || typeof baseData !== "object") continue;
      const baseKeys = new Set(flattenKeys(baseData));

      for (const [targetLoc, targetFile] of locMap.entries()) {
        if (targetLoc === baseLoc || !localeInScope(ctx.markets, targetLoc)) continue;
        const targetData = await ctx.readJson(targetFile);
        if (!targetData || typeof targetData !== "object") continue;
        const targetKeys = flattenKeys(targetData);
        for (const key of targetKeys) {
          if (!hasKeyOrPluralFamily(key, baseKeys)) {
            findings.push({
              id: this.id,
              status: "warn",
              file: targetFile,
              snippet: `"${key}": ...`,
              message: `Orphaned key "${key}" found in target locale "${targetLoc}" but not in base "${baseLoc}".`,
              fix: `Remove unused key "${key}" from ${targetFile} or add it to ${baseFile}.`
            });
          }
        }
      }
    }

    // ARB files
    const arbFiles = ctx.findFiles((f) => f.endsWith(".arb"));
    if (arbFiles.length > 1) {
      const baseArb = arbFiles.find((f) => f.includes("_en.arb") || f.includes(ctx.baseLocale)) || arbFiles[0];
      const baseData = await ctx.readJson(baseArb);
      if (baseData) {
        const baseKeys = new Set(Object.keys(baseData).filter((k) => !k.startsWith("@")));
        for (const targetFile of arbFiles) {
          if (targetFile === baseArb) continue;
          const arbLocale = arbFileLocale(targetFile);
          if (arbLocale && !localeInScope(ctx.markets, arbLocale)) continue;
          const targetData = await ctx.readJson(targetFile);
          if (!targetData) continue;
          for (const key of Object.keys(targetData)) {
            if (key.startsWith("@")) continue;
            if (!hasKeyOrPluralFamily(key, baseKeys)) {
              findings.push({
                id: this.id,
                status: "warn",
                file: targetFile,
                snippet: `"${key}": ...`,
                message: `Orphaned Flutter ARB key "${key}" in ${targetFile}.`,
                fix: `Remove "${key}" or add to base template.`
              });
            }
          }
        }
      }
    }

    if (jsonFiles.length === 0 && arbFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No multi-locale JSON or ARB resource files detected." }];
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "No orphaned keys found in target locale resources." }];
  }
};
