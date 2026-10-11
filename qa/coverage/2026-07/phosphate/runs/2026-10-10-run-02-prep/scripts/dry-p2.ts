import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../tools/e2e/sql.js'
import * as p2 from '../../../../tools/e2e/actions/p2.js'

const config = loadConfig()
const runDir = path.resolve(config.worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep')
const guardPath = path.join(runDir, 'scripts/guard-db.sh')
if (config.expectedDb !== 'tajwal_qa_phos_run02_dry') throw new Error('Dry P-2 requires the allowlisted disposable Run-02 clone.')

function guardUi() {
  execFileSync('bash', [guardPath, '--api', '--app'], { stdio: 'inherit', env: process.env })
}
function read(sql: string, name: string) {
  return readonlyQuery(sql, { name, config }).result.trim()
}

const attendanceRecordCount = Number(read('SELECT count(*) FROM attendance_record', 'dry-p2-no-attendance-records'))
const julyAttendanceCount = Number(read("SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01'", 'dry-p2-no-july-attendance'))
if (attendanceRecordCount !== 0 || julyAttendanceCount !== 0) throw new Error('Dry P-2 precondition failed: attendance must remain unimported.')
const configReadback = JSON.parse(read(`SELECT json_build_object(
  'phosphateProfile',(SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='PH-001' AND sp.code='PHOSPHATE'),
  'profileOvertimeRules',(SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule r ON r.rule_set_id=sp.rule_set_id WHERE s.code='PH-001' AND sp.code='PHOSPHATE' AND r.kind IN ('ot_rule','ot_authorization')),
  'ssBounds',(SELECT count(*) FROM ss_wage_bound WHERE valid_from IN (DATE '2025-01-01',DATE '2026-01-01')),
  'accountingPeriods',(SELECT count(*) FROM accounting_period),
  'leaveTiers',(SELECT json_object_agg(code,tier_count) FROM (SELECT lt.code,count(t.sequence)::int AS tier_count FROM leave_type lt LEFT JOIN leave_tier t ON t.leave_type_id=lt.id WHERE lt.code IN ('ANNUAL','SICK') GROUP BY lt.code) tiers),
  'workflowReasons',(SELECT count(*) FROM reason_code WHERE domain='workflow' AND code LIKE 'RC-W%'),
  'incomeTaxBrackets',(SELECT count(*) FROM income_tax_bracket)
)::text`, 'dry-p2-config-readiness')) as { phosphateProfile: number; profileOvertimeRules: number; ssBounds: number; accountingPeriods: number; leaveTiers: Record<string, number>; workflowReasons: number; incomeTaxBrackets: number }
if (configReadback.phosphateProfile !== 1 || configReadback.profileOvertimeRules !== 2 || configReadback.ssBounds !== 2 || configReadback.accountingPeriods !== 0 || configReadback.leaveTiers?.ANNUAL !== 1 || configReadback.leaveTiers?.SICK !== 3 || configReadback.workflowReasons !== 7 || configReadback.incomeTaxBrackets !== 0) {
  throw new Error('Dry P-2 setup configuration readback is incomplete before the payroll attempt.')
}
const departmentId = read("SELECT id FROM department WHERE code='PHOSPHATE'", 'dry-p2-phosphate-department')
if (!departmentId) throw new Error('Dry P-2 could not resolve the PHOSPHATE department.')

const ammanParts = new Map(new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit',
}).formatToParts(new Date()).map((part) => [part.type, part.value]))
const currentYearMonth = `${ammanParts.get('year')}-${ammanParts.get('month')}`
function shiftYearMonth(month: string, delta: number): string {
  const [year, value] = month.split('-').map(Number)
  const index = year! * 12 + value! - 1 + delta
  return `${Math.floor(index / 12)}-${String(((index % 12) + 12) % 12 + 1).padStart(2, '0')}`
}
function monthsBetween(from: string, to: string): string[] {
  const result: string[] = []
  let cursor = from
  while (cursor <= to) {
    result.push(cursor)
    cursor = shiftYearMonth(cursor, 1)
  }
  return result
}
const fallbackFloor = shiftYearMonth(currentYearMonth, -2)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const http500Responses: string[] = []
let evidence: Record<string, unknown> = {
  database: config.expectedDb,
  month: '2026-07',
  scopeCode: 'PHOSPHATE',
  currentYearMonth,
  fallbackFloor,
  attendanceRecordRows: attendanceRecordCount,
  julyAttendanceRows: julyAttendanceCount,
  configReadback,
  configPreflight: 'pass',
  selected: false,
  periodsEnvelope: null,
  observed: null,
  expected: {
    rule: 'R02-008',
    earliestYearMonth: fallbackFloor,
    attendanceRecordRows: 0,
    accountingPeriods: 0,
    julyInPicker: false,
    blockingItemsCheck: 'deferred to Run-02 stage 1 after July import',
    configurationBlockers: [],
    http500: false,
  },
}
try {
  guardUi()
  const payroll = await loginAs(context, 'U-104', config)
  guardUi()
  payroll.on('response', (response) => {
    if (response.status() === 500) http500Responses.push(new URL(response.url()).pathname)
  })
  let periodsEnvelope: { status: number; earliestYearMonth: string | null; error?: string } = {
    status: 0,
    earliestYearMonth: null,
  }
  try {
    periodsEnvelope = await payroll.evaluate(async (url) => {
      const response = await fetch(url, { credentials: 'include' })
      let payload: unknown = null
      try { payload = await response.json() } catch { /* preserve status when a server error is not JSON */ }
      const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
      return {
        status: response.status,
        earliestYearMonth: typeof body.earliest_year_month === 'string' ? body.earliest_year_month : null,
      }
    }, `${config.appUrl.replace(/\/$/, '')}/api/payroll/periods?from=${currentYearMonth}&to=${currentYearMonth}&page=1&limit=50`)
  } catch (error) {
    periodsEnvelope = {
      status: 0,
      earliestYearMonth: null,
      error: error instanceof Error ? error.name : 'UnknownError',
    }
  }
  evidence = { ...evidence, periodsEnvelope }
  let julyAvailable = false
  try {
    const selected = await p2.selectPeriod(payroll, { month: '2026-07', scope: departmentId }, {
      config, evidence: 'none', evidenceKey: 'setup-p2-july-selected',
    })
    if (!selected.value.endsWith('|2026-07')) throw new Error('P-2 selected a month other than July 2026.')
    julyAvailable = true
    evidence = { ...evidence, selected: true }
  } catch (error) {
    const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object'
      ? error.payload as Record<string, unknown>
      : null
    const code = payload && typeof payload.code === 'string' ? payload.code : null
    if (error instanceof ProductError && code === 'payroll_month_unavailable') {
      const availableMonths = Array.isArray(payload?.availableMonths)
        ? payload.availableMonths.filter((month): month is string => typeof month === 'string')
        : []
      evidence = {
        ...evidence,
        availableMonths,
        observed: {
          outcome: 'expected-no-payroll-month',
          errorKind: 'MONTH_NOT_AVAILABLE',
          status: null,
          code,
          blockerKinds: null,
          itemSummaries: [],
          unassessedGapCounts: {},
          readinessRead: false,
          paymentAttempted: false,
          blockerCheck: 'deferred to Run-02 stage 1 after July import',
        },
      }
    } else {
      throw error
    }
  }

  if (julyAvailable) {
    guardUi()
    try {
      const run = await p2.runPayroll(payroll, { month: '2026-07', scope: departmentId, stage: 'payment' }, {
        config, evidence: 'none', evidenceKey: 'setup-p2-july-payment-attempt',
      })
      const haltKinds = run.id
        ? JSON.parse(read(`SELECT COALESCE(json_agg(json_build_object('kind',halt_reason,'count',n) ORDER BY halt_reason),'[]'::json)::text FROM (
            SELECT halt_reason,count(*)::int AS n FROM payslip WHERE payroll_run_id='${run.id}' AND halt_reason IS NOT NULL GROUP BY halt_reason
          ) h`, 'dry-p2-payslip-halt-kinds')) as Array<{ kind: string; count: number }>
        : []
      evidence = {
        ...evidence,
        observed: { outcome: 'started', status: run.status, haltKinds, paymentAttempted: true, readinessRead: true },
      }
    } catch (error) {
      const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object'
        ? error.payload as Record<string, unknown>
        : null
      const code = payload && typeof payload.code === 'string' ? payload.code : null
    const details = payload && payload.details && typeof payload.details === 'object'
      ? payload.details as Record<string, unknown>
      : null
    const rawItems = Array.isArray(details?.items) ? details.items : []
    const itemSummaries = rawItems.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const row = item as Record<string, unknown>
      return [{
        kind: typeof row.kind === 'string' ? row.kind : 'unknown',
        dayCount: typeof row.day_count === 'number' ? row.day_count : null,
        reasonCounts: row.reason_counts && typeof row.reason_counts === 'object' ? row.reason_counts : null,
      }]
    })
    const blockerKinds = rawItems.flatMap((item) => item && typeof item === 'object' && typeof (item as Record<string, unknown>).kind === 'string'
      ? [(item as Record<string, unknown>).kind as string]
      : []).sort()
    const unassessedGapCounts: Record<string, number> = {}
    if (Array.isArray(details?.gaps)) {
      for (const gap of details.gaps) {
        if (!gap || typeof gap !== 'object') continue
        const kind = (gap as Record<string, unknown>).gap
        if (typeof kind === 'string') unassessedGapCounts[kind] = (unassessedGapCounts[kind] ?? 0) + 1
      }
    }
      evidence = {
        ...evidence,
        observed: {
          outcome: error instanceof ProductError ? 'product-refusal' : error instanceof HarnessError ? 'harness-error' : 'environment-error',
        errorKind: error instanceof ProductError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
        status: error instanceof ProductError ? error.status ?? null : null,
        code,
          blockerKinds,
          itemSummaries,
          unassessedGapCounts,
          readinessRead: true,
          paymentAttempted: true,
        },
      }
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const observed = evidence.observed as { outcome?: string; errorKind?: string; status?: number | null; code?: string | null; blockerKinds?: string[] | null; unassessedGapCounts?: Record<string, number>; haltKinds?: Array<{ kind: string; count: number }>; availableMonths?: string[]; readinessRead?: boolean; paymentAttempted?: boolean } | null
const configBlockerKinds = new Set(['ss_pot_missing', 'no_rule', 'ambiguous_rule', 'required_seconds_zero', 'pay_model_error'])
const haltKinds = (observed?.haltKinds ?? []).map((row) => row.kind)
const observedKinds = [...(observed?.blockerKinds ?? []), ...haltKinds]
const hasConfigurationBlocker = observedKinds.some((kind) => configBlockerKinds.has(kind))
const incomeTaxAccepted = configReadback.incomeTaxBrackets === 0
const incomeTaxHaltObserved = haltKinds.includes('tax_brackets_empty')
const periodsEnvelope = evidence.periodsEnvelope as { status?: number; earliestYearMonth?: string | null } | null
const expectedMonths = monthsBetween(fallbackFloor, currentYearMonth)
const availableMonths = (evidence.availableMonths as string[] | undefined) ?? []
const julyAbsent = !availableMonths.includes('2026-07')
const pickerMatchesFallbackWindow = JSON.stringify(availableMonths) === JSON.stringify(expectedMonths)
const noPayrollData = attendanceRecordCount === 0 && configReadback.accountingPeriods === 0
const periodsEnvelopePass = periodsEnvelope?.status === 200 && periodsEnvelope.earliestYearMonth === fallbackFloor
const expectedMissingMonth = observed?.outcome === 'expected-no-payroll-month' && observed.code === 'payroll_month_unavailable'
const http500 = observed?.status === 500 || periodsEnvelope?.status === 500 || http500Responses.length > 0
const configPreflightPass = configReadback.phosphateProfile === 1 && configReadback.profileOvertimeRules === 2 && configReadback.ssBounds === 2 && configReadback.leaveTiers?.ANNUAL === 1 && configReadback.leaveTiers?.SICK === 3 && configReadback.workflowReasons === 7 && incomeTaxAccepted && !hasConfigurationBlocker
const expectationMatch = configPreflightPass && noPayrollData && periodsEnvelopePass && julyAbsent && pickerMatchesFallbackWindow && expectedMissingMonth && !http500
const nonProductFailure = observed?.outcome === 'harness-error' || observed?.outcome === 'environment-error'

evidence = {
  ...evidence,
  comparison: {
    expectationMatch,
    configPreflightPass,
    noPayrollData,
    periodsEnvelopePass,
    expectedEarliestYearMonth: fallbackFloor,
    observedEarliestYearMonth: periodsEnvelope?.earliestYearMonth ?? null,
    julyAbsent,
    pickerMatchesFallbackWindow,
    blockingItemsCheck: 'deferred to Run-02 stage 1 after July import',
    hasConfigurationBlocker,
    http500,
    http500Responses,
    incomeTaxAccepted,
    incomeTaxHaltObserved,
    resultClass: http500 || hasConfigurationBlocker ? 'setup-failure' : nonProductFailure ? observed?.outcome : expectationMatch ? 'pass' : 'setup-or-harness-failure',
  },
}
const out = path.join(runDir, 'data/dry-p2-readiness.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`DRY P-2 database=${config.expectedDb} selected=${evidence.selected} attendance=${attendanceRecordCount} accountingPeriods=${configReadback.accountingPeriods} earliest=${periodsEnvelope?.earliestYearMonth ?? 'unread'} expectedEarliest=${fallbackFloor} outcome=${observed?.outcome ?? 'unknown'} code=${observed?.code ?? 'none'} availableMonths=${availableMonths.join(',') || 'unread'} blockerKinds=${(observed?.blockerKinds ?? []).join(',') || 'deferred'} configBlocker=${hasConfigurationBlocker} http500=${http500} expectationMatch=${expectationMatch}\n`)
if (!expectationMatch || http500 || hasConfigurationBlocker || nonProductFailure) process.exitCode = 1
