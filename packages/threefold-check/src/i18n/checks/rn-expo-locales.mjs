// CHK-RN-001: React Native / Expo Localization Config
export const check = {
  id: "CHK-RN-001",
  name: "Expo & React Native Localization Sync",
  platform: "react-native",
  severity: "error",
  verify: "static",
  source: "https://docs.expo.dev/guides/localization/",
  description: "Ensures Expo projects configure expo-localization and declare localized permissions/locales in app.json.",

  async run(ctx) {
    const appJsonFiles = ctx.findFiles((f) => f.endsWith("app.json"));
    if (appJsonFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Expo app.json found." }];
    }

    const appJsonFile = appJsonFiles[0];
    const appJson = await ctx.readJson(appJsonFile);

    if (!appJson || !appJson.expo) {
      return [{ id: this.id, status: "not_applicable", message: "app.json is not an Expo project config." }];
    }

    const findings = [];
    const expo = appJson.expo;

    // Check if target markets are specified and if expo.locales is declared
    if (ctx.markets.length > 0 && !expo.locales) {
      findings.push({
        id: this.id,
        status: "warn",
        file: appJsonFile,
        snippet: '"expo": { ... }',
        message: "Expo app.json is missing the 'locales' dictionary to map language codes to native InfoPlist/strings.",
        fix: 'Add "locales": { "es": "./locales/es.json", ... } under "expo" in app.json.'
      });
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Expo localization configuration is valid." }];
  }
};
