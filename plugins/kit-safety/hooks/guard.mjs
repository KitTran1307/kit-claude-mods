#!/usr/bin/env node
// kit-safety: one PreToolUse hook. Reads the tool call as JSON on stdin and prints a deny decision, or nothing (allow).
// Pure text analysis: it never runs the command, touches the network or writes any file.
// Rules (config.json holds the lists; the owner's own paths go in <claude config dir>/kit-safety.json, see README):
//   1 git commands that lose work     2 protected paths (any tool)     3 secret files read or printed
//   4 existing files under checks/    5 recursive delete of ~/.claude-acc<N>, home or root
//   6 dropping data (SQL DROP, wrangler d1/r2/kv delete) unless KIT_DATA_UNLOCK=1
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SHELLS = new Set(['Bash', 'PowerShell'])
const EDITORS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SKIP_KEYS = new Set(['content', 'new_string', 'old_string', 'new_source', 'edits', 'prompt', 'description', 'command', 'pattern'])

// ---- config -------------------------------------------------------------------------------------------------------
export function loadConfig(env = process.env, base = join(HERE, '..', 'config.json')) {
  const cfg = { protectedPaths: [], secretTools: [] }
  const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return {} } }
  // owner file: KIT_SAFETY_CONFIG, else the active Claude config dir, and always ~/.claude too (lists are merged, so any profile enforces it)
  const users = [env.KIT_SAFETY_CONFIG, env.CLAUDE_CONFIG_DIR && join(env.CLAUDE_CONFIG_DIR, 'kit-safety.json'), join(homedir(), '.claude', 'kit-safety.json')].filter(Boolean)
  for (const o of [read(base), ...[...new Set(users)].map(read)]) for (const k of Object.keys(cfg)) if (Array.isArray(o[k])) cfg[k].push(...o[k].filter((x) => typeof x === 'string'))
  return cfg
}

// ---- text helpers -------------------------------------------------------------------------------------------------
/** Lower case, forward slashes, no doubled slashes, /d/x and /mnt/d/x spelled d:/x, no trailing slash. */
export function norm(p) {
  let s = String(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
  s = s.replace(/(^|[^a-z0-9])\/(?:mnt\/)?([a-z])\//g, '$1$2:/')
  return s.length > 1 ? s.replace(/\/+$/, '') : s
}
const isAbsP = (p) => /^[a-zA-Z]:/.test(p) || p.startsWith('/')
/** Absolute path of p as seen from cwd: forward slashes, no . or .. parts, case kept (for the file system). */
export function absPath(cwd, p) {
  let s = String(p).replace(/\\/g, '/').replace(/^~(?=\/|$)/, homedir().replace(/\\/g, '/'))
  if (process.platform === 'win32') s = s.replace(/^\/(?:mnt\/)?([a-zA-Z])(?=\/|$)/, '$1:')
  if (!isAbsP(s)) s = String(cwd || '.').replace(/\\/g, '/') + '/' + s
  const head = /^(?:[a-zA-Z]:)?\/?/.exec(s)[0], stack = []
  for (const part of s.slice(head.length).split('/')) { if (!part || part === '.') continue; if (part === '..') stack.pop(); else stack.push(part) }
  return head + stack.join('/')
}
const base = (p) => { const n = norm(p); return n.slice(n.lastIndexOf('/') + 1) }
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const cmdName = (t) => basename(String(t)).replace(/\.(exe|cmd|bat|ps1|sh)$/i, '').toLowerCase()

/** Splits a command line into segments of tokens. Quotes group, a backslash is literal (Windows paths). Redirect targets are
 *  returned in seg.redir as {op, path}. Subshell and backtick text starts a new segment. */
export function parse(line) {
  const segs = []
  let toks = [], cur = '', has = false, q = '', redir = []
  const pushTok = () => { if (has) toks.push(cur); cur = ''; has = false }
  const pushSeg = () => { pushTok(); if (toks.length || redir.length) segs.push(finish(toks, redir)); toks = []; redir = [] }
  const docs = [] // delimiters of quoted heredocs opened on this line; their bodies are text, not commands
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === q) q = ''
      else if (q === '"' && c === '\\' && (line[i + 1] === '"')) { cur += '"'; i++ }
      else cur += c
      continue
    }
    if (c === "'" || c === '"') { q = c; has = true; continue }
    if (c === '<' && line[i + 1] === '<' && line[i + 2] === '<') { cur += '<<<'; has = true; i += 2; continue } // here-string: not a heredoc
    if (c === '<' && line[i + 1] === '<') {
      const m = /^(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|\\?([^\s;|&()<>]+))/.exec(line.slice(i + 2))
      if (m) {
        const k = cmdIndex(toks)
        // only a quoted delimiter on a command that just stores or prints its input: any other body may be run (bash <<'EOF', psql <<'EOF')
        if ((m[2] !== undefined || m[3] !== undefined) && k >= 0 && TEXT_SINKS.has(cmdName(toks[k]))) docs.push({ tab: !!m[1], end: m[2] ?? m[3] })
        pushTok(); i += 1 + m[0].length; continue
      }
    }
    // a redirect glued to a word (echo x>f, cat<f) starts its own token; a leading fd number stays with it
    if ((c === '>' || c === '<') && cur && !/^((\d+|&)[<>|]*|[<>|]+)$/.test(cur)) pushTok()
    if (c === '>' || c === '<') { cur += c; has = true; continue }
    if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '`' || c === '{' || c === '}') {
      if (c === '&' && (line[i - 1] === '>' || line[i + 1] === '>')) { cur += c; has = true; continue }
      if (c === '|' && line[i - 1] === '>') { cur += c; has = true; continue }
      pushSeg()
      if (c !== '\n') docs.length = 0 // text piped or chained after a heredoc may run the body (cat <<'EOF' | bash)
      if (c === '\n') while (docs.length) {
        const d = docs.shift()
        let p = i + 1
        while (p < line.length) {
          let e = line.indexOf('\n', p); if (e < 0) e = line.length
          const text = line.slice(p, e).replace(/\r$/, '')
          p = e + 1
          if ((d.tab ? text.replace(/^\t+/, '') : text) === d.end) break
        }
        i = Math.min(p, line.length) - 1
      }
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') { pushTok(); continue }
    cur += c; has = true
  }
  pushSeg()
  return segs
}
function finish(toks, redir) {
  const out = []
  for (let i = 0; i < toks.length; i++) {
    const m = /^(\d*|&)(>>?\|?|<)(.*)$/.exec(toks[i])
    if (!m) { out.push(toks[i]); continue }
    let path = m[3]
    if (!path && toks[i + 1] !== undefined) { path = toks[i + 1]; i++ }
    if (path) redir.push({ op: m[2], path })
  }
  const seg = { toks: out, redir }
  return seg
}

const TEXT_SINKS = new Set(['cat', 'git', 'tee', 'gh', 'wc', 'tr', 'sort', 'head', 'tail'])
const WRAP = new Set(['env', 'command', 'sudo', 'nohup', 'time', 'exec', 'builtin', 'nice', 'then', 'do', 'else', '!', 'if', 'while', 'until', 'xargs'])
const INNER = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd', 'eval'])
/** Index of the real command in a token list (after env assignments and wrappers), or -1. */
function cmdIndex(t) {
  let i = 0
  for (;;) {
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) i++
    if (i >= t.length) return -1
    const n = cmdName(t[i])
    if (n === 'kit-heavy') { const d = t.indexOf('--', i); return d >= 0 && d + 1 < t.length ? d + 1 : -1 }
    if (!WRAP.has(n)) return i
    i++
    while (i < t.length && /^-/.test(t[i])) i++
  }
}
const RUNNERS = new Set(['npx', 'bunx', 'pnpx'])
const PKG = new Set(['npm', 'pnpm', 'yarn', 'bun'])
/** The command behind a package runner (npx prisma ..., pnpm dlx wrangler ..., npm exec -- x ...) as tokens, or null. */
function runnerInner(name, args) {
  let rest = null
  if (RUNNERS.has(name)) rest = args
  else if (PKG.has(name)) { const k = args.findIndex((x) => !x.startsWith('-')); if (k >= 0 && ['dlx', 'exec', 'x'].includes(args[k])) rest = args.slice(k + 1) }
  if (!rest) return null
  let k = 0
  while (k < rest.length && (rest[k].startsWith('-') || rest[k] === '--')) k += /^(-p|--package|-c|--call)$/.test(rest[k]) ? 2 : 1
  return k < rest.length ? rest.slice(k) : null
}
/** All commands of a line as {name, args, redir}; strings given to bash -c / eval / cmd /c are parsed too. */
export function commands(line, depth = 0) {
  const out = []
  for (const seg of parse(line)) {
    let t = seg.toks
    const i = cmdIndex(t)
    if (i < 0) { if (seg.redir.length) out.push({ name: '', args: [], redir: seg.redir }); continue }
    const name = cmdName(t[i]), args = t.slice(i + 1)
    out.push({ name, args, redir: seg.redir, prog: t[i] })
    const run = runnerInner(name, args)
    if (run) out.push({ name: cmdName(run[0]), args: run.slice(1), redir: [] })
    if (INNER.has(name) && depth < 3) {
      // eval runs all of its arguments, the others take the text after a -c flag
      if (name === 'eval') out.push(...commands(args.slice(args[0] === '--' ? 1 : 0).join(' '), depth + 1))
      else for (let j = 0; j < args.length; j++) {
        if (/^-?\/?(c|command|lc|ec)$/i.test(args[j]) || /^-[a-z]*c$/.test(args[j])) out.push(...commands(args.slice(j + 1).join(' '), depth + 1))
      }
    }
  }
  return out
}

// ---- rules --------------------------------------------------------------------------------------------------------
const shortHas = (tok, letters, stop = '') => {
  if (!/^-[A-Za-z]+$/.test(tok)) return false
  for (const ch of tok.slice(1)) { if (letters.includes(ch)) return true; if (stop.includes(ch)) return false }
  return false
}

/** Index of the git subcommand: global options come first, and -C / -c / --git-dir ... take a value. */
function gitSubAt(args) {
  let i = 0
  const withVal = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])
  while (i < args.length && args[i].startsWith('-')) i += withVal.has(args[i]) ? 2 : 1
  return i
}
// options of git commit whose next token is text or a file name, never a flag
const COMMIT_VAL = /^(-m|-F|-C|-c|-t|--message|--file|--reuse-message|--reedit-message|--template|--author|--date|--cleanup|--trailer)$/

/** Rule 1. */
export function gitDeny({ name, args }) {
  if (name !== 'git') return ''
  const i = gitSubAt(args)
  const sub = (args[i] || '').toLowerCase(), rest = args.slice(i + 1), a = rest, has = (...x) => a.some((t) => x.includes(t))
  const mainName = /^(.*\/)?(main|master)$/
  if (sub === 'stash' && !['list', 'show'].includes((a[0] || '').toLowerCase())) return 'git stash'
  if (sub === 'reset' && has('--hard')) return 'git reset --hard'
  if (sub === 'clean' && !a.some((t) => t === '-n' || t === '--dry-run' || shortHas(t, 'n'))) return 'git clean'
  if (sub === 'checkout' && has('.', './')) return 'git checkout .'
  if (sub === 'restore' && has('.', './') && !(has('--staged', '-S') && !has('--worktree', '-W'))) return 'git restore .'
  if (sub === 'commit') {
    // a value flag swallows the next token even when that looks like a flag; a swallowed token swallows nothing
    const a = []
    for (let k = 0; k < rest.length; k++) { a.push(rest[k]); if (COMMIT_VAL.test(rest[k]) || /^-[A-Za-z]*[mFCct]$/.test(rest[k])) k++ }
    if (a.some((t) => t === '--all' || t.startsWith('--al') && '--all'.startsWith(t) || shortHas(t, 'a', 'mFCctS'))) return 'git commit -a'
    if (a.some((t) => t.length > 3 && t.startsWith('--am') && '--amend'.startsWith(t))) return 'git commit --amend'
  }
  if (sub === 'add' && a.some((t) => t === '--all' || t === '.' || t === './' || shortHas(t, 'A'))) return 'git add -A / .'
  if (sub === 'push') {
    const refs = a.filter((t) => !t.startsWith('-'))
    if (a.some((t) => t === '-f' || t === '--force' || t === '--mirror' || t.startsWith('--force-') || shortHas(t, 'f'))) return 'git push --force'
    if (refs.slice(1).some((t) => t.startsWith('+'))) return 'git push +refspec (force)'
    if ((has('--delete', '-d') && refs.some((t) => mainName.test(t))) || refs.some((t) => /^:(.*\/)?(main|master)$/.test(t))) return 'git push: delete main/master'
  }
  if (sub === 'branch') {
    const letters = a.filter((t) => /^-[A-Za-z]+$/.test(t)).join('').replace(/-/g, '')
    const del = letters.includes('d') || letters.includes('D') || a.includes('--delete')
    const force = letters.includes('D') || ((letters.includes('f') || a.includes('--force')) && del)
    if (del && force && a.some((t) => !t.startsWith('-') && mainName.test(t))) return 'git branch -D main/master'
  }
  return ''
}

const isProtectedPath = (text, cfg) => {
  const n = norm(text)
  return cfg.protectedPaths.find((p) => new RegExp('(^|[^a-z0-9_.-])' + esc(norm(p)) + '(?=$|[^a-z0-9_.-]|/)').test(n))
}

const secretFile = (p) => {
  const n = norm(p), b = base(p)
  if (/^\.env(rc)?($|[^a-z])/.test(b) && !/\.(example|sample|template|dist|defaults?)$/.test(b)) return true
  if (b === 'auth.json' || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(b)) return true
  if (/\.(pem|key|agekey|p12|pfx)$/.test(b) && !/(\.pub(\.|$))|(^|[._-])public\.(key|pem)$/.test(b)) return true
  if (/(^|[.-])(dec|decrypted|plain|plaintext|cleartext)\.[a-z]+$/.test(b)) return true
  return n.includes('/.ssh/') || n.endsWith('/.ssh') || n === '.ssh' || n.startsWith('.ssh/') || n.startsWith('~/.ssh') || n.includes('/sops/age/')
}

const PS_WRITERS = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content', 'clc', 'copy-item', 'cpi', 'new-item', 'ni', 'set-item', 'rename-item', 'rni'])
const DOTNET_WRITE = /IO\.File\]?::(Write|Append|Copy|Move|Delete|Replace|Create|Open(?!Read|Text))/i
const DELETERS = new Set(['rm', 'unlink', 'rmdir', 'del', 'erase', 'rd', 'remove-item', 'ri', 'rimraf'])
const MOVERS = new Set(['mv', 'move', 'move-item', 'mi', 'ren', 'rename'])
function deleteTargets(c) {
  const { name, args } = c
  const slash = !['rm', 'unlink', 'rimraf', 'find'].includes(name)
  const flags = args.filter((t) => t.startsWith('-') || (slash && /^\/[a-zA-Z?]$/.test(t)))
  const plain = args.filter((t) => !flags.includes(t))
  if (name === 'find') {
    if (!args.includes('-delete')) return null
    return { targets: args.slice(0, args.findIndex((t) => t.startsWith('-') || t === '(' || t === '!') < 0 ? args.length : args.findIndex((t) => t.startsWith('-') || t === '(' || t === '!')), recursive: true }
  }
  if (!DELETERS.has(name)) return null
  const low = flags.map((t) => t.toLowerCase())
  const recursive = name === 'rimraf' || flags.some((t) => t === '--recursive' || shortHas(t, 'rR')) || low.some((t) => t === '/s' || (t.startsWith('-rec')) || t === '-r')
  return { targets: plain, recursive }
}
const homeNorms = () => new Set([norm(homedir()), '~', '$home', '${home}', '%userprofile%', '/', 'c:', 'c:/', '/c', '/root'])
const isAccDir = (t) => { const n = norm(t).replace(/\/(\*|\.)$/, ''); return /^\.claude-acc[0-9*?]*$/.test(base(n)) }

const hasChecksDir = (p) => { const s = norm(p).split('/'); return s.includes('checks') && !s.includes('node_modules') }
const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
const isFile = (p) => { try { return existsSync(p) } catch { return false } }
/** True when p (as seen from cwd) is an existing thing under a checks/ dir, or a wildcard inside an existing checks/ dir. */
function inChecks(cwd, p) {
  const a = absPath(cwd, p), cut = a.lastIndexOf('/')
  if (/[*?[]/.test(a.slice(cut + 1))) return hasChecksDir(a.slice(0, cut)) && isDir(a.slice(0, cut))
  return hasChecksDir(a) && isFile(a)
}
const CD = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir'])
const nextCwd = (c, cwd) => {
  if (!CD.has(c.name)) return cwd
  const t = c.args.find((x) => !x.startsWith('-'))
  return t ? absPath(cwd, t) : homedir().replace(/\\/g, '/')
}
const unflag = (x) => x.replace(/^--?[\w-]+=/, '')

const DROP_SQL = /\b(drop\s+(database|table|schema|index|view)|truncate\b(?!\s*\())/i // TRUNCATE(x, n) is the number function
const DELETE_ALL = /\bdelete\s+from\s+[^\s;]+\s*(?=;|--|$)/i // DELETE FROM x with no WHERE, also before another statement
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ')
function dataDeny(c) {
  const t = [c.name, ...c.args].map((x) => x.toLowerCase())
  if (c.name === 'wrangler') {
    if (t.includes('d1') && t.includes('delete')) return 'wrangler d1 delete'
    if (t.includes('r2') && t.includes('delete')) return 'wrangler r2 delete'
    // kv key delete / kv bulk delete / kv namespace delete / kv:key delete: delete is the subcommand, not a key named delete
    const kv = t.findIndex((x) => /^kv(:[a-z]+)?$/.test(x))
    if (kv >= 0 && t.slice(kv + 1).filter((x) => !x.startsWith('-')).slice(0, 2).includes('delete')) return 'wrangler kv delete'
  }
  if (['psql', 'mysql', 'sqlite3', 'wrangler', 'mongosh', 'sqlcmd', 'turso', 'prisma', 'sqlite'].includes(c.name) && (DROP_SQL.test(noComments(c.args.join(' '))) || c.args.some((x) => DELETE_ALL.test(noComments(x))))) return 'SQL DROP / TRUNCATE / DELETE without WHERE'
  if (c.name === 'prisma' && (t.includes('reset') || t.includes('--force-reset') || t.includes('--accept-data-loss'))) return 'prisma reset / data-loss push'
  return ''
}

// Commands that only name a file (list, test, create, delete, move): never read its content.
const HARMLESS = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'echo', 'printf', 'touch', 'mkdir', 'rm', 'rmdir', 'del', 'erase', 'unlink', 'mv', 'move', 'ren', 'rename', 'chmod', 'chown',
  'icacls', 'wc', 'file', 'realpath', 'basename', 'dirname', 'cd', 'pushd', 'popd', 'pwd', 'which', 'where', 'find', 'test-path', 'get-childitem', 'gci', 'new-item', 'remove-item', 'ri', 'set-location', 'sl'])
const GIT_READS = new Set(['show', 'diff', 'log', 'blame', 'annotate', 'grep', 'cat-file', 'archive', 'difftool', 'format-patch', 'whatchanged', 'apply'])
const INTERPRETERS = new Set(['python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'lua', 'pwsh', 'powershell', 'cmd', 'awk', 'gawk', 'sed'])
const pieces = (x) => x.split(/[\s'"`(),;=<>:@]+/).filter(Boolean)
/** The secret file a command reads or prints, or ''. Allowlisted tools (sops, wrangler, ssh, ...) and name-only commands are exempt. */
function secretRead(c, cfg, prevOf) {
  if (cfg.secretTools.includes(c.name)) return ''
  const hit = (list) => list.find(secretFile) || ''
  const fromRedir = hit(c.redir.filter((r) => r.op === '<').map((r) => r.path))
  if (fromRedir) return fromRedir
  if (HARMLESS.has(c.name)) return ''
  if (c.name === 'git' && !GIT_READS.has((c.args[gitSubAt(c.args)] || '').toLowerCase())) return ''
  const args = c.args.filter((x, i) => !/^--?env-?file$/i.test(c.args[i - 1] || '') && !/^--?env-?file=/i.test(x))
  // git show HEAD:.env and git show :.env name the file after the last colon
  const direct = hit(args.flatMap((x) => { const u = unflag(x).replace(/^@/, ''); return c.name === 'git' && u.includes(':') ? [u, u.slice(u.lastIndexOf(':') + 1)] : [u] }))
  if (direct) return direct
  if (INTERPRETERS.has(c.name) || /^python[\d.]+$/.test(c.name)) return hit(args.flatMap(pieces))
  return ''
}

// ---- decision -----------------------------------------------------------------------------------------------------
/** input = the hook's JSON. Returns a reason string to deny, or '' to allow. */
export function evaluate(input, cfg = loadConfig(), env = process.env) {
  const tool = String(input.tool_name || ''), ti = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}, cwd = String(input.cwd || '')
  const shell = SHELLS.has(tool)
  const unlock = env.KIT_CHECKS_UNLOCK === '1', dataUnlock = env.KIT_DATA_UNLOCK === '1'
  const protectedAt = (dir, p) => isProtectedPath(absPath(dir, p), cfg) || isProtectedPath(p, cfg)
  const PROT = (hit) => 'kit-safety: ' + hit + ' is a protected path; no tool may touch it'

  // gather path-like strings
  const paths = []
  const walk = (v, k) => {
    if (typeof v === 'string') { if (!SKIP_KEYS.has(k) || (k === 'pattern' && tool === 'Glob')) paths.push(v) }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, k))
    else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk)
  }
  if (!shell) walk(ti, '')
  const cmdLine = shell ? String(ti.command || '') : ''
  const cmds = shell ? commands(cmdLine) : []

  // 2 protected paths: the text, every path argument resolved from the directory it runs in (cd is followed), and the cwd
  const hit = isProtectedPath(cmdLine, cfg) || paths.map((p) => isProtectedPath(p, cfg) ? isProtectedPath(p, cfg) : protectedAt(cwd, p) ? p : '').find(Boolean) || (cwd && isProtectedPath(cwd, cfg))
  if (hit) return PROT(hit)
  let at = cwd
  for (const c of cmds) {
    at = nextCwd(c, at)
    const bad = [c.prog, ...c.args.map(unflag), ...c.redir.map((r) => r.path)].filter(Boolean).find((p) => protectedAt(at, p))
    if (bad) return PROT(bad)
    if (at !== cwd && isProtectedPath(at, cfg)) return PROT(at)
  }

  if (!shell) {
    // 3 secrets read by a non-shell tool
    if (!EDITORS.has(tool)) { const p = paths.find(secretFile); if (p) return 'kit-safety: ' + p + ' is a secret file; use the tool that reads it (sops, wrangler, ...), never print it' }
    // 4 checks/
    if (EDITORS.has(tool) && !unlock) {
      const p = String(ti.file_path || ti.notebook_path || '')
      if (p && inChecks(cwd, p)) return 'kit-safety: protected check (' + p + '): change it only as its own commit with a reason, then set KIT_CHECKS_UNLOCK=1'
    }
    return ''
  }

  at = cwd
  for (const c of cmds) {
    at = nextCwd(c, at)
    const g = gitDeny(c)
    if (g) return 'kit-safety: ' + g + ' is not allowed (owner rule: shared repos lose work)'
    // 3 secrets
    const sec = secretRead(c, cfg)
    if (sec) return 'kit-safety: ' + sec + ' is a secret file; use the tool that reads it (sops, wrangler, ...), never print it'
    // 5 recursive delete of account folders / home / root
    const d = deleteTargets(c)
    if (d && d.recursive) {
      const bad = d.targets.find((t) => isAccDir(t) || homeNorms().has(norm(t).replace(/\/(\*|\.)$/, '')))
      if (bad) return 'kit-safety: recursive delete of ' + bad + ' is not allowed (account folder, home or root)'
    }
    // 4 checks/
    if (!unlock) {
      const targets = []
      if (DELETERS.has(c.name) || MOVERS.has(c.name)) targets.push(...c.args.filter((t) => !/^-/.test(t)))
      else if (c.name === 'git' && /^(rm|mv)$/.test(c.args.find((t) => !t.startsWith('-')) || '')) targets.push(...c.args.filter((t) => !t.startsWith('-')).slice(1))
      else if (c.name === 'truncate') targets.push(...c.args.filter((t) => !t.startsWith('-')))
      else if (c.name === 'copy-item' || c.name === 'cpi') targets.push(...c.args.map((t) => t.replace(/^-[A-Za-z]+:/, '')).filter((t) => !t.startsWith('-')).slice(-1)) // the destination; the source is only read
      else if (PS_WRITERS.has(c.name)) targets.push(...c.args.map((t) => t.replace(/^-[A-Za-z]+:/, '')).filter((t) => !t.startsWith('-')))
      else if (c.name === 'dd') targets.push(...c.args.filter((t) => /^of=/.test(t)).map((t) => t.slice(3)))
      else if (c.name === 'install') targets.push(...c.args.filter((t) => !t.startsWith('-')).slice(-1))
      else if (c.name === 'perl' && c.args.some((t) => /^-[A-Za-z]*i/.test(t))) targets.push(...c.args.filter((t) => !t.startsWith('-')))
      else if (c.name === 'sed' && c.args.some((t) => t === '--in-place' || shortHas(t, 'i'))) targets.push(...c.args.filter((t) => !t.startsWith('-')))
      else if (['cp', 'copy', 'tee'].includes(c.name)) { const pl = c.args.filter((t) => !t.startsWith('-')); targets.push(...(c.name === 'tee' ? pl : pl.slice(-1))) }
      targets.push(...c.redir.filter((r) => r.op !== '<').map((r) => r.path))
      // .NET file writers: look at every word of the line
      if (DOTNET_WRITE.test(cmdLine)) targets.push(...cmdLine.split(/[\s'"(),;]+/))
      let t = targets.find((x) => inChecks(at, x))
      // a recursive delete of a folder that holds a checks/ dir (rm -rf ., rm -rf ..)
      if (!t && d && d.recursive) t = d.targets.find((x) => isDir(absPath(at, x) + '/checks'))
      if (t) return 'kit-safety: protected check (' + t + '): change it only as its own commit with a reason, then set KIT_CHECKS_UNLOCK=1'
    }
    // 6 data
    if (!dataUnlock) { const x = dataDeny(c); if (x) return 'kit-safety: ' + x + ' drops data; ask the owner first (KIT_DATA_UNLOCK=1 to allow)' }
  }
  return ''
}

// ---- entry --------------------------------------------------------------------------------------------------------
async function main() {
  let raw = ''
  for await (const ch of process.stdin) raw += ch
  let reason = ''
  try { reason = evaluate(JSON.parse(raw || '{}')) } catch (e) { process.stderr.write('kit-safety: guard error, allowing: ' + (e && e.message) + '\n') }
  if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
