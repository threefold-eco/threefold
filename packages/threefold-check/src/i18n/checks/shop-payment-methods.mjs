// CHK-SHOP-002: each market's pages name a payment method that shoppers in that country use
import { marketContent, marketRegion, shopData } from "../shop.mjs";

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A matcher for a payment method name: a whole word for a Latin name (it may touch Japanese or Chinese text, as in PayPayでお支払い), any occurrence for a name in another script. */
const matcher = (name) => (/^[\x20-\x7e]+$/.test(name) ? new RegExp(`(?<![A-Za-z0-9\\u00c0-\\u024f])${escapeRegExp(name)}(?![A-Za-z0-9\\u00c0-\\u024f])`, "i") : new RegExp(escapeRegExp(name), "u"));

export const check = {
  id: "CHK-SHOP-002",
  name: "Shop Local Payment Methods",
  platform: "shop",
  severity: "warn",
  verify: "static",
  source: "https://docs.stripe.com/payments/payment-methods/payment-method-support",
  description: "For each market, reads the pages and message files of that market and checks that at least one payment method shoppers in that country use (iDEAL in the Netherlands, BLIK in Poland, Pix in Brazil) is named. It reads page content only: a method the checkout offers but no page names is not seen.",

  async run(ctx) {
    const data = await shopData();
    const findings = [];
    let checked = 0;
    for (const { market, files } of await marketContent(ctx)) {
      const region = marketRegion(market);
      const methods = region ? data.payments[region] : null;
      if (!methods) {
        findings.push({ id: this.id, status: "info", message: `${market}: ${region ? `no local payment methods are recorded for ${region}` : "the tag names no country (use de-DE, not de)"}, so it is not checked.` });
        continue;
      }
      checked++;
      if (files.length === 0) {
        findings.push({ id: this.id, status: "warn", message: `The shop has no ${market} pages or message files, so no ${market} payment method can be read.`, fix: `Add the ${market} version of the shop and name the payment methods it accepts.` });
        continue;
      }
      const named = methods.filter((name) => { const re = matcher(name); return files.some((f) => re.test(f.text)); });
      if (named.length > 0) continue;
      const shown = methods.slice(0, 4).join(", ");
      findings.push({
        id: this.id, status: "warn", file: files[0].file,
        snippet: `${files.length} ${market} file${files.length === 1 ? "" : "s"} read`,
        message: `[${market}] none of the ${market} pages names a payment method that shoppers in ${region} use (${shown}). Shoppers who do not see their usual method often leave at the checkout.`,
        fix: `If the checkout offers ${shown} (or another local method), name it in the ${market} checkout, product and footer text. If it does not, add one: that is a change in your payment provider, not in the pages.`
      });
    }
    if (checked === 0) findings.push({ id: this.id, status: "warn", message: "No market with a country was given or found, so no payment method was checked.", fix: "Run with --markets de-DE,ja-JP: the check needs the country to know its payment methods." });
    return findings.some((f) => f.status !== "info")
      ? findings
      : [...findings, { id: this.id, status: "pass", message: "Every market's pages name a local payment method." }];
  }
};
