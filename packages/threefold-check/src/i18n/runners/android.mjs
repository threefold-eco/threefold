// Android runtime verification runner: command builders and output parsers for
// adb and Gradle connectedAndroidTest under en-XA pseudolocale (+30% expansion).

/**
 * Build adb commands to configure pseudolocale, launch activity, and capture screenshot.
 */
export function buildAdbCommands({
  packageName,
  activityName,
  locale = "en-XA",
  screenshotPath = "screenshot-android.png"
} = {}) {
  if (!packageName) throw new Error("packageName is required to build adb commands.");

  const component = activityName ? `${packageName}/${activityName}` : packageName;

  return {
    setLocale: `adb shell setprop persist.sys.locale ${locale}`,
    startApp: `adb shell am start -n ${component} --es locale ${locale}`,
    screenshot: `adb shell screencap -p /sdcard/screenshot.png`,
    pullScreenshot: `adb pull /sdcard/screenshot.png "${screenshotPath}"`,
    forceStop: `adb shell am force-stop ${packageName}`
  };
}

/**
 * Build Gradle command for instrumentation tests with pseudolocale runner arguments.
 */
export function buildGradleTestCommand({ projectDir = ".", locale = "en-XA" } = {}) {
  return `${projectDir}/gradlew connectedAndroidTest -Pandroid.testInstrumentationRunnerArguments.locale=${locale}`;
}

/**
 * Parse output from adb execution (am start, screencap, logcat).
 */
export function parseAdbOutput(stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`.trim();
  const isCrash = /FATAL EXCEPTION|ANR in|Process crashed/i.test(combined);
  const isError = /Error: Activity class .* does not exist|Error type \d+/i.test(combined);

  let errorDetail = null;
  if (isCrash) errorDetail = "Application crashed at runtime.";
  else if (isError) errorDetail = combined.match(/Error:.*|Error type \d+.*/)?.[0] || "Unknown launch error";

  return {
    success: !isCrash && !isError,
    crash: isCrash,
    error: errorDetail,
    raw: combined
  };
}

/**
 * Parse Gradle connectedAndroidTest console output.
 */
export function parseConnectedCheckOutput(stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`;
  const failures = [];

  // Match test failures: com.example.UITest > testExpansion FAILED
  const failureRegex = /(\w[\w.]+) > (\w+) FAILED/g;
  let match;
  while ((match = failureRegex.exec(combined)) !== null) {
    failures.push({
      suite: match[1],
      testName: match[2],
      snippet: match[0]
    });
  }

  const buildFailed = combined.includes("BUILD FAILED");
  const passed = !buildFailed && failures.length === 0;

  return {
    passed,
    buildFailed,
    failures
  };
}
