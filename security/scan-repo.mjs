#!/usr/bin/env node
/**
 * scan-repo.mjs: a static check for the "fake font / node init" developer malware seen in cb_mobile and
 * backend-rmy in Oct-Nov 2026.
 *
 *   node security/scan-repo.mjs [folder] [--history] [--deps] [--json]
 *
 *   folder     the project to check (default: the current folder)
 *   --history  also look through git history for the same fingerprints and for re-stamped commits
 *   --since=D  with --history: how far back to look for re-stamped commits (default "90 days ago", e.g. --since=2026-10-25)
 *   --deps     also read the install scripts of the packages in node_modules
 *   --json     print the findings as JSON
 *
 * Exit code: 1 if anything HIGH was found, 0 otherwise (so it can fail a pull request or a pre-commit hook).
 *
 * Safety: this script only READS files as text. It never runs, imports or installs anything from the project, and
 * it makes no network requests. Git is called read-only, with hooks and fsmonitor switched off.
 * Needs Node 18 or newer and no packages.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { devNull } from 'node:os'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = resolve(fileURLToPath(import.meta.url))
/** An identical copy of this file (for example the one committed inside a project) is recognised by its text. */
const SELF_TEXT = readFileSync(SELF, 'utf8').replace(/\r\n/g, '\n') // line endings can differ between checkouts

const args = process.argv.slice(2)
const flags = new Set(args.filter((a) => a.startsWith('--')))
const root = resolve(args.find((a) => !a.startsWith('--')) ?? '.')
if (flags.has('--help') || !existsSync(root)) {
  console.error('usage: node scan-repo.mjs [folder] [--history] [--deps] [--json]')
  process.exit(flags.has('--help') ? 0 : 2)
}

/** @type {{severity: 'HIGH'|'MEDIUM'|'INFO', rule: string, file: string, detail: string}[]} */
const findings = []
const add = (severity, rule, file, detail) => findings.push({ severity, rule, file: file.split(sep).join('/'), detail })

// ---------------------------------------------------------------------------------------------------- git helpers

function git(gitArgs) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${devNull}`, '-c', 'core.pager=cat', '-C', root, ...gitArgs], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}
let isRepo = false
try {
  isRepo = git(['rev-parse', '--is-inside-work-tree']).trim() === 'true'
} catch {
  isRepo = false
}
const tracked = new Set()
if (isRepo) {
  try {
    for (const f of git(['ls-files', '-z']).split('\0')) if (f) tracked.add(f)
  } catch {
    /* no tracked list: every file counts as present */
  }
}

// ---------------------------------------------------------------------------------------------------- file walk

const SKIP_DIRS = new Set(['.git', 'node_modules', 'Pods', '.gradle', '.cxx', 'dist', 'build', 'coverage', '.next', '.turbo'])
const CODE_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.json', '.sh', '.bat', '.cmd', '.ps1', '.yml', '.yaml', '.orc'])
const MAX_BYTES = 6 * 1024 * 1024

function* walk(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isSymbolicLink()) continue // never follow links out of the project
    if (e.isDirectory()) {
      // android/build and similar generated folders are skipped by name above; node_modules is handled by --deps
      if (!SKIP_DIRS.has(e.name)) yield* walk(full)
    } else if (e.isFile()) yield full
  }
}

/** The file's text; undefined if it is binary or too big to bother with; null if it could not be read at all. */
function readText(file) {
  try {
    if (lstatSync(file).size > MAX_BYTES) return undefined
    const buf = readFileSync(file)
    if (buf.subarray(0, 8000).includes(0)) return undefined // binary
    return buf.toString('utf8')
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------------------- rules

/** Scripts that run by themselves around an install, publish or start: the usual place to hide a downloader. */
const AUTO_SCRIPT = /^(pre|post)?install$|^prepare$|^prepublish(Only)?$|^(pre|post)pack$|^(pre|post)start$/
const BAD_COMMAND = /(\bcurl\b|\bwget\b|Invoke-WebRequest|\biwr\b|powershell|\beval\b|base64|\batob\b|\bnode\s+-e\b)/i

/** Strings that appear in the loader and in its hidden payloads. */
const MARKERS = [
  [/atob\(\s*process\.env/, 'decodes a base64 address from an environment variable (the loader)'],
  [/\bAUTH_API_KEY\b/, 'AUTH_API_KEY, the variable that held the attacker download address'],
  [/catbox\.moe/i, 'catbox.moe, the file host the payload came from'],
  [/fa-brand-400/, 'fa-brand-400, the name of the fake font file'],
  [/var z = '-?\d+(?:-\d+)?';\s*\(function\s*\(/, "payload marker (var z = '...';(function(...)"],
  [/global\.o\s*=\s*'[0-9a-z-]+'\s*;\s*var\s+_\$_/, "payload marker, second variant (global.o='...';var _$_...)"],
  // The same payload after Prettier or ESLint reformatted it: the assignment and the "var _$_xxxx = (function (" sit on separate lines.
  [/\bglobal\.o\s*=\s*['"][0-9a-z-]+['"]/, "payload marker (global.o = '...'), also when reformatted onto its own line"],
  [/var\s+_\$_[0-9a-f]{4}\s*=\s*\(\s*function\s*\(/, 'obfuscated "_$_" string-table payload'],
  [/eval\(\s*["']global\.o\s*=/, 'eval of "global.o=..." with a base64 body (the one-line form of the payload)'],
  [/atob\(\s*['"]dmFyIF8k/, 'atob() of a base64 string that decodes to "var _$_" (the payload body)'],
]
const PADDED_CODE = /[;{}()\]]\s{80,}\S/ // a statement, then 80+ blanks, then more code on the same line
const OBFUSCATED = /while\s*\(\s*!!\[\]\s*\)\s*\{\s*try\s*\{/ // string-array obfuscator loop, also in reformatted form
const FETCH_AND_EVAL = /eval\(\s*(?:await\s+)?\w*(?:proxy|response|res|body|text|data|info)\w*/i
const CONFIG_JS = /(^|\/)(index\.js|[^/]*\.config\.[cm]?[jt]s|scripts\/[^/]+\.[cm]?js)$/

function scanFile(file) {
  const rel = relative(root, file)
  const relPosix = rel.split(sep).join('/')
  const name = basename(file)
  const ext = extname(file).toLowerCase()

  // names
  if (name === 'init' && ext === '') add('HIGH', 'init-file', rel, "a file named 'init' with no extension (the malware used one)")
  if (ext === '.orc') add('HIGH', 'orc-file', rel, 'a .orc file: not a real font or any normal project file')
  if (/(^|\/)fonts?\//i.test(relPosix) && ['.js', '.cjs', '.mjs', '.sh', '.bat', '.ps1', '.exe', '.dll', '.orc'].includes(ext)) {
    add('HIGH', 'script-in-fonts', rel, 'a script or program inside a fonts folder')
  }
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name) && (!isRepo || tracked.has(relPosix))) {
    add('MEDIUM', 'env-file', rel, '.env file is committed: secrets belong outside the repository')
  }

  // contents
  const isEnv = /^\.env/.test(name)
  if (!CODE_EXT.has(ext) && !isEnv && name !== 'init') return
  const text = readText(file)
  if (text === undefined) return
  if (text === null) {
    // Antivirus software blocks the malicious VS Code task file the moment it is touched, so "cannot read" matters.
    const task = relPosix.includes('.vscode/') && name === 'tasks.json'
    add(task ? 'HIGH' : 'MEDIUM', 'unreadable', rel, task ? 'the VS Code task file cannot be read (probably blocked by antivirus): treat it as malicious' : 'this file could not be read (blocked by antivirus or by permissions): check it by hand')
    return
  }

  if (name === 'package.json') scanPackageJson(rel, text)
  if (relPosix.includes('.vscode/') && name === 'tasks.json') scanTasks(rel, text)
  if (relPosix.includes('.vscode/') && name === 'settings.json') scanVsCodeSettings(rel, text)

  // This file quotes the marker strings it searches for, so it is exempt from the marker rules only. It is still checked
  // for code hidden after blanks, long lines and obfuscation like everything else.
  const isSelf = resolve(file) === SELF || text.replace(/\r\n/g, '\n') === SELF_TEXT
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const at = `${rel}:${i + 1}`
    if (!isSelf) for (const [re, what] of MARKERS) if (re.test(line)) add('HIGH', 'marker', at, what)
    if (PADDED_CODE.test(line)) add('HIGH', 'hidden-after-blanks', at, `code hidden after a long run of blanks (line is ${line.length} chars)`)
    else if (line.length > 2000 && CONFIG_JS.test(relPosix)) add('MEDIUM', 'long-line-in-config', at, `very long line (${line.length} chars) in a build or config script`)
    if (OBFUSCATED.test(line) && !/\.min\.[cm]?js$/.test(name)) add('MEDIUM', 'obfuscated-js', at, 'obfuscated JavaScript (string-array style)')
    if (!isSelf && FETCH_AND_EVAL.test(line)) add('MEDIUM', 'eval-of-fetched-text', at, 'eval() of something that looks like downloaded text')
  }
}

function scanPackageJson(rel, text) {
  let pkg
  try {
    pkg = JSON.parse(text)
  } catch {
    return
  }
  for (const [script, cmd] of Object.entries(pkg.scripts ?? {})) {
    if (typeof cmd !== 'string') continue
    const at = `${rel}#scripts.${script}`
    if (/\bnode\s+(\.\/)?init\b/.test(cmd)) add('HIGH', 'script-runs-init', at, `runs the init file: ${cmd}`)
    if (/\.orc\b/.test(cmd)) add('HIGH', 'script-runs-orc', at, `refers to a .orc file: ${cmd}`)
    if (AUTO_SCRIPT.test(script) && (BAD_COMMAND.test(cmd) || /https?:\/\//i.test(cmd))) add('HIGH', 'auto-script-network', at, `an install or publish script that downloads or evaluates: ${cmd}`)
    else if (BAD_COMMAND.test(cmd)) add('MEDIUM', 'script-network', at, `script downloads or evaluates: ${cmd}`)
    const m = cmd.match(/\bnode\s+(?:\.\/)?([^\s&|;]+)/)
    if (m && !m[1].includes('.') && !m[1].includes('/') && !m[1].startsWith('-')) add('MEDIUM', 'node-extensionless', at, `node runs an extensionless file '${m[1]}': ${cmd}`)
  }
}

const TASK_DANGER = /(\.orc\b|\bnode\s+(\.\/)?init\b|\/fonts?\/|\bcurl\b|\bwget\b|powershell|Invoke-WebRequest)/i
function scanTasks(rel, text) {
  if (/["']runOn["']\s*:\s*["']folderOpen["']/.test(text)) {
    add(TASK_DANGER.test(text) ? 'HIGH' : 'MEDIUM', 'task-runs-on-open', rel, 'a VS Code task that runs by itself when the folder is opened')
  }
  if (TASK_DANGER.test(text)) add('HIGH', 'task-dangerous-command', rel, 'a VS Code task that runs node on a font/init file or downloads something')
}

function scanVsCodeSettings(rel, text) {
  if (/["']task\.allowAutomaticTasks["']\s*:\s*(true|["'](on|auto)["'])/.test(text)) {
    add('HIGH', 'auto-tasks-enabled', rel, 'task.allowAutomaticTasks switches off the prompt before auto-running tasks')
  }
  if (/["']tasks["']\s*:\s*\{[^}]*["']runOn["']\s*:\s*["']folderOpen["']/.test(text)) {
    add('HIGH', 'settings-task-on-open', rel, 'a task defined in settings.json that runs when the folder is opened')
  }
}

// ---------------------------------------------------------------------------------------------------- deps (optional)

function scanDependencies() {
  const nm = join(root, 'node_modules')
  if (!existsSync(nm)) return
  const pkgDirs = []
  for (const e of readdirSync(nm, { withFileTypes: true })) {
    if (e.isSymbolicLink() || !e.isDirectory()) continue
    if (e.name.startsWith('@')) {
      for (const s of readdirSync(join(nm, e.name), { withFileTypes: true })) {
        if (s.isDirectory()) pkgDirs.push(join(nm, e.name, s.name))
      }
    } else if (!e.name.startsWith('.')) {
      pkgDirs.push(join(nm, e.name))
    }
  }
  for (const dir of pkgDirs) {
    const text = readText(join(dir, 'package.json'))
    if (!text) continue
    let pkg
    try {
      pkg = JSON.parse(text)
    } catch {
      continue
    }
    for (const s of ['preinstall', 'install', 'postinstall']) {
      const cmd = pkg.scripts?.[s]
      if (typeof cmd === 'string' && BAD_COMMAND.test(cmd)) add('MEDIUM', 'dependency-install-script', `${relative(root, dir)}#${s}`, `install script that downloads or evaluates: ${cmd.slice(0, 160)}`)
    }
  }
}

// ---------------------------------------------------------------------------------------------------- history (optional)

function scanHistory() {
  if (!isRepo) return
  try {
    // files that were ever added with a suspicious name
    const out = git(['log', '--all', '--diff-filter=A', '--name-only', '--format=%x01%h%x09%an%x09%aI']).split('\x01')
    for (const block of out) {
      const [head, ...files] = block.split('\n').filter(Boolean)
      if (!head) continue
      const [hash, author, date] = head.split('\t')
      for (const f of files) {
        if (/(^|\/)init$/.test(f) || /\.orc$/.test(f) || (/(^|\/)fonts?\//i.test(f) && /\.(m?js|cjs|sh|bat|ps1|exe|dll)$/.test(f))) {
          add('HIGH', 'history-suspicious-file', f, `added in commit ${hash} by ${author} (${date})`)
        }
      }
    }
  } catch {
    /* ignore history errors */
  }
  try {
    // commits whose committer time zone differs from the author's: how the rewritten commits were stamped
    const since = [...flags].find((f) => f.startsWith('--since='))?.slice(8) ?? '90 days ago'
    const rows = git(['log', '--all', `--since=${since}`, '--format=%h%x09%an%x09%ae%x09%aI%x09%cI%x09%ce%x09%s']).split('\n').filter(Boolean)
    const tz = (iso) => (iso.match(/([+-]\d\d:\d\d|Z)$/) ?? [])[1]
    let shown = 0
    for (const row of rows) {
      const [hash, author, , aDate, cDate, cEmail, subject] = row.split('\t')
      if (!aDate || !cDate || /noreply@github\.com$/i.test(cEmail ?? '')) continue
      const a = tz(aDate)
      const c = tz(cDate)
      if (a && c && a !== c && shown++ < 40) add('INFO', 'history-timezone-mismatch', hash, `${author}: authored ${aDate}, committed ${cDate} (${subject?.slice(0, 60)}). Possible rewritten commit`)
    }
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------------------------------- run

for (const file of walk(root)) scanFile(file)
if (flags.has('--deps')) scanDependencies()
if (flags.has('--history')) scanHistory()

const order = { HIGH: 0, MEDIUM: 1, INFO: 2 }
findings.sort((x, y) => order[x.severity] - order[y.severity] || x.file.localeCompare(y.file))
const counts = { HIGH: 0, MEDIUM: 0, INFO: 0 }
for (const f of findings) counts[f.severity]++

if (flags.has('--json')) {
  console.log(JSON.stringify({ root, counts, findings }, null, 2))
} else {
  console.log(`scan-repo: ${root}${isRepo ? ' (git repository)' : ''}`)
  for (const f of findings) console.log(`[${f.severity}] ${f.rule}  ${f.file}\n        ${f.detail}`)
  console.log(`\n${counts.HIGH} high, ${counts.MEDIUM} medium, ${counts.INFO} info`)
  console.log(counts.HIGH ? 'RESULT: suspicious code found. Do not run this project (no npm start, no build, no VS Code trust).' : 'RESULT: none of the known fingerprints were found.')
}
process.exit(counts.HIGH ? 1 : 0)
