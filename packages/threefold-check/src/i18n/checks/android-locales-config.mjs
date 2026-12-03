// CHK-AND-004: Android 13+ Per-App Language Preferences (locales_config.xml)
import { isPrimaryManifest } from "../context.mjs";
import { getLocaleCandidates } from "../resolve-target.mjs";
export const check = {
  id: "CHK-AND-004",
  name: "Android Per-App Language Preferences (locales_config.xml)",
  platform: "android",
  severity: "warn",
  verify: "static",
  source: "https://developer.android.com/guide/topics/resources/app-languages",
  description: "Verifies Android 13+ per-app language preferences are declared in res/xml/locales_config.xml and referenced in AndroidManifest.xml.",

  async run(ctx) {
    const manifests = ctx.findFiles((f) => isPrimaryManifest(f, "AndroidManifest.xml"));
    if (manifests.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No AndroidManifest.xml found." }];
    }

    const findings = [];
    const localesConfigs = ctx.findFiles((f) => f.endsWith("locales_config.xml"));

    const manifestFile = manifests[0];
    const manifestContent = await ctx.readFile(manifestFile);

    if (!manifestContent) {
      return [{ id: this.id, status: "pass", message: "Empty manifest." }];
    }

    const hasLocaleConfigAttr = manifestContent.includes("android:localeConfig=");

    if (!hasLocaleConfigAttr && localesConfigs.length === 0) {
      findings.push({
        id: this.id,
        status: "warn",
        file: manifestFile,
        snippet: "<application ...>",
        message: "Per-app language preferences not configured (Android 13+). Users cannot select application language from system settings.",
        fix: "Create res/xml/locales_config.xml and add android:localeConfig=\"@xml/locales_config\" to <application> in AndroidManifest.xml."
      });
      return findings;
    }

    if (hasLocaleConfigAttr && localesConfigs.length === 0) {
      findings.push({
        id: this.id,
        status: "fail",
        file: manifestFile,
        snippet: "android:localeConfig=\"@xml/locales_config\"",
        message: "AndroidManifest references @xml/locales_config but file res/xml/locales_config.xml is missing.",
        fix: "Create res/xml/locales_config.xml declaring supported <locale> tags."
      });
      return findings;
    }

    if (localesConfigs.length > 0) {
      const configContent = await ctx.readFile(localesConfigs[0]);
      if (configContent && ctx.markets.length > 0) {
        const lowerCfg = configContent.toLowerCase();
        for (const market of ctx.markets) {
          const candidates = getLocaleCandidates(market);
          const found = candidates.some((c) => lowerCfg.includes(`android:name="${c.toLowerCase()}"`));
          if (!found) {
            findings.push({
              id: this.id,
              status: "warn",
              file: localesConfigs[0],
              snippet: `<locale-config>`,
              message: `Target market "${market}" is not declared in ${localesConfigs[0]}.`,
              fix: `Add <locale android:name="${candidates[0] ?? market}"/> to ${localesConfigs[0]}.`
            });
          }
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Android 13+ per-app language preferences are properly configured." }];
  }
};
