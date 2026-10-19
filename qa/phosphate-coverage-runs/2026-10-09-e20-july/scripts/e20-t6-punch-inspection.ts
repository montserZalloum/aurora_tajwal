// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t6 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 T-6 inspection refuses a non-E20 QA database.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const subject = reference.employees.find((item) => item.alias?.value === 'E20')
if (!subject?.name?.value) throw new Error('E20 source reference name was unavailable for the in-memory T-6 selector.')
const displayName = subject.name.value
const dates = ['2026-07-10', '2026-07-11', '2026-07-12', '2026-07-23']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

function value(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) if (row[key] !== undefined && row[key] !== null) return row[key]
  return undefined
}

function localTime(value: unknown): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}:${values.second}+03:00`
}

try {
  const page = await loginAs(context, 'U-140', config)
  const output = []
  for (const date of dates) {
    const result = await t6.readPunchesForPersonDay(page, { alias: displayName, date }, { config })
    const rows = result.rows as Array<Record<string, unknown>>
    const deviceAliases = new Map<string, string>()
    const deviceAliasFor = (row: Record<string, unknown>) => {
      const raw = value(row, 'device_name', 'device_label', 'device_code', 'device_id', 'device')
      if (raw === undefined) return 'unknown-device'
      const key = String(raw)
      if (!deviceAliases.has(key)) deviceAliases.set(key, `device-${deviceAliases.size + 1}`)
      return deviceAliases.get(key)!
    }
    const timeById = new Map(rows.flatMap((row) => typeof row.id === 'string' ? [[row.id, localTime(value(row, 'punched_at', 'occurred_at', 'punch_at'))] as const] : []))
    const availableIn = new Set(result.availableIn)
    const availableOut = new Set(result.availableOut)
    const punches = rows.map((row) => ({
      time: localTime(value(row, 'punched_at', 'occurred_at', 'punch_at')),
      direction: value(row, 'punch_state', 'direction') ?? null,
      device: deviceAliasFor(row),
      cleaningState: value(row, 'cleaning_state') ?? null,
      paired: value(row, 'paired') === true,
      resolutionStatus: value(row, 'resolution_status') ?? null,
      availableIn: typeof row.id === 'string' && availableIn.has(row.id),
      availableOut: typeof row.id === 'string' && availableOut.has(row.id),
    }))
    const pairs = (result.pairs as Array<Record<string, unknown>>).map((pair) => {
      const inId = value(pair, 'in_event_id', 'check_in_event_id')
      const outId = value(pair, 'out_event_id', 'check_out_event_id')
      const inTime = typeof inId === 'string' ? timeById.get(inId) ?? null : localTime(value(pair, 'in_punched_at', 'in_at'))
      const outTime = typeof outId === 'string' ? timeById.get(outId) ?? null : localTime(value(pair, 'out_punched_at', 'out_at'))
      const seconds = inTime && outTime ? (Date.parse(outTime) - Date.parse(inTime)) / 1000 : null
      return { inTime, outTime, durationSeconds: Number.isFinite(seconds) ? seconds : null }
    })
    output.push({
      alias: 'E20', date,
      rawPunches: punches,
      pairs,
      availableUnpairedInCount: result.availableIn.length,
      availableUnpairedOutCount: result.availableOut.length,
      repairModes: result.repairModes,
      unpairReplaceControls: result.unpairReplaceControls,
      totals: Object.fromEntries(Object.entries(result.totals).filter(([, v]) => typeof v === 'number')),
      pairFieldNames: Object.keys((result.pairs as Array<Record<string, unknown>>)[0] ?? {}).sort(),
      punchFieldNames: Object.keys(rows[0] ?? {}).sort(),
    })
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-t6-punch-inspection.json`, `${JSON.stringify({ build_commit: buildCommit, actor_role: 'project_manager_reviewer', source: 'T-6 readPunchesForPersonDay action; values redacted to date/time/direction/device alias/pair status', days: output }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, days: output })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
