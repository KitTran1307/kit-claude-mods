# Safety Net

A small guard that **denies** the few actions that lose work or leak secrets. It reads each tool call as text, before it runs, and never
runs anything itself. A deny tells Claude the reason and a safer way, so it carries on by another route.

```
/plugin install kit-safety --marketplace KitTran1307/kit-claude-mods
```

Needs Claude Code 2.1.287 or later, and nothing else (no Node, no Git Bash). It works the same on Windows, macOS and Linux. There is
nothing to set up.

## What it denies

| # | Rule | Examples |
| --- | --- | --- |
| 1 | Git commands that lose work | `git stash` (not `stash list` / `stash show`), `reset --hard`, `clean` (not `-n`), `checkout .` / `-f`, `switch --discard-changes`, `restore .`, `commit -a` / `--all` / `--amend`, `add -A` / `--all` / `.` (not `-n`), `push --force` / `-f` / `--force-with-lease` / `+branch`, `branch -D main`, `push --delete main` |
| 2 | Any tool touching a protected folder | every path in `protectedPaths` (below), also when it is the working folder. Empty until you add one |
| 3 | Reading or printing secret files | `.env*` (not `.env.example`), `auth.json`, `*.pem` (not certificates and public keys), `*.key`, `*.agekey`, `id_rsa`, `~/.ssh`, decrypted files (`secrets.dec.yaml`); by a tool that names the file, or in a shell by a command that gets it as an argument (`cat .env`, `cp .env x`, `curl -d @.env`, `git show HEAD:.env`, `python -c "open('.env')"`...). Commands that only name or load a file (`ls`, `rm`, `git add`, `source .env`, `cp .env.example .env`, `--env-file .env`) or leave it out (`--exclude .env`, `zip -x .env`) and the tools in `secretTools` (sops, wrangler, gh, ssh...) are not blocked |
| 4 | Changing an **existing** file in a folder you listed in `protectedDirs` | edit, write, `rm`, `mv`, `sed -i`, a redirect. New files are fine. Off until you list a folder name |
| 5 | Recursive delete of Claude's own folder, the home folder or the root of a disk | `rm -rf ~/.claude` (also `~/.claude-work` and the folder in `CLAUDE_CONFIG_DIR`), `rm -rf ~`, `rm -rf /*`, `Remove-Item -Recurse`, `rd /s`, `find ~ -delete` (not when a name narrows it: `find ~ -name .DS_Store -delete`). A project's own `.claude` folder and folders deeper inside are fine |
| 6 | Dropping data | SQL `DROP DATABASE/TABLE`, `TRUNCATE TABLE`, `DELETE FROM x` with no `WHERE`, `wrangler d1/r2/kv` delete, `prisma migrate reset` |

The rules hold for Bash, PowerShell and Monitor commands, in the main session and in subagents. A command is split into its parts;
`env`, `sudo`, `time`, `timeout`, `xargs`, `find -exec`, `bash -c "..."`, `cmd /c "..."` (`cmd //c` in Git Bash), `eval`, `Invoke-Expression`, `docker exec` with a database client, `npx` and `pnpm prisma`, `$(...)`, `git -C dir` and a PowerShell assignment
(`$r = git ...`) are looked through. Comments and text inside quotes (a commit message, an `echo`) are not commands, and neither is a
heredoc that is only stored or printed (`cat <<'EOF'`, `git commit -F - <<'EOF'`). A heredoc given to a shell is still checked; in one given
to Python, Node or another interpreter, only the secret files it names in quotes are.

## Options

None are needed. To add your own folders and tools, make a `kit-safety.json` in your Claude folder (`~/.claude/kit-safety.json`; the
folder in `CLAUDE_CONFIG_DIR` and the file named by `KIT_SAFETY_CONFIG` are read too, and all lists are merged). A change counts from
the next tool call.

```json
{
  "protectedPaths": ["~/clients/a", "C:/keys"],
  "protectedDirs": ["checks"],
  "secretTools": ["my-vault-cli"],
  "wrappers": ["my-queue"]
}
```

| List | What it does |
| --- | --- |
| `protectedPaths` | folders no tool may touch (rule 2) |
| `protectedDirs` | folder names, at any depth, whose existing files may not be changed (rule 4), such as a folder of tests Claude should not rewrite |
| `secretTools` | more commands that may read a secret file because they do not print it |
| `wrappers` | your own commands that run what follows `--` (`my-queue run -- git status`), so the command behind them is checked |

If the file cannot be read, a short line names it once per session; the other rules still hold.

Two switches let a deliberate change through: `KIT_CHECKS_UNLOCK=1` (rule 4) and `KIT_DATA_UNLOCK=1` (rule 6). Set them in the
environment before Claude Code starts: written in front of a command (`KIT_DATA_UNLOCK=1 wrangler ...`) they change nothing.

## What it does not cover

It is a seat belt, not a sandbox: it stops mistakes, not a determined attempt. It cannot see into a script that does the work itself
(`./clean.sh`, `python -c ...` that deletes), a variable that holds a command or a path, a glob that expands to a secret file
(`cat .e*`), a file name built by `$(...)`, SQL fed through a heredoc, or an MCP tool that runs commands. If the guard itself fails, the
call goes ahead.

## Removed in 2.0

The 1.x snapshot vault, `/safety restore`, the confirmation band and the secret masking were dropped; git history and the deny rules above replace them.

## Development

```
node --test checks/guard.test.mjs           # the rules, from the repository root
claude plugin test plugins/kit-safety       # the plugin inside Claude Code
claude plugin validate plugins/kit-safety
```
