// CHK-FLT-001: Flutter ARB File Parity & Placeholder Typing
import { genericFallbackStatus, resolveFlutterTarget } from "../resolve-target.mjs";

// `flutter gen-l10n` stops on an ARB file that is not a JSON object, so it fails the check.
const invalidArb = (id, file) => ({
  id,
  status: "fail",
  file,
  message: `Flutter ARB file ${file} is empty or invalid JSON.`,
  fix: `Supply a valid JSON object in ${file} (a trailing comma is not allowed).`
});

export const check = {
  id: "CHK-FLT-001",
  name: "Flutter ARB Parity & Placeholder Typing",
  platform: "flutter",
  severity: "blocker",
  verify: "static",
  source: "https://docs.flutter.dev/ui/accessibility-and-internationalization/internationalization",
  description: "Ensures target .arb files exist for target markets, match template keys, and preserve @key placeholder types (String, num, DateTime).",

  async run(ctx) {
    const arbFiles = ctx.findFiles((f) => f.endsWith(".arb"));
    if (arbFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Flutter .arb localization files found." }];
    }

    const findings = [];
    const templateArb = arbFiles.find((f) => f.includes("_en.arb")) || arbFiles[0];
    const templateData = await ctx.readJson(templateArb);

    if (!templateData || typeof templateData !== "object") {
      return [{ id: this.id, status: "fail", file: templateArb, message: "Template ARB file is empty or invalid JSON." }];
    }

    const templateKeys = Object.keys(templateData).filter((k) => !k.startsWith("@"));

    if (ctx.markets.length > 0) {
      for (const market of ctx.markets) {
        const resolved = resolveFlutterTarget(ctx, market);
        const lang = market.toLowerCase().split("-")[0];

        if (!resolved || !resolved.found) {
          findings.push({
            id: this.id,
            status: "fail",
            listed_under: "CHK-CORE-002",
            message: `no ${lang} Flutter ARB translations found for market ${market}; expected app_${lang}.arb or intl_${lang}.arb matching existing layout.`,
            fix: `Create target ARB file for ${market}.`
          });
          continue;
        }

        // CHK-CORE-002 already notes a region that shares the bare language's copy: one note, not two.
        if (resolved.isGenericFallback && genericFallbackStatus(market, resolved.matchedLocale) === "warn") {
          findings.push({
            id: this.id,
            status: "warn",
            file: resolved.file,
            message: `Target market '${market}' resolved to generic '${resolved.matchedLocale}' ARB file (${resolved.file}); consider regional dialect ARB file.`
          });
        }

        const targetData = await ctx.readJson(resolved.file);
        if (!targetData || typeof targetData !== "object") {
          findings.push(invalidArb(this.id, resolved.file));
          continue;
        }

        for (const key of templateKeys) {
          if (!(key in targetData)) {
            findings.push({
              id: this.id,
              status: "fail",
              listed_under: "CHK-CORE-002",
              file: resolved.file,
              snippet: `"${key}": ...`,
              message: `Key "${key}" missing in Flutter ARB file ${resolved.file}.`,
              fix: `Add "${key}" to ${resolved.file}.`
            });
          }

          const metaKey = `@${key}`;
          if (templateData[metaKey]?.placeholders && targetData[metaKey]?.placeholders) {
            const tplPlaceholders = templateData[metaKey].placeholders;
            const tgtPlaceholders = targetData[metaKey].placeholders;
            for (const [pName, pDef] of Object.entries(tplPlaceholders)) {
              if (tgtPlaceholders[pName] && tgtPlaceholders[pName].type !== pDef.type) {
                findings.push({
                  id: this.id,
                  status: "fail",
                  file: resolved.file,
                  snippet: `"${pName}": { "type": "${tgtPlaceholders[pName].type}" }`,
                  message: `Placeholder "${pName}" type mismatch in ${resolved.file}. Expected "${pDef.type}", found "${tgtPlaceholders[pName].type}".`,
                  fix: `Update placeholder "${pName}" type to match template ("${pDef.type}").`
                });
              }
            }
          }
        }
      }
    } else {
      for (const targetFile of arbFiles) {
        if (targetFile === templateArb) continue;
        const targetData = await ctx.readJson(targetFile);
        if (!targetData || typeof targetData !== "object") {
          findings.push(invalidArb(this.id, targetFile));
          continue;
        }

        for (const key of templateKeys) {
          if (!(key in targetData)) {
            findings.push({
              id: this.id,
              status: "fail",
              file: targetFile,
              snippet: `"${key}": ...`,
              message: `Key "${key}" missing in Flutter ARB file ${targetFile}.`,
              fix: `Add "${key}" to ${targetFile}.`
            });
          }

          const metaKey = `@${key}`;
          if (templateData[metaKey]?.placeholders && targetData[metaKey]?.placeholders) {
            const tplPlaceholders = templateData[metaKey].placeholders;
            const tgtPlaceholders = targetData[metaKey].placeholders;
            for (const [pName, pDef] of Object.entries(tplPlaceholders)) {
              if (tgtPlaceholders[pName] && tgtPlaceholders[pName].type !== pDef.type) {
                findings.push({
                  id: this.id,
                  status: "fail",
                  file: targetFile,
                  snippet: `"${pName}": { "type": "${tgtPlaceholders[pName].type}" }`,
                  message: `Placeholder "${pName}" type mismatch in ${targetFile}. Expected "${pDef.type}", found "${tgtPlaceholders[pName].type}".`,
                  fix: `Update placeholder "${pName}" type to match template ("${pDef.type}").`
                });
              }
            }
          }
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All Flutter ARB files match template keys and placeholder types." }];
  }
};
