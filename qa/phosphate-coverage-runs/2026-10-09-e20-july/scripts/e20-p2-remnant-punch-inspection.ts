// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2, t6 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Blocker inspection refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const nameByAlias = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : []))
const aliasByName = new Map([...nameByAlias.entries()].map(([alias, name]) => [name, alias]))
const targets = [
  ...['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-28', '2026-07-30', '2026-07-31'].map((date) => ({ alias: 'E04', date })),
  { alias: 'E05', date: '2026-07-22' },
  ...['2026-07-15', '2026-07-27', '2026-07-31'].map((date) => ({ alias: 'E25', date })),
  ...['2026-07-01', '2026-07-31'].flatMap((date) => [{ alias: 'E37', date }, { alias: 'E39', date }]),
]
const dates = [...new Set(targets.map((item) => item.date))]
const browser = await launchBrowser(config)
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })

function field(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) if (row[key] !== undefined && row[key] !== null) return row[key]
  return undefined
}
function localTime(value: unknown): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}:${values.second}+03:00`
}

try {
  const reviewer = await loginAs(reviewerContext, 'U-140', config)
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const sheetBlockers: Array<Record<string, unknown>> = []
  for (const date of dates) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config, evidence: 'none' })
    for (const blocker of readiness.blockers) {
      const alias = aliasByName.get(blocker.employee.display_name)
      if (alias && targets.some((target) => target.alias === alias && target.date === date)) {
        sheetBlockers.push({ alias, date, kind: blocker.kind, hasResolutionLink: Boolean(blocker.resolution) })
      }
    }
  }

  const inspected = []
  const deviceAliases = new Map<string, string>()
  const deviceAliasFor = (row: Record<string, unknown>) => {
    const raw = field(row, 'device_name', 'device_label', 'device_code', 'device_id', 'device')
    if (raw === undefined) return 'unknown-device'
    const key = String(raw)
    if (!deviceAliases.has(key)) deviceAliases.set(key, `device-${deviceAliases.size + 1}`)
    return deviceAliases.get(key)!
  }
  for (const target of targets) {
    const name = nameByAlias.get(target.alias)
    if (!name) throw new Error(`Source alias unavailable for ${target.alias}`)
    const result = await t6.readPunchesForPersonDay(reviewer, { alias: name, date: target.date }, { config, evidence: 'none' })
    const rows = result.rows as Array<Record<string, unknown>>
    const timeById = new Map(rows.flatMap((row) => typeof row.id === 'string' ? [[row.id, localTime(field(row, 'punched_at', 'occurred_at', 'punch_at'))] as const] : []))
    const punches = rows.map((row) => ({
      time: localTime(field(row, 'punched_at', 'occurred_at', 'punch_at')),
      direction: field(row, 'punch_state', 'direction') ?? null,
      device: deviceAliasFor(row),
      cleaningState: field(row, 'cleaning_state') ?? null,
      paired: field(row, 'paired') === true,
      resolutionStatus: field(row, 'resolution_status') ?? null,
      availableIn: typeof row.id === 'string' && result.availableIn.includes(row.id),
      availableOut: typeof row.id === 'string' && result.availableOut.includes(row.id),
    }))
    const pairs = (result.pairs as Array<Record<string, unknown>>).map((pair) => {
      const inId = field(pair, 'in_event_id', 'check_in_event_id')
      const outId = field(pair, 'out_event_id', 'check_out_event_id')
      const inTime = typeof inId === 'string' ? timeById.get(inId) ?? null : localTime(field(pair, 'in_punched_at', 'in_at'))
      const outTime = typeof outId === 'string' ? timeById.get(outId) ?? null : localTime(field(pair, 'out_punched_at', 'out_at'))
      const durationSeconds = inTime && outTime ? (Date.parse(outTime) - Date.parse(inTime)) / 1000 : null
      return { inTime, outTime, durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null }
    })
    inspected.push({ alias: target.alias, date: target.date, rawPunches: punches, pairs, totals: Object.fromEntries(Object.entries(result.totals).filter(([, value]) => typeof value === 'number')), availableUnpairedInCount: result.availableIn.length, availableUnpairedOutCount: result.availableOut.length })
  }
  const output = {
    build_commit: buildCommit,
    actor_role: 'project_manager_reviewer',
    source: 'T-2 readiness and T-6 readPunchesForPersonDay; read-only inspection, no pair repair or manual attendance submitted',
    sheet_blockers: sheetBlockers,
    days: inspected,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-p2-remnant-punch-inspection.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, sheet_blockers: sheetBlockers, days: inspected })}\n`)
} finally {
  await closeContext(reviewerContext)
  await closeContext(preparerContext)
  await browser.close()
}
