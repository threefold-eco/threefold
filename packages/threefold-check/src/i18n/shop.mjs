// What the three shop checks (CHK-SHOP-001 to 003) share: the facts in data/shop-markets.json, and the pages of each market.
import { readFile } from "node:fs/promises";
import { localeInScope } from "./resolve-target.mjs";
import { languageOf, regionOf, siteContent } from "./site-content.mjs";

let dataCache = null;
/** The currencies, payment methods, and shipping and returns words of data/shop-markets.json. */
export async function shopData() {
  dataCache ??= JSON.parse(await readFile(new URL("./data/shop-markets.json", import.meta.url), "utf8"));
  return dataCache;
}

/**
 * Lower case with the accents removed, the form the word stems in the data are written in. German umlauts are spelled out
 * first ("Rückgabe" gives "rueckgabe"), because that is how German URLs and the data write them; in other languages
 * an accent is dropped ("ångerrätt" gives "angerratt").
 */
export const plainText = (text, language = "") => {
  const spelled = language === "de" ? String(text ?? "").replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue").replace(/ß/g, "ss") : String(text ?? "");
  return spelled.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
};

/** The country of a market tag in upper case ("de-DE" gives "DE"; "de" gives null). The UK's tag is GB. */
export function marketRegion(market) {
  const region = regionOf(String(market).replace(/_/g, "-"));
  return region ? region.toUpperCase() : null;
}

/** Whether the project is a shop: the context found a cart, a shop platform or a commerce package. */
export const isShop = (ctx) => ctx.platforms.has("shop");

/**
 * The pages and messages of each market the check is about: the markets that were asked for, or else every
 * language the site has files for. A file with no language of its own is in the app's base locale.
 * @returns {Promise<Array<{ market: string, files: Awaited<ReturnType<typeof siteContent>> }>>}
 */
export async function marketContent(ctx) {
  const content = await siteContent(ctx);
  const base = ctx.baseLocale || "en";
  const markets = ctx.markets.length > 0 ? ctx.markets : [...new Set(content.map((c) => c.locale || base))];
  return markets.map((market) => ({ market, files: content.filter((c) => localeInScope([market], c.locale || base)) }));
}

export { languageOf };
