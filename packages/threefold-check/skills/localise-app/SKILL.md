---
name: localise-app
description: Check a product for a new country and fix what is missing. Run the local `npx threefold-check` scanner (or fetch rules with the hosted `check` tool when no shell is available). It reads the code, the translations, the App Store keyword fields, a website's hreflang tags and sitemap, and an online shop's currency, payment methods and shipping and returns pages. Fix what the findings show, work down the ranked fix list, and re-run until the verdict is complete_static. Use for "localise this app for Germany", "is this app ready for Japan", "is my site ready for France", "add Spanish", i18n and l10n work on iOS, Android, Flutter, React Native and web apps, sites and shops.
---

# Localise an app

Run the published local scanner (`npx threefold-check`) on the repository: it is free, Apache-2.0, requires no account, needs Node 22 or later and never uploads source code. If your environment has no shell or cannot run `npx`, fall back to the hosted MCP tool `check` with `{ "market": "de", "what": "repo", "platform": "ios" }` (the short market code, and `ios`, `android`, `flutter`, `react-native` or `web` for the app's stack), once for each market: apply its rules to your open files and state plainly that no local scan verdict was run.

## The outcome, and the command that proves it

The app is ready for the target markets when this command exits with code 0:

```bash
npx threefold-check . --markets de-DE,ja-JP
```

Its first line then starts with `complete_static` (every static check passed) or `complete` (the runtime checks passed too). Use the locale tags of the markets the person named. The command is free. It reads the files on this machine, needs no account and sends nothing.

| Exit code | First word | Meaning |
|---|---|---|
| 0 | `complete`, `complete_static` | Done. `complete_static` is the target of this skill |
| 1 | `incomplete` | One check or more fails. Fix and run again |
| 2 | (an error on stderr) | Wrong option or unreadable path. Fix the command, not the app |

**Never report a pass that the command did not print.** Do not write "ready" or "compliant" from your own reading of the files.

## The loop

1. **Run** the command with `--json` and read the report:
   - `verdict`, and `market_verdicts` with one verdict for each market.
   - `checks[]`: each has `id`, `status`, `severity` and `findings[]`. A finding has `file`, `line`, `message` and `fix`.
   - `fix_list[]`: the failing and warning checks ranked by impact, highest first. Each has `rank`, `evidence` (the line that proves it), `fix` and `needs_hosted`.
   - A check with `listed_under` reports the same places as another check. Fix the other check, and both pass.
2. **Pick one failing check** (`status: "fail"`): take `severity: "blocker"` before `error`. Fix **every** finding of that check, in the files, with the table below. One check at a time: a fix often moves lines or removes findings of other checks.
3. **Run again.** If the check still fails, read its new findings. They are the truth, not your memory of the edit.
4. **Repeat** until the exit code is 0. Then look at the checks with `status: "warn"`: fix them, or tell the person which you left and why.
5. **Report** the last command, its first line, and each file you changed. Then do "When the verdict is `complete_static`" below.

Without `--json` the command prints a summary of 40 lines or fewer for a person: the verdict, each failing check with its count and its first findings as `file:line`, and the first fixes of the ranked fix list. `--full` lists every finding and every fix.

## A site, a store listing, a shop

The command runs the checks that fit the files it finds. Give each market with its country (`de-DE`, not `de`): the shop checks need the country to know the currency and the payment methods.

- **A website** (HTML pages or a Next.js layout): `CHK-WEB-004` and `CHK-WEB-005`. A site with no hreflang tag **fails**: it never passes as complete. Each language version must name every version, itself included, and `x-default`. The sitemap must list the URLs of each language version.
- **An App Store listing** (`fastlane/metadata/<locale>/` or a store listing JSON): `CHK-STORE-KEYWORDS` lists the characters of the keyword field that are wasted, within a locale and across the locales that one storefront indexes, and a field over 100 characters or 100 bytes (Apple states both: count Japanese, Chinese and Korean text in bytes). Apple's product-page guide and App Store Connect reference give the rules on commas without spaces, duplicate words, plurals and the app name. These are community-observed, not stated by Apple: that subtitle words need no repeat, that words combine across entries, and which locales a storefront indexes. Say so when you report them. A cross-locale repeat is a note, not a fix, when the locale is also indexed by storefronts that do not index the other one.
- **An online shop** (a cart page, a Shopify theme or a commerce package): `CHK-SHOP-001` to `CHK-SHOP-003` read the pages and message files for the price format, the local payment methods and the shipping and returns pages in each language. They do not read the live checkout: a method the checkout offers and no page names is not seen.

## The ranked fix list

When the loop ends, or when the person asks "what first?", work down `fix_list` in order and report it as it is. Do not re-rank it, and do not drop a fix because it is hard.

- Each fix names its check and its evidence line (`file:line` and the message): quote that line when you say what you changed.
- A fix with `needs_hosted: true` is marked `[needs the hosted threefold tools]` in the summary. The free check can find the defect, and cannot finish the job: for example, the words that should fill the freed keyword characters need live search demand for each country, which the hosted tools hold. Do the part the check can verify, then tell the person that the rest needs the hosted tools. Do not guess it.

## How to fix each class of finding

| Check | The defect | The fix |
|---|---|---|
| `CHK-CORE-001`, `CHK-WEB-002` | Text for the user is written in the code | Move the text to the base locale file under a new key, and read it through the project's own lookup (`t("key")`, `String(localized:)`, `stringResource`, `AppLocalizations`). In Flutter/Dart, remove `const` on the widget or ancestor when replacing `const Text(...)` with `AppLocalizations.of(context)!`. Then add the key to every target locale, translated |
| `CHK-CORE-002`, `CHK-WEB-001`, `CHK-AND-002`, `CHK-FLT-001`, `CHK-IOS-001` | A locale file or a key is missing for a market, or a String Catalog entry is not `translated` | Add the file or the key in the layout the project already uses. Translate the text yourself for the market's variant (es-MX is not es-ES). Do not copy the base text |
| `CHK-CORE-004` | A placeholder in the translation differs from the base (`{count}`, `%@`, `%d`) | Use the base string's placeholders, with the same names and types. Translate only the words |
| `CHK-CORE-005`, `CHK-AND-003` | A plural form that the language needs is missing | Add each category the finding names (`one`, `few`, `many`, `other`) |
| `CHK-CORE-003` | A key is in a target locale and not in the base | Delete it, or add it to the base if the code uses it |
| `CHK-CORE-008`, `CHK-CORE-009` | A currency sign, number or date is built by hand | Use the platform formatter with the user's locale: `Intl.NumberFormat(locale, { style: "currency", currency })`, `Intl.DateTimeFormat(locale)`, `NumberFormatter`, `NumberFormat`. The currency is the one the price is in: if the code does not say, ask the person |
| `CHK-CORE-010`, `CHK-VAR-SPANISH` | Text is in the wrong language, or in the wrong regional variant | Rewrite the strings the finding names for that market |
| `CHK-WEB-003`, `CHK-WEB-004` | `<html>` has no `lang`, the site has no `hreflang` links at all, no tag names a market, a page does not name itself, the `hreflang` links are not complete, or a language version does not link back | Set `lang` from the active locale (in a static HTML file, the language of that file). Add one alternate link for each locale and `x-default`. Put the full set on every language version, itself included, so that each page names the others and is named back |
| `CHK-WEB-005` | There are language versions and no sitemap, the sitemap lists no URL for a language folder, sub-domain or country domain, or its entries do not link the versions to each other | List a `<url>` for every page of every version. Give each entry an `xhtml:link` alternate for every version, itself included (or keep the hreflang tags in the page heads). Next.js: `alternates.languages` in `app/sitemap.ts` |
| `CHK-STORE-KEYWORDS` | The keyword field repeats a word, repeats the name or subtitle, wastes characters on spaces, or repeats a word that another locale of the same storefront carries | Write `word,word,word`: each word once, none from the name or subtitle, no space after a comma. Then use the freed characters for words that appear nowhere else in the listing. Which words: the person's own research, or the hosted tools |
| `CHK-SHOP-001` | A price is in the wrong currency for the market, or written the wrong way (separators, sign position) | Show the market's currency, formatted with `Intl.NumberFormat(locale, { style: "currency", currency })`. Set `priceCurrency` in the structured data. Do not convert a price yourself: ask the person what the market's price is |
| `CHK-SHOP-002` | No page of the market names a payment method that shoppers there use | Name the methods the checkout already offers. If it offers none, tell the person: adding one is a change in the payment provider |
| `CHK-SHOP-003` | The market has no shipping page or no returns page in its language | Translate the base page into the market's language and put it in the market's folder, then link it from the footer. Tell the person to have the returns text read by someone who knows the country's consumer law |
| `CHK-IOS-002`, `CHK-IOS-003`, `CHK-IOS-004`, `CHK-AND-001`, `CHK-AND-004`, `CHK-AND-005`, `CHK-FLT-002`, `CHK-RN-001` | A platform file is broken or not configured | Follow the finding's `fix`. It names the file and the setting |
| `CHK-STORE-LIMITS`, `CHK-STORE-SCREENSHOTS` | A store listing field for the market is missing or too long (App Store: title 30, subtitle 30, keywords 100 characters and 100 bytes. Google Play: title 30, short description 80), or a screenshot set is missing | Add or shorten the field in `fastlane/metadata/<locale>/`. Tell the person which screenshots are missing: do not invent images |

Rules for every fix:

- **Fix the defect, not the report.** Do not use `--exclude-paths` to hide a failing file, and do not delete user-facing text to remove a finding. `--exclude-paths` is only for folders that are not the app's interface, such as generated data, and the person must agree.
- **A finding can be wrong.** If the text is a brand name, a code sample or test data, or a correct translation is reported as the wrong language, do not "fix" it. Leave it, go on with the other checks, and report it to the person as a likely false positive with its check id and `file:line`. If only such findings are left, stop: the verdict stays `incomplete`, and you say so. Do not change correct text to get exit code 0.
- Follow the project's existing i18n library and file layout. Do not add a second one.

## When the verdict is `complete_static`

Say what was not verified. These need the person:

- **Runtime checks did not run** (`CHK-RUN-…`): clipped or overlapping text shows only in a running app. Ask the person to look at the longest screens in each language.
- **Translation quality:** the check proves that a translation exists and keeps its placeholders. It does not prove that the wording is good. Name the strings you translated, so that a speaker of the language can read them.
- **Legal review items:** run the command once more with `--legal --full` and show the person each item it lists (for example the German Impressum, the Japanese Tokushoho page). They are for a lawyer to read. **Never say the app is legally compliant.** This is not legal advice.

## Optional: paid steps with a threefold account

Everything above is free and needs no account. The steps below use threefold's data or compute. Do them only when the person asks, and say that they need an account at [threefold.eco](https://threefold.eco). They use the threefold MCP tools ([agent tools](https://threefold.eco/docs/agent-tools/)).

- **Optional, paid: compare the store listing with the top apps in the market.** Call `check` with `what: "listing"`, the market, and the listing's fields. It returns the limits, the dialect findings and benchmarks from the top apps. For the words that the top apps in the category use, call `market` with `focus: "language"`.
- **Optional, paid: translate a web page or a CMS document** via the `localise-page` endpoint (`POST /api/pages/localise`). It needs a login with the `analysis` scope, and the page's text goes to the model supplier. Read the QA report and each retained source node before you publish.
- **Optional, needs an account: keep the report.** With the local scanner installed, `threefold check . --markets <tags> --upload` stores the report (never the code) in the person's workspace and prints its URL. It needs an API key (`threefold login --key <api-key>`).
