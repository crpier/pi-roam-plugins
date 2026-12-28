# Pi Roam plugins

A collection of independent tools, integrations and UI customizations. Pick the plugins you want. None requires Raccoon, a shared account, or another plugin from this repository. Historical plugin identifiers (including `raccoon.*`) are deliberately retained to avoid changing namespaces.

**Early access.** Targets Pi Roam 1.10.0 and Node 26.15.1 or later in the Node 26 line. This collection is not an official Pi distribution. The release checks use synthetic data, not live provider accounts. Review costs and data access before enabling.

## Install one plugin

For a personal wiki, memory and scheduled follow-ups in one plugin, see [Raccoon](https://github.com/crpier/pi-roam-raccoon).

On the machine running Pi, clone this repository somewhere permanent. Install only the folder you want. For example, to add Threads:

```sh
git clone https://github.com/crpier/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install "$PWD/threads"
```

Run as the Pi owner, with the appropriate Pi selector if needed. Keep that folder in place. For another plugin, repeat with its directory. Don't install the repository root. You can also use a local folder source in Pi's plugin settings. Review changes before applying updates. Don't install another copy of a plugin ID that's already in use.

**Web Tools needs one extra step.** From the repository root, run `npm ci --prefix web-tools --ignore-scripts --no-audit --no-fund` before installing `web-tools`. The browser, Health Connect, Jellyfin and YouTube plugins require separate services; follow their setup guides first.

## Tools and integrations

| Install folder | What it adds | Before use |
| --- | --- | --- |
| [accounts](accounts/) | Owner settings hub for installed Gmail, YouTube, Transcripts and Calendar plugins | Enable providers separately; no new grants |
| [gmail](gmail/) | Search, read, file and draft. No sending or deleting. | Google Desktop OAuth and hosted Gmail MCP |
| [calendar](calendar/) | Agenda, availability and optional personal event changes | Google Desktop OAuth and hosted Calendar MCP |
| [transcripts](transcripts/) | Public video transcripts, timestamps and per-video search | Supadata API key; AI fallback can cost credits |
| [notifications](notifications/) | Keyboard clack on session answers, volume and focus controls | Open Roam tab with audio enabled |
| [voice](voice/) | Current-session voice calls with recent chat context and optional caption history | OpenAI API key, microphone and HTTPS or localhost |
| [web-tools](web-tools/) | Public search and page extraction through hosted providers | URLs and queries leave your Pi; never use private links |
| [browser/plugin](browser/) | Scoped signed-in browsing and selected cart actions | [Isolated Linux browser worker](browser/README.md), human sign-in |
| [jellyfin/plugin](jellyfin/) | Local library search and estimated viewing time | [Read-only Jellyfin observer](jellyfin/README.md) |
| [youtube/plugin](youtube/) | Search YouTube activity, private playlists, subscriptions and liked video metadata | [Private Google collectors and reader](youtube/README.md) |
| [health-connect/plugin](health-connect/) | On-demand Health Connect analytics | [Android source, receiver and private analytics worker](health-connect/README.md) |
| [health-connect/alerts/plugin](health-connect/alerts/) | Contact silence inbox for Capture | Optional timer and incident worker; independent of analytics |

## Sessions and interface

| Install folder | What it adds |
| --- | --- |
| [threads](threads/) | Inbox, working, snoozed and settled sessions; sidebar replacement |
| [delegation](delegation/) | Opt-in recursive delegation using native subagent conversations |
| [worktrees](worktrees/) | Git isolation instructions for agents and subagents, not enforced permissions |
| [subagent-status](subagent-status/) | Recover completed rows after a worker restart (Pi Roam #13607) |
| [scheduler](scheduler/) | One-off and repeating prompts across sessions |
| [goal](goal/) | A goal with completion checks and automatic follow-ups |
| [inline-widgets](inline-widgets/) | Responsive HTML visuals inside the transcript |
| [turn-stats](turn-stats/) | Duration, usage, rate, estimated cost and prompt cache warnings |
| [macchiato](macchiato/) | Catppuccin Macchiato colors in dark mode |

The standalone Scheduler is distinct from Raccoon's conversation-bound Automations. Avoid scheduling the same work in both. Goals, schedules, voice and transcription can incur extra usage. Check each plugin's README for behavior and limits.

## Shared provider SDK

Gmail, Calendar, YouTube and Transcripts ship standalone copies of the [provider SDK](provider-sdk/). Edit the shared source and run `node scripts/provider-sdk.mjs --write` to update those copies. No extra install step is needed.

## Plugin quality check

Run **`node scripts/quality.mjs`** from the repository root. It discovers every `plugin.json` (including nested plugins), runs `pi-roam plugin check`, TypeScript `--noEmit` and each plugin’s `test` and `test:*` scripts, and checks for duplicate IDs, unknown or missing dependencies, competing component replacements, shortcut collisions and broken local README links. It reports all failures and exits nonzero; CLI warnings are advisory. It never installs or applies plugins. Only run tests from a trusted checkout.

Use Python 3.12+, Node 26.15.1+, npm, `pi-roam` on PATH, TypeScript 6 and the matching Pi Roam 1.10.0 SDK at the repository root. Install Web Tools dependencies as above. Run `npm install --prefix scripts --ignore-scripts --no-audit --no-fund` once for isolated browser-test dependencies. The check loads them only for page tests, even when the SDK is symlinked to a packaged release. Never install into a running Pi’s `node_modules`. Keep plugin IDs stable and use matching `major.minor.patch` versions in `plugin.json` and `package.json`; bump the minor for new features, patch for fixes, and major for breaking changes.

Static checks cover ordinary TS/TSX imports, known live SDK services (`services` in the script), literal `componentOf` replacements and command `keys` arrays including Threads’ numbered shortcuts. They do not prove dynamic bindings, user keymaps or runtime compatibility. Add new service consumers to the map; type-only imports and passive registry contributions do not by themselves require another plugin. README checks cover local inline Markdown links, not remote URLs or anchors. Non-plugin companion services and Android have their own test procedures.

## Trust and data

**Upgrading Voice?** Calls now stay in the current conversation. With transcript saving enabled (the default), new captions are also written into that conversation. Deleting a call does not erase its chat entries. Check [Voice settings and retention](voice/README.md) before your first call.

Install only on trusted systems. Plugins run code on your Pi. Use private connections, a dedicated account for Pi and separate service accounts for sensitive data. Agent tools can return personal results to the selected model and chat history. Review each plugin's audience rules; a tool switch is not an OS sandbox. Disabling a plugin does not erase its state, revoke accounts or cancel previously submitted work.

Gmail and Calendar talk directly to Google's hosted MCP endpoints. Use one Desktop client with separate grants. Never give credentials to an agent. The owner settings page uses Pi Secrets; this is **not** isolation from shell code running as Pi. Read the [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) and plan for applicable data removal requirements. Disconnecting does not scrub histories, provider copies or backups. Do not mix identities across grants.

Do not replace an older bridge deployment in place without planning credential and state migration. An empty transcript cache, including loss of pending job claims, can cause repeat charges. Health data and Chromium profiles belong outside Git. Keep backups private.

## Credits

[Threads](threads/) adapts [Dan Bachelder's upstream plugin](https://github.com/dbachelder/pi-roam-threads/tree/b804a25); its [MIT license](threads/LICENSE) is included. [Macchiato](macchiato/) uses the [Catppuccin palette](https://catppuccin.com/palette/) ([MIT notice](macchiato/LICENSE.catppuccin)). Health Connect includes the author's earlier Tether Android and receiver work. Browse, Chromium, Google services, OpenAI and Supadata are separate products, not bundled here.

## License

[MIT](LICENSE).

Threads also retains its [upstream MIT notice](threads/LICENSE).
