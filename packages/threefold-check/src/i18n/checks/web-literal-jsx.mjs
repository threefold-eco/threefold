// CHK-WEB-002: Untranslated Literal JSX Strings
import { isNonShippedFile, lineColumnLookup, uiResourceKey } from "../context.mjs";
import { scanJsxText } from "../jsx-text.mjs";

export const check = {
  id: "CHK-WEB-002",
  name: "Raw JSX String Detection",
  platform: "web",
  severity: "error",
  verify: "static",
  source: "https://formatjs.io/docs/tooling/lint/",
  description: "Detects untranslated literal copy inside React JSX / TSX component trees.",

  async run(ctx) {
    const jsxFiles = ctx.findFiles((f) =>
      /\.(jsx|tsx)$/i.test(f) &&
      !isNonShippedFile(f)
    );

    if (jsxFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No React JSX / TSX files found." }];
    }

    const findings = [];

    for (const file of jsxFiles) {
      const original = await ctx.readFile(file);
      if (!original) continue;
      const locate = lineColumnLookup(original);
      for (const { text, offset, snippet } of scanJsxText(original)) {
        const { line, col } = locate(offset);
        findings.push({
          id: this.id,
          status: "fail",
          file,
          line,
          column: col,
          snippet,
          message: `Untranslated literal string "${text}" in JSX.`,
          fix: `Use a translation hook: {t('${uiResourceKey(text, "ui.message")}')} or <FormattedMessage />.`
        });
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "No untranslated literal JSX strings detected." }];
  }
};
