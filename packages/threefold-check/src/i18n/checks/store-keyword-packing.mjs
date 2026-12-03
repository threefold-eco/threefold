// CHK-STORE-KEYWORDS: App Store keyword fields without repeats, within a locale and across the locales a storefront indexes
import { readFile } from "node:fs/promises";
import { isNonShippedFile } from "../context.mjs";
import { localeInScope, normalizeLocaleTag } from "../resolve-target.mjs";

const NON_LOCALE_DIRS = new Set(["review_information", "trade_representative_contact_information", "default", "changelogs", "android"]);
const KEYWORD_LIMIT = 100;
const MAX_TERMS_SHOWN = 8;
const APPLE_PRODUCT_PAGE = "https://developer.apple.com/app-store/product-page/";
const APPLE_REFERENCE = "https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/";
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// The plural endings of a simple singular, by language. Apple's product-page guide says to avoid the plural of a word already in singular form.
const PLURAL_ENDINGS = { en: ["s", "es"], es: ["s", "es"], pt: ["s", "es"], fr: ["s", "x"], de: ["e", "en", "n", "s", "er"] };

// BUG-800: Apple publishes no table of the locales a storefront indexes; this one is community-observed, so a finding from it says so.
// BUG-804: the hosted keyword packer holds a second copy of this table; a test keeps the two equal.
let storefrontsCache = null;
/** The locales each App Store storefront indexes, primary first (data/storefront-locales.json). */
async function storefronts() {
  storefrontsCache ??= JSON.parse(await readFile(new URL("../data/storefront-locales.json", import.meta.url), "utf8")).storefronts;
  return storefrontsCache;
}

const codePoints = (text) => Array.from(String(text).normalize("NFC")).length;
const words = (text) => String(text ?? "").normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const quote = (terms) => terms.slice(0, MAX_TERMS_SHOWN).map((t) => `"${t}"`).join(", ") + (terms.length > MAX_TERMS_SHOWN ? `, and ${terms.length - MAX_TERMS_SHOWN} more` : "");

/** The App Store listing of each locale, from fastlane metadata and store listing JSON: name, subtitle and keywords. */
async function iosListings(ctx) {
  const byLocale = new Map();
  const entry = (locale, file) => {
    const key = normalizeLocaleTag(locale);
    if (!byLocale.has(key)) byLocale.set(key, { locale, keywordsFile: file, name: "", subtitle: "", keywords: null });
    return byLocale.get(key);
  };
  for (const file of ctx.findFiles((f) => /(?:^|\/)fastlane\/metadata\/[^/]+\/(?:name|subtitle|keywords)\.txt$/.test(f) && !isNonShippedFile(f))) {
    const parts = file.split("/");
    const locale = parts.at(-2);
    if (NON_LOCALE_DIRS.has(locale.toLowerCase())) continue;
    const field = parts.at(-1).replace(/\.txt$/, "");
    const e = entry(locale, `${parts.slice(0, -1).join("/")}/keywords.txt`);
    e[field] = ((await ctx.readFile(file)) ?? "").replace(/\r\n/g, "\n").trim();
  }
  for (const file of ctx.findFiles((f) => !isNonShippedFile(f) && (/(?:^|\/)store[-_]listing\.json$/.test(f) || /^(?:data\/)?store\/.*\.json$/.test(f)))) {
    const data = await ctx.readJson(file);
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    if ((data.store || (data.package_name || /(?:google-play|android)/i.test(file) ? "play" : "ios")) !== "ios") continue;
    // A flat file ({ "name": ..., "keywords": ... }) is one listing that names no locale.
    const flat = !data.locales && !data.listings && ["name", "title", "subtitle", "keywords"].some((key) => typeof data[key] === "string");
    for (const [locale, listing] of Object.entries(flat ? { default: data } : data.locales || data.listings || {})) {
      if (!listing || typeof listing !== "object") continue;
      const e = entry(locale, file);
      e.keywordsFile = file;
      e.name = String(listing.name ?? listing.title ?? "");
      e.subtitle = String(listing.subtitle ?? "");
      e.keywords = typeof listing.keywords === "string" ? listing.keywords.replace(/\r\n/g, "\n").trim() : null;
    }
  }
  return [...byLocale.values()];
}

/**
 * Whether a project locale is the locale a storefront indexes. The same tag; or a bare language on one side and a
 * region of it on the other, because App Store Connect names Japanese "ja", and a project may write it "ja-JP", or "de" for "de-DE".
 */
function sameLocale(projectLocale, indexed) {
  const a = normalizeLocaleTag(projectLocale);
  const b = normalizeLocaleTag(indexed);
  if (a === b) return true;
  const [aLanguage, bLanguage] = [a.split("-")[0], b.split("-")[0]];
  return aLanguage === bLanguage && (!a.includes("-") || !b.includes("-"));
}

/** The simple singular and plural pairs among a locale's keyword words: [singular, plural]. */
function pluralPairs(language, terms) {
  const endings = PLURAL_ENDINGS[language];
  if (!endings) return [];
  const set = new Set(terms);
  const pairs = [];
  for (const term of terms) {
    if (Array.from(term).length < 3) continue;
    const forms = [...endings.map((end) => term + end), ...(language === "en" && term.endsWith("y") ? [`${term.slice(0, -1)}ies`] : []), ...(language === "es" && term.endsWith("z") ? [`${term.slice(0, -1)}ces`] : [])];
    const plural = forms.find((form) => set.has(form));
    if (plural) pairs.push([term, plural]);
  }
  return pairs;
}

const bytesOf = (text) => Buffer.byteLength(String(text).normalize("NFC"), "utf8");
const storefrontList = (codes) => [...codes].map((c) => c.toUpperCase()).join(", ");

export const check = {
  id: "CHK-STORE-KEYWORDS",
  name: "App Store Keyword Packing",
  platform: "store",
  severity: "warn",
  verify: "static",
  source: APPLE_PRODUCT_PAGE,
  description: `Reads the App Store name, subtitle and keyword field of each locale. Reports a field over 100 characters (${APPLE_PRODUCT_PAGE}) or over 100 bytes (${APPLE_REFERENCE}), words repeated inside the field, a singular and its plural, spaces and empty entries, and words already in the name (Apple: the app is searchable by its name). Community-observed, not stated by Apple, and labelled so in each finding: that words in the subtitle need no repeat, that the App Store combines the words of separate entries, and which locales a storefront indexes.`,

  async run(ctx) {
    const listings = await iosListings(ctx);
    if (listings.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No App Store listing (fastlane/metadata/<locale>/ or store listing JSON for iOS) found." }];
    }

    const findings = [];
    const inScope = listings.filter((l) => l.locale === "default" || localeInScope(ctx.markets, l.locale));
    for (const l of inScope) {
      const label = l.locale === "default" ? "store listing" : l.locale;
      if (l.keywords === null || l.keywords === "") {
        findings.push({
          id: this.id, status: "warn", file: l.keywordsFile,
          message: `[${label}] has no keywords. The 100-character keyword field is unused, so the app is found only by the words of its name and subtitle in that locale.`,
          fix: `Write a keywords field of up to ${KEYWORD_LIMIT} characters (and ${KEYWORD_LIMIT} bytes) for ${label}: comma-separated words, no spaces after commas, none that appear in the name.`
        });
        continue;
      }
      const nameWords = new Set(words(l.name));
      const subtitleWords = new Set(words(l.subtitle));
      const entries = l.keywords.split(",");
      const terms = entries.flatMap((e) => words(e));
      const seen = new Set();
      const repeated = [];
      const inName = [];
      const inSubtitle = [];
      for (const term of terms) {
        if (nameWords.has(term)) {
          if (!inName.includes(term)) inName.push(term);
        } else if (subtitleWords.has(term)) {
          if (!inSubtitle.includes(term)) inSubtitle.push(term);
        } else if (seen.has(term) && !repeated.includes(term)) repeated.push(term);
        seen.add(term);
      }
      const cleaned = entries.map((e) => e.trim()).filter(Boolean).join(",");
      const formatWaste = codePoints(l.keywords) - codePoints(cleaned);
      const cost = (list) => list.reduce((n, t) => n + codePoints(t) + 1, 0);
      const at = { id: this.id, status: "warn", file: l.keywordsFile, snippet: l.keywords.slice(0, 120) };

      // Apple states 100 characters (product-page guide) and 100 bytes (App Store Connect reference): the field must be under both.
      const characters = codePoints(l.keywords);
      const bytes = bytesOf(l.keywords);
      if (characters > KEYWORD_LIMIT || bytes > KEYWORD_LIMIT) findings.push({
        ...at,
        message: characters > KEYWORD_LIMIT
          ? `[${label}] keywords are ${characters} characters (${bytes} bytes). Apple's product-page guide limits the field to ${KEYWORD_LIMIT} characters and the App Store Connect reference to ${KEYWORD_LIMIT} bytes.`
          : `[${label}] keywords are ${characters} characters but ${bytes} bytes. Apple's product-page guide says ${KEYWORD_LIMIT} characters and the App Store Connect reference says ${KEYWORD_LIMIT} bytes, so this passes the first and not the second.${CJK_RE.test(l.keywords) ? " Japanese, Chinese and Korean characters take 3 bytes each." : " Accented letters take 2 bytes each."}`,
        fix: `Shorten the field to ${KEYWORD_LIMIT} bytes or fewer${CJK_RE.test(l.keywords) ? ` (about ${Math.floor(KEYWORD_LIMIT / 3)} Japanese, Chinese or Korean characters)` : ""}, which is under both limits. Sources: ${APPLE_PRODUCT_PAGE} and ${APPLE_REFERENCE}.`
      });
      if (repeated.length > 0) findings.push({
        ...at,
        message: `[${label}] keywords repeat a word that is already in the field: ${quote(repeated)}. That wastes ${cost(repeated)} of the ${KEYWORD_LIMIT} characters.`,
        fix: `Keep each word once in the keywords field. Apple's product-page guide says to avoid duplicate words (${APPLE_PRODUCT_PAGE}). That the App Store combines the words of separate entries is community-observed, not stated by Apple.`
      });
      if (inName.length > 0) findings.push({
        ...at,
        message: `[${label}] keywords repeat words from the app name: ${quote(inName)}. Apple says the app is searchable by its name, so ${cost(inName)} characters are wasted.`,
        fix: `Remove those words from the keywords field and spend the characters on words that appear nowhere else in the listing (${APPLE_REFERENCE}).`
      });
      if (inSubtitle.length > 0) findings.push({
        ...at,
        message: `[${label}] keywords repeat words from the subtitle: ${quote(inSubtitle)}. Community-observed, not stated by Apple: words in the subtitle are indexed, so ${cost(inSubtitle)} characters are likely wasted.`,
        fix: "If you rely on the community observation that subtitle words need no repeat, remove those words and spend the characters on words that appear nowhere else in the listing."
      });
      if (formatWaste > 0) findings.push({
        ...at,
        message: `[${label}] ${formatWaste} character${formatWaste === 1 ? "" : "s"} of the keyword field are spaces around commas or empty entries.`,
        fix: `Write the keywords as word,word,word: no space after a comma, no empty entry, no comma at the end. Apple's product-page guide: terms separated by commas and no spaces (${APPLE_PRODUCT_PAGE}).`
      });
      const plurals = pluralPairs(normalizeLocaleTag(l.locale).split("-")[0], [...new Set(terms)]);
      if (plurals.length > 0) findings.push({
        ...at, status: "info",
        message: `[${label}] keywords hold a word and its plural: ${plurals.slice(0, MAX_TERMS_SHOWN).map(([one, many]) => `"${one}"/"${many}"`).join(", ")}${plurals.length > MAX_TERMS_SHOWN ? `, and ${plurals.length - MAX_TERMS_SHOWN} more` : ""}. Low priority: Apple's product-page guide says to avoid plurals of words already in singular form, which would free ${cost(plurals.map(([, many]) => many))} characters.`,
        fix: "Keep the singular and drop the plural, unless the plural is a different word in that language."
      });
    }

    // Across locales: a storefront indexes several locales of the app, and (community-observed) combines their words.
    const table = await storefronts();
    const indexes = (code, locale) => table[code].some((tag) => sameLocale(locale.locale, tag));
    const storefrontsOf = (locale) => Object.keys(table).filter((code) => indexes(code, locale));
    // Removing a word from b costs nothing only when every storefront that indexes b also indexes a: otherwise b still carries it alone elsewhere.
    const safeToRemove = (b, a) => storefrontsOf(b).every((code) => indexes(code, a));
    const wanted = ctx.markets.length > 0
      ? [...new Set(ctx.markets.map((m) => normalizeLocaleTag(m).split("-").at(-1)).map((r) => (r === "uk" ? "gb" : r)))]
      : Object.keys(table);
    // A word that two locales both carry: each (b, a, term) a storefront names, with the locale that comes first as `a`.
    const candidates = [];
    for (const code of wanted) {
      const indexed = table[code];
      if (!indexed) continue;
      const present = indexed.map((tag) => listings.find((l) => sameLocale(l.locale, tag))).filter((l, i, all) => l && all.indexOf(l) === i);
      if (present.length < 2) continue;
      present.forEach((b, j) => {
        if (!b.keywords) return;
        const bTerms = [...new Set(b.keywords.split(",").flatMap((e) => words(e)))];
        const ownTitle = new Set([...words(b.name), ...words(b.subtitle)]);
        present.forEach((a, i) => {
          if (a === b) return;
          const aTitle = new Set([...words(a.name), ...words(a.subtitle)]);
          const aKeywords = i < j && a.keywords ? new Set(a.keywords.split(",").flatMap((e) => words(e))) : new Set();
          for (const term of bTerms) {
            if (ownTitle.has(term)) continue;
            const where = aTitle.has(term) ? "name or subtitle" : aKeywords.has(term) ? "keywords" : null;
            if (where) candidates.push({ b, a, term, where, code });
          }
        });
      });
    }
    // One report for each word and pair of locales: a keywords-to-keywords repeat is listed once, against the locale that can lose it.
    const reported = new Map();
    const pairOf = (c) => [c.b.locale, c.a.locale].map(normalizeLocaleTag).sort().join("\n");
    for (const c of candidates) {
      const removable = safeToRemove(c.b, c.a);
      const key = c.where === "keywords" ? `${pairOf(c)}\n${c.term}` : `${c.b.locale}\n${c.a.locale}\n${c.term}`;
      const current = reported.get(key);
      if (current && (current.removable || !removable)) {
        if (current.b === c.b) current.storefronts.add(c.code);
        continue;
      }
      reported.set(key, { ...c, removable, storefronts: new Set([c.code]) });
    }
    const groups = new Map();
    for (const r of reported.values()) {
      const key = `${r.b.locale}\n${r.a.locale}\n${r.removable}`;
      const group = groups.get(key) ?? { b: r.b, a: r.a, removable: r.removable, terms: new Map(), storefronts: new Set() };
      group.terms.set(r.term, r.where);
      for (const code of r.storefronts) group.storefronts.add(code);
      groups.set(key, group);
    }
    for (const { b, a, removable, terms, storefronts: shops } of groups.values()) {
      const list = [...terms.keys()];
      const shown = storefrontList(shops);
      if (removable) {
        findings.push({
          id: this.id, status: "warn", file: b.keywordsFile, snippet: b.keywords.slice(0, 120),
          message: `[${b.locale}] keywords repeat words that ${a.locale} already carries for the same storefront (${shown}): ${quote(list)}. That wastes ${list.reduce((n, t) => n + codePoints(t) + 1, 0)} characters. The App Store reads both locales for that storefront (community-observed, not published by Apple), and every storefront that indexes ${b.locale} also indexes ${a.locale}, so the words are not lost anywhere.`,
          fix: `Remove those words from the ${b.locale} keywords: ${a.locale} already gives them to the ${shown} storefront.`
        });
      } else {
        const others = storefrontsOf(b).filter((code) => !indexes(code, a));
        findings.push({
          id: this.id, status: "info", file: b.keywordsFile, snippet: b.keywords.slice(0, 120),
          message: `[${b.locale}] keywords repeat words that ${a.locale} carries for the ${shown} storefront: ${quote(list)}. This is information, not a fix: ${b.locale} is also indexed by ${others.length} storefront${others.length === 1 ? "" : "s"} that ${others.length === 1 ? "does" : "do"} not index ${a.locale} (${storefrontList(others.slice(0, MAX_TERMS_SHOWN))}${others.length > MAX_TERMS_SHOWN ? ", …" : ""}), where removing them would lose them. Which locales a storefront indexes is community-observed, not published by Apple.`,
          fix: `Repeated for the ${shown} storefront; keep it if you target the storefronts where only ${b.locale} applies.`
        });
      }
    }

    if (findings.some((f) => f.status !== "info")) return findings;
    return [...findings, { id: this.id, status: "pass", message: `Every keyword field is within ${KEYWORD_LIMIT} characters and ${KEYWORD_LIMIT} bytes, and free of repeated words, words from the app name or subtitle, and wasted spaces.` }];
  }
};
