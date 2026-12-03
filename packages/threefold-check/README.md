# threefold-check

Check whether your app is ready to ship in another language. One command, no account, and your coding agent fixes what it finds.

```sh
npx threefold-check . --markets de-DE,ja-JP
```

## What it checks

- 31 offline static checks across iOS, Android, Flutter, React Native, Expo, and Next.js
- Country checks for a new market: hreflang tags and the localised sitemap of a website, App Store keyword packing across languages, and an online shop's currency, price format, local payment methods, shipping and returns pages
- A ranked fix list at the end: the highest impact first, each with the line that proves it
- Missing keys, orphan keys, placeholder mismatches, CLDR plural rules, and hardcoded strings
- Regional dialect lint (for example `es-MX` vs `es-ES`, `pt-BR` vs `pt-PT`)
- App Store and Google Play metadata character limits
- 8 optional `--legal` review checks (off by default)

## Use with your coding agent

Install the bundled skill (`skills/localise-app/SKILL.md`), then run:

```sh
npx threefold-check . --markets de-DE,ja-JP --json
```

Your agent fixes each failing check and re-runs until exit code `0`.

- Needs Node 22 or later. On an older Node it stops at start and says so.
- Runs 100% locally and offline. Reads no environment variables and uploads nothing.
- Licence: Apache-2.0. Paid market intelligence, visual libraries, and hosted MCP live at https://threefold.eco.
