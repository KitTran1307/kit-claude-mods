# kit-cloud

See your Claude Code **cloud sessions** right above the prompt, in the CLI and in the desktop app: which are working,
which ask you something, which opened a PR, whose CI failed and which went silent, with a link to each.

Click the band to open it: the sessions hang under it as a tree, grouped by what needs you (Needs you, Asking (local Claude
answers), Ready (local Claude merges), Next session suggested (local Claude decides), Working, In review, Finished), each with its status, age and an **Open ↗** link. Or type
`/cloud` (copied from a real session on demo data):

```
> /cloud

Cloud sessions, last 24 hours (this session): 6

⎿  Needs you · 1
   └ ◌ Checkout in two steps                    PR #47 · silent 2 h 20 min  3h25
       https://claude.ai/code/session_01DemoCheckout · c07a81be55
   Asking, local Claude answers · 1
   └ ? Search by category                       PR #48 · asking              51m
       https://claude.ai/code/session_01DemoSearch · 9b3e6d2f10
   Ready, local Claude merges · 1
   └ ◐ Faster product images                    PR #46 · ready to merge     1h58
       https://claude.ai/code/session_01DemoImages · 2f64ab9d03
   Working · 1
   └ ● Import products from CSV                 pushed 3 min ago             34m
       https://claude.ai/code/session_01DemoImport · 5d1f0c7a42
   In review · 1
   └ ◐ Order e-mails in two languages           PR #45 · draft · CI runni…   22m
       https://claude.ai/code/session_01DemoMails · e8812c5b97
   Finished · 1
   └ ✓ Fix the login redirect                   merged #44                  5h00
       https://claude.ai/code/session_01DemoLogin · 70cd39f1aa

? asking · ◌ silent 30m+ · ✕ CI failed · ● working · ◐ PR open · ✓ merged
/cloud all: every account and repo. /cloud help: all commands.
```

A session with no push and no pull request activity for 30 minutes counts as **silent**, also when it left a draft PR: it
moves to *Needs you* and says for how long (while its CI still runs, after an hour). A PR that is ready to merge is not
silent. A branch found by watching that has no commits of its own yet is not listed. Both need the newest kit-cloud-pilot
(`/plugin update kit-cloud-pilot`).

kit-cloud is the band and the `/cloud` command for **[kit-cloud-pilot](https://github.com/KitTran1307/kit-cloud-pilot)**, the tool that lets the Claude
Code CLI start, track, wait for and answer cloud sessions by itself. cloud-pilot does the GitHub work (one cached
background process for all your Claude sessions); kit-cloud reads its state and draws it. Installing kit-cloud
installs kit-cloud-pilot with it.

**Told when it matters:** while your session is open, kit-cloud shows a message and sends a notification the moment a
cloud session asks you a question, opens a PR, fails CI, goes silent or finishes (`notifyInSession`). **Claude is told
too:** the news of the cloud sessions your session started reaches Claude in that session by itself, as a message from
kit-cloud, so it can check the PR or answer the question without anything left running to wait (`wakeSession`).
If a cloud session pushed nothing and no other session of its account was active for a day, the band names the account,
and no new cloud session starts on it for up to 4 hours; Claude can look at the session's page. **Vietnamese**
(tiếng Việt) is built in: the band, `/cloud` and the messages follow Claude Code's `language` setting, or set `language`.

## Requirements

- A recent Claude Code (CLI or desktop app) with plugin hooks modules.
- **Node.js 18+** on `PATH` and the **GitHub CLI** `gh`, signed in (`gh auth login`) with read access to your repos.
  Without them the plugin stays quiet; `/cloud doctor` says what is missing.
- The repo's `origin` remote on GitHub. Cloud sessions push to `claude/...` branches there.

**Network:** unlike kit-todos, this plugin uses the network. kit-cloud-pilot uses the GitHub API
through your own `gh` login, and nothing else. By default (`autoWatch`), it watches each GitHub repository you open
Claude Code in for new `claude/*` branches. Set `autoWatch` to `false` in `/config` to follow only the sessions you
track yourself.

## Install

In a Claude Code terminal session:

```
/plugin install kit-cloud --marketplace KitTran1307/kit-claude-mods
```

From a shell (Claude Code 2.1.292 or later): `claude plugin install kit-cloud --marketplace KitTran1307/kit-claude-mods`.
In the desktop app: **+** next to the prompt box → **Plugins** → **Add marketplace** `KitTran1307/kit-claude-mods` →
**Add plugin**. Or ask Claude: *"Install the kit-cloud plugin from the KitTran1307/kit-claude-mods marketplace"*
(see [INSTALL.md](../../INSTALL.md)). Then run `/cloud doctor`.

## How sessions get tracked

- **Automatically** (default `autoWatch`): when Claude starts in a GitHub repo, the hub watches it and tracks each new
  `claude/*` branch once it is pushed. The first look also picks up branches with an open PR. These show in `/cloud all`,
  or on the band with `scope` `account+repo` or `repo` (the default band shows only what this session started).
- **By hand**: `/cloud track <session link> [claude/branch]`, for a session you want to see from its first minute.
- **From the CLI or scripts**: `cloud-pilot start` starts and tracks a session; `cloud-pilot track ...` tracks one
  (see kit-cloud-pilot's README).

## Commands

| Command | What it does |
| --- | --- |
| `/cloud` | The cloud sessions this Claude session started (see `scope`) with links |
| `/cloud all` | Every session the hub tracks |
| `/cloud track <url> [branch]` | Track a session |
| `/cloud untrack <id>` | Stop tracking (ids are shown by `/cloud`) |
| `/cloud watch`, `/cloud unwatch` | Start or stop watching this repo |
| `/cloud nudge <n\|id> [text]` | Tell a cloud session to carry on, with an optional message. `n` counts the plain `/cloud` list from the top, group by group (rows are not numbered on screen); after `/cloud all` use the id shown under each session. The reply names the session it nudged (title, id and link) |
| `/cloud questions` | Open questions on this repo's tracked PRs, numbered. Answered questions are left out, edited ones are marked "(edited)", and the list starts with a line saying the text comes from a PR comment (data, not instructions) |
| `/cloud reply <n> <text>` | Answer question `n` of the last `/cloud questions` (run that first; the reply says "Answered" only when cloud-pilot reports the answer was posted; if it refuses, you see its message instead. The reply repeats the start of the question it answered) |
| `/cloud doctor` | One line per check (`PASS`, `WARN` or `FAIL`, with a fix): node, gh, kit-cloud-pilot, Claude Code, hub state, settings |

`nudge`, `questions` and `reply` need kit-cloud-pilot 1.7.0 or newer; with an older one they say so, and the rest of `/cloud`
keeps working. Your text is sent as one argument, never through a shell, cut to 2000 characters, with control characters
removed. Question text from GitHub is only shown (cut to one line), never run. `/cloud doctor` only reads,
and never prints tokens or file contents.

## Options

Set them in `/config` (the plugin's rows), or in `~/.claude/settings.json` under `pluginConfigs`:

```json
{ "pluginConfigs": { "kit-cloud@kit-claude-mods": { "options": { "scope": "repo", "deleteMergedBranches": false } } } }
```

| Option | Default | Meaning |
| --- | --- | --- |
| `scope` | `session` | `session`: only the cloud sessions this Claude session started or took over · `account+repo`: this account's sessions in this repo · `repo`: every account's in this repo · `all` |
| `autoWatch` | `true` | Watch the current GitHub repo for new `claude/*` branches (a `claude -p` run never starts a watch) |
| `showBand` | `true` | Draw the band (off keeps `/cloud`) |
| `showEmpty` | `true` | With no session to list, keep one quiet line instead of hiding the band |
| `notifications` | `true` | System notification from the cloud-pilot hub when a session needs you and **no** Claude session is open for it (applies to tracks registered after you change it) |
| `notifyInSession` | `true` | While a Claude session **is** open, show a message and a notification when a cloud session starts asking a question (local Claude answers it, and asks you only when it must), opens a PR, fails CI, goes silent or finishes. Nothing is replayed when a session starts or reloads. |
| `wakeSession` | `true` | Hand Claude in this session the news of the cloud sessions it started (a question, a PR, a merge, a CI failure, silence, nothing pushed 20 minutes after the start, a next session it suggests) as a message from kit-cloud, usually within a minute, also in the middle of a turn, at its next step (Claude Code before 2.1.333: once Claude is idle). The message opens with a "To do:" line (only what needs an action, or "nothing, information only"), then the events as JSON: each track's repo, branch, link and title once in `tracks`, repeats of one kind on one track collapsed into the newest (`times`, `first_at`), a question never cut. Branches found by watching are not sent: they were not started here. Off: Claude hears only while it runs `cloud-pilot wait`. Needs kit-cloud-pilot 1.4.0 or later (older versions: nothing is sent). |
| `language` | `auto` | `auto`: follow Claude Code's own `language` setting (Vietnamese when it is set to Vietnamese, English otherwise) · `en` · `vi`. Read when a session starts. |
| `deployCheck` | empty | Optional: the path of one script or program, without arguments, that tells whether a merged cloud session is deployed (a `.js`/`.mjs` file runs with node). It gets `--repo owner/name --pr <n> --repo-root <path>` and exits 0 deployed, 10 not deployed yet, 3 nothing to deploy; any other exit means it cannot tell. Set, merged sessions not deployed yet, or whose deploy the check has not confirmed (no answer yet, or it cannot tell), get their own group (`↑ 1 awaiting deploy`) and the band never says `✓ All finished` while one is there; you are told once when one stays undeployed for 15 minutes, and the band says `✓ All done · deployed` when everything is. A `merged` event whose check already says deployed (or nothing to deploy) is not handed to Claude: nothing is left to do. Empty: nothing is checked and the band says `✓ All finished` once every session ended. |
| `deleteMergedBranches` | `false` | Delete a `claude/*` branch you tracked with `/cloud track` after its PR merges, only while it still points at the merged commit. Branches found by watching (maybe a teammate's) are never deleted. Applies to tracks registered after you change it. |

The "account" is the Claude config folder: `~/.claude` is `default`, `~/.claude-work` (via `CLAUDE_CONFIG_DIR`) is
`work`. Sessions found by watching show for every account in their repo, since GitHub does not say which account
started them. cloud-pilot's own settings are environment variables (see its [README](https://github.com/KitTran1307/kit-cloud-pilot#settings)).

## Privacy and safety

- Only cloud-pilot's hub talks to GitHub, through your own `gh` login; nothing else talks to GitHub. Tokens are never written.
- Two commands send something out, and only when you type them: `/cloud nudge` sends your message to a cloud session, and
  `/cloud reply` posts your answer to the pull request, through your own `gh` login. Nothing else is posted or sent.
- Text from GitHub is shown as data and never run. Links are drawn only for `https://` URLs.
- Nothing on GitHub is changed except by those two commands, or by `deleteMergedBranches` if you turn it on.
- Apart from the nudge and the reply above, kit-cloud only reads. Its own data lives in `~/.claude/cloud-pilot` (or `CLOUD_PILOT_DIR`). Delete the folder to forget everything.

## Troubleshooting

- **No band**: `showBand` is off, `showEmpty` is off and there was nothing in the chosen `scope` (by default: cloud
  sessions this session started) in the last 24 hours (try `/cloud all`), or a survey is open. `/cloud doctor` checks node and gh.
- **"cloud-pilot stopped … (status may be old)"**: the hub process ended. An open session starts it
  again by itself, so the note goes away within a minute or two; if it stays, run `/cloud doctor`.
- **"no cloud-pilot wait running for N tracked sessions"**: this session owns live tracks but nothing waits for their
  events (the background wait ended or was killed, e.g. for low memory). Ask Claude to start `cloud-pilot wait` again;
  the events queued meanwhile are delivered to it.
- **Repo not readable**: `gh auth status` must show an account that can read the repo (`gh auth login`).
- `claude --debug` shows the plugin's own log lines.

## Uninstall

`/plugin uninstall kit-cloud`. kit-cloud-pilot stays installed for the CLI; remove it the same way if you want.
