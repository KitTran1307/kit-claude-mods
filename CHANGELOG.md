# Changelog

## kit-cloud 2.20.1

- **A merge no longer counts as "to deploy" after its worktree was removed.** The deploy check was started in that folder,
  so it never ran and the band kept waiting. It now starts in the session's own folder.

## kit-cloud 2.20.0, kit-cloud-pilot 1.22.1

**kit-cloud**

- **Cloud news reaches Claude while it is working.** A question, a merge or a failed CI used to wait until Claude had
  finished its turn, hours in a long one. It now arrives at Claude's next step, usually within a minute, and Claude then
  goes on with its work. With Claude Code older than 2.1.333 it still waits for the end of the turn.

**kit-cloud-pilot**

- **Untracking a session also drops its unread news.** `untrack` ended the tracking, but events that were still waiting
  reached Claude later. A worker of a race that merged before it was stopped keeps its news.
- **Your own command (`CLOUD_PILOT_PERSON_CMD`) hears of a session that pushed late and then stopped half-way**, also when
  an earlier "pushed nothing" was already settled.

## kit-cloud-pilot 1.22.0

- **What nobody handled can reach you your own way (off by default).** Set `CLOUD_PILOT_PERSON_CMD` to a mail or chat script:
  it gets one JSON object for each urgent event that no session read and no stand-in took, and for what a stand-in leaves
  for you to decide. What is settled meanwhile is left out, and a message your script failed to take is sent again.
- **The stand-in also takes failed CI and conflicts** that the cloud session could not be told about, and sessions that
  pushed nothing. It messages the cloud session first and fixes the work itself only when that does not help.
- **A stand-in that stops without its closing line** counts as failed and is tried once more, and a reminder of a question
  is tried a second time too.

## kit-cloud-pilot 1.21.0, kit-cloud 2.19.0

**kit-cloud-pilot**

- **A cloud session can suggest the next one.** It writes a `NEXT-SESSION` line in its pull request; once that is merged or
  done, your local Claude gets a `follow-up` event and starts it, does it on your machine or asks you. Limits stop chains
  (2 deep, 2 per pull request, 6 in 24 hours) and survive restarts. `cloud-pilot follow-ups` lists them,
  `dismiss --follow-up <id>` closes one, `start` and `track` take `--parent <track id>`, and `status` shows the depth.
- **A silent session is told once to carry on** before your local session is woken for it. Off with `CLOUD_PILOT_NUDGE=0`.
- **A stand-in for a closed session (off by default).** With `CLOUD_PILOT_LEAD=1` an urgent event that waited 30 minutes for a
  session you closed is handled by one `claude -p` run, with your own permission settings and a daily limit. It ends when
  you open that session again; what it leaves to you is in a notification, in `status` and with the event.
- **`cloud-pilot hub ensure`** starts the hub after a restart of the computer when sessions are still tracked, for a job at logon.

**kit-cloud**

- **Next sessions your cloud sessions suggest show in the band.** A finished session that names a next step gets its own
  group, "Next session suggested, local Claude decides", until it is started or dismissed.
- **Claude is told what to do with one:** message the same session, start it, do it on this machine or ask you. A
  suggestion over cloud-pilot's limits always goes to you. Needs kit-cloud-pilot 1.21.0; with an older one nothing changes.
- The message to Claude also says when a silent session was already told once to go on, and how a stand-in session did
  with an event while yours was closed: still at work, done or not finished.

## kit-cloud-pilot 1.20.0, kit-cloud 2.18.3, kit-todos 1.8.2

**kit-cloud-pilot**

- **News from GitHub arrives on time again.** The hub reads your repositories side by side: a round that took minutes on a
  busy computer now fits its 2-minute interval, and one repository that does not answer no longer delays the others.
- **Old news says so.** `cloud-pilot status` and `/pilot doctor` tell you when the last look at GitHub is older than it
  should be, and which repository it is.
- **A shorter `status`.** What runs comes first, and finished rows that another session follows are left out.
  `cloud-pilot status --all` shows everything.

**kit-cloud, kit-todos** - Only their own tests changed.

**Install guide** - The check of a fresh install in INSTALL.md works as written.

## kit-cloud 2.18.2, kit-cloud-pilot 1.19.1, kit-status 1.1.1, kit-todos 1.8.1, kit-agents 1.0.3, kit-notify 1.1.1

**kit-cloud, kit-cloud-pilot**

- **A cloud session that went silent says so.** It stands under "Needs you" with the length of the silence, also when it
  left a draft pull request, and in a narrow terminal the length stays readable. A quiet draft no longer counts as at
  work, and a session that comes back is not announced as a new pull request.
- **No more wrong blame.** When a cloud session pushes nothing, the band says the cause is unknown and how long the
  account pauses, not that your GitHub connection lapsed.
- Branches that hold nothing of their own are no longer listed as sessions.

**kit-status** - No more failed-call lines in the debug log outside the desktop app.

**kit-todos, kit-agents** - The doctor names the configure command that works (`kit-todos@kit-claude-mods`). The
kit-todos README says that all your Claude Code profiles share one list.

**kit-notify** - README cleanup.

## kit-cloud 2.18.1, quota-coach 1.1.1

- The plugins' own tests now pass on Linux, macOS and slow machines too. Nothing changes in how they work.

## kit-cloud 2.18.0, kit-cloud-pilot 1.19.0, quota-coach 1.1.0, kit-safety 2.1.0, kit-status 1.1.0, kit-turn 1.1.0, kit-notify 1.1.0, kit-todos 1.8.0, kit-agents 1.0.2, kit-graphite 1.3.3

**kit-cloud 2.18.0**

- **Cloud news is no longer lost.** A busy lock, a crash or a slow answer is tried again, and changes show at once while
  Claude works. After `/clear` or `/resume` nothing from the old session is announced.
- **It repairs itself.** While a session is open, a stopped cloud-pilot hub is started again and a repo watch that was set
  aside is asked for again, never after `/cloud unwatch`. A plain `claude -p` run never starts a watch.
- `/cloud` follows the session into another repo, ssh aliases of GitHub are recognised, and titles with wide characters
  keep the columns in line.
- `/cloud doctor` names a missing cloud-pilot and has time to finish.
- Installs kit-cloud-pilot 1.19.0: it keeps working when GitHub logins expire and through sleep or lost network. Details in
  its own changelog.

**quota-coach 1.1.0**

- **Use from elsewhere is no longer blamed on your next turn.** After a pause the "Why did the last turn cost this?" card shows
  an estimate of the turn once your rate is learnt, never more than your 5-hour figure rose.
- **Several sessions at once:** every point of the 5-hour window is counted once, and none is lost between them.
- **The compact tip measures against the size at which Claude Code compacts by itself.** The lighter-model tip waits while a
  switch would throw away a warm cache.
- **The daily report includes subagents**, counts a reply shared by branched sessions once, and shows tokens instead of "<1%"
  where no share was measured. The busiest hour and the top model are compared by tokens when some have no measured share.
- Prices follow the current models. `/quota why` prints text under `claude -p`.

**kit-safety 2.1.0**

- **Runs inside Claude Code:** no Node needed and no extra process per call. Needs Claude Code 2.1.287 or later.
- **Looks through more:** PowerShell and Monitor commands (also behind `$r = ...`, `iex` and `Invoke-Expression`), `cmd /c` in
  every spelling, `pnpm prisma` and `yarn prisma`, and a database client run with `docker exec`.
- **Protects your home folder and Claude's own folder** from recursive deletes.
- **Far fewer wrong refusals:** Python and Node heredocs, `--exclude .env`, `zip -x .env`, `cp .env.example .env`, `source .env`,
  `find ~ -name .DS_Store -delete`.
- **Changed:** `checks/` folders are no longer protected by default. Add `"protectedDirs": ["checks"]` to `kit-safety.json` to
  keep that.

**kit-status 1.1.0**

- **The hourglass follows every kind of background work** (commands, monitors, workflows, agents), stays while a monitor
  keeps reporting, and clears when the work ends.
- **Orange also shows** for an open permission prompt (Claude Code 2.1.333 or later) and for a turn that stopped on an error.
- A question is read from the last line of the reply, in more languages; links and code blocks no longer count.

**kit-turn 1.1.0**

- **The card counts only the commits and files the turn made.** Pulls, branch switches and other worktrees are left out;
  commits on another branch, `git am` patches and the first commit of a new repository are included; amended or rebased
  commits count once, and the same change on two branches shows its lines once.
- **Test counts of several suites in one command add up**, a failing runner is the one shown, and a summary printed again
  from a log file counts once.
- **The pane's session list** fills, is read fresh each time you open it, survives a plugin reload, starts over after
  `/clear` and goes on after `/branch`.
- Changed files are listed on older Claude Code too (from 2.1.330), and the Done line keeps names like `get_user_name`.

**kit-notify 1.1.0** (needs Claude Code 2.1.287 or later)

- **One ring for each question or permission prompt**, not again at every reminder, and the notification says what Claude
  asks. A plan to approve and a request from an MCP server ring too.
- **The queue no longer waits for a question that is already over**, "Queue what I typed" sends the prompt reliably, and a
  paused queue says why it paused.
- **`/queue remove` and `/queue clear` are always about the queue.** `/queue remove #1` works too; anything they do not
  understand changes nothing and shows the commands. `/queue add` takes any text.

**kit-todos 1.8.0** (needs Claude Code 2.1.287 or later)

- **Tasks stay with the project you started in**, even when Claude moves to another folder.
- **Draft and Do it now keep what you have typed**, and the band comes back after `/clear`.
- **Hide today lasts until tomorrow in every session of the project**; `/todo` in any of them brings the band back.
- The latest memory is the repository's own, also in worktrees and subfolders, and follows edits to a memory.
- A session killed while saving no longer blocks the next change, and less is read while idle.

**kit-agents 1.0.2, kit-graphite 1.3.3**

- kit-agents: every Claude model family shows by its name.
- kit-graphite: the Windows Terminal script no longer damages text in your settings and keeps the backdrop outside the
  plugin folder, so an update does not remove it. `/graphite doctor` prints the full command to run.

## kit-cloud 2.17.0, kit-cloud-pilot 1.18.0

- **kit-cloud no longer loses cloud news when a session closes at the wrong moment.** With kit-cloud-pilot 1.18.0 the
  band takes news with `take --hold` and confirms it only after Claude got it; news taken by a session that closed,
  was cleared or reloaded first comes back on the next take.
- **One slow or failed take no longer turns wake-ups off** for the rest of the session; it is tried again on the next
  tick. Only a cloud-pilot that has no `take` turns them off.
- **The deploy check backs off.** A check that keeps saying "pending" or "unknown" is asked again after 2, 4, 8... up
  to 30 minutes instead of every 2 minutes.
- `/cloud doctor` reads cloud-pilot's real version (it warned about 1.0.0 on new installs).
- kit-cloud-pilot 1.18.0: GitHub hiccups no longer break a poll, fewer pointless "stalled" wake-ups, smaller state,
  clearer start failures on Windows. Details in its own changelog.

## kit-cloud-pilot 1.17.0

- **Cloud news reaches only the session that started the cloud session.** Other Claude sessions open on the same
  repository are no longer woken about cloud work they never started; while the starting session is closed its news
  waits for it and you get a desktop notification. Details in kit-cloud-pilot's own changelog.

## kit-cloud 2.16.0

- **The band is always there.** With no cloud session to list, it keeps one quiet line, `✻ Cloud  no cloud sessions running   /cloud`, instead of disappearing, so it never looks uninstalled. Turn it off with the new `showEmpty` option.

## kit-cloud 2.15.2, kit-safety 2.0.1

- **kit-safety now looks through `eval`**: `eval "git stash"` and the like were let through.
- **kit-safety no longer lets secrets out through git**: `git show HEAD:.env`, `git show :.env`, `git cat-file -p HEAD:.env` and the same after `git -C dir` or `git -c k=v` are denied.
- **More ways to write to an existing `checks/` file are denied**: PowerShell `Set-Content`, `Add-Content`, `Out-File`, `Clear-Content`, `Copy-Item`, .NET `File` writers, the `>|` and `&>` redirects, `dd of=`, `install` and `perl -pi`.
- **Fewer wrong denies**: `git stash list` and `git stash show`, `git commit -m "--amend"`, `SELECT TRUNCATE(1.23, 1)`, and the body of a quoted heredoc given to `cat`, `git` or `tee`. `wrangler kv key delete` and `kv bulk delete` are now denied like the other deletes, and a program path that reaches a protected folder through `..` is denied.
- kit-cloud: no change in behaviour (comments only).

## kit-cloud 2.15.1, kit-agents 1.0.1, kit-graphite 1.3.2, kit-notify 1.0.1, kit-safety 2.0.0, kit-status 1.0.1, kit-todos 1.7.2, kit-turn 1.0.3, quota-coach 1.0.2

- **Removed:** the usage-bar, kit-pet and kit-themes plugins are retired from the marketplace (Quota Coach and Graphite stay). If you installed them, uninstall with `/plugin uninstall <name>`.
- **kit-safety 2.0.0 is a rewrite:** one small PreToolUse guard that denies git commands that lose work (`stash`, `reset --hard`, `clean`, `checkout .`, `commit -a`, `add -A`, `--amend`, force push), reading secret files, edits to existing `checks/` files, recursive delete of account folders, home or root, and dropping data. The snapshot vault, `/safety restore`, the confirmation band and secret masking are removed; the options are gone (lists live in `config.json`).
- The other plugins above carry only internal clean-up (unused code and the test suites removed); behaviour is unchanged.
- kit-cloud: unchanged apart from the same clean-up.

- **"All finished" now means finished.** With a deploy check set, a merged session whose deploy is not confirmed yet
  (the check has not answered, or cannot tell) waits in the deploy group, `↑ n awaiting deploy`, with "deploy not
  confirmed" on its row, instead of counting as finished. The band says `✓ All finished` only when no merge waits for
  its deploy.

## kit-cloud 2.15.0

- **A wake says what is to do, and says it once.** The message Claude gets when a cloud session has news now opens with
  a "To do:" line listing only what needs an action (answer a question, review a merge, a stalled session...), or
  "nothing, information only". Each event carries a short `todo` hint, and a track's repo, link and title
  (cut to 100 characters) are sent once in `tracks` instead of on every event.
- Repeated events of the same kind on the same track collapse into the newest, with `times` and `first_at`.
- A question is never cut any more (the hub caps it at 2000 characters); other GitHub text stays cut at 1500.
- Measured on 312 real wakes, 42% ended with "nothing to do".
- Installs kit-cloud-pilot 1.15.0.

## kit-cloud 2.14.0

- **A cloud session's question is local Claude's to answer, not yours.** The local Claude session answers a cloud
  session's question, or asks you itself when it must. The band now puts such a session in its own group, "Asking, local
  Claude answers" (`n to answer`), with the turn "local Claude's turn", instead of "Needs you". A silent session or a
  failed CI still needs you.
- Installs kit-cloud-pilot 1.14.0: a question whose answer went stale stops showing as asking once the cloud session
  pushes again, and `cloud-pilot dismiss` clears a question you handled some other way.

## kit-cloud 2.13.1

- A merge that is already live still does not wake Claude, but you now get one line saying it is merged and live
  (the cloud session may have merged and shipped it on its own). The deploy checks of several merges run at once, so a
  slow one no longer holds a question that came in the same batch.
- Installs kit-cloud-pilot 1.13.1 (fixes from the review of 1.13.0).

## kit-cloud 2.13.0

- **A merge that is already live no longer wakes Claude.** With `deployCheck` set, a `merged` event is checked first;
  when the check says the merge is deployed (or has nothing to deploy), it is only logged, since nothing is left to do
  (for example when this session merged and shipped the PR itself). A merge not live yet wakes Claude as before.
- Installs kit-cloud-pilot 1.13.0: a draft PR wakes nobody until it is marked ready, a cloud session whose status line
  says it is blocked (its own merge was refused, say) is heard at once, and a mergeable PR whose session says it is
  done is ready to merge without the 10 minute wait.

## kit-cloud 2.12.1

- A PR that is not a draft but cannot merge (a review or its base blocks it) and has been untouched for 10 minutes no
  longer reads "cloud at work": it shows as an open PR waiting, as before. Installs kit-cloud-pilot 1.12.1, which waits
  10 minutes from when a PR became mergeable before calling it ready.

## kit-cloud 2.12.0

- **A draft PR, or one the cloud session is still working on, no longer reads "to merge, local Claude's turn".** With
  kit-cloud-pilot 1.12.0 (installed with it) each open PR says whether it is a draft and whether it was found ready. A
  draft or a PR not found ready shows `● working → ✓ → ○ → ○   cloud at work`.
- **A PR left ready but unmerged is local Claude's to merge, and the header says so.** When the cloud session ends
  without merging its ready PR (its merge was refused, or it stopped blocked), kit-cloud-pilot sends `ready-to-merge`;
  the session line reads `✓ → ✓ → ◐ to merge → ○   local Claude's turn` and the header `1 to merge` instead of
  "Nothing needs you". With an older kit-cloud-pilot the open PR shows as before.

## kit-cloud 2.11.2

- **The band fits the window it is really given, so unfinished work stays in view.** On the main screen the band's
  window can be shorter than the rows Claude Code offers, and a taller band scrolled to its end: the header and the
  session still running went out of view, and only finished sessions ("✓ live") were left. The band now sizes itself
  to that window, leaves a row for the bands beneath, and lists the most urgent session first, dropping the legend
  before any session.
- An open PR now shows the cloud step as running and "cloud at work": the cloud session merges its own PR at the end
  and often keeps pushing after opening it.

## kit-cloud 2.11.1

- In a narrow terminal, or when the band has room for only one line, the four-step lines are left out instead of
  wrapping and pushing the band past its height.
- A session in a state this version does not know shows "–" for the cloud step (cannot tell), not "✕" (failed).

## kit-cloud 2.11.0

- **Each cloud session shows where its work stands, in four steps: Cloud → PR → Merge → Live.** Under the band's
  header, each session gets one line, most urgent first, such as `#72 Personal box   ✓ → ✓ → ◐ to merge → ○
  local Claude's turn`. It shows whether the cloud is still working, whether a PR waits to be merged, whether merged
  work is live (with `deployCheck`), and whose move it is: yours, local Claude's, or the cloud's. Up to four sessions
  show; the rest are counted, and "Show ›" still opens the full list with links.

## kit-cloud 2.10.2

- `deployCheck` reads exit 10 as "not deployed yet" (was 1), so a missing or crashing check script, which exits 1,
  is "cannot tell" and never "not deployed". "All finished" is no longer said while a merged session waits for its
  first deploy check, and a slow refresh can no longer repeat it.

## kit-cloud 2.10.1

- **Claude may now deploy merged work when your own rules say so.** The message that hands Claude the news of a
  merge used to forbid any deploy, so a merged cloud session whose work nobody deployed stayed undeployed. It now
  leaves deploys to your standing rules (for example: ship merged work the cloud session did not deploy).

## kit-cloud 2.10.0

- **The band tells you when everything is done, and when merged work is not live yet.** When every cloud session this
  Claude session started has finished, the band says `✓ All finished` and you get one message. With the new
  `deployCheck` option (a command of yours that tells whether a merge is deployed), a merged session that is not
  deployed yet gets its own group, `↑ 1 not deployed`, you are told once if it stays that way for 15 minutes, and the
  band says `✓ All done · deployed` once everything is live. Without the option nothing changes in how deploys work.

## kit-cloud 2.9.0, kit-cloud-pilot 1.11.0, kit-graphite 1.3.1, kit-pet 1.0.1, kit-safety 1.0.1, kit-todos 1.7.1, kit-turn 1.0.2, quota-coach 1.0.1

- **kit-cloud 2.9.0: the band shows only the cloud sessions this Claude session started.** Before, it showed every
  session of your account in the repository, so a window that had started nothing could show "1 working" for a session
  another window was following. The new default `scope` is `session` (it also counts a session handed over to this one
  when the one that started it closed). The old views stay: `account+repo`, `repo` or `all`, and `/cloud all`.
- **kit-cloud-pilot 1.11.0** (the marketplace now installs it, was 1.10.1): you hear when a blocked PR is ready again
  (`conflict-resolved`, `ci-fixed`), and a second branch a cloud session pushes reaches the session that started it.
  Full notes: the [kit-cloud-pilot releases](https://github.com/KitTran1307/kit-cloud-pilot/releases).
- kit-graphite 1.3.1, kit-pet 1.0.1, kit-safety 1.0.1, kit-todos 1.7.1, kit-turn 1.0.2, quota-coach 1.0.1: code
  comments corrected and unused code removed. Nothing changes in how they work.

## kit-cloud 2.8.1

- **Sessions in the Claude desktop app now hear when their cloud sessions finish.** The desktop app runs Claude Code
  as a non-interactive host, so kit-cloud never handed it the news (a merge, an opened PR, a question, silence) and it
  waited in the queue. kit-cloud now wakes a session the desktop app or an IDE draws, and still never a plain `claude -p` run.

## kit-cloud-pilot 1.9.1, feedback forms

- **Easier to report a problem, suggest an idea or ask a question:** a form for ideas next to the bug form (which now
  lists every plugin), and a link to the new Discussions for questions and setups.
- The marketplace now installs kit-cloud-pilot 1.9.1 (was 1.9.0), which adds the same forms. Nothing changes in the plugins themselves.

## kit-cloud-pilot 1.9.0

The marketplace now installs kit-cloud-pilot 1.9.0 (was 1.7.0). Full notes: the
[kit-cloud-pilot releases](https://github.com/KitTran1307/kit-cloud-pilot/releases).

- **1.9.0: `start --environment <env_id>` runs a session in the cloud environment you name**, instead of the
  account's default one, which may belong to another project and carry its variables. Claude prefers the cloud for
  work that would load your machine (long builds, test suites, browsers), and a config folder that never ran `claude`
  fails at once with what to do instead of waiting for a timeout.
- **1.8.1 and 1.8.0: a question from a cloud session always reaches someone**: unanswered questions are told again,
  sessions started from the desktop app or the web wake the session watching the repository, and messages to desktop
  app sessions also try your other Claude config folders.

## kit-turn 1.0.1

- kit-turn's own tests now pass on Linux and macOS too (a test used a Windows-only folder path). Nothing changes in the plugin itself.

## kit-cloud 2.8.0, usage-bar 2.1.0, kit-todos 1.7.0, kit-graphite 1.3.0, kit-safety 1.0.0, kit-status 1.0.0, quota-coach 1.0.0, kit-notify 1.0.0, kit-pet 1.0.0, kit-themes 1.0.0, kit-turn 1.0.0, kit-agents 1.0.0

Nine new plugins and updates to the four existing ones.

### kit-safety 1.0.0

- **New: kit-safety ("Safety Net").** Before a risky command (`rm -r`, `git push --force`, `git reset --hard`,
  `git clean -f`, `git checkout -- .`, `git branch -D`, dropping a database or table) or an edit that overwrites a `.env`
  file, it saves a snapshot of what would be lost, then asks in plain words in a band above the prompt: **Waiting for you:
  About to delete the folder "data/" · Snapshot saved #7 · Allow / Cancel**. Overwriting other files Git does not track
  is saved quietly, once per file per session. **`/safety list`**, **`/safety restore [n]`** and **`/safety undo`** put it
  back in one step ("Restored 14 files to 14:05"); Git snapshots are offered as an exact command, never run silently.
  Well-known key shapes (Anthropic, OpenAI, GitHub, AWS and Stripe keys, private keys, JWTs, passwords in URLs) are
  masked, with password-like settings (`DB_PASSWORD=...`, `"token": "..."`), in tool output as `sk-ant-•••• masked` in
  what Claude reads and on your screen. Option `confirm` (`risky`, `always`,
  `never`; `never` still snapshots). Snapshots live under the Claude config folder, newest 20 per project for 7 days, with
  Node.js binary files too and without it text files up to 3 MB. English and Vietnamese; `/safety doctor` checks what it needs.
- **Safe by default.** `git` and `node` always start from Safety Net's own folder, never your project (on Windows a `git.exe`
  inside a repository could otherwise run). Deleting a whole project says in yellow that its `.git` (unpushed commits,
  local branches, stashes) is not part of the snapshot. `/safety restore` never overwrites a file it could not save first:
  it restores only what is missing and says what it left alone; when nothing was overwritten it says there is no undo point
  to take restored files away. A file with a name that cannot be saved safely is asked about, never let through.

### kit-status 1.0.0

- **New: Status Dot (`kit-status`).** A colored dot at the start of each session name in the desktop app sidebar: 🔵 working,
  ⏳ waiting for a background command or agent, 🟠 waiting for your answer, ✅ done. It renames the session through the app's
  own session tools, does nothing outside the desktop app, and stops instead of asking when a rename would need approval.

### quota-coach 1.0.0

- **New: Quota Coach (`quota-coach`).** Tells you what is using your plan's limits and what to do about it. A one-line tip
  above the prompt when a saving is available (a full context: `/compact`; many subagents; a cold prompt cache before a big
  context; a strong model on light work), with a button where Claude Code can do it for you and never acting by itself.
  `/quota why` (or the tip's Why? button) explains the last turn's cost: context, model, subagents, cache. While you type,
  a pre-send estimate (`This turn ~3% of 5H (2-4%)`) once it has learnt your rate from a few turns. `/quota report` is a
  daily report by session, model and hour, in a side pane where the terminal has room, from your local transcripts and its
  own per-day totals. Plans without a 5-hour window, API keys and third-party providers see tokens only, never an error.
  No model calls, no network. Vietnamese and English.

### kit-notify 1.0.0

- **New: Notify (`kit-notify`).** A sound and a system notification when Claude finishes a turn that ran at least `notifyAfterSec`
  seconds (20 by default) and when it needs you (a permission prompt or a question), with two original sounds, quiet hours and
  nothing while you are typing. A queue for prompts typed while Claude works: a numbered list above the prompt with a **×** on each,
  **Send the first now**, **Pause**, **Clear all** and **Queue what I typed**, plus `/queue add|list|remove|clear|pause|resume|next`; the next
  one is sent when Claude is free, you are not typing and no permission prompt is open, and stopping Claude pauses it. A welcome-back
  card ("While you were away 25 min: 2 tasks done, 1 question waiting") after `awayMin` minutes away. Works with the engine's
  own audio on macOS and the system's player on Windows and Linux, and does nothing quietly where none exists. English and Vietnamese.

### kit-pet 1.0.0

- **New: Pet.** A small original pixel pet above the prompt, in three kinds (Moss, Bun, Jelly). It reacts to what Claude does (working, done, error, low limit), grows in three stages as you finish turns and shows an achievement toast for a few first milestones, at most one a day. See [plugins/kit-pet](plugins/kit-pet).

### kit-themes 1.0.0

- **New: Themes (`kit-themes`).** Three original themes for the Claude desktop and mobile apps. Paper is warm light paper,
  High Contrast is black and white with a yellow accent and reaches WCAG AAA (7:1) on its text and status colors, Night is a dark
  low-blue-light palette in warm browns and amber. By default it is on auto: Paper in light mode, Night in dark mode, so
  installing it already shows a theme. `/themes paper|contrast|night|auto|off` picks another or turns it off, and the
  choice is remembered. Nothing animates. In a terminal `/themes` says that nothing is drawn there. Vietnamese and English.

### kit-turn 1.0.0, kit-agents 1.0.0

- New: **kit-turn** (Turn Card), a plain-language summary at the end of each turn (card or timeline style), a turn clock and `/turn changes`.
- New: **kit-agents** (Agent Board), one card per running subagent with model, step, context bar, time and state.

### kit-cloud 2.8.0, usage-bar 2.1.0, kit-todos 1.7.0, kit-graphite 1.3.0

- kit-cloud 2.8.0 uses kit-cloud-pilot 1.7.0 (phone alerts, CI-failure and conflict self-handling, `nudge`).

#### usage-bar 2.1.0

- **Cache clock.** After the context meter, `◷ cache 4:07` counts down how long Claude's prompt cache for this session
  stays warm (green; yellow and bold in the last minute). When it runs out it says `◷ cache cold` in red. It is hidden
  before the first reply and whenever the transcript does not say. Turn it off with `showCacheClock`.
- **5-hour forecast.** `→ 72%` after the 5H percentage is where the window ends at your current pace, shown once a tenth
  of the window has passed (yellow from 80%, red from 100%). Turn it off with `showForecast`.
- **Old numbers are marked.** When the limits have not refreshed for over 5 minutes the row is dimmed and ends with
  `⟳ old 6m`.
- **Easier to read.** Four colors are a little lighter (secondary text, red, and the model and effort pills) so the text
  meets WCAG contrast.
- **`/usage-bar doctor`** checks Claude Code's version, Node, the transcript, the settings that hide the band and the
  rate-limit data, one line each.

#### kit-cloud 2.8.0

- **`/cloud nudge <n|id> [text]`** tells a cloud session to carry on, **`/cloud questions`** lists the open questions
  on this repo's tracked pull requests and **`/cloud reply <n> <text>`** answers one. They need kit-cloud-pilot 1.7.0;
  with an older one they say so and everything else keeps working.
- **`/cloud doctor`** now prints one line per check (PASS, WARN or FAIL, with a fix): kit-cloud-pilot, node, gh and its
  sign-in, Claude Code, the hub's files, stale lock files and the settings that hide the band.

#### kit-todos 1.7.0

- **`/todo doctor`** checks Claude Code's version, Node, the todos file and folder, the lock file, the memories and the
  settings that hide the band.

#### kit-graphite 1.3.0

- **`/graphite off`, `/graphite on`, `/graphite status`.** Off draws Claude's default look; the choice is remembered
  across sessions. **`/graphite doctor`** checks Claude Code's version, the theme and the optional terminal files.

#### All four

- Each plugin now has a `displayName`, and the repository checks the colors' contrast (`scripts/contrast.mjs`).

## kit-cloud 2.7.2

- Uses kit-cloud-pilot 1.6.1: answers also wake cloud sessions started from the desktop app, the web or a plain
  `claude --cloud`, with one account or several and with Remote Control on or off.

## kit-cloud 2.7.1

- **Answers reach a cloud session that stopped looking.** Uses kit-cloud-pilot 1.6.0: when Claude answers a cloud
  session's question, the session that asked is told to read the answer now, even when its turn had ended. Before, an
  answer could sit unread on the pull request for hours while the session looked stuck.

## kit-cloud 2.7.0

- **A clearer band, in Claude Code's own style.** Folded, the band names the repo and puts a colored dot before each
  count (orange for what needs you). Open, the sessions hang under the band as a tree, the way a tool's output hangs
  under its call: `⎿` before the first group, `├` `└` before each session, then its mark, task, status, age and an
  `Open ↗` link. The repo (and account) appear on each session only when the band spans several.
- **Finished sessions are listed** while there is room; on a short terminal they fold into one line first, and what
  still does not fit becomes "n more: type /cloud". The band never takes more rows than Claude Code gives it.
- **`/cloud` reads the same way:** grouped (Needs you, Working, In review, Finished) with a count each, one line per
  session and a dim line under it with its id and link.
- One-cell marks only (`◌` for silent instead of `⚠`, which some terminals draw as a wide emoji), so the columns stay in
  line everywhere. Links are drawn only when they hold no control characters.

## kit-cloud 2.6.0

- **The band says when an account cannot use the cloud.** When cloud-pilot sets your account aside (a session it
  started pushed nothing, most often because the account's GitHub connection on claude.ai lapsed), the band says so
  and how to reconnect. Uses kit-cloud-pilot 1.5.1, which then refuses to start more cloud sessions on that account
  and gives Claude what it needs to continue the work on your machine.

## kit-cloud 2.5.0

- **Claude hears from its cloud sessions by itself.** When a cloud session your session started asks a question, opens
  a PR, merges, fails CI, goes silent or pushes nothing, kit-cloud now hands that news to Claude in your session as a
  message, once Claude is idle (`wakeSession`, on by default). Before, Claude heard only while a `cloud-pilot wait` ran,
  and that wait ends after each batch: a merge that came after a "silent" notice could go unread. Branches found by
  watching the repo are not sent, since they were not started from your session.
- The band no longer asks you to restart a wait while `wakeSession` is on.
- Uses kit-cloud-pilot 1.4.0 (the marketplace installs it), which also reports a started session that pushed nothing
  in its first 20 minutes, a common sign that its account lost its GitHub connection.

## usage-bar 2.0.1

- **A privacy policy of its own** (PRIVACY.md, since removed with the plugin): what Usage Bar reads on your computer
  (Claude Code's session figures, this session's transcript, the email in your login record, your settings files),
  the one option it saves, and that it sends nothing anywhere. The README's privacy section links to it.
- Shown as "Usage Bar" wherever Claude Code lists plugins by their display name.

## usage-bar 2.0.0, kit-cloud 2.4.2, kit-todos 1.6.2

### usage-bar (was kit-statusbar)

- **kit-statusbar is now Usage Bar** (`usage-bar`), named for what most people install it for: seeing your 5-hour and
  weekly limits, with reset countdowns and a daily pace, before you hit them. Everything else works as before; the
  plugin now has its own icon, and the README opens with what it looks like.
- **If you had kit-statusbar installed**, switch once (your options start from their defaults again):

  ```
  claude plugin uninstall kit-statusbar
  claude plugin install usage-bar --marketplace KitTran1307/kit-claude-mods
  ```

### kit-cloud, kit-todos

- Test data only (the band's props now carry `isCollapsed`, as Claude Code's types expect). No change in behaviour.

## kit-cloud 2.4.1, kit-statusbar 1.4.1, kit-todos 1.6.1, kit-cloud-pilot 1.3.2

Security fixes from a full review. Updating is recommended.

### kit-todos

- **A reply can only finish the task you handed over.** The `kit-todos done <id>` line now counts only for a task
  this session sent to Claude with **Do it now** or **Draft**, only once, and only as the last line of the reply,
  outside a code block. Text in a repository that talks Claude into printing the line can no longer mark other tasks.
- **Hidden text is caught more widely.** A task that carries characters the card does not show (by Unicode category,
  plus invisible letters such as variation-selector runs that can hide bytes) is drafted for you to read instead of
  sent in one press, and such characters are removed from Claude's suggestions. Everyday emoji (❤️ ✔️ 👨‍👩‍👧) stay as they are.

### kit-statusbar, kit-todos, kit-cloud

- **No terminal control codes on screen.** Text the bands draw (task text, titles, hook errors, GitHub details) has
  control characters removed, so it cannot move the cursor or change the terminal's title.
- kit-statusbar: a transcript line packed with hook-error markers is read in linear time.

### kit-cloud-pilot 1.3.2 (installed with kit-cloud)

- `gh` is always started by its full path from your home folder, never from the repository folder; branch names that
  break the `claude/…` rule are ignored; merged-branch cleanup needs a merge into the default branch; data files are
  private on macOS and Linux; the Windows terminal helper never starts a batch file and keeps non-English briefs intact.

## kit-cloud 2.4.0

- **A calmer cloud band, sorted by what needs you.** Folded, it reads like a sentence: "✻ Cloud  Nothing needs you ·
  1 working · 3 in review", with what needs you first, in Claude's orange. Open, sessions are grouped: **Needs you**
  (asking, silent or CI failed), **Running**, **In review**, then one quiet line for the finished ones (`/cloud`
  lists them). Each row shows the repo, the task (without repeating the repo's name) and its state, using the
  width the window has; the account shows only when the band mixes accounts. Colors come from your Claude Code theme.

## kit-cloud 2.3.0, kit-statusbar 1.4.0, kit-todos 1.6.0, kit-cloud-pilot 1.3.0

Fewer errors and fewer steps, in more situations.

### kit-cloud

- **Says why the band is not updating.** When the GitHub CLI is signed out, not installed, offline, or cannot read the
  repo, the band and `/cloud` say so in one plain line with what to do (for example "run gh auth login"), instead of
  staying silently old.
- **Installs kit-cloud-pilot 1.3.0:** starting a cloud session on Windows needs no Python any more (Windows' own
  pseudo-console is used), and branches the watch found on its own no longer raise error notifications.

### kit-statusbar

- **Shows in the Claude mobile app too.** (The VS Code extension draws no band above the prompt, so nothing shows
  there; the README says so.)

### kit-todos

- **"Do it now" no longer edits your todos file through Claude.** Claude ends its reply with `kit-todos done <id>`
  and the plugin marks the task done itself, so there is no permission prompt for a file outside your project.
- **No error without Node.js.** Without Node 18+, the suggestion server is held back (`/mcp` lists it as disabled)
  instead of failing at every start; everything else works and Claude simply has no suggestion tool.
- A suggestion poll that ends with the session no longer leaves an unhandled error behind.

## kit-cloud-pilot 1.2.2

kit-cloud installs kit-cloud-pilot 1.2.2: with Claude Code's Code Mode on, starting a cloud session no longer waits
on Code Mode's one-time question until it times out; it says right away how to answer it once.

## kit-cloud 2.2.1, kit-statusbar 1.3.1, kit-todos 1.5.1, kit-graphite 1.2.3

Fewer errors and fewer steps for you, in more situations.

### kit-cloud

- **No false "no cloud-pilot wait running" warning.** Cloud sessions the watch finds on its own no longer ask you to
  start a waiter you never needed.
- **Starts faster, and works on the first session after install.** Watching your repo no longer holds up the
  session's start, and when kit-cloud-pilot loads a moment later, the watch starts anyway.

### kit-statusbar

- **Asked once, really.** Closing the "show the bar beside your status line?" question now keeps your status line
  and is remembered, so it is not asked again at every start; a `claude -p` run is never asked.

### kit-graphite

- **No error on an older Claude Code.** Before 2.1.323 the theme is refused; the app now simply keeps its own look
  and no failed hook is reported.
- **Quiet in the terminal.** A terminal-only session no longer shows a "theme not drawn" status line.
- **Windows Terminal script works out of the box.** It finds Windows Terminal's settings for the Store, Preview,
  Canary and unpackaged installs, reads settings files with comments, uses PowerShell 7 when installed or else
  Windows PowerShell, opens in your home folder, uses the bundled backdrop by default, and explains a problem in
  plain words instead of a traceback.
- **English description** of the backdrop for screen readers.

### kit-todos

- **Says that suggestions need Node.js 18+**, in the option, the README and the install guide.

### Docs

- The README and install guide list all four plugins, kit-graphite included.

## kit-graphite 1.2.2

- **Needs Claude Code 2.1.323 or later.** Earlier versions refuse to set the theme, so the README now says so. The
  plugin itself is unchanged.

## kit-todos 1.5.0, kit-graphite 1.2.1

### kit-graphite (new)

- **A graphite theme for the desktop and mobile apps.** Neutral charcoal grays with a black accent (ivory in dark
  mode), a field of dots frozen mid-wave behind the conversation with small motes drifting through it, and a small
  clay-colored pixel comet circling the middle of the screen. With reduce-motion on, everything stands still.
- **Windows Terminal look.** `terminal/` holds a matching "Kit Graphite" color scheme and a still backdrop, with a
  script that adds them to Windows Terminal after backing up its settings.

### kit-todos

- **Works with Code Mode.** Claude Code's Code Mode refused to start while kit-todos was installed, because the
  plugin answered Claude's task suggestions by checking tool calls. The suggestion tool now comes from a small local
  MCP server inside the plugin, and the band picks suggestions up from it every second, so Code Mode starts. Cards,
  **Add**, **Dismiss** and the `/todo` commands work as before.
- **Needs Node.js for suggestions.** That server runs on Node.js 18 or later. Without Node, everything else still
  works and Claude has no suggestion tool. When nothing in the session picks a suggestion up, Claude is told so after
  20 seconds instead of being told it was proposed.

## Install: pick the plugins you want

Asking Claude to install from this marketplace now starts with a question: which of kit-cloud, kit-statusbar and
kit-todos you want, with what each one does and needs. Only the ones you pick are installed. Each plugin still
installs, updates and uninstalls on its own by hand. No plugin changed.

## kit-cloud 2.2.0, kit-statusbar 1.3.0, kit-todos 1.4.0

New features, and the mods now speak Vietnamese as well as English.

### kit-todos

- **Claude can suggest tasks.** When Claude finds follow-up work it is not doing now (out of scope, too large, or
  waiting for your decision), it can suggest it as a task. The suggestion shows above the prompt with **Add** and
  **Dismiss**, or run `/todo suggestions`, then `/todo accept <number>` or `/todo reject <number>` (or `all`).
  Nothing is saved until you add it, and the card shows exactly what will be saved. Turn it off with the
  `allowSuggestions` option.

### kit-cloud

- **Told when it matters.** While a Claude Code session is open, a cloud session that starts asking you something,
  opens a PR, fails CI, goes silent or finishes now raises a short message and a system notification. Turn it off
  with the `notifyInSession` option.

### kit-statusbar

- **Failing hooks no longer go unnoticed.** When hooks fail in this session, the status bar shows a warning such as
  `⚠ 3 hook errors (Stop)`. Click it to see which hook failed, its command and why. Turn it off with the
  `showHookErrors` option.

### All three

- **Vietnamese.** A new `language` option (`auto`, `en`, `vi`). `auto` follows Claude Code's own `language`
  setting; anything other than Vietnamese stays English.

## kit-cloud-pilot 1.2.0

The marketplace now installs kit-cloud-pilot 1.2.0 ([release notes](https://github.com/KitTran1307/kit-cloud-pilot/releases/tag/v1.2.0)):
`start --model` and `--effort`, a `questions` command that lists a PR's open questions with the hash `answer` needs,
and a PR merged outside GitHub is reported as merged instead of closed.

## kit-todos 1.3.0, kit-cloud 2.1.1, kit-statusbar 1.2.1

Fixes for issues reported by users. Thank you for the reports.

### kit-todos

- **No more lost changes.** Two sessions saving the list at the same moment could overwrite each other. Sessions now
  take turns using a small lock file (`todos.json.lock`). After saving, each session checks that its change is in the
  file and applies it again if someone else saved over it.
- **`/todo done <number>` marks the task you saw.** The number now refers to the last `/todo` list shown in this
  session, even if another session has changed the list since. In a new session, run `/todo` first.
- **Tasks stay with their repository.** Two repositories with the same folder name no longer share tasks, and
  renaming a folder keeps its tasks. New tasks record their repository (from the `origin` remote, or the folder
  path). Older tasks still match by folder name; run `/todo claim` to link them to the current repository.
  `/todo` tells you when this is needed.
- **The pane shows every task.** It starts with 50 open tasks; **Show more** adds 50 more.

### kit-cloud and kit-statusbar

- The install instructions now give the Claude Code version each command needs: 2.1.275 or later for
  `/plugin install … --marketplace` in a session, 2.1.292 or later for `claude plugin install … --marketplace` in a
  shell, and a two-step command for older versions.
- kit-cloud now states clearly that it uses the GitHub API through your `gh` login, and how to turn off automatic
  repository watching (`autoWatch`).

### Repository

- kit-cloud-pilot is pinned to an exact release (`v1.1.1`), so every install of this release gets the same code.
- CI uses a fixed Claude Code version on Windows, macOS and Linux, and installs every plugin from scratch on each.
  A separate job tests the newest Claude Code.
- The README lists what each plugin accesses over the network, and a new Feedback section and bug report form
  explain how to report problems.

## Repository: releases only

- This repository now holds releases only: one commit per release, with its notes here and on the Releases page.
  Pull requests are closed with a pointer to issues (see CONTRIBUTING.md); CI runs on every release. No plugin changed.

## kit-cloud 2.1.0

- The band (and `/cloud`) warns when this session owns live cloud tracks but no `cloud-pilot wait` runs for it (it
  ended, or was killed for low memory), with the number of unread events: they stay queued until a new wait takes
  them. Needs kit-cloud-pilot 1.1, which reports the waiters in its `state.json`; older versions show no warning.

## kit-todos 1.2.1, kit-statusbar 1.2.0

### kit-todos

- **Do it now** no longer sends a task whose `id` is outside letters, digits, `.`, `_` and `-` (64 at most) or whose
  text holds line breaks or invisible characters (control, zero-width, bidi): it drafts the whole prompt for you to read first, and
  such an id is quoted in the prompt. A todos file edited by someone else, or imported, could otherwise slip in
  instructions the card never showed. In the one-row-per-task list of a short terminal, a task wider than its row
  (cut with "…") is drafted the same way; band heights count wide characters (CJK, emoji) as two cells.
- Memories now come only from the current profile (`CLAUDE_CONFIG_DIR`, else `~/.claude`). The old behaviour (every
  `~/.claude-*` profile, newest wins) is the new `memoriesAllProfiles` option, off by default, so one account's
  memories never show in another account's session.

### kit-statusbar

- `surfaces: auto` asks once when the terminal already has a status line: keep only it, or show both. The answer is
  saved as `surfaces`.
- After `/reload-plugins` (no session start), `auto` no longer draws over a terminal status line before it has
  looked for one.
- The README and option help say plainly that the email and session title show by default and how to hide them for
  screen-sharing.

## kit-cloud 2.0.0

- KIT Hub moved out to its own project, [kit-cloud-pilot](https://github.com/KitTran1307/kit-cloud-pilot) (Claude Code CLI runs, tracks and answers its own
  cloud sessions). kit-cloud is now its band: it depends on kit-cloud-pilot, which installs with it, and finds it
  through `~/.claude/cloud-pilot/install.json`. Data folder `~/.claude/cloud-pilot`; settings `CLOUD_PILOT_*`
  (the `KIT_HUB_*` names still work).

## 1.1.0 (all three)

- Bands stack: with several plugins installed, each draws its part and hands the rest of the band, and the rows it
  leaves, to the plugins beneath. Before, only the top plugin's band showed.
- kit-cloud: `/cloud` table has a header and fits a 100-column terminal.
- README screenshots of the real plugins.

### kit-statusbar

- New default `surfaces: auto`: the band draws in the desktop app and in the CLI, where it steps aside only when
  a status line is already set up (user or project settings). `desktop` and `desktop+terminal` still work.

## 1.0.0

First public release of three mods that began as personal tools.

- **kit-cloud**: cloud-session band and `/cloud` commands, with KIT Hub bundled. New for the public release: `watch`
  (new `claude/*` branches tracked by themselves), `/cloud track|untrack|watch|unwatch|doctor`, notifications on
  macOS and Linux as well as Windows, merged-branch deletion made opt-in, signed-answer key made configurable.
- **kit-statusbar**: status bar for the desktop app; works with any Claude config folder, Node no longer required.
- **kit-todos**: to-do band and pane with `/todo`; the to-do file location is an option; a file that cannot be read is
  never overwritten.
