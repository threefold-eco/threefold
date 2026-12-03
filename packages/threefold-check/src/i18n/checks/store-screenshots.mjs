// CHK-STORE-SCREENSHOTS: Localized screenshot sets present
export const check = {
  id: "CHK-STORE-SCREENSHOTS",
  name: "Localized Storefront Screenshots",
  platform: "store",
  severity: "warn",
  verify: "static",
  source: "https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/",
  description: "Verifies presence of localized storefront screenshot sets across target locales in fastlane screenshot folders.",

  async run(ctx) {
    const screenshotFiles = ctx.findFiles((f) =>
      f.includes("fastlane/screenshots") ||
      f.includes("phoneScreenshots") ||
      f.includes("metadata/android") ||
      /(?:^|\/)(?:data\/)?store\/.*(?:screenshots|phone-screenshots)\//i.test(f)
    );

    if (screenshotFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No fastlane screenshot directories found." }];
    }

    const findings = [];
    const targetLocales = ctx.markets.length > 0
      ? ctx.markets.map((m) => m.toLowerCase())
      : [];

    for (const market of targetLocales) {
      const hasScreenshots = screenshotFiles.some((f) => {
        const lower = f.toLowerCase();
        return lower.includes(`screenshots/${market}/`) ||
          lower.includes(`screenshots/${market.split("-")[0]}/`) ||
          lower.includes(`${market}/images/`) ||
          lower.includes(`${market}/graphics/phone-screenshots/`);
      });

      if (!hasScreenshots) {
        findings.push({
          id: this.id,
          status: "warn",
          file: `fastlane/screenshots/${market}/`,
          message: `Missing localized storefront screenshots for target market "${market}".`,
          fix: `Provide localized screenshots under fastlane/screenshots/${market}/ to boost conversion.`
        });
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Localized screenshot sets are present for target markets." }];
  }
};
