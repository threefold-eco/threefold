// CHK-IOS-004: CFBundleDevelopmentRegion setting in Info.plist
import { posix } from "node:path";
import { isPrimaryManifest } from "../context.mjs";

const DEV_LANG_VAR_RE = /^\$[({]DEVELOPMENT_LANGUAGE[})]$/;

function findMatchingBrace(text, openIdx) {
  let depth = 0;
  let inQuote = false;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== "\\") inQuote = !inQuote;
    else if (!inQuote) {
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  return -1;
}

function extractAssignmentBlock(content, id) {
  const re = new RegExp(`\\b${id}(?:\\s*\\/\\*[^*]*\\*\\/)?\\s*=\\s*\\{`);
  const m = re.exec(content);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  const closeIdx = findMatchingBrace(content, openIdx);
  return closeIdx === -1 ? null : content.slice(openIdx + 1, closeIdx);
}

/**
 * Inspect Xcode project files to collect per-project generated Info.plists and valid developmentRegion flags.
 * Only the PBXProject's own buildConfigurationList applies project-wide (every config must set YES), so an
 * unrelated Widget/Test target with GENERATE_INFOPLIST_FILE = YES never exempts an App target's Info.plist.
 */
async function inspectXcodeProjects(ctx) {
  const projects = [];
  for (const project of ctx.findFiles((f) => f.endsWith(".xcodeproj/project.pbxproj"))) {
    const content = (await ctx.readFile(project)) ?? "";
    const sourceRoot = posix.dirname(posix.dirname(project));

    let pbxScope = content;
    const pbxIsa = /\bisa\s*=\s*PBXProject\s*;/.exec(content);
    if (pbxIsa) {
      // Walk backward to the enclosing '{' of the PBXProject entry.
      let depth = 0;
      let inQuote = false;
      for (let i = pbxIsa.index; i >= 0; i--) {
        const ch = content[i];
        if (ch === '"' && content[i - 1] !== "\\") inQuote = !inQuote;
        else if (!inQuote) {
          if (ch === "}") depth++;
          else if (ch === "{") {
            if (depth === 0) {
              const end = findMatchingBrace(content, i);
              if (end !== -1) pbxScope = content.slice(i + 1, end);
              break;
            }
            depth--;
          }
        }
      }
    }

    const validRegion = /\bdevelopmentRegion\s*=\s*"?[A-Za-z][\w-]*"?\s*;/.test(pbxScope);
    const generated = new Set();

    if (validRegion) {
      // Extract every buildSettings = { ... } block cleanly with balanced braces.
      const blocks = [];
      for (const m of content.matchAll(/\bbuildSettings\s*=\s*\{/g)) {
        const openIdx = m.index + m[0].length - 1;
        const closeIdx = findMatchingBrace(content, openIdx);
        if (closeIdx !== -1) blocks.push(content.slice(openIdx + 1, closeIdx));
      }

      // Map XCBuildConfiguration IDs -> their buildSettings body.
      const configsById = new Map();
      for (const m of content.matchAll(/\b([A-Za-z0-9_]+)(?:\s*\/\*[^*]*\*\/)?\s*=\s*\{/g)) {
        const id = m[1];
        const openIdx = m.index + m[0].length - 1;
        const closeIdx = findMatchingBrace(content, openIdx);
        if (closeIdx === -1) continue;
        const body = content.slice(openIdx + 1, closeIdx);
        if (!/\bisa\s*=\s*XCBuildConfiguration\s*;/.test(body)) continue;
        const bsMatch = /\bbuildSettings\s*=\s*\{/.exec(body);
        if (!bsMatch) continue;
        const bsOpen = bsMatch.index + bsMatch[0].length - 1;
        const bsClose = findMatchingBrace(body, bsOpen);
        if (bsClose !== -1) configsById.set(id, body.slice(bsOpen + 1, bsClose));
      }

      // Project-level GENERATE_INFOPLIST_FILE applies only if the PBXProject's own configuration list exists and every config in it sets YES.
      let projectGenerates = false;
      const projConfigListId = /\bbuildConfigurationList\s*=\s*([A-Za-z0-9_]+)/.exec(pbxScope)?.[1];
      if (projConfigListId) {
        const listBody = extractAssignmentBlock(content, projConfigListId);
        const listMatch = listBody ? /\bbuildConfigurations\s*=\s*\(([\s\S]*?)\);/.exec(listBody) : null;
        if (listMatch) {
          const cfgIds = [...listMatch[1].matchAll(/\b([A-Za-z0-9_]+)\b(?:\s*\/\*[^*]*\*\/)?\s*(?:,|$)/gm)].map((m) => m[1]);
          if (cfgIds.length > 0) {
            projectGenerates = cfgIds.every((id) => {
              const s = configsById.get(id);
              return s ? /\bGENERATE_INFOPLIST_FILE\s*=\s*YES\s*;/.test(s) : false;
            });
          }
        }
      }

      const byPlist = new Map();
      for (const settings of blocks) {
        const path = /\bINFOPLIST_FILE\s*=\s*"?([^";\n]+?)"?\s*;/.exec(settings)?.[1];
        if (!path) continue;
        const file = posix.normalize(posix.join(sourceRoot, path.replace(/^\$\((?:SRCROOT|PROJECT_DIR)\)\//, "")));
        const explicitYes = /\bGENERATE_INFOPLIST_FILE\s*=\s*YES\s*;/.test(settings);
        const explicitNo = /\bGENERATE_INFOPLIST_FILE\s*=\s*NO\s*;/.test(settings);
        const generates = explicitYes || (projectGenerates && !explicitNo);
        byPlist.set(file, (byPlist.get(file) ?? true) && generates);
      }
      for (const [file, generates] of byPlist) if (generates) generated.add(file);
    }

    projects.push({ sourceRoot, validRegion, generated });
  }

  const owningProject = (plistFile) => {
    let best = null;
    for (const proj of projects) {
      const matches = proj.sourceRoot === "." || plistFile === proj.sourceRoot || plistFile.startsWith(`${proj.sourceRoot}/`);
      if (matches && (!best || proj.sourceRoot.length > best.sourceRoot.length)) best = proj;
    }
    return best;
  };

  return { owningProject };
}

export const check = {
  id: "CHK-IOS-004",
  name: "iOS CFBundleDevelopmentRegion Setting",
  platform: "ios",
  severity: "warn",
  verify: "static",
  source: "https://developer.apple.com/documentation/bundleresources/information_property_list/cfbundledevelopmentregion",
  description: "Ensures base fallback region in Info.plist (CFBundleDevelopmentRegion) is non-empty and valid.",

  async run(ctx) {
    const infoPlistFiles = ctx.findFiles((f) => isPrimaryManifest(f, "Info.plist"));
    if (infoPlistFiles.length === 0) {
      return [{ id: this.id, status: "not_applicable", message: "No iOS Info.plist file found." }];
    }

    const findings = [];
    const { owningProject } = await inspectXcodeProjects(ctx);

    for (const file of infoPlistFiles) {
      const content = await ctx.readFile(file);
      if (!content) continue;
      const proj = owningProject(file);

      const devRegionMatch = content.match(/<key>CFBundleDevelopmentRegion<\/key>\s*<string>([^<]*)<\/string>/i);
      if (!devRegionMatch) {
        if (proj?.generated.has(file)) continue;
        findings.push({
          id: this.id,
          status: "fail",
          file,
          message: "Info.plist is missing CFBundleDevelopmentRegion key.",
          fix: "Add <key>CFBundleDevelopmentRegion</key><string>en</string> (or your base region)."
        });
      } else {
        const region = devRegionMatch[1].trim();
        if (!region) {
          findings.push({
            id: this.id,
            status: "fail",
            file,
            message: "CFBundleDevelopmentRegion is empty in Info.plist.",
            fix: "Set CFBundleDevelopmentRegion to your project default language code (e.g. 'en')."
          });
        } else if (DEV_LANG_VAR_RE.test(region) && proj && !proj.validRegion) {
          findings.push({
            id: this.id,
            status: "fail",
            file,
            message: `CFBundleDevelopmentRegion references ${region}, but the Xcode project defines no valid developmentRegion.`,
            fix: "Set developmentRegion = en (or your base language) in project.pbxproj."
          });
        }
      }
    }

    if (findings.length > 0) return findings;
    return [{ id: this.id, status: "pass", message: "CFBundleDevelopmentRegion is configured in Info.plist." }];
  }
};
