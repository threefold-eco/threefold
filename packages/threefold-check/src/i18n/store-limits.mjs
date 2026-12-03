// Store field limits check for App Store Connect and Google Play Console.
// Exported for reuse by Track C (i18n check) and Track D (listing_check).
import { readFile } from "node:fs/promises";

const dataUrl = new URL("./data/store-limits.json", import.meta.url);
let limitsCache = null;

async function getLimits() {
  if (!limitsCache) {
    const raw = await readFile(dataUrl, "utf8");
    limitsCache = JSON.parse(raw);
  }
  return limitsCache;
}

/**
 * Validate listing copy against storefront limits.
 *
 * @param {Record<string, string>} listing - Field values (name, title, subtitle, keywords, promo, description, whatsNew, shortDescription)
 * @param {"ios" | "play" | "app_store" | "google_play"} store - Store platform
 * @returns {Promise<{ valid: boolean, store: string, errors: Array<{ field: string, limit: number, actual: number, unit: string, message: string, source: string }>, warnings: Array<{ field: string, message: string }> }>}
 */
export async function checkListing(listing = {}, store = "ios") {
  const data = await getLimits();
  const normalizedStore = store === "app_store" ? "ios" : store === "google_play" ? "play" : store;
  const storeConfig = data.stores[normalizedStore];

  if (!storeConfig) {
    throw new Error(`Unknown store: "${store}". Expected "ios" or "play".`);
  }

  const errors = [];
  const warnings = [];

  // Field mapping aliases for convenience
  const aliases = {
    name: ["name", "title"],
    title: ["title", "name"],
    subtitle: ["subtitle"],
    keywords: ["keywords"],
    promo: ["promo", "promotionalText", "promotional_text"],
    description: ["description", "fullDescription", "full_description"],
    full_description: ["full_description", "fullDescription", "description"],
    whats_new: ["whats_new", "whatsNew", "release_notes", "releaseNotes"],
    short_description: ["short_description", "shortDescription"],
    iap_display_name: ["iap_display_name", "iapDisplayName"],
    iap_description: ["iap_description", "iapDescription"]
  };

  const getFieldValue = (fieldKey) => {
    const candidateKeys = aliases[fieldKey] || [fieldKey];
    for (const key of candidateKeys) {
      if (typeof listing[key] === "string") return listing[key];
    }
    return undefined;
  };

  for (const [fieldKey, fieldDef] of Object.entries(storeConfig.fields)) {
    const rawValue = getFieldValue(fieldKey);
    if (rawValue === undefined) continue;
    const value = rawValue.replace(/\r\n/g, "\n");

    const actual = fieldDef.unit === "bytes" ? Buffer.byteLength(value, "utf8")
      : fieldDef.unit === "code_points" ? Array.from(value.normalize("NFC")).length
      : value.normalize("NFC").length;

    if (actual > fieldDef.max) {
      errors.push({
        field: fieldKey,
        limit: fieldDef.max,
        actual,
        unit: fieldDef.unit,
        message: `${fieldDef.description} exceeded: ${actual} ${fieldDef.unit} (max ${fieldDef.max}).`,
        source: storeConfig.source
      });
    }

    // Additional helpful store warnings
    if (normalizedStore === "ios" && fieldKey === "keywords") {
      if (/,\s+/.test(value)) {
        warnings.push({
          field: "keywords",
          message: "Keywords contain spaces after commas, wasting characters under the 100-character limit."
        });
      }
      const titleWords = new Set([getFieldValue("name"), getFieldValue("subtitle")]
        .filter(Boolean).flatMap((text) => text.normalize("NFC").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
      const duplicates = value.split(",").map((word) => word.trim().normalize("NFC"))
        .filter((word) => word && titleWords.has(word.toLocaleLowerCase()));
      if (duplicates.length) warnings.push({
        field: "keywords",
        message: `Keywords duplicate words in the name or subtitle: ${[...new Set(duplicates)].join(", ")}.`
      });
    }
  }

  return {
    valid: errors.length === 0,
    store: normalizedStore,
    errors,
    warnings
  };
}
