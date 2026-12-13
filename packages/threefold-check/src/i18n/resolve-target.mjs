// Target market resource and variant resolution
// Maps target markets (e.g. es-MX, es-AR, de-DE) to platform resource layouts,
// applying fallback chains (es-MX -> es-419 -> es) and warning when generic variants are used.

// BUG-078: Android resource folders use the language codes that java.util.Locale kept after ISO 639
// replaced them: `values-iw` is Hebrew, `values-in` Indonesian and `values-ji` Yiddish. Android reads
// both spellings (https://developer.android.com/reference/java/util/Locale, "Legacy language codes").
const LEGACY_LANGUAGE_CODES = { iw: "he", in: "id", ji: "yi" };
const LEGACY_OF = Object.fromEntries(Object.entries(LEGACY_LANGUAGE_CODES).map(([legacy, modern]) => [modern, legacy]));

/** The ISO 639 code of a language code that may be a legacy one: "iw" gives "he". Lower case. */
export function modernLanguage(code) {
  const lower = String(code).toLowerCase();
  return LEGACY_LANGUAGE_CODES[lower] ?? lower;
}

// Unambiguous market/country codes mapped to their primary BCP-47 locale tag when callers pass
// country codes like --markets de,es,jp,br,kr,mx (matching threefold's market codes). Codes that
// collide with an ISO 639-1 language code used directly (such as `ar` for Arabic) are kept as-is.
const MARKET_TO_LOCALE = {
  jp: "ja-JP",
  kr: "ko-KR",
  br: "pt-BR",
  mx: "es-MX",
  gb: "en-GB",
  uk: "en-GB",
  us: "en-US",
  au: "en-AU",
  ca: "en-CA",
  "ca-fr": "fr-CA",
  cn: "zh-Hans",
  tw: "zh-TW",
  hk: "zh-HK",
  at: "de-AT",
  ch: "de-CH",
  cl: "es-CL",
  co: "es-CO",
  pe: "es-PE",
  sa: "ar-SA",
  ae: "ar-AE",
  eg: "ar-EG",
  in: "en-IN",
  ph: "en-PH",
  se: "sv-SE",
  dk: "da-DK",
  no: "nb-NO",
  cz: "cs-CZ",
  gr: "el-GR",
  il: "he-IL",
  vn: "vi-VN",
  ua: "uk-UA",
  my: "ms-MY",
  // Wave-4 chart-lite country codes that do not collide with ISO 639-1 language codes.
  nz: "en-NZ",
  ec: "es-EC",
  uy: "es-UY",
  do: "es-DO",
  gt: "es-GT",
  qa: "ar-QA",
  jo: "ar-JO",
  ma: "ar-MA",
  ke: "en-KE",
  gh: "en-GH",
  pk: "en-PK",
  iq: "ar-IQ",
  lk: "si-LK",
  kz: "kk-KZ",
  rs: "sr-RS",
  al: "sq-AL",
  md: "ro-MD",
  ge: "ka-GE",
  py: "es-PY",
  hn: "es-HN",
  ni: "es-NI",
  jm: "en-JM",
  mu: "en-MU",
  tz: "sw-TZ",
  // Wave-5 chart-lite country codes that do not collide with ISO 639-1 language codes (`cn` is above).
  bd: "bn-BD",
  np: "ne-NP",
  kh: "km-KH",
  mm: "my-MM",
  mv: "en-MV",
  bt: "en-BT",
  tj: "tg-TJ",
  tm: "tk-TM",
  pg: "en-PG",
  sb: "en-SB",
  vu: "en-VU",
  fm: "en-FM",
  pw: "en-PW",
  ly: "ar-LY",
  ye: "ar-YE",
  me: "sr-ME",
  xk: "sq-XK",
  pr: "es-PR",
  bb: "en-BB",
  bz: "en-BZ",
  ag: "en-AG",
  ai: "en-AI",
  dm: "en-DM",
  gy: "en-GY",
  lc: "en-LC",
  tc: "en-TC",
  vc: "en-VC",
  vg: "en-VG",
  ao: "pt-AO",
  bj: "fr-BJ",
  bw: "en-BW",
  bf: "fr-BF",
  cm: "fr-CM",
  td: "fr-TD",
  cg: "fr-CG",
  cd: "fr-CD",
  ci: "fr-CI",
  sz: "en-SZ",
  gm: "en-GM",
  gw: "pt-GW",
  lr: "en-LR",
  mw: "en-MW",
  mz: "pt-MZ",
  zm: "en-ZM",
  zw: "en-ZW",
  // Wave-5 commercial sub-country language-market splits (`cc-ll` -> BCP-47 `ll-CC`, modeled on `ca-fr` -> `fr-CA`).
  "us-es": "es-US",
  "be-fr": "fr-BE",
  "ch-fr": "fr-CH",
  "ch-it": "it-CH",
  "es-ca": "ca-ES",
  "fi-sv": "sv-FI",
  "lu-de": "de-LU",
  "in-hi": "hi-IN",
  "ae-en": "en-AE",
  "sa-en": "en-SA",
  "qa-en": "en-QA",
  "il-en": "en-IL",
  "il-ar": "ar-IL",
  "sg-zh": "zh-SG",
  "my-en": "en-MY",
  "my-zh": "zh-MY",
  "hk-en": "en-HK",
  "ph-tl": "tl-PH",
  "id-en": "en-ID",
  "vn-en": "en-VN",
  "th-en": "en-TH",
  "ma-fr": "fr-MA",
  "dz-fr": "fr-DZ",
  "tn-fr": "fr-TN",
  "kz-ru": "ru-KZ",
  "ua-ru": "ru-UA",
  "za-af": "af-ZA",
};

/** Normalize a market code or locale tag to a BCP-47 locale tag: "jp" -> "ja-JP", "br" -> "pt-BR". */
export function normalizeTargetLocale(market) {
  if (!market) return "";
  const raw = String(market).trim().replace(/_/g, "-");
  return MARKET_TO_LOCALE[raw.toLowerCase()] ?? raw;
}

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const LOCALE_TAG = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-[a-z0-9]{5,8}|-\d[a-z0-9]{3})*$/i;

/** Detect country-as-language tags like "sa-SA" (Saudi Arabia written as Sanskrit) or "br-BR" (Brazil as Breton). */
export function isCountryAsLanguageTag(market) {
  const m = /^([a-z]{2})-([a-z]{2})$/i.exec(String(market ?? "").trim().replace(/_/g, "-"));
  if (!m) return false;
  const [lang, region] = [m[1].toLowerCase(), m[2].toLowerCase()];
  if (lang !== region) return false;
  const mapped = MARKET_TO_LOCALE[region];
  return Boolean((mapped && !mapped.toLowerCase().startsWith(`${lang}-`)) || lang === "ae");
}

function suggestedLocaleForCountryTag(market) {
  const m = /^([a-z]{2})-([a-z]{2})$/i.exec(String(market ?? "").trim().replace(/_/g, "-"));
  if (!m) return null;
  const region = m[2].toLowerCase();
  if (region === "ae") return "ar-AE";
  return MARKET_TO_LOCALE[region] ?? null;
}

/** Whether a market is a BCP 47 tag with a language the runtime's CLDR data knows: "de-DE", "es-419", "zh-Hant", or a market code such as "jp". */
export function isKnownMarket(market) {
  if (isCountryAsLanguageTag(market)) return false;
  const tag = normalizeTargetLocale(market);
  const match = LOCALE_TAG.exec(tag);
  if (!match) return false;
  try {
    return Boolean(LANGUAGE_NAMES.of(match[1]));
  } catch {
    return false;
  }
}

const NAME_TO_LOCALE = {
  japan: "ja-JP", japanese: "ja-JP",
  germany: "de-DE", german: "de-DE", deutschland: "de-DE",
  france: "fr-FR", french: "fr-FR",
  spain: "es-ES", spanish: "es-ES", espana: "es-ES",
  mexico: "es-MX", mexican: "es-MX",
  argentina: "es-AR",
  colombia: "es-CO",
  chile: "es-CL",
  brazil: "pt-BR", brasil: "pt-BR", portuguese: "pt-BR",
  portugal: "pt-PT",
  korea: "ko-KR", "south korea": "ko-KR", korean: "ko-KR",
  italy: "it-IT", italian: "it-IT",
  netherlands: "nl-NL", holland: "nl-NL", dutch: "nl-NL",
  poland: "pl-PL", polish: "pl-PL",
  sweden: "sv-SE", swedish: "sv-SE",
  denmark: "da-DK", danish: "da-DK",
  norway: "nb-NO", norwegian: "nb-NO",
  finland: "fi-FI", finnish: "fi-FI",
  turkey: "tr-TR", turkiye: "tr-TR", turkish: "tr-TR",
  "saudi arabia": "ar-SA", saudi: "ar-SA", arabic: "ar-SA",
  uae: "ar-AE", "united arab emirates": "ar-AE", emirates: "ar-AE",
  egypt: "ar-EG",
  israel: "he-IL", hebrew: "he-IL",
  china: "zh-Hans", chinese: "zh-Hans",
  taiwan: "zh-TW",
  "hong kong": "zh-HK",
  indonesia: "id-ID", indonesian: "id-ID",
  thailand: "th-TH", thai: "th-TH",
  vietnam: "vi-VN", vietnamese: "vi-VN",
  india: "en-IN", hindi: "hi-IN",
  philippines: "en-PH",
  "united kingdom": "en-GB", britain: "en-GB", england: "en-GB",
  "united states": "en-US", usa: "en-US", america: "en-US",
  australia: "en-AU",
  canada: "en-CA", quebec: "fr-CA",
  austria: "de-AT",
  switzerland: "de-CH",
  czechia: "cs-CZ", "czech republic": "cs-CZ", czech: "cs-CZ",
  greece: "el-GR", greek: "el-GR",
  ukraine: "uk-UA", ukrainian: "uk-UA",
  russia: "ru-RU", russian: "ru-RU",
};

function suggestedLocaleForName(market) {
  const key = String(market ?? "").trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return NAME_TO_LOCALE[key] ?? null;
}

/** The first market that is not a known locale tag, or null. The message every command prints for it. */
export function unknownMarketMessage(markets) {
  const bad = markets.find((market) => !isKnownMarket(market));
  if (bad === undefined) return null;
  const suggestion = (isCountryAsLanguageTag(bad) ? suggestedLocaleForCountryTag(bad) : null) ?? suggestedLocaleForName(bad);
  return suggestion
    ? `"${bad}" is not a market. Did you mean "${suggestion}"? Use a locale tag such as es-MX, de-DE or ja-JP.`
    : `"${bad}" is not a market. Use a locale tag such as es-MX, de-DE or ja-JP.`;
}

// Languages whose regions write differently enough that a file for the bare language does not serve every
// region. The region the bare file is written for is listed as the default; any other region still needs its own copy.
const REGIONAL_LANGUAGES = { es: "ES", pt: "PT", fr: "FR", en: "US", zh: "CN", ar: "SA" };

/**
 * How to report a market served by a file for its bare language ("de-DE" served by "de"). Most regions
 * share the language's copy, so that is a note ("info"). Only when the region changes the language
 * materially (es-MX, pt-BR, en-GB, fr-CA, zh-Hant) is it a "warn". Another country's copy (`matched`
 * "es-rMX" or "es-419" serving es-ES) is always a "warn".
 */
export function genericFallbackStatus(market, matched = null) {
  if (isSiblingFallback(market, matched)) return "warn";
  const parts = normalizeTargetLocale(market).split("-");
  const lang = parts[0].toLowerCase();
  const home = REGIONAL_LANGUAGES[lang];
  if (!home) return "info";
  const subtag = (parts[1] ?? "").toUpperCase();
  return subtag === home || (lang === "zh" && subtag === "HANS") ? "info" : "warn";
}

/** Whether a JSON file path looks like an actual locale translation dictionary, not metadata like locales.json or tokenizer.json. */
export function isWebLocaleJsonFile(file) {
  if (!/\.json$/i.test(file)) return false;
  if (!(file.includes("locale") || file.includes("i18n") || file.includes("message") || /(?:^|\/)langs?\//i.test(file))) return false;
  const parts = file.split("/");
  const name = parts[parts.length - 1].toLowerCase();
  if (["package.json", "package-lock.json", "tsconfig.json", "check-status.json", "locales.json", "languages.json", "manifest.json", "tokenizer.json"].includes(name)) {
    return false;
  }
  const hasLocaleName = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}|_(?:[a-z]{2}|\d{3}|[a-z]{4}))*(?:\.default)?\.json$/i.test(name);
  const hasLocaleDir = parts.slice(0, -1).some((seg) => /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/.test(seg));
  return hasLocaleName || hasLocaleDir;
}

/**
 * Which dictionaries hold the same keys in different locales. Flat layout: "locales/de.json" is
 * { group: "locales", locale: "de" }. Folder layout (react-i18next, next-intl): "public/locales/de/common.json"
 * has locale "de", and its group is the path with the locale folder replaced by an asterisk. A folder counts
 * only when it names a known language, so "ui/" or "db/" do not. Null for any other file.
 */
export function localeJsonGroup(file) {
  const parts = file.split("/");
  const named = /^([a-z]{2}(?:-[A-Za-z0-9]+|_(?:[A-Za-z]{2}|\d{3}|[A-Za-z]{4}))*)(?:\.default)?\.json$/i.exec(parts.at(-1));
  if (named) return { group: parts.slice(0, -1).join("/"), locale: named[1] };
  const idx = parts.slice(0, -1).findLastIndex((seg) => /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/.test(seg) && Boolean(LANGUAGE_NAMES.of(seg.slice(0, 2))));
  if (idx < 0) return null;
  return { group: [...parts.slice(0, idx), "*", ...parts.slice(idx + 1)].join("/"), locale: parts[idx] };
}

/** Prefer the bare English dictionary, then the configured base or another tag of its language. */
export function baseJsonLocale(locales, baseLocale) {
  const base = String(baseLocale || "en").toLowerCase().replaceAll("_", "-");
  const language = base.split("-")[0];
  let exact;
  let regional;
  for (const locale of locales.keys()) {
    const tag = locale.toLowerCase();
    if (tag === "en") return locale;
    if (tag === base) exact = locale;
    if ((tag === language || tag.startsWith(`${language}-`)) && (!regional || tag < regional.toLowerCase())) {
      regional = locale;
    }
  }
  return exact ?? regional;
}

// CLDR's parent of every Latin American Spanish locale is es-419. A Spanish market served by es-419 outside
// these regions, or by Mexican copy outside Mexico, gets another country's copy: Android 7+ shows it, so
// the market is covered, but it is reported as a fallback.
const LATIN_AMERICAN_SPANISH = new Set(["419", "AR", "BO", "CL", "CO", "CR", "CU", "DO", "EC", "GT", "HN", "MX", "NI", "PA", "PE", "PR", "PY", "SV", "US", "UY", "VE"]);

/** Whether a matched candidate is another country's Spanish ("es-rMX" serving es-AR, "es-419" serving es-ES). */
function isSiblingFallback(market, candidate) {
  if (!candidate) return false;
  const tag = String(candidate)
    .toLowerCase()
    .replace(/^values-/, "")
    .replace(/^b\+([a-z]{2,3})\+([a-z0-9]+)$/, "$1-$2")
    .replace(/-r([a-z]{2})$/, "-$1");
  const [lang, region = ""] = normalizeTargetLocale(market).toLowerCase().split("-");
  if (lang !== "es") return false;
  if (tag === "es-419") return !LATIN_AMERICAN_SPANISH.has(region.toUpperCase());
  return tag === "es-mx" && region !== "mx";
}

// The script a Chinese region writes: a catalogue holds "zh-Hant" for Taiwan, Hong Kong and Macao, "zh-Hans" for the mainland, Singapore and Malaysia.
const CHINESE_SCRIPT = { TW: "Hant", HK: "Hant", MO: "Hant", CN: "Hans", SG: "Hans", MY: "Hans" };

/**
 * Return ordered candidate locale tags for a target market: its own tag, the script variant of a Chinese region, the
 * regional Spanish, then the bare language. The one list every reader of a catalogue or a resource folder uses.
 * e.g. "es-MX" -> ["es-MX", "es-mx", "es-419", "es"], "jp" -> ["ja-JP", "ja-jp", "ja"], "zh-TW" -> ["zh-TW", "zh-tw", "zh-Hant", "zh"].
 */
export function getLocaleCandidates(market) {
  if (!market) return [];
  const normalized = normalizeTargetLocale(market);
  const parts = normalized.split("-");
  const lang = parts[0].toLowerCase();
  const rest = parts.slice(1).join("-");
  const region = parts[1] ? (parts[1].length === 2 ? parts[1].toUpperCase() : parts[1]) : null;

  const candidates = [];
  if (region) {
    const tag = `${lang}-${rest.length === 2 ? rest.toUpperCase() : rest}`;
    candidates.push(tag);
    candidates.push(tag.toLowerCase());
    if (lang === "es") {
      candidates.push("es-419");
      candidates.push(`es-r${region}`); // Android resource qualifier alias
      candidates.push("es-rMX");
      candidates.push("b+es+419"); // Android BCP 47
    } else if (lang === "pt" && region === "BR") {
      candidates.push("pt-rBR");
    } else if (lang === "zh" && CHINESE_SCRIPT[region]) {
      candidates.push(`zh-${CHINESE_SCRIPT[region]}`);
    }
  }
  candidates.push(lang);

  return Array.from(new Set(candidates));
}

function baseFlatJsonFile(jsonFiles, baseLocale = "en") {
  const base = String(baseLocale || "en").toLowerCase().replaceAll("_", "-");
  const baseUnder = base.replaceAll("-", "_");
  const baseLang = base.split("-")[0];
  const flatCandidates = [
    `${base}.json`,
    `${baseUnder}.json`,
    `${base}.default.json`,
    `${baseUnder}.default.json`,
    ...(baseLang !== base ? [`${baseLang}.json`, `${baseLang}.default.json`] : []),
    "en.json",
    "en.default.json",
  ];
  for (const candidate of flatCandidates) {
    const match = jsonFiles.find((f) => f.split("/").pop().toLowerCase() === candidate);
    if (match) return match;
  }
  return null;
}

/**
 * Locate the base-locale dictionary file across flat (`en.json`, Shopify `en.default.json`) and folder (`/<locale>/`) layouts.
 */
export function findBaseWebJsonFile(jsonFiles, baseLocale = "en") {
  const flat = baseFlatJsonFile(jsonFiles, baseLocale);
  if (flat) return flat;
  const base = String(baseLocale || "en").toLowerCase().replaceAll("_", "-");
  const baseUnder = base.replaceAll("-", "_");
  const baseLang = base.split("-")[0];
  for (const seg of [...new Set([base, baseUnder, baseLang, "en"])]) {
    const match = jsonFiles.find((f) => f.toLowerCase().includes(`/${seg}/`));
    if (match) return match;
  }
  return null;
}

/**
 * Resolve web JSON resource file for a target market given the detected project layout.
 */
export function resolveWebJsonTarget(ctx, market) {
  if (isCountryAsLanguageTag(market)) return { found: false, expectedPaths: [] };
  const jsonFiles = ctx.findFiles(isWebLocaleJsonFile);

  if (jsonFiles.length === 0) return null;

  // Detect base layout
  // 1. Flat layout: e.g. src/locales/en.json, locales/en.default.json (Shopify), messages/en.json or langs/en.json
  const baseLocale = ctx.baseLocale || "en";
  const flatBase = baseFlatJsonFile(jsonFiles, baseLocale);

  const normalized = normalizeTargetLocale(market);
  const candidates = getLocaleCandidates(market);
  const lang = normalized.toLowerCase().split("-")[0];
  const explicitRegion = String(market).includes("-");

  if (flatBase) {
    const dir = flatBase.split("/").slice(0, -1).join("/");
    const expectedPaths = candidates.map((c) => (dir ? `${dir}/${c}.json` : `${c}.json`));

    for (const c of candidates) {
      const dashBase = c.toLowerCase();
      const underBase = dashBase.replace(/-/g, "_");
      const dashName = `${dashBase}.json`;
      const underName = `${underBase}.json`;
      const dashDefault = `${dashBase}.default.json`;
      const underDefault = `${underBase}.default.json`;
      const matchFile = jsonFiles.find((f) => {
        const parts = f.split("/");
        const fname = parts.pop();
        const fdir = parts.join("/");
        const lower = fname.toLowerCase();
        return fdir === dir && (lower === dashName || lower === underName || lower === dashDefault || lower === underDefault);
      });

      if (matchFile) {
        const isGeneric = (c.toLowerCase() === lang && explicitRegion && normalized.toLowerCase() !== `${lang}-${lang}`) || isSiblingFallback(market, c);
        return {
          found: true,
          file: matchFile,
          matchedLocale: c,
          isGenericFallback: isGeneric,
          expectedPaths
        };
      }
    }

    return {
      found: false,
      expectedPaths,
      baseFile: flatBase,
      baseDir: dir
    };
  }

  // 2. Folder layout: e.g. public/locales/en/common.json
  const folderBase = jsonFiles.find((f) => f.includes(`/${baseLocale}/`) || f.includes("/en/"));
  if (folderBase) {
    const parts = folderBase.split("/");
    const locIdx = parts.findIndex((p) => p === baseLocale || p === "en");
    const prefix = parts.slice(0, locIdx).join("/");
    const suffix = parts.slice(locIdx + 1).join("/");

    const expectedPaths = candidates.map((c) => `${prefix}/${c}/${suffix}`);

    for (const c of candidates) {
      const matchFile = jsonFiles.find((f) => f.includes(`/${c}/`) || f.includes(`/${c.toLowerCase()}/`));
      if (matchFile) {
        const isGeneric = (c.toLowerCase() === lang && explicitRegion) || isSiblingFallback(market, c);
        return {
          found: true,
          file: matchFile,
          matchedLocale: c,
          isGenericFallback: isGeneric,
          expectedPaths
        };
      }
    }

    return {
      found: false,
      expectedPaths,
      baseFile: folderBase,
      baseDir: prefix
    };
  }

  return null;
}

/**
 * Resolve Android strings.xml for a target market.
 */
export function resolveAndroidTarget(ctx, market) {
  const stringFiles = ctx.findFiles((f) => f.endsWith("strings.xml") && !f.includes("/build/") && !f.includes("/.gradle/"));
  const isBaseValues = (f) => /\/values\/[^/]*strings\.xml$/i.test(`/${f}`);
  const baseFile =
    stringFiles.find((f) => (f.includes("/src/main/") || f.includes("main/res")) && isBaseValues(f)) ||
    stringFiles.find((f) => !f.includes("/debug/") && !f.includes("/test/") && isBaseValues(f)) ||
    stringFiles.find(isBaseValues);
  if (!baseFile) return null;
  if (isCountryAsLanguageTag(market)) return { found: false, expectedDirs: [], baseFile };

  const normalized = normalizeTargetLocale(market);
  const lang = modernLanguage(normalized.split("-")[0]);
  const legacy = LEGACY_OF[lang]; // BUG-078
  const region = normalized.includes("-") ? normalized.split("-")[1] : null;
  const explicitRegion = String(market).includes("-");

  // Expected Android folder qualifiers (supports both legacy values-ll-rRR and BCP-47 values-b+ll+RR).
  const expectedDirs = [];
  if (region) {
    if (region.length === 2) {
      const upper = region.toUpperCase();
      expectedDirs.push(`values-${lang}-r${upper}`);
      expectedDirs.push(`values-b+${lang}+${upper}`);
      if (legacy) expectedDirs.push(`values-${legacy}-r${upper}`);
    } else {
      expectedDirs.push(`values-b+${lang}+${region}`);
    }
    if (lang === "es") {
      expectedDirs.push("values-b+es+419");
      expectedDirs.push("values-es-rMX");
    }
  }
  expectedDirs.push(`values-${lang}`);
  if (legacy) expectedDirs.push(`values-${legacy}`);

  const resDirOf = (f) => {
    const idx = f.lastIndexOf("/res/");
    return idx !== -1 ? f.slice(0, idx + 4) : f.startsWith("res/") ? "res" : f.split("/").slice(0, -2).join("/");
  };

  for (const expDir of expectedDirs) {
    const dirRe = new RegExp(`/${expDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^/]*strings\\.xml$`, "i");
    const match =
      stringFiles.find((f) => (f.includes("/src/main/") || f.includes("main/res")) && dirRe.test(`/${f}`)) ||
      stringFiles.find((f) => !f.includes("/debug/") && !f.includes("/test/") && dirRe.test(`/${f}`)) ||
      stringFiles.find((f) => dirRe.test(`/${f}`));
    if (match) {
      const matchRoot = resDirOf(match);
      const files = stringFiles.filter((f) => resDirOf(f) === matchRoot && dirRe.test(`/${f}`));
      const isGeneric = ((expDir === `values-${lang}` || expDir === `values-${legacy}`) && explicitRegion) || isSiblingFallback(market, expDir);
      return {
        found: true,
        file: match,
        files,
        matchedQualifier: expDir,
        isGenericFallback: isGeneric,
        expectedDirs
      };
    }
  }

  // Android's default res/values/ directory holds the base language (typically en).
  const baseLang = modernLanguage((ctx.baseLocale || "en").split("-")[0]);
  if (lang === baseLang) {
    const baseRoot = resDirOf(baseFile);
    const files = stringFiles.filter((f) => resDirOf(f) === baseRoot && isBaseValues(f));
    return {
      found: true,
      file: baseFile,
      files,
      matchedQualifier: "values",
      isBaseDefault: true,
      isGenericFallback: normalized.includes("-") && genericFallbackStatus(market, "values") === "warn",
      expectedDirs
    };
  }

  return {
    found: false,
    expectedDirs,
    baseFile
  };
}

/**
 * Resolve iOS String Catalog (.xcstrings) or .lproj bundle for a target market.
 */
export async function resolveIosTarget(ctx, market) {
  const xcstringsFiles = ctx.findFiles((f) => f.endsWith(".xcstrings"));
  const lprojFiles = ctx.findFiles((f) => f.includes(".lproj/"));
  const normalized = normalizeTargetLocale(market);
  const candidates = getLocaleCandidates(market);
  const lang = normalized.toLowerCase().split("-")[0];
  const explicitRegion = String(market).includes("-");

  if (xcstringsFiles.length > 0) {
    const catalogFile = xcstringsFiles.find((f) => /Localizable\.xcstrings$/i.test(f)) ?? xcstringsFiles[0];
    const data = await ctx.readJson(catalogFile);
    if (data?.strings) {
      // Collect present localizations
      const presentLocales = new Set();
      for (const entry of Object.values(data.strings)) {
        if (entry.localizations) {
          for (const loc of Object.keys(entry.localizations)) presentLocales.add(loc);
        }
      }

      for (const c of candidates) {
        if (presentLocales.has(c) || presentLocales.has(c.toLowerCase())) {
          return {
            found: true,
            type: "xcstrings",
            file: catalogFile,
            matchedLocale: c,
            isGenericFallback: (c.toLowerCase() === lang && explicitRegion) || isSiblingFallback(market, c)
          };
        }
      }

      return {
        found: false,
        type: "xcstrings",
        file: catalogFile,
        candidates
      };
    }
  }

  if (lprojFiles.length > 0) {
    for (const c of candidates) {
      const folder = new RegExp(`(?:^|/)${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.lproj/`, "i");
      const match = lprojFiles.find((f) => folder.test(f));
      if (match) {
        return {
          found: true,
          type: "lproj",
          file: match,
          matchedLocale: c,
          isGenericFallback: (c.toLowerCase() === lang && explicitRegion) || isSiblingFallback(market, c)
        };
      }
    }

    return {
      found: false,
      type: "lproj",
      candidates
    };
  }

  return null;
}

/**
 * Resolve Flutter .arb resource file for a target market.
 */
export function resolveFlutterTarget(ctx, market) {
  const arbFiles = ctx.findFiles((f) => f.endsWith(".arb"));
  if (arbFiles.length === 0) return null;

  const normalized = normalizeTargetLocale(market);
  const candidates = getLocaleCandidates(market);
  const lang = normalized.toLowerCase().split("-")[0];
  const explicitRegion = String(market).includes("-");

  for (const c of candidates) {
    const dashLower = c.toLowerCase();
    const underLower = dashLower.replace(/-/g, "_");
    const match = arbFiles.find((f) => {
      const fname = f.split("/").pop().toLowerCase();
      return fname === `app_${dashLower}.arb` ||
             fname === `intl_${dashLower}.arb` ||
             fname === `app_${underLower}.arb` ||
             fname === `intl_${underLower}.arb` ||
             fname.includes(`_${dashLower}.arb`) ||
             fname.includes(`_${underLower}.arb`);
    });

    if (match) {
      return {
        found: true,
        file: match,
        matchedLocale: c,
        isGenericFallback: (c.toLowerCase() === lang && explicitRegion) || isSiblingFallback(market, c)
      };
    }
  }

  return {
    found: false,
    arbFiles,
    candidates
  };
}

/**
 * A locale as it is written in a file name, a folder or a resource qualifier, as one lower-case BCP 47 tag:
 * "pt_BR", "values-pt-rBR", "b+es+419" and "pt-br" all read as "pt-br".
 */
export function normalizeLocaleTag(raw) {
  const tag = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^values-/, "")
    .replace(/^b\+/, "")
    .replace(/[+_]/g, "-")
    .replace(/^([a-z]{2,3})-r([a-z]{2})$/, "$1-$2");
  const [language, ...rest] = tag.split("-");
  return [modernLanguage(language), ...rest].join("-");
}

/**
 * Whether a locale belongs to the request: always when no market was asked for, otherwise when it is one of the
 * tags that serves a market (es-MX, es-419 and es serve market es-MX; fr-CA does not serve fr-FR). Every check
 * that reads the files of many locales asks this, so a run for three markets reports on three markets.
 * @param {string[]} markets - ctx.markets
 * @param {string} locale - the tag of a file or folder
 */
export function localeInScope(markets, locale) {
  if (!markets?.length) return true;
  const tag = normalizeLocaleTag(locale);
  return markets.some((market) => getLocaleCandidates(market).some((candidate) => normalizeLocaleTag(candidate) === tag));
}

/** The locale an ARB file is for: "app_de.arb", "intl_pt_BR.arb" and "de.arb" give "de" and "pt_BR". Null when the name holds none. */
export function arbFileLocale(file) {
  const parts = String(file).split("/").at(-1).replace(/\.arb$/i, "").split(/[_-]/);
  const isLanguage = (p) => /^[a-z]{2,3}$/.test(p ?? "");
  const isSubtag = (p) => /^(?:[A-Z]{2}|\d{3}|[A-Z][a-z]{3})$/.test(p ?? "");
  if (isSubtag(parts.at(-1)) && isSubtag(parts.at(-2)) && isLanguage(parts.at(-3))) return parts.slice(-3).join("_");
  if (isSubtag(parts.at(-1)) && isLanguage(parts.at(-2))) return parts.slice(-2).join("_");
  return isLanguage(parts.at(-1)) ? parts.at(-1) : null;
}
