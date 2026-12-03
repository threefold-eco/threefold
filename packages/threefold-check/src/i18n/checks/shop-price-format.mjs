// CHK-SHOP-001: the currency and the price format of each market's pages
import { isNonShippedFile } from "../context.mjs";
import { marketContent, marketRegion, shopData } from "../shop.mjs";

const MAX_EXAMPLES = 3;

// BUG-802: a sign names several currencies, so a sign that can stand for the market's currency passes; only an ISO code, "US$" or priceCurrency is exact.
// What a currency sign can stand for. "$" is the dollar of several countries and of the peso countries, so it fits all of them.
const SIGNS = {
  "€": ["EUR"], "£": ["GBP"], "¥": ["JPY", "CNY"], "￥": ["JPY", "CNY"], "円": ["JPY"], "元": ["CNY"], "₩": ["KRW"], "원": ["KRW"],
  "₹": ["INR"], "R$": ["BRL"], zł: ["PLN"], "Kč": ["CZK"], kr: ["SEK", "NOK", "DKK"], "kr.": ["DKK"], "₺": ["TRY"], "₫": ["VND"],
  "฿": ["THB"], "₱": ["PHP"], "₪": ["ILS"], Rp: ["IDR"], RM: ["MYR"], Ft: ["HUF"], lei: ["RON"], "₴": ["UAH"],
  $: ["USD", "CAD", "AUD", "NZD", "MXN", "ARS", "CLP", "COP", "HKD", "SGD", "TWD"],
  "US$": ["USD"], "CA$": ["CAD"], "C$": ["CAD"], "A$": ["AUD"], "AU$": ["AUD"], "MX$": ["MXN"], "NT$": ["TWD"], "HK$": ["HKD"], "S$": ["SGD"], "NZ$": ["NZD"]
};
const ISO = ["EUR", "USD", "GBP", "JPY", "CNY", "KRW", "INR", "BRL", "MXN", "CAD", "AUD", "NZD", "CHF", "PLN", "CZK", "SEK", "NOK", "DKK", "TRY", "HUF", "RON", "ARS", "CLP", "COP", "SGD", "HKD", "TWD", "THB", "IDR", "MYR", "PHP", "VND", "AED", "SAR", "ILS", "ZAR", "EGP", "UAH", "PEN"];
const sign = "US\\$|CA\\$|C\\$|AU\\$|A\\$|MX\\$|NT\\$|HK\\$|NZ\\$|S\\$|R\\$|Rp|RM|[€£¥￥₩₹₺₫฿₱₪₴$]";
const word = "円|元|원|zł|Kč|kr\\.?|Ft|lei";
const iso = ISO.join("|");
const NUMBER = "\\d{1,3}(?:[.,\\u00a0\\u202f'’ ]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?";
const PRICE_RE = new RegExp(`(?<![\\p{L}\\d])(?:(?<before>${sign}|${iso})\\s?(?<n1>${NUMBER})(?![\\d])|(?<n2>${NUMBER})\\s?(?<after>${sign}|${word}|${iso})(?![\\p{L}\\d]))`, "gu");
const JSON_CURRENCY_RES = [
  /["']?priceCurrency["']?\s*[:=]\s*["']([A-Za-z]{3})["']/g,
  /itemprop\s*=\s*["']priceCurrency["'][^>]*\bcontent\s*=\s*["']([A-Za-z]{3})["']/gi,
  /property\s*=\s*["'](?:og|product):price:currency["'][^>]*\bcontent\s*=\s*["']([A-Za-z]{3})["']/gi
];

/** The code a sign or code stands for. */
const currenciesOf = (token) => (SIGNS[token] ?? (ISO.includes(token) ? [token] : []));

/** How a number is written: its decimal and group separators, or null where they cannot be told (1.980 is 1980 in German and 1.98 in English). */
function separators(token) {
  const space = /[\u00a0\u202f'’ ]/;
  const marks = [...token].filter((ch) => /[.,\u00a0\u202f'’ ]/.test(ch));
  if (marks.length === 0) return { decimal: null, group: null };
  const group = marks.find((ch) => space.test(ch)) ?? null;
  const dots = marks.filter((ch) => ch === "." || ch === ",");
  const kinds = new Set(dots);
  if (kinds.size === 2) {
    const last = dots.at(-1);
    return { decimal: last, group: group ?? (last === "." ? "," : ".") };
  }
  if (kinds.size === 1) {
    const mark = dots[0];
    const after = token.length - token.lastIndexOf(mark) - 1;
    if (dots.length > 1) return { decimal: null, group: mark };
    if (after === 3 && !group) return { decimal: null, group: null };
    if (after <= 2) return { decimal: mark, group };
  }
  return { decimal: null, group };
}

const sameGroup = (a, b) => (/[\u00a0\u202f'’ ]/.test(a) && /[\u00a0\u202f'’ ]/.test(b)) || a === b;

/** How the market's own number format writes a price: separators, and where its sign goes. */
function expectedFormat(locale, currency) {
  let parts;
  try {
    parts = new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(1234567.891);
  } catch {
    return null;
  }
  const at = (type) => parts.find((p) => p.type === type)?.value ?? null;
  return {
    decimal: at("decimal"),
    group: at("group"),
    sign: at("currency"),
    signFirst: parts.findIndex((p) => p.type === "currency") < parts.findIndex((p) => p.type === "integer")
  };
}

/** The prices a page's text shows: the text of the page without scripts and styles, and the currency its structured data names. */
function pricesIn(file) {
  const text = file.kind === "messages" ? file.text : file.text.replace(/<script\b(?![^>]*ld\+json)[\s\S]*?<\/script>/gi, (m) => m.replace(/[^\n]/g, " ")).replace(/<style\b[\s\S]*?<\/style>/gi, (m) => m.replace(/[^\n]/g, " "));
  const found = [];
  for (const m of text.matchAll(PRICE_RE)) {
    const token = m.groups.before ?? m.groups.after;
    const number = m.groups.n1 ?? m.groups.n2;
    const currencies = currenciesOf(token);
    if (currencies.length === 0) continue;
    found.push({ text: m[0].trim(), token, number, currencies, signFirst: m.groups.before !== undefined, line: file.lineOf(m.index) });
  }
  for (const re of JSON_CURRENCY_RES) {
    for (const m of file.text.matchAll(re)) found.push({ text: m[0].trim().slice(0, 80), token: m[1].toUpperCase(), number: null, currencies: [m[1].toUpperCase()], signFirst: null, line: file.lineOf(m.index), structured: true });
  }
  return found;
}

export const check = {
  id: "CHK-SHOP-001",
  name: "Shop Currency and Price Format per Market",
  platform: "shop",
  severity: "error",
  verify: "static",
  source: "https://cldr.unicode.org/translation/number-currency-formats",
  description: "For each market, reads the prices in its pages and message files and checks that they are in the currency the country pays in, and written the way the market's number format writes them (decimal and group separators, sign position).",

  async run(ctx) {
    const data = await shopData();
    const findings = [];
    let checked = 0;
    for (const { market, files } of await marketContent(ctx)) {
      const region = marketRegion(market);
      const currency = region ? data.currencies[region] : null;
      if (!region || !currency) {
        findings.push({ id: this.id, status: "info", message: `${market}: ${region ? `the currency of ${region} is not in the shop data` : "the tag names no country (use de-DE, not de)"}, so its prices are not checked.` });
        continue;
      }
      checked++;
      const pages = files.filter((f) => !isNonShippedFile(f.file));
      if (pages.length === 0) {
        findings.push({ id: this.id, status: "warn", message: `The shop has no ${market} pages or message files, so no ${market} price can be read.`, fix: `Add the ${market} version of the shop (its pages or its message file), with prices in ${currency}.` });
        continue;
      }
      const expected = expectedFormat(market, currency);
      const wrongCurrency = [];
      const wrongFormat = [];
      let priced = 0;
      for (const file of pages) {
        for (const price of pricesIn(file)) {
          priced++;
          if (!price.currencies.includes(currency)) {
            wrongCurrency.push({ file: file.file, ...price });
            continue;
          }
          if (price.structured || !expected) continue;
          const found = separators(price.number);
          const reasons = [];
          if (expected.decimal && found.decimal && found.decimal !== expected.decimal) reasons.push(`the decimal separator is "${found.decimal}", ${market} writes "${expected.decimal}"`);
          if (expected.group && found.group && !sameGroup(found.group, expected.group)) reasons.push(`the thousands separator is "${found.group}", ${market} writes "${expected.group}"`);
          if (price.token === expected.sign && price.signFirst !== expected.signFirst) reasons.push(`${market} writes the sign ${expected.signFirst ? "before" : "after"} the number`);
          if (reasons.length) wrongFormat.push({ file: file.file, reasons, ...price });
        }
      }
      if (wrongCurrency.length > 0) {
        const shown = wrongCurrency.slice(0, MAX_EXAMPLES);
        findings.push({
          id: this.id, status: "fail", file: shown[0].file, line: shown[0].line, snippet: shown[0].text,
          message: `[${market}] ${wrongCurrency.length} price${wrongCurrency.length === 1 ? " is" : "s are"} not in ${currency}, the currency of ${region}: ${shown.map((p) => `"${p.text}" (${p.file}:${p.line})`).join(", ")}.`,
          fix: `Show prices to ${market} shoppers in ${currency}, and set priceCurrency to "${currency}" in the page's structured data.`
        });
      }
      if (wrongFormat.length > 0) {
        const shown = wrongFormat.slice(0, MAX_EXAMPLES);
        findings.push({
          id: this.id, status: "warn", file: shown[0].file, line: shown[0].line, snippet: shown[0].text,
          message: `[${market}] ${wrongFormat.length} price${wrongFormat.length === 1 ? " is" : "s are"} not written the way ${market} writes them: ${shown.map((p) => `"${p.text}" (${p.file}:${p.line}): ${p.reasons.join("; ")}`).join(" | ")}. Example in ${market}: ${new Intl.NumberFormat(market, { style: "currency", currency }).format(1234.5)}.`,
          fix: `Format each price with Intl.NumberFormat("${market}", { style: "currency", currency: "${currency}" }) or the platform's money filter, not by joining a sign to a number.`
        });
      }
      if (priced === 0) findings.push({ id: this.id, status: "info", message: `[${market}] no price is written in its pages, so the format could not be read; prices that the page builds when it runs are not checked.` });
    }
    if (checked === 0) {
      findings.push({ id: this.id, status: "warn", message: "No market with a country was given or found, so no price was checked.", fix: "Run with --markets de-DE,ja-JP: the check needs the country to know the currency and the number format." });
    }
    return findings.some((f) => f.status !== "info")
      ? findings
      : [...findings, { id: this.id, status: "pass", message: "Every price that the pages write is in its market's currency and format." }];
  }
};
