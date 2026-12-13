// CHK-AND-002: Android MissingTranslation check
import { genericFallbackStatus, resolveAndroidTarget } from "../resolve-target.mjs";

const EXCLUDED_ANDROID_PATHS = /\/(?:debug|test|tests|androidTest|unitTest|benchmark|benchmarks|fixtures|build|\.gradle)\//i;
const LOCALE_QUALIFIER_RE = /^values-(?:[a-z]{2}(?:-r[A-Z]{2})?|b\+[a-z]{2,3}(?:\+[a-zA-Z0-9]+)*)$/;
const IGNORES_MISSING_TRANSLATION_RE = /\btools:ignore\s*=\s*["'][^"']*(?:\bMissingTranslation\b|\ball\b)[^"']*["']/i;
const PRINTF_TOKEN_RE = /%(?:[0-9]+\$)?[-+# 0']*(?:[0-9]+|\*)?(?:\.(?:[0-9]+|\*))?(?:hh|h|ll|l|L|z|j|t|q)?[@a-zA-Z%]/g;

function isNonTranslatableValue(val) {
  const s = val.trim();
  if (!s) return true;
  if (/^@[a-zA-Z0-9_:.]+\/[a-zA-Z0-9_]+$/.test(s)) return true; // Android resource alias e.g. @string/app_name
  if (/^https?:\/\//i.test(s)) return true;
  return !/\p{L}/u.test(s.replace(PRINTF_TOKEN_RE, ""));
}

function parseStrings(xml) {
  const strings = new Map();
  const stripped = xml.replace(/<!--[\s\S]*?-->/g, "");
  if (/<resources\b[^>]*\btools:ignore\s*=\s*["'][^"']*(?:\bMissingTranslation\b|\ball\b)[^"']*["']/i.test(stripped)) {
    return { suppressAll: true, strings };
  }
  // A self-closing <string name="x"/> is an empty value; it must not run on into the next string
  const regex = /<string\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/string>)/g;
  let match;
  while ((match = regex.exec(stripped)) !== null) {
    const attrs = match[1];
    const val = match[2] ?? "";
    const nameMatch = attrs.match(/\bname\s*=\s*["']([^"']+)["']/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const isTranslatable =
      !/\btranslatable\s*=\s*["']false["']/i.test(attrs) &&
      !IGNORES_MISSING_TRANSLATION_RE.test(attrs) &&
      !isNonTranslatableValue(val);
    strings.set(name, { name, val, isTranslatable });
  }
  return { suppressAll: false, strings };
}

function resRootOf(file) {
  const idx = file.lastIndexOf("/res/");
  if (idx !== -1) return file.slice(0, idx + 4);
  return file.startsWith("res/") ? "res" : file.split("/").slice(0, -2).join("/");
}

export const check = {
  id: "CHK-AND-002",
  name: "Android MissingTranslation Lint",
  platform: "android",
  severity: "blocker",
  verify: "static",
  source: "https://googlesamples.github.io/android-custom-lint-rules/checks/MissingTranslation.md.html",
  description: "Checks that all translatable string resources in base values/strings.xml exist in target values-<locale>/strings.xml and flags missing resources.",

  async run(ctx) {
    const stringFiles = ctx.findFiles((f) => f.endsWith("strings.xml") && !EXCLUDED_ANDROID_PATHS.test(`/${f}`));
    const baseFiles = stringFiles.filter((f) => /\/values\/[^/]*strings\.xml$/i.test(`/${f}`));

    if (baseFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No base Android res/values/strings.xml file found." }];
    }

    const findings = [];
    /** @type {Map<string, { market: string, qualifier: string, file: string, roots: Set<string> }>} */
    const genericNotes = new Map();
    const baseLang = (ctx.baseLocale || "en").toLowerCase().split("-")[0];
    const baseLangQualifierRe = new RegExp(`^values-${baseLang}(?:-|$)`, "i");

    if (ctx.markets.length > 0) {
      for (const baseFile of baseFiles) {
        const baseContent = await ctx.readFile(baseFile);
        if (!baseContent) continue;

        const parsedBase = parseStrings(baseContent);
        if (parsedBase.suppressAll) continue;
        const translatableKeys = Array.from(parsedBase.strings.values()).filter((s) => s.isTranslatable);
        // A file whose strings are all translatable="false" (an app name, a URL) has nothing to translate.
        if (translatableKeys.length === 0) continue;
        const root = resRootOf(baseFile);
        const moduleFiles = stringFiles.filter((f) => resRootOf(f) === root);
        const scopedCtx = { ...ctx, findFiles: (pred) => moduleFiles.filter(pred) };

        for (const market of ctx.markets) {
          const resolved = resolveAndroidTarget(scopedCtx, market);
          const lang = market.toLowerCase().split("-")[0];

          if (!resolved || !resolved.found) {
            const exp = resolved?.expectedDirs
              ? resolved.expectedDirs.map((d) => `res/${d}/strings.xml`).join(" or ")
              : `res/values-${lang}/strings.xml`;
            findings.push({
              id: this.id,
              status: "fail",
              file: baseFile,
              message: `no ${lang} translations found; expected ${exp}, matching existing resource layout.`,
              fix: `Create res/values-${lang}/strings.xml declaring translations for all base strings.`
            });
            continue;
          }

          // CHK-CORE-002 already notes a region that shares the bare language's copy: one note, not two.
          // One note for each market and qualifier however many modules have the same file: 36 notes said one thing.
          if (resolved.isGenericFallback && genericFallbackStatus(market, resolved.matchedQualifier) === "warn") {
            const noteKey = `${market}::${resolved.matchedQualifier}`;
            const note = genericNotes.get(noteKey) ?? { market, qualifier: resolved.matchedQualifier, file: resolved.file, roots: new Set() };
            note.roots.add(root);
            genericNotes.set(noteKey, note);
          }

          // Android's default res/values/ directory serves the base language (e.g. en-US / en-GB fallback).
          if (resolved.isBaseDefault) continue;

          // Android merges every *strings.xml inside a qualifier folder into one resource namespace.
          const qualifierFiles = resolved.files?.length ? resolved.files : [resolved.file];
          const targetKeys = new Set();
          let allSuppressed = true;
          let readAny = false;
          for (const targetFile of qualifierFiles) {
            const targetContent = await ctx.readFile(targetFile);
            if (!targetContent) continue;
            readAny = true;
            const parsedTarget = parseStrings(targetContent);
            if (!parsedTarget.suppressAll) allSuppressed = false;
            for (const k of parsedTarget.strings.keys()) targetKeys.add(k);
          }
          if (!readAny || allSuppressed) continue;

          // If a regional qualifier (e.g. values-es-rMX or values-b+es+ES) inherits from values-es in the same res root, merge parent keys.
          const parentKeys = new Set();
          if (resolved.matchedQualifier && (/^values-[a-z]{2}-r[A-Z]{2}$/.test(resolved.matchedQualifier) || /^values-b\+[a-z]{2,3}\+[A-Za-z0-9]+$/.test(resolved.matchedQualifier))) {
            const baseLangDir = `values-${lang}`;
            const parentFiles = moduleFiles.filter((f) => `/${f}`.includes(`/${baseLangDir}/`));
            for (const parentFile of parentFiles) {
              const parentContent = await ctx.readFile(parentFile);
              if (parentContent) {
                for (const k of parseStrings(parentContent).strings.keys()) parentKeys.add(k);
              }
            }
          }

          for (const { name } of translatableKeys) {
            if (!targetKeys.has(name) && !parentKeys.has(name)) {
              const isAppName = name === "app_name";
              findings.push({
                id: this.id,
                status: isAppName ? "info" : "fail",
                file: resolved.file,
                snippet: `<string name="${name}">...</string>`,
                message: isAppName
                  ? `Brand string "app_name" is inherited from base strings.xml; add it to ${resolved.file} only if you localise the launcher name.`
                  : `String resource "${name}" is missing in ${resolved.file}.`,
                fix: isAppName
                  ? `Mark <string name="app_name" translatable="false"> in base strings.xml or add a localised launcher name in ${resolved.file}.`
                  : `Add <string name="${name}">translation</string> to ${resolved.file}.`
              });
            }
          }
        }
      }
    } else {
      for (const baseFile of baseFiles) {
        const baseContent = await ctx.readFile(baseFile);
        if (!baseContent) continue;
        const parsedBase = parseStrings(baseContent);
        if (parsedBase.suppressAll) continue;
        const translatableKeys = Array.from(parsedBase.strings.values()).filter((s) => s.isTranslatable);
        const root = resRootOf(baseFile);

        const targetFiles = stringFiles.filter((f) => {
          if (f === baseFile || resRootOf(f) !== root) return false;
          const parts = f.split("/");
          const valuesDir = parts[parts.length - 2] ?? "";
          if (!LOCALE_QUALIFIER_RE.test(valuesDir)) return false;
          // values-<baseLang> / values-<baseLang>-r* are override/regional variants of the base resource.
          if (baseLangQualifierRe.test(valuesDir)) return false;
          return true;
        });

        for (const targetFile of targetFiles) {
          const targetContent = await ctx.readFile(targetFile);
          if (!targetContent) continue;
          const parsedTarget = parseStrings(targetContent);
          if (parsedTarget.suppressAll) continue;

          const parts = targetFile.split("/");
          const valuesDir = parts[parts.length - 2] ?? "";
          const parentKeys = new Set();
          const regional = /^values-([a-z]{2})-r[A-Z]{2}$/.exec(valuesDir);
          if (regional) {
            const parentFile = targetFiles.find((f) => `/${f}`.includes(`/values-${regional[1]}/`));
            if (parentFile) {
              const parentContent = await ctx.readFile(parentFile);
              if (parentContent) {
                for (const k of parseStrings(parentContent).strings.keys()) parentKeys.add(k);
              }
            }
          }

          for (const { name } of translatableKeys) {
            if (!parsedTarget.strings.has(name) && !parentKeys.has(name)) {
              const isAppName = name === "app_name";
              findings.push({
                id: this.id,
                status: isAppName ? "info" : "fail",
                file: targetFile,
                snippet: `<string name="${name}">...</string>`,
                message: isAppName
                  ? `Brand string "app_name" is inherited from base strings.xml; add it to ${targetFile} only if you localise the launcher name.`
                  : `String resource "${name}" is missing in ${targetFile}.`,
                fix: isAppName
                  ? `Mark <string name="app_name" translatable="false"> in base strings.xml or add a localised launcher name in ${targetFile}.`
                  : `Add <string name="${name}">translation</string> to ${targetFile}.`
              });
            }
          }
        }
      }
    }

    for (const { market, qualifier, file, roots } of genericNotes.values()) {
      const others = roots.size - 1;
      findings.push({
        id: this.id,
        status: "warn",
        file,
        message: `Target market '${market}' resolved to generic '${qualifier}' Android strings (${file})${others > 0 ? `, and in ${others} other resource folder${others === 1 ? "" : "s"}` : ""}; consider regional qualifier for ${market}.`
      });
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All translatable Android strings are present across localized values/." }];
  }
};
