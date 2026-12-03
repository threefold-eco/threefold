// CHK-AND-003: Android <plurals> CLDR quantity compliance
import { readFile } from "node:fs/promises";
import { modernLanguage } from "../resolve-target.mjs";

const cldrUrl = new URL("../data/cldr-plurals.json", import.meta.url);
let cldrData = null;

async function getCldr() {
  if (!cldrData) {
    const raw = await readFile(cldrUrl, "utf8");
    cldrData = JSON.parse(raw);
  }
  return cldrData;
}

export const check = {
  id: "CHK-AND-003",
  name: "Android <plurals> Quantity Compliance",
  platform: "android",
  severity: "error",
  verify: "static",
  source: "https://developer.android.com/guide/topics/resources/string-resource#Plurals",
  description: "Ensures Android <plurals> resources declare all required Unicode CLDR quantities (one, other, few, many, zero) for the locale.",

  async run(ctx) {
    const stringFiles = ctx.findFiles((f) => f.endsWith("strings.xml"));
    if (stringFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Android strings.xml files found." }];
    }

    const cldr = await getCldr();
    const findings = [];
    const targetLangs = ctx.markets.length > 0
      ? new Set(ctx.markets.map((m) => modernLanguage(m.split("-")[0])))
      : null;
    /** @type {Map<string, number>} missing quantities of languages outside --markets, by language */
    const outsideMarkets = new Map();

    // Parse <plurals name="..."> <item quantity="..."> ... </item> </plurals>
    const pluralsRegex = /<plurals\s+name="([^"]+)">([\s\S]*?)<\/plurals>/g;
    const itemRegex = /<item\s+quantity="([^"]+)">/g;

    for (const file of stringFiles) {
      // values-b+ru and values-b+es+419 are BCP 47 folders; read them before values-ru and values-pt-rBR
      const match = file.match(/values-b\+([a-z]{2,3})(?=[+/])/i) || file.match(/values-([a-z]{2})(?:-[a-zA-Z0-9]+)?/i);
      // BUG-078: values-iw is Hebrew. Without the modern code the file had no CLDR row and was skipped.
      const lang = match ? modernLanguage(match[1]) : (ctx.baseLocale || "en");
      const requiredCategories = cldr.categories[lang];
      if (!requiredCategories) continue;

      const isTargetLang = !targetLangs || targetLangs.has(lang);

      const content = await ctx.readFile(file);
      if (!content || !content.includes("<plurals")) continue;

      let pMatch;
      while ((pMatch = pluralsRegex.exec(content)) !== null) {
        const pluralName = pMatch[1];
        const body = pMatch[2];

        const definedQuantities = new Set();
        let iMatch;
        while ((iMatch = itemRegex.exec(body)) !== null) {
          definedQuantities.add(iMatch[1]);
        }

        for (const req of requiredCategories) {
          // Many in Spanish/French/Portuguese is strictly compact millions
          if (req === "many" && (lang === "es" || lang === "fr" || lang === "it" || lang === "pt")) continue;
          if (!definedQuantities.has(req)) {
            if (!isTargetLang) {
              // Outside --markets: counted, not listed, so a run for three markets does not report on forty locales.
              outsideMarkets.set(lang, (outsideMarkets.get(lang) ?? 0) + 1);
              continue;
            }
            findings.push({
              id: this.id,
              status: "fail",
              file,
              snippet: `<plurals name="${pluralName}">`,
              message: `<plurals name="${pluralName}"> in "${lang}" is missing required CLDR quantity "${req}". (Expected: ${requiredCategories.join(", ")}).`,
              fix: `Add <item quantity="${req}">...</item> to <plurals name="${pluralName}"> in ${file}.`
            });
          }
        }
      }
    }

    if (outsideMarkets.size > 0) {
      const total = [...outsideMarkets.values()].reduce((sum, count) => sum + count, 0);
      findings.push({
        id: this.id,
        status: "info",
        message: `[Non-target locale ${[...outsideMarkets.keys()].join(", ")}] ${total} missing CLDR plural quantit${total === 1 ? "y" : "ies"} outside --markets, not listed.`
      });
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All Android <plurals> resources provide required CLDR quantities." }];
  }
};
