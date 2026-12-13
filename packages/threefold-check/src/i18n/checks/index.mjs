// Check catalogue index: loads and exports all i18n checks
import { check as chkCore001 } from "./core-hardcoded-strings.mjs";
import { check as chkCore002 } from "./core-missing-keys.mjs";
import { check as chkCore003 } from "./core-orphan-keys.mjs";
import { check as chkCore004 } from "./core-placeholder-mismatch.mjs";
import { check as chkCore005 } from "./core-cldr-plurals.mjs";
import { check as chkCore008 } from "./core-intl-currency-number.mjs";
import { check as chkCore009 } from "./core-intl-date-time.mjs";
import { check as chkCore010 } from "./core-untranslated-copy.mjs";

import { check as chkIos001 } from "./ios-xcstrings-state.mjs";
import { check as chkIos002 } from "./ios-strings-syntax.mjs";
import { check as chkIos003 } from "./ios-infoplist-strings.mjs";
import { check as chkIos004 } from "./ios-development-region.mjs";

import { check as chkAnd001 } from "./android-qualifiers.mjs";
import { check as chkAnd002 } from "./android-missing-translation.mjs";
import { check as chkAnd003 } from "./android-plurals.mjs";
import { check as chkAnd004 } from "./android-locales-config.mjs";
import { check as chkAnd005 } from "./android-rtl.mjs";

import { check as chkWeb001 } from "./web-json-parity.mjs";
import { check as chkWeb002 } from "./web-literal-jsx.mjs";
import { check as chkWeb003 } from "./web-html-lang.mjs";
import { check as chkWeb004 } from "./web-hreflang.mjs";
import { check as chkWeb005 } from "./web-sitemap-locales.mjs";

import { check as chkFlt001 } from "./flutter-arb-parity.mjs";
import { check as chkFlt002 } from "./flutter-l10n-yaml.mjs";
import { check as chkRn001 } from "./rn-expo-locales.mjs";

import { check as chkStoreLimits } from "./store-listing-limits.mjs";
import { check as chkStoreScreenshots } from "./store-screenshots.mjs";
import { check as chkStoreKeywords } from "./store-keyword-packing.mjs";

import { check as chkShop001 } from "./shop-price-format.mjs";
import { check as chkShop002 } from "./shop-payment-methods.mjs";
import { check as chkShop003 } from "./shop-shipping-returns.mjs";

import { check as chkVarSpanish } from "./variant-spanish.mjs";

import { check as chkLegDe01 } from "./legal-germany-impressum.mjs";
import { check as chkLegDe02 } from "./legal-germany-withdrawal.mjs";
import { check as chkLegDe03 } from "./legal-germany-button-order.mjs";
import { check as chkLegDe04 } from "./legal-germany-gdpr.mjs";
import { check as chkLegJp01 } from "./legal-japan-tokushoho.mjs";
import { check as chkLegEs01 } from "./legal-spain-consumer-terms.mjs";
import { check as chkLegMx01 } from "./legal-mexico-profeco.mjs";
import { check as chkLegAr01 } from "./legal-argentina-arrepentimiento.mjs";

import { check as chkRunWeb01 } from "./runtime-web-overflow.mjs";
import { check as chkRunIos01 } from "./runtime-ios-double-length.mjs";
import { check as chkRunAnd01 } from "./runtime-android-pseudolocale.mjs";
import { marketMatchesDeclared } from "../legal-files.mjs";

export const CHECKS = [
  // Core
  chkCore001,
  chkCore002,
  chkCore003,
  chkCore004,
  chkCore005,
  chkCore008,
  chkCore009,
  chkCore010,
  // iOS
  chkIos001,
  chkIos002,
  chkIos003,
  chkIos004,
  // Android
  chkAnd001,
  chkAnd002,
  chkAnd003,
  chkAnd004,
  chkAnd005,
  // Web
  chkWeb001,
  chkWeb002,
  chkWeb003,
  chkWeb004,
  chkWeb005,
  // Flutter & React Native
  chkFlt001,
  chkFlt002,
  chkRn001,
  // Store
  chkStoreLimits,
  chkStoreScreenshots,
  chkStoreKeywords,
  // Shop
  chkShop001,
  chkShop002,
  chkShop003,
  // Dialect Variants
  chkVarSpanish,
  // Legal & Advisory
  chkLegDe01,
  chkLegDe02,
  chkLegDe03,
  chkLegDe04,
  chkLegJp01,
  chkLegEs01,
  chkLegMx01,
  chkLegAr01,
  // Runtime
  chkRunWeb01,
  chkRunIos01,
  chkRunAnd01
];

export const CHECKS_BY_ID = new Map(CHECKS.map((c) => [c.id, c]));

export function getCheck(id) {
  return CHECKS_BY_ID.get(id) || null;
}

/** Error message if any requested check ID is not registered in CHECKS, or null when all are valid. */
export function unknownChecksMessage(checks) {
  const unknown = checks.filter((id) => !CHECKS_BY_ID.has(id));
  if (unknown.length === 0) return null;
  return `Unknown check id${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. Expected CHK-* ids such as CHK-CORE-001 or CHK-IOS-001.`;
}

/**
 * Filter checks applicable to a project context based on detected platforms and target markets.
 */
export function getApplicableChecks(ctx) {
  return CHECKS.filter((c) => {
    // Platform filter
    if (c.platform !== "core" && c.platform !== "all" && c.platform !== "legal") {
      if (!ctx.platforms.has(c.platform)) return false;
    }

    // Market filter
    if (c.markets && ctx.markets.length > 0) {
      const jurisdiction = c.platform === "legal";
      const match = c.markets.some((cm) =>
        ctx.markets.some((m) => marketMatchesDeclared(m, cm, { jurisdiction })),
      );
      if (!match) return false;
    }

    return true;
  });
}
