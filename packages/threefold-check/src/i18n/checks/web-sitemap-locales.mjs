// CHK-WEB-005: a localised sitemap lists every language version, and links the versions to each other
import { isNonShippedFile } from "../context.mjs";
import { getLocaleCandidates, normalizeLocaleTag } from "../resolve-target.mjs";
import { languageOf, localeOfSegment, pathLocale, regionOf, siteContent } from "../site-content.mjs";

const SITEMAP_RE = /(?:^|\/)sitemap[^/]*\.xml$/i;
// A sitemap that a framework builds when the site is built (Next.js app/sitemap.ts, next-sitemap, Astro, Nuxt): the check reads its source.
const GENERATED_SITEMAP_RE = /(?:^|\/)(?:sitemap\.(?:[cm]?[jt]s)|next-sitemap\.config\.[cm]?js)$/i;
const SHOWN_LOC = 3;
// Where a page declares its language versions: <link hreflang> in a page, or hreflang / alternates.languages in a layout or head source (Next.js, Remix, Astro).
const PAGE_DECLARES_RE = /<link\b[^>]*\bhreflang\s*=/i;
const SOURCE_DECLARES_RE = /\bhreflang\b|\balternates\s*(?::\s*\{[^}]*|\.\s*)\blanguages\b/i;

/** The <url> entries of a sitemap file: `loc` and the alternates it names. */
function sitemapEntries(xml) {
  const entries = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(m[1])?.[1];
    if (!loc) continue;
    const alternates = [...m[1].matchAll(/<xhtml:link\b[^>]*>/gi)].filter((link) => /\bhreflang\s*=/i.test(link[0])).length;
    entries.push({ loc, alternates });
  }
  return entries;
}

/** The language tags a URL puts itself under: its first folder ("/de/x"), its sub-domain ("de.example.com"), or its country domain ("example.de"). */
function urlLocales(loc) {
  let url;
  try {
    url = new URL(loc);
  } catch {
    return { folder: null, subdomain: null, region: null };
  }
  const labels = url.hostname.toLowerCase().split(".");
  const subdomain = labels.length > 2 && labels[0] !== "www" ? localeOfSegment(labels[0]) : null;
  const tld = labels.at(-1);
  const region = tld.length === 2 ? (tld === "uk" ? "gb" : tld) : null;
  return { folder: localeOfSegment(url.pathname.split("/")[1] ?? ""), subdomain, region };
}

/** Whether a listed URL belongs to a market: its folder or sub-domain is a locale that serves the market, or its country domain is the market's country. */
function urlServesMarket(loc, market) {
  const candidates = new Set(getLocaleCandidates(market).map(normalizeLocaleTag));
  const { folder, subdomain, region } = urlLocales(loc);
  if ([folder, subdomain].some((tag) => tag && candidates.has(normalizeLocaleTag(tag)))) return true;
  const marketRegion = regionOf(normalizeLocaleTag(market));
  return Boolean(region && marketRegion && region === marketRegion);
}

export const check = {
  id: "CHK-WEB-005",
  name: "Localised Sitemap",
  platform: "web",
  severity: "error",
  verify: "static",
  source: "https://developers.google.com/search/docs/specialty/international/localized-versions#sitemap",
  description: "For a site with language versions (language folders, or the markets you asked for), checks that a sitemap exists, that it lists the URLs of each language version (folder, sub-domain or country domain), and that its entries link the versions to each other with xhtml:link alternates unless the pages already do.",

  async run(ctx) {
    const pages = ctx.findFiles((f) => /\.html?$/i.test(f) && !isNonShippedFile(f));
    const heads = ctx.findFiles((f) => /(layout\.(jsx|tsx)|head\.(jsx|tsx)|_document\.(jsx|tsx))$/i.test(f) && !isNonShippedFile(f));
    if (pages.length === 0 && heads.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No HTML pages or layout files found." }];
    }

    // The language versions the site has in its files, and the ones the caller asked for.
    const content = await siteContent(ctx);
    const base = languageOf(ctx.baseLocale);
    const folderLocales = new Set(content.filter((c) => c.kind === "page" && c.locale && languageOf(c.locale) !== base && pathLocale(c.file)).map((c) => pathLocale(c.file)));
    if (folderLocales.size === 0 && ctx.markets.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "The site has no language folders and no market was given (--markets de-DE), so there is no language version for a sitemap to list." }];
    }

    const xmlFiles = ctx.findFiles((f) => SITEMAP_RE.test(f) && !isNonShippedFile(f));
    const generated = ctx.findFiles((f) => GENERATED_SITEMAP_RE.test(f) && !isNonShippedFile(f));
    const named = [...folderLocales].join(", ") || ctx.markets.join(", ");
    if (xmlFiles.length === 0 && generated.length === 0) {
      return [{
        id: this.id, status: "warn",
        message: `The site has language versions (${named}) and no sitemap, so search engines find them only by following links.`,
        fix: "Add sitemap.xml with a <url> for every page of every language version and, on each entry, an xhtml:link alternate for each version (or put the hreflang tags in the page heads). Next.js: app/sitemap.ts with alternates.languages."
      }];
    }

    const findings = [];
    const entries = [];
    for (const file of xmlFiles) {
      for (const entry of sitemapEntries((await ctx.readFile(file)) ?? "")) entries.push({ ...entry, file });
    }

    // A sitemap that is code cannot be read as a list: the check can only see whether it names the versions.
    let generatedSource = null;
    for (const file of entries.length === 0 ? generated : []) {
      const text = (await ctx.readFile(file)) ?? "";
      generatedSource = { file, alternates: /\balternates\b/.test(text) && /\blanguages\b/.test(text) };
    }

    if (entries.length === 0 && generatedSource) {
      if (!generatedSource.alternates) {
        findings.push({
          id: this.id, status: "warn", file: generatedSource.file,
          message: `${generatedSource.file} builds the sitemap, and it has no alternates.languages, so it does not link the language versions (${named}) to each other. The check cannot read the list of URLs that it builds.`,
          fix: "Add alternates: { languages: { 'de-DE': '...', 'x-default': '...' } } to each entry, or put the hreflang tags in the page heads."
        });
      }
      return findings.length > 0 ? findings : [{ id: this.id, status: "pass", message: "The generated sitemap names the language versions through alternates.languages." }];
    }
    if (entries.length === 0) {
      return [{
        id: this.id, status: "fail", file: xmlFiles[0],
        message: `${xmlFiles.join(", ")} lists no <url>. A sitemap with no URLs does not help search engines find ${named}.`,
        fix: "List a <url><loc> for every page of every language version."
      }];
    }

    // 1. Each language version must be listed.
    const wanted = new Map();
    // The base language is served from the root, with no folder of its own, unless the site has a folder for that language.
    for (const market of ctx.markets) {
      if (languageOf(market) !== base || [...folderLocales].some((tag) => languageOf(tag) === base)) wanted.set(market, market);
    }
    for (const tag of folderLocales) if (![...wanted.keys()].some((m) => getLocaleCandidates(m).map(normalizeLocaleTag).includes(normalizeLocaleTag(tag)))) wanted.set(tag, tag);
    for (const [, tag] of wanted) {
      const listed = entries.filter((e) => urlServesMarket(e.loc, tag));
      if (listed.length > 0) continue;
      const sample = entries.slice(0, SHOWN_LOC).map((e) => e.loc).join(", ");
      findings.push({
        id: this.id, status: "fail", file: entries[0].file, snippet: sample,
        message: `${entries[0].file} lists ${entries.length} URL${entries.length === 1 ? "" : "s"} and none is a ${tag} version (under /${tag.split("-")[0]}/, on a "${tag.split("-")[0]}" sub-domain, or on a country domain). Search engines are not told that ${tag} pages exist.`,
        fix: `Add a <url> for each ${tag} page to the sitemap, in its language folder, sub-domain or country domain.`
      });
    }

    // 2. The entries must link the versions to each other, unless the pages already do (Google accepts one method).
    const withAlternates = entries.filter((e) => e.alternates > 0).length;
    const languageVersionsListed = entries.some((e) => urlLocales(e.loc).folder || urlLocales(e.loc).subdomain) || new Set(entries.map((e) => new URL(e.loc, "https://x.invalid").hostname)).size > 1;
    if (languageVersionsListed || ctx.markets.length > 0) {
      let pagesDeclare = false;
      for (const [files, declares] of [[pages, PAGE_DECLARES_RE], [heads, SOURCE_DECLARES_RE]]) {
        for (const file of files) {
          if (declares.test((await ctx.readFile(file)) ?? "")) pagesDeclare = true;
          if (pagesDeclare) break;
        }
      }
      if (withAlternates === 0 && !pagesDeclare) {
        findings.push({
          id: this.id, status: "fail", file: entries[0].file,
          message: `${entries[0].file} lists the language versions but none of its ${entries.length} entries has an xhtml:link alternate, and no page declares hreflang, so nothing links the versions to each other.`,
          fix: 'Add <xhtml:link rel="alternate" hreflang="..." href="..."/> for every version, itself included, to each <url>, and declare xmlns:xhtml="http://www.w3.org/1999/xhtml" on <urlset>.'
        });
      } else if (withAlternates > 0 && withAlternates < entries.length) {
        const bare = entries.filter((e) => e.alternates === 0);
        findings.push({
          id: this.id, status: "warn", file: bare[0].file, snippet: bare.slice(0, SHOWN_LOC).map((e) => e.loc).join(", "),
          message: `${bare.length} of ${entries.length} sitemap entries have no xhtml:link alternates, while the others do (first: ${bare[0].loc}).`,
          fix: "Give every <url> that has language versions an xhtml:link for each version, itself included."
        });
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: `The sitemap lists the language versions (${named}) and links them to each other.` }];
  }
};
