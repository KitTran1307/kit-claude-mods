# Installing kit-claude-mods (instructions for Claude)

These steps are written for Claude Code to follow when a person asks it to install one or more of these plugins.
A person can follow them too. Install only the plugins the person asked for; if they said "all", that is
`kit-cloud`, `kit-todos`, `kit-graphite`, `kit-turn`, `kit-agents`, `quota-coach`,
`kit-notify`, `kit-safety` and `kit-status`.

## 0. Let the person choose

If the person did not name the plugins they want, ask before installing anything, in one question where they can
pick several (in Claude Code, a multiple-choice question with several answers allowed), with these choices:

- **kit-cloud**: your cloud sessions above the prompt, with a notification when one needs you. Needs Node 18+ and a
  signed-in GitHub CLI (`gh`); installs kit-cloud-pilot with it.
- **kit-todos**: your project's to-dos above the prompt, and tasks Claude suggests for you to approve. Needs nothing; Claude's suggestions need Node 18+.
- **kit-turn** (Turn Card): a plain-language summary at the end of every turn (files changed, tests, time, unpushed commits). Needs Claude Code 2.1.330 or later; uses git when the folder is a repository.
- **kit-agents** (Agent Board): one card per running subagent with model, step, context and time. Needs Claude Code 2.1.330 or later.
- **kit-graphite**: a graphite theme for the desktop and mobile apps (the terminal keeps its look). Needs Claude
  Code 2.1.326 or later.
- **quota-coach** (Quota Coach): what is using your plan's limits and what to do about it: tips, a cost card, a
  pre-send estimate and a daily report. Needs nothing.
- **kit-notify** (Notify): a sound and a notification when Claude finishes or needs you, and a queue for prompts typed
  while it works. Needs nothing.
- **kit-safety** (Safety Net): denies commands that lose work (`git stash`, `reset --hard`, force push, `add -A`, ...),
  reading secret files, and deleting the home folder or Claude's own. Needs Claude Code 2.1.287 or later.
- **kit-status** (Status Dot): a colored dot on each session in the desktop app's sidebar. Only does something in the
  desktop app.

Install only what they pick. If they pick none, install nothing and stop.

## 1. Check the machine

Run these and note the results (Windows: Git Bash or PowerShell both work):

```
claude --version
node --version     # kit-cloud needs Node 18+; kit-todos uses it for Claude's suggestions
gh --version       # only kit-cloud needs the GitHub CLI
gh auth status     # kit-cloud: must show a signed-in account
```

- Claude Code missing or very old: tell the person to update Claude Code first (`claude update`), then stop.
- Claude Code older than 2.1.292: the one-step shell install below does not exist yet; use the two-step form in step 2.
- kit-safety asked for but Claude Code older than 2.1.287: `claude update` comes first; an earlier version cannot run it.
- kit-cloud asked for but Node < 18 or missing, or `gh` missing or signed out: install the other plugins, then tell
  the person exactly what kit-cloud still needs (https://nodejs.org, https://cli.github.com, `gh auth login`).
  Do not install Node or gh, and never run `gh auth login` for them: signing in is theirs to do.

## 2. Install

From a shell (works the same on every OS):

```
claude plugin install <plugin> --marketplace KitTran1307/kit-claude-mods
```

once per plugin (Claude Code 2.1.292 or later). The first one adds the marketplace. On an older Claude Code:

```
claude plugin marketplace add KitTran1307/kit-claude-mods
claude plugin install <plugin>@kit-claude-mods
```

If the command asks a question it cannot answer
non-interactively, give the person the in-session line instead and let them run it:
`/plugin install <plugin> --marketplace KitTran1307/kit-claude-mods` (Claude Code 2.1.287 or later).

Already installed? `claude plugin update <plugin>` brings it to the newest version.

## 3. Verify

Run these yourself (shell commands), and report what they printed:

- `claude plugin list` shows each installed plugin as enabled (kit-cloud brings kit-cloud-pilot with it, so both are listed).
- kit-cloud: `claude -p "/cloud doctor"` prints one line per check, each starting with `PASS` or saying what is missing
  (in Git Bash on Windows, put `MSYS_NO_PATHCONV=1 ` before the command).
- kit-todos and kit-cloud: `claude -p "/todo"` and `claude -p "/cloud"` print the plugin's answer (in Git Bash on
  Windows, put `MSYS_NO_PATHCONV=1 ` before the command so `/todo` is not turned into a path).

Slash commands typed in a session are the person's to run, not yours: do not claim you ran them. Tell the person to
start a new session (or type `/reload-plugins`) and try `/todo` and `/cloud` there.


## 4. Tell the person

One short message: what was installed, what each one shows and where, the one command to try for each (`/todo`,
`/cloud`), anything still missing (for kit-cloud), and that options live in `/config`. If kit-cloud was installed,
say that it calls the GitHub API through their `gh` login and by default watches each GitHub repo they open Claude
Code in for `claude/*` branches (`autoWatch` in `/config` turns that off); kit-todos uses no network.

## Notes

- Options are per plugin; see each plugin's README for the list and the `pluginConfigs` form for settings.json.
- kit-todos uses no network. kit-cloud calls the GitHub API through kit-cloud-pilot and the person's
  own `gh` login, and nothing else; no plugin sends data to any other service. See SECURITY.md.
- To remove one: `/plugin uninstall <plugin>` (kit-cloud-pilot: also `cloud-pilot stop` and delete
  `~/.claude/cloud-pilot`).
