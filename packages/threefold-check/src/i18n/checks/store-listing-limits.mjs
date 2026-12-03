// CHK-STORE-LIMITS: Storefront listing limits (App Store Connect & Google Play)
import { cutText } from "#core/cut-text.mjs";
import { isNonShippedFile } from "../context.mjs";
import { checkListing } from "../store-limits.mjs";
import { genericFallbackStatus, getLocaleCandidates, localeInScope } from "../resolve-target.mjs";

const NON_LOCALE_FASTLANE_DIRS = new Set([
  "review_information",
  "trade_representative_contact_information",
  "default",
  "changelogs"
]);

function isStoreListingJson(file) {
  if (isNonShippedFile(file)) return false;
  return file.endsWith("store-listing.json") ||
    file.endsWith("store_listing.json") ||
    (/^(?:data\/)?store\//.test(file) && file.endsWith(".json"));
}

// The keyword field's wasted characters (spaces after commas, words from the name or subtitle) are CHK-STORE-KEYWORDS' findings, so they are listed once.
const isOtherThanKeywords = (warning) => warning.field !== "keywords";

function normalizeMetadataTxt(content) {
  return String(content ?? "").replace(/\r\n/g, "\n").trim();
}

export const check = {
  id: "CHK-STORE-LIMITS",
  name: "Storefront Listing Character & Byte Limits",
  platform: "store",
  severity: "blocker",
  verify: "static",
  source: "https://developer.apple.com/help/app-store-connect/reference/app-information/",
  description: "Validates store listing fields against character and byte limits, and verifies metadata existence for target storefronts.",

  async run(ctx) {
    const findings = [];
    const metadataFiles = ctx.findFiles((f) =>
      !isNonShippedFile(f) && (
        f.includes("fastlane/metadata") ||
        /^(?:data\/)?store\//.test(f) ||
        f.includes("fastlane/Appfile") ||
        f.endsWith("store-listing.json") ||
        f.endsWith("store_listing.json")
      )
    );

    if (metadataFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No fastlane/metadata or store listing JSON files found." }];
    }

    // 1. Check store-listing.json if present
    const listingJsonFiles = ctx.findFiles(isStoreListingJson);
    for (const jsonFile of listingJsonFiles) {
      const data = await ctx.readJson(jsonFile);
      if (!data || typeof data !== "object" || Array.isArray(data)) continue;

      const store = data.store || (data.package_name || /(?:google-play|android)/i.test(jsonFile) ? "play" : "ios");
      const listingsByLocale = data.locales || data.listings || { default: data };

      for (const [loc, listing] of Object.entries(listingsByLocale)) {
        if (!listing || typeof listing !== "object") continue;
        // A locale outside --markets is not part of the request; "default" is a listing that names no locale.
        if (loc !== "default" && !localeInScope(ctx.markets, loc)) continue;
        const res = await checkListing(listing, store);
        for (const err of res.errors) {
          findings.push({
            id: this.id,
            status: "fail",
            file: jsonFile,
            snippet: `"${err.field}": "${cutText(listing[err.field], 35)}..."`,
            message: `[${loc}] ${err.message}`,
            fix: `Shorten ${err.field} to within ${err.limit} ${err.unit}.`
          });
        }
        for (const warn of res.warnings.filter(isOtherThanKeywords)) findings.push({ id: this.id, status: "warn", file: jsonFile, message: `[${loc}] ${warn.message}` });
        const purchases = listing?.inAppPurchases || listing?.in_app_purchases || [];
        for (const [index, purchase] of Object.entries(purchases)) {
          const iap = await checkListing({ iap_display_name: purchase?.displayName ?? purchase?.display_name ?? purchase?.name, iap_description: purchase?.description }, store);
          for (const err of iap.errors) findings.push({
            id: this.id, status: "fail", file: jsonFile,
            message: `[${loc}] In-app purchase ${index}: ${err.message}`,
            fix: `Shorten ${err.field} to within ${err.limit} ${err.unit}.`
          });
        }
      }
    }

    // 2. Check fastlane metadata directories
    const fastlaneFiles = ctx.findFiles((f) => f.includes("fastlane/metadata/") && !isNonShippedFile(f));
    const fastlaneLocales = new Map();

    for (const f of fastlaneFiles) {
      const parts = f.split("/");
      const metaIdx = parts.indexOf("metadata");
      if (metaIdx === -1 || metaIdx >= parts.length - 2) continue;

      let store = "ios";
      let locale = "";
      let fieldFile = "";

      if (parts[metaIdx + 1] === "android") {
        if (metaIdx >= parts.length - 3) continue;
        store = "play";
        locale = parts[metaIdx + 2];
        // Only direct children <locale>/<field>.txt (skip changelogs/<codeVersion>.txt)
        if (metaIdx + 3 !== parts.length - 1) continue;
        fieldFile = parts[metaIdx + 3];
      } else {
        locale = parts[metaIdx + 1];
        if (metaIdx + 2 !== parts.length - 1) continue;
        fieldFile = parts[metaIdx + 2];
      }

      if (!locale || NON_LOCALE_FASTLANE_DIRS.has(locale.toLowerCase()) || !fieldFile.endsWith(".txt")) continue;
      const key = `${store}:${locale}`;
      if (!fastlaneLocales.has(key)) fastlaneLocales.set(key, { store, locale, dir: parts.slice(0, -1).join("/"), fields: {} });

      const fieldName = fieldFile.replace(/\.txt$/, "");
      const content = (await ctx.readFile(f)) || "";
      fastlaneLocales.get(key).fields[fieldName] = normalizeMetadataTxt(content);
    }

    if (fastlaneFiles.length > 0 && ctx.markets.length > 0) {
      for (const market of ctx.markets) {
        const candidates = getLocaleCandidates(market);
        const lang = market.toLowerCase().split("-")[0];

        // Check if any fastlane entry matches
        let matchedEntry = null;
        let isGeneric = false;

        for (const c of candidates) {
          for (const entry of fastlaneLocales.values()) {
            if (entry.locale.toLowerCase() === c.toLowerCase()) {
              matchedEntry = entry;
              isGeneric = c.toLowerCase() === lang && market.includes("-");
              break;
            }
          }
          if (matchedEntry) break;
        }

        if (!matchedEntry) {
          findings.push({
            id: this.id,
            status: "fail",
            file: `fastlane/metadata/${market}/`,
            message: `no store metadata found for market ${market}; expected fastlane/metadata/${market}/ or fastlane/metadata/${lang}/.`,
            fix: `Add fastlane metadata folder for ${market}.`
          });
        } else if (isGeneric) {
          const fallbackStatus = genericFallbackStatus(market);
          findings.push({
            id: this.id,
            status: fallbackStatus,
            file: matchedEntry.dir,
            message: `Target market '${market}' resolved to generic store metadata folder '${matchedEntry.locale}'; ${fallbackStatus === "warn" ? `consider localized store listing for ${market}` : "the region shares this copy, so this is a note, not a gap"}.`
          });
        }
      }
    }

    for (const { store, locale, dir, fields } of fastlaneLocales.values()) {
      if (!localeInScope(ctx.markets, locale)) continue;
      const res = await checkListing(fields, store);
      for (const err of res.errors) {
        findings.push({
          id: this.id,
          status: "fail",
          file: `${dir}/${err.field}.txt`,
          snippet: fields[err.field]?.slice(0, 35) + "...",
          message: `[${locale}] ${err.message}`,
          fix: `Shorten ${err.field} in ${dir}/${err.field}.txt to within ${err.limit} ${err.unit}.`
        });
      }
      for (const warn of res.warnings.filter(isOtherThanKeywords)) {
        findings.push({
          id: this.id,
          status: "warn",
          file: `${dir}/${warn.field}.txt`,
          message: `[${locale}] ${warn.message}`
        });
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All storefront listings conform to character and byte limits." }];
  }
};
