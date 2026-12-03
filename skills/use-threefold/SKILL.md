---
name: use-threefold
description: Answer "what's different there vs here" questions about apps across markets, storefronts and language variants with the threefold library. Use when a task involves app store listings, charts, ads or creator posts in another country, or localising an app for es-ES, es-MX, es-AR, de-DE or ja-JP.
---

# Use threefold

threefold exposes four tools over MCP ([Agent tools docs](https://threefold.eco/docs/agent-tools/)): `app`, `market`, `check`, and `workspace`. Each tool answers one kind of question across Brand (storefront listings and screenshots), Paid (ad libraries) and Organic (social posts) in a single call.

## Core principle

**threefold returns evidence and criteria; the agent grades the user's material and cites the links.**

- Every result arrives as a concise markdown digest under a hard budget (~4,000 tokens).
- Each claim includes direct citation links (store URL, ad library URL, post URL).
- Every digest includes a `threefold.eco` link for the person behind the agent to inspect the visual evidence.
- Coverage lines state what threefold does not have; do not fill those gaps with guesses.
- Follow the "Go deeper" lines (`focus`, filters, `cursor`) to drill into details rather than repeating broad calls.

---

## When to call which tool

### 1. `app`
**Question:** How does this app show up across stores, pillars and markets?
- **When to use:** Whenever the user names a specific app—their own or a competitor's.
- **Key inputs:** `app` (name, App Store ID, `play:<package>`, or store URL), `markets` (optional, up to 5), `store` (`ios`, `play`), `focus` (`overview` default, `brand`, `paid`, `organic`, `reviews`, `changes`), `platform`, `format`, `since`, `cursor`.
- **Output:** Localised titles, subtitles, ratings, rank, screenshots, Paid ads and Organic posts by platform with longest-running examples, and differences across markets.

### 2. `market`
**Question:** What wins in this market and genre?
- **When to use:** Researching category dynamics, finding winning competitors, browsing creative references or online businesses (`focus: "entities"` across 32 markets), or comparing a target market to a home market or reference app.
- **Key inputs:** `market` (10 full app-store markets `gb us es mx ar br de fr jp kr`, plus 32 markets for `entities` and commercial ads), `genre` (plain words or slug, optional for `entities`, `paid`, `organic`, `library`), `like` (optional reference app), `vs` (optional home market), `store`, `focus` (`overview` default, `brand`, `paid`, `organic`, `entities`, `library`, `creators`, `pricing`, `language`, `launch`), `q`, `activeOnly`, `platform`, `format`, `cursor`.
- **Output:** Top apps and how localised they are, longest-running ads, top posts, price points, local vocabulary, and crossover differences.

---

## Creative references to original assets

When creating a launch video, paid ad, UGC script or store screenshot set for a target country, follow this three-step workflow:

1. **Pull country references:** Use the `market` tool (`focus` set to `"paid"`, `"organic"`, or `"library"`, filtering with `q`, `activeOnly`, `platform`, or `format`) or the `app` tool (`focus` set to `"paid"` or `"organic"`) to fetch performance-ranked local ads, videos and store references.
2. **Inspect visuals, links and signals:** Review the returned WebP stills, canonical YouTube watch/Shorts links, ad transparency / post URLs, full copy and longevity or outlier metrics (`days_running`, `winnerScore`, `outlierRatio`, `cluster`).
3. **Create original assets locally:** Study structure, pacing, visual hooks and local norms to produce original scripts, storyboards or designs under `originality_policy` (`reuse_source_footage: false`, `verbatim_translation_blocked: true`). Never reuse source footage or translate competitor copy verbatim.

### 3. `check`
**Question:** Is my listing, screenshot set, ad creative, name, codebase, or live app ready for this market?
- **When to use:** Validating or grading unreleased material, checking codebase localisation readiness, or requesting a market-entry brief for a live app.
- **Key inputs:** `market`, `what` (`listing`, `screenshots`, `ad`, `name`, `website`, `repo`, `app`), `url` (for `what: website`), `listing` (title, subtitle, keywords, promotional_text, description, screenshot_count), `app` (ID for a live app), `name`, `genre`, `from` (home market), `store`, `path` (for repo scan on local stdio server).
- **Output:** Rule check findings (limits, language/variant defects, keyword overlap), market criteria with numbers behind them, and reference examples from top apps. You then grade the user's material against those criteria.

### 4. `workspace`
**Question:** What do we track, who are our competitors, what changed, and what have we saved?
- **When to use:** Managing team memory and tracking state.
- **Key inputs:** `action` (`get` default, `set_apps`, `set_competitors`, `set_markets`, `watch`, `unwatch`, `changes`, `save`, `saved`), `apps`, `market`, `markets`, `home`, `item`, `since`.
- **Output:** Tracked apps, competitors per market, target markets, active watches, detected changes since last digest, and saved briefs. Once configured, `app`, `market`, and `check` resolve relative to this workspace context.

---

## Error handling

Stop and inform the user if a call returns HTTP 402 or an error code of `insufficient_balance`, `spend_cap_exceeded`, `fresh_pull_unpriced`, or `plan_limit`. Do not invent alternative data.
