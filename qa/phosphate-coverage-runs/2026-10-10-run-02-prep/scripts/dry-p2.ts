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
const runDir = path.resolve(config.worktree, 'qa/phosphate-coverage-runs/2026-10-10-run-02-prep')
const guardPath = path.join(runDir, 'scripts/guard-db.sh')
if (config.expectedDb !== 'tajwal_qa_phos_run02_dry') throw new Error('Dry P-2 requires the allowlisted disposable Run-02 clone.')

function guardUi() {
  execFileSync('bash', [guardPath, '--api', '--app'], { stdio: 'inherit', env: process.env })
}
function read(sql: string, name: string) {
  return readonlyQuery(sql, { name, config }).result.trim()
}

const attendanceCount = Number(read("SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01'", 'dry-p2-no-july-attendance'))
if (attendanceCount !== 0) throw new Error('Dry P-2 precondition failed: July attendance must remain unimported.')
const configReadback = JSON.parse(read(`SELECT json_build_object(
  'phosphateProfile',(SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='PH-001' AND sp.code='PHOSPHATE'),
  'profileOvertimeRules',(SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule r ON r.rule_set_id=sp.rule_set_id WHERE s.code='PH-001' AND sp.code='PHOSPHATE' AND r.kind IN ('ot_rule','ot_authorization')),
  'ssBounds',(SELECT count(*) FROM ss_wage_bound WHERE valid_from IN (DATE '2025-01-01',DATE '2026-01-01')),
  'accountingPeriods',(SELECT count(*) FROM accounting_period),
  'leaveTiers',(SELECT json_object_agg(code,tier_count) FROM (SELECT lt.code,count(t.sequence)::int AS tier_count FROM leave_type lt LEFT JOIN leave_tier t ON t.leave_type_id=lt.id WHERE lt.code IN ('ANNUAL','SICK') GROUP BY lt.code) tiers),
  'workflowReasons',(SELECT count(*) FROM reason_code WHERE domain='workflow' AND code LIKE 'RC-W%'),
  'incomeTaxBrackets',(SELECT count(*) FROM income_tax_bracket)
)::text`, 'dry-p2-config-readiness')) as { phosphateProfile: number; profileOvertimeRules: number; ssBounds: number; accountingPeriods: number; leaveTiers: Record<string, number>; workflowReasons: number; incomeTaxBrackets: number }
if (configReadback.phosphateProfile !== 1 || configReadback.profileOvertimeRules !== 2 || configReadback.ssBounds !== 2 || configReadback.leaveTiers?.ANNUAL !== 1 || configReadback.leaveTiers?.SICK !== 3 || configReadback.workflowReasons !== 7 || configReadback.incomeTaxBrackets !== 0) {
  throw new Error('Dry P-2 setup configuration readback is incomplete before the payroll attempt.')
}
const departmentId = read("SELECT id FROM department WHERE code='PHOSPHATE'", 'dry-p2-phosphate-department')
if (!departmentId) throw new Error('Dry P-2 could not resolve the PHOSPHATE department.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let evidence: Record<string, unknown> = {
  database: config.expectedDb,
  month: '2026-07',
  scopeCode: 'PHOSPHATE',
  julyAttendanceRows: attendanceCount,
  configReadback,
  selected: false,
  observed: null,
  expected: { refusal: 'BlockingItems', kinds: ['unapproved_days'], configurationBlockers: [], http500: false },
}
try {
  guardUi()
  const payroll = await loginAs(context, 'U-104', config)
  guardUi()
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
          outcome: 'product-or-oracle-mismatch',
          errorKind: 'MONTH_NOT_AVAILABLE',
          status: null,
          code,
          blockerKinds: [],
          itemSummaries: [],
          unassessedGapCounts: {},
          readinessRead: false,
          paymentAttempted: false,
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

const observed = evidence.observed as { outcome?: string; errorKind?: string; status?: number | null; code?: string | null; blockerKinds?: string[]; unassessedGapCounts?: Record<string, number>; haltKinds?: Array<{ kind: string; count: number }>; availableMonths?: string[]; readinessRead?: boolean; paymentAttempted?: boolean } | null
const isExpectedBlockingItems = observed?.code === 'BlockingItems'
  && JSON.stringify(observed.blockerKinds ?? []) === JSON.stringify(['unapproved_days'])
const configBlockerKinds = new Set(['ss_pot_missing', 'no_rule', 'ambiguous_rule', 'required_seconds_zero', 'pay_model_error'])
const haltKinds = (observed?.haltKinds ?? []).map((row) => row.kind)
const observedKinds = [...(observed?.blockerKinds ?? []), ...haltKinds]
const hasConfigurationBlocker = observedKinds.some((kind) => configBlockerKinds.has(kind))
const incomeTaxAccepted = configReadback.incomeTaxBrackets === 0
const incomeTaxHaltObserved = haltKinds.includes('tax_brackets_empty')
const http500 = observed?.status === 500
const expectationMatch = isExpectedBlockingItems && !hasConfigurationBlocker && !http500 && attendanceCount === 0
const nonProductFailure = observed?.outcome === 'harness-error' || observed?.outcome === 'environment-error'

evidence = {
  ...evidence,
  comparison: {
    expectationMatch,
    hasConfigurationBlocker,
    http500,
    incomeTaxAccepted,
    incomeTaxHaltObserved,
    resultClass: http500 || hasConfigurationBlocker ? 'setup-failure' : nonProductFailure ? observed?.outcome : expectationMatch ? 'pass' : 'product-or-oracle-mismatch',
  },
}
const out = path.join(runDir, 'data/dry-p2-readiness.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`DRY P-2 database=${config.expectedDb} selected=${evidence.selected} attendance=${attendanceCount} outcome=${observed?.outcome ?? 'unknown'} code=${observed?.code ?? 'none'} availableMonths=${(evidence.availableMonths as string[] | undefined)?.join(',') || 'unread'} blockerKinds=${(observed?.blockerKinds ?? []).join(',') || 'none'} configBlocker=${hasConfigurationBlocker} http500=${http500} expectationMatch=${expectationMatch}\n`)
if (!expectationMatch || http500 || hasConfigurationBlocker || nonProductFailure) process.exitCode = 1
