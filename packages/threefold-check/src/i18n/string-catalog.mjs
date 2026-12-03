// Xcode String Catalog (.xcstrings) reader: which keys are translatable, which locale of a catalogue serves a market,
// and the messages of one entry (plain value, plural branches, device variations, substitutions).
//
// BUG-399 (closed): the hosted `check what: strings` (modules/product/agent/check-strings.mjs) imports this file, and the
// local checks read through it, so the two never read a catalogue differently. The placeholder rules are in
// string-placeholders.mjs. Pure: no file, no network, no import outside this folder (test/i18n-closure.test.mjs).
import { genericFallbackStatus, getLocaleCandidates, normalizeTargetLocale } from "./resolve-target.mjs";

const PRINTF_TOKEN_RE = /%(?:[0-9]+\$)?[-+# 0']*(?:[0-9]+|\*)?(?:\.(?:[0-9]+|\*))?(?:hh|h|ll|l|L|z|j|t|q)?[@a-zA-Z%]/g;

/** Whether a parsed JSON file is a string catalogue: a `strings` object, keyed by string. */
export function isCatalog(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Boolean(value.strings) && typeof value.strings === "object" && !Array.isArray(value.strings);
}

/**
 * The line (1-based) of each key of a catalogue's `strings` object in the file text, so a finding can name the line.
 * Only the keys directly under `strings` count: a key name that also appears deeper in an entry is not mistaken for it.
 * @param {string} text
 * @returns {Map<string, number>}
 */
export function catalogKeyLines(text) {
  const lines = new Map();
  const stack = []; // the key that each open object or array sits under
  let line = 1;
  let lastKey = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") line++;
    else if (ch === "{" || ch === "[") {
      stack.push(lastKey);
      lastKey = null;
    } else if (ch === "}" || ch === "]") {
      stack.pop();
      lastKey = null;
    } else if (ch === '"') {
      const start = i;
      const startLine = line;
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "\n") line++;
      }
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] !== ":") continue;
      let key;
      try {
        key = JSON.parse(text.slice(start, i + 1));
      } catch {
        continue;
      }
      lastKey = key;
      if (stack.length === 2 && stack[0] === null && stack[1] === "strings" && !lines.has(key)) lines.set(key, startLine);
    }
  }
  return lines;
}

/** The state of every string unit under a node, depth first. */
export function translationStates(node) {
  if (!node || typeof node !== "object") return [];
  if (node.stringUnit) return [node.stringUnit.state];
  return Object.values(node).flatMap(translationStates);
}

/** True when a catalogue key has translatable letters rather than only whitespace, punctuation, numbers, URLs, or printf tokens. */
export function isTranslatableEntry(key, entry, sourceLang) {
  if (entry?.shouldTranslate === false) return false;
  if (entry?.extractionState === "stale") return false;
  const sourceVal = entry?.localizations?.[sourceLang]?.stringUnit?.value;
  const candidates = sourceVal ? [key, sourceVal] : [key];
  return candidates.some((text) => {
    const s = String(text ?? "").trim();
    if (!s || /^https?:\/\//i.test(s)) return false;
    const stripped = s.replace(PRINTF_TOKEN_RE, "");
    return /\p{L}/u.test(stripped);
  });
}

/** Whether a catalogue has at least one key that is shipped and translated: not stale, not "do not translate", with letters in it. */
export function hasTranslatableKeys(catalog) {
  return Object.entries(catalog.strings).some(([key, entry]) => isTranslatableEntry(key, entry, String(catalog.sourceLanguage ?? "en")));
}

/** The localisation of a locale tag in an entry, compared without case. */
export function findLocale(localizations, locale) {
  if (!localizations || typeof localizations !== "object") return null;
  if (locale in localizations) return localizations[locale];
  const lower = locale.toLowerCase();
  const key = Object.keys(localizations).find((k) => k.toLowerCase() === lower);
  return key ? localizations[key] : null;
}

/** Every locale tag a catalogue has at least one entry for, with its exact casing. */
export function catalogLocales(catalog) {
  const locales = new Set();
  for (const entry of Object.values(catalog.strings)) {
    for (const locale of Object.keys(entry?.localizations ?? {})) locales.add(locale);
  }
  return locales;
}

/**
 * The locale of a catalogue that serves a market: the first candidate the catalogue has, in this order: the market's own
 * tag (es-MX), the script variant of a Chinese market (zh-TW is zh-Hant), the regional Spanish (es-419), the bare
 * language (es). `isGeneric` is true when a bare language serves a market that named a region; `own` is true when
 * the market's own tag was found.
 */
export function matchCatalogLocale(locales, market) {
  const lower = new Map();
  for (const locale of locales) if (!lower.has(locale.toLowerCase())) lower.set(locale.toLowerCase(), locale);
  const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];
  for (const candidate of getLocaleCandidates(market)) {
    const exact = locales.has(candidate) ? candidate : lower.get(candidate.toLowerCase());
    if (exact) return { locale: exact, isGeneric: candidate.toLowerCase() === lang && String(market).includes("-"), own: candidate === getLocaleCandidates(market)[0] || candidate.toLowerCase() === getLocaleCandidates(market)[0].toLowerCase() };
  }
  return null;
}

/** "ja" for market jp or ja-JP. */
export const marketLanguage = (market) => normalizeTargetLocale(market).toLowerCase().split("-")[0];

/** Whether a market is the catalogue's own source language, which needs no translation entry. */
export const isSourceMarket = (market, sourceLang) => marketLanguage(market) === String(sourceLang).toLowerCase().split("-")[0] && genericFallbackStatus(market) === "info";

/**
 * The messages of one localisation of a catalogue entry, flat: `{ name, category, value }` for the plain value
 * (`name` ""), each device variation (`[iphone]`), each substitution (`.arg1`) and, in each of them, each plural branch
 * (`category` "one", "other", ...). A plural branch that holds device wordings gives `[iphone]` with the same category.
 * One reader for the hosted `check what: strings` (parseXcstrings below) and the local checks (messageGroups), so a
 * catalogue is read the same way on both. A walk of fixed depth: a catalogue does not nest further.
 * @param {any} loc
 * @returns {Array<{ name: string, category: string | null, value: string }>}
 */
export function catalogMessages(loc) {
  /** @type {Array<{ name: string, category: string | null, value: string }>} */
  const out = [];
  const walk = (node, name, depth) => {
    if (!node || typeof node !== "object" || depth > 3) return;
    if (typeof node.stringUnit?.value === "string") out.push({ name, category: null, value: node.stringUnit.value });
    for (const [category, branch] of Object.entries(node.variations?.plural ?? {})) {
      const value = /** @type {any} */ (branch)?.stringUnit?.value;
      if (typeof value === "string") out.push({ name, category, value });
      for (const [device, sub] of Object.entries(/** @type {any} */ (branch)?.variations?.device ?? {})) {
        const deviceValue = /** @type {any} */ (sub)?.stringUnit?.value;
        if (typeof deviceValue === "string") out.push({ name: `${name}[${device}]`, category, value: deviceValue });
      }
    }
    for (const [device, sub] of Object.entries(node.variations?.device ?? {})) walk(sub, `${name}[${device}]`, depth + 1);
    for (const [substitution, sub] of Object.entries(node.substitutions ?? {})) {
      // A substitution is read by its position: Xcode lets a translation call it by another name (`%#@files@` in English, `%#@dateien@` in German).
      const argNum = /** @type {any} */ (sub)?.argNum;
      walk(sub, `${name}.${Number.isInteger(argNum) ? `arg${argNum}` : substitution}`, depth + 1);
    }
  };
  walk(loc, "", 0);
  return out;
}

/**
 * The messages of one locale of an entry, grouped by what they say: the plain value ("") and each device variation
 * ("[iphone]") or substitution (".arg1"), each with its plural branches by CLDR category.
 * @returns {Map<string, { plain: string | null, plurals: Map<string, string> }>}
 */
export function messageGroups(loc) {
  const groups = new Map();
  for (const { name, category, value } of catalogMessages(loc)) {
    if (!groups.has(name)) groups.set(name, { plain: null, plurals: new Map() });
    const group = groups.get(name);
    if (category === null) group.plain = value;
    else group.plurals.set(category, value);
  }
  return groups;
}

/**
 * Whether a parsed JSON value is an Xcode string catalogue (.xcstrings, Apple's default since Xcode 15):
 * `sourceLanguage` and `strings`, each key holding `localizations` by language.
 * @param {unknown} value
 * @returns {value is { sourceLanguage: string, strings: Record<string, any> }}
 */
export function isXcstrings(value) {
  const v = /** @type {any} */ (value);
  return Boolean(v) && typeof v === "object" && !Array.isArray(v) && typeof v.sourceLanguage === "string" && Boolean(v.strings) && typeof v.strings === "object" && !Array.isArray(v.strings);
}

/** A catalogue's `%#@arg1@` substitution reference reads the same in every language: the names differ and Xcode allows it. */
const normaliseSubstitutions = (value) => value.replace(/%#@[A-Za-z0-9_]+@/g, "%#@sub@");

/**
 * Whether a catalogue key is itself the source text: a sentence of words ("Share post as image"), which Xcode shows
 * as it is when the key has no source entry. A symbolic key ("status.n-boosts", "notifications.label.favorite %lld")
 * is an identifier and says nothing about the text.
 */
export function isSentenceKey(key) {
  return String(key).trim().split(/\s+/).filter((word) => /^\p{L}[\p{L}'’]*[.,!?:;…]?$/u.test(word)).length >= 2;
}

/**
 * Whether a key with no source-language entry is the source text. In an Xcode string catalogue it is: that is how Xcode
 * writes the keys of a source language ("%lld posts", "Open the menu", "Cancel"). Only an identifier ("status.n-boosts",
 * "app_name", "notifications.label.favorite %lld") says nothing about the text, so it is not compared.
 */
export function isSourceTextKey(key) {
  const text = String(key).trim();
  if (!text) return false;
  return !text.split(/\s+/).some((word) => /^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9_]+)*[._][A-Za-z0-9_-]+$/.test(word));
}

/** @typedef {Map<string, { plain: string | null, plurals: Map<string, string> }>} Groups */

/** The message groups of a key read as its own text: one plain message, the key. */
const keyGroups = (key) => /** @type {Groups} */ (new Map([["", { plain: key, plurals: new Map() }]]));

/** The text of the source language for a key: its own localisation, else the key itself unless it is an identifier. */
export function sourceGroups(key, entry, sourceLang) {
  const loc = findLocale(entry?.localizations, sourceLang);
  if (loc) return messageGroups(loc);
  return isSourceTextKey(key) ? keyGroups(key) : null;
}

/**
 * The base message that one message of a translation is compared with. A plural branch, and a plain translation of a
 * plural base, is compared with the base's "other" branch, which every language has (the base's own "one" may carry no
 * count). A translation that only the target varies (a plural branch of a plain base, a device wording the base does not
 * have) is compared with the base's plain value. A substitution is found by its position, whatever its name. Null when
 * the base has nothing to compare it with.
 * @param {Groups} baseGroups
 * @param {string} name the group of the translated message: "", "[iphone]", ".arg1"
 * @param {string | null} category
 * @returns {string | null}
 */
function counterpart(baseGroups, name, category) {
  let group = baseGroups.get(name);
  if (!group) {
    if (name === "") group = baseGroups.values().next().value;
    else if (name.startsWith("[")) group = baseGroups.get("");
  }
  if (!group) return null;
  const first = group.plurals.values().next().value;
  return (category === null ? (group.plain ?? group.plurals.get("other") ?? first) : (group.plurals.get("other") ?? group.plain ?? first)) ?? null;
}

/**
 * Each message of a translation with the base message it is compared with: `base` is null when the base has none.
 * One pairing for the hosted `check what: strings` and the local checks, so both compare the same two texts.
 * @param {Groups | null} baseGroups
 * @param {Groups} targetGroups
 * @returns {Array<{ name: string, category: string | null, value: string, base: string | null }>}
 */
export function pairMessages(baseGroups, targetGroups) {
  /** @type {Array<{ name: string, category: string | null, value: string, base: string | null }>} */
  const pairs = [];
  for (const [name, group] of targetGroups) {
    if (group.plain !== null) pairs.push({ name, category: null, value: group.plain, base: baseGroups ? counterpart(baseGroups, name, null) : null });
    for (const [category, value] of group.plurals) pairs.push({ name, category, value, base: baseGroups ? counterpart(baseGroups, name, category) : null });
  }
  return pairs;
}

/** The flat name of a message in the hosted check: `key`, `key[one]`, `key[iphone]`, `key.arg1[other]`. */
const flatName = (key, name, category) => `${key}${name}${category === null ? "" : `[${category}]`}`;

/**
 * One language of a catalogue: the localisation that serves it, and whether it is the source language (which needs no
 * entry of its own). The base is read as the language it names; a market is the source language only when it is the
 * language's own region (`isSourceMarket`), as the local checks decide.
 * @param {{ sourceLanguage: string, strings: Record<string, any> }} catalog
 * @param {string} locale
 * @param {boolean} isBase
 */
function languageOf(catalog, locale, isBase) {
  const locales = catalogLocales(catalog);
  const source = isBase ? marketLanguage(locale) === String(catalog.sourceLanguage).toLowerCase().split("-")[0] : isSourceMarket(locale, catalog.sourceLanguage);
  return { matched: matchCatalogLocale(locales, locale), source, locales };
}

/** @typedef {{ entries: Record<string, string>, plurals: Array<{ name: string, quantities: string[] }>, locales: string[], found: boolean, locale: string | null, own: boolean, unpaired: Set<string> }} CatalogRead */

/**
 * One language of a string catalogue, or a base and a translation of it, in the flat shape the hosted strings check reads:
 * `key` for a plain value and `key[one]`, `key[other]`, ... for each plural branch (the same names as an Android
 * <plurals>), `key.arg1[one]` for a substitution, and `key[iphone]`, `key[ipad]`, ... for a device variation (a plural
 * inside one is `key[iphone][one]`). A key that is not translated (`shouldTranslate: false`, stale, or no letters in it)
 * is left out. A key with no entry in the source language is its own text, as Xcode reads it.
 *
 * With a base, each message of the translation is paired with its base message (`pairMessages`) and the base is returned
 * under the same names, so a translation that varies by plural, device or substitution where the base does not (the
 * usual layout: the key is the English text, only German and Polish vary by plural) is compared message by message.
 * `unpaired` holds the translated messages that have no base text (an identifier key with no source entry): they are
 * read but compared with nothing.
 * @param {{ sourceLanguage: string, strings: Record<string, any> }} baseCatalog
 * @param {string} baseLocale
 * @param {{ sourceLanguage: string, strings: Record<string, any> }} targetCatalog
 * @param {string} targetLocale
 * @returns {{ base: CatalogRead, target: CatalogRead }}
 */
export function parseXcstringsPair(baseCatalog, baseLocale, targetCatalog, targetLocale) {
  const baseLang = languageOf(baseCatalog, baseLocale, true);
  const targetLang = languageOf(targetCatalog, targetLocale, false);
  /** @type {CatalogRead} */
  const base = { entries: {}, plurals: [], locales: [...baseLang.locales], found: false, locale: baseLang.matched?.locale ?? null, own: baseLang.matched?.own ?? true, unpaired: new Set() };
  /** @type {CatalogRead} */
  const target = { entries: {}, plurals: [], locales: [...targetLang.locales], found: false, locale: targetLang.matched?.locale ?? null, own: targetLang.matched?.own ?? true, unpaired: new Set() };
  /** @type {Map<string, string[]>} */
  const pluralGroups = new Map();
  const keys = baseCatalog === targetCatalog ? Object.keys(targetCatalog.strings) : [...new Set([...Object.keys(baseCatalog.strings), ...Object.keys(targetCatalog.strings)])];
  for (const key of keys) {
    const entry = targetCatalog.strings[key];
    const baseEntry = baseCatalog.strings[key];
    if (!isTranslatableEntry(key, entry ?? baseEntry, targetCatalog.sourceLanguage) || (baseEntry && !isTranslatableEntry(key, baseEntry, baseCatalog.sourceLanguage))) continue;
    const targetLoc = targetLang.matched ? findLocale(entry?.localizations, targetLang.matched.locale) : null;
    const targetGroups = targetLoc ? messageGroups(targetLoc) : targetLang.source && key.trim() ? keyGroups(key) : null;
    const baseLoc = baseLang.matched ? findLocale(baseEntry?.localizations, baseLang.matched.locale) : null;
    const baseGroups = baseLoc ? messageGroups(baseLoc) : baseLang.source && isSourceTextKey(key) ? keyGroups(key) : null;
    if (!targetGroups) {
      // Nothing for this key in the translation: every message of the base is missing.
      if (baseGroups) for (const { name, category, value } of pairMessages(null, baseGroups)) base.entries[flatName(key, name, category)] = normaliseSubstitutions(value);
      else if (baseLang.source && key.trim()) base.entries[key] = key;
      continue;
    }
    target.found = true;
    for (const { name, category, value, base: counterpartValue } of pairMessages(baseGroups, targetGroups)) {
      const at = flatName(key, name, category);
      target.entries[at] = normaliseSubstitutions(value);
      if (counterpartValue !== null) base.entries[at] = normaliseSubstitutions(counterpartValue);
      else target.unpaired.add(at);
      if (category !== null) {
        const group = `${key}${name}`;
        const list = pluralGroups.get(group);
        if (list) list.push(category);
        else pluralGroups.set(group, [category]);
      }
    }
  }
  target.plurals = [...pluralGroups].map(([name, quantities]) => ({ name, quantities }));
  target.found = target.found || targetLang.source;
  base.found = true;
  return { base, target };
}

/**
 * One language of a string catalogue, for a check whose other side is not a catalogue (a base in JSON, a translation in
 * XML). The same reading as `parseXcstringsPair`, with nothing to pair with.
 * @param {{ sourceLanguage: string, strings: Record<string, any> }} catalog
 * @param {string} locale
 * @returns {CatalogRead}
 */
export function parseXcstrings(catalog, locale) {
  return parseXcstringsPair(catalog, locale, catalog, locale).target;
}
