// CHK-AND-005: Android RTL manifest support check
const EXCLUDED_ANDROID_PATHS = /\/(?:debug|test|tests|androidTest|unitTest|benchmark|benchmarks|fixtures|build|\.gradle)\//i;

export const check = {
  id: "CHK-AND-005",
  name: "Android RTL Support Declaration",
  platform: "android",
  markets: ["ar", "he", "fa", "ur"],
  severity: "blocker",
  verify: "static",
  source: "https://developer.android.com/guide/topics/manifest/application-element#supportsrtl",
  description: "Checks that AndroidManifest.xml declares android:supportsRtl=\"true\" when targeting right-to-left markets (Arabic, Hebrew, Persian, Urdu).",

  async run(ctx) {
    if (ctx.markets.length === 0) {
      const hasRtlResources = ctx.findFiles(
        (f) => !EXCLUDED_ANDROID_PATHS.test(`/${f}`) && /\/values-(?:(?:ar|he|iw|fa|ur)(?:-r[A-Z]{2})?|b\+(?:ar|he|iw|fa|ur)(?:\+[^/]+)*)\//i.test(`/${f}`),
      ).length > 0;
      if (!hasRtlResources) {
        return [{ id: this.id, status: "not_applicable", message: "No RTL target markets or Arabic/Hebrew resource folders detected." }];
      }
    }
    const manifests = ctx.findFiles((f) => /(?:^|\/)AndroidManifest\.xml$/i.test(f) && !EXCLUDED_ANDROID_PATHS.test(`/${f}`));
    if (manifests.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No AndroidManifest.xml found." }];
    }

    const failFindings = [];
    const warnFindings = [];
    let inspectedApps = 0;
    let enabledApps = 0;

    for (const file of manifests) {
      const content = await ctx.readFile(file);
      if (!content) continue;
      const stripped = content.replace(/<!--[\s\S]*?-->/g, "");
      const appTag = /<application\b([\s\S]*?)>/i.exec(stripped);
      if (!appTag) continue;
      inspectedApps += 1;
      const attrs = appTag[1];
      const rtlAttr = /\bandroid:supportsRtl\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!rtlAttr) {
        warnFindings.push({
          id: this.id,
          status: "warn",
          file,
          snippet: "<application ...>",
          message: `AndroidManifest.xml does not set android:supportsRtl="true" (Android defaults to false, disabling RTL mirroring for Arabic/Hebrew).`,
          fix: `Add android:supportsRtl="true" to <application> in ${file}.`
        });
      } else if (rtlAttr[1].trim().toLowerCase() !== "true") {
        failFindings.push({
          id: this.id,
          status: "fail",
          file,
          snippet: rtlAttr[0],
          message: `AndroidManifest.xml sets ${rtlAttr[0]}, which disables right-to-left layout mirroring for RTL markets.`,
          fix: `Change android:supportsRtl to "true" on <application> in ${file}.`
        });
      } else {
        enabledApps += 1;
      }
    }

    if (inspectedApps === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No <application> declaration found in AndroidManifest.xml." }];
    }
    if (failFindings.length > 0) return [...failFindings, ...warnFindings];
    // Multi-module Gradle builds merge library manifests into the app manifest; if the app manifest declares
    // android:supportsRtl="true" and no manifest explicitly sets "false", omitted attributes on library manifests inherit true.
    if (enabledApps > 0) {
      return [{ id: this.id, status: "pass", message: 'AndroidManifest.xml declares android:supportsRtl="true".' }];
    }
    if (warnFindings.length > 0) return warnFindings;
    return [{ id: this.id, status: "pass", message: 'AndroidManifest.xml declares android:supportsRtl="true".' }];
  }
};
