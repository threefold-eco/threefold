// CHK-RUN-WEB01: Playwright Web Runtime Layout Stability & Pseudolocalization
export const check = {
  id: "CHK-RUN-WEB01",
  name: "Web Pseudolocale Layout & Overflow",
  platform: "web",
  severity: "error",
  verify: "runtime",
  source: "https://developer.android.com/guide/topics/resources/pseudolocales",
  description: "Renders web routes under pseudolocalized text expansion (+30-40% length with accented characters) to catch text truncation, bounding-box clipping, and missing translation keys.",

  async run(ctx) {
    if (!ctx.platforms.has("web")) {
      return [{ id: this.id, status: "not_applicable", message: "Web platform not detected." }];
    }

    // When run in static mode without explicit runtime runner
    if (!ctx.runtimeResults?.web) {
      return [{
        id: this.id,
        status: "unverified",
        message: "Runtime check unverified. Run threefold check with '--runtime web --url <url>' to execute Playwright layout verification."
      }];
    }

    return ctx.runtimeResults.web;
  }
};
