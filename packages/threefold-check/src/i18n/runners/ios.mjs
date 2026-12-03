// iOS runtime verification runner: command builders and output parsers for
// xcodebuild and xcrun simctl under Double-Length pseudolanguage.

import { cutText } from "#core/cut-text.mjs";

/**
 * Build CLI commands to boot simulator, launch app under Double-Length pseudolocale, and capture screenshot.
 */
export function buildSimctlCommands({
  deviceId = "booted",
  bundleId,
  locale = "es_ES",
  doubleLength = true,
  screenshotPath = "screenshot-ios.png"
} = {}) {
  if (!bundleId) throw new Error("bundleId is required to build simctl launch command.");

  const langArg = doubleLength ? "-AppleLanguages '(Double-Length)'" : "";
  const localeArg = locale ? `-AppleLocale '${locale}'` : "";

  return {
    boot: `xcrun simctl boot ${deviceId}`,
    launch: `xcrun simctl launch ${deviceId} ${bundleId} ${langArg} ${localeArg}`.trim(),
    screenshot: `xcrun simctl io ${deviceId} screenshot "${screenshotPath}"`,
    terminate: `xcrun simctl terminate ${deviceId} ${bundleId}`
  };
}

/**
 * Build xcodebuild test execution command passing Double-Length runtime arguments.
 */
export function buildXcodebuildTestCommand({
  projectPath,
  workspacePath,
  scheme,
  destination = "platform=iOS Simulator,name=iPhone 16",
  doubleLength = true
} = {}) {
  const fileArg = workspacePath
    ? `-workspace "${workspacePath}"`
    : projectPath
      ? `-project "${projectPath}"`
      : "";

  const schemeArg = scheme ? `-scheme "${scheme}"` : "";
  const launchArg = doubleLength ? 'OTHER_APP_LAUNCH_ARGUMENTS="-AppleLanguages (Double-Length)"' : "";

  return `xcodebuild test ${fileArg} ${schemeArg} -destination "${destination}" ${launchArg}`.trim();
}

/**
 * Parse output from xcodebuild test execution.
 */
export function parseXcodebuildOutput(stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`;
  const failures = [];
  const layoutWarnings = [];

  // Match test failure lines: Test Case '-[TestClass testMethod]' failed (0.123 seconds).
  const failureRegex = /Test Case '-\[([^\]]+)\]' failed \((\d+\.\d+) seconds\)/g;
  let match;
  while ((match = failureRegex.exec(combined)) !== null) {
    failures.push({
      testCase: match[1],
      duration: parseFloat(match[2]),
      snippet: match[0]
    });
  }

  // Detect Auto Layout constraint conflicts
  if (combined.includes("Unable to simultaneously satisfy constraints")) {
    const constraintMatches = combined.match(/Unable to simultaneously satisfy constraints[\s\S]*?(?=\n\n|$)/g) || [];
    for (const cm of constraintMatches) {
      layoutWarnings.push({
        type: "layout_constraint_conflict",
        message: "Auto Layout constraint conflict detected under text expansion.",
        snippet: cutText(cm, 150)
      });
    }
  }

  // Detect explicit truncation assertions
  const truncationRegex = /(?:Assertion Failure:.*?|Error:.*?)(?:truncated|overflow|clipping|bounds exceeded)/gi;
  let truncMatch;
  while ((truncMatch = truncationRegex.exec(combined)) !== null) {
    failures.push({
      testCase: "UITruncationAssertion",
      message: truncMatch[0],
      snippet: truncMatch[0]
    });
  }

  const passed = !combined.includes("** TEST FAILED **") && failures.length === 0;

  return {
    passed,
    testSucceeded: combined.includes("** TEST SUCCEEDED **"),
    failures,
    layoutWarnings
  };
}

/**
 * Parse xcrun simctl launch or process execution output.
 */
export function parseSimctlOutput(stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`.trim();
  const pidMatch = combined.match(/(\w[\w.-]+):\s+(\d+)/);
  const isCrash = /SIGSEGV|SIGABRT|CRASHED|exited with code/i.test(combined);

  return {
    success: !isCrash && (pidMatch !== null || combined.includes("screenshot")),
    pid: pidMatch ? parseInt(pidMatch[2], 10) : null,
    crash: isCrash,
    raw: combined
  };
}
