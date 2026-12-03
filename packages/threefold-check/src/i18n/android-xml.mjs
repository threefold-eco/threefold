// Parser and locator for Android XML resource files (strings.xml, arrays.xml, plurals.xml).
// Correctly handles:
// - attributes (name, translatable="false")
// - nested markup (<b>, <i>, <font color="...">, <xliff:g>, etc.)
// - CDATA sections (<![CDATA[...]]>)
// - escaped apostrophes, quotes, backslashes, newlines (\', \", \\, \n, \t)
// - XML entities (&amp;, &lt;, &gt;, &quot;, &apos;)
// - surrounding quotes ("string")
// - <string-array> items
// - <plurals> items
// - multiple XML files under values/ and values-xx/ (preferring src/main/res/)
import { blankPreservingLines } from "./context.mjs";

/**
 * Unescape Android XML string value to plain text.
 */
function unescapeAndroidValue(rawVal) {
  if (typeof rawVal !== "string") return "";

  let val = rawVal;
  // Unwrap CDATA
  val = val.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  // Strip nested markup tags like <b>, <i>, <font>, <u>, <a>, <xliff:g>
  val = val.replace(/<[^>]+>/g, "");
  // Unescape backslash escapes: \', \", \\, \n, \t, \@, \?
  val = val.replace(/\\([\\'"nt@?])/g, (_match, ch) => {
    if (ch === "n") return "\n";
    if (ch === "t") return "\t";
    return ch;
  });
  // Unescape XML entities in one pass, so "&amp;lt;" stays the text "&lt;"
  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  val = val.replace(/&(amp|lt|gt|quot|apos);/g, (_match, name) => ENTITIES[name]);

  val = val.trim();

  // Strip leading and trailing double quotes if surrounding the whole string
  if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
    val = val.slice(1, -1);
  }

  return val;
}

/**
 * Extract Android resource values with their source offsets.
 */
export function* androidStringValues(content) {
  const clean = content.replace(/<!--[\s\S]*?-->/g, blankPreservingLines);

  // 1. <string name="key" translatable="false">VALUE</string>
  // A self-closing <string name="x"/> is an empty value; it must not run on into the next string
  const strRegex = /<string\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/string>)/dg;
  let match;
  while ((match = strRegex.exec(clean)) !== null) {
    const attrs = match[1];
    const rawVal = match[2] ?? "";

    if (/translatable\s*=\s*["']false["']/i.test(attrs)) continue;

    const nameMatch = attrs.match(/name\s*=\s*["']([^"']+)["']/);
    if (!nameMatch) continue;
    const key = nameMatch[1];

    yield { key, value: unescapeAndroidValue(rawVal), offset: match.indices[2]?.[0] ?? match.index };
  }

  // 2. <string-array name="array_name"><item>First</item><item>Second</item></string-array>
  const arrayRegex = /<string-array\s+([^>]*?)>([\s\S]*?)<\/string-array>/dg;
  while ((match = arrayRegex.exec(clean)) !== null) {
    const attrs = match[1];
    const body = match[2];

    if (/translatable\s*=\s*["']false["']/i.test(attrs)) continue;

    const nameMatch = attrs.match(/name\s*=\s*["']([^"']+)["']/);
    if (!nameMatch) continue;
    const arrayName = nameMatch[1];

    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/dg;
    let itemMatch;
    let idx = 0;
    while ((itemMatch = itemRegex.exec(body)) !== null) {
      yield { key: `${arrayName}[${idx}]`, value: unescapeAndroidValue(itemMatch[1]), offset: match.indices[2][0] + itemMatch.indices[1][0] };
      idx++;
    }
  }

  // 3. <plurals name="plural_name"><item quantity="one">...</item></plurals>
  const pluralsRegex = /<plurals\s+([^>]*?)>([\s\S]*?)<\/plurals>/dg;
  while ((match = pluralsRegex.exec(clean)) !== null) {
    const attrs = match[1];
    const body = match[2];

    if (/translatable\s*=\s*["']false["']/i.test(attrs)) continue;

    const nameMatch = attrs.match(/name\s*=\s*["']([^"']+)["']/);
    if (!nameMatch) continue;
    const pluralName = nameMatch[1];

    const itemRegex = /<item\s+quantity\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/item>/dg;
    let itemMatch;
    while ((itemMatch = itemRegex.exec(body)) !== null) {
      const qty = itemMatch[1];
      yield { key: `${pluralName}.${qty}`, value: unescapeAndroidValue(itemMatch[2]), offset: match.indices[2][0] + itemMatch.indices[2][0] };
    }
  }
}

/**
 * Locate all relevant Android XML resource files for a values directory.
 * Prioritizes src/main/res/ over debug/ or test/ folders.
 */
function getAndroidValuesFiles(ctx, qualifier = "values") {
  const allXml = ctx.findFiles((f) =>
    f.endsWith(".xml") &&
    (f.includes(`res/${qualifier}/`) || f.includes(`/${qualifier}/`)) &&
    !f.includes("/build/") &&
    !f.includes("/.gradle/")
  );

  if (allXml.length === 0) return [];

  // Prioritize src/main/res/
  const mainXml = allXml.filter((f) => f.includes("/src/main/") || f.includes("main/res"));
  if (mainXml.length > 0) return mainXml;

  // Filter out test and debug if other options exist
  const nonDebug = allXml.filter((f) => !f.includes("/debug/") && !f.includes("/test/") && !f.includes("/androidTest/"));
  if (nonDebug.length > 0) return nonDebug;

  return allXml;
}

/**
 * Load and merge all string resources from an Android values directory.
 */
export async function loadAndroidValuesMap(ctx, qualifier = "values") {
  const files = getAndroidValuesFiles(ctx, qualifier);
  const merged = {};

  for (const file of files) {
    const content = await ctx.readFile(file);
    if (!content) continue;
    for (const { key, value } of androidStringValues(content)) merged[key] = value;
  }

  return { map: merged, files };
}
