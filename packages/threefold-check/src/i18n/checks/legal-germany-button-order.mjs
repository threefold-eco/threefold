// CHK-LEG-DE03: German Order Button Wording (Button-Lösung, § 312j Abs. 3 BGB)
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-DE03",
  name: "German Button-Lösung CTA (§ 312j BGB)",
  platform: "legal",
  markets: ["de-DE", "de"],
  severity: "review",
  verify: "human",
  source: "https://www.gesetze-im-internet.de/bgb/__312j.html",
  description: "Audits checkout CTA button text in German flows for strict statutory phrasing ('Zahlungspflichtig bestellen', 'Kaufen', 'Kostenpflichtig abonnieren'). Human review required.",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["de"], exact: ["de", "de-de"] })) {
      return [{ id: this.id, status: "not_applicable", message: "German market not in scope." }];
    }

    let foundValidButton = false;
    let foundAmbiguousButton = false;
    let snippet = null;
    let buttonFile = null;

    const validPatterns = /zahlungspflichtig\s+bestellen|kaufen|kostenpflichtig\s+abonnieren|kostenpflichtig\s+bestellen/i;
    const ambiguousPatterns = /(?:anmelden|registrieren|weiter|bestellen|abonnieren|jetzt\s+starten)(?!\s*\(kostenlos\))/i;

    for (const file of legalCandidateFiles(ctx, { includeText: false, includeMarkdown: false })) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (validPatterns.test(content)) {
        foundValidButton = true;
        buttonFile = file;
        const match = content.match(validPatterns);
        snippet = match ? match[0] : "";
        break;
      } else if (ambiguousPatterns.test(content) && (file.includes("checkout") || file.includes("pricing") || file.includes("pay") || file.includes("order"))) {
        foundAmbiguousButton = true;
        buttonFile = file;
        const match = content.match(ambiguousPatterns);
        snippet = match ? match[0] : "";
      }
    }

    if (foundValidButton) {
      return [{
        id: this.id,
        status: "review",
        file: buttonFile,
        snippet,
        message: `Detected compliant German ordering button wording "${snippet}". Under § 312j Abs. 3 BGB, the order button must clearly indicate a payment obligation. Human review recommended.`,
        fix: "Confirm button text with German legal counsel."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      file: buttonFile || undefined,
      snippet: snippet || undefined,
      message: "No standard German statutory checkout button phrasing found ('Zahlungspflichtig bestellen', 'Kaufen'). Ambiguous labels ('Weiter', 'Anmelden', 'Starten') violate § 312j Abs. 3 BGB and make sales contracts voidable.",
      fix: "Ensure payment submission buttons use 'Zahlungspflichtig bestellen', 'Kaufen', or 'Kostenpflichtig abonnieren'."
    }];
  }
};
