// CHK-LEG-DE02: German Right of Withdrawal & Waiver (§ 312g, § 355 BGB)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-DE02",
  name: "German Withdrawal Right & Waiver (§ 312g, § 355 BGB)",
  platform: "legal",
  markets: ["de-DE", "de"],
  severity: "review",
  verify: "human",
  source: "https://www.gesetze-im-internet.de/bgb/__312g.html",
  description: "Audits for 14-day statutory right of withdrawal notice (Widerrufsbelehrung) and express waiver consent for digital goods. Human review required.",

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

      if (/widerruf|widerrufsbelehrung|widerrufsrecht/i.test(content)) {
        foundMention = true;
        foundFile = file;
        const match = /widerruf|widerrufsbelehrung|widerrufsrecht/i.exec(content);
        foundSnippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "Widerruf copy detected";
        break;
      }
    }

    if (foundMention) {
      return [{
        id: this.id,
        status: "review",
        file: foundFile,
        snippet: foundSnippet,
        message: "Detected right of withdrawal (Widerrufsrecht) copy. Under § 356 Abs. 5 BGB, instant delivery of digital content requires explicit consumer consent waiving withdrawal before purchase.",
        fix: "Verify with counsel that pre-purchase flow includes required waiver confirmation and model withdrawal form (Muster-Widerrufsformular)."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No German withdrawal notice (Widerrufsbelehrung) detected. Consumer sales in Germany mandate 14-day cancellation instructions or digital goods waiver (§ 312g BGB).",
      fix: "Provide Widerrufsbelehrung and digital waiver terms."
    }];
  }
};
