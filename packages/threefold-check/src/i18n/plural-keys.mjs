import { readFileSync } from "node:fs";

// Plural branches written as key suffixes (i18next: `songs_one`, `songs_few`, `songs_many`, `songs_other`, and the
// older `songs_plural`), found in the flattened strings of a base file and its translation.
//
// One copy, two callers: the hosted `check what: strings` (modules/product/agent/check-strings.mjs) and the stand-alone
// local checker (checks/core-cldr-plurals.mjs, checks/core-placeholder-mismatch.mjs). The categories a language needs
// come from data/cldr-plurals.json; this file only says which keys are one plural, and it says so by evidence: a suffix
// alone proves nothing (`tier_one` and `tier_other` can be two ordinary keys, `option_one` and `option_few` too).
import { hasCountPlaceholder } from "./string-placeholders.mjs";

export const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];

/** The category a key suffix stands for: i18next's older `_plural` is the `other` branch. */
const SUFFIX_CATEGORY = new Map([...PLURAL_CATEGORIES.map((c) => [c, c]), ["plural", "other"]]);

/**
 * @typedef {Map<string, Map<string, string>>} PluralKeyGroups the plural groups of a key list: the base name
 * (`songs`) and, for each category (`one`, `few`, ...), the key that holds it (`songs_one`).
 */

/** The keys with a plural suffix, grouped by base name, with no test of whether the group is a plural. @param {Iterable<string>} keys @returns {PluralKeyGroups} */
function suffixGroups(keys) {
  /** @type {PluralKeyGroups} */
  const groups = new Map();
  for (const key of keys) {
    const cut = key.lastIndexOf("_");
    if (cut <= 0) continue;
    const category = SUFFIX_CATEGORY.get(key.slice(cut + 1));
    if (!category) continue;
    const name = key.slice(0, cut);
    let group = groups.get(name);
    if (!group) groups.set(name, (group = new Map()));
    // `_other` wins over `_plural` when a file holds both.
    if (!group.has(category) || key.endsWith("_other")) group.set(category, key);
  }
  return groups;
}

/**
 * The keys that differ only by a plural suffix, grouped by base name, of a base file and its translation together. A group is
 * a plural only on evidence, and holds two or more keys (across both files):
 *   - the BASE value of at least one of its keys shows the count (`{{count}}`, `{count}`, `%d`, `%n`, `%1$d`, see
 *     hasCountPlaceholder), or
 *   - the base group covers exactly the plural categories of the base language (English: `_one` and `_other`) and the
 *     translation has more categories for the same name (Polish `_few`, `_many`): the mark of real plural forms.
 * So `tier_one` and `tier_other` with no count are two ordinary keys, `option_one` and `option_few` are, `phone_one` alone is, and
 * `step_one` and `step_two` (a numbered series) are. With no base at all (`base` empty) the translation's own values are the evidence.
 * A real plural that the translation has lost the `_other` of is still a group: the base holds the key.
 * @param {Record<string, unknown>} base the flattened base file: key to text ({} when there is none)
 * @param {Record<string, unknown>} [target] the flattened translation
 * @param {{ baseLang?: string }} [options] `baseLang`: the language of the base file ("en")
 * @returns {PluralKeyGroups}
 */
export function pluralKeyGroups(base, target = {}, { baseLang = "en" } = {}) {
  const baseKeys = Object.keys(base);
  const targetKeys = Object.keys(target);
  const groups = suffixGroups([...baseKeys, ...targetKeys]);
  const inBase = suffixGroups(baseKeys);
  const inTarget = suffixGroups(targetKeys);
  const hasBase = baseKeys.length > 0;
  // The evidence is read from the base; a file with no base has only its own values.
  const shown = hasBase ? inBase : inTarget;
  const values = hasBase ? base : target;
  const baseCategories = new Set(CLDR_PLURALS[baseLang] ?? ["one", "other"]);
  for (const [name, group] of groups) {
    const keyCount = new Set(group.values()).size;
    const counted = [...(shown.get(name)?.values() ?? [])].some((key) => hasCountPlaceholder(values[key]));
    const own = inBase.get(name);
    const theirs = inTarget.get(name);
    const grown = Boolean(own && theirs) && own.size === baseCategories.size && [...own.keys()].every((c) => baseCategories.has(c)) && theirs.size > own.size;
    if (keyCount < 2 || !(counted || grown)) groups.delete(name);
  }
  return groups;
}

/**
 * The plural branch a key stands for, or null when the key is in no plural group.
 * @param {string} key
 * @param {PluralKeyGroups} groups from {@link pluralKeyGroups}
 * @returns {{ name: string, category: string, other: string | undefined } | null} `other` is the key of the branch every language has
 */
export function pluralBranch(key, groups) {
  const cut = key.lastIndexOf("_");
  if (cut <= 0) return null;
  const category = SUFFIX_CATEGORY.get(key.slice(cut + 1));
  const name = key.slice(0, cut);
  const group = category ? groups.get(name) : undefined;
  if (!group || !category || group.get(category) !== key) return null;
  return { name, category, other: group.get("other") };
}

const CLDR_PLURALS = JSON.parse(readFileSync(new URL("./data/cldr-plurals.json", import.meta.url), "utf8")).categories;
/** The languages where `many` is part of everyday numbers (Slavic, Arabic, Hebrew, Romanian): elsewhere it is for compact millions and not required. */
const MANY_IS_EVERYDAY = new Set(["pl", "ru", "uk", "cs", "sk", "ar", "he", "ro"]);

/**
 * The plural categories a translation into `lang` must have, from the CLDR data (data/cldr-plurals.json): the language's
 * categories without `many` where that is only for compact millions (Spanish, French, Portuguese, Italian).
 * @param {string} lang the language code ("pl")
 * @returns {string[]}
 */
export function requiredPluralCategories(lang) {
  const expected = CLDR_PLURALS[lang] ?? ["one", "other"];
  return MANY_IS_EVERYDAY.has(lang) ? expected : expected.filter((c) => c !== "many");
}
