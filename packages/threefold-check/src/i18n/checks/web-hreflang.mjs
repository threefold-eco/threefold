// CHK-WEB-004: SEO hreflang Alternate Tags
import { cutText } from "#core/cut-text.mjs";
import { isNonShippedFile } from "../context.mjs";
import { getLocaleCandidates, normalizeLocaleTag } from "../resolve-target.mjs";
const languageCodes = new Set(("aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu").split(" "));
const regionCodes = new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW").split(" "));
function validHreflang(value) {
  if (value.toLowerCase() === "x-default") return true;
  const parts = value.split("-");
  if (!languageCodes.has(parts[0].toLowerCase())) return false;
  if (parts.length === 1) return true;
  if (parts.length === 2 && /^[A-Za-z]{4}$/.test(parts[1])) return ["hans", "hant"].includes(parts[1].toLowerCase()) && parts[0].toLowerCase() === "zh";
  if (parts.length === 3 && parts[0].toLowerCase() === "zh" && ["hans", "hant"].includes(parts[1].toLowerCase())) return regionCodes.has(parts[2].toUpperCase());
  return parts.length === 2 && regionCodes.has(parts[1].toUpperCase());
}

// Where a site can declare its language versions. A project that names none of them anywhere has no hreflang at all.
const SOURCE_FILE_RE = /\.(?:html?|jsx|tsx|js|mjs|cjs|ts|astro|svelte|vue|php|ejs|hbs|njk|liquid|xml)$/i;
const DECLARES_HREFLANG_RE = /hreflang|xhtml:link|\balternates\s*:\s*\{[^}]*\blanguages\b/i;
const MAX_RETURN_LINK_FINDINGS = 20;

/** Read the attributes of one tag as a lower-cased name to value map. */
function tagAttributes(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1].toLowerCase()] = m[2] ?? m[3];
  return attrs;
}

/** The alternate links (`hreflang` and `href`) that an HTML page declares in `<link>` tags. */
function htmlAlternates(html) {
  const out = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<link\b[^>]*>/gi)) {
    const a = tagAttributes(m[0]);
    if (a.hreflang && a.href && /(?:^|\s)alternate(?:\s|$)/i.test(a.rel ?? "")) out.push({ hreflang: a.hreflang, href: a.href });
  }
  return out;
}

/** The path of a link, without host, query or fragment, with a leading slash; null when it is not a page link. */
function linkPath(href, fromPath) {
  if (/^(?:mailto|tel|javascript|data):/i.test(href)) return null;
  try {
    return new URL(href, `https://site.invalid${fromPath}`).pathname;
  } catch {
    return null;
  }
}

/** Which project page an href names: an exact file, or else the one match with the shortest folder prefix (`public/`, `dist/`). */
function resolvePage(path, pages) {
  const wanted = path.endsWith("/") ? [`${path}index.html`] : [path, `${path}.html`, `${path}/index.html`];
  const matches = [];
  for (const file of pages) {
    for (const want of wanted) {
      if (`/${file}` === want) return file;
      if (`/${file}`.endsWith(want)) matches.push({ file, prefix: file.length - want.length + 1 });
    }
  }
  matches.sort((a, b) => a.prefix - b.prefix);
  return matches.length > 0 && matches[0].prefix !== matches[1]?.prefix ? matches[0].file : null;
}

// A page that no language version points at, and that search engines are told to skip, needs no hreflang.
const NO_TAGS_NEEDED_RE = /(?:^|\/)(?:404|500|offline|error|maintenance)\.html?$|<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*\bnoindex/i;

/**
 * What the static HTML pages say about their language versions:
 * - return links: when page A names page B as a language version, B must name A;
 * - a self-reference: a page that names other versions must also name itself (Google: each version lists all, itself included);
 * - x-default: a page that names versions needs a fallback;
 * - missing tags: a page that has none and that no page names, on a site whose other pages have them.
 * A link to a page outside the project, or to a page the folder does not hold, cannot be checked and is left alone.
 */
async function htmlPageFindings(ctx, id, headFiles) {
  const pages = ctx.findFiles((f) => /\.html?$/i.test(f) && !isNonShippedFile(f));
  const targets = new Map();
  const info = new Map();
  for (const file of pages) {
    const html = (await ctx.readFile(file)) ?? "";
    const alternates = htmlAlternates(html);
    const resolved = new Map();
    let names = false;
    for (const { hreflang, href } of alternates) {
      const path = linkPath(href, `/${file}`);
      const page = path === null ? null : resolvePage(path, pages);
      if (page === file && hreflang.toLowerCase() !== "x-default") names = true;
      if (page && page !== file && !resolved.has(page)) resolved.set(page, hreflang);
    }
    targets.set(file, resolved);
    info.set(file, { alternates, names, skip: NO_TAGS_NEEDED_RE.test(file) || NO_TAGS_NEEDED_RE.test(html) });
  }
  const findings = [];
  const named = new Set([...targets.values()].flatMap((resolved) => [...resolved.keys()]));
  const anyTags = [...info.values()].some((entry) => entry.alternates.length > 0);
  for (const [file, resolved] of targets) {
    const { alternates, names, skip } = info.get(file);
    for (const [page, hreflang] of resolved) {
      if (targets.get(page)?.has(file)) continue;
      findings.push({
        id, status: "fail", file, snippet: `hreflang="${hreflang}"`,
        message: `${file} names ${page} as its "${hreflang}" version, but ${page} has no hreflang link back to ${file}. Google ignores a language version that does not link back.`,
        fix: `Add <link rel="alternate" hreflang="..." href="..."> for ${file} to the head of ${page}.`
      });
    }
    if (resolved.size > 0 && !names) {
      findings.push({
        id, status: "fail", file, snippet: `${alternates.length} alternate links, none for this page`,
        message: `${file} names other language versions but not itself. Google needs each version to list every version, itself included.`,
        fix: `Add <link rel="alternate" hreflang="..." href="..."> for ${file} itself to its head, with the language it is in.`
      });
    }
    if (resolved.size > 0 && !headFiles.includes(file) && !alternates.some((a) => a.hreflang.toLowerCase() === "x-default")) {
      findings.push({
        id, status: "warn", file, snippet: 'rel="alternate" hreflang=...',
        message: `${file} names language versions but has no x-default link for visitors whose language is not listed.`,
        fix: 'Add <link rel="alternate" hreflang="x-default" href="..."> to its head.'
      });
    }
    if (alternates.length === 0 && anyTags && !skip && !named.has(file)) {
      findings.push({
        id, status: "warn", file,
        message: `${file} has no hreflang tags, but other pages of this site have them, so search engines cannot match it with its other language versions.`,
        fix: `Add <link rel="alternate" hreflang="..." href="..."> for every language version of ${file}, itself included, and x-default.`
      });
    }
  }
  return findings;
}

/** The same rule for a sitemap: each `<url>` that lists alternates must be listed back by the pages it names. */
async function missingSitemapReturnLinks(ctx, id) {
  const findings = [];
  for (const file of ctx.findFiles((f) => /sitemap[^/]*\.xml$/i.test(f) && !isNonShippedFile(f))) {
    const xml = (await ctx.readFile(file)) ?? "";
    const entries = new Map();
    const key = (url) => url.replace(/\/$/, "");
    for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
      const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(m[1])?.[1];
      if (!loc) continue;
      const alternates = new Map();
      for (const link of m[1].matchAll(/<xhtml:link\b[^>]*>/gi)) {
        const a = tagAttributes(link[0]);
        // en and x-default often name the same URL: keep the language, which is the one that counts as the page naming itself.
        if (a.hreflang && a.href && !(a.hreflang.toLowerCase() === "x-default" && alternates.has(key(a.href)))) alternates.set(key(a.href), { hreflang: a.hreflang, href: a.href });
      }
      entries.set(key(loc), { loc, alternates });
    }
    for (const [locKey, { loc, alternates }] of entries) {
      if (alternates.size > 0 && ![...alternates].some(([hrefKey, { hreflang }]) => hrefKey === locKey && hreflang.toLowerCase() !== "x-default")) {
        findings.push({
          id, status: "fail", file, snippet: `${alternates.size} xhtml:link, none for ${loc}`,
          message: `${file}: the entry for ${loc} lists other language versions but not itself. Google needs each version to list every version, itself included.`,
          fix: `Add an xhtml:link with the language of ${loc} and href ${loc} to its <url> entry.`
        });
      }
      for (const [hrefKey, { hreflang, href }] of alternates) {
        if (hrefKey === locKey || !entries.has(hrefKey) || entries.get(hrefKey).alternates.has(locKey)) continue;
        findings.push({
          id, status: "fail", file, snippet: `hreflang="${hreflang}"`,
          message: `${file}: ${loc} lists ${href} as its "${hreflang}" version, but the entry for ${href} does not list ${loc} back. Google ignores a language version that does not link back.`,
          fix: `Add an xhtml:link for ${loc} to the <url> entry of ${href}.`
        });
      }
    }
  }
  return findings;
}

/**
 * Every hreflang value the project declares, in tags, sitemaps and metadata exports. `dynamic` is true when some tag is built
 * in code (`hreflang={tag}`, `languages: Object.fromEntries(...)`), so the literal values are not the whole list.
 */
async function declaredHreflangs(ctx) {
  const values = new Set();
  let dynamic = false;
  for (const file of ctx.findFiles((f) => SOURCE_FILE_RE.test(f) && !isNonShippedFile(f))) {
    const text = (await ctx.readFile(file)) ?? "";
    if (!DECLARES_HREFLANG_RE.test(text)) continue;
    for (const m of text.matchAll(/\bhreflang\s*=\s*["']([^"']+)["']/gi)) values.add(m[1]);
    for (const block of text.matchAll(/\blanguages\s*:\s*\{([^}]*)\}/g)) {
      for (const m of block[1].matchAll(/["']([^"']+)["']\s*:/g)) values.add(m[1]);
      if (/\.\.\.|\[[^\]]+\]\s*:/.test(block[1])) dynamic = true;
    }
    if (/\bhreflang\s*=\s*\{/.test(text) || /\blanguages\s*:\s*(?!\{)[A-Za-z_$(]/.test(text)) dynamic = true;
  }
  return { values, dynamic };
}

/** A requested market that no hreflang tag names, in a project that declares some: the country has no version to find. */
async function missingMarketTags(ctx, id) {
  if (ctx.markets.length === 0) return [];
  const { values, dynamic } = await declaredHreflangs(ctx);
  const declared = [...values].filter((tag) => tag.toLowerCase() !== "x-default").map(normalizeLocaleTag);
  const findings = [];
  for (const market of ctx.markets) {
    const candidates = new Set(getLocaleCandidates(market).map(normalizeLocaleTag));
    if (declared.some((tag) => candidates.has(tag))) continue;
    if (dynamic) {
      findings.push({ id, status: "info", message: `${market}: some hreflang tags are built in code, so the check cannot see whether one names ${market}. Check the rendered page.` });
      continue;
    }
    findings.push({
      id, status: "fail", snippet: `declared: ${declared.join(", ") || "none"}`,
      message: `No hreflang tag names ${market}, so search engines cannot offer ${market} visitors their version.`,
      fix: `Add <link rel="alternate" hreflang="${market}" href="..."> for the ${market} version of each page, on every version of that page.`
    });
  }
  return findings;
}

export const check = {
  id: "CHK-WEB-004",
  name: "SEO hreflang Alternate Tags",
  platform: "web",
  severity: "warn",
  verify: "static",
  source: "https://developers.google.com/search/docs/specialty/international/localized-versions",
  description: "Scans HTML / Next.js metadata for hreflang alternate links, valid language codes and x-default, and checks that each version names itself, that language versions name each other back (return links), and that every requested market has a tag. A site with no hreflang tags at all fails.",

  async run(ctx) {
    const headFiles = ctx.findFiles((f) =>
      /(layout\.(jsx|tsx)|head\.(jsx|tsx)|_document\.(jsx|tsx)|index\.html)$/i.test(f)
    );

    if (headFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No HTML header or layout files found." }];
    }

    const findings = [];
    let headTags = 0;

    for (const file of headFiles) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      const tags = [...content.matchAll(/\bhreflang\s*=\s*["']([^"']+)["']/gi)];
      const languageBlock = content.match(/\blanguages\s*:\s*\{([^}]*)\}/s);
      if (languageBlock) tags.push(...languageBlock[1].matchAll(/["']([^"']+)["']\s*:/g));
      for (const tag of tags) {
        if (!validHreflang(tag[1])) findings.push({
          id: this.id, status: "warn", file, snippet: cutText(tag[0], 240),
          message: `Invalid Google hreflang value "${tag[1]}"; use an ISO 639-1 language and optional ISO 3166-1 alpha-2 region.`,
          fix: "Use a supported language-region code, or x-default."
        });
      }
      headTags += tags.length;
      if (content.includes("hreflang") || content.includes("alternates")) {
        const hasXDefault = content.includes('hreflang="x-default"') || content.includes("x-default");
        if (!hasXDefault) {
          findings.push({
            id: this.id,
            status: "warn",
            file,
            snippet: "rel=\"alternate\" hreflang=...",
            message: "Missing 'x-default' hreflang fallback link for international traffic.",
            fix: "Add <link rel=\"alternate\" hreflang=\"x-default\" href=\"...\" />."
          });
        }
      }
    }

    // No tag in the head files is not enough to fail: a site can declare its versions in a page, a sitemap or a metadata export.
    let declared = headTags > 0;
    for (const file of declared ? [] : ctx.findFiles((f) => SOURCE_FILE_RE.test(f) && !isNonShippedFile(f))) {
      if (DECLARES_HREFLANG_RE.test((await ctx.readFile(file)) ?? "")) {
        declared = true;
        break;
      }
    }
    if (!declared) {
      return [{
        id: this.id,
        status: "fail",
        file: headFiles[0],
        message: "No hreflang tags anywhere in the project, so search engines cannot tell which page is for which language or country.",
        fix: "Add <link rel=\"alternate\" hreflang=\"de-DE\" href=\"...\" /> for each language version of a page, and one with hreflang=\"x-default\" (Next.js: alternates.languages). A site with one language has no version to name yet: add the tags when the second language ships."
      }];
    }

    const pageFindings = [...(await htmlPageFindings(ctx, this.id, headFiles)), ...(await missingSitemapReturnLinks(ctx, this.id))];
    findings.push(...(await missingMarketTags(ctx, this.id)));
    const returnLinks = pageFindings.filter((f) => f.status === "fail");
    findings.push(...pageFindings.filter((f) => f.status !== "fail").slice(0, MAX_RETURN_LINK_FINDINGS));
    findings.push(...returnLinks.slice(0, MAX_RETURN_LINK_FINDINGS));
    if (returnLinks.length > MAX_RETURN_LINK_FINDINGS) {
      findings.push({ id: this.id, status: "fail", message: `${returnLinks.length - MAX_RETURN_LINK_FINDINGS} more language version problems (return links or self-references); fix the ones listed and run again.` });
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "hreflang alternate metadata is properly configured." }];
  }
};
