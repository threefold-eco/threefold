// CHK-LEG-DE01: German Impressum (§ 5 DDG / TMG)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-DE01",
  name: "German Impressum (§ 5 DDG)",
  platform: "legal",
  markets: ["de-DE", "de"],
  severity: "review",
  verify: "human",
  source: "https://www.gesetze-im-internet.de/ddg/__5.html",
  description: "Audits for presence of mandatory provider disclosures (Impressum) under § 5 Digitale-Dienste-Gesetz. Human review required; threefold never certifies legal compliance.",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["de"], exact: ["de", "de-de"] })) {
      return [{ id: this.id, status: "not_applicable", message: "German market not in scope." }];
    }

    let foundMention = false;
    let foundFile = null;
    let foundSnippet = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (/impressum/i.test(content) || /legal\s*notice/i.test(content) || /anbieterkennzeichnung/i.test(content)) {
        foundMention = true;
        foundFile = file;
        const match = /impressum|legal\s*notice|anbieterkennzeichnung/i.exec(content);
        foundSnippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100).trim(), 240) : "Impressum link detected";
        break;
      }
    }

    if (foundMention) {
      return [{
        id: this.id,
        status: "review",
        file: foundFile,
        snippet: foundSnippet,
        message: "Detected Impressum reference in German copy. Human review required to verify mandatory details (company name, physical address, authorized representatives, email/phone, commercial register number, VAT ID) are complete and accessible within 2 clicks (§ 5 DDG).",
        fix: "Verify complete legal entity information with German legal counsel."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No Impressum or Legal Notice reference found. Commercial apps targeting Germany (§ 5 DDG) require an easily recognizable, directly accessible Impressum.",
      fix: "Add an 'Impressum' section or link reachable within 2 taps/clicks."
    }];
  }
};
