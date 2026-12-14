# Safety Net

One small PreToolUse hook (`hooks/guard.mjs`, no dependencies, Node 18+) that **denies** the few actions that lose work or leak secrets.
It reads the tool call as text and never runs anything. A deny shows Claude the reason, so it can pick another way.

```
/plugin install kit-safety --marketplace KitTran1307/kit-claude-mods
```

## What it denies

| # | Rule | Examples |
| --- | --- | --- |
| 1 | Git commands that lose work | `git stash` (not `stash list` / `stash show`), `reset --hard`, `clean` (not `-n`), `checkout .`, `restore .`, `commit -a` / `--all` / `--amend`, `add -A` / `--all` / `.`, `push --force` / `-f` / `--force-with-lease` / `+branch`, `branch -D main`, `push --delete main` |
| 2 | Any tool touching a protected folder | every path in `protectedPaths` (below), also when it is the working folder |
| 3 | Reading or printing secret files | `.env*` (not `.env.example`), `auth.json`, `*.pem`, `*.key`, `*.agekey`, `id_rsa`, `~/.ssh`, SOPS plaintext (`*.dec.yaml`); by the Read/Grep/Glob tools, or in a shell by any command that gets such a file as an argument (`cat`, `cp`, `curl`, `tar`, `git show`, `python -c "open('.env')"`...). Commands that only name a file (`ls`, `rm`, `test`, `git add`, `--env-file .env`) and tools in `secretTools` (sops, wrangler, gh, ssh...) are not blocked |
| 4 | Changing an **existing** file under a `checks/` folder (edit, write, rm, mv, sed -i, redirect) | the protected core tests and smoke. New files are fine. Set `KIT_CHECKS_UNLOCK=1` for a deliberate change, then commit it on its own with the reason |
| 5 | Recursive delete of `~/.claude-acc<N>`, the home folder or the filesystem root | `rm -rf ~/.claude-acc2`, `Remove-Item -Recurse`, `rd /s`, `find -delete` |
| 6 | Dropping data | SQL `DROP DATABASE/TABLE`, `TRUNCATE TABLE`, `wrangler d1/r2/kv` delete (including `kv key delete`, `kv bulk delete`), `prisma migrate reset`. `KIT_DATA_UNLOCK=1` allows it |

Commands are split into segments; `env`, `sudo`, `time`, `kit-heavy run --`, `bash -c "..."`, `eval` and `git -C dir` are looked through.
Text inside quotes (a commit message, an `echo`) is data, not a command, and so is the body of a quoted heredoc (`cat <<'EOF'`, `git commit -F - <<'EOF'`); the body of a heredoc given to a shell or an interpreter is still checked.

## What it does not cover

It is a text check, not a sandbox. Rule 4 knows the usual writers (redirects including `>|` and `&>`, `tee`, `cp`, `mv`, `rm`, `sed -i`, `dd of=`, `install`, `perl -pi`, PowerShell `Set-Content` / `Add-Content` / `Out-File` / `Clear-Content` / `Copy-Item`, .NET `File` writers); a script that writes a file by itself (`node -e`, `python -c`), a heredoc with an unquoted delimiter that holds a command, SQL fed through a heredoc and variables that hold a path are not followed. It stops mistakes, not a determined attempt.

## Config

`config.json` in the plugin holds the defaults (`secretTools`). Your own lists go in
`<claude config dir>/kit-safety.json`, `~/.claude/kit-safety.json` or the file named by `KIT_SAFETY_CONFIG` (all that exist are merged with the defaults):

```json
{ "protectedPaths": ["/work/client-a", "C:/keys"], "secretTools": ["my-vault-cli"] }
```

## What it does not cover

It reads text, so it cannot see through a script that does the deleting itself (`./clean.sh`, `python -c ...`), a variable used as
the command name, a glob that expands to a secret file (`cat .e*`), or `$(...)` that builds a file name. Treat it as a seat belt. Failing safe on a crash is not
possible for a hook: if the guard itself throws, the call is allowed and a line goes to stderr.

## Removed in 2.0

The 1.x snapshot vault, `/safety restore`, the confirmation band and the secret masking were dropped; git history and the deny rules above replace them.

## Development

```
node --test checks/guard.test.mjs      # from the repository root
claude plugin validate plugins/kit-safety
```
