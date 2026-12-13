# threefold

threefold helps a business go from 0 to 100 in a new country, in one place. This repository holds the open-source part: a free checker, the public agent skills and a Claude Code plugin. The product is at [threefold.eco](https://threefold.eco).

Check whether your app is ready to ship in another language, and let your coding agent fix what the check finds. Free, open source (Apache-2.0), no account.

## Install

Run the checker on any iOS, Android, Flutter, React Native or Next.js project:

```sh
npx threefold-check . --markets de-DE,ja-JP
```

Add the agent skills (`localise-app`, `use-threefold`) to Claude Code, Codex, Cursor and other agents:

```sh
npx skills add threefold-eco/threefold
```

In Claude Code, you can also add the plugin, which connects the hosted MCP server too:

```text
/plugin marketplace add threefold-eco/threefold
/plugin install threefold@threefold-marketplace
```

## What is here

| Path | What it is |
|---|---|
| `packages/threefold-check/` | The `threefold-check` npm package: offline checks, no network, no account |
| `skills/` | The public agent skills, installed with `npx skills add` |
| `plugins/claude-code/`, `.claude-plugin/` | The Claude Code plugin and its marketplace entry |

The hosted threefold MCP server is at `https://threefold.eco/mcp`. Market data, creators, ads and reports are part of the product at [threefold.eco](https://threefold.eco), not of this repository. Guides: [threefold.eco/i18n-check](https://threefold.eco/i18n-check/).

## Report a bug

Open an issue on this repository. Say the command you ran, what you expected and what you got. For a false positive, name the check id (`CHK-...`) and the file. To report a security problem, read [SECURITY.md](SECURITY.md) and do not open a public issue.

This repository is published from threefold's own development repository, so a fix that you propose may land as a commit from us instead of a merged pull request.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
