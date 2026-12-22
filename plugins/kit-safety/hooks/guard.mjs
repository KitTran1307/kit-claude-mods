// Safety Net's rules: pure text analysis of one tool call. It never runs the command, and it holds no Node and no Claude Code
// call: register.ts hands in the outside world as sys, so the same code runs in Claude Code and under node --test.
//   1 git commands that lose work     2 protected paths (any tool)     3 secret files read or printed
//   4 existing files in protectedDirs     5 recursive delete of Claude's own folder, home or root
//   6 dropping data (SQL DROP, wrangler d1/r2/kv delete) unless KIT_DATA_UNLOCK=1

const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor'])
const EDITORS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SKIP_KEYS = new Set(['content', 'new_string', 'old_string', 'new_source', 'edits', 'prompt', 'description', 'command', 'pattern'])
// fields that name a file; any other text (a question, a message, a search) may mention a secret file freely
const FILE_KEYS = new Set(['file_path', 'notebook_path', 'path', 'paths', 'glob', 'file', 'files', 'filename', 'uri'])
// tools that read a secret file without printing it
const SECRET_TOOLS = ['sops', 'age', 'age-keygen', 'wrangler', 'gh', 'ssh', 'ssh-add', 'ssh-keygen', 'scp']

// ---- config -------------------------------------------------------------------------------------------------------
const LISTS = ['protectedPaths', 'protectedDirs', 'secretTools', 'wrappers']
const LONE_ESCAPES = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\b': '\\b', '\f': '\\f' }
/** The lists in a kit-safety.json, or null when it cannot be read. Forgives a BOM, trailing commas, single backslashes in
 *  Windows paths and a plain string in place of a list. */
export function parseConfig(text) {
  const src = text.replace(/^\uFEFF/, '')
  let o
  try { o = JSON.parse(src) } catch {
    const fixed = src.replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g, (m) => m === ',' ? '' : m.replace(/\\([\s\S])/g, (x, c) => '\\"/'.includes(c) ? x : '\\\\' + c))
    try { o = JSON.parse(fixed) } catch { return null }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const out = {}
  for (const k of LISTS) {
    const v = typeof o[k] === 'string' ? [o[k]] : o[k] ?? []
    if (!Array.isArray(v)) return null
    // a path never holds a control character: "D:\new" was read as D:, a line break, ew
    out[k] = v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.replace(/[\n\t\r\b\f]/g, (c) => LONE_ESCAPES[c]))
  }
  return out
}
/** Every kit-safety.json that exists, merged. read(path) resolves to the text, or undefined for a missing file; broken names the unreadable ones. */
export async function loadConfig({ env, home, read }) {
  const cfg = { protectedPaths: [], protectedDirs: [], secretTools: [...SECRET_TOOLS], wrappers: [], broken: [] }
  const files = [env.KIT_SAFETY_CONFIG, env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR + '/kit-safety.json', home && home + '/.claude/kit-safety.json']
  const texts = await Promise.all([...new Set(files.filter(Boolean))].map(async (f) => [f, await read(expandHome(f, home))]))
  for (const [f, text] of texts) {
    if (text === undefined) continue
    const own = parseConfig(text)
    if (!own) { cfg.broken.push(f); continue }
    for (const k of LISTS) cfg[k].push(...own[k])
  }
  cfg.protectedPaths.push(...cfg.protectedPaths.map((p) => expandHome(p, home)).filter((p) => !cfg.protectedPaths.includes(p)))
  return cfg
}

// ---- text helpers -------------------------------------------------------------------------------------------------
/** Lower case, forward slashes, no doubled slashes, /d/x and /mnt/d/x spelled d:/x, no trailing slash. */
export function norm(p) {
  let s = String(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
  s = s.replace(/(^|[^a-z0-9])\/(?:mnt\/)?([a-z])\//g, '$1$2:/')
  return s.length > 1 ? s.replace(/\/+$/, '') : s
}
const expandHome = (p, home) => home ? String(p).replace(/^(~|\$HOME|\$\{HOME\}|\$env:HOME|\$env:USERPROFILE|%USERPROFILE%)(?=[\\/]|$)/i, () => home) : String(p)
const isAbsP = (p) => /^[a-zA-Z]:/.test(p) || p.startsWith('/')
/** Absolute path of p as seen from cwd: forward slashes, no . or .. parts, case kept (for the file system). */
export function absPath(cwd, p, home = '') {
  let s = expandHome(p, home).replace(/\\/g, '/')
  if (/^[a-zA-Z]:/.test(home || cwd)) s = s.replace(/^\/(?:mnt\/)?([a-zA-Z])(?=\/|$)/, '$1:')
  if (!isAbsP(s)) s = String(cwd || '.').replace(/\\/g, '/') + '/' + s
  const head = /^(?:[a-zA-Z]:)?\/?/.exec(s)[0], stack = []
  for (const part of s.slice(head.length).split('/')) { if (!part || part === '.') continue; if (part === '..') stack.pop(); else stack.push(part) }
  return head + stack.join('/')
}
const base = (p) => { const n = norm(p); return n.slice(n.lastIndexOf('/') + 1) }
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const cmdName = (t) => String(t).replace(/^.*[\\/](?=.)/, '').replace(/\.(exe|cmd|bat|ps1|sh)$/i, '').toLowerCase()

// ---- shell text ---------------------------------------------------------------------------------------------------
const OPEN = { scope: 1 }, CLOSE = { scope: -1 } // a subshell: a cd inside it ends with it
/** Splits a command line into segments of tokens. Quotes group, comments go, a backslash before a letter is literal (Windows
 *  paths). Redirect targets are returned in seg.redir as {op, path}; the commands in $(...) become segments of their own. */
export const parse = (line, opt = {}) => scan(line, 0, opt, false).segs

/** The text from i up to the closing double quote (or the end, for a heredoc body), with the commands it substitutes. */
function doubleQuoted(line, i, opt, isBody) {
  const segs = []
  let text = ''
  for (; i < line.length; i++) {
    const c = line[i], n = line[i + 1]
    if (c === '"' && !isBody) break
    if (opt.ps && c === '`' && n !== undefined) { text += n; i++; continue }
    if (!opt.ps && !opt.cmd && c === '\\' && n !== undefined && '"\\$`\n'.includes(n)) { text += n === '\n' ? '' : n === '\\' ? '\\\\' : n; i++; continue }
    if (c === '$' && n === '(') {
      const sub = scan(line, i + 2, opt, true)
      segs.push(...sub.segs); text += line.slice(i, sub.i + 1); i = sub.i; continue
    }
    if (!opt.ps && c === '`') {
      const end = line.indexOf('`', i + 1)
      if (end > 0) { segs.push(OPEN, ...parse(line.slice(i + 1, end), opt), CLOSE); text += line.slice(i, end + 1); i = end; continue }
    }
    text += c
  }
  return { text, segs, i }
}

/** parse() from start; nested stops at the ) that closes a $( and returns its index in i. */
function scan(line, start, opt, nested) {
  const { ps = false, cmd = false } = opt // cmd: only " quotes, ^ escapes, no # comments
  const segs = nested && !ps ? [OPEN] : []
  let toks = [], cur = '', has = false, redir = [], depth = 0, i = start
  const pushTok = () => { if (has) toks.push(cur); cur = ''; has = false }
  const pushSeg = () => { pushTok(); if (toks.length || redir.length) segs.push(finish(ps ? pastAssignment(toks) : toks, redir)); toks = []; redir = [] }
  const docs = [] // heredocs opened on this line; their bodies start at the next one
  const done = () => { pushSeg(); if (nested && !ps) segs.push(CLOSE); return { segs, i } }
  for (; i < line.length; i++) {
    const c = line[i], n = line[i + 1]
    if (c === "'" && !cmd) {
      let end = i + 1
      const ansi = !ps && cur.endsWith('$') // $'it\'s'
      while (end < line.length && line[end] !== "'") end += ansi && line[end] === '\\' ? 2 : 1
      cur += line.slice(i + 1, end); has = true; i = end; continue
    }
    if (c === '"') { const d = doubleQuoted(line, i + 1, opt); cur += d.text; has = true; segs.push(...d.segs); i = d.i; continue }
    if (ps && c === '@' && !has && /^@['"][ \t]*\r?\n/.test(line.slice(i, i + 80))) { // here-string: ends at a line that starts with '@ or "@
      const at = line.indexOf('\n' + n + '@', i), end = at < 0 ? line.length : at
      const body = line.slice(line.indexOf('\n', i) + 1, end)
      if (n === '"') segs.push(...doubleQuoted(body, 0, opt, true).segs)
      cur += body; has = true; i = end + 2; continue
    }
    if (c === (ps ? '`' : cmd ? '^' : '\\') && n !== undefined) {
      if (n === '\n') { i++; continue }
      if (n === '\r' && line[i + 2] === '\n') { i += 2; continue }
      if (ps || cmd) { cur += n; has = true; i++; continue }
      if (/[\s;&|()<>"'`$#\\]/.test(n)) { cur += n === '\\' ? '\\\\' : n; has = true; i++; continue }
    }
    if (c === '#' && !cmd && !has && (i === start || /[\s;|&()]/.test(line[i - 1]))) { const end = line.indexOf('\n', i); i = (end < 0 ? line.length : end) - 1; continue }
    if (ps && c === '<' && n === '#') { const end = line.indexOf('#>', i); i = end < 0 ? line.length : end + 1; continue }
    if (c === '$' && n === '(') {
      const sub = scan(line, i + 2, opt, true)
      segs.push(...sub.segs); cur += line.slice(i, sub.i + 1); has = true; i = sub.i; continue
    }
    if (c === '$' && n === '{') { const m = /^\$\{[^}`'"(\n]*\}/.exec(line.slice(i, i + 200)); if (m) { cur += m[0]; has = true; i += m[0].length - 1; continue } }
    if (c === '{' && n === '}') { cur += '{}'; has = true; i++; continue } // the file of find -exec and xargs
    if (!ps && c === '<' && n === '<' && line[i + 2] === '<') { cur += '<<<'; has = true; i += 2; continue } // here-string: not a heredoc
    if (!ps && c === '<' && n === '<') {
      const m = /^(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|\\?([^\s;|&()<>]+))/.exec(line.slice(i + 2, i + 200))
      if (m) {
        docs.push({ tab: !!m[1], end: m[2] ?? m[3] ?? m[4], isQuoted: m[4] === undefined || m[0].includes('\\'), kind: stdinOf(toks, opt.wrappers) })
        pushTok(); i += 1 + m[0].length; continue
      }
    }
    // a redirect glued to a word (echo x>f, cat<f) starts its own token; a leading fd number stays with it
    if ((c === '>' || c === '<') && cur && !/^((\d+|&)[<>|]*|[<>|]+)$/.test(cur)) pushTok()
    if (c === '>' || c === '<') { cur += c; has = true; continue }
    if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '`' || c === '{' || c === '}') {
      if (c === '&' && (line[i - 1] === '>' || n === '>')) { cur += c; has = true; continue }
      if (c === '|' && line[i - 1] === '>') { cur += c; has = true; continue }
      pushSeg()
      if (c === ')' && nested && depth === 0) return done()
      if (c === '(') depth++
      if (c === ')') depth--
      if (!ps && c === '(') segs.push(OPEN)
      if (!ps && c === ')') segs.push(CLOSE)
      if (c !== '\n') { for (const d of docs) { d.next ??= segs.length; d.last = segs.length } continue }
      // text goes on to the commands after it on the line (cat <<'EOF' | bash); an open end (cat <<'EOF' |) goes on to an unknown one
      for (const d of docs) if (d.kind === 'text' && d.next !== undefined) {
        const kinds = segs.slice(d.next).filter((s) => s.toks).map((s) => stdinOf(s.toks, opt.wrappers))
        d.kind = d.last === segs.length || kinds.includes('shell') ? 'shell' : kinds.includes('code') ? 'code' : 'text'
      }
      let p = i + 1
      for (const d of docs.splice(0)) {
        const from = p
        let to = line.length
        while (p < line.length) {
          let e = line.indexOf('\n', p); if (e < 0) e = line.length
          const raw = line.slice(p, e).replace(/\r$/, ''), text = d.tab ? raw.replace(/^\t+/, '') : raw
          if (text === d.end) { to = p; p = e + 1; break }
          if (nested && text.startsWith(d.end + ')')) { to = p; p = e - (text.length - d.end.length); break }
          p = e + 1
        }
        const body = line.slice(from, to)
        if (d.kind === 'shell') segs.push(...parse(body, opt))
        else if (!d.isQuoted) segs.push(...doubleQuoted(body, 0, opt, true).segs)
        if (d.kind === 'code') segs.push({ code: body })
        i = Math.min(p, line.length) - 1
      }
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') { pushTok(); continue }
    cur += c; has = true
  }
  return done()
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

/** The words after a PowerShell assignment: $r = git ..., $a, $b = ..., [string]$env:X += ..., $x=git ... */
function pastAssignment(toks) {
  let t = toks
  for (;;) {
    let i = 0
    while (i < t.length && /^(\[[^=]*\]|,?(\[[^=]*\])?\$[^=]*|,)$/.test(t[i])) i++
    const m = i < t.length && (i ? /^(?:,?(?:\[[^=]*\])?\$[^=]*|[-+*/%?]*)=([^]*)$/ : /^(?:\[[^=]*\])?\$[^=]*=([^]*)$/).exec(t[i])
    if (!m) return t
    t = m[1] ? [m[1], ...t.slice(i + 1)] : t.slice(i + 1)
  }
}

const TEXT_SINKS = new Set(['cat', 'git', 'tee', 'gh', 'wc', 'tr', 'sort', 'head', 'tail', 'sed', 'awk', 'gawk', 'psql', 'mysql', 'mariadb', 'sqlite3', 'sqlcmd', 'duckdb'])
// commands that start the program named in their words (uv run python -, docker exec -i app node -)
const CARRIERS = new Set(['uv', 'poetry', 'pipenv', 'pdm', 'conda', 'docker', 'podman', 'kubectl', 'npx', 'bunx', 'pnpm'])
/** What a command does with a heredoc: 'text' (stores or prints it, or takes it as data), 'code' (an interpreter runs it) or 'shell' (a shell, or a command not known here). */
function stdinOf(toks, own) {
  const t = finish(toks, []).toks
  let k = cmdIndex(t, own)
  if (k < 0) return 'shell'
  if (CARRIERS.has(cmdName(t[k])) && !t.some((x) => INNER.has(cmdName(x)))) k = Math.max(k, t.findIndex((x, i) => i > k && isInterpreter(cmdName(x))))
  const name = cmdName(t[k]), args = t.slice(k + 1)
  if (TEXT_SINKS.has(name) || (HARMLESS.has(name) && !['source', '.', 'find'].includes(name))) return 'text'
  if (!isInterpreter(name)) return 'shell'
  const hasProgram = args.some((x) => /^(-[a-zA-Z]*[cem]|-p|--eval|--print)$/.test(x)) || (args.length > 0 && !args[0].startsWith('-'))
  return hasProgram && !args.includes('-') ? 'text' : 'code'
}
// commands that run the command after them: their options that take a value, and how many words come before that command
const NO_VALUES = /^$/
const WRAP = new Map([
  ...['command', 'nohup', 'builtin', 'setsid', 'then', 'do', 'else', '!', 'if', 'elif', 'while', 'until', 'return', 'coproc', 'winpty'].map((x) => [x, [NO_VALUES, 0]]),
  ['env', [/^(-u|-C|--unset|--chdir)$/, 0]],
  ['sudo', [/^(-[A-Za-z]*[ughpCrtUDRT]|--(user|group|host|prompt|chdir|chroot|role|type|other-user))$/, 0]],
  ['nice', [/^(-n|--adjustment)$/, 0]],
  ['timeout', [/^(-s|-k|--signal|--kill-after)$/, 1]],
  ['stdbuf', [/^(-i|-o|-e|--input|--output|--error)$/, 0]],
  ['time', [/^(-f|-o|--format|--output)$/, 0]],
  ['exec', [/^-a$/, 0]],
  ['xargs', [/^(-[EIdnPLsa]|--(arg-file|delimiter|max-args|max-procs|max-chars))$/, 0]],
])
const INNER = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd', 'eval'])
/** Index of the real command in a token list (after env assignments and wrappers), or -1. The person's own wrappers run what follows --. */
function cmdIndex(t, own = []) {
  let i = 0
  for (;;) {
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) i++
    if (i >= t.length) return -1
    const n = cmdName(t[i])
    if (own.includes(n)) { const d = t.indexOf('--', i); return d >= 0 && d + 1 < t.length ? d + 1 : -1 }
    const w = WRAP.get(n)
    if (!w) return i
    i++
    while (i < t.length && /^-/.test(t[i])) i += w[0].test(t[i]) ? 2 : 1
    i += w[1]
  }
}
const RUNNERS = new Set(['npx', 'bunx', 'pnpx'])
const PKG = new Set(['npm', 'pnpm', 'yarn', 'bun'])
// programs the rules know that pnpm, yarn and bun also run by name alone; any other word there may be a script or a command of their own
const BINS = new Set(['prisma', 'wrangler', 'rimraf'])
const PKG_VALUES = /^(-C|-F|--dir|--filter|--cwd)$/
/** The command behind a package runner (npx prisma ..., pnpm dlx wrangler ..., npm exec -- x ..., yarn prisma ...) as tokens, or null. */
function runnerInner(name, args) {
  let rest = null
  if (RUNNERS.has(name)) rest = args
  else if (PKG.has(name)) {
    const word = (i) => firstWord(args, (o) => PKG_VALUES.test(o) ? 1 : 0, i)
    let k = word(0)
    if (name === 'yarn' && args[k] === 'workspace') k = word(k + 2)
    if (['dlx', 'exec', 'x'].includes(args[k])) rest = args.slice(k + 1)
    else if (name !== 'npm') { if (args[k] === 'run') k = word(k + 1); if (BINS.has(args[k])) return args.slice(k) }
  }
  if (!rest) return null
  let k = 0
  while (k < rest.length && (rest[k].startsWith('-') || rest[k] === '--')) k += /^(-p|--package|-c|--call)$/.test(rest[k]) ? 2 : 1
  return k < rest.length ? rest.slice(k) : null
}
const CONTAINERS = new Set(['docker', 'podman', 'docker-compose'])
const CONTAINER_VALUES = /^(-[Hclfpeuw]|--(host|context|config|log-level|file|project-name|project-directory|profile|env-file|env|user|workdir|index|detach-keys))$/
/** The SQL client that docker exec / docker compose exec starts in a container, as tokens, or null. Its other commands do not touch this machine. */
function containerSql(name, args) {
  if (!CONTAINERS.has(name)) return null
  const word = (i) => firstWord(args, (o) => CONTAINER_VALUES.test(o) ? 1 : 0, i)
  let k = word(0)
  if (args[k] === 'compose') k = word(k + 1)
  if (args[k] !== 'exec') return null
  k = word(k + 1) + 1 // past the container
  return SQL_CLIENTS.has(cmdName(args[k] ?? '')) ? args.slice(k) : null
}
const CMD_RUNS = /^(?:-|\/{1,2})(?:[a-z](?::\w+)?\/{1,2})*[ck]/i
/** The words of a cmd command without a leading @ (no echo) and call. */
function pastCall(toks) {
  let t = toks
  while (t.length && (t[0].startsWith('@') || t[0].toLowerCase() === 'call')) t = t[0].length > 1 && t[0].startsWith('@') ? [t[0].slice(1), ...t.slice(1)] : t.slice(1)
  return t
}
/** All commands of a line as {name, args, redir}, with {scope} marks around subshells; strings given to bash -c / eval / cmd /c are parsed too. */
export function commands(line, opt = {}, level = 0) {
  const out = []
  const inner = (text, ps, cmd = false) => { if (level < 3) out.push(OPEN, ...commands(text, { ...opt, ps, cmd }, level + 1), CLOSE) }
  const add = (words, redir, depth = 0) => {
    const toks = opt.cmd ? pastCall(words) : words
    const i = cmdIndex(toks, opt.wrappers)
    if (i < 0) { if (redir.length) out.push({ name: '', args: [], redir }); return }
    const name = cmdName(toks[i]), args = toks.slice(i + 1)
    out.push({ name, args, redir, prog: toks[i] })
    const run = runnerInner(name, args) ?? containerSql(name, args)
    if (run) out.push({ name: cmdName(run[0]), args: run.slice(1), redir: [] })
    if (name === 'find' && depth < 3) for (let k = 0; k < args.length; k++) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[k])) continue
      const from = k + 1
      while (k < args.length && args[k] !== ';' && args[k] !== '+') k++
      add(args.slice(from, k), [], depth + 1)
    }
    if (opt.ps && (name === 'iex' || name === 'invoke-expression')) { if (level < 3) out.push(...commands(args.filter((x) => !/^-c[a-z]*$/i.test(x)).join(' '), opt, level + 1)); return }
    if (!INNER.has(name)) return
    if (name === 'eval') { if (level < 3) out.push(...commands(args.slice(args[0] === '--' ? 1 : 0).join(' '), opt, level + 1)); return }
    if (name === 'cmd') { // /c, //c (Git Bash), /d/s/c, /cgit
      const k = args.findIndex((x) => CMD_RUNS.test(x))
      if (k >= 0) inner([args[k].replace(CMD_RUNS, ''), ...args.slice(k + 1)].join(' '), false, true)
      return
    }
    const ps = name === 'pwsh' || name === 'powershell'
    const at = args.findIndex((x) => /^(--?|\/{0,2})(c|command|lc|ec)$/i.test(x) || /^-[a-z]*c$/.test(x))
    if (at >= 0) inner(args.slice(at + 1).join(' '), ps)
    else if (ps && !args.some((x) => /^-f(ile)?$/i.test(x))) inner(args.filter((x) => !x.startsWith('-')).join(' '), ps) // powershell "git status"
  }
  for (const seg of parse(line, opt)) {
    if (seg.scope) out.push(seg)
    else if (seg.code !== undefined) out.push({ name: '', args: [], redir: [], code: seg.code })
    else add(seg.toks, seg.redir)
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

const LOSES = 'it throws away uncommitted work; commit first, or name the files to restore'
const PICKS = 'it takes in files nobody picked; name the files to commit'
const REMOTE = 'it overwrites history other people may have; push a new commit or a new branch'
/** Rule 1: [what, why] or null. */
export function gitDeny({ name, args }) {
  if (name !== 'git') return null
  const i = gitSubAt(args)
  const sub = (args[i] || '').toLowerCase(), a = args.slice(i + 1), has = (...x) => a.some((t) => x.includes(t))
  const mainName = /^(.*\/)?(main|master)$/
  const all = ['.', './', ':/']
  if (sub === 'stash' && !['list', 'show'].includes((a[0] || '').toLowerCase())) return ['git stash', 'stashed work is easily lost; commit it to a branch instead']
  if (sub === 'reset' && has('--hard')) return ['git reset --hard', LOSES]
  if (sub === 'clean' && !a.some((t) => t === '-n' || t === '--dry-run' || shortHas(t, 'n'))) return ['git clean', 'it deletes files git does not keep; remove them by name, or list them with -n']
  if (sub === 'checkout' && has(...all)) return ['git checkout .', LOSES]
  if (sub === 'checkout' && a.some((t) => t === '--force' || shortHas(t, 'f', 'bB'))) return ['git checkout --force', LOSES]
  if (sub === 'switch' && a.some((t) => t === '--force' || t === '--discard-changes' || shortHas(t, 'f', 'cC'))) return ['git switch --discard-changes', LOSES]
  if (sub === 'restore' && has(...all) && !(has('--staged', '-S') && !has('--worktree', '-W'))) return ['git restore .', LOSES]
  if (sub === 'commit') {
    // a value flag swallows the next token even when that looks like a flag; a swallowed token swallows nothing
    const own = []
    for (let k = 0; k < a.length; k++) { own.push(a[k]); if (COMMIT_VAL.test(a[k]) || /^-[A-Za-z]*[mFCct]$/.test(a[k])) k++ }
    if (own.some((t) => t === '--all' || t.startsWith('--al') && '--all'.startsWith(t) || shortHas(t, 'a', 'mFCctS'))) return ['git commit -a', PICKS]
    if (own.some((t) => t.length > 3 && t.startsWith('--am') && '--amend'.startsWith(t))) return ['git commit --amend', 'it rewrites a commit that may be shared; make a new commit']
  }
  if (sub === 'add' && !a.some((t) => t === '--dry-run' || shortHas(t, 'n')) && (has('--all', ...all) || a.some((t) => shortHas(t, 'A')))) return ['git add -A / .', PICKS]
  if (sub === 'push') {
    const refs = a.filter((t) => !t.startsWith('-'))
    if (a.some((t) => t === '-f' || t === '--force' || t === '--mirror' || t.startsWith('--force-') || shortHas(t, 'f'))) return ['git push --force', REMOTE]
    if (refs.slice(1).some((t) => t.startsWith('+'))) return ['git push +refspec (force)', REMOTE]
    if ((has('--delete', '-d') && refs.some((t) => mainName.test(t))) || refs.some((t) => /^:(.*\/)?(main|master)$/.test(t))) return ['git push: delete main/master', REMOTE]
  }
  if (sub === 'branch') {
    const letters = a.filter((t) => /^-[A-Za-z]+$/.test(t)).join('').replace(/-/g, '')
    const del = letters.includes('d') || letters.includes('D') || a.includes('--delete')
    const force = letters.includes('D') || ((letters.includes('f') || a.includes('--force')) && del)
    if (del && force && a.some((t) => !t.startsWith('-') && mainName.test(t))) return ['git branch -D main/master', 'it can drop commits that are nowhere else']
  }
  return null
}

const isProtectedPath = (text, cfg) => {
  if (!cfg.protectedPaths.length) return undefined
  const n = norm(text)
  return cfg.protectedPaths.find((p) => new RegExp('(^|[^a-z0-9_.-])' + esc(norm(p)) + '(?=$|[^a-z0-9_.-]|/)').test(n))
}

export const secretFile = (p) => {
  if (/^https?:\/\//i.test(p)) return false
  const n = norm(p), b = base(p)
  if (/^\.env(rc)?($|[^a-z])/.test(b) && !/\.(example|sample|template|dist|defaults?)$/.test(b)) return true
  if (b === 'auth.json' || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(b)) return true
  if (/.\.(pem|key|agekey|p12|pfx)$/.test(b) && !/\.pub\.|(^|[._-])public\.(key|pem)$/.test(b)) {
    const isCertificate = b.endsWith('.pem') && (/public/.test(b) || (/cert|chain|(^|[._-])ca[._-]/.test(b) && !/key|priv/.test(b)))
    if (!isCertificate) return true
  }
  if (/.[.-](dec|decrypted|plain|plaintext|cleartext)\.(ya?ml|json|env|ini|toml)$/.test(b)) return true
  return n.includes('/.ssh/') || n.endsWith('/.ssh') || n === '.ssh' || n.startsWith('.ssh/') || n.includes('/sops/age/')
}

const PS_WRITERS = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content', 'clc', 'copy-item', 'cpi', 'new-item', 'ni', 'set-item', 'rename-item', 'rni'])
const DOTNET_WRITE = /IO\.File\]?::(Write|Append|Copy|Move|Delete|Replace|Create|Open(?!Read|Text))/i
const DELETERS = new Set(['rm', 'unlink', 'rmdir', 'del', 'erase', 'rd', 'remove-item', 'ri', 'rimraf'])
const CMD_DELETERS = new Set(['rd', 'rmdir', 'del', 'erase'])
const MOVERS = new Set(['mv', 'move', 'move-item', 'mi', 'ren', 'rename'])
const NAME_TEST = /^-i?(name|path|wholename|regex)$/
/** The branches of a find expression: split at -o outside brackets. */
function findBranches(expr) {
  const out = [[]]
  let depth = 0
  for (const x of expr) {
    if (x === '(') depth++
    if (x === ')') depth--
    if (depth === 0 && /^(-o|-or|,)$/.test(x)) out.push([]); else out.at(-1).push(x)
  }
  return out
}
/** The name tests that all files a branch reaches must pass, as [test, pattern]; empty when there is none. */
function nameTests(branch) {
  const found = []
  for (let i = 0; i < branch.length; i++) {
    const isNot = branch[i] === '!' || branch[i] === '-not'
    if (isNot) i++
    if (branch[i] === '(') {
      const from = i + 1
      for (let depth = 0; i < branch.length; i++) { if (branch[i] === '(') depth++; if (branch[i] === ')' && --depth === 0) break }
      const inner = isNot ? [] : findBranches(branch.slice(from, i)).map(nameTests)
      if (inner.length && inner.every((x) => x.length)) return inner.flat()
    } else if (NAME_TEST.test(branch[i] || '')) { i++; if (!isNot) found.push([branch[i - 1], branch[i] || '']) }
  }
  return found.length ? [found.find(([test, p]) => /name$/.test(test) && !test.includes('whole') && isNarrow(p)) || found[0]] : []
}
const isNarrow = (pattern) => /[a-z0-9]/i.test(pattern.replace(/\[[^\]]*\]/g, ''))
/** What find -delete takes from start: start itself, or start/pattern where names narrow it. */
function findTaken(start, expr) {
  return findBranches(expr).filter((b) => b.includes('-delete')).flatMap((b) => {
    const tests = nameTests(b.slice(0, b.indexOf('-delete')))
    if (!tests.length) return [start]
    return tests.map(([test, pattern]) => {
      const p = test.endsWith('regex') ? pattern.replace(/\.\*/g, '*').replace(/\\+(.)/g, '$1') : pattern
      if (!isNarrow(p)) return start
      return /name$/.test(test) && !test.includes('whole') || p.startsWith('*') ? start + '/' + p.replace(/^\*\//, '') : p
    })
  })
}
function deleteTargets(c) {
  const { name, args } = c
  const slash = !['rm', 'unlink', 'rimraf', 'find'].includes(name)
  const flags = args.filter((t) => t.startsWith('-') || (slash && /^\/{1,2}[a-zA-Z?]$/.test(t)) || (CMD_DELETERS.has(name) && /^(\/{1,2}[a-z?])+$/i.test(t))) // /s, //s, /s/q
  const plain = args.filter((t) => !flags.includes(t))
  if (name === 'find') {
    if (!args.includes('-delete')) return null
    const words = args.filter((t) => !/^-[HLP]$/.test(t)), at = words.findIndex((t) => t.startsWith('-') || t === '(' || t === '!')
    const targets = at > 0 ? words.slice(0, at) : ['.']
    return { targets, taken: targets.flatMap((t) => findTaken(t, words.slice(at))), recursive: true }
  }
  if (!DELETERS.has(name)) return null
  const low = flags.map((t) => t.toLowerCase())
  const recursive = name === 'rimraf' || flags.some((t) => t === '--recursive' || shortHas(t, 'rR')) || low.some((t) => /^\/.*\/?s(\/|$)/.test(t) || (t.startsWith('-rec')) || t === '-r')
  return { targets: plain, recursive }
}
const HOME_DIR = /^(\/home\/[^/]+|\/users\/[^/]+|[a-z]:\/users\/[^/]+|\/root)$/
/** Rule 5: the root, the home folder or a folder Claude Code keeps an account in (~/.claude, ~/.claude-work, CLAUDE_CONFIG_DIR), or all that is in one. */
function isKeptFolder(at, target, sys) {
  const p = norm(absPath(at, target, sys.home)).replace(/\/\.?\*+$/, '') || '/', home = norm(sys.home || '~')
  if (p === '/' || p === home || p === '/root' || /^[a-z]:\/?$/.test(p)) return true
  if (sys.configDir && p === norm(absPath(at, sys.configDir, sys.home))) return true
  const cut = p.lastIndexOf('/'), dir = p.slice(0, cut)
  return (dir === home || HOME_DIR.test(dir)) && /^\.claude([-_].*|\*)?$/.test(p.slice(cut + 1))
}

const dirNames = (cfg) => cfg.protectedDirs.map((d) => norm(d).replace(/^\.?\//, ''))
/** Rule 4: p (as seen from at) is an existing thing under one of the protectedDirs, or a wildcard inside an existing one. */
async function inProtectedDir(at, p, cfg, sys) {
  const a = absPath(at, p, sys.home), cut = a.lastIndexOf('/'), dirs = dirNames(cfg)
  const under = (x) => { const parts = norm(x).split('/'); return parts.some((y) => dirs.includes(y)) && !parts.includes('node_modules') }
  if (/[*?[]/.test(a.slice(cut + 1))) return under(a.slice(0, cut)) && sys.isDir(a.slice(0, cut))
  return under(a) && sys.exists(a)
}
const CD = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir'])
const nextCwd = (c, at, home) => {
  if (!CD.has(c.name) || c.args.includes('-')) return at
  const words = c.args.filter((x) => !x.startsWith('-'))
  const t = words.length > 1 && /^\/{1,2}d$/i.test(words[0]) ? words[1] : words[0] // cd /d D:\x; alone, /d is a drive in Git Bash
  return t ? absPath(at, t, home) : home ? home.replace(/\\/g, '/') : at
}
const unflag = (x) => x.replace(/^--?[\w-]+=/, '')

const DROP_SQL = /\b(drop\s+(database|table|schema|index|view)|truncate\b(?!\s*\())/i // TRUNCATE(x, n) is the number function
const DELETE_ALL = /\bdelete\s+from\s+[^\s;]+\s*(?=;|--|$)/i // DELETE FROM x with no WHERE, also before another statement
const SQL_CLIENTS = new Set(['psql', 'mysql', 'sqlite3', 'sqlite', 'mongosh', 'sqlcmd'])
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
  if ((SQL_CLIENTS.has(c.name) || ['wrangler', 'turso', 'prisma'].includes(c.name)) && (DROP_SQL.test(noComments(c.args.join(' '))) || c.args.some((x) => DELETE_ALL.test(noComments(x))))) return 'SQL DROP / TRUNCATE / DELETE without WHERE'
  if (c.name === 'prisma' && (t.includes('reset') || t.includes('--force-reset') || t.includes('--accept-data-loss'))) return 'prisma reset / data-loss push'
  return ''
}

// Commands that only name a file (list, test, create, delete, move) or load it without printing it.
const HARMLESS = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'echo', 'printf', 'touch', 'mkdir', 'rm', 'rmdir', 'del', 'erase', 'unlink', 'mv', 'move', 'ren', 'rename', 'chmod', 'chown',
  'icacls', 'wc', 'file', 'realpath', 'basename', 'dirname', 'cd', 'pushd', 'popd', 'pwd', 'which', 'where', 'find', 'test-path', 'get-childitem', 'gci', 'new-item', 'remove-item', 'ri', 'set-location', 'sl',
  'source', '.'])
const GIT_READS = new Set(['show', 'diff', 'log', 'blame', 'annotate', 'grep', 'cat-file', 'archive', 'difftool', 'format-patch', 'whatchanged', 'apply'])
const INTERPRETERS = new Set(['python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'lua', 'awk', 'gawk', 'sed', 'tsx', 'ts-node'])
const isInterpreter = (name) => INTERPRETERS.has(name) || /^python[\d.]+$/.test(name)
const COPIERS = new Set(['cp', 'copy', 'copy-item', 'cpi'])
const GREPS = new Set(['grep', 'egrep', 'fgrep', 'rg'])
const without = (list, ...at) => list.filter((_, i) => !at.includes(i))
/** Index of the first word that is no option; takes(option) says how many of the next words are its value. */
function firstWord(args, takes, i = 0) {
  while (i < args.length && args[i].startsWith('-') && args[i] !== '-') { if (args[i] === '--') return i + 1; i += 1 + takes(args[i]) }
  return i
}
/** A copy only reads its sources. */
function copySources(args) {
  const d = args.findIndex((x) => /^-dest/i.test(x))
  if (d >= 0) return without(args, d, args[d].includes(':') ? d : d + 1)
  if (args.some((x) => /^(-t|--target-directory)/.test(x))) return args
  const words = args.flatMap((x, i) => x.startsWith('-') ? [] : [i])
  return words.length > 1 ? without(args, words.at(-1)) : args
}
const GREP_VALUES = /^(-[a-zA-Z]*[ABCmdD]|--(after-context|before-context|context|max-count|include|exclude|exclude-dir))$/
const RG_VALUES = /^(-[a-zA-Z]*[ABCmgtTjMEdr]|--(after-context|before-context|context|max-count|glob|iglob|type|type-not|max-depth|threads|replace|encoding|color|sort|max-columns))$/
/** The pattern of a search is text, not a file. */
function searchedFiles(name, args) {
  const e = args.findIndex((x) => /^(-[a-zA-Z]*e|--regexp)$/.test(x))
  if (e >= 0) return without(args, e + 1)
  if (args.some((x) => /^(-[a-zA-Z]*f$|--file|--regexp=)/.test(x))) return args.filter((x) => !x.startsWith('--regexp='))
  return without(args, firstWord(args, (o) => (name === 'rg' ? RG_VALUES : GREP_VALUES).test(o) ? 1 : 0))
}
/** The filter of jq and yq is a program, not a file. */
function filteredFiles(name, args) {
  if (name === 'jq' && args.some((x) => /^(-f|--from-file)$/.test(x))) return args
  const one = name === 'jq' ? /^(--indent|-L)$/ : /^(-o|-p|-I|--output-format|--input-format|--indent)$/
  const takes = (o) => /^--(arg|argjson|slurpfile|rawfile)$/.test(o) ? 2 : one.test(o) ? 1 : 0
  let i = firstWord(args, takes)
  if (name === 'yq' && /^(e|ea|eval|eval-all)$/.test(args[i] || '')) i = firstWord(args, takes, i + 1)
  return without(args, i)
}
/** What a command is told to leave out (--exclude .env, zip -x .env) is not read. */
function withoutExcludes(name, args) {
  const out = []
  for (let i = 0; i < args.length; i++) {
    if (/^--exclude(-dir)?=/.test(args[i])) continue
    if (name === 'zip' && /^(-x|--exclude)$/.test(args[i])) while (i + 1 < args.length && !/^(-.*|@)$/.test(args[i + 1])) i++
    else if (/^--exclude(-dir)?$/.test(args[i]) || (name === 'diff' && args[i] === '-x')) i++
    else out.push(args[i])
  }
  return out
}
const quoted = (code) => [...code.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map((m) => m[2])
const pieces = (x) => x.split(/[\s'"`(),;=<>:@]+/).filter(Boolean)
/** The secret file a command reads or prints, or ''. Allowlisted tools (sops, wrangler, ssh, ...) and name-only commands are exempt. */
function secretRead(c, cfg) {
  if (cfg.secretTools.includes(c.name)) return ''
  const hit = (list) => list.find(secretFile) || ''
  const fromRedir = hit(c.redir.filter((r) => r.op === '<').map((r) => r.path))
  if (fromRedir) return fromRedir
  if (HARMLESS.has(c.name)) return ''
  if (c.code !== undefined) return hit(quoted(c.code).filter((x) => !/\s/.test(x)))
  let args = withoutExcludes(c.name, c.args).filter((x, i, all) => !/^--?env-?file$/i.test(all[i - 1] || '') && !/^--?env-?file=/i.test(x))
  if (c.name === 'git') {
    const at = gitSubAt(args), sub = (args[at] || '').toLowerCase()
    if (!GIT_READS.has(sub)) return ''
    if (sub === 'grep') args = searchedFiles('grep', args.slice(at + 1))
  }
  if (COPIERS.has(c.name)) args = copySources(args)
  if (GREPS.has(c.name)) args = searchedFiles(c.name, args)
  if (c.name === 'jq' || c.name === 'yq') args = filteredFiles(c.name, args)
  const isScripted = isInterpreter(c.name)
  const files = isScripted ? args.filter((_, i) => !/^(-[a-z]*[cep]|--eval|--print)$/.test(args[i - 1] || '')) : args
  // git show HEAD:.env and git show :.env name the file after the last colon
  const direct = hit(files.flatMap((x) => { const u = unflag(x).replace(/^@/, ''); return c.name === 'git' && u.includes(':') ? [u, u.slice(u.lastIndexOf(':') + 1)] : [u] }))
  // in a script given on the command line a file is named in a string; obj.key is a member
  return direct || (isScripted ? hit(args.flatMap(quoted).flatMap(pieces)) : '')
}

// ---- decision -----------------------------------------------------------------------------------------------------
const SECRET = (p) => 'kit-safety: ' + p + ' is a secret file, so its content stays out of the conversation. Work without reading it: read .env.example, check that the file exists, or run the program that uses it.'
const CHECKED = (p) => 'kit-safety: protected check or folder (' + p + '): existing files under protectedDirs stay as they are. To change them on purpose, KIT_CHECKS_UNLOCK=1 has to be in the environment before Claude Code starts.'

/** input = { tool_name, tool_input, cwd }; sys = { home, configDir, exists(path), isDir(path) }. Resolves to the reason to deny, or '' to allow. */
export async function evaluate(input, cfg, env, sys) {
  const tool = String(input.tool_name || ''), ti = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}, cwd = String(input.cwd || '')
  const shell = SHELLS.has(tool)
  const guardsDirs = cfg.protectedDirs.length > 0 && env.KIT_CHECKS_UNLOCK !== '1'
  const protectedAt = (dir, p) => isProtectedPath(absPath(dir, p, sys.home), cfg) || isProtectedPath(p, cfg)
  const PROT = (hit) => 'kit-safety: ' + hit + ' is a protected path; no tool may touch it'

  // gather the strings that may be paths, and of those the ones that name a file
  const paths = [], files = []
  const walk = (v, k) => {
    if (typeof v === 'string') {
      if (!SKIP_KEYS.has(k) || (k === 'pattern' && tool === 'Glob')) paths.push(v)
      if (FILE_KEYS.has(k) || (k === 'pattern' && tool === 'Glob')) files.push(v)
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, k))
    else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk)
  }
  if (!shell) walk(ti, '')
  const cmdLine = shell ? String(ti.command || '') : ''
  // every command with the folder it runs in: cd is followed, and ends with its subshell
  const cmds = [], outer = []
  let at = cwd
  for (const c of commands(cmdLine, { ps: tool === 'PowerShell', wrappers: cfg.wrappers })) {
    if (c.scope === 1) outer.push(at)
    else if (c.scope === -1) at = outer.pop() ?? at
    else { at = nextCwd(c, at, sys.home); cmds.push({ ...c, at }) }
  }

  // 2 protected paths: the text, every path argument resolved from the directory it runs in, and the cwd
  if (cfg.protectedPaths.length) {
    const hit = isProtectedPath(cmdLine, cfg) || paths.map((p) => isProtectedPath(p, cfg) || (protectedAt(cwd, p) ? p : '')).find(Boolean) || (cwd && isProtectedPath(cwd, cfg))
    if (hit) return PROT(hit)
    for (const c of cmds) {
      const bad = [c.prog, ...c.args.map(unflag), ...c.redir.map((r) => r.path)].filter(Boolean).find((p) => protectedAt(c.at, p))
      if (bad) return PROT(bad)
      if (isProtectedPath(c.at, cfg)) return PROT(c.at)
    }
  }

  if (!shell) {
    // 3 secrets read by a non-shell tool
    const secret = !EDITORS.has(tool) && files.find(secretFile)
    if (secret) return SECRET(secret)
    // 4 protected folders
    const p = EDITORS.has(tool) && guardsDirs ? String(ti.file_path || ti.notebook_path || '') : ''
    return p && await inProtectedDir(cwd, p, cfg, sys) ? CHECKED(p) : ''
  }

  for (const c of cmds) {
    const g = gitDeny(c)
    if (g) return 'kit-safety: ' + g[0] + ' is not allowed: ' + g[1] + '.'
    // 3 secrets
    const sec = secretRead(c, cfg)
    if (sec) return SECRET(sec)
    // 5 recursive delete of account folders / home / root
    const d = deleteTargets(c)
    if (d && d.recursive) {
      const bad = (d.taken || d.targets).find((t) => isKeptFolder(c.at, t, sys))
      if (bad) return 'kit-safety: recursive delete of ' + bad + ' is not allowed: it is the home folder, the root of a disk or a folder Claude Code keeps its settings and history in. Name what to delete inside it.'
    }
    // 4 protected folders
    if (guardsDirs) {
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
      for (const t of targets) if (await inProtectedDir(c.at, t, cfg, sys)) return CHECKED(t)
      // a recursive delete of a folder that holds a protected one (rm -rf ., rm -rf ..)
      if (d && d.recursive) for (const t of d.targets) for (const name of dirNames(cfg)) if (await sys.isDir(absPath(c.at, t, sys.home) + '/' + name)) return CHECKED(t)
    }
    // 6 data
    const data = env.KIT_DATA_UNLOCK === '1' ? '' : dataDeny(c)
    if (data) return 'kit-safety: ' + data + ' deletes data for good. Ask the person to run it, or KIT_DATA_UNLOCK=1 has to be in the environment before Claude Code starts.'
  }
  return ''
}
