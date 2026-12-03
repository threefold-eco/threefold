// CHK-WEB-003: HTML lang Attribute Conformance
import { isNonShippedFile } from "../context.mjs";
import { normalizeTargetLocale } from "../resolve-target.mjs";

const LAYOUT_FILE_RE = /(?:^|\/)(?:(?:[A-Za-z]*layout|_document)\.(?:jsx|tsx|js|ts|astro|svelte)|\+layout\.svelte|root\.(?:jsx|tsx)|app\.html|index\.html)$/i;
const HTML_TAG_RE = /<html(?=\s|>)((?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*)>/i;
const LANG_ATTR_RE = /(?:^|\s)(?:[:]|v-bind:)?lang\s*=\s*(?:["'][^"'\s][^"']*["']|\{(?!\s*(?:"\s*"|'\s*'|undefined|null)?\s*\})[^}]+\})/i;
const STATIC_LANG_RE = /(?:^|\s)(?:[:]|v-bind:)?lang\s*=\s*["']([^"'\s][^"']*)["']/i;
const DIR_ATTR_RE = /(?:^|\s)(?:[:]|v-bind:)?dir\s*=\s*(?:["']([^"'\s][^"']*)["']|\{(?!\s*(?:"\s*"|'\s*'|undefined|null)?\s*\})[^}]+\})/i;
const STATIC_DIR_RE = /(?:^|\s)(?:[:]|v-bind:)?dir\s*=\s*["']([^"'\s][^"']*)["']/i;
const RTL_LANGS = new Set(["ar", "he", "iw", "fa", "ur"]);

export const check = {
  id: "CHK-WEB-003",
  name: "HTML lang Attribute Conformance",
  platform: "web",
  severity: "blocker",
  verify: "static",
  source: "https://www.w3.org/WAI/WCAG21/Understanding/language-of-page.html",
  description: "Ensures root <html> element declares a valid dynamic or localized lang attribute (WCAG 2.1 3.1.1) and dir=\"rtl\" for RTL locales.",

  async run(ctx) {
    const layoutFiles = ctx.findFiles((f) => LAYOUT_FILE_RE.test(f) && !isNonShippedFile(f));

    if (layoutFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No root layout or HTML template files found." }];
    }

    const rtlMarkets = (ctx.markets ?? []).filter((m) => RTL_LANGS.has(normalizeTargetLocale(m).toLowerCase().split("-")[0]));
    const parsedLayouts = [];

    for (const file of layoutFiles) {
      const raw = await ctx.readFile(file);
      if (!raw) continue;

      const content = raw
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(?<!:)\/\/.*/g, "");

      const htmlTagMatch = content.match(HTML_TAG_RE);
      if (!htmlTagMatch) continue;
      parsedLayouts.push({ file, htmlTag: htmlTagMatch[0], attrs: htmlTagMatch[1] });
    }

    if (parsedLayouts.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No root <html> element found in layout files." }];
    }

    const findings = [];
    const hasDedicatedRtlLayout = parsedLayouts.some(({ attrs }) => {
      const staticDir = STATIC_DIR_RE.exec(attrs)?.[1]?.trim().toLowerCase();
      const staticLang = STATIC_LANG_RE.exec(attrs)?.[1]?.trim().toLowerCase();
      return (
        staticDir === "rtl"
        || Boolean(staticLang && RTL_LANGS.has(staticLang.split("-")[0]) && DIR_ATTR_RE.test(attrs))
        || (!staticLang && DIR_ATTR_RE.test(attrs) && !staticDir)
      );
    });

    for (const { file, htmlTag, attrs } of parsedLayouts) {
      if (!LANG_ATTR_RE.test(attrs)) {
        findings.push({
          id: this.id,
          status: "fail",
          file,
          snippet: htmlTag,
          message: "Root <html> element is missing 'lang' attribute.",
          fix: "Add lang={locale} or lang=\"en\" to <html lang=...> in root layout."
        });
      }

      const staticLang = STATIC_LANG_RE.exec(attrs)?.[1]?.trim().toLowerCase();
      const langBase = staticLang ? staticLang.split("-")[0] : null;
      const fileIsRtl = Boolean(langBase && RTL_LANGS.has(langBase));
      const fileIsStaticLtr = Boolean(langBase && !RTL_LANGS.has(langBase));
      const needsRtlDir = fileIsRtl || (rtlMarkets.length > 0 && (!fileIsStaticLtr || !hasDedicatedRtlLayout));

      if (needsRtlDir) {
        const hasDir = DIR_ATTR_RE.test(attrs);
        const staticDir = STATIC_DIR_RE.exec(attrs)?.[1]?.trim().toLowerCase();
        if (!hasDir) {
          findings.push({
            id: this.id,
            status: "fail",
            file,
            snippet: htmlTag,
            message: `Root <html> element is missing 'dir="rtl"' (or dynamic dir) for RTL locale${rtlMarkets.length ? ` (${rtlMarkets.join(", ")})` : ""}.`,
            fix: 'Add dir="rtl" (or dynamic dir={isRtl ? "rtl" : "ltr"}) to <html> in root layout.'
          });
        } else if (staticDir && staticDir !== "rtl" && (fileIsRtl || !hasDedicatedRtlLayout)) {
          findings.push({
            id: this.id,
            status: "fail",
            file,
            snippet: htmlTag,
            message: `Root <html> element declares dir="${staticDir}" instead of dir="rtl" for RTL locale${rtlMarkets.length ? ` (${rtlMarkets.join(", ")})` : ""}.`,
            fix: 'Set dir="rtl" (or dynamic dir={isRtl ? "rtl" : "ltr"}) on <html> in root layout.'
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "Root <html> tags configure the lang attribute." }];
  }
};
