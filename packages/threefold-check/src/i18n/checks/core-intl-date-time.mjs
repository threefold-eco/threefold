// CHK-CORE-009: Intl Date & Time Formatting
import { cutText } from "#core/cut-text.mjs";
import { lineColumnLookup } from "../context.mjs";
import { baseJsonLocale, localeInScope, localeJsonGroup } from "../resolve-target.mjs";

// A rigid pattern is only a defect where a person reads the result. "YYYY-MM-DD" for an API query, a file name,
// a cache key, a date input's value or a test is a machine format and is right in every locale.
const RIGID_DATE_PATTERN = /["'](MM\/DD\/YYYY|DD\/MM\/YYYY|YYYY-MM-DD|MM-DD-YYYY)["']/g;
const MANUAL_DATE_CONCAT = /\b(?:getMonth\(\)|getDate\(\)|getFullYear\(\))\s*\+\s*["'][/-]["']/g;
// A date format written into a locale file's value: only a US or day-first pattern. Writing "YYYY-MM-DD" in a hint
// ("Enter the date as YYYY-MM-DD") is ISO and the same in every language.
const LOCALE_VALUE_PATTERN = /\b(?:MM\/DD\/YYYY|DD\/MM\/YYYY|MM-DD-YYYY)\b/;

const STATEMENT_WINDOW = 240;
const TEXT_NAMES = "title|label|placeholder|aria-label|alt|text|tooltip|description|caption|helperText|subtitle|heading|message";
// The text of the statement before the pattern decides. Each of these says the formatted date goes on screen:
// as a child of a JSX element ({date.format("...")} after a tag, not "=> {"), as a text-like attribute
// (title={...}, placeholder="..."), or as a text-like property or variable (label: ..., const title = ...).
// A later attribute or property ("title" then "date=") is not carried over: its own name decides.
// BUG-400: "shown to a person" is read from the text of the statement before the pattern, because the check has no parser
// and does not follow a value from where it is formatted to where it is shown. A date formatted into a variable and
// rendered three statements later is not flagged. Remove when the check reads source files with a real parser (data flow).
const SHOWN_TO_PERSON = [
  /(?<![=\-])>\s*\{[^{};]*$/,
  new RegExp(`\\b(?:${TEXT_NAMES})=\\{?(?:(?!\\s[\\w:-]+=)[^{};])*$`),
  new RegExp(`\\b(?:${TEXT_NAMES})\\s*(?::|(?<![=!<>])=(?!=))\\s*(?:(?!,\\s*["']?[\\w-]+["']?\\s*:|\\s[\\w:-]+=)[^;{}])*$`)
];
// The call of a display function that is still open where the pattern stands: Text("..."), toast.success(...), t(...).
const DISPLAY_CALL = /\b(?:Text|Label|setText|setTitle|setLabel|showToast|Snackbar|Toast|(?:toast|alert|Alert|message|notification|notify)(?:\.\w+)?|t|i18n\.t)\s*\(/g;

function insideOpenCall(before, call) {
  let depth = 0;
  for (let i = call.index + call[0].length - 1; i < before.length; i++) {
    if (before[i] === "(") depth++;
    else if (before[i] === ")" && --depth === 0) return false;
  }
  return depth > 0;
}

/** Whether the value written at `index` ends up on screen, judged from the statement that holds it. */
export function isShownToPerson(content, index) {
  let before = content.slice(Math.max(0, index - STATEMENT_WINDOW), index);
  const cut = Math.max(before.lastIndexOf(";"), before.lastIndexOf("\n\n"));
  if (cut >= 0) before = before.slice(cut + 1);
  return SHOWN_TO_PERSON.some((shown) => shown.test(before)) || [...before.matchAll(DISPLAY_CALL)].some((call) => insideOpenCall(before, call));
}

function* flatStrings(node, prefix = "") {
  for (const [key, value] of Object.entries(node ?? {})) {
    if (key === "_meta" || key === "$schema") continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) yield* flatStrings(value, path);
    else if (typeof value === "string") yield [path, value];
  }
}

export const check = {
  id: "CHK-CORE-009",
  name: "Intl Date & Time Formatting",
  platform: "core",
  severity: "warn",
  verify: "static",
  source: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat",
  description: "Detects rigid hardcoded date/time formatting patterns (e.g. MM/DD/YYYY) shown to a person instead of locale-aware formatting. Machine formats (an API, a file name, a date input value) are not flagged.",

  async run(ctx) {
    const findings = [];
    const sourceFiles = ctx.findFiles((f) =>
      /\.(js|jsx|ts|tsx|swift|kt|dart)$/i.test(f) &&
      !f.includes(".test.") &&
      !f.includes(".spec.") &&
      !f.includes("test/")
    );

    if (sourceFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No source files found to evaluate date formatting." }];
    }

    for (const file of sourceFiles) {
      const content = await ctx.readFile(file);
      if (!content) continue;
      const locate = lineColumnLookup(content);

      for (const match of content.matchAll(RIGID_DATE_PATTERN)) {
        if (!isShownToPerson(content, match.index)) continue;
        const { line, col } = locate(match.index);
        findings.push({
          id: this.id,
          status: "warn",
          file,
          line,
          column: col,
          snippet: match[0],
          message: `Rigid date format string ${match[0]} found where the date is shown to a person. Different locales expect different date orders (e.g. YYYY/MM/DD in Japan, DD.MM.YYYY in Germany).`,
          fix: `Use Intl.DateTimeFormat(locale, options) or date.toLocaleDateString(locale).`
        });
      }

      for (const match of content.matchAll(MANUAL_DATE_CONCAT)) {
        const { line, col } = locate(match.index);
        findings.push({
          id: this.id,
          status: "warn",
          file,
          line,
          column: col,
          snippet: match[0],
          message: "Manual string concatenation of Date components detected.",
          fix: `Use Intl.DateTimeFormat(locale, options) for locale-aware date output.`
        });
      }
    }

    // A locale file's value is always shown. A target language that repeats the base language's rigid pattern
    // was not localised: the German file says MM/DD/YYYY.
    const groups = new Map();
    for (const file of ctx.findFiles((f) => /\.json$/i.test(f) && (f.includes("locale") || f.includes("i18n") || f.includes("message")))) {
      const entry = localeJsonGroup(file);
      if (!entry) continue;
      if (!groups.has(entry.group)) groups.set(entry.group, new Map());
      groups.get(entry.group).set(entry.locale, file);
    }
    for (const [dir, locales] of groups) {
      const baseLocale = baseJsonLocale(locales, ctx.baseLocale) ?? (dir.includes("*") ? null : locales.keys().next().value);
      if (!baseLocale) continue;
      const base = new Map(flatStrings(await ctx.readJson(locales.get(baseLocale))));
      for (const [locale, file] of locales) {
        if (locale === baseLocale || !localeInScope(ctx.markets, locale)) continue;
        for (const [key, value] of flatStrings(await ctx.readJson(file))) {
          const pattern = LOCALE_VALUE_PATTERN.exec(value)?.[0];
          if (!pattern || base.get(key) !== value) continue;
          findings.push({
            id: this.id,
            status: "warn",
            file,
            snippet: `"${key}": "${cutText(value, 60)}"`,
            message: `Rigid date format ${pattern} in key "${key}" of "${locale}" is the same text as in "${baseLocale}": it was not localised.`,
            fix: `Write the date order of "${locale}" in "${key}", or show the date with Intl.DateTimeFormat.`
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "No rigid hardcoded date formatting patterns detected." }];
  }
};
