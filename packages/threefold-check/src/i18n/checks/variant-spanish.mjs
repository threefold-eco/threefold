// CHK-VAR-SPANISH: Regional Spanish distinctions (es-ES vs es-MX vs es-AR)
import { androidStringValues } from "../android-xml.mjs";
import { blankPreservingLines, lineColumnLookup } from "../context.mjs";
import { lintVariant } from "../variants.mjs";
import { localeInScope } from "../resolve-target.mjs";
import { languageOfTarget } from "./core-untranslated-copy.mjs";

function spanishTag(file) {
  if (!/\.(?:json|xml|strings|arb|txt)$/i.test(file)) return null;
  const tag = /(?:^|\/)values-(es(?:-r[a-z]{2})?|b\+es(?:\+[a-z0-9]{2,8})*)(?:-[^/]*)?\//i.exec(file)?.[1]
    ?? /(?:^|\/)(es(?:-[a-z]{2}|-\d{3})?)\.lproj\//i.exec(file)?.[1]
    ?? /(?:^|\/)(?:locales?|i18n|messages|metadata(?:\/android)?)\/(es(?:[-_](?:[a-z]{2}|\d{3}))?)\//i.exec(file)?.[1]
    ?? /(?:^|[/._])(es(?:[-_](?:[a-z]{2}|\d{3}))?)\.(?:json|xml|strings|arb|txt)$/i.exec(file)?.[1];
  if (!tag) return null;
  const parts = tag.replace(/^b\+/i, "").replace(/-r(?=[a-z]{2}$)/i, "-").split(/[-_+]/);
  const region = parts.find((part, i) => i > 0 && /^(?:[a-z]{2}|\d{3})$/i.test(part));
  return region ? `es-${region.toUpperCase()}` : "es";
}

// The JSON is validated first. Walk its tokens to keep their original offsets, without
// treating object keys or the contents of metadata fields as translation values.
function* jsonStringValues(content, arb) {
  const tokens = /("(?:[^"\\]|\\[\s\S])*")(\s*:)?|[[\]{},]/g;
  let depth = 0;
  let ignoredDepth = -1;
  for (const token of content.matchAll(tokens)) {
    if (token[1]) {
      if (ignoredDepth !== -1) continue;
      const value = JSON.parse(token[1]);
      if (!token[2]) yield { value, offset: token.index + 1 };
      else if (value === "_meta" || value === "$schema" || (arb && value.startsWith("@"))) ignoredDepth = depth;
    } else if (token[0] === "{" || token[0] === "[") {
      depth++;
    } else {
      if (ignoredDepth === depth) ignoredDepth = -1;
      if (token[0] !== ",") depth--;
    }
  }
}

function* appleStringValues(content) {
  const clean = content.replace(/"(?:[^"\\]|\\[\s\S])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (token) => token.startsWith('"') ? token : blankPreservingLines(token));
  const entries = /"(?:[^"\\]|\\[\s\S])*"\s*=\s*"((?:[^"\\]|\\[\s\S])*)"\s*;/dg;
  const escapes = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
  for (const match of clean.matchAll(entries)) {
    const value = match[1].replace(/\\(U[\da-f]{4}|[nrt"\\])/gi, (raw, code) =>
      code[0] === "U" ? String.fromCharCode(Number.parseInt(code.slice(1), 16)) : escapes[code] ?? raw);
    yield { value, offset: match.indices[1][0] };
  }
}

async function stringValues(ctx, file, content) {
  if (/\.(?:json|arb)$/i.test(file)) {
    return await ctx.readJson(file) === null ? [] : jsonStringValues(content, /\.arb$/i.test(file));
  }
  if (/\.strings$/i.test(file)) return appleStringValues(content);
  if (/\.xml$/i.test(file)) return androidStringValues(content);
  return [{ value: content, offset: 0 }];
}

export const check = {
  id: "CHK-VAR-SPANISH",
  name: "Spanish Regional Variants (es-ES / es-MX / es-AR)",
  platform: "core",
  markets: ["es-ES", "es-MX", "es-AR", "es-419", "es"],
  severity: "warn",
  verify: "static",
  source: "https://www.rae.es/dpd/",
  description: "Audits Spanish copy for dialect precision: flags vosotros in Latin America, missing voseo in Argentine CTAs, and regional vocabulary mismatches.",

  async run(ctx) {
    const findings = [];
    const spanishFiles = ctx.findFiles((file) => spanishTag(file));

    if (spanishFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No Spanish localization resource files found." }];
    }

    for (const file of spanishFiles) {
      const tag = spanishTag(file);
      // A file for another country's Spanish (es-AR when only es-MX was asked for) is not part of the request.
      if (!localeInScope(ctx.markets, tag)) continue;
      const variant = tag === "es" ? ctx.markets.find((m) => m.toLowerCase().startsWith("es-")) ?? "es-ES" : tag;

      const content = await ctx.readFile(file);
      if (!content) continue;

      const locate = lineColumnLookup(content);
      for (const { value, offset } of await stringValues(ctx, file, content)) {
        if (!value.trim() || languageOfTarget(value, "es") === "en") continue;
        const { issues } = await lintVariant(value, variant);
        for (const issue of issues) {
          findings.push({
            id: this.id,
            status: "warn",
            file,
            line: locate(offset).line,
            snippet: issue.matchedText,
            message: `[${variant}] ${issue.message}`,
            fix: issue.suggestion,
            source: issue.source
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Spanish copy adheres to target regional dialect conventions." }];
  }
};
