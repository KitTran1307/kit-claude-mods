# Security

## What each plugin touches

| Plugin | Reads | Writes | Runs | Network |
| --- | --- | --- | --- | --- |
| kit-todos | your to-do file, the `MEMORY.md` index of the current Claude config folder (every profile only with `memoriesAllProfiles`) | your to-do file (only when you add or finish a task), the day you pressed Hide today in Claude Code's plugin store | nothing | none |
| quota-coach | this session's usage figures, today's session transcripts and their subagents' (reply time, model, token counts, reply and session ids and the session title, only for `/quota report`), Claude Code's `language` setting, the environment variables `CLAUDE_CONFIG_DIR`, `HOME` and `USERPROFILE` (to find the transcripts), whether your prompt is empty (never its text) | its own per-day totals and one window marker in Claude Code's plugin store (14 days) | nothing | none |
| kit-turn | the session's tool calls and results (file names, test output), read-only `git` (status, diff, log, rev-parse, rev-list, remote) of the current folder | nothing (its Push now button only fills the prompt; you send it) | read-only `git` | none |
| kit-agents | the session's live subagent list (names, models, state) | nothing | nothing | none |
| kit-notify | events Claude Code reports (turn finished and its first answer line, permission prompts, questions, whether the session works, waits or is idle), the text of the prompt box (to see whether you are typing, and to queue it on request; queued prompts are shown to you only), Claude Code's `language` setting | nothing on disk (the queue and the welcome-back card live in the session's memory) | the system's own sound player on its bundled sound file: `powershell` (Windows) or `paplay`, `aplay`, `canberra-gtk-play` (Linux); `uname -sr` once on an older Claude Code | none |
| kit-cloud | cloud-pilot's `state.json` and `install.json` | nothing directly | `git` (repo root, origin), the `cloud-pilot` CLI | the hub calls the GitHub API through `gh` |
| kit-graphite | Claude Code's `language` setting, its own on/off choice | that choice (only on `/graphite on` and `off`) | `claude --version` (doctor only) | none |
| kit-status | the session's events and its last reply (to see whether it ends on a question), in memory | nothing stored; it changes the session's name (a dot at its start) through the app's own session tools | nothing | none |
| kit-safety | each tool call (command text or file path), in memory, to allow or deny it; `kit-safety.json` in your Claude config folder if you made one, and whether a file it is asked about exists | nothing | none | none |

The GitHub side (tokens, the one possible write: deleting a merged `claude/*` branch when you opt in) belongs to
[kit-cloud-pilot](https://github.com/KitTran1307/kit-cloud-pilot); see its SECURITY.md.

Text that comes from GitHub (PR titles, comments, questions) is treated as data: shown, never executed, invisible
characters stripped, only `https://` links drawn.

## Reporting a problem

Please open a [private security advisory](https://github.com/KitTran1307/kit-claude-mods/security/advisories/new)
rather than a public issue. Include the plugin, your OS and Claude Code version, and the steps to reproduce.
