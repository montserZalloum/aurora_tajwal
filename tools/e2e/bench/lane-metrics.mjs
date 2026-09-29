#!/usr/bin/env node
// QA lane benchmark: turns a codex-delegate lane folder (result.json + events.jsonl)
// plus the run folder it wrote into comparable execution metrics, so every QA run
// (Run 03 onwards) can be compared with the baseline in qa/QA-PERFORMANCE-BENCHMARK.md.
//
//   node tools/e2e/bench/lane-metrics.mjs --lane <laneDir> [--lane <laneDir> …]
//        [--run <runDir>] [--prefix AR] [--cases 6] [--label "Part 1 old style"] [--json]
//
// Several --lane folders are summed (a lane resumed with --session writes a new folder).
// --prefix limits the run-folder artifact counts to files whose name starts with that
// stage prefix (e.g. AR, QA, QB); without --run artifact counts are "unavailable".
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const lanes = opt('lane')
const runDir = opt('run')[0]
const prefix = opt('prefix')[0] ?? ''
const cases = Number(opt('cases')[0] ?? NaN)
const label = opt('label')[0] ?? lanes.join(' + ')
if (lanes.length === 0) {
  console.error('usage: lane-metrics.mjs --lane <laneDir> [--run <runDir>] [--prefix AR] [--cases N]')
  process.exit(2)
}

const SCRIPT_RE = /\.(mjs|cjs|js|ts)$/
const ACTION_RE = /tools\/e2e\/actions\/[^/]+\.ts$/

let wallMs = 0
const models = new Set()
let commands = 0
let failed = 0
const scriptRuns = new Map() // script path -> run count
const createdScripts = new Set()
const editedScripts = new Set()
const actionFiles = new Set()
let unavailableWall = false

for (const lane of lanes) {
  const resultPath = path.join(lane, 'result.json')
  if (existsSync(resultPath)) {
    const r = JSON.parse(readFileSync(resultPath, 'utf8'))
    models.add(`${r.model}/${r.effort}`)
    if (r.startedAt && r.finishedAt) wallMs += Date.parse(r.finishedAt) - Date.parse(r.startedAt)
    else unavailableWall = true
  } else unavailableWall = true
  for (const line of readFileSync(path.join(lane, 'events.jsonl'), 'utf8').split('\n')) {
    if (!line.trim()) continue
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e.type !== 'item.completed' || !e.item) continue
    const it = e.item
    if (it.type === 'command_execution') {
      commands++
      if (it.exit_code !== undefined && it.exit_code !== null && String(it.exit_code) !== '0') failed++
      // a script execution = node/tsx/pnpm exec tsx <file>
      const m = String(it.command).match(/(?:node|tsx)\s+(?:--[\w-]+(?:=\S+)?\s+)*['"]?([^\s'"]+\.(?:mjs|cjs|js|ts))/)
      if (m) scriptRuns.set(m[1], (scriptRuns.get(m[1]) ?? 0) + 1)
    } else if (it.type === 'file_change') {
      for (const c of it.changes ?? []) {
        if (ACTION_RE.test(c.path)) actionFiles.add(c.path)
        else if (SCRIPT_RE.test(c.path) && /\/scripts\//.test(c.path)) {
          if (c.kind === 'add') createdScripts.add(c.path)
          else editedScripts.add(c.path)
        }
      }
    }
  }
}

const reruns = [...scriptRuns.values()].reduce((s, n) => s + Math.max(0, n - 1), 0)

function countFiles(dir) {
  if (!runDir) return null
  const full = path.join(runDir, dir)
  if (!existsSync(full)) return 0
  let n = 0
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (!prefix || f.startsWith(prefix)) n++
    }
  }
  walk(full)
  return n
}

// Shared actions used: action function names referenced by the lane's scenario scripts.
let actionsUsed = null
if (runDir && existsSync(path.join(runDir, 'scripts'))) {
  const used = new Set()
  for (const f of readdirSync(path.join(runDir, 'scripts'))) {
    if (prefix && !f.startsWith(prefix) && !f.toLowerCase().startsWith(prefix.toLowerCase())) continue
    if (!SCRIPT_RE.test(f)) continue
    const src = readFileSync(path.join(runDir, 'scripts', f), 'utf8')
    if (!/actions/.test(src)) continue
    for (const m of src.matchAll(/\b([a-z]\d{1,2})\.([a-zA-Z]\w+)\s*\(/g)) used.add(`${m[1]}.${m[2]}`)
  }
  actionsUsed = [...used].sort()
}

// Files in <run>/scripts with the prefix, however they were written (file edit or shell
// heredoc): the disposable-script count. SQL files are counted separately.
let runScriptFiles = null
let runSqlFiles = null
if (runDir && existsSync(path.join(runDir, 'scripts'))) {
  const files = readdirSync(path.join(runDir, 'scripts')).filter((f) => !prefix || f.toLowerCase().startsWith(prefix.toLowerCase()) || f.toLowerCase().startsWith(`stage-${prefix.toLowerCase()}`) || f.toLowerCase().startsWith(`${prefix.toLowerCase()}-`))
  runScriptFiles = files.filter((f) => /\.(mjs|cjs|js|ts|mts|sh|py)$/.test(f)).length
  runSqlFiles = files.filter((f) => f.endsWith('.sql')).length
}

const shots = countFiles('screenshots')
const traces = countFiles('traces')
const data = countFiles('data')
const metrics = {
  label,
  models: [...models].join(', ') || 'unavailable',
  wallMinutes: unavailableWall ? 'unavailable' : Math.round(wallMs / 60000),
  shellCommands: commands,
  failedCommands: failed,
  scriptReruns: reruns,
  runScriptsCreated: createdScripts.size,
  runScriptFilesInFolder: runScriptFiles ?? 'unavailable',
  runSqlFilesInFolder: runSqlFiles ?? 'unavailable',
  runScriptsEditedAfterCreate: [...editedScripts].filter((p) => createdScripts.has(p)).length,
  sharedActionFilesTouched: actionFiles.size,
  sharedActionsUsed: actionsUsed === null ? 'unavailable' : actionsUsed.length,
  sharedActionNames: actionsUsed ?? [],
  evidence: runDir ? { screenshots: shots, traces, dataFiles: data, total: shots + traces + data } : 'unavailable',
  businessCases: Number.isFinite(cases) ? cases : 'unavailable',
  commandsPerCase: Number.isFinite(cases) && cases > 0 ? Math.round(commands / cases) : 'unavailable',
}

if (args.includes('--json')) console.log(JSON.stringify(metrics, null, 2))
else for (const [k, v] of Object.entries(metrics)) console.log(`${k}: ${Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : v}`)
