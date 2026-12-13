// CHK-CORE-004: Placeholder / ICU token mismatch
import { androidStringValues } from "../android-xml.mjs";
import { baseJsonLocale, localeInScope, localeJsonGroup, normalizeLocaleTag } from "../resolve-target.mjs";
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

    // Legacy iOS .strings files (<base>.lproj/<name>.strings vs <target>.lproj/<name>.strings)
    // Single-pass lexer preserves `/*` and `//` inside quoted values and unescapes in one pass.
    const unescapeDotString = (raw) => raw.replace(/\\([\\nrt"])/g, (_, c) => (c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c));
    const parseDotStrings = (text) => {
      const pairs = new Map();
      const tokens = [];
      let i = 0;
      const n = text.length;
      while (i < n) {
        const ch = text[i];
        if (ch === "/" && text[i + 1] === "*") {
          i += 2;
          while (i < n && !(text[i] === "*" && text[i + 1] === "/")) i++;
          i += 2;
          continue;
        }
        if (ch === "/" && text[i + 1] === "/") {
          i += 2;
          while (i < n && text[i] !== "\n") i++;
          continue;
        }
        if (ch === '"') {
          let raw = "";
          i++;
          while (i < n) {
            if (text[i] === "\\" && i + 1 < n) {
              raw += text[i] + text[i + 1];
              i += 2;
              continue;
            }
            if (text[i] === '"') {
              i++;
              break;
            }
            raw += text[i++];
          }
          tokens.push({ type: "str", value: unescapeDotString(raw) });
          continue;
        }
        if (ch === "=" || ch === ";") {
          tokens.push({ type: ch });
        }
        i++;
      }
      for (let t = 0; t + 3 < tokens.length; t++) {
        if (tokens[t].type === "str" && tokens[t + 1].type === "=" && tokens[t + 2].type === "str" && tokens[t + 3].type === ";") {
          pairs.set(tokens[t].value, tokens[t + 2].value);
          t += 3;
        }
      }
      return pairs;
    };
    const dotStringsFiles = ctx.findFiles((f) => /\.lproj\/[^/]+\.strings$/i.test(f));
    const iosGroups = new Map();
    for (const f of dotStringsFiles) {
      const m = /^(.*?)([^/]+)\.lproj\/([^/]+\.strings)$/i.exec(f);
      if (!m) continue;
      const groupKey = `${m[1]}::${m[3]}`;
      if (!iosGroups.has(groupKey)) iosGroups.set(groupKey, new Map());
      iosGroups.get(groupKey).set(m[2], f);
    }
    const baseLangNorm = normalizeLocaleTag(ctx.baseLocale || "en").split("-")[0];
    for (const locMap of iosGroups.values()) {
      const baseKey =
        [...locMap.keys()].find((l) => l.toLowerCase() === baseLangNorm) ??
        [...locMap.keys()].find((l) => normalizeLocaleTag(l).split("-")[0] === baseLangNorm) ??
        [...locMap.keys()].find((l) => l.toLowerCase() === "base");
      if (!baseKey) continue;
      const baseContent = await ctx.readFile(locMap.get(baseKey));
      if (!baseContent) continue;
      const basePairs = parseDotStrings(baseContent);
      for (const [targetLoc, targetFile] of locMap.entries()) {
        if (targetLoc === baseKey || targetLoc.toLowerCase() === "base") continue;
        if (ctx.markets.length > 0 && !localeInScope(ctx.markets, targetLoc)) continue;
        const targetContent = await ctx.readFile(targetFile);
        if (!targetContent) continue;
        const targetPairs = parseDotStrings(targetContent);
        for (const [key, baseVal] of basePairs.entries()) {
          const targetVal = targetPairs.get(key);
          if (targetVal === undefined) continue;
          const expected = scanPlaceholders(baseVal);
          const found = scanPlaceholders(targetVal);
          const problem = placeholderProblem(expected, found);
          if (!problem) continue;
          findings.push({
            id: this.id,
            status: "fail",
            file: targetFile,
            snippet: `"${key}" = "${targetVal}";`,
            message: problem.kind === "order"
              ? `Placeholder order differs for key "${key}" in "${targetLoc}". Expected [${shown(expected)}], found [${shown(found)}]: un-numbered specifiers are filled in order, so the values land in the wrong slots or the app crashes.`
              : `Placeholder mismatch for key "${key}" in "${targetLoc}". Expected [${shown(expected)}], found [${shown(found)}].`,
            fix: `Keep the base specifiers (${shown(expected)}) in "${key}". Use positional forms like %2$@ when word order changes.`
          });
        }
      }
    }

    // Android strings.xml files (res/values/*strings.xml vs res/values-<locale>/*strings.xml)
    const excludedAndroid = /\/(?:debug|test|tests|androidTest|unitTest|benchmark|benchmarks|fixtures|build|\.gradle)\//i;
    const androidXmlFiles = ctx.findFiles((f) => f.endsWith("strings.xml") && !excludedAndroid.test(`/${f}`));
    const androidBaseFiles = androidXmlFiles.filter((f) => /\/values\/[^/]*strings\.xml$/i.test(`/${f}`));
    const androidResRoot = (f) => {
      const idx = f.lastIndexOf("/res/");
      return idx !== -1 ? f.slice(0, idx + 4) : f.startsWith("res/") ? "res" : f.split("/").slice(0, -2).join("/");
    };
    const androidQualifierLocale = (dirName) => {
      const bcp = /^values-b\+([a-z]{2,3}(?:\+[A-Za-z0-9]+)*)$/.exec(dirName);
      if (bcp) return bcp[1].replaceAll("+", "-");
      const legacy = /^values-([a-z]{2})(?:-r([A-Z]{2}))?$/.exec(dirName);
      if (legacy) return legacy[2] ? `${legacy[1]}-${legacy[2]}` : legacy[1];
      return null;
    };
    for (const baseFile of androidBaseFiles) {
      const baseContent = await ctx.readFile(baseFile);
      if (!baseContent) continue;
      const baseMap = new Map();
      for (const item of androidStringValues(baseContent)) baseMap.set(item.key, item.value);
      if (baseMap.size === 0) continue;
      const root = androidResRoot(baseFile);
      for (const targetFile of androidXmlFiles) {
        if (targetFile === baseFile || androidResRoot(targetFile) !== root) continue;
        const dirName = targetFile.split("/").at(-2) ?? "";
        const targetLoc = androidQualifierLocale(dirName);
        if (!targetLoc) continue;
        if (ctx.markets.length > 0 && !localeInScope(ctx.markets, targetLoc)) continue;
        const targetContent = await ctx.readFile(targetFile);
        if (!targetContent) continue;
        for (const { key, value: targetVal } of androidStringValues(targetContent)) {
          // androidStringValues yields plural keys as `${pluralName}.${qty}` (e.g. "songs.one").
          // Fall back to `${pluralName}.other` when the target language needs CLDR categories (`few`/`many`/`two`) absent from English base.
          const pluralMatch = /^(.+)\.(zero|one|two|few|many|other)$/.exec(key);
          const baseVal = baseMap.get(key) ?? (pluralMatch ? baseMap.get(`${pluralMatch[1]}.other`) : undefined);
          if (baseVal === undefined) continue;
          const category = pluralMatch?.[2] ?? null;
          if (category && !selectsCategory(targetLoc, category)) continue;
          const expected = scanPlaceholders(baseVal);
          const found = scanPlaceholders(targetVal);
          const problem = placeholderProblem(expected, found, category ? { mayDropCount: mayDropCount(targetLoc, category) } : {});
          if (!problem) continue;
          findings.push({
            id: this.id,
            status: "fail",
            file: targetFile,
            snippet: `<string name="${key}">${targetVal}</string>`,
            message: problem.kind === "order"
              ? `Placeholder order differs for Android string "${key}" in "${targetLoc}". Expected [${shown(expected)}], found [${shown(found)}].`
              : `Placeholder mismatch for Android string "${key}" in "${targetLoc}". Expected [${shown(expected)}], found [${shown(found)}].`,
            fix: `Keep the base placeholders (${shown(expected)}) in "${key}". Use positional forms like %2$s when word order changes.`
          });
        }
      }
    }

    if (jsonFiles.length === 0 && catalogFiles.length === 0 && dotStringsFiles.length === 0 && androidBaseFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No localized string files found to check placeholders." }];
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All translation placeholders match base locale signatures." }];
  }
};
