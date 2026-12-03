// CHK-LEG-JP01: Japan Tokushoho Disclosure (特定商取引法に基づく表記)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-JP01",
  name: "Japan Tokushoho Disclosure (特定商取引法に基づく表記)",
  platform: "legal",
  markets: ["ja-JP", "ja", "jp"],
  severity: "review",
  verify: "human",
  source: "https://www.no-trouble.caa.go.jp/foreignlanguage/english/mailorder/",
  description: "Audits for presence of mandatory commercial seller disclosures under Japan's Act on Specified Commercial Transactions (特定商取引法). Human review required.",

  async run(ctx) {
    if (!marketInScope(ctx, { langs: ["ja"], regions: ["jp"] })) {
      return [{ id: this.id, status: "not_applicable", message: "Japan market not in scope." }];
    }

    let foundTokushoho = false;
    let tokushohoFile = null;
    let snippet = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (/特定商取引法|特定商取引に関する法律|tokushoho/i.test(content)) {
        foundTokushoho = true;
        tokushohoFile = file;
        const match = /特定商取引法|特定商取引|tokushoho/i.exec(content);
        snippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "特定商取引法に基づく表記";
        break;
      }
    }

    if (foundTokushoho) {
      return [{
        id: this.id,
        status: "review",
        file: tokushohoFile,
        snippet,
        message: "Found '特定商取引法に基づく表記' (Tokushoho) disclosure reference. Under Japanese law, digital sellers must state corporate name, representative, address, phone number, payment timing, delivery timing, cancellation/return terms, and software operational environment.",
        fix: "Verify statutory disclosures against Japanese Consumer Affairs Agency (CAA) requirements."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No '特定商取引法に基づく表記' (Act on Specified Commercial Transactions) link or page detected. Mandatory for commercial digital sales in Japan.",
      fix: "Add dedicated '特定商取引法に基づく表記' page linking seller corporate identity, address, phone, pricing, and refund policies."
    }];
  }
};
