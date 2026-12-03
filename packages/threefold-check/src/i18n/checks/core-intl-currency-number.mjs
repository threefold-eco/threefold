// CHK-CORE-008: Currency and number formatting by concatenation

const MAX_LINE_LENGTH = 2000;

export const check = {
  id: "CHK-CORE-008",
  name: "Intl Number & Currency Formatting",
  platform: "core",
  severity: "error",
  verify: "static",
  source: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat",
  description: "Flags manual concatenation of currency symbols or numbers instead of Intl.NumberFormat or platform formatters.",

  async run(ctx) {
    const findings = [];
    const sourceFiles = ctx.findFiles((f) =>
      /\.(js|jsx|ts|tsx|swift|kt|dart)$/i.test(f) &&
      !f.includes(".test.") &&
      !f.includes(".spec.") &&
      !f.includes(".stories.") &&
      !f.includes("test/") &&
      !f.includes("tests/") &&
      !f.includes("stories/") &&
      !f.includes("fixtures/") &&
      !f.includes("examples/") &&
      !f.includes("docs/")
    );

    if (sourceFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No source files found to evaluate currency/number formatting." }];
    }

    // Unambiguous currency concatenation:
    // 1. Explicit currency symbols: € (Euro), ¥ (Yen), £ (Pound)
    // 2. Dollar symbol '$' combined with numerical / price-like identifiers (price, amount, total, cost, fee, subtotal, balance)
    const financialVar = /(?:price|amount|cost|total|sum|fee|balance|tax|subtotal|discount|rate|cents|num|val|payment|charge)/i;
    const nonDollarConcat = /(?:["']\s{0,20}([€¥£])\s{0,20}["']\s{0,20}\+\s{0,20}([a-zA-Z0-9_.]{1,80})|(?<![a-zA-Z0-9_.])([a-zA-Z0-9_.]{1,80})\s{0,20}\+\s{0,20}["']\s{0,20}([€¥£])\s{0,20}["']|`\s{0,20}([€¥£])\s{0,20}\$\{[^}]{1,200}\}`|\$\{[^}]{1,200}\}\s{0,20}([€¥£]))/g;
    // In Kotlin/JS templates, `${count} $unit` uses `$` before an identifier for string interpolation,
    // not as a trailing currency symbol, so exclude `$` followed by `{` or an identifier start.
    const dollarConcat = /(?:["']\s{0,20}\$\s{0,20}["']\s{0,20}\+\s{0,20}([a-zA-Z0-9_.]{1,80}(?:\([a-zA-Z0-9_.,\s'"]{0,40}\))?)|(?<![a-zA-Z0-9_.])([a-zA-Z0-9_.]{1,80}(?:\([a-zA-Z0-9_.,\s'"]{0,40}\))?)\s{0,20}\+\s{0,20}["']\s{0,20}\$\s{0,20}["']|`\s{0,20}\$\s{0,20}\$\{([a-zA-Z0-9_.]{1,80}(?:\([a-zA-Z0-9_.,\s'"]{0,40}\))?)\}`|\$\{([a-zA-Z0-9_.]{1,80}(?:\([a-zA-Z0-9_.,\s'"]{0,40}\))?)\}\s{0,20}\$(?!\{|[a-zA-Z_]))/g;

    for (const file of sourceFiles) {
      const content = await ctx.readFile(file);
      if (!content) continue;
      const fix = /\.kt$/i.test(file) ? "Use java.text.NumberFormat.getCurrencyInstance(locale) to format currency."
        : /\.swift$/i.test(file) ? "Use Foundation NumberFormatter or a currency format style."
          : /\.dart$/i.test(file) ? "Use NumberFormat.currency with the target locale." : "Use Intl.NumberFormat with the target locale and currency.";

      let lineNo = 1;
      for (let pos = 0; pos <= content.length; ) {
        const nl = content.indexOf("\n", pos);
        const end = nl === -1 ? content.length : nl;
        if (end - pos <= MAX_LINE_LENGTH) {
          const lineText = content.slice(pos, end);
          nonDollarConcat.lastIndex = 0;
          dollarConcat.lastIndex = 0;

          let match;
          while ((match = nonDollarConcat.exec(lineText)) !== null) {
            const symbol = match[1] || match[4] || match[5] || match[6];
            findings.push({
              id: this.id,
              status: "fail",
              file,
              line: lineNo,
              column: match.index + 1,
              snippet: match[0],
              message: `Manual concatenation of currency symbol "${symbol}" with number expression.`,
              fix
            });
          }

          while ((match = dollarConcat.exec(lineText)) !== null) {
            const varName = match[1] || match[2] || match[3] || match[4];
            if (varName && financialVar.test(varName)) {
              findings.push({
                id: this.id,
                status: "fail",
                file,
                line: lineNo,
                column: match.index + 1,
                snippet: match[0],
                message: `Manual concatenation of dollar sign with financial variable "${varName}".`,
                fix
              });
            }
          }
        }
        if (nl === -1) break;
        pos = nl + 1;
        lineNo += 1;
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "No raw currency concatenation detected." }];
  }
};
