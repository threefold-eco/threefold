// How the sitemap and shop checks read a site: which pages it holds, and which language each page is in.
// A page's language comes from its folder ("de/versand.html"), then its file name ("versand.de.html"), then
// the lang attribute of its <html> tag. Only files in the project are read: no URL is fetched.
import { isNonShippedFile, lineColumnLookup } from "./context.mjs";
import { isWebLocaleJsonFile, localeJsonGroup, normalizeLocaleTag } from "./resolve-target.mjs";

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const SEGMENT_RE = /^([a-z]{2})(?:[-_]([a-z]{2}|\d{3}|[a-z]{4}))?$/i;

/** Files that hold a page's text: HTML, the common template languages, and Markdown pages. */
export const PAGE_FILE_RE = /\.(?:html?|liquid|njk|hbs|ejs|php|erb|astro|vue|svelte|jsx|tsx|mdx?)$/i;

/** The locale tag a path segment names ("de", "pt-BR", "zh_Hant"), lower case, or null. A two-letter language only. */
export function localeOfSegment(segment) {
  const match = SEGMENT_RE.exec(segment);
  if (!match || !LANGUAGE_NAMES.of(match[1].toLowerCase())) return null;
  return normalizeLocaleTag(segment);
}

/** The language a page file is in, from its folder or file name; null when the path names none. */
export function pathLocale(file) {
  const parts = file.split("/");
  for (const segment of parts.slice(0, -1)) {
    const tag = localeOfSegment(segment);
    if (tag) return tag;
  }
  const pieces = parts.at(-1).replace(/\.[a-z0-9]+$/i, "").split(".");
  if (pieces.length > 1) {
    const tag = localeOfSegment(pieces.at(-1));
    if (tag) return tag;
  }
  return localeOfSegment(pieces[0]);
}

/** The lang attribute of a page's <html> tag as a normalised tag, or null. */
export function htmlLang(text) {
  const tag = /<html(?=[\s>])[^>]*>/i.exec(text)?.[0];
  const lang = tag && /\blang\s*=\s*["']([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*)["']/i.exec(tag)?.[1];
  return lang ? normalizeLocaleTag(lang) : null;
}

const cache = new WeakMap();

/**
 * The text files of a site and the language of each: its pages, and its message dictionaries
 * (`locales/de.json`). Tests, stories, fixtures and docs are left out. The locale is "" when the file names none:
 * it is then in the app's base locale.
 * @returns {Promise<Array<{ file: string, locale: string, text: string, kind: "page" | "messages", lineOf: (index: number) => number }>>}
 */
export async function siteContent(ctx) {
  if (cache.has(ctx)) return cache.get(ctx);
  const out = [];
  for (const file of ctx.files) {
    if (isNonShippedFile(file)) continue;
    const isMessages = isWebLocaleJsonFile(file);
    if (!isMessages && !PAGE_FILE_RE.test(file)) continue;
    const text = await ctx.readFile(file);
    if (!text) continue;
    const locale = isMessages ? (localeJsonGroup(file)?.locale ? normalizeLocaleTag(localeJsonGroup(file).locale) : "") : (pathLocale(file) ?? htmlLang(text) ?? "");
    const lookup = lineColumnLookup(text);
    out.push({ file, locale, text, kind: isMessages ? "messages" : "page", lineOf: (index) => lookup(index).line });
  }
  cache.set(ctx, out);
  return out;
}

/** The region of a tag in lower case ("de-de" gives "de", "zh-hant" gives null), or null. */
export function regionOf(tag) {
  const region = String(tag ?? "").toLowerCase().split("-").slice(1).find((part) => /^(?:[a-z]{2}|\d{3})$/.test(part));
  return region ?? null;
}

/** The language of a tag, lower case: "de-DE" gives "de". */
export const languageOf = (tag) => String(tag ?? "").toLowerCase().split("-")[0];
