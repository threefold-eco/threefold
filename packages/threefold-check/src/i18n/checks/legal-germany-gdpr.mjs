// CHK-LEG-DE04: German GDPR / DSGVO Privacy Policy (Art. 13/14 GDPR)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-DE04",
  name: "German GDPR / DSGVO Privacy Policy",
  platform: "legal",
  markets: ["de-DE", "de"],
  severity: "review",
  verify: "human",
  source: "https://gdpr-info.eu/art-13-gdpr/",
  description: "Audits for presence of German data protection declaration (Datenschutzerklärung) with required DPO and user rights disclosures under DSGVO / GDPR Art. 13 & 14.",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["de"], exact: ["de", "de-de"] })) {
      return [{ id: this.id, status: "not_applicable", message: "German market not in scope." }];
    }

    let foundPrivacy = false;
    let privacyFile = null;
    let snippet = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (/datenschutz|datenschutzerklärung|privacy\s*policy/i.test(content)) {
        foundPrivacy = true;
        privacyFile = file;
        const match = /datenschutz|privacy\s*policy/i.exec(content);
        snippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "Datenschutz copy detected";
        break;
      }
    }

    if (foundPrivacy) {
      return [{
        id: this.id,
        status: "review",
        file: privacyFile,
        snippet,
        message: "German privacy policy reference detected. Human review required to ensure presence of controller identity (Verantwortlicher), Data Protection Officer (if mandated), legal bases, and data subject rights (Art. 15-22 DSGVO).",
        fix: "Audit privacy notice with EU counsel."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No German privacy policy (Datenschutzerklärung) link found. Operating in Germany requires a readily accessible privacy policy in German (Art. 12-14 DSGVO).",
      fix: "Add accessible link to localized Datenschutzerklärung."
    }];
  }
};
