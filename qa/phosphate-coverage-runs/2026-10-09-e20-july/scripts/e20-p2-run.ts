// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Start the July payment run in P-2 as U-104. Persist only the E20 alias and safe blocker aggregates.
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loadConfig } from '@tajwal/e2e/config'
import { loginAs } from '@tajwal/e2e/auth'
import { p2 } from '@tajwal/e2e/actions'
import { ProductError } from '@tajwal/e2e/errors'

const buildCommit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P-2 run refuses a non-E20 clone.')

type RefEmployee = { alias?: unknown; name?: unknown }
function valueOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'value' in value && typeof (value as { value?: unknown }).value === 'string') {
    return (value as { value: string }).value
  }
  return ''
}
function normalize(value: string): string {
  return value.normalize('NFKC').replace(/[\u061c\u200e\u200f\u202a-\u202e]/gi, '').replace(/\s+/g, ' ').trim()
}
const reference = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json', 'utf8')) as { employees: RefEmployee[] }
const aliasByName = new Map<string, string>()
let e20Name = ''
for (const employee of reference.employees) {
  const alias = valueOf(employee.alias)
  const name = valueOf(employee.name)
  if (alias && name) aliasByName.set(normalize(name), alias)
  if (alias === 'E20') e20Name = name
}
if (!e20Name) throw new Error('The external cohort reference does not identify E20.')

function summarizeBlockers(items: unknown) {
  if (!Array.isArray(items)) return { item_count: 0, kinds: {}, items: [] }
  const kinds: Record<string, number> = {}
  const safeItems = items.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const item = raw as Record<string, unknown>
    const kind = typeof item.kind === 'string' ? item.kind : 'unknown'
    kinds[kind] = (kinds[kind] ?? 0) + 1
    const days = Array.isArray(item.days)
      ? item.days.filter((day): day is Record<string, unknown> => Boolean(day && typeof day === 'object'))
      : []
    const dayKeys = new Set<string>()
    const daysByAlias = new Map<string, Array<string | null>>()
    let unmappedDayCount = 0
    for (const day of days) {
      Object.keys(day).forEach((key) => dayKeys.add(key))
      const name = [day.person_name_ar, day.employee_name_ar, day.name_ar].find((value): value is string => typeof value === 'string')
      const alias = name ? aliasByName.get(normalize(name)) : undefined
      const date = typeof day.entry_date === 'string' ? day.entry_date : typeof day.date === 'string' ? day.date : null
      if (!alias) {
        unmappedDayCount += 1
        continue
      }
      const aliasDates = daysByAlias.get(alias) ?? []
      aliasDates.push(date)
      daysByAlias.set(alias, aliasDates)
    }
    const e20Dates = daysByAlias.get('E20') ?? []
    return [{
      kind,
      ...(typeof item.owner_role === 'string' ? { owner_role: item.owner_role } : {}),
      ...(typeof item.day_count === 'number' ? { day_count: item.day_count } : {}),
      day_rows: days.length,
      e20_dates: e20Dates,
      days_by_alias: Object.fromEntries([...daysByAlias.entries()].sort(([a], [b]) => a.localeCompare(b))),
      unmapped_day_count: unmappedDayCount,
      day_field_keys: [...dayKeys].sort(),
    }]
  })
  return { item_count: safeItems.length, kinds, items: safeItems }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const attempt = await p2.startPayment(page, { month: '2026-07', scope: 'الفوسفات' }, { config })
  let safeResult: Record<string, unknown>
  if (attempt.refused) {
    const details = attempt.details as Record<string, unknown>
    safeResult = {
      build_commit: buildCommit,
      database: config.expectedDb,
      period: '2026-07',
      scope: 'الفوسفات',
      stage: 'payment',
      actor: 'U-104',
      outcome: 'refused',
      http_status: attempt.status,
      code: attempt.code,
      message: attempt.message,
      blockers: summarizeBlockers(details.items),
      detail_keys: Object.keys(details).sort(),
      class: 'pending-cause-review',
    }
  } else {
    const response = attempt.response as Record<string, unknown>
    safeResult = {
      build_commit: buildCommit,
      database: config.expectedDb,
      period: '2026-07',
      scope: 'الفوسفات',
      stage: 'payment',
      actor: 'U-104',
      outcome: 'started',
      run_id: response.run_id ?? response.id ?? null,
      sequence: response.sequence ?? null,
      run_status: response.status ?? null,
      version_kind: response.version_kind ?? 'payment',
    }
  }
  writeFileSync(`${config.runDir}/system/e20-payroll-run.json`, `${JSON.stringify(safeResult, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safeResult)}\n`)
} catch (error) {
  const product = error instanceof ProductError ? error : null
  const payload = product?.payload && typeof product.payload === 'object' ? product.payload as Record<string, unknown> : {}
  const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
  const safeFailure = {
    build_commit: buildCommit,
    database: config.expectedDb,
    period: '2026-07',
    scope: 'الفوسفات',
    stage: 'payment',
    actor: 'U-104',
    outcome: 'error',
    error_kind: product?.kind ?? (error instanceof Error ? error.name : 'UnknownError'),
    ...(product?.status ? { http_status: product.status } : {}),
    ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
    ...(typeof payload.messageAr === 'string' ? { message: payload.messageAr } : {}),
    blockers: summarizeBlockers(details.items),
    detail_keys: Object.keys(details).sort(),
  }
  writeFileSync(`${config.runDir}/system/e20-payroll-run.json`, `${JSON.stringify(safeFailure, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safeFailure)}\n`)
  if (!product || product.kind !== 'API_NON_2XX') throw error
} finally {
  await closeContext(context)
  await browser.close()
}
