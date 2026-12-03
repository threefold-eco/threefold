// CHK-LEG-ES01: Spain Consumer Terms & Withdrawal (TRLGDCU Art. 60)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-ES01",
  name: "Spain Consumer Terms & Withdrawal (TRLGDCU Art. 60)",
  platform: "legal",
  markets: ["es-ES", "es"],
  severity: "review",
  verify: "human",
  source: "https://www.boe.es/buscar/act.php?id=BOE-A-2007-20555",
  description: "Audits for presence of Spanish-language terms of service and statutory 14-day right of withdrawal (derecho de desistimiento) under Spain's General Consumer Protection Law (TRLGDCU).",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["es"], exact: ["es", "es-es"] })) {
      return [{ id: this.id, status: "not_applicable", message: "Spain (es-ES) market not in scope." }];
    }

    let foundTermsInSpanish = false;
    let foundDesistimiento = false;
    let snippet = null;
    let termsFile = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (!foundTermsInSpanish && /términos\s+y\s+condiciones|condiciones\s+de\s+uso|aviso\s+legal/i.test(content)) {
        foundTermsInSpanish = true;
        termsFile = file;
        const match = /términos\s+y\s+condiciones|condiciones\s+de\s+uso|aviso\s+legal/i.exec(content);
        snippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "Términos copy";
      }
      if (!foundDesistimiento && /desistimiento|derecho\s+de\s+desistimiento/i.test(content)) {
        foundDesistimiento = true;
      }
      if (foundTermsInSpanish && foundDesistimiento) break;
    }

    if (foundTermsInSpanish && foundDesistimiento) {
      return [{
        id: this.id,
        status: "review",
        file: termsFile,
        snippet,
        message: "Found Spanish terms and 'desistimiento' reference. Under Spain's TRLGDCU Art. 60, consumer contracts must provide pre-contractual terms in Spanish with 14-day withdrawal conditions.",
        fix: "Conduct human legal review of pre-contractual terms with Spanish counsel."
      }];
    }

    if (foundTermsInSpanish) {
      return [{
        id: this.id,
        status: "review",
        file: termsFile,
        snippet,
        message: "Found Spanish terms of service, but no reference to consumer right of withdrawal ('derecho de desistimiento'). Required for online contracts under Spanish TRLGDCU.",
        fix: "Add 14-day derecho de desistimiento disclosures or digital waiver clause."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No Spanish-language terms of service or legal notice detected. Spanish law requires terms and dispute notices to be provided in Spanish for users in Spain.",
      fix: "Provide localized 'Términos y condiciones' and 'Aviso legal' in Spanish."
    }];
  }
};
