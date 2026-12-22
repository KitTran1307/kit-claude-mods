# kit-claude-mods

[![CI](https://github.com/KitTran1307/kit-claude-mods/actions/workflows/ci.yml/badge.svg)](https://github.com/KitTran1307/kit-claude-mods/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757.svg)](https://docs.claude.com/en/docs/claude-code/plugins)
[![Windows · macOS · Linux](https://img.shields.io/badge/os-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-555.svg)](#)

Small mods for [Claude Code](https://claude.com/claude-code) that add what the interface leaves out. They work
in the CLI and in the Claude desktop app, on Windows, macOS and Linux, in English or Vietnamese.

| Plugin | What you get | Needs |
| --- | --- | --- |
| [**kit-cloud**](plugins/kit-cloud) | A band above the prompt with your **cloud sessions**: working, asking you something, PR open, CI failed, silent, each with its link, and a notification when one needs you. `/cloud` for the table. | Node 18+, GitHub CLI `gh` signed in |
| [**kit-todos**](plugins/kit-todos) | Your project's **open to-dos** above the prompt, most urgent first, with *Do it now* and *Draft* buttons, plus the project's newest memories. `/todo` to add and finish tasks; Claude can suggest tasks for you to approve. | nothing (Node 18+ for Claude's suggestions) |
| [**kit-turn**](plugins/kit-turn) | A **summary card at the end of every turn** in plain words: files changed (+/-), tests, time taken, and a *Push now* button when commits are not pushed. A turn clock and `/turn changes`. | Claude Code 2.1.330+ (git, if you use it) |
| [**kit-agents**](plugins/kit-agents) | An **Agent Board**: one card per running subagent with its model, step, context bar and time; a waiting one is highlighted with a Reply button. | Claude Code 2.1.330+ |
| [**kit-graphite**](plugins/kit-graphite) | A **graphite theme** for the desktop and mobile apps: charcoal grays, a dot field frozen mid-wave and a small pixel comet; a matching Windows Terminal look. | Claude Code 2.1.326+ |
| [**Quota Coach**](plugins/quota-coach) (`quota-coach`) | **What is using your plan's limits, and what to do about it**: a one-line tip above the prompt (compact a full context, cold cache, many subagents, a strong model on light work), a *why did that cost so much* card, a pre-send estimate (`This turn ~3% of 5H`) and a daily report by session, model and hour. `/quota why`, `/quota report`. | nothing |
| [**Notify**](plugins/kit-notify) (`kit-notify`) | A **sound and a system notification** when Claude finishes or needs you, a **queue** for the prompts you type while it works (numbered, a **×** on each, sent one at a time), and a **welcome-back card** ("while you were away 25 min: 2 tasks done, 1 question waiting"). `/queue` for the list. | nothing (a recent Claude Code for every part) |
| [**Safety Net**](plugins/kit-safety) (`kit-safety`) | A **small guard that denies the commands that lose work**: `git stash`, `reset --hard`, `clean`, `commit -a`, `add -A`, `--amend`, force push, reading `.env` and key files, deleting your home folder or Claude's own (`~/.claude`), dropping data, and any folder you list as protected. No snapshots, nothing to set up. | Claude Code 2.1.287+ |
| [**Status Dot**](plugins/kit-status) (`kit-status`) | A **colored dot** on each session's name in the desktop app's sidebar: working, waiting for a background command, waiting for you, or done. | the desktop app (does nothing elsewhere) |

Each one is independent: install only what you want. When several are installed their bands stack above the prompt
and share its height.

## Install

### Let Claude do it

Paste this into a Claude Code session:

> Install plugins from the KitTran1307/kit-claude-mods marketplace,
> following https://github.com/KitTran1307/kit-claude-mods/blob/main/INSTALL.md

Claude asks which you want (pick any, or all), checks what your machine has, then installs and
verifies only those, following [INSTALL.md](INSTALL.md). To skip the question, name them: "Install kit-todos from …".

### By hand

In a Claude Code **terminal** session, Claude Code 2.1.287 or later (answer `y` to add the marketplace, then pick
the scope, user is the usual one):

```
/plugin install kit-cloud --marketplace KitTran1307/kit-claude-mods
/plugin install kit-todos --marketplace KitTran1307/kit-claude-mods
/plugin install kit-graphite --marketplace KitTran1307/kit-claude-mods
/plugin install kit-turn --marketplace KitTran1307/kit-claude-mods
/plugin install kit-agents --marketplace KitTran1307/kit-claude-mods
/plugin install quota-coach --marketplace KitTran1307/kit-claude-mods
/plugin install kit-notify --marketplace KitTran1307/kit-claude-mods
/plugin install kit-safety --marketplace KitTran1307/kit-claude-mods
/plugin install kit-status --marketplace KitTran1307/kit-claude-mods
```

From a shell instead, Claude Code 2.1.292 or later (`claude --version`; `claude update` updates it):

```
claude plugin install kit-todos --marketplace KitTran1307/kit-claude-mods
```

On an older Claude Code, add the marketplace first, then install by plugin id:

```
claude plugin marketplace add KitTran1307/kit-claude-mods
claude plugin install kit-todos@kit-claude-mods
```

In the **desktop app**, where `/plugin` is not available: click **+** next to the prompt box → **Plugins** →
**Add marketplace** → `KitTran1307/kit-claude-mods` → **Add plugin**, and pick the ones you want. A plugin installed
from a terminal at the user scope also loads in the desktop app's local sessions.

New sessions pick the plugins up; in the session where you installed them they are active right away.

### Update and remove

```
claude plugin update kit-todos            # then /reload-plugins in an open session
/plugin uninstall kit-todos
```

## Options

Every plugin has options (which surfaces to draw on, where the to-do file lives, ...). Change them in `/config`, or in
`~/.claude/settings.json`; each plugin's README lists them.

## Privacy

| Plugin | Network |
| --- | --- |
| kit-todos | None. Reads and writes your to-do file, reads your memory index; remembers the day you pressed Hide today. |
| quota-coach | None. Reads this session's usage figures and today's local transcripts, subagents' included; keeps per-day totals on this computer for 14 days. |
| kit-graphite | None. Draws the theme; remembers only your on/off choice. |
| kit-status | None. Reads the session's events and last reply in memory and puts a dot at the start of the session's name. Nothing stored. |
| kit-turn | None. Reads this session's tool calls and runs read-only git in your folder. |
| kit-agents | None. Reads this session's live subagent list. |
| kit-notify | None. Reads the prompt box and Claude Code's own events on this computer; writes nothing; plays its sound with the system's own player. |
| kit-cloud | **Uses the GitHub API** through kit-cloud-pilot and your own `gh` login, and nothing else. By default (`autoWatch`), it watches each GitHub repository you open Claude Code in for new `claude/*` branches. Set `autoWatch` to `false` in `/config` to follow only the sessions you track yourself. |
| kit-safety | None. Reads each tool call (command text or file path) in memory to allow or deny it, and your `kit-safety.json` if you made one; writes nothing. |

No plugin sends data to any other service, and none collects telemetry. Details in [SECURITY.md](SECURITY.md).

## Feedback

If a mod saves you time, a ⭐ on this repository helps other Claude Code users find it.

To report a bug or suggest an idea, open an [issue](https://github.com/KitTran1307/kit-claude-mods/issues/new/choose)
(a form guides you). Questions, and screenshots of your setup, are welcome in
[Discussions](https://github.com/KitTran1307/kit-claude-mods/discussions). This repository only publishes releases, so pull requests are closed automatically; please
open an issue instead. For security problems, follow [SECURITY.md](SECURITY.md) and do not open a public issue.

## Development

Each plugin is a Claude Code hooks module (`hooks/register.tsx`). After `npm ci`, `npm run check` type-checks
them, runs `claude plugin validate` and the tests. It needs the `claude` command; the type check is skipped until the
types below are there.

```
claude --plugin-dir plugins/kit-todos         # run a plugin from this folder in one session
claude plugin validate plugins/kit-todos      # what the engine sees and would refuse
claude plugin test plugins/kit-safety         # a plugin's own tests, where it has them
```

Claude Code writes the engine's type definitions into `plugins/<name>/.claude-plugin/types/` (gitignored) when you open an
interactive session with that plugin's `--plugin-dir`, not with `claude -p`; one plugin's copy serves all of them in `npm run check`.

## License

[MIT](LICENSE)
