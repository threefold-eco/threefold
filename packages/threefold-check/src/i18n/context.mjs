// Project context for i18n checks: provides read-only access to files,
// detected platforms, target markets, and helper utilities.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import ignore from "ignore";
import { normalizeTargetLocale } from "./resolve-target.mjs";

// Skip files larger than 10 MB so ML weights, SQLite databases or giant JSONL dumps cannot OOM the scanner.
const MAX_READ_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_ENTRY_BYTES = 512 * 1024;

const ALLOWED_DOT_DIRS = new Set([".well-known"]);

const IGNORED_DIRS = new Set([
  ".git",
  ".svn",
  ".hg",
  "node_modules",
  ".next",
  "build",
  "dist",
  "out",
  ".turbo",
  ".cache",
  "coverage",
  "derived_data",
  ".build",
  "DerivedData",
  ".gradle",
  "test-results",
  "test-reports",
  "playwright-report",
  ".dart_tool",
  "worktrees",
  ".worktree-preservation"
]);

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function isPrimaryManifest(file, name) {
  const parts = file.split("/");
  if (parts.at(-1) !== name) return false;
  if (parts.some((part) => /^(?:test|tests|testing|androidTest|unitTest|debug|benchmark|benchmarks|preview|previews|fixtures|samples|example|examples)$/i.test(part))) return false;
  if (name === "AndroidManifest.xml") {
    const src = parts.lastIndexOf("src");
    if (src !== -1 && parts[src + 1] !== "main") return false;
  }
  return true;
}

/**
 * Walk directory recursively and collect all relative file paths.
 */
async function walkFiles(dir, rootDir = dir, parents = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  const results = [];
  let rules = parents;
  try {
    const text = await readFile(join(dir, ".gitignore"), "utf8");
    rules = [...parents, { dir, matcher: ignore().add(text) }];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".DS_Store")) continue;
    const path = join(dir, entry.name);
    let ignored = false;
    for (const { dir: base, matcher } of rules) {
      const result = matcher.test(relative(base, path).split("\\").join("/") + (entry.isDirectory() ? "/" : ""));
      if (result.ignored) ignored = true;
      else if (result.unignored) ignored = false;
    }
    if (ignored) continue;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith(".") && !ALLOWED_DOT_DIRS.has(entry.name)) continue;
      const sub = await walkFiles(path, rootDir, rules);
      results.push(...sub);
    } else if (entry.isFile()) {
      results.push(relative(rootDir, join(dir, entry.name)));
    }
  }

  return results;
}

// A shop has a cart page (in any language), a Shopify theme, or a WooCommerce folder: the shop checks (CHK-SHOP-*) apply to it.
// BUG-801: a shop is found from these names and packages only; a hosted checkout with none of them gets no shop check.
// Routes and pages are lower case: a component called Cart is not a shop by itself.
const SHOP_PATH_RE = /(?:^|\/)(?:cart|basket|warenkorb|panier|carrito|carrello|winkelmand|koszyk|cesta|varukorg|kundvagn|indkobskurv|handlekurv|ostoskori|kosik|sepet|カート|장바구니|购物车)(?:\/|\.[a-z0-9]+$)|(?:^|\/)layout\/theme\.liquid$|(?:^|\/)woocommerce\//;
const SHOP_DEPENDENCY_RE = /^(?:@shopify\/(?:hydrogen|hydrogen-react|storefront-api-client)|@medusajs\/|@commercetools\/|@vercel\/commerce|snipcart|saleor|woocommerce|@woocommerce\/|swell-js|@swell\/|commerce-sdk|@bigcommerce\/|use-shopping-cart)/;

/**
 * Detect platforms present in the project.
 */
function detectPlatforms(files) {
  const platforms = new Set();

  for (const file of files) {
    const f = file.toLowerCase();
    if (f.endsWith(".xcstrings") || f.includes(".lproj/") || f.endsWith(".xcodeproj") || isPrimaryManifest(file, "Info.plist")) {
      platforms.add("ios");
    }
    if (f.startsWith("android/") || f.includes("res/values") || f.endsWith("androidmanifest.xml")) {
      platforms.add("android");
    }
    if (f.endsWith("package.json") || f.endsWith(".jsx") || f.endsWith(".tsx") || f.endsWith(".astro") || f.endsWith(".svelte") || f.includes("next.config") || f.includes("i18n") || f.includes("locale") || f.includes("message") || f.endsWith(".html") || /(?:^|\/)(?:[a-z]*layout|_document|root)\.(?:js|ts)$/.test(f)) {
      platforms.add("web");
    }
    if (SHOP_PATH_RE.test(file) && !isNonShippedFile(file)) platforms.add("shop");
    if (f.endsWith(".arb") || f.endsWith("l10n.yaml") || f.endsWith("pubspec.yaml")) {
      platforms.add("flutter");
    }
    if (f.startsWith("fastlane/") || f.includes("fastlane/metadata/") || f.startsWith("data/store/") || f.includes("/data/store/") || f.startsWith("store/") || f.endsWith("store-listing.json") || f.endsWith("store_listing.json")) {
      platforms.add("store");
    }
  }

  // Cross-platform core is always applicable
  platforms.add("core");
  return platforms;
}

/**
 * Create a read-only project context for running i18n checks.
 *
 * @param {string} projectDir - Path to the project root directory
 * @param {object} options - markets, baseLocale, and excludePaths (gitignore-style patterns for domain or generated data)
 */
export async function createProjectContext(projectDir, { markets = [], baseLocale = "en", excludePaths = [] } = {}) {
  const root = resolve(projectDir);
  const exclusions = ignore().add(excludePaths);
  const files = (await walkFiles(root)).filter((file) => !exclusions.ignores(file));
  const fileCache = new Map();
  let fileCacheBytes = 0;
  const jsonCache = new Map();

  const marketList = Array.isArray(markets)
    ? markets
    : typeof markets === "string" && markets.trim()
      ? markets.split(",").map((m) => m.trim()).filter(Boolean)
      : [];

  const platforms = detectPlatforms(files);
  for (const file of files.filter((f) => /(^|\/)package\.json$/.test(f))) {
    try {
      const pkg = JSON.parse(stripBom(await readFile(join(root, file), "utf8")));
      if ([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})].some((name) => SHOP_DEPENDENCY_RE.test(name)) && !isNonShippedFile(file)) platforms.add("shop");
      if (pkg.dependencies?.["react-native"] || pkg.devDependencies?.["react-native"] || pkg.dependencies?.expo || pkg.devDependencies?.expo) platforms.add("react-native");
    } catch {
      // An unreadable or invalid package.json adds no platform hints; the other files still count.
    }
  }
  if (!platforms.has("react-native")) {
    for (const file of files.filter((f) => /(^|\/)app\.json$/.test(f) && !isNonShippedFile(f))) {
      try {
        const appCfg = JSON.parse(stripBom(await readFile(join(root, file), "utf8")));
        if (appCfg?.expo && typeof appCfg.expo === "object") {
          platforms.add("react-native");
          break;
        }
      } catch {
        // An unreadable or invalid app.json adds no platform hints; the other files still count.
      }
    }
  }

  const getFileContent = async (relPath) => {
    if (fileCache.has(relPath)) return fileCache.get(relPath);
    try {
      const abs = join(root, relPath);
      const info = await stat(abs);
      if (info.size > MAX_READ_BYTES) {
        fileCache.set(relPath, null);
        return null;
      }
      const buf = await readFile(abs);
      if (buf.length > MAX_READ_BYTES || buf.includes(0)) {
        fileCache.set(relPath, null);
        return null;
      }
      const content = stripBom(buf.toString("utf8"));
      if (buf.length <= MAX_CACHE_ENTRY_BYTES && fileCacheBytes + buf.length <= MAX_CACHE_BYTES) {
        fileCache.set(relPath, content);
        fileCacheBytes += buf.length;
      }
      return content;
    } catch {
      fileCache.set(relPath, null);
      return null;
    }
  };

  const getJson = async (relPath) => {
    if (jsonCache.has(relPath)) return jsonCache.get(relPath);
    const content = await getFileContent(relPath);
    if (content === null) {
      jsonCache.set(relPath, null);
      return null;
    }
    try {
      const parsed = JSON.parse(content);
      jsonCache.set(relPath, parsed);
      return parsed;
    } catch {
      jsonCache.set(relPath, null);
      return null;
    }
  };

  const hasFile = (relPath) => files.includes(relPath);

  const glob = (pattern) => {
    // Collapse consecutive ** segments so patterns like **/**/** cannot cause super-linear regex backtracking.
    const normalized = String(pattern)
      .replace(/\*{2,}/g, "**")
      .replace(/(?:\*\*\/)+(?=\*\*)/g, "")
      .replace(/(?:\*\*\/)+/g, "**/");
    // Basic glob pattern matcher (* and **)
    const regexStr = normalized
      .replace(/\./g, "\\.")
      .replace(/\*\*/g, ".*")
      .replace(/(?<!\.)\*/g, "[^/]*");
    const regex = new RegExp(`^${regexStr}$`);
    return files.filter((f) => regex.test(f));
  };

  return {
    root,
    files,
    // Market codes ("jp", "br", "es_MX") become locale tags here, so every check reads a language from them.
    markets: marketList.map(normalizeTargetLocale),
    // The codes as the caller typed them, in the same order: the report is keyed by these.
    requestedMarkets: [...marketList],
    baseLocale,
    platforms,
    readFile: getFileContent,
    readJson: getJson,
    hasFile,
    glob,
    findFiles: (predicate) => files.filter(predicate),
    getLines: async (relPath) => {
      const content = await getFileContent(relPath);
      return content ? content.split("\n") : [];
    }
  };
}

/** Locate findings without scanning from the start of the file for every match. */
export function lineColumnLookup(text) {
  let lineStarts;
  return (index) => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let newline = text.indexOf("\n"); newline !== -1; newline = text.indexOf("\n", newline + 1)) {
        lineStarts.push(newline + 1);
      }
    }
    let low = 0;
    let high = lineStarts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (lineStarts[mid] <= index) low = mid;
      else high = mid;
    }
    return { line: low + 1, col: index - lineStarts[low] + 1 };
  };
}

/**
 * True when a JSX literal is the whole text of a link to another site and is that site's own name:
 * <a href="https://www.acmecloud.io/x">AcmeCloud</a>. A brand name stays the same in every language, so
 * it is not copy to translate. Only the registrable label of the host counts ("acmecloud", not "www" or
 * "shop"), so <a href="https://shop.acmecloud.io">Shop</a> is still copy.
 *
 * @param {string} content - original JSX source
 * @param {number} opening - index of the "<" that opens the link
 * @param {number} tagEnd - index after the opening tag
 * @param {number} end - index of the "<" that starts the next tag
 * @param {string} text - the literal between them
 */
export function isNameOfLinkedSite(content, opening, tagEnd, end, text) {
  if (!content.startsWith("</a>", end)) return false;
  const tag = content.slice(opening, tagEnd);
  const host = /^<a\s[\s\S]*?\bhref\s*=\s*["']https?:\/\/([^/"'?#:]+)/.exec(tag)?.[1]?.toLowerCase();
  if (!host) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  // "acmecloud.co.uk": a two-letter country code after a generic second level puts the name one label earlier.
  const secondLevel = labels.length > 2 && labels.at(-1).length === 2 && /^(?:co|com|org|net|ac|gov|edu)$/.test(labels.at(-2));
  const name = labels.at(secondLevel ? -3 : -2).replace(/[^a-z0-9]/g, "");
  return name.length > 0 && name === text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const NON_SHIPPED_DIR_RE = /(?:^|\/)(?:test|tests|__tests__|__mocks__|stories|fixtures|examples|docs|e2e|\.storybook)\//i;
const NON_SHIPPED_FILE_RE = /\.(?:test|spec|stories|mock)\./i;

/** True when a relative file path belongs to tests, stories, fixtures, examples, or docs rather than shipped UI. */
export function isNonShippedFile(file) {
  return NON_SHIPPED_DIR_RE.test(file) || NON_SHIPPED_FILE_RE.test(file);
}

/** Blank a matched substring while preserving length and newlines so source line/column indexes stay exact. */
export function blankPreservingLines(text) {
  return text.replace(/[^\n]/g, " ");
}

/**
 * Strip comments, non-UI tags (svg, style, script, code, pre, kbd, samp), and localization wrappers (<Trans>)
 * while preserving line numbers and character offsets.
 */
export function stripNonUiMarkup(content) {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, blankPreservingLines)
    // Not the "//" of a URL: before, a literal after href="https://…" on the same line was stripped.
    .replace(/(?<!:)\/\/.*/g, blankPreservingLines)
    .replace(/<svg[\s\S]*?<\/svg>/gi, blankPreservingLines)
    .replace(/<style[\s\S]*?<\/style>/gi, blankPreservingLines)
    .replace(/<script[\s\S]*?<\/script>/gi, blankPreservingLines)
    .replace(/<code[\s\S]*?<\/code>/gi, blankPreservingLines)
    .replace(/<pre[\s\S]*?<\/pre>/gi, blankPreservingLines)
    .replace(/<kbd[\s\S]*?<\/kbd>/gi, blankPreservingLines)
    .replace(/<samp[\s\S]*?<\/samp>/gi, blankPreservingLines)
    .replace(/<Trans(?:\s[^>]*)?>[\s\S]*?<\/Trans>/g, blankPreservingLines);
}

/** True when extracted text is a code token, URL, number, entity, semver, or technical identifier rather than UI copy. */
export function isIgnoredUiLiteral(str, { skipShortSingleWord = false } = {}) {
  const s = str.trim();
  if (!/\p{L}/u.test(s)) return true;
  // Two characters can be a full label in another script, such as Japanese 設定.
  if (s.length < 3 && !/(?=\p{L})\P{Script_Extensions=Latin}/u.test(s)) return true;
  if (/^https?:\/\//.test(s)) return true;
  if (/^v?\d+(?:\.\d+)+(?:-[a-z0-9.-]+)?$/i.test(s)) return true;
  if (/^[A-Z0-9_-]+$/.test(s)) return true; // UPPER_CASE constant
  if (/^[a-z]+[A-Z0-9]/.test(s)) return true; // camelCase / TS expression
  if (/^[a-z_][a-z0-9_]*\.[a-z_]/i.test(s)) return true; // member access like c.chapterIndex
  if (/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+$/.test(s)) return true; // snake_case or kebab-case identifier
  // Only match actual JS/TS syntax forms, never ordinary English prose words like "type", "return", "export", "import", "let", or "extends".
  if (/^(?:export\s+)?(?:return|const|let|var|import|export|interface|type)\s+[A-Za-z_$][\w$]*\s*[=:{(]/.test(s)) return true;
  if (/^\s*(?:import|export)\s+\{/.test(s)) return true;
  if (/\b(?:typeof|instanceof)\s+[A-Za-z_$][\w$]*/.test(s)) return true;
  if (/\b[A-Z][A-Za-z0-9_$]*\s+(?:extends|implements)\s+[A-Z][A-Za-z0-9_$]*/.test(s)) return true;
  if (/^&[a-z]+;$/i.test(s)) return true; // HTML entity
  if (/^(?:[#@][\p{L}\p{N}_]+[\s,;|]*)+$/u.test(s)) return true; // hashtags and @mentions only: names, not copy (BUG-503)
  if (/^(?:JSON|HTML|CSS|URL|URI|ID|API|SDK|UUID|UTF-8|ASCII|GitHub|Node\.js|React|Next\.js|TypeScript|JavaScript)$/i.test(s)) return true;
  if (skipShortSingleWord) {
    if (/^(?:OK|Cancel|Loading\.\.\.)$/i.test(s)) return true;
    if (!s.includes(" ") && s.length < 15 && /^[a-zA-Z0-9_-]+$/.test(s)) return true;
  }
  return false;
}

/** Preserve useful ASCII key examples without suggesting an empty or invalid native identifier. */
export function uiResourceKey(text, fallback) {
  const key = text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/_$/, "");
  return /^[a-z]/.test(key) ? key : fallback;
}
