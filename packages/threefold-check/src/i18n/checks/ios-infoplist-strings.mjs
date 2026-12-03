// CHK-IOS-003: InfoPlist.strings / InfoPlist.xcstrings permissions and app name localization
import { genericFallbackStatus, getLocaleCandidates, normalizeTargetLocale } from "../resolve-target.mjs";
import { isPrimaryManifest } from "../context.mjs";
import { catalogLocales, findLocale, isCatalog, matchCatalogLocale } from "../string-catalog.mjs";

// Every permission prompt key: NSCameraUsageDescription, NSPhotoLibraryUsageDescription, NSContactsUsageDescription...
const USAGE_KEY = /^NS[A-Za-z]+UsageDescription$/;
// The app's name under its icon. Not a permission: it is reported as the app name, and only when the project
// already localises it for some language.
const APP_NAME_KEY = "CFBundleDisplayName";

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The value of `"KEY" = "value";` in a .strings file, or null when the key has no entry.
function stringsValue(content, key) {
  const match = new RegExp(`(?:^|[\\s;])"?${escapeRegExp(key)}"?\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*;`).exec(content ?? "");
  return match ? match[1] : null;
}

/** The permission keys and the app-name key that a .strings file has an entry for, in any state. */
function stringsKeys(content) {
  const keys = new Set();
  for (const match of String(content ?? "").matchAll(/(?:^|[\s;])"?(NS[A-Za-z]+UsageDescription|CFBundleDisplayName)"?\s*=/g)) keys.add(match[1]);
  return keys;
}

const lprojOf = (file) => /(?:^|\/)([^/]+)\.lproj\//.exec(file)?.[1] ?? null;

const dirOf = (file) => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");

/**
 * The folder of the target that declares a permission: the folder of its Info.plist or InfoPlist file. Null when a build
 * setting declares it, because one project file serves every target. The app and each extension are separate targets with
 * their own InfoPlist.strings, so a permission is localised in its own target's file (BUG-502).
 */
function targetDir(declaredIn) {
  if (/\.(?:pbxproj|xcconfig)$/.test(declaredIn)) return null;
  const dir = dirOf(declaredIn);
  return /\.lproj$/.test(dir) ? dirOf(dir) : dir;
}

const under = (file, dir) => dir === "" || file.startsWith(`${dir}/`);
const expectedStrings = (dir, locale) => `${dir ? `${dir}/` : ""}${locale}.lproj/InfoPlist.strings`;

export const check = {
  id: "CHK-IOS-003",
  name: "iOS InfoPlist.strings Permission Strings",
  platform: "ios",
  severity: "blocker",
  verify: "static",
  source: "https://developer.apple.com/documentation/bundleresources/information_property_list",
  description: "Ensures user-facing privacy permission descriptions (NSCameraUsageDescription, NSPhotoLibraryUsageDescription, etc.) declared in Info.plist or the Xcode project are localized for target locales, and that the app name is localized where the project localizes it at all.",

  async run(ctx) {
    const infoPlistStrings = ctx.findFiles((f) => f.endsWith("InfoPlist.strings"));
    const infoPlistXcstrings = ctx.findFiles((f) => /(?:^|\/)InfoPlist\.xcstrings$/i.test(f));
    const infoPlists = ctx.findFiles((f) => isPrimaryManifest(f, "Info.plist"));
    // Build settings: a project that generates its Info.plist declares each prompt as INFOPLIST_KEY_<key>.
    const buildSettings = ctx.findFiles((f) => (f.endsWith("project.pbxproj") || f.endsWith(".xcconfig")) && !/(?:^|\/)(?:Pods|Carthage|node_modules)\//.test(f));

    if (infoPlistStrings.length === 0 && infoPlistXcstrings.length === 0 && infoPlists.length === 0 && buildSettings.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No iOS InfoPlist files detected." }];
    }

    const findings = [];

    /** @type {Map<string, string>} permission key -> the file that declares it */
    const declared = new Map();
    const declare = (key, file) => {
      if (USAGE_KEY.test(key) && !declared.has(key)) declared.set(key, file);
    };

    // 1. Where the prompts are declared.
    const catalogs = [];
    for (const file of infoPlistXcstrings) {
      const catalog = await ctx.readJson(file);
      if (!isCatalog(catalog)) continue;
      catalogs.push({ file, catalog, locales: catalogLocales(catalog) });
      for (const [key, entry] of Object.entries(catalog.strings)) if (entry?.shouldTranslate !== false) declare(key, file);
    }
    const stringsContent = new Map();
    for (const file of infoPlistStrings) {
      const content = (await ctx.readFile(file)) ?? "";
      stringsContent.set(file, content);
      for (const key of stringsKeys(content)) declare(key, file);
    }
    for (const file of infoPlists) {
      const content = await ctx.readFile(file);
      for (const match of String(content ?? "").matchAll(/<key>(NS[A-Za-z]+UsageDescription)<\/key>/g)) declare(match[1], file);
    }
    for (const file of buildSettings) {
      const content = await ctx.readFile(file);
      for (const match of String(content ?? "").matchAll(/\bINFOPLIST_KEY_(NS[A-Za-z]+UsageDescription)\s*=/g)) declare(match[1], file);
    }

    // A key the catalogue marks shouldTranslate:false is not translated on purpose, wherever else it is declared.
    for (const { catalog } of catalogs) {
      for (const [key, entry] of Object.entries(catalog.strings)) if (entry?.shouldTranslate === false) declared.delete(key);
    }

    // The app name counts only where the project already has it in a language file: an app that shows one name
    // everywhere has no gap, and one that localises it for twelve languages and not for two has.
    const appNameLocalised = [...stringsContent.values()].some((content) => stringsKeys(content).has(APP_NAME_KEY))
      || catalogs.some(({ catalog }) => APP_NAME_KEY in catalog.strings && catalog.strings[APP_NAME_KEY]?.shouldTranslate !== false);

    if (declared.size === 0 && !appNameLocalised) {
      return [{ id: this.id, status: "pass", message: "No sensitive permissions declared in Info.plist." }];
    }

    // 2. What a locale has: the keys with a value, over every InfoPlist file of that locale (the app and each
    // extension have their own).
    const lookup = (matched) => {
      const have = new Map(); // key -> { file, value }
      for (const file of matched.files) {
        const content = stringsContent.get(file);
        for (const key of [...declared.keys(), APP_NAME_KEY]) {
          const value = stringsValue(content, key);
          if (value !== null && (!have.has(key) || !have.get(key).value.trim())) have.set(key, { file, value });
        }
      }
      for (const { file, catalog, locales } of catalogs) {
        const locale = matched.catalogLocale && matchCatalogLocale(locales, matched.market)?.locale;
        if (!locale) continue;
        for (const key of [...declared.keys(), APP_NAME_KEY]) {
          const value = findLocale(catalog.strings[key]?.localizations, locale)?.stringUnit?.value;
          if (typeof value === "string" && (!have.has(key) || !have.get(key).value.trim())) have.set(key, { file, value });
        }
      }
      return have;
    };

    const declaredText = (key) => `declared in ${declared.get(key)}`;

    if (ctx.markets.length > 0) {
      for (const market of ctx.markets) {
        const candidates = getLocaleCandidates(market);
        const lang = normalizeTargetLocale(market).toLowerCase().split("-")[0];

        let matchedLocale = null;
        let files = [];
        for (const c of candidates) {
          files = infoPlistStrings.filter((f) => lprojOf(f)?.toLowerCase() === c.toLowerCase());
          if (files.length) {
            matchedLocale = c;
            break;
          }
        }
        const inCatalog = catalogs.some(({ locales }) => matchCatalogLocale(locales, market));
        if (!matchedLocale && inCatalog) matchedLocale = catalogs.map(({ locales }) => matchCatalogLocale(locales, market)).find(Boolean).locale;

        if (!matchedLocale) {
          const keys = [...declared.keys()];
          if (keys.length > 0) {
            const home = targetDir(declared.get(keys[0]));
            findings.push({
              id: this.id,
              status: "fail",
              file: home === null ? catalogs[0]?.file ?? `${lang}.lproj/InfoPlist.strings` : expectedStrings(home, lang),
              message: `no ${lang} InfoPlist.strings found for market ${market}; expected ${candidates.map((c) => `${c}.lproj/InfoPlist.strings`).join(" or ")}, to localize declared permissions: ${keys.join(", ")}.`,
              fix: `Create ${lang}.lproj/InfoPlist.strings (or add ${lang} to InfoPlist.xcstrings) and localize permissions.`
            });
          }
          if (appNameLocalised) {
            findings.push({
              id: this.id,
              status: "warn",
              file: `${lang}.lproj/InfoPlist.strings`,
              message: `App name (${APP_NAME_KEY}) is localized for other languages but has no ${lang} InfoPlist.strings entry for market ${market}.`,
              fix: `Add "${APP_NAME_KEY}" to ${lang}.lproj/InfoPlist.strings, or leave it out on purpose if the name stays the same.`
            });
          }
          continue;
        }

        if (files.length > 0 && matchedLocale.toLowerCase() === lang && String(market).includes("-")) {
          const status = genericFallbackStatus(market);
          findings.push({
            id: this.id,
            status,
            file: files[0],
            message: `Target market '${market}' resolved to generic '${matchedLocale}' InfoPlist.strings (${files[0]}); ${status === "warn" ? "consider regional permissions copy" : "the region shares this copy, so this is a note, not a gap"}.`
          });
        }

        const have = lookup({ files, catalogLocale: inCatalog, market });
        // The file to edit for a key is the one in the target that declares it. When that target has none for this
        // language yet, the path to create is named, not another target's file.
        const anchor = files[0] ?? catalogs[0]?.file;
        const anchorFor = (key) => {
          const home = targetDir(declared.get(key));
          if (home === null) return { path: files[0] ?? catalogs[0]?.file, exists: true };
          const own = files.find((f) => under(f, home)) ?? catalogs.find(({ file }) => under(file, home))?.file;
          return own ? { path: own, exists: true } : { path: expectedStrings(home, matchedLocale), exists: false };
        };
        for (const key of declared.keys()) {
          const entry = have.get(key);
          if (entry && entry.value.trim()) continue;
          const { path, exists } = anchorFor(key);
          findings.push({
            id: this.id,
            status: "fail",
            file: entry?.file ?? path,
            snippet: `"${key}" = "..."`,
            message: entry
              ? `Permission string "${key}" is empty in ${entry.file}.`
              : exists
                ? `Permission string "${key}" is missing in ${path} for market ${market} (${declaredText(key)}).`
                : `Permission string "${key}" is missing for market ${market}: ${path} does not exist (${declaredText(key)}).`,
            fix: exists ? `Add localized description for "${key}" in ${entry?.file ?? path}.` : `Create ${path} with a localized description for "${key}".`
          });
        }
        if (appNameLocalised && !have.get(APP_NAME_KEY)?.value.trim()) {
          findings.push({
            id: this.id,
            status: "warn",
            file: anchor,
            message: `App name (${APP_NAME_KEY}) is localized for other languages but has no entry for market ${market} in ${anchor}.`,
            fix: `Add "${APP_NAME_KEY}" to ${anchor}, or leave it out on purpose if the name stays the same.`
          });
        }
      }
    } else {
      const locales = new Set(infoPlistStrings.map(lprojOf).filter((l) => l && l.toLowerCase() !== "en" && l !== "Base"));
      for (const locale of locales) {
        const files = infoPlistStrings.filter((f) => lprojOf(f) === locale);
        const have = lookup({ files, catalogLocale: false, market: locale });
        for (const key of declared.keys()) {
          const entry = have.get(key);
          if (entry && entry.value.trim()) continue;
          findings.push({
            id: this.id,
            status: "fail",
            file: entry?.file ?? files[0],
            snippet: `"${key}" = "..."`,
            message: entry ? `Permission string "${key}" is empty in ${entry.file}.` : `Permission string "${key}" is missing in ${files[0]}.`,
            fix: `Add localized description for "${key}" in ${files[0]}.`
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All declared iOS permissions are localized across target locales." }];
  }
};
