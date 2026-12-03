// CHK-CORE-005: CLDR Plural Categories per language
import { readFile } from "node:fs/promises";
import { catalogLocales, findLocale, isCatalog, isSourceMarket, matchCatalogLocale, messageGroups } from "../string-catalog.mjs";
import { baseJsonLocale, localeJsonGroup } from "../resolve-target.mjs";
import { pluralKeyGroups } from "../plural-keys.mjs";

const cldrUrl = new URL("../data/cldr-plurals.json", import.meta.url);
let cldrData = null;

async function getCldr() {
  if (!cldrData) {
    const raw = await readFile(cldrUrl, "utf8");
    cldrData = JSON.parse(raw);
  }
  return cldrData;
}

const CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);

// The language of a locale file: from its name ("de.json", "app_de.json", "pt-BR.json"), else from its
// locale folder ("locales/ru/common.json"), the layout react-i18next and next-intl use.
function fileLanguage(file, cldr) {
  const parts = file.split("/");
  const named = /(?:^|[._-])([a-z]{2})(?:-[A-Za-z0-9]+)?\.json$/i.exec(parts.at(-1));
  if (named && cldr.categories[named[1].toLowerCase()]) return named[1].toLowerCase();
  const folder = parts.slice(0, -1).findLast((seg) => /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/.test(seg));
  const lang = folder?.split("-")[0];
  return lang && cldr.categories[lang] ? lang : null;
}

// Yields [dotted key, group] for every plural group in a dictionary, at any depth. A group is an object
// of strings keyed only by CLDR categories, so { female, male, other } is not one.
function* pluralGroups(node, prefix = "") {
  for (const [key, val] of Object.entries(node)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const entries = Object.entries(val);
    if (entries.length && entries.every(([k, v]) => CATEGORIES.has(k) && typeof v === "string")) yield [path, val];
    else yield* pluralGroups(val, path);
  }
}

// Yields { path, name, categories } for every plural written as key suffixes (`items_one`, `items_other`) among the strings of one
// object, at any depth. `categories` is the set of categories this file holds for it. `baseNode` is the same object of the base file
// (null when the file has none): a group is a plural by the evidence in plural-keys.mjs, so `tier_one` and `tier_other` with no count
// in the base are not one, and a translation that keeps `items_one` and drops `items_other` still is (the base has both).
function* suffixPlurals(node, baseNode, baseLang, prefix = "") {
  const stringsOf = (o) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([, v]) => typeof v === "string"));
  const strings = stringsOf(node);
  for (const [name, group] of pluralKeyGroups(stringsOf(baseNode), strings, { baseLang })) {
    const categories = new Set([...group].filter(([, key]) => key in strings).map(([category]) => category));
    if (categories.size) yield { path: prefix ? `${prefix}.${name}` : name, name, categories };
  }
  for (const [key, val] of Object.entries(node)) {
    if (val && typeof val === "object" && !Array.isArray(val)) yield* suffixPlurals(val, baseNode?.[key], baseLang, prefix ? `${prefix}.${key}` : key);
  }
}

export const check = {
  id: "CHK-CORE-005",
  name: "CLDR Plural Categories Compliance",
  platform: "core",
  severity: "error",
  verify: "static",
  source: "https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html",
  description: "Ensures plural translations supply the required Unicode CLDR plural categories for each target language.",

  async run(ctx) {
    const findings = [];
    const cldr = await getCldr();
    const targetLangs = ctx.markets.length > 0
      ? new Set(ctx.markets.map((m) => m.toLowerCase().split("-")[0]))
      : null;
    /** @type {Map<string, number>} missing categories of languages outside --markets, by language */
    const outsideMarkets = new Map();
    // Helper: extract plural keys from JSON or Android strings
    // e.g. "items_one": "...", "items_other": "..." or "items": { "one": "...", "other": "..." }
    const jsonFiles = ctx.findFiles((f) =>
      /\.(json)$/i.test(f) &&
      (f.includes("locale") || f.includes("i18n") || f.includes("message")) &&
      !f.endsWith("package.json")
    );

    // The base file of each translated file (the same layout as the placeholder check: en.json beside de.json, locales/en/x.json beside locales/de/x.json).
    const baseOf = new Map();
    const byGroup = new Map();
    for (const f of jsonFiles) {
      const entry = localeJsonGroup(f);
      if (!entry) continue;
      if (!byGroup.has(entry.group)) byGroup.set(entry.group, new Map());
      byGroup.get(entry.group).set(entry.locale, f);
    }
    for (const [dir, locales] of byGroup) {
      const baseLoc = baseJsonLocale(locales, ctx.baseLocale) ?? (dir.includes("*") ? null : locales.keys().next().value);
      if (!baseLoc) continue;
      for (const [loc, f] of locales) if (loc !== baseLoc) baseOf.set(f, { file: locales.get(baseLoc), lang: baseLoc.split(/[-_]/)[0].toLowerCase() });
    }

    for (const file of jsonFiles) {
      const lang = fileLanguage(file, cldr);
      if (!lang) continue;
      const requiredCategories = cldr.categories[lang];

      const data = await ctx.readJson(file);
      if (!data || typeof data !== "object") continue;
      const base = baseOf.get(file);
      const baseData = base ? await ctx.readJson(base.file) : null;

      // Detect plural groups ({ countKey: { one: "...", other: "..." } }) at any depth, and plurals written as key suffixes
      // beside each other (i18next `items_one`, `items_few`, `items_other`: plural-keys.mjs)
      const groups = [
        ...[...pluralGroups(data)].map(([key, val]) => ({ key, defined: new Set(Object.keys(val)), snippet: `"${key}": { ... }`, what: `Plural group "${key}"`, fixFor: (req) => `Add "${req}" form to plural object "${key}".` })),
        ...[...suffixPlurals(data, baseData, base?.lang ?? "en")].map(({ path, name, categories }) => ({ key: path, defined: categories, snippet: `"${name}_other": "..."`, what: `Plural keys "${path}_*"`, fixFor: (req) => `Add the key "${name}_${req}" beside the other "${name}_*" keys.` })),
      ];
      for (const { key, defined, snippet, what, fixFor } of groups) {
        for (const req of requiredCategories) {
          // 'many' in Spanish/French/Portuguese is strictly for compact millions, so 'one' and 'other' are essential
          if (req === "many" && (lang === "es" || lang === "fr" || lang === "it" || lang === "pt")) continue;
          if (!defined.has(req)) {
            if (targetLangs && !targetLangs.has(lang)) {
              // Outside --markets: counted, not listed, so a run for three markets does not report on forty locales.
              outsideMarkets.set(lang, (outsideMarkets.get(lang) ?? 0) + 1);
              continue;
            }
            findings.push({
              id: this.id,
              status: "fail",
              file,
              snippet,
              message: `${what} for language "${lang}" is missing required CLDR category "${req}". (Expected: ${requiredCategories.join(", ")}).`,
              fix: fixFor(req)
            });
          }
        }
      }
    }

    // Xcode String Catalogs: a plural is `variations.plural` with one branch for each category, in each language.
    const catalogFiles = ctx.findFiles((f) => f.endsWith(".xcstrings"));
    for (const file of catalogFiles) {
      const catalog = await ctx.readJson(file);
      if (!isCatalog(catalog)) continue;
      const sourceLang = String(catalog.sourceLanguage || ctx.baseLocale || "en");
      const present = catalogLocales(catalog);
      const targets = new Set();
      if (ctx.markets.length > 0) {
        for (const market of ctx.markets) {
          if (isSourceMarket(market, sourceLang)) continue;
          const matched = matchCatalogLocale(present, market);
          if (matched) targets.add(matched.locale);
        }
      } else {
        for (const locale of present) if (locale.toLowerCase() !== String(sourceLang).toLowerCase()) targets.add(locale);
      }
      for (const targetLoc of targets) {
        const lang = targetLoc.toLowerCase().split(/[-_]/)[0];
        const requiredCategories = cldr.categories[lang];
        if (!requiredCategories) continue;
        for (const [key, entry] of Object.entries(catalog.strings)) {
          if (entry?.shouldTranslate === false || entry?.extractionState === "stale") continue;
          const loc = findLocale(entry?.localizations, targetLoc);
          if (!loc) continue;
          for (const [name, group] of messageGroups(loc)) {
            if (!group.plurals.size) continue;
            const where = `${key}${name}`;
            for (const req of requiredCategories) {
              if (req === "many" && (lang === "es" || lang === "fr" || lang === "it" || lang === "pt")) continue;
              if (group.plurals.has(req)) continue;
              findings.push({
                id: this.id,
                status: "fail",
                file,
                snippet: `"${key}": { variations: { plural: { ... } } }`,
                message: `Plural group "${where}" for language "${lang}" is missing required CLDR category "${req}". (Expected: ${requiredCategories.join(", ")}).`,
                fix: `Add the "${req}" variation to "${key}" for ${targetLoc} in ${file}.`
              });
            }
          }
        }
      }
    }

    if (outsideMarkets.size > 0) {
      const total = [...outsideMarkets.values()].reduce((sum, count) => sum + count, 0);
      findings.push({
        id: this.id,
        status: "info",
        message: `[Non-target locale ${[...outsideMarkets.keys()].join(", ")}] ${total} missing CLDR plural categor${total === 1 ? "y" : "ies"} outside --markets, not listed.`
      });
    }

    if (jsonFiles.length === 0 && catalogFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No localized files with plural definitions found." }];
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All plural definitions conform to Unicode CLDR categories." }];
  }
};
