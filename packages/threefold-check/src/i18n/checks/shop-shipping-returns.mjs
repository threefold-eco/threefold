// CHK-SHOP-003: each market has a shipping page and a returns page in its own language
import { isNonShippedFile } from "../context.mjs";
import { languageOf, marketContent, plainText, shopData } from "../shop.mjs";
import { siteContent } from "../site-content.mjs";

// BUG-803: a route that takes the language as a parameter is one page for every language; its message file is not matched to it.
const DYNAMIC_LOCALE_RE = /\[(?:\.\.\.)?(?:locale|lang|language)\]|\/:(?:locale|lang)\b|\{\{\s*(?:locale|lang)\s*\}\}/i;

const NOT_A_POLICY_PATH_RE = /(?:^|\/)(?:api|checkout|payments?|callback|webhooks?)\//i;

const textOfHeadings = (html) => [/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1], ...[...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => m[1])].filter(Boolean).join(" ").replace(/<[^>]+>/g, " ");

/** Whether a page is about the thing the stems name: its path, title or main heading says so. */
function pageIsAbout(file, stems, language, ownCount = stems.length) {
  // A message file is the text of a single-page app: it names the policy when a key does ("shipping.title"), or a word in the market's own language does.
  if (file.kind === "messages") {
    const keys = [...file.text.matchAll(/"([^"\\]{1,80})"\s*:/g)].map((m) => plainText(m[1], language)).join(" ");
    return stems.some((stem) => keys.includes(stem)) || (language !== "en" && stems.slice(0, ownCount).some((stem) => plainText(file.text, language).includes(stem)));
  }
  // A payment provider's return URL (checkout/return) is not a returns policy.
  if (NOT_A_POLICY_PATH_RE.test(file.file)) return false;
  const haystack = plainText(`${file.file.replace(/[-_./]+/g, " ")} ${file.kind === "page" ? textOfHeadings(file.text) : ""}`, language);
  return stems.some((stem) => haystack.includes(stem));
}

export const check = {
  id: "CHK-SHOP-003",
  name: "Shop Shipping and Returns Pages per Language",
  platform: "shop",
  severity: "error",
  verify: "static",
  source: "https://commission.europa.eu/law/law-topic/consumer-protection-law/consumer-contract-law_en",
  description: "For each market, checks that the shop has a shipping page and a returns page in that market's language: a page in the market's language folder, a page whose <html lang> is that language, or a route that takes the language as a parameter. A page that exists only in the base language does not count. Reads page content only; it is not a check of what the page promises.",

  async run(ctx) {
    const data = await shopData();
    const everything = (await siteContent(ctx)).filter((f) => !isNonShippedFile(f.file));
    const findings = [];
    for (const { market, files } of await marketContent(ctx)) {
      const language = languageOf(market);
      const pages = files.filter((f) => !isNonShippedFile(f.file));
      const dynamic = everything.filter((f) => f.kind === "page" && DYNAMIC_LOCALE_RE.test(f.file));
      const own = [...new Set([...pages, ...dynamic])];
      if (!data.shipping[language] || !data.returns[language]) {
        findings.push({ id: this.id, status: "warn", message: `[${market}] no shipping or returns words are recorded for the language "${language}", so its pages were not checked. Check by hand that it has both pages.` });
        continue;
      }
      if (own.length === 0) {
        findings.push({
          id: this.id, status: "fail",
          message: `[${market}] the shop has no ${market} pages at all, so it has no shipping page and no returns page in ${language}.`,
          fix: `Add the ${market} version of the shop with a shipping page and a returns page in ${language} (for example /${language}/shipping and /${language}/returns, written in that language).`
        });
        continue;
      }
      for (const [kind, label] of [["shipping", "shipping"], ["returns", "returns"]]) {
        // The stems of the market's language, and of English, which slugs often keep.
        const stems = [...data[kind][language], ...(language === "en" ? [] : data[kind].en)].map((s) => plainText(s, language));
        if (own.some((page) => pageIsAbout(page, stems, language, data[kind][language].length))) continue;
        const elsewhere = everything.find((page) => !own.includes(page) && pageIsAbout(page, [...data[kind].en, ...(data[kind][languageOf(ctx.baseLocale)] ?? [])].map((s) => plainText(s, language)), language));
        findings.push({
          id: this.id, status: "fail", file: elsewhere?.file,
          message: `[${market}] no ${label} page in ${language}${elsewhere ? `: the ${label} page is ${elsewhere.file}, which is in another language` : ` among its ${own.length} page${own.length === 1 ? "" : "s"}`}.`,
          fix: `Add a ${label} page for ${market} in ${language}${elsewhere ? ` (translate ${elsewhere.file} and put it in the ${market} folder)` : ""}, and link it from the footer and the checkout.`
        });
      }
    }
    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Every market has a shipping page and a returns page in its own language." }];
  }
};
