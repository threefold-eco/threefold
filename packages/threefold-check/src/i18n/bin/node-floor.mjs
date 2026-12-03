// The oldest Node major that the published package supports (its package.json says `engines.node >=22`,
// scripts/release/pack-oss-check.mjs). The scanner is tested on Node 22 and later only: on Node 20 the plural check
// failed with "suffixPlurals.map is not a function" and the verdict came out `incomplete` for every project (issue 589).
// BUG-520: the stop keeps a person on Node 20 from a false verdict. Remove when the package supports Node 20 and a test runs it there.
// Imports nothing, so it loads on any Node.
export const MIN_NODE_MAJOR = 22;

/**
 * One line that says why the command stops, or null when this Node is new enough.
 * @param {string} version - `process.versions.node`, for example "20.19.5"
 * @returns {string | null}
 */
export function unsupportedNodeMessage(version) {
  const major = Number.parseInt(version, 10);
  if (major >= MIN_NODE_MAJOR) return null;
  return `threefold-check needs Node ${MIN_NODE_MAJOR} or later, and this is Node ${version}. Install Node ${MIN_NODE_MAJOR} (https://nodejs.org), then run it again.`;
}
