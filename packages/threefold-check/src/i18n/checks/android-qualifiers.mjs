// CHK-AND-001: Android resource qualifier directory naming
import { localeInScope } from "../resolve-target.mjs";

export const check = {
  id: "CHK-AND-001",
  name: "Android Locale Qualifier Directories",
  platform: "android",
  severity: "blocker",
  verify: "static",
  source: "https://developer.android.com/guide/topics/resources/providing-resources",
  description: "Validates Android res/values-* qualifier directory naming against Android BCP 47 resource specifications.",

  async run(ctx) {
    const resFiles = ctx.findFiles((f) => f.includes("res/values"));
    if (resFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Android res/values directories found." }];
    }

    const findings = [];
    const dirSet = new Set();
    for (const f of resFiles) {
      const parts = f.split("/");
      const valIdx = parts.findIndex((p) => p.startsWith("values"));
      if (valIdx !== -1) {
        dirSet.add(parts.slice(0, valIdx + 1).join("/"));
      }
    }

    for (const dir of dirSet) {
      const dirName = dir.split("/").pop();
      if (dirName === "values") continue; // base values is always valid

      // Format must be:
      // values-[2-letter-lang] (e.g. values-de, values-es)
      // values-[2-letter-lang]-r[2-letter-region] (e.g. values-es-rMX, values-pt-rBR)
      // values-b+[bcp47] (e.g. values-b+es+419, values-b+zh+Hans)
      // or other standard qualifiers (e.g. values-night, values-w600dp, etc. - skip non-locale ones)

      const qualifier = dirName.replace(/^values-/, "");

      // If it looks like a locale qualifier:
      // A directory for a locale outside --markets is not part of the request.
      if ((/^[a-z]{2,3}(?:-[a-zA-Z0-9]+)?$/.test(qualifier) || qualifier.startsWith("b+")) && localeInScope(ctx.markets, qualifier)) {
        // Valid patterns:
        const validTwoLetter = /^[a-z]{2}$/;
        const validLegacyRegion = /^[a-z]{2}-r[A-Z]{2}$/;
        const validBcp47 = /^b\+[a-z]{2,3}(?:\+[a-zA-Z0-9]+)*$/;

        if (validTwoLetter.test(qualifier) || validLegacyRegion.test(qualifier) || validBcp47.test(qualifier)) {
          // Valid
        } else {
          // Check common error: values-es-MX or values-es-419 without 'r' or 'b+'
          if (/^[a-z]{2}-[A-Z0-9]{2,3}$/.test(qualifier)) {
            const [lang, reg] = qualifier.split("-");
            const fixCandidate = reg.length === 2 ? `values-${lang}-r${reg}` : `values-b+${lang}+${reg}`;
            findings.push({
              id: this.id,
              status: "fail",
              file: dir,
              message: `Malformed Android locale directory "${dirName}". Android requires region prefix 'r' or 'b+' BCP 47 syntax.`,
              fix: `Rename directory to "${fixCandidate}".`
            });
          }
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All Android resource qualifier directories use valid naming." }];
  }
};
