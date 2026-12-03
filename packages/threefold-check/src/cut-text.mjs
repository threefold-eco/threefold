// The one way the repo shortens text that is stored or sent (BUG-770). No imports and no file reads: the stand-alone `threefold-check`
// package takes this file with the scanner (test/i18n-closure.test.mjs, scripts/release/pack-oss-check.mjs), as it takes
// language-detect.mjs.

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// How far either side of the cut the clusters are read. A cluster longer than this (a stack of combining marks) is cut by code point.
const WINDOW = 64;

const isHigh = (unit) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

/** The code-unit index that `points` code points of `text` end at, or `text.length` when it has fewer. Costs the cut, not the text. */
function indexAfter(text, points) {
  let i = 0;
  for (let n = 0; n < points && i < text.length; n += 1) i += isHigh(text.charCodeAt(i)) && isLow(text.charCodeAt(i + 1)) ? 2 : 1;
  return i;
}

/** The last cluster boundary at or before `index`, read in a window around it, or -1 when the cluster that holds `index` is longer than the window. */
function boundaryAtOrBefore(text, index) {
  let from = Math.max(0, index - WINDOW);
  if (from > 0 && isLow(text.charCodeAt(from))) from += 1; // never start between the halves of a pair
  let best = -1;
  for (const { index: start } of GRAPHEMES.segment(text.slice(from, index + WINDOW))) {
    if (from + start > index) break;
    best = from + start;
  }
  return from > 0 && best === from ? -1 : best;
}

/**
 * `text` cut to at most `max` and always well formed. A cut by UTF-16 code unit (`slice`, `substring`) can end between the two halves of an
 * emoji, leaving a lone surrogate that JSON.stringify writes as `\ud83d` and a strict JSON parser refuses (BUG-770).
 * `by` says what `max` counts and where the cut may fall:
 *   "grapheme" (default)  code points, cutting only between grapheme clusters: never inside an emoji, a flag, a ZWJ sequence or a letter
 *                         with its combining marks. A first cluster longer than `max` is cut by code point.
 *   "point"               code points, cut anywhere. For a limit that counts characters (a store field, a JSON schema maxLength).
 *   "unit"                UTF-16 code units, cut exactly at the limit; only a pair that the cut splits loses its first half. For a cap
 *                         that bounds size (a memory cap, a provider's parameter length) and must never be exceeded.
 * The cost is that of the cut (walking `max` code points and reading about 2 x 64 code units), not of the text, and none when the text
 * fits. A lone surrogate already in `text` becomes U+FFFD (String.prototype.toWellFormed). Text that fits comes back with no ellipsis.
 * `null` and `undefined` give "".
 * @param {unknown} value
 * @param {number} max the most the result holds, `ellipsis` counted
 * @param {{ ellipsis?: string, trimEnd?: boolean, by?: "grapheme" | "point" | "unit" }} [options] `trimEnd` drops trailing whitespace before the ellipsis
 * @returns {string}
 */
export function cutText(value, max, { ellipsis = "", trimEnd = false, by = "grapheme" } = {}) {
  const text = value == null ? "" : String(value);
  if (text.length <= max) return text.toWellFormed();
  let end;
  if (by === "unit") {
    end = Math.max(0, max - ellipsis.length);
    if (end > 0 && isHigh(text.charCodeAt(end - 1)) && isLow(text.charCodeAt(end))) end -= 1;
  } else {
    const atMax = indexAfter(text, max);
    if (atMax >= text.length) return text.toWellFormed(); // at most `max` code points, though more than `max` code units
    const room = Math.max(0, max - [...ellipsis].length);
    end = room === max ? atMax : indexAfter(text, room);
    if (by === "grapheme" && end > 0) {
      const boundary = boundaryAtOrBefore(text, end);
      if (boundary > 0) end = boundary;
      // A cluster longer than the window, or than `max`, is cut by code point; no joiner is left at its end.
      else return finish(text.slice(0, end).replace(/\u200d+$/u, ""), ellipsis, trimEnd);
    }
  }
  return finish(text.slice(0, end), ellipsis, trimEnd);
}

const finish = (head, ellipsis, trimEnd) => `${trimEnd ? head.trimEnd() : head}${ellipsis}`.toWellFormed();
