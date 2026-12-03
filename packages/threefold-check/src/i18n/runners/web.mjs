// Web runtime check using Playwright: renders pages under pseudolocalized text expansion
// (+30-40% length with accented characters) to catch text truncation, CSS clipping,
// overflow, and missing translation keys.
// Gated on Playwright availability; returns honest 'unverified' when absent.
import { lookup as dnsLookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { isIP } from "node:net";

/** Parse a valid IPv6 literal (with optional :: compression and embedded IPv4) into 8 canonical 16-bit groups. */
function parseIpv6Groups(ip) {
  let text = String(ip).toLowerCase().replace(/^\[|\]$/g, "");
  const zoneIdx = text.indexOf("%");
  if (zoneIdx !== -1) text = text.slice(0, zoneIdx);
  const lastColon = text.lastIndexOf(":");
  if (lastColon !== -1 && text.slice(lastColon + 1).includes(".")) {
    const v4 = text.slice(lastColon + 1);
    if (isIP(v4) !== 4) return null;
    const [a, b, c, d] = v4.split(".").map(Number);
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const parts = [...left, ...Array(missing).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const groups = parts.map((p) => (/^[0-9a-f]{1,4}$/.test(p) ? Number.parseInt(p, 16) : Number.NaN));
  return groups.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? groups : null;
}

/** Always block cloud metadata addresses (169.254.0.0/16 and IPv6-embedded/mapped/NAT64/6to4 forms, plus fd00:ec2::254). */
function isCloudMetadataIp(ip) {
  const addr = String(ip).toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(addr) === 4) {
    const [a, b] = addr.split(".").map(Number);
    return a === 169 && b === 254;
  }
  if (isIP(addr) === 6) {
    const g = parseIpv6Groups(addr);
    if (!g) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
    // IPv4-compatible ::/96, IPv4-mapped ::ffff:0:0/96, IPv4-translated ::ffff:0:0:0/96, NAT64 64:ff9b::/96.
    if (
      g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 &&
      ((g4 === 0 && (g5 === 0 || g5 === 0xffff)) || (g4 === 0xffff && g5 === 0))
    ) {
      return g6 === 0xa9fe;
    }
    if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) {
      return g6 === 0xa9fe;
    }
    // 6to4 2002::/16 embeds the IPv4 address in g1:g2.
    if (g0 === 0x2002) return g1 === 0xa9fe;
    // AWS IPv6 metadata endpoint fd00:ec2::254.
    if (g0 === 0xfd00 && g1 === 0x0ec2 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 0x0254) {
      return true;
    }
    return false;
  }
  return false;
}

/** Whether an IP literal (v4 or v6) is a public unicast address (mirrors modules/platform/netguard.mjs). */
function isPublicIp(ip) {
  const addr = String(ip).toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(addr) === 4) {
    const [a, b, c] = addr.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(addr) === 6) {
    const g = parseIpv6Groups(addr);
    if (!g) return false;
    const [g0, g1, g2, g3, g4, g5] = g;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && ((g4 === 0 && (g5 === 0 || g5 === 0xffff)) || (g4 === 0xffff && g5 === 0))) return false;
    if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) return false;
    if (
      (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) ||
      g0 === 0x2002 ||
      (g0 === 0x2001 && (g1 === 0x0000 || (g1 === 0x0002 && g2 === 0) || (g1 & 0xfff0) === 0x0020 || g1 === 0x0db8)) ||
      g0 === 0x3ffe ||
      (g0 === 0x3fff && (g1 & 0xf000) === 0)
    ) return false;
    if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) return false;
    return true;
  }
  return false;
}

export function isAllowedWebUrl(rawUrl, { allowLocal = true } = {}) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "metadata" || host === "metadata.google.internal") return false;
  if (isIP(host)) {
    if (isCloudMetadataIp(host)) return false;
    return allowLocal ? true : isPublicIp(host);
  }
  if (host === "localhost" || host === "localhost." || !host.includes(".") || /\.(localhost|local|internal|lan|home\.arpa|localdomain)\.?$/.test(host)) {
    return Boolean(allowLocal);
  }
  return true;
}

export async function resolvesAllowedWebUrl(rawUrl, { allowLocal = true, lookup = dnsLookup } = {}) {
  if (!isAllowedWebUrl(rawUrl, { allowLocal })) return false;
  const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(host)) return true;
  let addresses;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    return false;
  }
  if (!Array.isArray(addresses) || addresses.length === 0) return false;
  for (const a of addresses) {
    if (isCloudMetadataIp(a.address)) return false;
    if (!allowLocal && !isPublicIp(a.address)) return false;
  }
  return true;
}

// The browser file CHROME_PATH names, when it exists (a machine with Chrome but without Playwright's
// own browser build). Unset: Playwright's own browser. A local copy of the rule in
// modules/platform/browser.mjs, because this folder imports nothing outside itself (docs/open-source.md).
const localChrome = () => {
  const path = process.env.CHROME_PATH;
  return path && existsSync(path) ? path : undefined;
};

const ACCENT_MAP = {
  a: "ä", b: "ƀ", c: "ç", d: "đ", e: "ë", f: "ƒ", g: "ğ", h: "ħ", i: "ï",
  j: "ĵ", k: "ķ", l: "ł", m: "m", n: "ñ", o: "ö", p: "þ", q: "q", r: "ř",
  s: "š", t: "ţ", u: "ü", v: "v", w: "ŵ", x: "x", y: "ÿ", z: "ž",
  A: "Ä", B: "Ɓ", C: "Ç", D: "Đ", E: "Ë", F: "Ƒ", G: "Ğ", H: "Ħ", I: "Ï",
  J: "Ĵ", K: "Ķ", L: "Ł", M: "M", N: "Ñ", O: "Ö", P: "Þ", Q: "Q", R: "Ř",
  S: "Š", T: "Ţ", U: "Ü", V: "V", W: "Ŵ", X: "X", Y: "Ÿ", Z: "Ž"
};

/**
 * Expand text by ~30-40% with accented characters and enclosing brackets [ !!! ... !!! ].
 * Preserves variables like {name}, %s, and HTML tags.
 */
export function pseudolocalize(text) {
  if (typeof text !== "string" || !text.trim()) return text;

  // Protect tokens
  const tokens = [];
  const protectedText = text.replace(/(\{[a-zA-Z0-9_]+\}|%[a-zA-Z@]|<[^>]+>)/g, (match) => {
    tokens.push(match);
    return `\x00${tokens.length - 1}\x00`;
  });

  let transformed = "";
  for (const char of protectedText) {
    transformed += ACCENT_MAP[char] || char;
  }

  // Add ~35% length expansion
  const expansionLen = Math.max(2, Math.round(transformed.length * 0.35));
  const padding = " " + "~".repeat(expansionLen);

  let result = `[ !!! ${transformed}${padding} !!! ]`;

  // Restore tokens
  for (let i = 0; i < tokens.length; i++) {
    result = result.replace(`\x00${i}\x00`, tokens[i]);
  }

  return result;
}

/**
 * Run Playwright headless verification on the given web application URL.
 *
 * @param {object} options - Options: url (required), routes (optional), timeout, executablePath
 *   (optional: the browser file to start; the default is CHROME_PATH's when that file exists)
 * @returns {Promise<Array<object>>} - Check findings or pass result
 */
export async function runWebRuntimeCheck({ url, routes = ["/"], timeout = 10000, executablePath = localChrome(), allowLocal = true, lookup = dnsLookup } = {}) {
  if (!url) {
    return [{
      id: "CHK-RUN-WEB01",
      status: "unverified",
      message: "No URL provided for web runtime check. Pass --url http://localhost:port"
    }];
  }
  if (!(await resolvesAllowedWebUrl(url, { allowLocal, lookup }))) {
    return [{
      id: "CHK-RUN-WEB01",
      status: "unverified",
      message: `Refused non-public or unsupported URL for web runtime check: ${url}`
    }];
  }
  const baseUrl = new URL(url);

  let playwright;
  try {
    playwright = await import("playwright");
  } catch (err) {
    return [{
      id: "CHK-RUN-WEB01",
      status: "unverified",
      message: `Playwright not installed (${err.message}). Run: npm install -D playwright && npx playwright install chromium`
    }];
  }

  let browser;
  const findings = [];

  try {
    browser = await playwright.chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    await page.route?.("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) return route.continue();
      if (!(await resolvesAllowedWebUrl(reqUrl, { allowLocal, lookup }))) {
        return route.abort();
      }
      return route.continue();
    });

    for (const route of routes) {
      const fullUrl = new URL(route, baseUrl).href;
      if (!(await resolvesAllowedWebUrl(fullUrl, { allowLocal, lookup }))) {
        findings.push({
          id: "CHK-RUN-WEB01",
          status: "unverified",
          message: `Refused non-public route URL: ${fullUrl}`
        });
        continue;
      }
      await page.goto(fullUrl, { waitUntil: "domcontentloaded", timeout });
      const landedUrl = page.url?.() ?? fullUrl;
      if (!(await resolvesAllowedWebUrl(landedUrl, { allowLocal, lookup }))) {
        findings.push({
          id: "CHK-RUN-WEB01",
          status: "unverified",
          message: `Refused redirected non-public URL: ${landedUrl}`
        });
        continue;
      }

      // In-page evaluation: apply pseudo-localization and scan for overflow/clipping
      const routeIssues = await page.evaluate(() => {
        const issues = [];

        // 1. Text node pseudolocalization helper
        const accentMap = {
          a: "ä", b: "ƀ", c: "ç", d: "đ", e: "ë", f: "ƒ", g: "ğ", h: "ħ", i: "ï",
          j: "ĵ", k: "ķ", l: "ł", m: "m", n: "ñ", o: "ö", p: "þ", q: "q", r: "ř",
          s: "š", t: "ţ", u: "ü", v: "v", w: "ŵ", x: "x", y: "ÿ", z: "ž",
          A: "Ä", B: "Ɓ", C: "Ç", D: "Đ", E: "Ë", F: "Ƒ", G: "Ğ", H: "Ħ", I: "Ï",
          J: "Ĵ", K: "Ķ", L: "Ł", M: "M", N: "Ñ", O: "Ö", P: "Þ", Q: "Q", R: "Ř",
          S: "Š", T: "Ţ", U: "Ü", V: "V", W: "Ŵ", X: "X", Y: "Ÿ", Z: "Ž"
        };

        const transform = (str) => {
          if (!str || !str.trim()) return str;
          let out = "";
          for (let i = 0; i < str.length; i++) {
            out += accentMap[str[i]] || str[i];
          }
          const pad = " " + "~".repeat(Math.max(2, Math.round(out.length * 0.35)));
          return `[ !!! ${out}${pad} !!! ]`;
        };

        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            const parent = node.parentElement;
            if (!parent) return NodeFilter.FILTER_REJECT;
            const tag = parent.tagName.toLowerCase();
            if (["script", "style", "noscript", "svg", "code"].includes(tag)) {
              return NodeFilter.FILTER_REJECT;
            }
            if (!node.textContent || node.textContent.trim().length < 2) {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
        });

        const textNodes = [];
        let currNode;
        while ((currNode = walker.nextNode())) {
          textNodes.push(currNode);
        }

        // Apply pseudolocalization to DOM; step 3 reads the text as the page rendered it
        const originalTexts = textNodes.map((tn) => tn.textContent || "");
        for (const tn of textNodes) {
          tn.textContent = transform(tn.textContent);
        }

        // 2. Scan elements for clipping or overflow
        const allElements = document.querySelectorAll("body *");
        for (const el of allElements) {
          const style = window.getComputedStyle(el);
          const scrollW = el.scrollWidth;
          const clientW = el.clientWidth;
          const scrollH = el.scrollHeight;
          const clientH = el.clientHeight;

          // Horizontal overflow clipping
          if (scrollW > clientW + 2) {
            const hasClip = style.overflowX === "hidden" || style.overflowX === "clip" || style.textOverflow === "ellipsis";
            if (hasClip && clientW > 0) {
              issues.push({
                type: "overflow_horizontal",
                tag: el.tagName.toLowerCase(),
                className: el.className || "",
                text: el.innerText ? el.innerText.slice(0, 60) : "",
                scrollWidth: scrollW,
                clientWidth: clientW
              });
            }
          }

          // Vertical clipping with fixed height
          if (scrollH > clientH + 2 && (style.overflowY === "hidden" || style.overflowY === "clip")) {
            if (clientH > 0 && style.height !== "auto") {
              issues.push({
                type: "overflow_vertical",
                tag: el.tagName.toLowerCase(),
                className: el.className || "",
                text: el.innerText ? el.innerText.slice(0, 60) : "",
                scrollHeight: scrollH,
                clientHeight: clientH
              });
            }
          }
        }

        // 3. Scan for untranslated / missing key signatures
        for (const raw of originalTexts) {
          if (/\b(?:missing_translation|untranslated_key)\b/i.test(raw)) {
            issues.push({
              type: "missing_key",
              text: raw.slice(0, 80)
            });
          }
        }

        return issues;
      });

      for (const issue of routeIssues) {
        if (issue.type.startsWith("overflow")) {
          findings.push({
            id: "CHK-RUN-WEB01",
            status: "fail",
            snippet: `<${issue.tag} class="${issue.className}"> ${issue.text}...`,
            message: `Text clipping/overflow detected under pseudolocalized expansion at ${route} (${issue.type}: scroll=${issue.scrollWidth || issue.scrollHeight}px vs client=${issue.clientWidth || issue.clientHeight}px).`,
            fix: "Allow dynamic expansion: replace fixed widths/heights with flexible layouts (flex-wrap, min-width, or container queries)."
          });
        } else if (issue.type === "missing_key") {
          findings.push({
            id: "CHK-RUN-WEB01",
            status: "fail",
            snippet: issue.text,
            message: `Missing translation key detected at runtime at ${route}: "${issue.text}".`,
            fix: "Provide target translation for the key."
          });
        }
      }
    }
  } catch (err) {
    findings.push({
      id: "CHK-RUN-WEB01",
      status: "unverified",
      message: `Web runtime check execution error: ${err.message}`
    });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  if (findings.length > 0) return findings;
  return [{
    id: "CHK-RUN-WEB01",
    status: "pass",
    message: "Web runtime layout stability verified under pseudo-localization without text clipping."
  }];
}
