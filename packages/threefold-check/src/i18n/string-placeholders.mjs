// The placeholders of one localised string and the rule for comparing a translation with its source: printf specifiers
// (%@, %d, %1$s, %lld), named arguments ({name}, {{name}}, ${name}), ICU MessageFormat arguments, and the plural-branch
// rule (which branch may leave the count out).
//
// One copy, two callers: the hosted `check what: strings` (modules/product/agent/check-strings.mjs) and the stand-alone
// local checker (checks/core-placeholder-mismatch.mjs) both read strings through this file, so a catalogue gives the same
// answer on both. Pure: no file, no network, no import outside this folder (test/i18n-closure.test.mjs).
// BUG-382: every scanner walks the text once with indexOf and a cursor, with no backtracking, so a hostile value of
// 120,000 characters takes a few milliseconds.

const isDigit = (code) => code >= 48 && code <= 57;
const isSpace = (ch) => ch === " " || ch === "\n" || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v" || /\s/.test(ch);

const PRINTF_FLAGS = "-+# 0'";
const PRINTF_CONVERSIONS = "@diouxXfFeEgGaAcCsSp";
/** The conversions that may follow a space flag: "5 % a day", "100% sure", and "%0% to full charge" are prose, not "% a", "% s", and "% to". */
const SPACE_FLAG_CONVERSIONS = "@sdifuxXegc";

/**
 * @typedef {object} Specifier
 * @property {string} token `%@`, `%lld`, `%2$@`: the position when it is numbered, then the type
 * @property {string} text the specifier as it is written (`%.2f`, `%2$lld`)
 * @property {boolean} positional whether it is numbered (`%2$@`)
 * @property {number | null} position the number of a numbered specifier
 * @property {string} slot the argument it takes: its number, or the next free one for an un-numbered specifier
 * @property {string} type the length and conversion: `@`, `d`, `lld`, `ld` (`i` is read as `d`)
 */

/**
 * Printf / iOS / Android format specifiers in source order: %@, %s, %d, %1$@, %.2f, %ld, %lld. `%%` and prose such as
 * "50% off" are not specifiers, and neither is a string catalogue's plural reference `%#@name@`: the substitution it
 * names holds the specifier, and its name differs between languages.
 * @param {string} s
 * @returns {Specifier[]}
 */
export function printfSpecifiers(s) {
  /** @type {Specifier[]} */
  const out = [];
  const n = s.length;
  let implicit = 0;
  let i = s.indexOf("%");
  while (i !== -1) {
    if (s[i + 1] === "%") {
      i = s.indexOf("%", i + 2);
      continue;
    }
    if (s[i + 1] === "#" && s[i + 2] === "@") {
      const end = s.indexOf("@", i + 3);
      if (end !== -1) {
        i = s.indexOf("%", end + 1);
        continue;
      }
    }
    let j = i + 1;
    let position = null;
    let k = j;
    while (k < n && isDigit(s.charCodeAt(k))) k += 1;
    if (k > j && s[k] === "$") {
      position = s.slice(j, k);
      j = k + 1;
    }
    const flagsFrom = j;
    while (j < n && PRINTF_FLAGS.includes(s[j])) j += 1;
    const spaceFlag = s.slice(flagsFrom, j).includes(" ");
    while (j < n && isDigit(s.charCodeAt(j))) j += 1;
    if (s[j] === ".") {
      let p = j + 1;
      while (p < n && isDigit(s.charCodeAt(p))) p += 1;
      if (p > j + 1) j = p;
    }
    const lengthFrom = j;
    if (s.startsWith("hh", j) || s.startsWith("ll", j)) j += 2;
    else if (j < n && "hlqztjL".includes(s[j])) j += 1;
    const length = s.slice(lengthFrom, j);
    // "50% off", "100% de descuento", and "%0% to full charge" read as "% o", "% d", and "% to":
    // a space flag followed by a letter, a bare length modifier without width/precision, or a non-space-flag conversion is prose.
    const hasWidthOrPrecision = /[\d.*]/.test(s.slice(flagsFrom, lengthFrom));
    const prose = spaceFlag && (/[A-Za-z]/.test(s[j + 1] ?? "") || (length && !hasWidthOrPrecision) || !SPACE_FLAG_CONVERSIONS.includes(s[j] ?? ""));
    if (j < n && PRINTF_CONVERSIONS.includes(s[j]) && !prose) {
      const type = `${length}${s[j] === "i" ? "d" : s[j]}`;
      if (!position) implicit += 1;
      out.push({
        token: position ? `%${position}$${type}` : `%${type}`,
        text: s.slice(i, j + 1),
        positional: position !== null,
        position: position === null ? null : Number(position),
        slot: position ?? String(implicit),
        type,
      });
      i = s.indexOf("%", j + 1);
    } else {
      i = s.indexOf("%", i + 1);
    }
  }
  return out;
}

const ICU_BLOCK = /\{\s*[A-Za-z0-9_.-]+\s*,\s*(?:plural|select|selectordinal)\b/;
const MAX_ICU_DEPTH = 20;

/** Whether a string holds an ICU `{name, plural|select|selectordinal, ...}` block, read or not. */
export const hasIcuBlock = (text) => ICU_BLOCK.test(text);

/**
 * The arguments of an ICU MessageFormat string, read with a real parser (one pass, no backtracking): `{name}`,
 * `{name, number}` and `{name, plural|select|selectordinal, branches}`. The text of a branch is translatable copy, not
 * an argument, so `{Closed}` after `other` is not read as a placeholder. Returns null when the message is not an ICU
 * plural or select message, or is not well formed (the caller reports unbalanced braces itself). `plurals` holds the
 * branch keys of each `plural` argument (`one`, `other`, `=0`), so a caller need not search the text for them.
 * @param {string} text
 * @returns {{ tokens: string[], selects: Record<string, string[]>, plurals: Array<{ name: string, keys: string[] }> } | null}
 */
export function parseIcu(text) {
  if (!ICU_BLOCK.test(text)) return null;
  const n = text.length;
  let i = 0;
  let ok = true;
  /** @type {Set<string>} */
  const tokens = new Set();
  /** @type {Record<string, string[]>} */
  const selects = Object.create(null);
  /** @type {Array<{ name: string, keys: string[] }>} */
  const plurals = [];

  const message = (depth) => {
    if (depth > MAX_ICU_DEPTH) {
      ok = false;
      return;
    }
    while (i < n && ok) {
      const c = text[i];
      if (c === "'") {
        // ICU quoting: '' is an apostrophe, '{ ... ' holds literal braces.
        if (text[i + 1] === "'") i += 2;
        else if (text[i + 1] === "{" || text[i + 1] === "}") {
          const end = text.indexOf("'", i + 2);
          i = end === -1 ? n : end + 1;
        } else i += 1;
      } else if (c === "}") {
        if (depth === 0) ok = false;
        return;
      } else if (c === "{") {
        i += 1;
        argument(depth);
      } else i += 1;
    }
    if (depth > 0 && ok && i >= n) ok = false;
  };

  const argument = (depth) => {
    if (text[i] === "{") {
      // Double-brace {{name}} inside a message or ICU branch: capture without breaking brace balance.
      let j = i + 1;
      while (j < n && text[j] !== "}" && text[j] !== "{") j += 1;
      if (j + 1 < n && text[j] === "}" && text[j + 1] === "}") {
        const inner = text.slice(i + 1, j).trim();
        if (/^[A-Za-z0-9_.-]+$/.test(inner)) {
          tokens.add(`{{${inner}}}`);
          i = j + 2;
          return;
        }
      }
      ok = false;
      return;
    }
    let j = i;
    while (j < n && text[j] !== "," && text[j] !== "}" && text[j] !== "{") j += 1;
    if (j >= n || text[j] === "{") {
      ok = false;
      return;
    }
    const name = text.slice(i, j).trim();
    if (!name) {
      ok = false;
      return;
    }
    if (text[j] === "}") {
      tokens.add(`{${name}}`);
      i = j + 1;
      return;
    }
    let k = j + 1;
    while (k < n && text[k] !== "," && text[k] !== "}") k += 1;
    if (k >= n) {
      ok = false;
      return;
    }
    const type = text.slice(j + 1, k).trim().toLowerCase();
    tokens.add(`{${name},${type}}`);
    i = k + 1;
    if (text[k] === "}") return;
    if (type === "plural" || type === "selectordinal" || type === "select") {
      const keys = [];
      let closed = false;
      while (i < n && ok) {
        while (i < n && isSpace(text[i])) i += 1;
        if (text[i] === "}") {
          i += 1;
          closed = true;
          break;
        }
        let e = i;
        while (e < n && !isSpace(text[e]) && text[e] !== "{" && text[e] !== "}") e += 1;
        const key = text.slice(i, e);
        i = e;
        if (key.startsWith("offset:")) continue;
        while (i < n && isSpace(text[i])) i += 1;
        if (!key || text[i] !== "{") {
          ok = false;
          return;
        }
        i += 1;
        message(depth + 1);
        if (!ok || text[i] !== "}") {
          ok = false;
          return;
        }
        i += 1;
        keys.push(key);
      }
      if (!closed) ok = false;
      if (type === "select") {
        const existing = Object.hasOwn(selects, name) ? selects[name] : [];
        selects[name] = [...new Set([...existing, ...keys])].sort();
      } else if (type === "plural") plurals.push({ name, keys });
      return;
    }
    // number, date, time: a style up to the closing brace
    let level = 1;
    while (i < n && level > 0) {
      if (text[i] === "{") level += 1;
      else if (text[i] === "}") level -= 1;
      i += 1;
    }
    if (level > 0) ok = false;
  };

  message(0);
  return ok && i >= n ? { tokens: [...tokens], selects, plurals } : null;
}

/** The text with {{x}} and {x} placeholders cut out. A "{" with no "}" after it stays, as does "{}". */
export function stripBraces(s) {
  let out = "";
  let i = 0;
  let closing = true; // false once a "{" had no "}" after it: no later one has either
  while (i < s.length) {
    if (s[i] === "{" && closing) {
      if (s[i + 1] === "{") {
        const j = s.indexOf("}", i + 2);
        if (j > i + 2 && s[j + 1] === "}") {
          i = j + 2;
          continue;
        }
      }
      const j = s.indexOf("}", i + 1);
      if (j === -1) closing = false;
      else if (j > i + 1) {
        i = j + 1;
        continue;
      }
    }
    out += s[i];
    i += 1;
  }
  return out;
}

/**
 * Placeholders of one string: the named ones ({name}, {{name}}, ${name}, an ICU variable), the printf specifiers in
 * source order, and whether the string holds an ICU plural/select block (its branches repeat the specifiers).
 * @param {string} value
 */
export function scanPlaceholders(value) {
  /** @type {string[]} */
  const named = [];
  let icu = false;
  /** @type {Record<string, string[]>} */
  let selects = Object.create(null);
  // Remove escaped %% first so literal percent signs are not treated as printf tokens.
  const s = String(value ?? "").replace(/%%/g, "");
  // 0. i18next nesting $t(key): the reference must survive translation unchanged
  let stripped = s.replace(/\$t\(\s*([^()\s]+)\s*\)/g, (_, key) => {
    named.push(`$t(${key})`);
    return " ";
  });
  // 1. %{name} or ${name} (must run before ICU parse so ${var} inside branches isn't parsed as a lone $)
  stripped = stripped.replace(/[%$]\{\s*([A-Za-z0-9_.-]+)\s*\}/g, (_, name) => {
    named.push(`{${name}}`);
    return " ";
  });
  // 2. Parse ICU plural/select/selectordinal blocks BEFORE {{name}} so `album{{name}}` is not misread as `{{name}}`.
  const hasIcu = hasIcuBlock(stripped);
  const parsed = hasIcu ? parseIcu(stripped) : null;
  if (parsed) {
    named.push(...parsed.tokens);
    selects = parsed.selects;
    icu = true;
  } else if (hasIcu) {
    // Malformed ICU block (e.g. unclosed brace): extract ICU variable headers without turning branch copy like `album{Album}` into `{Album}`.
    icu = true;
    stripped = stripped.replace(/\{\s*([A-Za-z0-9_.-]+)\s*,\s*(?:plural|select|selectordinal|number|date|time)\b/g, (_, name) => {
      named.push(`{${name}}`);
      return "{";
    });
  } else {
    // 3. Double-brace {{name}}
    stripped = stripped.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (_, name) => {
      named.push(`{{${name}}}`);
      return " ";
    });
    // 4. ICU variable {var, number|date|time, ...} -> capture var name
    stripped = stripped.replace(/\{\s*([A-Za-z0-9_.-]+)\s*,\s*(?:number|date|time)\b[^}]*\}/g, (_, name) => {
      named.push(`{${name}}`);
      return " ";
    });
    // 5. Single-brace {name}
    stripped = stripped.replace(/\{\s*([A-Za-z0-9_.-]+)\s*\}/g, (_, name) => {
      named.push(`{${name}}`);
      return " ";
    });
  }
  // 6. Printf / iOS / Android format specifiers: %@, %s, %d, %1$@, %2$s, %.2f, %ld
  const printf = printfSpecifiers(stripped);
  return { named, printf, icu, selects, tokens: [...named, ...printf.map((p) => p.token)] };
}

/** @typedef {ReturnType<typeof scanPlaceholders>} Placeholders */

/** @type {Map<string, number | null>} */
const exactNumbers = new Map();
/** Fractions that a category must not select: "one" is 1 and 1.5 in French, so French "one" is not one number. */
const FRACTIONS = [0.5, 1.5, 2.5, 3.5, 6.5, 0.1, 1.1, 2.1, 10.5, 21.5, 100.5];

/**
 * The one whole number a plural category stands for in a language, or null. "one" is exactly 1 in German, Spanish and
 * Polish; it is 0 and 1 in French and Portuguese and 1, 21, 31 ... in Russian; "zero" is exactly 0 in Arabic, and the
 * Welsh "few" is exactly 3 and "many" exactly 6. A category stands for one number when Intl.PluralRules (the CLDR rules
 * of the platform, the data cldr-plurals.json comes from) selects it for exactly one whole number from 0 to 200 and for
 * none of the fractions above. Decided by the rule, not by the name of the category.
 * @param {string} lang a language or locale tag ("de", "pt-PT")
 * @param {string} category
 * @returns {number | null}
 */
export function exactNumber(lang, category) {
  const id = `${lang}:${category}`;
  const known = exactNumbers.get(id);
  if (known !== undefined) return known;
  let found = null;
  let count = 0;
  try {
    if (Intl.PluralRules.supportedLocalesOf([lang]).length) {
      const rules = new Intl.PluralRules(lang);
      for (let n = 0; n <= 200 && count < 2; n += 1) {
        if (rules.select(n) === category) {
          found = n;
          count += 1;
        }
      }
      if (count === 1 && FRACTIONS.some((f) => rules.select(f) === category)) count = 0;
    }
  } catch {
    // A language tag Intl cannot read: no category is known to stand for one number, so nothing may be left out.
    count = 0;
  }
  const result = count === 1 ? found : null;
  exactNumbers.set(id, result);
  return result;
}

/** The categories whose branch is written for one number or a few, so a translator may say it in words ("ein Beitrag", "esta mensagem"). */
const COUNT_FREE_CATEGORIES = ["zero", "one", "two"];

/**
 * Whether a plural branch for `category` in `lang` may leave its count out. A `zero`, `one` or `two` branch always may:
 * translators write the singular without the number in every language, and a branch that names no number is not a fault
 * (when the language also uses the branch for other numbers, `sharedNumbers` says so as a warning). A `few` or `many`
 * branch may when it is exactly one number (Welsh `few` is 3), because then the words say that number. `other` never.
 * @param {string} lang @param {string} category
 */
export const mayDropCount = (lang, category) => COUNT_FREE_CATEGORIES.includes(category) || (category !== "other" && exactNumber(lang, category) !== null);

/** @type {Map<string, string[]>} */
const sharedNumbersCache = new Map();
const NATURAL_NUMBER = { zero: 0, one: 1, two: 2 };

/**
 * The numbers a `zero`, `one` or `two` branch is also shown for in a language, besides the number its name says: Portuguese and
 * French `one` is also 0 (and 1.5 in French), Russian `one` is also 21, 31, 41, Hindi `one` is also 0. Empty when the branch
 * is exactly its own number (German `one`, Arabic `zero`), and for every other category. Whole numbers 0 to 200 and the
 * fractions of `exactNumber` are read from Intl.PluralRules, so the answer follows the CLDR rules and not the name.
 * @param {string} lang @param {string} category
 * @returns {string[]}
 */
export function sharedNumbers(lang, category) {
  if (!COUNT_FREE_CATEGORIES.includes(category)) return [];
  const id = `${lang}:${category}`;
  const known = sharedNumbersCache.get(id);
  if (known) return known;
  /** @type {string[]} */
  const out = [];
  try {
    if (Intl.PluralRules.supportedLocalesOf([lang]).length) {
      const rules = new Intl.PluralRules(lang);
      const own = NATURAL_NUMBER[/** @type {"zero" | "one" | "two"} */ (category)];
      for (let n = 0; n <= 200; n += 1) if (n !== own && rules.select(n) === category) out.push(String(n));
      for (const f of FRACTIONS) if (rules.select(f) === category) out.push(String(f));
    }
  } catch {
    // A language tag Intl cannot read: no number is known, so nothing is warned about.
  }
  sharedNumbersCache.set(id, out);
  return out;
}

/**
 * The warning for a `zero`, `one` or `two` branch that leaves the count out, when the language uses the branch for more
 * numbers than its own: "In Portuguese, 'one' is also used for 0: this text shows no number for 0". Null when the target keeps every
 * placeholder of the base, and when the branch is exactly one number. The caller calls it when `placeholderProblem` found nothing.
 * @param {string} lang @param {string} category @param {Placeholders} base @param {Placeholders} target
 * @returns {string | null}
 */
export function droppedCountNote(lang, category, base, target) {
  if (!COUNT_FREE_CATEGORIES.includes(category)) return null;
  const shared = sharedNumbers(lang, category);
  if (!shared.length || comparePlaceholders(base, target).same) return null;
  const wholes = shared.filter((n) => Number.isInteger(Number(n)));
  const shown = wholes.length ? `${wholes.slice(0, 4).join(", ")}${wholes.length > 4 ? " and others" : ""}` : `fractions such as ${shared[0]}`;
  return `In ${languageName(lang)}, '${category}' is also used for ${shown}: this text shows no number for ${wholes.length > 4 ? "them" : wholes.length ? shown : shared[0]}.`;
}

/** The language of a tag as an English name ("pt-BR" is "Portuguese"), or the tag itself when Intl has no name for it. */
function languageName(lang) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(lang.split("-")[0]) ?? lang;
  } catch {
    // A tag Intl cannot read: the tag is the name.
    return lang;
  }
}

const COUNT_NAMES = new Set(["count", "n", "num", "number", "quantity"]);

/** Whether a named token is the plural's number: {count}, {{count}}. A name or a string argument is not. */
function isCountToken(token) {
  const name = /^\{\{?\s*([A-Za-z0-9_.-]+)\s*\}?\}$/.exec(token)?.[1];
  return name !== undefined && COUNT_NAMES.has(name.toLowerCase());
}

/** Whether a specifier takes a number: %d, %lld, %u, %f. A string (%s, %@) is a name. */
const isCountSpecifier = (spec) => /[dDuUfF]$/.test(spec.type);

/** `%n` and `%1$n`: the count marker some formats use (printfSpecifiers reads only the conversions of printf itself). */
const COUNT_MARKER = /(?<!%)%(?:\d+\$)?n(?![A-Za-z])/;

/**
 * Whether a message shows the number its plural is about: `{{count}}`, `{count}`, a numeric printf specifier (`%d`, `%lld`, `%1$d`) or
 * `%n`. This is the evidence that keys such as `items_one` and `items_other` are one plural and not two ordinary keys (plural-keys.mjs).
 * @param {unknown} value
 */
export function hasCountPlaceholder(value) {
  const text = String(value ?? "");
  const scan = scanPlaceholders(text);
  return scan.named.some(isCountToken) || scan.printf.some(isCountSpecifier) || COUNT_MARKER.test(text.replace(/%%/g, ""));
}

/** The tokens of `a` that `b` lacks, counting repeats. */
export function tokenDifference(a, b) {
  const left = new Map();
  for (const t of b) left.set(t, (left.get(t) ?? 0) + 1);
  const out = [];
  for (const t of a) {
    const have = left.get(t) ?? 0;
    if (have > 0) left.set(t, have - 1);
    else out.push(t);
  }
  return out;
}

/** Slots as one comparable string: "1:@,2:lld". */
const slotSignature = (specs) => specs.map((s) => `${s.slot}:${s.type}`).sort().join(",");

/**
 * Whether the target is the base with the plural's count left out, and nothing else changed. The count may go when it is
 * a named argument ({count}), a numbered specifier (%2$d: the others keep their numbers), or the last un-numbered
 * specifier, however many times the base writes it ("{{count}} file ({{count}} new)"). An un-numbered specifier is filled
 * in order, so a count that leaves from the middle ("%s liked %d post by %s" to "%s gefällt ein Beitrag von %s") makes the
 * next %s receive the number: wrong text on Android, a crash on iOS. Two un-numbered counts of one type ("%d of %d files")
 * with one left give no way to tell which went: if it was the first, the second takes its value, so that is not allowed.
 * @param {Placeholders} base
 * @param {Placeholders} target
 */
function dropsOnlyCount(base, target) {
  if (tokenDifference(target.named, base.named).length) return false;
  const lostNamed = tokenDifference(base.named, target.named);
  if (lostNamed.length) return lostNamed.every((token) => token === lostNamed[0]) && isCountToken(lostNamed[0]) && slotSignature(base.printf) === slotSignature(target.printf);
  if (base.icu || target.icu) return false;
  const wanted = slotSignature(target.printf);
  const without = (slot) => base.printf.filter((spec) => spec.slot !== slot);
  const candidates = base.printf.filter((spec, i) => isCountSpecifier(spec) && base.printf.findIndex((other) => other.slot === spec.slot) === i && without(spec.slot).length < base.printf.length && slotSignature(without(spec.slot)) === wanted);
  if (!candidates.length) return false;
  if (base.printf.some((spec) => spec.positional)) return true;
  // Un-numbered: the target keeps `n` specifiers of these types, in this order. If removing a different count would leave the same types, the drop is not told apart.
  const types = (specs) => specs.map((spec) => spec.type).join(",");
  const sameTypes = base.printf.filter((spec, i) => isCountSpecifier(spec) && types(base.printf.filter((_, k) => k !== i)) === types(target.printf));
  return sameTypes.length === 1;
}

/**
 * An ICU argument is the same argument whatever its format: `{count}` in the base and `{count, plural, ...}` in the translation
 * name one argument. The scan gives a typed argument as `{name,type}`; a type counts only when both strings give one, so a
 * typed token whose name the other string has only plainly (or not at all) is read by its name alone.
 * @param {Placeholders} a @param {Placeholders} b
 * @returns {[Placeholders, Placeholders]}
 */
function sameArguments(a, b) {
  /** @param {Placeholders} s */
  const typed = (s) => {
    /** @type {Map<string, Set<string>>} */
    const byName = new Map();
    for (const token of s.named) {
      const m = /^\{([^,}]+),(.+)\}$/.exec(token);
      if (m) byName.set(m[1], (byName.get(m[1]) ?? new Set()).add(m[2]));
    }
    return byName;
  };
  const ta = typed(a);
  const tb = typed(b);
  if (!ta.size && !tb.size) return [a, b];
  /** @param {Placeholders} s @param {Map<string, Set<string>>} other */
  const read = (s, other) => ({
    ...s,
    named: s.named.map((token) => {
      const m = /^\{([^,}]+),(.+)\}$/.exec(token);
      if (!m) return token;
      return other.has(m[1]) ? token : `{${m[1]}}`;
    }),
  });
  return [read(a, tb), read(b, ta)];
}

/**
 * Whether two strings carry the same placeholders, and the tokens to show when they do not.
 * Positional specifiers (%1$@ %2$@) may come in any order: when either string is un-numbered the specifiers are
 * compared by type, and when both are numbered each slot must keep its type (the fill order is checked by
 * `placeholderProblem`). An ICU plural or select message repeats a specifier in every branch and the languages have
 * different branches, so it is compared as a set. A plural branch for a category that is one whole number in the
 * language ("one" in German) may leave out that number ("ein Beitrag"): `mayDropCount` allows the target to lack the count
 * and nothing else (`dropsOnlyCount`).
 * @param {Placeholders} base
 * @param {Placeholders} target
 * @param {{ mayDropCount?: boolean }} [opts]
 * @returns {{ same: boolean, base: string[], target: string[] }}
 */
export function comparePlaceholders(rawBase, rawTarget, { mayDropCount: mayDrop = false } = {}) {
  const [base, target] = sameArguments(rawBase, rawTarget);
  const numbered = (s) => s.printf.length > 0 && s.printf.every((p) => p.positional);
  const bothNumbered = numbered(base) && numbered(target);
  const keys = (s) => [...s.named, ...s.printf.map((p) => (bothNumbered ? p.token : `%${p.type}`))].sort();
  const icu = base.icu || target.icu;
  const list = (s) => (icu ? [...new Set(keys(s))] : keys(s));
  const b = list(base);
  const t = list(target);
  const equal = b.length === t.length && b.every((tok, i) => tok === t[i]);
  if (equal) return { same: true, base: b, target: t };
  if (mayDrop && dropsOnlyCount(base, target)) return { same: true, base: b, target: t };
  return { same: false, base: b, target: t };
}

/** The types of a string's specifiers in the order the values fill them: source order, or by position when every one is numbered. */
const fillOrder = (s) => (s.printf.every((p) => p.positional) ? [...s.printf].sort((a, b) => /** @type {number} */ (a.position) - /** @type {number} */ (b.position)) : s.printf).map((p) => p.type);

/**
 * What is wrong with a translation's placeholders, or null: `mismatch` (a placeholder lost, added or renamed) or
 * `order` (the same un-numbered specifiers in another order: they are filled in order, so the values land in the wrong
 * slots or the app crashes). `base` and `target` are the tokens to show.
 * @param {Placeholders} base
 * @param {Placeholders} target
 * @param {{ mayDropCount?: boolean }} [opts]
 * @returns {{ kind: "mismatch" | "order", base: string[], target: string[] } | null}
 */
export function placeholderProblem(base, target, opts = {}) {
  const cmp = comparePlaceholders(base, target, opts);
  if (!cmp.same) return { kind: "mismatch", base: cmp.base, target: cmp.target };
  // Un-numbered specifiers are filled in order at runtime. Only the same specifiers count (a plural branch that left out
  // its number has fewer, and an ICU message repeats them in each branch). A numbered string is read by position.
  if (!base.icu && !target.icu && base.printf.length > 1 && base.printf.length === target.printf.length && !(base.printf.every((p) => p.positional) && target.printf.every((p) => p.positional))) {
    if (fillOrder(base).join("") !== fillOrder(target).join("")) return { kind: "order", base: base.printf.map((p) => p.token), target: target.printf.map((p) => p.token) };
  }
  return null;
}

export { fillOrder };

/** @type {Map<string, Set<string> | null>} */
const selectable = new Map();

/**
 * Whether the plural rules of a language ever select a category. Japanese, Korean and Chinese have only "other", so a
 * "one" branch is never shown on Android or iOS: it is not compared, and it is reported as unused. A language tag Intl
 * does not know selects every category (nothing is skipped on a guess).
 * @param {string} lang a language or locale tag ("ja", "ja-JP")
 * @param {string} category
 */
export function selectsCategory(lang, category) {
  let categories = selectable.get(lang);
  if (categories === undefined) {
    try {
      categories = Intl.PluralRules.supportedLocalesOf([lang]).length ? new Set(new Intl.PluralRules(lang).resolvedOptions().pluralCategories) : null;
    } catch {
      // A tag Intl cannot read: no category is known to be unused.
      categories = null;
    }
    selectable.set(lang, categories);
  }
  return categories === null || categories.has(category);
}
