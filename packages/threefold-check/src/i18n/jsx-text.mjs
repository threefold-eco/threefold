// Dependency-free JSX text scan for the stand-alone CLI. Only a balanced JSX element may supply
// text tokens. JavaScript code and JSX text have different lexical rules: quote and slash characters
// in JSX text are copy, while strings, regex literals and templates in code are not JSX.
import { isIgnoredUiLiteral, isNameOfLinkedSite } from "./context.mjs";
import { decodeJsxText } from "./jsx-entities.mjs";

const NON_UI_TAGS = new Set(["svg", "style", "script", "code", "pre", "kbd", "samp"]);
const OPERAND_AFTER_WORD = new Set(["return", "default", "throw", "case", "yield", "await", "void", "typeof", "delete", "new", "in", "of", "instanceof", "else", "do"]);
const CONTROL_HEADS = new Set(["if", "while", "for", "with", "switch", "catch"]);
const BEFORE_BODY = new Set(["else", "do", "try", "catch", "finally"]);
const DECLARATION_PREFIX = new Set(["export", "default", "async"]);
// Deeper nesting than this is treated as unparsable, so a malformed file cannot overflow the stack.
const MAX_NESTING = 256;

export function scanJsxText(source, { skipShortSingleWord = false } = {}) {
  const findings = [];
  const word = /[$\p{ID_Start}][$\p{ID_Continue}]*/uy;
  const tagName = /[$\p{ID_Start}][$\p{ID_Continue}.:-]*/uy;
  const regexLiteral = /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/iy;
  const whitespace = /\s*/y;
  const literalOptions = { skipShortSingleWord };
  // A failed element is re-tried after its enclosing element fails; the result depends only on the
  // start offset and the suppressed flag, so remembering failures keeps nested failures linear.
  const failedElements = new Set();
  let depth = 0;
  let i = 0;

  function space() {
    whitespace.lastIndex = i;
    i += whitespace.exec(source)[0].length;
  }

  function name() {
    tagName.lastIndex = i;
    const match = tagName.exec(source);
    if (!match) return null;
    i = tagName.lastIndex;
    return match[0];
  }

  function quoted(quote, escapes) {
    i++;
    while (i < source.length) {
      const ch = source[i++];
      if (ch === quote) return true;
      if (escapes && ch === "\\") i++;
    }
    return false;
  }

  function template(suppressed) {
    i++;
    while (i < source.length) {
      const ch = source[i++];
      if (ch === "`") return;
      if (ch === "\\") i++;
      else if (ch === "$" && source[i] === "{") {
        i++;
        if (depth >= MAX_NESTING) {
          i = source.length;
          return;
        }
        depth++;
        code(true, suppressed);
        depth--;
      }
    }
  }

  function code(untilBrace, suppressed) {
    const braces = [];
    const parens = [];
    let operand = true;
    let statement = !untilBrace;
    let controlHead = false;
    let functionHead = null;
    let nextBody = null;
    while (i < source.length) {
      space();
      if (i === source.length) break;
      const ch = source[i];
      const next = source[i + 1];
      if (ch === "/" && (next === "/" || next === "*")) {
        const end = source.indexOf(next === "/" ? "\n" : "*/", i + 2);
        i = end === -1 ? source.length : end + (next === "/" ? 1 : 2);
        continue;
      }
      const body = nextBody;
      nextBody = null;
      if (ch === "'" || ch === '"') {
        quoted(ch, true);
      } else if (ch === "`") {
        template(suppressed);
      } else if (ch === "/") {
        if (operand) {
          regexLiteral.lastIndex = i;
          if (regexLiteral.test(source)) {
            i = regexLiteral.lastIndex;
            operand = statement = controlHead = false;
            continue;
          }
        }
        i++;
        operand = true;
        statement = controlHead = false;
        continue;
      } else if (ch === "=" && next === ">") {
        i += 2;
        operand = true;
        statement = controlHead = false;
        nextBody = "expression";
        continue;
      } else if (ch === "<" && operand) {
        const start = i;
        const checkpoint = findings.length;
        if (!element(suppressed)) {
          i = start + 1;
          findings.length = checkpoint;
          continue;
        }
      } else {
        if (ch === "}" && braces.length === 0 && untilBrace) {
          i++;
          return true;
        }
        word.lastIndex = i;
        const token = word.exec(source)?.[0];
        if (token) {
          i = word.lastIndex;
          if (token === "function") functionHead = statement ? "statement" : "expression";
          statement = BEFORE_BODY.has(token) || (statement && DECLARATION_PREFIX.has(token));
          operand = statement || OPERAND_AFTER_WORD.has(token);
          controlHead = CONTROL_HEADS.has(token);
        } else {
          i++;
          if (ch === "(") {
            parens.push(controlHead ? "control" : functionHead);
            functionHead = null;
            operand = true;
            statement = false;
          } else if (ch === ")") {
            const head = parens.pop();
            statement = operand = head === "control";
            if (head === "statement" || head === "expression") nextBody = head;
          } else if (ch === "{") {
            const kind = body ?? (statement ? "statement" : "object");
            braces.push(kind);
            statement = kind !== "object";
            operand = true;
          } else if (ch === "}") {
            // A statement block ends a statement. An object or function expression leaves a value
            // on the left of the next slash, so it must not turn a division into a regex literal.
            statement = operand = braces.pop() === "statement";
          } else {
            statement = ch === ";";
            operand = "[=,:;?!&|*%+~-^".includes(ch);
          }
          controlHead = false;
        }
        continue;
      }
      operand = statement = controlHead = false;
    }
    return !untilBrace;
  }

  // TSX component type arguments sit directly after the opening name: <Menu<Item> ...>.
  function typeArguments() {
    let depth = 1;
    i++;
    while (i < source.length) {
      const ch = source[i];
      if (ch === "'" || ch === '"') {
        if (!quoted(ch, true)) return false;
      } else {
        i++;
        if (ch === "<") depth++;
        else if (ch === ">" && source[i - 2] !== "=" && --depth === 0) return true;
      }
    }
    return false;
  }

  function element(suppressed) {
    const key = i * 2 + (suppressed ? 1 : 0);
    if (failedElements.has(key)) return false;
    let ok = false;
    if (depth < MAX_NESTING) {
      depth++;
      ok = parseElement(suppressed);
      depth--;
    }
    if (!ok) failedElements.add(key);
    return ok;
  }

  function parseElement(suppressed) {
    const opening = i++;
    const tag = source[i] === ">" ? "" : name();
    if (tag === null) return false;
    if (tag && source[i] === "<" && !typeArguments()) return false;
    const skip = suppressed || tag === "Trans" || NON_UI_TAGS.has(tag.toLowerCase());
    while (i < source.length && source[i] !== ">") {
      space();
      if (source.startsWith("/>", i)) {
        i += 2;
        return true;
      }
      if (source[i] === ">") break;
      if (source[i] === "{") {
        i++;
        if (!code(true, skip)) return false;
        continue;
      }
      if (!name()) return false;
      space();
      if (source[i] !== "=") continue;
      i++;
      space();
      const ch = source[i];
      if (ch === '"' || ch === "'") {
        if (!quoted(ch, false)) return false;
      } else if (ch === "{") {
        i++;
        if (!code(true, skip)) return false;
      } else if (ch !== "<" || !element(skip)) return false;
    }
    if (source[i++] !== ">") return false;
    const tagEnd = i;
    while (i < source.length) {
      if (source.startsWith("</", i)) {
        i += 2;
        if (tag !== "" && name() !== tag) return false;
        space();
        return source[i++] === ">";
      }
      if (source[i] === "<") {
        if (!element(skip)) return false;
      } else if (source[i] === "{") {
        i++;
        if (!code(true, skip)) return false;
      } else {
        const start = i;
        while (i < source.length && source[i] !== "<" && source[i] !== "{") i++;
        if (skip) continue;
        const text = decodeJsxText(source.slice(start, i)).trim();
        if (isIgnoredUiLiteral(text, literalOptions)) continue;
        if (tag === "a" && start === tagEnd && isNameOfLinkedSite(source, opening, tagEnd, i, text)) continue;
        const offset = source[start - 1] === ">" ? start - 1 : start;
        findings.push({ text, offset, snippet: source.slice(offset, source[i] === "<" ? i + 1 : i) });
      }
    }
    return false;
  }

  code(false, false);
  return findings;
}
