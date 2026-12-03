// CHK-CORE-001: Hardcoded UI strings in UI templates / code
import {
  blankPreservingLines,
  isIgnoredUiLiteral,
  isNonShippedFile,
  lineColumnLookup,
  stripNonUiMarkup,
  uiResourceKey
} from "../context.mjs";
import { scanJsxText } from "../jsx-text.mjs";

/**
 * The keys of every Apple string catalogue in the project: .xcstrings (String Catalog) and .strings.
 * SwiftUI's Text("x") takes a LocalizedStringKey and looks "x" up at run time, so a key that is in a
 * catalogue is localised text, not a hardcoded string. Returns null when the project has no catalogue.
 */
async function appleCatalogueKeys(ctx) {
  const files = ctx.findFiles((f) => /\.(xcstrings|strings)$/i.test(f));
  if (files.length === 0) return null;
  const keys = new Set();
  for (const file of files) {
    if (/\.xcstrings$/i.test(file)) {
      const catalogue = await ctx.readJson(file);
      for (const key of Object.keys(catalogue?.strings ?? {})) keys.add(key);
    } else {
      const content = (await ctx.readFile(file)) ?? "";
      for (const match of content.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*=/gm)) keys.add(match[1]);
    }
  }
  return keys;
}

/**
 * Blank every `#Preview` macro's balanced `{ … }` block (preview copy never ships), keeping lines and
 * offsets. A file often has several previews. An unbalanced block and the text after it stay as they are.
 */
function blankSwiftPreviews(content) {
  const preview = /#Preview\b/g;
  let out = "";
  let from = 0;
  let match;
  while ((match = preview.exec(content)) !== null) {
    const start = content.indexOf("{", preview.lastIndex);
    if (start === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = start; i < content.length; i++) {
      if (content[i] === "{") depth++;
      else if (content[i] === "}" && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end === -1) break;
    out += content.slice(from, match.index) + blankPreservingLines(content.slice(match.index, end + 1));
    from = preview.lastIndex = end + 1;
  }
  return out + content.slice(from);
}

export const check = {
  id: "CHK-CORE-001",
  name: "Hardcoded UI Strings",
  platform: "core",
  severity: "error",
  verify: "static",
  source: "https://github.com/edvardchen/eslint-plugin-i18next",
  description: "Detects raw literal text in UI components instead of localized lookup wrappers.",
  // A JSX literal is one defect. CHK-WEB-002 reports it too and always runs when the project has JSX
  // files, so the engine lists a finding at the same place under CHK-WEB-002 only (engine.mjs).
  yieldsTo: "CHK-WEB-002",

  async run(ctx) {
    const findings = [];
    const uiFiles = ctx.findFiles((f) =>
      /\.(jsx|tsx|swift|kt|dart)$/i.test(f) &&
      !isNonShippedFile(f) &&
      !(/\.kt$/i.test(f) && /(?:^|\/)androidTest\//.test(f)) &&
      !(/\.swift$/i.test(f) && /(?:^|\/)[\w.-]*Tests\//.test(f)) &&
      !/(?:Preview|Previews)\.swift$/i.test(f)
    );

    if (uiFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No UI component files (.jsx, .tsx, .swift, .kt, .dart) found." }];
    }

    const swiftRegex = /\bText\(\s*"([^"\\\r\n]*)"\s*\)/g;
    const composeRegex = /\bText\(\s*text\s*=\s*"([^"$\\\r\n]*)"\s*\)/g;
    const flutterRegex = /\bText\(\s*(?:"([^"$\\\r\n]*)"|'([^'$\\\r\n]*)')\s*(?:,|\))/g;

    let catalogueKeys;

    for (const file of uiFiles) {
      const original = await ctx.readFile(file);
      if (!original) continue;
      const locate = lineColumnLookup(original);
      if (/\.[jt]sx$/i.test(file)) {
        for (const { text, offset, snippet } of scanJsxText(original, { skipShortSingleWord: true })) {
          const { line, col } = locate(offset);
          findings.push({
            id: this.id,
            status: "fail",
            file,
            line,
            column: col,
            snippet,
            message: `Raw literal UI string "${text}" found in JSX.`,
            fix: `Wrap in translation hook (e.g. {t('${uiResourceKey(text, "ui.message")}')}).`
          });
        }
        continue;
      }
      let content = stripNonUiMarkup(original);
      if (file.endsWith(".swift")) content = blankSwiftPreviews(content);
      let match;
      if (file.endsWith(".swift")) {
        while ((match = swiftRegex.exec(content)) !== null) {
          const raw = match[1].trim();
          if (isIgnoredUiLiteral(raw, { skipShortSingleWord: true })) continue;
          if (catalogueKeys === undefined) catalogueKeys = await appleCatalogueKeys(ctx);
          // The key is in a catalogue: SwiftUI localises it. Its translations are CHK-IOS-001's subject.
          if (catalogueKeys?.has(match[1])) continue;
          const { line, col } = locate(match.index);
          findings.push({
            id: this.id,
            status: "fail",
            file,
            line,
            column: col,
            snippet: match[0],
            message: catalogueKeys
              ? `SwiftUI Text("${raw}") is not a key in the project's string catalogues, so it shows this text in every language.`
              : `Hardcoded SwiftUI Text("${raw}").`,
            fix: catalogueKeys
              ? `Add "${raw}" to the String Catalog (Xcode extracts it at build), or use Text(verbatim:) for text that must not be translated.`
              : `Use String(localized: "${raw}") or a LocalizedStringKey.`
          });
        }
      } else if (file.endsWith(".kt")) {
        while ((match = composeRegex.exec(content)) !== null) {
          const raw = match[1].trim();
          if (isIgnoredUiLiteral(raw, { skipShortSingleWord: true })) continue;
          const { line, col } = locate(match.index);
          findings.push({
            id: this.id,
            status: "fail",
            file,
            line,
            column: col,
            snippet: match[0],
            message: `Hardcoded Compose Text("${raw}").`,
            fix: `Use stringResource(R.string.${uiResourceKey(raw, "message")}).`
          });
        }
      } else if (file.endsWith(".dart")) {
        while ((match = flutterRegex.exec(content)) !== null) {
          const raw = (match[1] ?? match[2]).trim();
          if (isIgnoredUiLiteral(raw, { skipShortSingleWord: true })) continue;
          const { line, col } = locate(match.index);
          findings.push({
            id: this.id,
            status: "fail",
            file,
            line,
            column: col,
            snippet: match[0],
            message: `Hardcoded Flutter Text('${raw}').`,
            fix: `Use AppLocalizations.of(context)!.${uiResourceKey(raw, "message")}.`
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "No hardcoded UI strings detected in scanned components." }];
  }
};
