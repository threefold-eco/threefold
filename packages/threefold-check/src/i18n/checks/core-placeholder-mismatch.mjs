// CHK-CORE-004: Placeholder / ICU token mismatch
import { baseJsonLocale, localeInScope, localeJsonGroup } from "../resolve-target.mjs";
import { pluralBranch, pluralKeyGroups } from "../plural-keys.mjs";
import {
  catalogLocales,
  isTranslatableEntry,
  findLocale,
  isCatalog,
  isSourceMarket,
  matchCatalogLocale,
  messageGroups,
  pairMessages,
  sourceGroups
} from "../string-catalog.mjs";
import { droppedCountNote, mayDropCount, placeholderProblem, scanPlaceholders, selectsCategory } from "../string-placeholders.mjs";

/** The placeholders of a scanned message as the developer wrote them, for the finding: "%@, %2$lld" or "none". */
const shown = (scan) => [...scan.named, ...scan.printf.map((s) => s.text)].join(", ") || "none";

/**
 * What differs between the placeholders of a catalogue entry's source text and its translation, one item for each
 * message that is wrong. The rule is the hosted check's (string-placeholders.mjs): a positional specifier (%2$@)
 * reorders, un-numbered ones are filled in order, and a plural branch `zero`, `one` or `two` may leave out the count and
 * nothing else (a `few` or `many` branch may when it is exactly one number, as in Welsh). When the language also uses that
 * branch for other numbers (Portuguese and French `one` is also 0) the result is a `count` warning that says which.
 * Each message is compared with the base message `pairMessages` names (the same pairing the hosted check uses): plain with
 * plain, a plural branch with the base's "other" branch, a plural translation of a plain base with the plain value, a
 * device wording only the translation has with the base's plain value. A plural branch the language never selects (the
 * Japanese "one") is not compared: it is returned as `unused`.
 * @param {Map<string, { plain: string | null, plurals: Map<string, string> }> | null} baseGroups
 * @param {Map<string, { plain: string | null, plurals: Map<string, string> }>} targetGroups
 * @param {string} locale the target locale tag ("de", "pt-BR"), which says which plural categories are one number
 * @returns {Array<{ branch: string, expected: string, found: string, value: string, kind: "mismatch" | "order" | "unused" | "count", note?: string }>}
 */
export function catalogPlaceholderProblems(baseGroups, targetGroups, locale) {
  const problems = [];
  for (const { name, category, value, base } of pairMessages(baseGroups, targetGroups)) {
    if (base === null) continue;
    const branch = category === null ? name : `${name ? `${name} ` : ""}plural ${category}`;
    const expected = scanPlaceholders(base);
    const found = scanPlaceholders(value);
    if (category !== null && !selectsCategory(locale, category)) {
      problems.push({ branch, expected: shown(expected), found: shown(found), value, kind: "unused" });
      continue;
    }
    const problem = placeholderProblem(expected, found, category === null ? {} : { mayDropCount: mayDropCount(locale, category) });
    if (problem) problems.push({ branch, expected: shown(expected), found: shown(found), value, kind: problem.kind });
    else if (category !== null) {
      const note = droppedCountNote(locale, category, expected, found);
      if (note) problems.push({ branch, expected: shown(expected), found: shown(found), value, kind: "count", note });
    }
  }
  return problems;
}

/**
 * The plural branch a flattened JSON key stands for, or null: i18next `songs_one`, `songs_few`, `songs_plural` (plural-keys.mjs) and nested
 * `songs.one`, `songs.two`, `songs.zero`, when the same file holds the `other` branch of that plural beside it. A key such as `phone_one`
 * with no `phone_other` is not a branch. A `few` or `many` branch may leave the count out only when it is exactly one number (Welsh).
 * @param {string} key @param {Record<string, string>} pairs the flattened file the key is in
 * @param {import("../plural-keys.mjs").PluralKeyGroups} groups the suffix plurals of the keys of both files
 * @returns {string | null}
 */
function branchCategory(key, pairs, groups) {
  const suffix = pluralBranch(key, groups);
  if (suffix) return suffix.category;
  const m = /^(.+)\.(zero|one|two)$/.exec(key);
  return m && `${m[1]}.other` in pairs ? m[2] : null;
}

export const check = {
  id: "CHK-CORE-004",
  name: "Placeholder & ICU Token Mismatch",
  platform: "core",
  severity: "blocker",
  verify: "static",
  source: "https://googlesamples.github.io/android-custom-lint-rules/checks/StringFormatMatches.md.html",
  description: "Ensures formatting placeholders (%@, %s, %d, {count}, {name}) match between base and translated strings.",

  async run(ctx) {
    const findings = [];

    // Extract placeholders from a string, including variables nested inside ICU plural/select clauses
    // (e.g. "{count, plural, other {#件の{language}の訳語}}" -> ["count", "language"]).
    const extractTokens = (str) => {
      if (typeof str !== "string") return [];
      const tokens = new Set();
      const scanIcu = (text) => {
        for (let pos = 0; pos < text.length; pos++) {
          if (text[pos] !== "{") continue;
          // Find matching closing brace
          let depth = 1;
          let end = pos + 1;
          while (end < text.length && depth > 0) {
            if (text[end] === "{") depth++;
            else if (text[end] === "}") depth--;
            end++;
          }
          if (depth !== 0) continue;
          const inner = text.slice(pos + 1, end - 1);
          // i18next writes {{name}}: read the inner {name} one level down
          if (inner.startsWith("{") && inner.endsWith("}")) {
            scanIcu(inner);
            pos = end - 1;
            continue;
          }
          const head = /^\s*([\p{L}\p{N}_]+)\s*(?:,([\s\S]*))?$/u.exec(inner);
          if (head) {
            tokens.add(head[1]);
            // If this is an ICU plural/select block, recursively extract nested variables inside its branches.
            if (head[2]) {
              const branches = head[2].match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g) ?? [];
              for (const b of branches) scanIcu(b.slice(1, -1));
            }
          }
          pos = end - 1;
        }
      };
      scanIcu(str);
      // Match printf format specifiers: %s, %d, %@, %1$s, %2$d, %.2f
      const printfRegex = /%(?:([0-9]+)\$)?(?:[0-9]*\.[0-9]+)?[a-zA-Z@]/g;
      let m;
      while ((m = printfRegex.exec(str)) !== null) {
        tokens.add(m[0]);
      }
      return [...tokens].sort();
    };

    // Flatten key-value pairs (skipping metadata blocks like _meta and $schema)
    const flattenPairs = (obj, prefix = "") => {
      const pairs = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === "_meta" || k === "$schema") continue;
        const fullKey = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          Object.assign(pairs, flattenPairs(v, fullKey));
        } else if (typeof v === "string") {
          pairs[fullKey] = v;
        }
      }
      return pairs;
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
      const basePairs = flattenPairs(baseData);

      for (const [targetLoc, targetFile] of locMap.entries()) {
        if (targetLoc === baseLoc || !localeInScope(ctx.markets, targetLoc)) continue;
        const targetData = await ctx.readJson(targetFile);
        if (!targetData || typeof targetData !== "object") continue;
        const targetPairs = flattenPairs(targetData);

        // Each key of the base is compared with the same key of the target; a plural branch only the target has (Polish `few`, `many`)
        // is compared with the base's `other`, which every language has.
        const joinedGroups = pluralKeyGroups(basePairs, targetPairs, { baseLang: baseLoc.split(/[-_]/)[0].toLowerCase() });
        /** @type {Array<[string, string]>} */
        const comparisons = Object.entries(basePairs);
        for (const key of Object.keys(targetPairs)) {
          const other = key in basePairs ? undefined : pluralBranch(key, joinedGroups)?.other;
          if (other !== undefined && other in basePairs) comparisons.push([key, basePairs[other]]);
        }

        for (const [key, baseVal] of comparisons) {
          const targetVal = targetPairs[key];
          if (targetVal === undefined) continue;

          const baseTokens = extractTokens(baseVal);
          const targetTokens = extractTokens(targetVal);

          if (baseTokens.join(",") !== targetTokens.join(",")) {
            // A `one`, `zero` or `two` branch may leave the count out (the hosted check's rule): a warning when the language shows the branch for other numbers too, nothing when it is exactly one number.
            const category = branchCategory(key, basePairs, joinedGroups);
            if (category) {
              const locale = targetLoc.replace(/_/g, "-");
              const baseScan = scanPlaceholders(baseVal);
              const targetScan = scanPlaceholders(targetVal);
              if (!placeholderProblem(baseScan, targetScan, { mayDropCount: mayDropCount(locale, category) })) {
                const note = droppedCountNote(locale, category, baseScan, targetScan);
                if (note) {
                  findings.push({
                    id: this.id,
                    status: "warn",
                    file: targetFile,
                    snippet: `"${key}": "${targetVal}"`,
                    message: `Plural branch "${key}" in "${targetLoc}" leaves out the count. ${note}`,
                    fix: "Keep the number in the text if the branch is shown for those numbers; leave it when your app never shows it for them."
                  });
                }
                continue;
              }
            }
            findings.push({
              id: this.id,
              status: "fail",
              file: targetFile,
              snippet: `"${key}": "${targetVal}"`,
              message: `Placeholder mismatch for key "${key}" in "${targetLoc}". Expected [${baseTokens.join(", ")}], found [${targetTokens.join(", ")}].`,
              fix: `Preserve original placeholders (${baseTokens.join(", ")}) in translated copy.`
            });
          }
        }
      }
    }
    // Xcode String Catalogs: one file holds every language, and a plural or a device variation holds several messages.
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
        for (const [key, entry] of Object.entries(catalog.strings)) {
          if (!isTranslatableEntry(key, entry, sourceLang)) continue;
          const loc = findLocale(entry?.localizations, targetLoc);
          if (!loc) continue;
          const baseGroups = sourceGroups(key, entry, sourceLang);
          if (!baseGroups) continue;
          for (const problem of catalogPlaceholderProblems(baseGroups, messageGroups(loc), targetLoc)) {
            if (problem.kind === "unused") {
              findings.push({
                id: this.id,
                status: "info",
                file,
                snippet: `"${key}": "${problem.value}"`,
                message: `The "${problem.branch}" branch of key "${key}" in "${targetLoc}" is never selected: the plural rules of that language do not use it, so it is not compared.`
              });
              continue;
            }
            if (problem.kind === "count") {
              findings.push({
                id: this.id,
                status: "warn",
                file,
                snippet: `"${key}": "${problem.value}"`,
                message: `Plural branch "${problem.branch}" of key "${key}" in "${targetLoc}" leaves out the count. ${problem.note}`,
                fix: "Keep the number in the text if the branch is shown for those numbers; leave it when your app never shows it for them."
              });
              continue;
            }
            findings.push({
              id: this.id,
              status: "fail",
              file,
              snippet: `"${key}": "${problem.value}"`,
              message: problem.kind === "order"
                ? `Placeholder order differs for key "${key}" in "${targetLoc}"${problem.branch ? ` (${problem.branch})` : ""}. Expected [${problem.expected}], found [${problem.found}]: un-numbered specifiers are filled in order, so the values land in the wrong slots or the app crashes.`
                : `Placeholder mismatch for key "${key}" in "${targetLoc}"${problem.branch ? ` (${problem.branch})` : ""}. Expected [${problem.expected}], found [${problem.found}].`,
              fix: `Keep the base specifiers (${problem.expected}) in the translation. A positional form such as %2$@ may reorder them.`
            });
          }
        }
      }
    }

    if (jsonFiles.length === 0 && catalogFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No localized string files found to check placeholders." }];
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All translation placeholders match base locale signatures." }];
  }
};
