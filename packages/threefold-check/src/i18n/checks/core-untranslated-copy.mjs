import { cutText } from "#core/cut-text.mjs";
import { loadAndroidValuesMap } from "../android-xml.mjs";
import { findLocale, isSentenceKey } from "../string-catalog.mjs";
// CHK-CORE-010: Untranslated or wrong-language copy detection
// Detects when target translation resources are identical copies of the base language
// or when language detection over concatenated values does not match the target language.
import { detectLanguage, stopwordHits } from "#core/language-detect.mjs";
import { lintVariant } from "../variants.mjs";
import {
  findBaseWebJsonFile,
  isWebLocaleJsonFile,
  resolveWebJsonTarget,
  resolveAndroidTarget,
  resolveIosTarget,
  resolveFlutterTarget
} from "../resolve-target.mjs";

// BUG-077: stopwords of another language that are also ordinary words of the target language, so they are
// no evidence that the text is in that other language ("in" is English and German, "nie" Polish and German).
// "app" is a loanword in every language here. Add a word when a correct translation is reported for it.
const SHARED_WORDS = {
  en: ["as", "her", "per", "os", "van", "met"],
  de: ["in", "des", "als", "nie", "per"],
  es: ["o", "e", "os", "le"],
  fr: ["y", "que", "en", "tu", "il", "non", "as"],
  it: ["in", "la", "le", "con", "una", "tu", "e", "o"],
  nl: ["in", "is", "of", "de", "die", "en"],
  pl: ["to", "o"],
  pt: ["tu"],
  sv: ["in", "de", "en"],
  tr: ["o", "de", "en"],
  id: ["di", "per", "para", "bu"],
  vi: ["con", "em"]
};
const MIN_DISTINCT_STOPWORDS = 2;

/**
 * The language of a target file's text, for a check that knows which language it should be.
 * detectLanguage alone answers with the language that has the most stopwords, and the first language on a
 * tie, so one "in" made a German file English (BUG-077). Here a language other than the target needs
 * two different stopwords that the target language does not share, and more hits than the target has.
 * A verdict from the script (Japanese, Arabic and so on) is returned as it is.
 * @param {string} text
 * @param {string} targetLang
 * @returns {string | null}
 */
export function languageOfTarget(text, targetLang) {
  const detected = detectLanguage(text);
  const hits = stopwordHits(text);
  if (!detected || !(detected in hits) || detected === targetLang) return detected;
  const shared = new Set(["app", ...(SHARED_WORDS[targetLang] ?? [])]);
  let best = targetLang in hits ? targetLang : null;
  let bestScore = hits[targetLang]?.length ?? 0;
  for (const [lang, words] of Object.entries(hits)) {
    if (lang === targetLang) continue;
    const own = words.filter((word) => !shared.has(word));
    if (own.length > bestScore && new Set(own).size >= MIN_DISTINCT_STOPWORDS) {
      best = lang;
      bestScore = own.length;
    }
  }
  return best;
}

// Languages in another script than Latin: a Latin stopword in their text is foreign text, whatever its list says.
const NON_LATIN_TARGETS = new Set(["ja", "ko", "zh", "th", "ar", "he", "hi", "ru", "uk", "el", "bg", "sr", "fa", "bn", "ta", "te"]);

/**
 * Whether a value that should be in `targetLang` is a sentence in `language` (the base language). Two English stopwords
 * the target does not share say so (languageOfTarget). A sentence of five words or more with one such stopword and no
 * stopword of any other language says so too: "Please wait a moment and then try again" has only "and". That second
 * rule needs a target whose own words are known (a language with a stopword list, or one in another script): the
 * Czech "to" is an English stopword too, and no Czech list says otherwise.
 * @param {string} text
 * @param {string} targetLang
 * @param {string} language
 * @param {number} words
 */
function isSentenceInLanguage(text, targetLang, language, words) {
  if (languageOfTarget(text, targetLang) === language) return true;
  if (words < 5) return false;
  const hits = stopwordHits(text);
  if (!(targetLang in hits) && !NON_LATIN_TARGETS.has(targetLang)) return false;
  const shared = new Set(["app", ...(SHARED_WORDS[targetLang] ?? [])]);
  const own = (hits[language] ?? []).filter((word) => !shared.has(word));
  const others = Object.entries(hits).filter(([lang]) => lang !== language).reduce((sum, [, found]) => sum + found.length, 0);
  return own.length >= 1 && others === 0;
}

// A value is judged on its own only when it is a sentence: a short label or a product name carries too little text.
const MIN_SENTENCE_WORDS = 4;
// The fewest words (not placeholders, URLs, numbers or names) of a value identical to its base for it to be an untranslated sentence.
const MIN_UNTRANSLATED_WORDS = 3;
// The fewest base-language stopwords in the whole file's text for the file to be called untranslated: fewer is a guess from a few words.
const MIN_CORPUS_STOPWORDS = 5;
// A translation three times as long as its source, and at least this many characters longer, is a different text
// (a translator's note, a pasted paragraph), not an expansion: German and Finnish run to about twice the length.
const LENGTH_FACTOR = 3;
const LENGTH_MIN_EXTRA = 30;
// Findings listed for each file and market; the rest are counted in one more finding.
const MAX_VALUE_FINDINGS = 25;

// The script a target language is written in: a value with a character of it holds a word of that language.
const TARGET_SCRIPTS = {
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  zh: /\p{Script=Han}/u,
  ko: /\p{Script=Hangul}/u,
  th: /\p{Script=Thai}/u,
  ar: /\p{Script=Arabic}/u,
  fa: /\p{Script=Arabic}/u,
  he: /\p{Script=Hebrew}/u,
  hi: /\p{Script=Devanagari}/u,
  bn: /\p{Script=Bengali}/u,
  ta: /\p{Script=Tamil}/u,
  te: /\p{Script=Telugu}/u,
  el: /\p{Script=Greek}/u,
  ru: /\p{Script=Cyrillic}/u,
  uk: /\p{Script=Cyrillic}/u,
  bg: /\p{Script=Cyrillic}/u,
  sr: /\p{Script=Cyrillic}/u
};

/**
 * Whether a text holds at least one word of `targetLang`: a character of its script, one of its stopwords, or (for a
 * Latin-script language) a letter outside ASCII (ä, é, ñ, ß), which English text does not have.
 * @param {string} text
 * @param {string} targetLang
 */
function hasTargetWord(text, targetLang) {
  const script = TARGET_SCRIPTS[targetLang];
  if (script) return script.test(text);
  if ((stopwordHits(text)[targetLang] ?? []).length > 0) return true;
  return /[^\p{ASCII}\P{L}]/u.test(text);
}

/** Whether a text is a title or a name: every word of four letters or more starts with a capital ("The Lord of the Rings"). */
function looksLikeTitle(text) {
  const long = (text.match(/\p{L}[\p{L}'’-]*/gu) ?? []).filter((word) => word.length >= 4);
  return long.length > 0 && long.every((word) => /^\p{Lu}/u.test(word));
}

/** The words of a text: runs of letters, with an apostrophe or a hyphen inside. */
const wordsOf = (text) => text.match(/\p{L}[\p{L}'’-]*/gu) ?? [];

/** A value that is a shell command or a command-line flag ("Run npm install and then npm start") is code, not copy. */
const looksLikeCommand = (text) => /\b(?:npm|npx|yarn|pnpm|pip3?|brew|docker|sudo|curl|git)\s+(?:i\b|install|run|start|add|build|test|init|clone|pull|push|exec|-)/i.test(text) || /(?:^|\s)--?[a-z][\w-]*/.test(text);

/**
 * Whether a value that is identical to its base is an untranslated sentence and not a name: at least MIN_UNTRANSLATED_WORDS
 * words that are not placeholders, URLs, numbers or names (a word that starts with a capital inside the sentence, or has
 * a capital inside it: "OpenAI"), at least one of which is not a stopword of the base language, and it is not a title
 * or a command. The base holds the same text, so the names are the base's too. `prose` is the value with its URLs,
 * tags and placeholders already cut out.
 * @param {string} prose
 * @param {string} baseLang
 */
function isUntranslatedSentence(prose, baseLang) {
  if (looksLikeTitle(prose) || looksLikeCommand(prose)) return false;
  const words = wordsOf(prose).filter((word, i) => !(i > 0 && /^\p{Lu}/u.test(word)) && !/\p{Ll}\p{Lu}/u.test(word));
  if (words.length < MIN_UNTRANSLATED_WORDS) return false;
  const stop = new Set((stopwordHits(words.join(" "))[baseLang] ?? []).map((word) => word.toLowerCase()));
  return words.some((word) => !stop.has(word.toLowerCase()));
}

export const check = {
  id: "CHK-CORE-010",
  name: "Untranslated or Wrong-Language Copy",
  platform: "core",
  severity: "error",
  verify: "static",
  source: "https://github.com/edvardchen/eslint-plugin-i18next",
  description: "Flags target resources with high percentage of untranslated base strings or copy in the wrong language.",

  async run(ctx) {
    const findings = [];
    const baseLocale = ctx.baseLocale || "en";
    const baseLang = baseLocale.toLowerCase().split(/[-_]/)[0];

    // Read per-project ignore list from .threefold-i18n.json or threefold.json if present
    const projectConfig = (await ctx.readJson(".threefold-i18n.json")) || (await ctx.readJson("threefold.json")) || {};
    const untranslatedOk = new Set(projectConfig.untranslated_ok || projectConfig.untranslatedOk || []);

    const isIgnoredValue = (val, key = "") => {
      if (typeof val !== "string") return true;
      if (untranslatedOk.has(key)) return true;
      const s = val.trim();
      if (s.length <= 3) return true; // short strings like "OK", "ID", "No", numbers
      if (/^https?:\/\//i.test(s)) return true; // URLs
      if (/^(?:\{[a-zA-Z0-9_]+\}|%[a-zA-Z@0-9$]+|\s)+$/.test(s)) return true; // placeholder-only
      if (/^[\d\s.,;:$€¥%+-]+$/.test(s)) return true; // numbers/currency only
      return false;
    };

    const flattenStrings = (obj, prefix = "", map = {}) => {
      for (const [k, v] of Object.entries(obj || {})) {
        const fullKey = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          flattenStrings(v, fullKey, map);
        } else if (typeof v === "string") {
          map[fullKey] = v;
        }
      }
      return map;
    };

    const marketsToCheck = ctx.markets.length > 0 ? ctx.markets : [];

    // Helper to evaluate a base-target map of string pairs
    const evaluateTargetStrings = async (basePairs, targetPairs, { targetLang, targetMarket, targetFile }) => {
      let totalEval = 0;
      let identicalCount = 0;
      const identicalKeys = [];
      const corpusWords = [];
      /** @type {Array<{ key: string, value: string }>} */
      const wrongLanguageKeys = [];
      let wrongLanguageOverflow = 0;
      /** @type {Array<{ key: string, baseLength: number, length: number }>} */
      const longKeys = [];
      let longOverflow = 0;
      /** Values that read as the base language but are not the base sentence: a note, not a failure. */
      let mixedCount = 0;
      /** @type {Array<{ key: string, value: string }>} */
      const mixedExamples = [];

      for (const [key, baseVal] of Object.entries(basePairs)) {
        const targetVal = targetPairs[key];
        if (typeof targetVal !== "string") continue;

        if (isIgnoredValue(targetVal, key)) continue;

        totalEval++;
        if (targetVal.trim() === baseVal.trim()) {
          identicalCount++;
          if (identicalKeys.length < 10) identicalKeys.push(key);
        }

        let mixedValue = false;

        // One value that is the base sentence itself, left in place: a failure. A guess about the language of a few words
        // is not: a value that differs from its base, however much of it reads as the base language ("Regarder The Lord of
        // the Rings maintenant", a title or a name among words of a language the word lists do not know), is a note.
        // A value is the base sentence when it is identical to the base and holds at least MIN_UNTRANSLATED_WORDS words that
        // are not placeholders, URLs, numbers or names (isUntranslatedSentence). The words are counted on the text with the
        // URLs, tags and placeholders cut out, never on the raw value.
        const prose = targetVal.replace(/https?:\/\/\S+|<[^>]*>|\{\{?[^{}]*\}?\}|%(?:\d+\$)?[-+# 0']*\d*(?:\.\d+)?(?:hh|h|ll|l|L|z|j|t|q)?[@a-zA-Z]/g, " ");
        if (targetLang !== baseLang) {
          const words = wordsOf(prose).length;
          if (words >= MIN_SENTENCE_WORDS) {
            if (isSentenceInLanguage(prose, targetLang, baseLang, words)) {
              const identical = targetVal.trim() === baseVal.trim();
              if (identical && isUntranslatedSentence(prose, baseLang)) {
                if (wrongLanguageKeys.length < MAX_VALUE_FINDINGS) wrongLanguageKeys.push({ key, value: targetVal });
                else wrongLanguageOverflow++;
              } else {
                // A value that holds a word of the target language, is short, or holds a title or a name (a capital inside the sentence) mixes two languages. It says nothing about the file.
                // A longer plain sentence with no word of the target language stays in the text the whole file is judged on, where five stopwords of the base language make it a failure.
                mixedValue = identical || words < 5 || hasTargetWord(prose, targetLang) || wordsOf(prose).some((word, i) => i > 0 && /^\p{Lu}\p{Ll}/u.test(word));
                mixedCount++;
                if (mixedExamples.length < 3) mixedExamples.push({ key, value: targetVal });
              }
            } else {
              const baseChars = [...baseVal].length;
              const targetChars = [...targetVal].length;
              const baseWords = wordsOf(baseVal).length;
              // Short English UI labels (<= 14 chars or <= 2 words, e.g. "Speed", "shuffleNext") expand naturally in German/Spanish; only flag runaway bloat (>= 8x).
              const longFactor = baseChars < 15 || baseWords <= 2 ? 8 : LENGTH_FACTOR;
              if (targetChars >= longFactor * baseChars && targetChars - baseChars >= LENGTH_MIN_EXTRA) {
                if (longKeys.length < MAX_VALUE_FINDINGS) longKeys.push({ key, baseLength: baseChars, length: targetChars });
                else longOverflow++;
              }
            }
          }
        }
        // A value that mixes two languages (a title in a sentence) says nothing about the language of the file: it is left out of the text the file is judged on.
        if (!mixedValue) corpusWords.push(prose);

        // Feed to Spanish variant rules for es-MX/es-AR
        if (targetLang === "es") {
          const varRes = await lintVariant(targetVal, targetMarket);
          for (const issue of varRes.issues) {
            findings.push({
              id: this.id,
              status: "warn",
              file: targetFile,
              snippet: issue.matchedText,
              message: `[${targetMarket}] ${issue.message} in key "${key}".`,
              fix: issue.suggestion,
              source: issue.source
            });
          }
        }
      }

      if (totalEval >= 4) {
        const identityShare = identicalCount / totalEval;
        // Threshold: if 40% or more of evaluate-able strings are identical to base English
        if (identityShare >= 0.40) {
          const pct = Math.round(identityShare * 100);
          findings.push({
            id: this.id,
            status: "fail",
            file: targetFile,
            snippet: identicalKeys.map((k) => `"${k}": "${targetPairs[k]}"`).slice(0, 3).join(", "),
            message: `Target resource ${targetFile} for market ${targetMarket} appears untranslated: ${pct}% (${identicalCount}/${totalEval}) of strings are identical to base '${baseLocale}'. Example untranslated keys: ${identicalKeys.join(", ")}.`,
            fix: `Translate strings into ${targetLang} or configure legitimately identical keys in .threefold-i18n.json {"untranslated_ok": [...]}.`
          });
        }
      }

      // A value that is the base sentence itself is already counted above once most of the file is identical.
      const mostlyIdentical = totalEval >= 4 && identicalCount / totalEval >= 0.4;
      const listedWrong = wrongLanguageKeys.filter(({ key }) => !(mostlyIdentical && targetPairs[key].trim() === basePairs[key].trim()));
      for (const { key, value } of listedWrong) {
        findings.push({
          id: this.id,
          status: "fail",
          file: targetFile,
          snippet: `"${key}": "${cutText(value, 60)}"`,
          message: `The ${targetLang} value of key "${key}" in ${targetFile} (market ${targetMarket}) is a sentence in '${baseLang}': "${value.slice(0, 80)}".`,
          fix: `Translate "${key}" into ${targetLang}.`
        });
      }
      if (mixedCount > 0) {
        findings.push({
          id: this.id,
          status: "info",
          file: targetFile,
          message: `${mixedCount} ${targetLang} value${mixedCount === 1 ? "" : "s"} in ${targetFile} (market ${targetMarket}) mix ${targetLang} with '${baseLang}' words or read as '${baseLang}' without being the base text, for example key "${mixedExamples[0].key}": "${mixedExamples[0].value.slice(0, 80)}". That is usually a title or a name left as it is, and a guess from a few words cannot say more, so it is a note and not an error. Only a value identical to its base sentence fails.`
        });
      }
      if (wrongLanguageOverflow > 0) {
        findings.push({
          id: this.id,
          status: "fail",
          file: targetFile,
          message: `${wrongLanguageOverflow} more ${targetLang} values in ${targetFile} (market ${targetMarket}) are sentences in '${baseLang}'; the first ${MAX_VALUE_FINDINGS} are listed.`
        });
      }
      for (const { key, baseLength, length } of longKeys) {
        findings.push({
          id: this.id,
          status: "warn",
          file: targetFile,
          snippet: `"${key}": "${cutText(targetPairs[key], 60)}"`,
          message: `The ${targetLang} value of key "${key}" in ${targetFile} (market ${targetMarket}) is ${(length / baseLength).toFixed(1)} times as long as its '${baseLocale}' source (${length} against ${baseLength} characters): a pasted note or the wrong text, not a translation.`,
          fix: `Check that "${key}" holds the translation of the source text and nothing else.`
        });
      }
      if (longOverflow > 0) {
        findings.push({
          id: this.id,
          status: "warn",
          file: targetFile,
          message: `${longOverflow} more ${targetLang} values in ${targetFile} (market ${targetMarket}) are three or more times as long as their source; the first ${MAX_VALUE_FINDINGS} are listed.`
        });
      }

      // Check language detection over concatenated target text
      const corpusText = corpusWords.join(" ").trim();
      const wordCount = (corpusText.match(/[a-zA-ZÀ-ÿ]+/g) || []).length;
      const rawScriptDetected = detectLanguage(corpusText);
      const kanaCount = (corpusText.match(/[\u3040-\u309F\u30A0-\u30FF]/g) || []).length;
      // Short Japanese UI strings with <=5 kana (e.g. "配送と返品ポリシー") fall below detectLanguage's >5 kana threshold;
      // real Chinese translations do not contain Japanese kana.
      const scriptDetected = targetLang === "ja" && rawScriptDetected === "zh" && kanaCount >= 2 ? "ja" : rawScriptDetected;
      const isNonLatinScript = ["ja", "ko", "zh", "th", "ar", "hi", "he"].includes(scriptDetected);

      if (wordCount < 6 && !isNonLatinScript) {
        if (totalEval > 0 && targetLang !== baseLocale) {
          findings.push({
            id: this.id,
            status: "warn",
            file: targetFile,
            message: `Target text sample in ${targetFile} for market ${targetMarket} is too small (${wordCount} words) to reliably decide language.`
          });
        }
      } else {
        const detected = isNonLatinScript ? scriptDetected : languageOfTarget(corpusText, targetLang); // BUG-077
        if (detected && detected !== targetLang && detected !== baseLocale) {
          findings.push({
            id: this.id,
            status: "fail",
            file: targetFile,
            snippet: cutText(corpusText, 80) + "...",
            message: `Wrong language detected: copy in ${targetFile} for market ${targetMarket} (${targetLang}) is detected as '${detected}'.`,
            fix: `Provide authentic ${targetLang} translations.`
          });
        } else if (detected && detected === baseLocale && targetLang !== baseLocale && totalEval >= 4 && (stopwordHits(corpusText)[baseLang] ?? []).length >= MIN_CORPUS_STOPWORDS) {
          // If language detected as English when target is German or Spanish
          findings.push({
            id: this.id,
            status: "fail",
            file: targetFile,
            snippet: cutText(corpusText, 80) + "...",
            message: `Untranslated copy detected: text in ${targetFile} for market ${targetMarket} (${targetLang}) is detected as base language '${baseLocale}'.`,
            fix: `Translate copy into ${targetLang}.`
          });
        }
      }
    };

    // 1. Web JSON layout
    const jsonFiles = ctx.findFiles(isWebLocaleJsonFile);

    if (jsonFiles.length > 0) {
      const baseFile = findBaseWebJsonFile(jsonFiles, baseLocale) || jsonFiles[0];

      const baseJson = await ctx.readJson(baseFile);
      const basePairs = flattenStrings(baseJson);

      for (const market of marketsToCheck) {
        const lang = market.toLowerCase().split("-")[0];
        if (lang === baseLocale) continue;

        const resolved = resolveWebJsonTarget(ctx, market);
        if (!resolved || !resolved.found) continue; // Missing resource is caught by CHK-CORE-002/CHK-WEB-001

        const targetJson = await ctx.readJson(resolved.file);
        if (!targetJson || typeof targetJson !== "object") continue;

        const targetPairs = flattenStrings(targetJson);
        await evaluateTargetStrings(basePairs, targetPairs, {
          targetLang: lang,
          targetMarket: market,
          targetFile: resolved.file
        });
      }
    }

    // 2. Android strings.xml & resource files
    if (ctx.platforms.has("android")) {
      const baseValues = await loadAndroidValuesMap(ctx, "values");
      const basePairs = baseValues.map;

      for (const market of marketsToCheck) {
        const lang = market.toLowerCase().split("-")[0];
        if (lang === baseLocale) continue;

        const resolved = resolveAndroidTarget(ctx, market);
        if (!resolved || !resolved.found) continue;

        const targetValues = await loadAndroidValuesMap(ctx, resolved.matchedQualifier);
        const targetPairs = targetValues.map;

        await evaluateTargetStrings(basePairs, targetPairs, {
          targetLang: lang,
          targetMarket: market,
          targetFile: resolved.file
        });
      }
    }

    // 3. iOS String Catalog (.xcstrings)
    if (ctx.platforms.has("ios")) {
      const xcstringsFiles = ctx.findFiles((f) => f.endsWith(".xcstrings"));
      for (const file of xcstringsFiles) {
        const catalog = await ctx.readJson(file);
        if (!catalog?.strings) continue;

        for (const market of marketsToCheck) {
          const lang = market.toLowerCase().split("-")[0];
          if (lang === baseLocale) continue;

          const resolved = await resolveIosTarget(ctx, market);
          if (!resolved || !resolved.found || resolved.type !== "xcstrings") continue;

          const basePairs = {};
          const targetPairs = {};

          const sourceLang = String(catalog.sourceLanguage || baseLocale);
          for (const [key, entry] of Object.entries(catalog.strings)) {
            if (entry?.shouldTranslate === false || entry?.extractionState === "stale") continue;
            // Xcode reads a key with no source entry as its own text. A symbolic key ("status.n-boosts") is no text.
            const baseVal = findLocale(entry.localizations, sourceLang)?.stringUnit?.value || (isSentenceKey(key) ? key : null);
            const targetVal = findLocale(entry.localizations, resolved.matchedLocale)?.stringUnit?.value;
            if (baseVal && targetVal) {
              basePairs[key] = baseVal;
              targetPairs[key] = targetVal;
            }
          }

          await evaluateTargetStrings(basePairs, targetPairs, {
            targetLang: lang,
            targetMarket: market,
            targetFile: file
          });
        }
      }
    }

    // 4. Flutter ARB
    if (ctx.platforms.has("flutter")) {
      const arbFiles = ctx.findFiles((f) => f.endsWith(".arb"));
      const baseArb = arbFiles.find((f) => f.includes("_en.arb") || f.includes(baseLocale)) || arbFiles[0];
      if (baseArb) {
        const baseData = await ctx.readJson(baseArb);
        const basePairs = {};
        for (const [k, v] of Object.entries(baseData || {})) {
          if (!k.startsWith("@") && typeof v === "string") basePairs[k] = v;
        }

        for (const market of marketsToCheck) {
          const lang = market.toLowerCase().split("-")[0];
          if (lang === baseLocale) continue;

          const resolved = resolveFlutterTarget(ctx, market);
          if (!resolved || !resolved.found) continue;

          const targetData = await ctx.readJson(resolved.file);
          const targetPairs = {};
          for (const [k, v] of Object.entries(targetData || {})) {
            if (!k.startsWith("@") && typeof v === "string") targetPairs[k] = v;
          }

          await evaluateTargetStrings(basePairs, targetPairs, {
            targetLang: lang,
            targetMarket: market,
            targetFile: resolved.file
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Target translations are distinct from base copy and match target languages." }];
  }
};
