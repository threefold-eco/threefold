// CHK-LEG-MX01: Mexico Consumer Disclosures (LFPC Art. 76 BIS / PROFECO)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-MX01",
  name: "Mexico PROFECO Disclosures (LFPC Art. 76 BIS)",
  platform: "legal",
  markets: ["es-MX", "mx"],
  severity: "review",
  verify: "human",
  source: "https://www.gob.mx/profeco",
  description: "Audits for presence of Mexican consumer disclosures (clear MXN currency display, seller physical domicile, customer support contacts) under Ley Federal de Protección al Consumidor.",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["mx"] })) {
      return [{ id: this.id, status: "not_applicable", message: "Mexico (es-MX) market not in scope." }];
    }

    let foundCurrency = false;
    let foundDomicile = false;
    let foundProfeco = false;
    let snippet = null;
    let legalFile = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (!foundCurrency && (/\bpesos\s+mexicanos\b/i.test(content) ||
          /(?:^|[^\p{L}\p{N}_])\$?\s*\d[\d,.]*\s*MXN\b|\bMXN\s*\$?\s*\d/iu.test(content))) {
        foundCurrency = true;
        legalFile ??= file;
      }
      // "RFC" is a whole word and not an IETF number ("RFC 6749"), so "surfcamp" is no tax id
      if (!foundDomicile && /domicilio|dirección\s+física|\brfc\b(?!\s*\d)|razón\s+social/i.test(content)) {
        foundDomicile = true;
        legalFile = file;
      }
      if (!foundProfeco && /profeco|procuraduría\s+federal\s+del\s+consumidor/i.test(content)) {
        foundProfeco = true;
        const match = /profeco|procuraduría\s+federal\s+del\s+consumidor/i.exec(content);
        snippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "PROFECO copy";
      }
      if (foundCurrency && foundDomicile && foundProfeco) break;
    }

    if (foundCurrency || foundProfeco || foundDomicile) {
      return [{
        id: this.id,
        status: "review",
        file: legalFile || undefined,
        snippet: snippet || undefined,
        message: "Mexican consumer disclosures detected. Under LFPC Art. 76 BIS, electronic transactions must clearly identify pricing in MXN (avoiding ambiguous '$' alone), disclose physical address/contact in Mexico or abroad, and inform consumers of dispute mechanisms.",
        fix: "Verify compliance with Mexican consumer protection guidelines (PROFECO NMX-COE-001-SCFI-2018)."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No explicit Mexican commercial disclosures detected. Ensure prices clarify MXN currency and legal notices include corporate domicile and dispute contacts for Mexico.",
      fix: "Disclose currency as MXN and add required LFPC Art. 76 BIS seller contact info."
    }];
  }
};
