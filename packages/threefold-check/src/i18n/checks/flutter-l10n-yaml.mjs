// CHK-FLT-002: Flutter l10n.yaml and localization delegates
export const check = {
  id: "CHK-FLT-002",
  name: "Flutter l10n.yaml & Localization Delegates",
  platform: "flutter",
  severity: "blocker",
  verify: "static",
  source: "https://docs.flutter.dev/ui/accessibility-and-internationalization/internationalization",
  description: "Ensures Flutter l10n.yaml configuration exists and localization delegates are configured in MaterialApp/CupertinoApp.",

  async run(ctx) {
    const hasPubspec = ctx.hasFile("pubspec.yaml");
    const hasArb = ctx.findFiles((f) => f.endsWith(".arb")).length > 0;

    if (!hasPubspec && !hasArb) {
      return [{ id: this.id, status: "not_applicable", message: "Not a Flutter project." }];
    }

    const findings = [];
    const hasL10nYaml = ctx.hasFile("l10n.yaml");

    if (!hasL10nYaml) {
      findings.push({
        id: this.id,
        status: "fail",
        file: "l10n.yaml",
        message: "Flutter project with .arb files is missing l10n.yaml configuration file.",
        fix: "Create l10n.yaml defining arb-dir, template-arb-file, and output-localization-file."
      });
    }

    // Check main app dart file for localizationDelegates
    const mainFiles = ctx.findFiles((f) => f.endsWith("main.dart") || f.endsWith("app.dart"));
    for (const file of mainFiles) {
      const content = await ctx.readFile(file);
      if (content && content.includes("MaterialApp") && !content.includes("localizationsDelegates")) {
        findings.push({
          id: this.id,
          status: "fail",
          file,
          snippet: "MaterialApp(",
          message: "MaterialApp is missing localizationsDelegates configuration.",
          fix: "Add localizationsDelegates: AppLocalizations.localizationsDelegates (or GlobalMaterialLocalizations.delegate)."
        });
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Flutter l10n.yaml and delegates are configured." }];
  }
};
