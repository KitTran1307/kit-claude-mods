# Directory submission text

Text for the owner to paste into the claude.ai/directory submission form. Nothing here has been submitted.
Repository: https://github.com/KitTran1307/kit-claude-mods. Author: Kit Tran.

## The plugins written up so far (kit-cloud, kit-todos, kit-graphite; the other six are not described here yet)

### kit-cloud

kit-cloud shows your Claude Code cloud sessions in a band right above the prompt, in the terminal and in the desktop
app. For each session you see whether it is working, asking you a question, has opened a pull request, has failing
checks, or has gone quiet, with a link to open it. Type `/cloud` for a list, and `/cloud doctor` to check that
everything it needs is in place. In this release it also nudges you when a session needs you, can show the questions
a cloud session is asking, and lets you reply to one from `/cloud`. It works together with kit-cloud-pilot, a separate
open-source tool (https://github.com/KitTran1307/kit-cloud-pilot) that does the tracking and is installed with it.

- Reads: the cloud-pilot state files in its data folder (`~/.claude/cloud-pilot`, or the folder named by
  `CLOUD_PILOT_DIR`), including the per-session event queue; the repository's git remote (`git -C <folder> ...`) to
  find the GitHub repo; Claude Code's `language` setting; the environment variables `CLAUDE_CONFIG_DIR`, `HOME`,
  `USERPROFILE`, `CLOUD_PILOT_DIR`.
- Writes: its data folder (tracked sessions, hub state, event queue). It starts a local Node helper
  (kit-cloud-pilot), which calls GitHub through the GitHub CLI. Only when you type `/cloud nudge`, it sends your
  message to a cloud session, and only when you type `/cloud reply`, it posts your answer to the pull request. If you
  turn on `deleteMergedBranches` (off by default) it deletes a `claude/*` branch you tracked after its pull request
  merged. `/cloud doctor` only reads (it may run `claude --version`) and never deletes anything.
- Sends: requests to GitHub, made by kit-cloud-pilot through your own `gh` login: to read branches, pull requests,
  check results and open questions, and, on your command, to post a reply or nudge a session. Nothing goes anywhere
  else. Optional system notifications are shown on your computer.

### kit-todos

kit-todos keeps your to-do list for the current project in view. A band above the prompt shows what is open and what
is due soon, with one-press buttons to hand a task to Claude, mark it done or draft a message about it. There is also
a pane with every task, a `/todo` command, the latest notes Claude saved for the project, and a place where Claude can
suggest follow-up tasks that you approve or dismiss (nothing is saved until you add it). In this release `/todo
doctor` checks the file and settings. English and Vietnamese are built in.

- Reads: your todos file (`~/.claude/kit-todos/todos.json` by default, path configurable); the project's memory index
  (`MEMORY.md`) and the memory files it lists, in the current profile (or every profile, if you turn on
  `memoriesAllProfiles`); Claude Code's `language` setting; the environment variables `CLAUDE_CONFIG_DIR`, `HOME`,
  `USERPROFILE`.
- Writes: the todos file (add, done, claim; it never deletes or reorders entries and never overwrites a file it cannot
  parse) and a short-lived lock file beside it (`<todos file>.lock`) so two sessions do not collide. Suggestions from
  Claude stay in memory until you add them.
- Sends: nothing. No network requests. It runs a tiny local Node helper (to offer Claude the suggestion tool and to
  check the Node version); text in the todos file is treated as data and never as instructions to Claude.

### kit-graphite

kit-graphite gives the Claude desktop and mobile apps a calm graphite look: neutral charcoal grays, a black accent by
day and an ivory one at night, a field of dots frozen mid-wave behind the conversation with small specks drifting
through it, and a small clay-colored pixel comet circling the middle of the screen. With the system's reduce-motion
setting on, everything stands still. In this release `/graphite on`, `/graphite off` and `/graphite doctor` turn the
theme on or off and check why it is not showing. A matching color scheme for Windows Terminal is included separately.

- Reads: nothing from your files or accounts. At session start it sets its theme through Claude Code.
- Writes: one on/off flag (the choice made with `/graphite on|off`). The optional Windows Terminal helper
  (`terminal/add-to-windows-terminal.py`, run by you) edits Windows Terminal's settings file after making a backup.
- Sends: nothing. No network requests.

## Privacy (the plugins above)

- Nothing leaves your computer, except kit-cloud's own calls to GitHub (reading, and on your command posting a reply or nudge), which go through your own `gh` login.
- No telemetry, no analytics, no data sent to the author or to Anthropic.
- No tokens or passwords are read, shown or kept.
- Text that comes from GitHub or from your files is shown as data and is never run or followed as instructions.
- Policies: each plugin's README and the repository's SECURITY.md in the repository. Security reports go through the private
  route in SECURITY.md.

## Screenshots

Existing files in `docs/images/` (all real Claude Code sessions on demo data):

| File | Size | Shows |
| --- | --- | --- |
| `cloud-command.png` | 1360x357 | `/cloud` listing this repo's cloud sessions with links |
| `todo-pane.png` | 810x610 | The kit-todos pane: open tasks with Do it now, Draft, Done |

Missing, for the owner to capture:

1. **kit-graphite, light mode** (about 1600x1000, desktop app): a conversation with a short exchange, showing the dot
   field, the pane behind the messages and the comet. Both sidebars visible.
2. **kit-graphite, dark mode**: the same view in dark mode (ivory accent).
3. **`/cloud doctor`, `/todo doctor`, `/graphite doctor`** (optional, one image each or a
   combined one, about 1000 wide): the output of each doctor command.
4. **kit-cloud with a question and a reply** (about 1360x400): the band showing a session that asks a question, and
   the `/cloud` question and reply view.

## Pre-submission checklist

- [x] `displayName` is present in every `plugins/*/.claude-plugin/plugin.json`.
- [ ] Versions match across `plugin.json`, the marketplace file and CHANGELOG.
- [ ] `claude plugin validate .` and `claude plugin validate plugins/<name>` pass for every plugin: ___ of ___.
- [ ] `npm run check` passes and CI is green.
- [ ] Missing screenshots above are captured and linked from the READMEs.
- [ ] README and this text agree on what is read, written and sent.
- [ ] No private names, accounts, machines or client names in any public file.
