// CHK-LEG-AR01: Argentina "Botón de arrepentimiento" (Res. 271/2020 & 424/2020)
import { cutText } from "#core/cut-text.mjs";
import { legalCandidateFiles, marketInScope } from "../legal-files.mjs";

export const check = {
  id: "CHK-LEG-AR01",
  name: "Argentina Botón de Arrepentimiento (Res. 271/2020)",
  platform: "legal",
  markets: ["es-AR", "ar"],
  severity: "review",
  verify: "human",
  source: "https://www.boletinoficial.gob.ar/detalleAviso/primera/234677/20200908",
  description: "Audits for presence of mandatory statutory link/button 'Botón de arrepentimiento' and 'Botón de baja' under Argentine Consumer Defense Resolutions 271/2020 & 424/2020.",

  async run(ctx) {
    if (!marketInScope(ctx, { regions: ["ar"], exact: ["ar", "es-ar"] })) {
      return [{ id: this.id, status: "not_applicable", message: "Argentina (es-AR) market not in scope." }];
    }

    let foundArrepentimiento = false;
    let foundBaja = false;
    let buttonFile = null;
    let snippet = null;

    for (const file of legalCandidateFiles(ctx)) {
      const content = await ctx.readFile(file);
      if (!content) continue;

      if (!foundArrepentimiento && /botón\s+de\s+arrepentimiento|boton\s+de\s+arrepentimiento/i.test(content)) {
        foundArrepentimiento = true;
        buttonFile = file;
        const match = /botón\s+de\s+arrepentimiento|boton\s+de\s+arrepentimiento/i.exec(content);
        snippet = match ? cutText(content.slice(Math.max(0, match.index - 100), match.index + match[0].length + 100), 240) : "Botón de arrepentimiento";
      }
      if (!foundBaja && /botón\s+de\s+baja|boton\s+de\s+baja/i.test(content)) {
        foundBaja = true;
      }
      if (foundArrepentimiento && foundBaja) break;
    }

    if (foundArrepentimiento) {
      return [{
        id: this.id,
        status: "review",
        file: buttonFile,
        snippet,
        message: "Detected 'Botón de arrepentimiento' copy. Under Argentine Res. 271/2020, providers of goods/services on the web or mobile apps must display a prominent, direct link labeled strictly 'Botón de arrepentimiento' on the home page or main interface, allowing consumers to revoke the purchase within 10 days.",
        fix: "Verify placement with Argentine counsel (prominent, accessible without prior login, delivering cancellation confirmation code within 24h)."
      }];
    }

    return [{
      id: this.id,
      status: "review",
      message: "No 'Botón de arrepentimiento' detected. Under Argentine Law 24.240 and Res. 271/2020, apps and websites selling to consumers in Argentina must display an easily visible link labeled 'Botón de arrepentimiento' on the home/landing screen.",
      fix: "Add link/button with exact label 'Botón de arrepentimiento' on the home screen linking to a revocation form."
    }];
  }
};
