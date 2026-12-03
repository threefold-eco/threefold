// CHK-RUN-AND01: Android Emulator en-XA Pseudolocale
export const check = {
  id: "CHK-RUN-AND01",
  name: "Android Runtime Pseudolocale (en-XA)",
  platform: "android",
  severity: "error",
  verify: "runtime",
  source: "https://developer.android.com/guide/topics/resources/pseudolocales",
  description: "Launches Android emulator in en-XA pseudolocale (+30% expansion) to detect clipped views and text overlap.",

  async run(ctx) {
    if (!ctx.platforms.has("android")) {
      return [{ id: this.id, status: "not_applicable", message: "Android platform not detected." }];
    }

    if (!ctx.runtimeResults?.android) {
      return [{
        id: this.id,
        status: "unverified",
        message: "Runtime check unverified. Run threefold check with '--runtime android' (requires adb & emulator) to execute emulator test."
      }];
    }

    return ctx.runtimeResults.android;
  }
};
