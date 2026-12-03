// CHK-RUN-IOS01: iOS Simulator Double-Length Pseudolanguage
export const check = {
  id: "CHK-RUN-IOS01",
  name: "iOS Runtime Double-Length Pseudolanguage",
  platform: "ios",
  severity: "error",
  verify: "runtime",
  source: "https://developer.apple.com/documentation/xcode/testing-your-internationalized-app",
  description: "Runs Xcode UITests with -AppleLanguages (Double-Length) to detect simulator truncation and layout clipping.",

  async run(ctx) {
    if (!ctx.platforms.has("ios")) {
      return [{ id: this.id, status: "not_applicable", message: "iOS platform not detected." }];
    }

    if (!ctx.runtimeResults?.ios) {
      return [{
        id: this.id,
        status: "unverified",
        message: "Runtime check unverified. Run threefold check with '--runtime ios' (requires xcodebuild & simctl) to execute simulator test."
      }];
    }

    return ctx.runtimeResults.ios;
  }
};
