// CHK-IOS-002: Legacy .strings and .stringsdict syntax
import { localeInScope, normalizeLocaleTag } from "../resolve-target.mjs";

// Removes the comments that sit outside quoted strings on one line. `opensComment` is true when a
// "/*" is left open, so the following lines are inside that comment.
function stripTrailingComment(line) {
  let code = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      code += ch;
      if (ch === "\\") code += line[++i] ?? "";
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === "/" && line[i + 1] === "/") break;
    if (ch === "/" && line[i + 1] === "*") {
      const close = line.indexOf("*/", i + 2);
      if (close < 0) return { code, opensComment: true };
      i = close + 1;
      continue;
    }
    if (ch === '"') inQuote = true;
    code += ch;
  }
  return { code, opensComment: false };
}

export const check = {
  id: "CHK-IOS-002",
  name: "iOS .strings & .stringsdict Syntax",
  platform: "ios",
  severity: "blocker",
  verify: "static",
  source: "https://developer.apple.com/documentation/xcode/localizing-and-varying-text-with-a-string-catalog",
  description: "Validates syntax in .strings and .stringsdict files (semicolons, quotation marks, comments, plist structure).",

  async run(ctx) {
    const stringsFiles = ctx.findFiles((f) => f.endsWith(".strings") || f.endsWith(".stringsdict"));
    if (stringsFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No iOS .strings or .stringsdict files found." }];
    }

    const findings = [];

    const baseLanguage = normalizeLocaleTag(ctx.baseLocale || "en").split("-")[0];

    for (const file of stringsFiles) {
      // A locale's file outside --markets is not part of the request. Base.lproj and the base language's own file
      // stay: every market builds on them.
      const lproj = /(?:^|\/)([^/]+)\.lproj\//.exec(file)?.[1];
      if (lproj && lproj !== "Base" && normalizeLocaleTag(lproj).split("-")[0] !== baseLanguage && !localeInScope(ctx.markets, lproj)) continue;
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (file.endsWith(".strings")) {
        const lines = content.split("\n");
        let inMultiComment = false;

        for (let i = 0; i < lines.length; i++) {
          const raw = lines[i].trim();
          const lineNum = i + 1;

          if (!raw || raw.startsWith("//")) continue;
          if (raw.startsWith("/*") && raw.endsWith("*/")) continue;
          if (raw.startsWith("/*")) {
            inMultiComment = true;
            continue;
          }
          if (inMultiComment) {
            if (raw.includes("*/")) inMultiComment = false;
            continue;
          }
          // A comment after the entry ("key" = "value"; // note) is valid syntax
          const { code, opensComment } = stripTrailingComment(raw);
          if (opensComment) inMultiComment = true;
          const line = code.trim();

          // Expected pattern: "key" = "value";
          if (!line.endsWith(";")) {
            findings.push({
              id: this.id,
              status: "fail",
              file,
              line: lineNum,
              snippet: line,
              message: `Missing terminating semicolon in .strings file at line ${lineNum}.`,
              fix: `Add ';' to the end of the line: "${line};"`
            });
            continue;
          }

          // Check for balanced quotes
          const quoteCount = (line.match(/"/g) || []).length;
          // Note: escaped quotes \" don't count toward unclosed string delimiters
          const unescapedQuoteCount = (line.replace(/\\"/g, "").match(/"/g) || []).length;
          if (unescapedQuoteCount % 2 !== 0) {
            findings.push({
              id: this.id,
              status: "fail",
              file,
              line: lineNum,
              snippet: line,
              message: `Unmatched quotation marks at line ${lineNum}.`,
              fix: "Ensure all strings have properly closed and escaped quotes."
            });
          }
        }
      } else if (file.endsWith(".stringsdict")) {
        // Validate XML plist
        if (!content.includes("<!DOCTYPE plist") && !content.includes("<plist")) {
          findings.push({
            id: this.id,
            status: "fail",
            file,
            message: "Invalid .stringsdict file: missing <plist> root element.",
            fix: "Ensure valid XML plist header and structure."
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "All .strings and .stringsdict files have valid syntax." }];
  }
};
