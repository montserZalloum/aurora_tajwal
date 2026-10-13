import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { a3, a13, a14, a18, b1, c1, p2, r5, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import type { ChainStationDraft } from '../../../../../../../tools/e2e/actions/a14.js'
import type { ActionPage } from '../../../../../../../tools/e2e/actions/types.js'
import { createDerivedWorkerContract, createTypedDerivedAttendance } from './scopeux-fixture-helpers.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2_noholder') {
  throw new HarnessError('CONFIGURATION', 'G24 refuses a database other than tajwal_qa_gx_b2_noholder.')
}

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = process.env.TAJWAL_E2E_G24_DEPARTMENT?.trim() || 'GX-B2-NOHOLDER-ATTENDANCE'
const DATE = '2026-07-07'
const BILLING_WITNESS_DATE = '2026-07-08'
const FRESH_REP = 'gx-a-u171a3'
const QA_PREFIX = process.env.TAJWAL_E2E_G24_QA_PREFIX?.trim() || 'QA-B2-NOHOLDER'
const SEEDED_CLIENT_REP = process.env.TAJWAL_E2E_G24_SEEDED_CLIENT_REP?.trim() || `${QA_PREFIX}-CLIENT`
const DEPARTMENT_HEAD_ACTOR = process.env.TAJWAL_E2E_G24_DEPARTMENT_HEAD_ACTOR?.trim() || `${QA_PREFIX}-DEPARTMENT-HEAD`
const DEPARTMENT_SUPERVISOR_ACTOR = process.env.TAJWAL_E2E_G24_SUPERVISOR_ACTOR?.trim() || `${QA_PREFIX}-SUPERVISOR`
const HR_FIXTURE_ACTOR = process.env.TAJWAL_E2E_G24_HR_ACTOR?.trim() || 'U-133'
const PROJECT_FIXTURE_ACTOR = process.env.TAJWAL_E2E_G24_PROJECT_ACTOR?.trim() || 'U-140'
const WORKER_ALIAS = 'D-NH'
const BILLING_WITNESS_ALIAS = 'D-NH-BILL'
const DERIVED_PACKAGE_NAME = 'GX-B2-NOHOLDER-DERIVED-PD714'
const DERIVED_ORDER_IDENTIFIER = 'QA-GX-B2-NH'
const REPORT_PATH = path.join(config.runDir, 'data/gx-b2-g24-no-holder.json')
const SOURCE_PAIR_PATH = path.join(config.runDir, 'data/scopeux-source-pair.json')
const CONVENTION_PATH = path.join(config.runDir, 'data/gx-b2-noholder-a10-convention.json')

type Station = {
  code: string
  label: string
  kind: ChainStationDraft['kind']
  required: boolean
  mode: ChainStationDraft['mode']
  sequence: number
}
type ChainFacts = { chainHash: string; stations: Station[] }
type Preflight = {
  oldAccountActive: boolean
  oldLinkOpen: boolean
  freshAccountActive: boolean
  freshLinkOpen: boolean
  seededClientAccountActive: boolean
  seededClientLinkOpen: boolean
  eligibleLinkedCount: number
}
type InstanceFacts = {
  instanceHash: string
  chainHash: string
  state: string
  currentStation: string | null
  cycle: number
  completed: boolean
}
type SourceContractTerms = {
  sourceAlias: string
  jobTitle: string
  jobTitleCode: string
  attendanceType: string
  payRate: string
  grade: string | null
  workPackage: string | null
  billingContractLabel: string | null
  commercialContractValidFrom: string
  commercialContractValidTo: string | null
  commercialContractCount: number
  targetWorkPackageNameCount: number
  sourceAttendanceBillable: boolean
}
type SourcePair = {
  entryDate: string
  inAt: string
  outAt: string
  durationSeconds: number
  sourceEventsPresent: boolean
  copiedWithoutClockChanges: boolean
}

class EnvironmentSetupError extends Error {
  readonly kind: string
  constructor(kind: string, message: string) {
    super(message)
    this.name = 'EnvironmentSetupError'
    this.kind = kind
  }
}

const report: Record<string, unknown> = {
  database: config.expectedDb,
  scenario: 'former-G24-PD-714',
  fixture: { client: 'CL-02', site: 'PHOS-SHD', department: DEPARTMENT, workerAlias: WORKER_ALIAS, date: DATE },
  classification: 'uncertain',
  result: 'not-run',
  cases: [],
  startedAt: new Date().toISOString(),
}
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
let currentCase = 'preflight'
let selectedSourceTerms: SourceContractTerms | null = null
let privateNoHolderContractId: string | null = null
let derivedPackageReady = false

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

function writeReport(): void {
  mkdirSync(path.dirname(REPORT_PATH), { recursive: true, mode: 0o700 })
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
}

async function captureMainCheckpoint(page: ActionPage, evidenceKey: string): Promise<boolean> {
  const main = page.locator('main')
  if (await main.count() !== 1 || !(await main.isVisible().catch(() => false))) return false
  const stem = evidenceKey.replace(/[^A-Za-z0-9_-]/g, '-')
  const screenshotPath = path.join(config.runDir, 'screenshots', `${stem}-main.png`)
  mkdirSync(path.dirname(screenshotPath), { recursive: true, mode: 0o700 })
  try {
    await main.screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

function sql(name: string, text: string): string {
  return readonlyQuery(text, { name, config }).result.trim()
}

function privateSql(name: string, text: string): string {
  const query = text.trim().replace(/;\s*$/, '')
  if (!/^(SELECT|WITH)\b/i.test(query) || query.includes(';')) {
    throw new HarnessError('CONFIGURATION', 'Private SQL reads accept exactly one SELECT or WITH query.')
  }
  return executePsql(config, `BEGIN READ ONLY;\n${query};\nROLLBACK;`, { applicationName: `gx-b2-private-${name}` }).trim()
}

function jsonResult<T>(name: string, text: string): T {
  const value = sql(name, text)
  if (!value) throw new HarnessError('CONFIGURATION', `Read-only SQL returned no row for ${name}.`)
  return JSON.parse(value) as T
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function sqlDate(value: string): string {
  return `DATE '${value}'`
}

function validationFieldNames(error: unknown): string[] {
  if (!(error instanceof ProductError) || !error.payload || typeof error.payload !== 'object') return []
  const found = new Set<string>()
  const safePath = (value: unknown): string | null => {
    const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split('.') : []
    if (!parts.length || parts.some((part) => typeof part !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(part))) return null
    return parts.join('.')
  }
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 8 || !value || typeof value !== 'object') return
    if (Array.isArray(value)) { for (const child of value) visit(child, depth + 1); return }
    const record = value as Record<string, unknown>
    for (const key of ['path', 'field']) {
      const candidate = safePath(record[key])
      if (candidate) found.add(candidate)
    }
    for (const [key, child] of Object.entries(record)) {
      if (['issues', 'errors', 'fields', 'details', 'error'].includes(key)) visit(child, depth + 1)
      else if (key === 'errors' && child && typeof child === 'object' && !Array.isArray(child)) {
        for (const field of Object.keys(child as Record<string, unknown>)) {
          if (/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(field)) found.add(field)
        }
      }
    }
  }
  visit(error.payload)
  return [...found].sort()
}

function safeError(error: unknown): { classification: string; kind: string; status: number | null; code: string | null; validationFieldNames?: string[] } {
  if (error instanceof EnvironmentSetupError) return { classification: 'environment', kind: error.kind, status: null, code: null }
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const code = typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
    const fields = validationFieldNames(error)
    return { classification: 'product', kind: error.kind, status: error.status ?? null, code, ...(fields.length ? { validationFieldNames: fields } : {}) }
  }
  if (error instanceof HarnessError) return { classification: 'harness', kind: error.kind, status: null, code: null }
  return { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown', status: null, code: null }
}

function productCode(error: unknown): string | null {
  if (!(error instanceof ProductError)) return null
  const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
  const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
  return typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
}

function hasToken(value: unknown, token: string): boolean {
  try { return JSON.stringify(value).includes(token) } catch { return false }
}

function conventionReadback(): {
  status: string
  database: string
  effectiveFrom: string
  activation?: { effectiveDateReadback?: boolean }
  activeReadback?: Array<{ attendanceType: string; multiplier: string; readback: boolean }>
} {
  try { return JSON.parse(readFileSync(CONVENTION_PATH, 'utf8')) as ReturnType<typeof conventionReadback> }
  catch { throw new HarnessError('CONFIGURATION', 'The A-10 CONVENTION run report is missing or unreadable.') }
}

function sourceContractTermsFromBillableAttendance(): SourceContractTerms {
  const value = sql('g24-source-billable-contract-terms', `
    WITH candidates AS (
      SELECT DISTINCT ON (ec.id)
        (regexp_match(p.name_ar, 'E[0-9]{2}'))[1] AS source_alias,
        jt.name_ar AS job_title,
        'PH-JT-05'::text AS job_title_code,
        ec.attendance_type,
        ec.pay_rate::text AS pay_rate,
        gr.name_ar AS grade,
        NULL::text AS work_package,
        NULL::text AS work_package_id,
        COALESCE(cc.contract_number, c.name_ar || ' — من ' || cc.valid_from::text) AS billing_contract_label,
        cc.valid_from::text AS commercial_contract_valid_from,
        cc.valid_to::text AS commercial_contract_valid_to,
        (SELECT count(*)::int FROM commercial_contract active_contract
          WHERE active_contract.client_id=c.id
            AND active_contract.valid_from<=${sqlDate(DATE)}
            AND (active_contract.valid_to IS NULL OR active_contract.valid_to>${sqlDate(DATE)})) AS commercial_contract_count,
        0::int AS target_work_package_name_count,
        ar.billable AS source_attendance_billable
      FROM attendance_record ar
      JOIN employment_contract ec ON ec.id=ar.employment_contract_id
      JOIN person p ON p.id=ec.person_id
      JOIN site s ON s.id=ec.site_id
      JOIN client c ON c.id=s.client_id
      JOIN department d ON d.id=ec.department_id
      JOIN job_title jt ON jt.id=ec.job_title_id
      LEFT JOIN grade gr ON gr.id=ec.grade_id
      JOIN LATERAL (
        SELECT contract.contract_number, contract.valid_from, contract.valid_to
          FROM commercial_contract contract
         WHERE contract.client_id=c.id
           AND contract.valid_from<=${sqlDate(DATE)}
           AND (contract.valid_to IS NULL OR contract.valid_to>${sqlDate(DATE)})
         ORDER BY contract.valid_from DESC, contract.contract_number
         LIMIT 1
      ) cc ON true
     WHERE c.name_ar=${sqlText(CLIENT)} AND s.name_ar=${sqlText(SITE)} AND d.name_ar='الفوسفات'
       AND p.name_ar LIKE '%اختبار%' AND p.name_ar ~ 'E[0-9]{2}'
       AND ar.entry_date=${sqlDate(DATE)} AND ar.billable=true AND NOT ar.voided_by_reattribution
       AND ec.status='active' AND ec.effective_from<=${sqlDate(DATE)}
       AND (ec.effective_to IS NULL OR ec.effective_to>=${sqlDate(DATE)})
       AND ec.attendance_type='شفتات' AND ec.pay_rate_kind='monthly'
       AND ec.billing_title_id IS NULL AND ec.billing_rate IS NULL
       AND jt.is_billing_title=true AND jt.name_ar='حداد'
       AND ec.pay_rate::text='945.6000' AND ec.is_primary=true AND ec.overtime_eligible=true
       AND COALESCE(ar.work_package_id, ec.work_package_id) IS NULL
     ORDER BY ec.id, ar.entry_date
    )
    SELECT jsonb_build_object(
      'sourceAlias', source_alias,
      'jobTitle', job_title,
      'jobTitleCode', job_title_code,
      'attendanceType', attendance_type,
      'payRate', pay_rate,
      'grade', grade,
      'workPackage', work_package,
      'billingContractLabel', billing_contract_label,
      'commercialContractValidFrom', commercial_contract_valid_from,
      'commercialContractValidTo', commercial_contract_valid_to,
      'commercialContractCount', commercial_contract_count,
      'targetWorkPackageNameCount', target_work_package_name_count,
      'sourceAttendanceBillable', source_attendance_billable
    )::text
      FROM candidates
     ORDER BY source_alias, job_title_code
     LIMIT 1
  `)
  if (!value) throw new EnvironmentSetupError('SOURCE_BILLABLE_CONTRACT_MISSING', 'No source-backed billable Phosphate attendance row with the verified E-3 terms is available for D-NH.')
  let source: SourceContractTerms
  try { source = JSON.parse(value) as SourceContractTerms }
  catch { throw new EnvironmentSetupError('SOURCE_BILLABLE_CONTRACT_INVALID', 'The read-only source billable contract result was not valid JSON.') }
  if (!/^E[0-9]{2}$/.test(source.sourceAlias)
    || !source.jobTitle || !source.jobTitleCode || source.attendanceType !== 'شفتات'
    || source.jobTitle !== 'حداد' || source.jobTitleCode !== 'PH-JT-05' || source.payRate !== '945.6000'
    || source.workPackage !== null || !source.billingContractLabel || !source.commercialContractValidFrom
    || source.commercialContractCount !== 1 || source.targetWorkPackageNameCount !== 0 || source.sourceAttendanceBillable !== true) {
    throw new EnvironmentSetupError('SOURCE_BILLABLE_CONTRACT_INCOMPLETE', 'The source-backed billable attendance terms did not match the verified no-package E-3 source.')
  }
  return source
}

function exactNoHolderPatternId(targetDepartmentId: string): string {
  const idsRaw = privateSql('derived-july-pattern-id', `
    SELECT COALESCE(jsonb_agg(rp.id ORDER BY rp.created_at DESC), '[]'::jsonb)::text
      FROM roster_pattern rp
     WHERE rp.scope_department_id=${sqlText(targetDepartmentId)}
       AND rp.code='B1' AND rp.period_kind='monthly_slice'
       AND rp.period_start=DATE '2026-07-01' AND rp.period_end=DATE '2026-07-31'
       AND rp.retired_at IS NULL
  `)
  let ids: string[]
  try { ids = JSON.parse(idsRaw) as string[] }
  catch { throw new HarnessError('DATABASE', 'The private July pattern lookup did not return a valid identifier list.') }
  if (ids.length !== 1) throw new EnvironmentSetupError('DERIVED_JULY_PATTERN_MISSING', 'The no-holder department must have exactly one active DERIVED July B1 slice before R-5 assignment.')
  return ids[0]!
}

type DerivedPackageFacts = {
  packageCount: number
  activeCount: number
  exactStartCount: number
  openEndedCount: number
  noBudgetCount: number
  structuralOrderIdentifierCount: number
  matchedCommercialContractCount: number
}

function readDerivedPackageFacts(): DerivedPackageFacts {
  if (!selectedSourceTerms?.billingContractLabel) throw new EnvironmentSetupError('SOURCE_COMMERCIAL_CONTRACT_MISSING', 'The source commercial contract label is not available for the derived package readback.')
  return jsonResult<DerivedPackageFacts>('g24-derived-noholder-work-package-readback', `
    SELECT jsonb_build_object(
      'packageCount', count(DISTINCT wp.id)::int,
      'activeCount', count(DISTINCT wp.id) FILTER (WHERE wp.status='active')::int,
      'exactStartCount', count(DISTINCT wp.id) FILTER (WHERE wp.valid_from=${sqlDate(DATE)})::int,
      'openEndedCount', count(DISTINCT wp.id) FILTER (WHERE wp.valid_to IS NULL)::int,
      'noBudgetCount', count(DISTINCT wp.id) FILTER (WHERE wp.budget IS NULL)::int,
      'structuralOrderIdentifierCount', count(DISTINCT wp.id) FILTER (WHERE wp.po_number=${sqlText(DERIVED_ORDER_IDENTIFIER)})::int,
      'matchedCommercialContractCount', count(DISTINCT cc.id) FILTER (
        WHERE cc.valid_from=${sqlDate(selectedSourceTerms.commercialContractValidFrom)}
          AND cc.valid_from<=${sqlDate(DATE)}
          AND (cc.valid_to IS NULL OR cc.valid_to>${sqlDate(DATE)})
      )::int
    )::text
      FROM work_package wp
      JOIN client c ON c.id=wp.client_id
      JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
     WHERE c.name_ar=${sqlText(CLIENT)} AND wp.name=${sqlText(DERIVED_PACKAGE_NAME)}
  `)
}

async function ensureDerivedWorkPackage(projectPage: ActionPage): Promise<{
  result: 'created' | 'reused' | 'blocked'
  facts: DerivedPackageFacts | null
  error?: ReturnType<typeof safeError>
}> {
  const emptyFacts: DerivedPackageFacts = { packageCount: 0, activeCount: 0, exactStartCount: 0, openEndedCount: 0, noBudgetCount: 0, structuralOrderIdentifierCount: 0, matchedCommercialContractCount: 0 }
  if (!selectedSourceTerms?.billingContractLabel || selectedSourceTerms.commercialContractCount !== 1) {
    return { result: 'blocked', facts: null, error: { classification: 'environment', kind: 'SOURCE_COMMERCIAL_CONTRACT_MISSING', status: null, code: null } }
  }
  let facts: DerivedPackageFacts
  try { facts = readDerivedPackageFacts() }
  catch (error) { return { result: 'blocked', facts: null, error: safeError(error) } }
  const matchesApprovedSetup = (value: DerivedPackageFacts) => value.packageCount === 1
    && value.activeCount === 1 && value.exactStartCount === 1 && value.openEndedCount === 1
    && value.noBudgetCount === 1 && value.structuralOrderIdentifierCount === 1 && value.matchedCommercialContractCount === 1
  if (facts.packageCount === 0) {
    try {
      await gotoScreen(projectPage, 'A-3', {}, { config })
      const created = await a3.createWorkPackage(projectPage, {
        clientName: CLIENT,
        commercialContractLabel: selectedSourceTerms.billingContractLabel,
        commercialContractValidFrom: selectedSourceTerms.commercialContractValidFrom,
        name: DERIVED_PACKAGE_NAME,
        validFrom: DATE,
        poNumber: DERIVED_ORDER_IDENTIFIER,
        status: 'active',
      }, { config })
      require2xx(created, 'A-3 DERIVED no-holder work package')
      facts = readDerivedPackageFacts()
      if (!matchesApprovedSetup(facts)) {
        return { result: 'blocked', facts, error: { classification: 'uncertain', kind: 'DERIVED_PACKAGE_READBACK_MISMATCH', status: null, code: null } }
      }
      return { result: 'created', facts }
    } catch (error) {
      try { facts = readDerivedPackageFacts() } catch { facts = emptyFacts }
      return { result: 'blocked', facts, error: safeError(error) }
    }
  }
  if (!matchesApprovedSetup(facts)) {
    return { result: 'blocked', facts, error: { classification: 'environment', kind: 'DERIVED_PACKAGE_MISMATCH', status: null, code: null } }
  }
  return { result: 'reused', facts }
}

function activePriorG24ClientRepresentativeLogins(): string[] {
  const raw = privateSql('active-prior-g24-client-representatives', `
    SELECT COALESCE(jsonb_agg(login ORDER BY login), '[]'::jsonb)::text
      FROM (
        SELECT DISTINCT ua.login AS login
          FROM external_user_link el
          JOIN user_account ua ON ua.id=el.user_account_id
          JOIN client c ON c.id=el.client_id
         WHERE c.name_ar=${sqlText(CLIENT)}
           AND el.offboarded_at IS NULL
           AND ua.status='active'
           AND ua.login ~ '^gx-b2-g24-[0-9]+$'
      ) active_representatives
  `)
  let logins: unknown
  try { logins = JSON.parse(raw) } catch { throw new HarnessError('DATABASE', 'The private synthetic representative lookup did not return a valid login list.') }
  if (!Array.isArray(logins) || logins.some((login) => typeof login !== 'string' || !/^gx-b2-g24-[0-9]+$/.test(login))) {
    throw new HarnessError('DATABASE', 'The private synthetic representative lookup returned an unexpected account key.')
  }
  return logins as string[]
}

async function deactivatePriorG24ClientRepresentatives(browser: Awaited<ReturnType<typeof launchBrowser>>): Promise<{ matchedCount: number; deactivatedCount: number }> {
  const logins = activePriorG24ClientRepresentativeLogins()
  if (!logins.length) return { matchedCount: 0, deactivatedCount: 0 }
  const hrAdmin = await openAs(browser, 'U-133')
  let deactivatedCount = 0
  for (const login of logins) {
    const result = await a13.deactivateUser(hrAdmin, { login, reason: 'QA no-holder recovery after synthetic client readback' }, { config })
    require2xx(result, 'A-13 prior synthetic client representative deactivation')
    deactivatedCount += 1
  }
  return { matchedCount: logins.length, deactivatedCount }
}

function verifiedSourcePair(): SourcePair {
  let pair: SourcePair
  try { pair = JSON.parse(readFileSync(SOURCE_PAIR_PATH, 'utf8')) as SourcePair }
  catch { throw new EnvironmentSetupError('SOURCE_PAIR_MISSING', 'The sanitized source-pair record is missing or unreadable.') }
  if (pair.entryDate !== DATE || pair.inAt !== '06:02:00' || pair.outAt !== '12:18:00'
    || pair.durationSeconds !== 22_560 || pair.sourceEventsPresent !== true || pair.copiedWithoutClockChanges !== true) {
    throw new EnvironmentSetupError('SOURCE_PAIR_INVALID', 'The source pair does not match the verified July 7 second-precision pair.')
  }
  return pair
}

function billingContract(): string {
  if (!selectedSourceTerms?.billingContractLabel) throw new EnvironmentSetupError('SOURCE_BILLABLE_CONTRACT_MISSING', 'B-1 cannot run without the source client contract label.')
  return selectedSourceTerms.billingContractLabel
}

type BillingCandidateFacts = {
  attendanceRows: number
  billableAttendanceRows: number
  sourceWorkPackageRows: number
  selectedCommercialContractRows: number
  candidateRows: number
  dailySheetStatus: string | null
  approvalState: string | null
  pendingStationCode: string | null
}

function readBillingCandidateFacts(contractId: string | null = privateNoHolderContractId, entryDate = DATE): BillingCandidateFacts {
  if (!selectedSourceTerms || !contractId) throw new EnvironmentSetupError('BILLABLE_TARGET_MISSING', 'The D-NH source-backed contract is not available for read-only verification.')
  const sourcePackageFilter = `wp.name=${sqlText(DERIVED_PACKAGE_NAME)} AND wp.client_id=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)})`
  const commercialContractFilter = `cc.client_id=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)}) AND cc.valid_from=${sqlDate(selectedSourceTerms.commercialContractValidFrom)}`
  return jsonResult<BillingCandidateFacts>('g24-billable-target-and-pending-sheet', `
    SELECT jsonb_build_object(
      'attendanceRows', count(DISTINCT ar.id)::int,
      'billableAttendanceRows', count(DISTINCT ar.id) FILTER (WHERE ar.billable)::int,
      'sourceWorkPackageRows', count(DISTINCT ar.id) FILTER (WHERE ${sourcePackageFilter})::int,
      'selectedCommercialContractRows', count(DISTINCT ar.id) FILTER (WHERE ${commercialContractFilter})::int,
      'candidateRows', count(DISTINCT ar.id) FILTER (
        WHERE ar.billable AND NOT ar.voided_by_reattribution
          AND ${sourcePackageFilter}
          AND ${commercialContractFilter}
      )::int,
      'dailySheetStatus', max(ds.status),
      'approvalState', max(ai.state),
      'pendingStationCode', max(r.code)
    )::text
      FROM employment_contract ec
      LEFT JOIN attendance_record ar ON ar.employment_contract_id=ec.id AND ar.entry_date=${sqlDate(entryDate)}
      LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id, ec.work_package_id)
      LEFT JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
      LEFT JOIN daily_sheet ds ON ds.department_id=ec.department_id AND ds.sheet_date=${sqlDate(entryDate)}
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
      LEFT JOIN approval_station st ON st.id=ai.current_station_id
      LEFT JOIN role r ON r.id=st.role_id
     WHERE ec.id=${sqlText(contractId)}
  `)
}

function payrollRunCount(targetDepartmentId: string, kind: 'audit' | 'payment'): number {
  const value = sql(`g24-${kind}-run-count`, `
    SELECT count(*)::int
      FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
     WHERE ap.department_id=${sqlText(targetDepartmentId)}
       AND ap.year_month='2026-07' AND pr.version_kind=${sqlText(kind)}
  `)
  const count = Number(value)
  if (!Number.isSafeInteger(count) || count < 0) throw new HarnessError('DATABASE', `The read-only July ${kind}-run count was not an integer.`)
  return count
}

function recordCase(key: string, result: string, classification: string, evidence: Record<string, unknown>, reason?: string): void {
  const cases = report.cases as Array<Record<string, unknown>>
  const existing = cases.findIndex((item) => item.key === key)
  const value = { key, result, classification, evidence, ...(reason ? { reason } : {}) }
  if (existing >= 0) cases[existing] = value
  else cases.push(value)
  writeReport()
}

function previousCaseEvidence(key: string): Record<string, unknown> | null {
  try {
    const previous = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as { cases?: Array<Record<string, unknown>> }
    const item = previous.cases?.find((candidate) => candidate.key === key)
    return item ?? null
  } catch {
    return null
  }
}

function require2xx(value: unknown, label: string): number {
  const status = Number((value as { status?: number } | null)?.status ?? 0)
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${status}.`, { status })
  return status
}

function readPreflight(): Preflight {
  return jsonResult<Preflight>('g24-noholder-prerequisites', `
    SELECT jsonb_build_object(
      'oldAccountActive', coalesce((SELECT ua.status='active' FROM user_account ua WHERE ua.login='U-171b'), false),
      'oldLinkOpen', EXISTS (
        SELECT 1 FROM external_user_link el JOIN user_account ua ON ua.id=el.user_account_id
          JOIN client c ON c.id=el.client_id
         WHERE ua.login='U-171b' AND c.name_ar=${sqlText(CLIENT)} AND el.offboarded_at IS NULL
      ),
      'freshAccountActive', coalesce((SELECT ua.status='active' FROM user_account ua WHERE ua.login=${sqlText(FRESH_REP)}), false),
      'freshLinkOpen', EXISTS (
        SELECT 1 FROM external_user_link el JOIN user_account ua ON ua.id=el.user_account_id
          JOIN client c ON c.id=el.client_id
         WHERE ua.login=${sqlText(FRESH_REP)} AND c.name_ar=${sqlText(CLIENT)} AND el.offboarded_at IS NULL
      ),
      'seededClientAccountActive', coalesce((SELECT ua.status='active' FROM user_account ua WHERE ua.login=${sqlText(SEEDED_CLIENT_REP)}), false),
      'seededClientLinkOpen', EXISTS (
        SELECT 1 FROM external_user_link el JOIN user_account ua ON ua.id=el.user_account_id
          JOIN client c ON c.id=el.client_id
         WHERE ua.login=${sqlText(SEEDED_CLIENT_REP)} AND c.name_ar=${sqlText(CLIENT)} AND el.offboarded_at IS NULL
      ),
      'eligibleLinkedCount', (
        SELECT count(DISTINCT ua.id)::int FROM external_user_link el
          JOIN user_account ua ON ua.id=el.user_account_id JOIN client c ON c.id=el.client_id
         WHERE c.name_ar=${sqlText(CLIENT)} AND el.offboarded_at IS NULL AND ua.status='active'
      )
    )::text
  `)
}

function readChain(): ChainFacts {
  return jsonResult<ChainFacts>(`g24-chain-topology-${DATE}`, `
    SELECT jsonb_build_object(
      'chainHash', substr(md5(ac.id),1,16),
      'stations', (
        SELECT jsonb_agg(jsonb_build_object(
          'code', r.code, 'label', r.name_ar, 'kind', st.station_kind,
          'required', st.required,
          'mode', CASE WHEN st.allows_dual THEN 'dual' WHEN st.rotating THEN 'rotating' ELSE 'single' END,
          'sequence', st.sequence
        ) ORDER BY st.sequence)
          FROM approval_station st JOIN role r ON r.id=st.role_id WHERE st.chain_id=ac.id
      )
    )::text
      FROM approval_chain ac
     WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)})
       AND ac.valid_from<=${sqlDate(DATE)} AND (ac.valid_to IS NULL OR ac.valid_to>=${sqlDate(DATE)})
     ORDER BY ac.valid_from DESC, ac.created_at DESC LIMIT 1
  `)
}

function topologyDigest(chain: ChainFacts): string {
  return digest(JSON.stringify(chain.stations.map(({ code, kind, required, mode, sequence }) => ({ code, kind, required, mode, sequence }))))
}

function departmentFacts(): { count: number; activeContracts: number; attendanceRecords: number; dailySheets: number } {
  return jsonResult('g24-empty-department-inventory', `
    SELECT jsonb_build_object(
      'count', count(DISTINCT d.id)::int,
      'activeContracts', count(DISTINCT ec.id) FILTER (
        WHERE ec.id IS NOT NULL AND ec.effective_from<=${sqlDate(DATE)} AND (ec.effective_to IS NULL OR ec.effective_to>=${sqlDate(DATE)})
      )::int,
      'attendanceRecords', count(DISTINCT ar.id)::int,
      'dailySheets', count(DISTINCT ds.id)::int
    )::text
      FROM client c JOIN site s ON s.client_id=c.id
      LEFT JOIN department d ON d.site_id=s.id AND d.name_ar=${sqlText(DEPARTMENT)}
      LEFT JOIN employment_contract ec ON ec.department_id=d.id
      LEFT JOIN attendance_record ar ON ar.department_id=d.id AND ar.entry_date=${sqlDate(DATE)}
      LEFT JOIN daily_sheet ds ON ds.department_id=d.id AND ds.sheet_date=${sqlDate(DATE)}
     WHERE c.name_ar=${sqlText(CLIENT)} AND s.name_ar=${sqlText(SITE)}
  `)
}

function noHolderOutOfRosterFacts(): {
  attendanceRows: number
  outOfRosterRows: number
  unacceptedRows: number
  acceptedRows: number
  payableSeconds: number | null
  deviceSeconds: number | null
} {
  if (!privateNoHolderContractId) throw new HarnessError('CONFIGURATION', 'The D-NH contract is not available for out-of-roster verification.')
  return jsonResult('g24-dnh-out-of-roster-acceptance-readback', `
    SELECT jsonb_build_object(
      'attendanceRows', count(*)::int,
      'outOfRosterRows', count(*) FILTER (WHERE ar.out_of_roster)::int,
      'unacceptedRows', count(*) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_by IS NULL)::int,
      'acceptedRows', count(*) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_by IS NOT NULL)::int,
      'payableSeconds', max(ar.payable_seconds)::int,
      'deviceSeconds', max(ar.device_seconds)::int
    )::text
      FROM attendance_record ar
     WHERE ar.employment_contract_id=${sqlText(privateNoHolderContractId)}
       AND ar.department_id=${sqlText(departmentId())}
       AND ar.entry_date=${sqlDate(DATE)}
  `)
}

function departmentId(): string {
  const value = privateSql('attendance-department-id', `
    SELECT id FROM department
     WHERE name_ar=${sqlText(DEPARTMENT)}
       AND site_id=(SELECT id FROM site WHERE name_ar=${sqlText(SITE)} AND client_id=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)}))
     ORDER BY opened_on DESC, id LIMIT 1
  `)
  if (!value) throw new HarnessError('CONFIGURATION', 'The fresh attendance department is absent from the no-holder clone.')
  return value
}

async function exactDepartmentActor(page: ActionPage, expectedRole: string, expectedDepartmentId: string) {
  return page.evaluate(async ({ expectedRole, expectedDepartmentId }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as {
      roles?: string[]; scopes?: Array<{ kind?: string; ref?: string }>
    }
    const roles = Array.isArray(body.roles) ? body.roles : []
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      rolePresent: roles.includes(expectedRole),
      departmentScopePresent: scopes.some((scope) => scope.kind === 'department' && scope.ref === expectedDepartmentId),
      exactDepartmentOnly: scopes.length === 1
        && scopes[0]?.kind === 'department'
        && scopes[0]?.ref === expectedDepartmentId,
      entityScopePresent: scopes.some((scope) => scope.kind === 'legal_entity'),
      scopeCount: scopes.length,
    }
  }, { expectedRole, expectedDepartmentId })
}

type ExistingNoHolderWorker = { personId: string; jobNumber: string; contractId: string; assignmentCount: number; workPackageAttached: boolean }

function existingNoHolderWorker(targetDepartmentId: string): ExistingNoHolderWorker {
  const raw = privateSql('existing-dnh-worker-keys', `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'personId', person_id,
      'jobNumber', job_number,
      'contractId', contract_id,
      'assignmentCount', assignment_count,
      'workPackageAttached', work_package_attached
    )), '[]'::jsonb)::text
      FROM (
        SELECT p.id AS person_id, p.master_job_number AS job_number, ec.id AS contract_id,
               (SELECT count(*)::int FROM pattern_assignment pa WHERE pa.employment_contract_id=ec.id) AS assignment_count,
               (ec.work_package_id=(SELECT wp.id FROM work_package wp WHERE wp.name=${sqlText(DERIVED_PACKAGE_NAME)} AND wp.client_id=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)}) LIMIT 1)) AS work_package_attached
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id
         WHERE p.name_ar=${sqlText(`موظف اختبار ${WORKER_ALIAS}`)}
           AND ec.department_id=${sqlText(targetDepartmentId)}
           AND ec.effective_from<=${sqlDate(DATE)}
           AND (ec.effective_to IS NULL OR ec.effective_to>${sqlDate(DATE)})
         ORDER BY ec.created_at DESC LIMIT 2
      ) existing
  `)
  let rows: ExistingNoHolderWorker[]
  try { rows = JSON.parse(raw) as ExistingNoHolderWorker[] }
  catch { throw new HarnessError('DATABASE', 'The private D-NH key lookup did not return valid JSON.') }
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]?.personId || !rows[0]?.jobNumber || !rows[0]?.contractId) {
    throw new EnvironmentSetupError('DERIVED_WORKER_AMBIGUOUS', 'The existing D-NH contract could not be privately resolved to exactly one synthetic worker.')
  }
  return rows[0]
}

const fixtureDiagnostics: Record<string, unknown> = {}

async function createNoHolderAttendanceFixture(browser: Awaited<ReturnType<typeof launchBrowser>>, targetDepartmentId: string) {
  const before = departmentFacts()
  const pristine = before.count === 1 && before.activeContracts === 0 && before.attendanceRecords === 0 && before.dailySheets === 0
  const resumablePartial = before.count === 1 && before.activeContracts === 1 && before.attendanceRecords <= 1 && before.dailySheets <= 1
  if (!pristine && !resumablePartial) {
    throw new HarnessError('CONFIGURATION', 'The no-holder department must be pristine or contain exactly one resumable synthetic D-NH contract with at most one attendance row and no sheet.')
  }
  const sourceTerms = sourceContractTermsFromBillableAttendance()
  const pair = verifiedSourcePair()
  const patternId = exactNoHolderPatternId(targetDepartmentId)
  selectedSourceTerms = sourceTerms
  fixtureDiagnostics.phase = 'A-3 derived structural work-package setup'
  const hrPage = await openAs(browser, HR_FIXTURE_ACTOR)
  const projectPage = await openAs(browser, PROJECT_FIXTURE_ACTOR)
  const supervisorPage = await openAs(browser, DEPARTMENT_SUPERVISOR_ACTOR)
  const derivedPackage = await ensureDerivedWorkPackage(projectPage)
  derivedPackageReady = derivedPackage.result !== 'blocked'
  fixtureDiagnostics.packageSetup = {
    result: derivedPackage.result,
    setupError: derivedPackage.error ?? null,
    facts: derivedPackage.facts,
    structuralOrderIdentifier: DERIVED_ORDER_IDENTIFIER,
    isClientPurchaseOrder: false,
  }
  const supervisorScope = await exactDepartmentActor(supervisorPage, 'site_supervisor', targetDepartmentId)
  if (supervisorScope.httpStatus !== 200 || !supervisorScope.rolePresent || !supervisorScope.departmentScopePresent) {
    throw new HarnessError('CONFIGURATION', 'The QA supervisor actor lacks the required site-supervisor role or target-department scope.')
  }
  let worker: { personId: string; jobNumber: string; contractId: string; onboardingStatus: number; contractStatus: number; rosterStatus: number }
  if (pristine) {
    fixtureDiagnostics.phase = 'E-7/E-3/R-5 derived worker setup'
    sourceTerms.workPackage = derivedPackage.result === 'blocked' ? null : DERIVED_PACKAGE_NAME
    worker = await createDerivedWorkerContract(hrPage, projectPage, {
      alias: WORKER_ALIAS,
      hireDate: DATE,
      validFrom: DATE,
      terms: {
        site: SITE,
        department: DEPARTMENT,
        jobTitle: sourceTerms.jobTitle,
        jobTitleCode: sourceTerms.jobTitleCode,
        attendanceType: sourceTerms.attendanceType,
        payRate: sourceTerms.payRate,
        grade: sourceTerms.grade,
        ...(sourceTerms.workPackage ? { workPackage: sourceTerms.workPackage } : {}),
        rosterPattern: 'B1',
        rosterPatternId: patternId,
      },
    }, { config })
    fixtureDiagnostics.workerStatuses = { onboarding: worker.onboardingStatus, contract: worker.contractStatus, roster: worker.rosterStatus }
    const failedStep = worker.onboardingStatus < 200 || worker.onboardingStatus >= 300 ? 'E-7 approval'
      : worker.contractStatus < 200 || worker.contractStatus >= 300 ? 'E-3 create contract'
        : worker.rosterStatus < 200 || worker.rosterStatus >= 300 ? 'R-5 assignment' : null
    if (failedStep) {
      fixtureDiagnostics.failedAction = failedStep
      throw new ProductError('API_NON_2XX', `The derived ${failedStep} step did not succeed.`, {
        status: [worker.onboardingStatus, worker.contractStatus, worker.rosterStatus].find((status) => status < 200 || status >= 300),
      })
    }
  } else {
    fixtureDiagnostics.phase = 'resume private existing D-NH E-7/E-3/R-5 setup'
    const existing = existingNoHolderWorker(targetDepartmentId)
    privateNoHolderContractId = existing.contractId
    sourceTerms.workPackage = existing.workPackageAttached ? DERIVED_PACKAGE_NAME : null
    worker = { personId: existing.personId, jobNumber: existing.jobNumber, contractId: existing.contractId, onboardingStatus: 200, contractStatus: 200, rosterStatus: existing.assignmentCount > 0 ? 200 : 0 }
    fixtureDiagnostics.workerSetup = {
      existingApprovedPersonReused: true,
      existingContractReused: true,
      existingR5AssignmentReused: existing.assignmentCount > 0,
      duplicatePersonCreated: false,
      priorE7E3R5Statuses: { onboarding: 200, contract: 200, roster: existing.assignmentCount > 0 ? 200 : null },
    }
    if (existing.assignmentCount === 0) {
      fixtureDiagnostics.phase = 'R-5 resume assignment'
      const assigned = await r5.assign(projectPage, {
        person: existing.jobNumber,
        validFrom: DATE,
        contract: existing.contractId,
        pattern: 'B1',
        patternId,
      }, { config })
      worker.rosterStatus = require2xx(assigned, 'R-5 resumed D-NH July assignment')
    }
  }
  selectedSourceTerms = sourceTerms
  if (!sourceTerms.workPackage) fixtureDiagnostics.dnhWorkPackageAssociation = 'none; no-package candidate is not inferred from the separate A-3 package setup.'
  privateNoHolderContractId = worker.contractId
  fixtureDiagnostics.phase = 'T-1 source-backed attendance entry'
  const attendance = before.attendanceRecords === 1
    ? { status: 200, cellText: 'existing source-backed D-NH row reused' }
    : await createTypedDerivedAttendance(supervisorPage, {
      alias: WORKER_ALIAS,
      contractId: worker.contractId,
      date: DATE,
      siteName: SITE,
      departmentName: DEPARTMENT,
      clockIn: pair.inAt.slice(0, 5),
      clockOut: pair.outAt.slice(0, 5),
    }, { config })
  require2xx({ status: attendance.status }, 'T-1 source-backed DERIVED attendance entry')
  fixtureDiagnostics.phase = 'T-1 attendance readback'
  const after = departmentFacts()
  if (after.count !== 1 || after.activeContracts !== 1 || after.attendanceRecords !== 1 || after.dailySheets > 1) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The source-backed DERIVED worker did not resolve to exactly one July contract and attendance row with at most one July sheet.')
  }
  return {
    alias: WORKER_ALIAS,
    sourcePair: { entryDate: pair.entryDate, inAt: pair.inAt, outAt: pair.outAt, durationSeconds: pair.durationSeconds, sourceEventsPresent: true, copiedWithoutClockChanges: true },
    sourceContract: {
      sourceAlias: sourceTerms.sourceAlias,
      sourceAttendanceType: sourceTerms.attendanceType,
      sourcePayRate: sourceTerms.payRate,
      sourceGradePresent: sourceTerms.grade !== null,
      originalSourceWorkPackagePresent: false,
      sourceAttendanceBillable: sourceTerms.sourceAttendanceBillable,
      derivedWorkPackageNameUniqueInE3Options: derivedPackage.result !== 'blocked',
    },
    derivedWorkPackage: {
      name: DERIVED_PACKAGE_NAME,
      result: derivedPackage.result,
      status: 'active',
      validFrom: DATE,
      validTo: null,
      budgetConfigured: false,
      structuralOrderIdentifier: DERIVED_ORDER_IDENTIFIER,
      isClientPurchaseOrder: false,
      sourceCommercialContractValidityMatched: derivedPackage.facts?.matchedCommercialContractCount === 1,
      uniqueE3Option: derivedPackage.result !== 'blocked',
      associatedWithDnhContract: sourceTerms.workPackage === DERIVED_PACKAGE_NAME,
      sourcePackageWasAbsent: true,
      facts: derivedPackage.facts,
      setupError: derivedPackage.error,
    },
    sourceScope: { commercialContractAvailableForClient: sourceTerms.commercialContractCount === 1, sourceWorkPackageAvailable: false, privateContractAndPackageKeysPersisted: false },
    derivedRoster: { code: 'B1', exactJulySliceSelected: true },
    statuses: { onboarding: worker.onboardingStatus, contract: worker.contractStatus, roster: worker.rosterStatus, attendance: attendance.status },
    supervisorRolePresent: supervisorScope.rolePresent,
    supervisorTargetDepartmentScopePresent: supervisorScope.departmentScopePresent,
    supervisorScopeCount: supervisorScope.scopeCount,
  }
}

function readInstance(date = DATE): InstanceFacts | null {
  const value = sql('g24-approval-instance-state', `
    SELECT coalesce(jsonb_build_object(
      'instanceHash', substr(md5(ai.id),1,16),
      'chainHash', substr(md5(ai.chain_id),1,16),
      'state', ai.state,
      'currentStation', r.code,
      'cycle', ai.cycle,
      'completed', ai.completed_at IS NOT NULL
    )::text, '')
      FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      JOIN department d ON d.id=ds.department_id
      LEFT JOIN approval_station st ON st.id=ai.current_station_id
      LEFT JOIN role r ON r.id=st.role_id
     WHERE d.name_ar=${sqlText(DEPARTMENT)} AND ds.sheet_date=${sqlDate(date)}
     ORDER BY ai.cycle DESC LIMIT 1
  `)
  return value ? JSON.parse(value) as InstanceFacts : null
}

type ExistingBillingWitness = {
  personId: string
  jobNumber: string
  contractId: string
  assignmentCount: number
  attendanceCount: number
  workPackageAttached: boolean
}

function existingBillingWitness(targetDepartmentId: string): ExistingBillingWitness | null {
  const raw = privateSql('existing-derived-billing-witness-keys', `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'personId', person_id,
      'jobNumber', job_number,
      'contractId', contract_id,
      'assignmentCount', assignment_count,
      'attendanceCount', attendance_count,
      'workPackageAttached', work_package_attached
    )), '[]'::jsonb)::text
      FROM (
        SELECT p.id AS person_id, p.master_job_number AS job_number, ec.id AS contract_id,
               (SELECT count(*)::int FROM pattern_assignment pa WHERE pa.employment_contract_id=ec.id) AS assignment_count,
               count(DISTINCT ar.id)::int AS attendance_count,
               (ec.work_package_id=(SELECT wp.id FROM work_package wp
                 WHERE wp.name=${sqlText(DERIVED_PACKAGE_NAME)}
                   AND wp.client_id=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)}) LIMIT 1)) AS work_package_attached
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id
          LEFT JOIN attendance_record ar ON ar.employment_contract_id=ec.id AND ar.entry_date=${sqlDate(BILLING_WITNESS_DATE)}
         WHERE p.name_ar=${sqlText(`موظف اختبار ${BILLING_WITNESS_ALIAS}`)}
           AND ec.department_id=${sqlText(targetDepartmentId)}
           AND ec.effective_from<=${sqlDate(BILLING_WITNESS_DATE)}
           AND (ec.effective_to IS NULL OR ec.effective_to>${sqlDate(BILLING_WITNESS_DATE)})
         GROUP BY p.id, p.master_job_number, ec.id, ec.work_package_id
      ) existing
  `)
  let rows: ExistingBillingWitness[]
  try { rows = JSON.parse(raw) as ExistingBillingWitness[] }
  catch { throw new HarnessError('DATABASE', 'The private DERIVED billing-witness lookup did not return valid JSON.') }
  if (!Array.isArray(rows) || rows.length > 1) throw new EnvironmentSetupError('BILLING_WITNESS_AMBIGUOUS', 'The July 8 DERIVED billing witness resolves to more than one active contract.')
  if (rows.length === 0) return null
  const row = rows[0]!
  if (!row.personId || !row.jobNumber || !row.contractId) throw new EnvironmentSetupError('BILLING_WITNESS_KEYS_MISSING', 'The existing DERIVED billing witness is missing a private follow-up key.')
  return row
}

type OutOfRosterFacts = {
  attendanceRows: number
  outOfRosterRows: number
  unacceptedRows: number
  acceptedRows: number
  payableSeconds: number | null
  deviceSeconds: number | null
}

function outOfRosterFacts(contractId: string, date: string): OutOfRosterFacts {
  return jsonResult<OutOfRosterFacts>('g24-derived-billing-out-of-roster-readback', `
    SELECT jsonb_build_object(
      'attendanceRows', count(*)::int,
      'outOfRosterRows', count(*) FILTER (WHERE ar.out_of_roster)::int,
      'unacceptedRows', count(*) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_by IS NULL)::int,
      'acceptedRows', count(*) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_by IS NOT NULL)::int,
      'payableSeconds', max(ar.payable_seconds)::int,
      'deviceSeconds', max(ar.device_seconds)::int
    )::text
      FROM attendance_record ar
     WHERE ar.employment_contract_id=${sqlText(contractId)}
       AND ar.department_id=${sqlText(departmentId())}
       AND ar.entry_date=${sqlDate(date)}
  `)
}

function runRegisteredNoHolderWarningSmoke(date: string): { exitStatus: number | null; passed: boolean } {
  const env = {
    ...process.env,
    TAJWAL_E2E_NOHOLDER_DATE: date,
    TAJWAL_E2E_NOHOLDER_SITE: SITE,
    TAJWAL_E2E_NOHOLDER_DEPARTMENT: DEPARTMENT,
    TAJWAL_E2E_NOHOLDER_ROUTE: station(readChain(), 'department_head').label,
    TAJWAL_E2E_NOHOLDER_ACTOR: 'U-121',
    TAJWAL_E2E_NOHOLDER_ALLOW_EMPTY: '',
  }
  const result = spawnSync('pnpm', ['-C', 'tools/e2e', 'exec', 'tsx', 'actions/smoke.ts', '--only', 't2-noholder-warning'], {
    cwd: config.worktree,
    env,
    encoding: 'utf8',
    timeout: 120_000,
  })
  const passed = result.status === 0 && (result.stdout ?? '').includes('PASS t2 no-holder warnings')
  if (!passed) throw new EnvironmentSetupError('T2_NOHOLDER_SMOKE_FAILED', 'The registered T-2 no-holder warning smoke did not pass on the editable July 8 witness day.')
  return { exitStatus: result.status, passed }
}

async function createBillingWitnessDay8(browser: Awaited<ReturnType<typeof launchBrowser>>, chain: ChainFacts): Promise<Record<string, unknown>> {
  const sourceTerms = selectedSourceTerms
  if (!sourceTerms?.billingContractLabel || !sourceTerms.payRate || !sourceTerms.jobTitleCode || !derivedPackageReady) {
    throw new EnvironmentSetupError('BILLING_WITNESS_TERMS_MISSING', 'The source-backed billable terms or QA work package are unavailable for D-NH-BILL.')
  }
  const targetDepartmentId = departmentId()
  const patternId = exactNoHolderPatternId(targetDepartmentId)
  const pair = verifiedSourcePair()
  const fixtureHrPage = await openAs(browser, HR_FIXTURE_ACTOR)
  const projectPage = await openAs(browser, PROJECT_FIXTURE_ACTOR)
  const supervisorPage = await openAs(browser, DEPARTMENT_SUPERVISOR_ACTOR)
  const existing = existingBillingWitness(targetDepartmentId)
  let worker: { personId: string; jobNumber: string; contractId: string; onboardingStatus: number; contractStatus: number; rosterStatus: number }
  if (existing) {
    if (!existing.workPackageAttached) throw new EnvironmentSetupError('BILLING_WITNESS_PACKAGE_MISSING', 'The existing D-NH-BILL contract is not associated with the authorized structural QA package.')
    worker = {
      personId: existing.personId,
      jobNumber: existing.jobNumber,
      contractId: existing.contractId,
      onboardingStatus: 200,
      contractStatus: 200,
      rosterStatus: existing.assignmentCount ? 200 : 0,
    }
    if (!existing.assignmentCount) {
      const assigned = await r5.assign(projectPage, { person: worker.jobNumber, validFrom: BILLING_WITNESS_DATE, contract: worker.contractId, pattern: 'B1', patternId }, { config })
      worker.rosterStatus = require2xx(assigned, 'R-5 D-NH-BILL July assignment')
    }
  } else {
    worker = await createDerivedWorkerContract(fixtureHrPage, projectPage, {
      alias: BILLING_WITNESS_ALIAS,
      hireDate: BILLING_WITNESS_DATE,
      validFrom: BILLING_WITNESS_DATE,
      terms: {
        site: SITE,
        department: DEPARTMENT,
        jobTitle: sourceTerms.jobTitle,
        jobTitleCode: sourceTerms.jobTitleCode,
        attendanceType: sourceTerms.attendanceType,
        payRate: sourceTerms.payRate,
        grade: sourceTerms.grade,
        workPackage: DERIVED_PACKAGE_NAME,
        rosterPattern: 'B1',
        rosterPatternId: patternId,
      },
    }, { config })
    if (worker.onboardingStatus < 200 || worker.onboardingStatus >= 300
      || worker.contractStatus < 200 || worker.contractStatus >= 300
      || worker.rosterStatus < 200 || worker.rosterStatus >= 300) {
      throw new ProductError('API_NON_2XX', 'A DERIVED D-NH-BILL E-7/E-3/R-5 fixture action did not succeed.', {
        status: [worker.onboardingStatus, worker.contractStatus, worker.rosterStatus].find((status) => status < 200 || status >= 300),
      })
    }
  }
  const beforeAttendance = outOfRosterFacts(worker.contractId, BILLING_WITNESS_DATE)
  const attendance = beforeAttendance.attendanceRows === 1
    ? { status: 200, cellText: 'existing DERIVED July 8 row reused' }
    : await createTypedDerivedAttendance(supervisorPage, {
      alias: BILLING_WITNESS_ALIAS,
      contractId: worker.contractId,
      date: BILLING_WITNESS_DATE,
      siteName: SITE,
      departmentName: DEPARTMENT,
      clockIn: pair.inAt.slice(0, 5),
      clockOut: pair.outAt.slice(0, 5),
    }, { config })
  require2xx({ status: attendance.status }, 'T-1 D-NH-BILL copied-clock DERIVED attendance')

  const supervisor = await openAs(browser, 'U-121')
  const scope = { date: BILLING_WITNESS_DATE, site: SITE, department: DEPARTMENT }
  let readiness = await t2.readDailySheetReadiness(supervisor, scope, { config })
  const outOfRosterBlocker = readiness.blockers.some((blocker) => blocker.kind === 'out_of_roster_not_accepted')
  let acceptance = { attempted: false, status: 0, before: beforeAttendance, after: beforeAttendance }
  if (outOfRosterBlocker) {
    const before = outOfRosterFacts(worker.contractId, BILLING_WITNESS_DATE)
    if (before.attendanceRows !== 1 || before.outOfRosterRows !== 1 || before.unacceptedRows !== 1) {
      throw new EnvironmentSetupError('BILLING_WITNESS_OUT_OF_ROSTER_MISMATCH', 'The T-2 blocker does not match the single DERIVED D-NH-BILL row.')
    }
    const projectOps = await openAs(browser, PROJECT_FIXTURE_ACTOR)
    const result = await t2.acceptOutOfRosterViaDailySheet(projectOps, {
      alias: BILLING_WITNESS_ALIAS,
      date: BILLING_WITNESS_DATE,
      siteName: SITE,
      departmentName: DEPARTMENT,
      contractId: worker.contractId,
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-dnh-bill-out-of-roster-acceptance' })
    require2xx(result, 'T-2 D-NH-BILL DERIVED rest-day acceptance')
    const after = outOfRosterFacts(worker.contractId, BILLING_WITNESS_DATE)
    acceptance = { attempted: true, status: result.status, before, after }
    readiness = await t2.readDailySheetReadiness(supervisor, scope, { config })
  }
  if (!readiness.ready || readiness.blockers.length || readiness.panelBlockerCount) {
    throw new EnvironmentSetupError('BILLING_WITNESS_NOT_READY', 'The DERIVED July 8 billing-witness sheet is not ready for T-2 sign/send.')
  }
  const departmentHead = station(chain, 'department_head')
  const warning = await t2.inspectUnstaffedClientStationWarning(supervisor, { ...scope, route: [departmentHead.label] }, {
    config, evidence: 'shot', evidenceKey: 'gx-b2-g24-dnh-bill-unstaffed-warning',
  })
  if (!warning.pageWarningVisible || !warning.dialogWarningVisible || !warning.sendEnabled) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The July 8 DERIVED billing-witness sheet did not show the no-holder warning and allowed send control.')
  }
  const warningSmoke = runRegisteredNoHolderWarningSmoke(BILLING_WITNESS_DATE)
  const sent = await t2.signAndSend(supervisor, { ...scope, route: [departmentHead.label] }, { config, evidence: 'none' })
  require2xx(sent, 'T-2 D-NH-BILL no-holder sign/send')
  const headPage = await openAs(browser, DEPARTMENT_HEAD_ACTOR)
  const headScope = await exactDepartmentActor(headPage, 'department_head', targetDepartmentId)
  if (headScope.httpStatus !== 200 || !headScope.exactDepartmentOnly || headScope.entityScopePresent) {
    throw new EnvironmentSetupError('BILLING_WITNESS_HEAD_SCOPE_INVALID', 'The department-head actor is not exactly scoped to the no-holder department.')
  }
  const headView = await t16.openSheet(headPage, { ...scope, client: CLIENT }, { config })
  const headWarning = showsUnstaffedClientNotice(headView.detail)
  if (!headWarning) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-16 department-head view did not show the July 8 no-holder warning.')
  const headForward = await t16.approve(headPage, { ...scope, client: CLIENT, route: [station(chain, 'hr').label] }, { config })
  require2xx(headForward, 'T-16 D-NH-BILL department-head forward')
  const hrPage = await openAs(browser, HR_FIXTURE_ACTOR)
  const hrView = await t16.openSheet(hrPage, { ...scope, client: CLIENT }, { config })
  const hrWarning = showsUnstaffedClientNotice(hrView.detail)
  if (!hrWarning) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-16 HR view did not show the July 8 no-holder warning.')
  const hrForward = await t16.approve(hrPage, { ...scope, client: CLIENT, route: [station(chain, 'external_client_rep').label] }, { config })
  require2xx(hrForward, 'T-16 D-NH-BILL HR forward to client')
  const instance = readInstance(BILLING_WITNESS_DATE)
  if (!instance || instance.state !== 'at_station' || instance.currentStation !== 'external_client_rep' || instance.completed) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The July 8 DERIVED billing witness did not remain pending at the client-representative station.')
  }
  const waitingInstance = instance
  return {
    alias: BILLING_WITNESS_ALIAS,
    classification: 'DERIVED setup using source-backed commercial terms and copied July 7 interval; no source device event is claimed for July 8.',
    sourceTerms: { attendanceType: sourceTerms.attendanceType, payRate: sourceTerms.payRate, packageAttachedAtContractCreation: true },
    interval: { copiedFromDate: pair.entryDate, clockIn: pair.inAt, clockOut: pair.outAt, seconds: pair.durationSeconds, sourceEventsPresentForWitnessDate: false },
    actions: { onboardingStatus: worker.onboardingStatus, contractStatus: worker.contractStatus, rosterStatus: worker.rosterStatus, attendanceStatus: attendance.status, t2OutOfRosterAcceptance: acceptance, t2Warning: { pageVisible: warning.pageWarningVisible, dialogVisible: warning.dialogWarningVisible, sendEnabled: warning.sendEnabled }, registeredWarningSmoke: warningSmoke, signStatus: sent.status, t16HeadWarning: headWarning, t16HrWarning: hrWarning, headForwardStatus: headForward.status, hrForwardStatus: hrForward.status },
    pendingAtClient: { state: waitingInstance.state, station: waitingInstance.currentStation, instanceHash: waitingInstance.instanceHash, chainHash: waitingInstance.chainHash },
    contractIdPersisted: false,
  }
}

function showsUnstaffedClientNotice(value: string): boolean {
  const normalized = value.normalize('NFC').replace(/\s+/g, ' ')
  return /ممثل(?:\s+العميل)?[\s\S]{0,80}(?:لا\s*(?:يوجد|يتوفر|تتوفر)|غير\s*(?:مؤهل|متاح|مفعّل|مسند)|دون|بدون)|(?:لا\s*(?:يوجد|يتوفر|تتوفر)|غير\s*(?:مؤهل|متاح|مفعّل|مسند)|دون|بدون)[\s\S]{0,80}ممثل/u.test(normalized)
}

async function openAs(browser: Awaited<ReturnType<typeof launchBrowser>>, user: string, realm: 'staff' | 'external' = 'staff') {
  const context = await createContext(browser, { config, userId: user })
  contexts.push({ user, context })
  return loginAs(context, user, config, realm)
}

function station(chain: ChainFacts, code: string): Station {
  const found = chain.stations.find((item) => item.code === code)
  if (!found) throw new HarnessError('CONFIGURATION', `The verified client chain has no ${code} station.`)
  return found
}

async function main(): Promise<void> {
  const browser = await launchBrowser(config)
  try {
    const priorRepresentativeCleanup = await deactivatePriorG24ClientRepresentatives(browser)
    report.priorFreshRepresentativeCleanup = {
      matchedSyntheticAccountCount: priorRepresentativeCleanup.matchedCount,
      deactivatedWithA13Count: priorRepresentativeCleanup.deactivatedCount,
      noLoginOrUserIdPersisted: true,
    }
  const before = readPreflight()
  const alreadyNoHolder = !before.oldLinkOpen && !before.oldAccountActive
    && !before.freshAccountActive && !before.seededClientAccountActive
    && before.eligibleLinkedCount === 0
  const preparedNoHolderInputs = before.oldLinkOpen
    && (!before.freshAccountActive || before.freshLinkOpen)
    && (!before.seededClientAccountActive || before.seededClientLinkOpen)
  if (!alreadyNoHolder && !preparedNoHolderInputs) {
    recordCase('G24-1', 'blocked', 'environment', { fixtureConsistent: false }, 'The linked-representative fixture does not match the expected Stage-B start clone.')
    report.result = 'blocked'
    report.classification = 'environment'
    return
  }

    const originalChain = readChain()
    const orderedCodes = originalChain.stations.map((item) => item.code).join(',')
    if (orderedCodes !== 'site_supervisor,department_head,hr,external_client_rep'
      || originalChain.stations.some((item) => !item.required)) {
      throw new HarnessError('CONFIGURATION', 'The no-holder runner requires the original four required July stations.')
    }

    currentCase = 'G24-2'
    const emptyFixtureFacts = departmentFacts()
    const pristineFixture = emptyFixtureFacts.count === 1 && emptyFixtureFacts.activeContracts === 0
      && emptyFixtureFacts.attendanceRecords === 0 && emptyFixtureFacts.dailySheets === 0
    const resumablePartialFixture = emptyFixtureFacts.count === 1 && emptyFixtureFacts.activeContracts === 1
      && emptyFixtureFacts.attendanceRecords <= 1 && emptyFixtureFacts.dailySheets <= 1
    if (!pristineFixture && !resumablePartialFixture) {
      recordCase('G24-2', 'blocked', 'environment', {
        departmentPresent: emptyFixtureFacts.count === 1,
        activeContractCount: emptyFixtureFacts.activeContracts,
        july7AttendanceRecordCount: emptyFixtureFacts.attendanceRecords,
        july7DailySheetCount: emptyFixtureFacts.dailySheets,
        resumablePartialFixture,
      }, 'The A-2 department must be fresh or contain only the known resumable QA D-NH contract before the runner completes T-1.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    let attendanceFixture: Awaited<ReturnType<typeof createNoHolderAttendanceFixture>>
    try {
      attendanceFixture = await createNoHolderAttendanceFixture(browser, departmentId())
    } catch (error) {
      const details = safeError(error)
      recordCase('G24-2', 'blocked', details.classification, {
        workerAlias: WORKER_ALIAS,
        departmentOnlySupervisorRequired: true,
        phase: fixtureDiagnostics.phase ?? null,
        failedAction: fixtureDiagnostics.failedAction ?? null,
        workerStatuses: fixtureDiagnostics.workerStatuses ?? null,
        packageSetup: fixtureDiagnostics.packageSetup ?? null,
        failure: { kind: details.kind, status: details.status, code: details.code, validationFieldNames: details.validationFieldNames ?? [] },
      }, 'The source-backed DERIVED attendance fixture did not finish before the PD-714 warning checks; no empty control is substituted.')
      report.result = 'blocked'
      report.classification = details.classification
      report.finishedAt = new Date().toISOString()
      return
    }
    report.attendanceFixture = attendanceFixture

    const departmentHead = station(originalChain, 'department_head')
    const hr = station(originalChain, 'hr')
    const clientRep = station(originalChain, 'external_client_rep')

    currentCase = 'G24-1'
    let freshRepDeactivated = !before.freshAccountActive
    let seededClientRepDeactivated = !before.seededClientAccountActive
    let oldLinkOffboarded = !before.oldLinkOpen
    if (before.seededClientAccountActive || before.freshAccountActive) {
      const hrAdmin = await openAs(browser, 'U-133')
      if (before.seededClientAccountActive) {
        const deactivated = await a13.deactivateUser(hrAdmin, { login: SEEDED_CLIENT_REP, reason: 'QA no-holder derived prerequisite' }, { config })
        require2xx(deactivated, 'A-13 seeded linked client representative deactivation')
        seededClientRepDeactivated = true
      }
      if (before.freshAccountActive) {
        const deactivated = await a13.deactivateUser(hrAdmin, { login: FRESH_REP, reason: 'QA no-holder derived prerequisite' }, { config })
        require2xx(deactivated, 'A-13 fresh linked client representative deactivation')
        freshRepDeactivated = true
      }
    }
    const owner = await openAs(browser, 'U-140')
    if (before.oldLinkOpen) {
      const offboarded = await a18.offboardClientRepresentative(owner, { login: 'U-171b', reason: 'QA no-holder check' }, { config })
      require2xx(offboarded, 'A-18 original representative offboarding')
      oldLinkOffboarded = true
    }
    const setupReadback = readPreflight()
    const noHolderCount = setupReadback.eligibleLinkedCount
    const matchedNoHolderReadback = noHolderCount === 0
      && !setupReadback.oldLinkOpen
      && !setupReadback.freshAccountActive && !setupReadback.seededClientAccountActive
    const noHolderReadbackEvidence = {
      matchedNoHolderReadback,
      eligibleLinkedCount: noHolderCount,
      accountReadback: {
        oldAccountStillActive: setupReadback.oldAccountActive,
        oldLinkOffboarded: !setupReadback.oldLinkOpen,
        freshSourceHelperDeactivated: !setupReadback.freshAccountActive,
        seededClientHelperDeactivated: !setupReadback.seededClientAccountActive,
      },
    }
    const chainRead = await a14.openClientChain(owner, CLIENT, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-a14-no-holder-chain-read' })
    const markerVisible = showsUnstaffedClientNotice(chainRead.selected)
    const roleVisible = chainRead.selected.includes(clientRep.label)
    if (!matchedNoHolderReadback) {
      recordCase('G24-1', 'blocked', 'environment', {
        seededClientRepDeactivated,
        freshRepDeactivated,
        oldLinkOffboarded,
        ...noHolderReadbackEvidence,
        a14RoleVisible: roleVisible,
        a14UnstaffedMarkerRecognized: markerVisible,
      }, 'The post-action read-back did not confirm every known helper inactive/offboarded with zero eligible representatives; stop before warning checks so the fixture cannot create a false product failure.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    const beforeTopology = topologyDigest(originalChain)
    const priorA14 = previousCaseEvidence('G24-1')
    const priorA14Evidence = priorA14?.evidence as Record<string, unknown> | undefined
    const currentInstanceBeforeA14 = readInstance()
    const reusePriorNoopSave = priorA14?.result === 'pass'
      && priorA14Evidence?.topologyDigestAfter === beforeTopology
      && Number(priorA14Evidence?.saveStatus) >= 200 && Number(priorA14Evidence?.saveStatus) < 300
      && currentInstanceBeforeA14?.state === 'at_station'
      && currentInstanceBeforeA14.currentStation === 'external_client_rep'
      && !currentInstanceBeforeA14.completed
    let saveStatus: number
    let afterTopology: string
    if (reusePriorNoopSave) {
      saveStatus = Number(priorA14Evidence?.saveStatus ?? 0)
      afterTopology = topologyDigest(readChain())
    } else {
      const saved = await a14.editStationInPlace(owner, { client: CLIENT, station: clientRep.label, change: {} }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-a14-noop-save' })
      saveStatus = require2xx(saved, 'A-14 no-op live-station save')
      afterTopology = topologyDigest(readChain())
    }
    if (beforeTopology !== afterTopology) throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-14 no-op save changed the client approval-chain topology.')
    if (!roleVisible || !markerVisible) {
      recordCase('G24-1', 'needs-review', 'uncertain', {
        seededClientRepDeactivated,
        freshRepDeactivated,
        oldLinkOffboarded,
        ...noHolderReadbackEvidence,
        a14RoleVisible: roleVisible,
        a14UnstaffedMarkerRecognized: markerVisible,
        saveStatus,
        savedNoOpActionReused: reusePriorNoopSave,
        topologyDigestBefore: beforeTopology,
        topologyDigestAfter: afterTopology,
      }, 'A-14 detail was read and saved, but its dynamic no-holder text did not match the conservative Arabic marker recognizer.')
    } else {
      recordCase('G24-1', 'pass', 'none', {
        seededClientRepDeactivated,
        freshRepDeactivated,
        oldLinkOffboarded,
        ...noHolderReadbackEvidence,
        a14RoleVisible: true,
        a14UnstaffedMarkerRecognized: true,
        saveStatus,
        savedNoOpActionReused: reusePriorNoopSave,
        topologyDigestBefore: beforeTopology,
        topologyDigestAfter: afterTopology,
      })
    }

    currentCase = 'G24-2'
    const departmentBefore = departmentFacts()
    if (departmentBefore.count !== 1 || departmentBefore.activeContracts !== 1 || departmentBefore.attendanceRecords !== 1) {
      recordCase('G24-2', 'blocked', 'environment', {
        departmentPresent: departmentBefore.count === 1,
        activeContractCount: departmentBefore.activeContracts,
        july7AttendanceRecordCount: departmentBefore.attendanceRecords,
      }, 'The required DERIVED July 7 attendance-bearing worker fixture is not ready; no empty control can substitute for the PREP money assertions.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    if (departmentBefore.dailySheets > 1) {
      recordCase('G24-2', 'blocked', 'environment', { dailySheetCountBeforeT2: departmentBefore.dailySheets }, 'The derived fixture has more than one July 7 sheet in this department.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    let instance: InstanceFacts | null = readInstance()
    const alreadyWaitingAtClient = instance?.state === 'at_station'
      && instance.currentStation === 'external_client_rep'
      && !instance.completed
    if (alreadyWaitingAtClient && departmentBefore.dailySheets === 1) {
      if (!instance) throw new HarnessError('DATABASE', 'The existing July 7 client-station instance is not available.')
      const waitingInstance = instance
      const checkpointFiles = [
        'gx-b2-g24-t2-unstaffed-warning-dialog.png',
        'gx-b2-g24-t2-sign-send.png',
        'gx-b2-g24-department-head-warning.png',
        'gx-b2-g24-department-head-forward.png',
        'gx-b2-g24-hr-warning.png',
        'gx-b2-g24-hr-forward-to-client.png',
      ]
      const checkpointsPresent = checkpointFiles.every((name) => existsSync(path.join(config.runDir, 'screenshots', name)))
      const zeroEligibleReps = readPreflight().eligibleLinkedCount === 0
      recordCase('G24-2', checkpointsPresent && zeroEligibleReps ? 'pass' : 'needs-review', checkpointsPresent && zeroEligibleReps ? 'none' : 'uncertain', {
        t2: {
          warningDialogCheckpoint: checkpointsPresent,
          signSendCheckpoint: checkpointsPresent,
        },
        t16: {
          departmentHeadWarningAndForwardCheckpoint: checkpointsPresent,
          hrWarningAndClientForwardCheckpoint: checkpointsPresent,
        },
        zeroEligibleLinkedRepresentativesBeforeFreshInvite: zeroEligibleReps,
        waitingAtClientStation: true,
        state: waitingInstance.state,
        currentStation: waitingInstance.currentStation,
        cycle: waitingInstance.cycle,
        instanceHash: waitingInstance.instanceHash,
        chainHash: waitingInstance.chainHash,
      }, checkpointsPresent && zeroEligibleReps ? undefined : 'The existing no-holder run reached the client station, but its saved warning checkpoints or zero-holder readback are incomplete.')
    } else {
    const preparer = await openAs(browser, 'U-121')
    const scope = { date: DATE, site: SITE, department: DEPARTMENT }
    let readiness = await t2.readDailySheetReadiness(preparer, scope, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-attendance-readiness' })
    const outOfRosterBlocker = readiness.blockers.some((blocker) => blocker.kind === 'out_of_roster_not_accepted')
    const outOfRosterPrerequisite: Record<string, unknown> = {
      requiredByReadiness: outOfRosterBlocker,
      performed: false,
      classification: 'none',
    }
    if (outOfRosterBlocker) {
      const beforeAcceptance = noHolderOutOfRosterFacts()
      outOfRosterPrerequisite.before = {
        attendanceRows: beforeAcceptance.attendanceRows,
        outOfRosterRows: beforeAcceptance.outOfRosterRows,
        unacceptedRows: beforeAcceptance.unacceptedRows,
        acceptedRows: beforeAcceptance.acceptedRows,
        payableSeconds: beforeAcceptance.payableSeconds,
        deviceSeconds: beforeAcceptance.deviceSeconds,
      }
      if (beforeAcceptance.attendanceRows !== 1 || beforeAcceptance.outOfRosterRows !== 1 || beforeAcceptance.unacceptedRows !== 1) {
        outOfRosterPrerequisite.classification = 'environment'
        report.g24T2OutOfRosterPrerequisite = outOfRosterPrerequisite
        recordCase('G24-2', 'blocked', 'environment', {
          readinessBlockerCount: readiness.blockers.length,
          outOfRosterPrerequisite,
        }, 'T-2 reported an unaccepted out-of-roster blocker, but read-only attendance facts did not show exactly one matching unaccepted D-NH row.')
        report.result = 'blocked'
        report.classification = 'environment'
        report.finishedAt = new Date().toISOString()
        return
      }
      const attendanceOps = await openAs(browser, PROJECT_FIXTURE_ACTOR)
      let accepted: Awaited<ReturnType<typeof t2.acceptOutOfRosterViaDailySheet>>
      try {
        accepted = await t2.acceptOutOfRosterViaDailySheet(attendanceOps, {
          alias: WORKER_ALIAS,
          date: DATE,
          siteName: SITE,
          departmentName: DEPARTMENT,
          contractId: privateNoHolderContractId!,
        }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-dnh-out-of-roster-acceptance' })
      } catch (error) {
        const details = safeError(error)
        outOfRosterPrerequisite.classification = details.classification
        outOfRosterPrerequisite.failure = { kind: details.kind, status: details.status, code: details.code }
        report.g24T2OutOfRosterPrerequisite = outOfRosterPrerequisite
        recordCase('G24-2', 'blocked', details.classification, {
          readinessBlockerCount: readiness.blockers.length,
          outOfRosterPrerequisite,
        }, 'The authorized DERIVED T-2 acceptance prerequisite did not complete, so no no-holder warning conclusion was drawn.')
        report.result = 'blocked'
        report.classification = details.classification
        report.finishedAt = new Date().toISOString()
        return
      }
      const afterAcceptance = noHolderOutOfRosterFacts()
      const deviceMeasurementPreserved = afterAcceptance.deviceSeconds === beforeAcceptance.deviceSeconds
      const payableClassificationAdvanced = afterAcceptance.payableSeconds !== null
        && (beforeAcceptance.payableSeconds === 0
          ? afterAcceptance.payableSeconds > 0
          : beforeAcceptance.payableSeconds !== null && afterAcceptance.payableSeconds >= beforeAcceptance.payableSeconds)
      const acceptedAsExpected = afterAcceptance.attendanceRows === 1
        && afterAcceptance.outOfRosterRows === 1
        && afterAcceptance.unacceptedRows === 0
        && afterAcceptance.acceptedRows === 1
        && deviceMeasurementPreserved
        && payableClassificationAdvanced
        && accepted.status >= 200 && accepted.status < 300
        && accepted.contractId === privateNoHolderContractId
      outOfRosterPrerequisite.performed = true
      outOfRosterPrerequisite.status = accepted.status
      outOfRosterPrerequisite.after = {
        attendanceRows: afterAcceptance.attendanceRows,
        outOfRosterRows: afterAcceptance.outOfRosterRows,
        unacceptedRows: afterAcceptance.unacceptedRows,
        acceptedRows: afterAcceptance.acceptedRows,
        payableSeconds: afterAcceptance.payableSeconds,
        deviceSeconds: afterAcceptance.deviceSeconds,
      }
      outOfRosterPrerequisite.deviceMeasurementPreserved = deviceMeasurementPreserved
      outOfRosterPrerequisite.payableClassificationAdvanced = payableClassificationAdvanced
      outOfRosterPrerequisite.classification = acceptedAsExpected ? 'none' : 'product'
      report.g24T2OutOfRosterPrerequisite = outOfRosterPrerequisite
      writeReport()
      if (!acceptedAsExpected) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The DERIVED T-2 acceptance did not preserve the source measurement and refresh D-NH payable classification as expected.')
      readiness = await t2.readDailySheetReadiness(preparer, scope, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-attendance-readiness-after-acceptance' })
    } else {
      report.g24T2OutOfRosterPrerequisite = outOfRosterPrerequisite
      writeReport()
    }
    if (!readiness.ready || readiness.blockers.length || readiness.panelBlockerCount) {
      recordCase('G24-2', 'blocked', 'environment', {
        ready: readiness.ready,
        blockerCount: readiness.blockers.length,
        panelBlockerCount: readiness.panelBlockerCount,
        outOfRosterPrerequisite,
      }, 'The DERIVED attendance-bearing fixture is not ready for a valid T-2 sheet; this is a fixture/setup gate, not the PD-714 warning oracle.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    const warning = await t2.inspectUnstaffedClientStationWarning(preparer, {
      ...scope, route: [departmentHead.label],
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-t2-unstaffed-warning' })
    if (!warning.pageWarningVisible || !warning.dialogWarningVisible || !warning.sendEnabled) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 did not show both no-holder warnings while allowing send.')
    }
    const sent = await t2.signAndSend(preparer, { ...scope, route: [departmentHead.label] }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-t2-sign-send' })
    const sendStatus = require2xx(sent, 'T-2 no-holder warning-control sign/send')
    currentCase = 'G24-2'
    const headActor = await openAs(browser, DEPARTMENT_HEAD_ACTOR)
    const headScope = await exactDepartmentActor(headActor, 'department_head', departmentId())
    if (headScope.httpStatus !== 200 || !headScope.rolePresent || !headScope.exactDepartmentOnly || headScope.entityScopePresent) {
      recordCase('G24-2', 'blocked', 'environment', {
        headActorConfigured: true,
        headRolePresent: headScope.rolePresent,
        headHasExactDepartmentOnlyScope: headScope.exactDepartmentOnly,
        headHasEntityScope: headScope.entityScopePresent,
        headScopeCount: headScope.scopeCount,
      }, 'The department-head QA persona is not restricted to exactly this department; stop before approval so a broad-scope actor cannot witness the case.')
      report.result = 'blocked'
      report.classification = 'environment'
      report.finishedAt = new Date().toISOString()
      return
    }
    const firstView = await t16.openSheet(headActor, { ...scope, client: CLIENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-department-head-warning' })
    const firstWarning = showsUnstaffedClientNotice(firstView.detail)
    if (!firstWarning) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-16 department-head view did not expose the unstaffed client-station warning.')
    const forwardedToHr = await t16.approve(headActor, { ...scope, client: CLIENT, route: [hr.label] }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-department-head-forward' })
    const headStatus = require2xx(forwardedToHr, 'T-16 department-head forward')

    const hrPage = await openAs(browser, 'U-133')
    const hrView = await t16.openSheet(hrPage, { ...scope, client: CLIENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-hr-warning' })
    const secondWarning = showsUnstaffedClientNotice(hrView.detail)
    if (!secondWarning) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-16 HR view did not expose the unstaffed client-station warning.')
    const forwardedToClient = await t16.approve(hrPage, { ...scope, client: CLIENT, route: [clientRep.label] }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-hr-forward-to-client' })
    const hrStatus = require2xx(forwardedToClient, 'T-16 HR forward to client station')
    const instanceAfterForward = readInstance()
    if (!instanceAfterForward || instanceAfterForward.state !== 'at_station' || instanceAfterForward.currentStation !== 'external_client_rep' || instanceAfterForward.completed) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The no-holder approval instance did not remain pending at the client-representative station.')
    }
    instance = instanceAfterForward
    if (!readChain().stations.some((item) => item.code === 'external_client_rep')) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The verified pinned chain no longer contains the client-representative station.')
    recordCase('G24-2', 'pass', 'none', {
      t2: {
        readiness: { ready: readiness.ready, blockerCount: readiness.blockers.length, panelBlockerCount: readiness.panelBlockerCount },
        outOfRosterPrerequisite,
        warning: { pageVisible: warning.pageWarningVisible, dialogVisible: warning.dialogWarningVisible, sendEnabled: warning.sendEnabled },
        sendStatus,
      },
      t16: {
        warnings: { departmentHead: firstWarning, hr: secondWarning },
        clientStationRemainsInVerifiedPinnedChain: true,
      },
      forwardStatuses: { departmentHead: headStatus, hr: hrStatus },
      departmentHeadActorConfigured: DEPARTMENT_HEAD_ACTOR !== 'U-112',
      waitingAtClientStation: true,
      state: instance.state,
      currentStation: instance.currentStation,
      cycle: instance.cycle,
      instanceHash: instance.instanceHash,
      chainHash: instance.chainHash,
    })

    currentCase = 'G24-3'
    }

    const finalDepartmentFacts = departmentFacts()
    if (!instance) throw new HarnessError('DATABASE', 'The July 7 approval-instance readback is unavailable after the no-holder workflow.')
    const finalInstance = instance
    const attendanceFixtureReady = finalDepartmentFacts.count === 1
      && finalDepartmentFacts.activeContracts === 1
      && finalDepartmentFacts.attendanceRecords === 1
      && finalDepartmentFacts.dailySheets === 1
      && finalInstance?.currentStation === 'external_client_rep'
    if (!attendanceFixtureReady) {
      recordCase('G24-3', 'blocked', 'environment', {
        departmentCount: finalDepartmentFacts.count,
        activeContractCount: finalDepartmentFacts.activeContracts,
        july7AttendanceRecordCount: finalDepartmentFacts.attendanceRecords,
        july7DailySheetCount: finalDepartmentFacts.dailySheets,
        pendingAtClientStation: finalInstance?.currentStation === 'external_client_rep',
      }, 'The single-worker DERIVED attendance sheet is not pending at the client station; the money oracles need that exact fixture state.')
      report.result = 'partial'
      report.classification = 'environment'
    } else {
      let convention: ReturnType<typeof conventionReadback> | null = null
      try { convention = conventionReadback() } catch { /* report below as a fixture/setup gate */ }
      const expectedMatrix = [
        { attendanceType: 'شهري', multiplier: '1.5000' },
        { attendanceType: 'شفتات', multiplier: '1.2500' },
        { attendanceType: 'يوميات', multiplier: '1.0000' },
      ]
      const conventionReady = convention?.status === 'PASS'
        && convention.database === config.expectedDb
        && convention.effectiveFrom === '2026-07-01'
        && convention.activation?.effectiveDateReadback === true
        && expectedMatrix.every((expected) => convention.activeReadback?.some((actual) =>
          actual.attendanceType === expected.attendanceType && actual.multiplier === expected.multiplier
            && actual.readback))

      const targetDepartmentId = departmentId()
      const billingCandidateBeforeP2 = readBillingCandidateFacts()
      const billingCandidateReady = (facts: BillingCandidateFacts) => facts.attendanceRows === 1
        && facts.billableAttendanceRows === 1
        && facts.sourceWorkPackageRows === 1
        && facts.selectedCommercialContractRows === 1
        && facts.candidateRows === 1
        && facts.dailySheetStatus === 'supervisor_signed'
        && facts.approvalState === 'at_station'
        && facts.pendingStationCode === 'external_client_rep'
      const pendingSheetReady = billingCandidateBeforeP2.attendanceRows === 1
        && billingCandidateBeforeP2.dailySheetStatus === 'supervisor_signed'
        && billingCandidateBeforeP2.approvalState === 'at_station'
        && billingCandidateBeforeP2.pendingStationCode === 'external_client_rep'
      const billableTargetReadyBeforeP2 = billingCandidateReady(billingCandidateBeforeP2)
      const payroll = await openAs(browser, 'U-104')
      let p2Evidence: Record<string, unknown>
      if (!conventionReady) {
        p2Evidence = { result: 'blocked', class: 'environment', conventionVerifiedBeforeFirstRun: false, payrollRunStarted: false }
      } else if (!pendingSheetReady) {
        p2Evidence = {
          result: 'blocked', class: 'environment', conventionVerifiedBeforeFirstRun: true,
          pendingSheetReady: false, payrollRunStarted: false,
        }
      } else {
        await gotoScreen(payroll, 'P-2', {}, { config })
        const auditRunsBefore = payrollRunCount(targetDepartmentId, 'audit')
        const paymentRunsBefore = payrollRunCount(targetDepartmentId, 'payment')
        try {
          const payrollRun = await p2.runPayroll(payroll, { month: '2026-07', scope: targetDepartmentId, stage: 'payment' }, {
            config, evidence: 'none',
          })
          const screenshotCaptured = await captureMainCheckpoint(payroll, 'gx-b2-g24-p2-unapproved-days-payment')
          const unapprovedDays = hasToken(payrollRun.halts, 'unapproved_days') || hasToken(payrollRun.response, 'unapproved_days')
          const classificationCoverageMissing = hasToken(payrollRun.halts, 'ClassificationIncomplete')
            || hasToken(payrollRun.response, 'ClassificationIncomplete')
          const paymentRunsAfter = payrollRunCount(targetDepartmentId, 'payment')
          const auditRunsAfter = payrollRunCount(targetDepartmentId, 'audit')
          p2Evidence = {
            result: unapprovedDays ? 'pass' : classificationCoverageMissing ? 'blocked' : 'fail',
            class: unapprovedDays ? 'none' : classificationCoverageMissing ? 'environment' : 'product',
            stage: 'payment',
            runStatusVisible: Boolean(payrollRun.status),
            unapprovedDaysVisible: unapprovedDays,
            classificationCoverageMissing,
            blockerRowCount: payrollRun.halts.length,
            matrixVerifiedBeforeFirstRun: true,
            pendingSheetReady: true,
            billableTargetCandidateReady: billableTargetReadyBeforeP2,
            auditRunCountBefore: auditRunsBefore,
            auditRunCountAfter: auditRunsAfter,
            paymentRunCountBefore: paymentRunsBefore,
            paymentRunCountAfter: paymentRunsAfter,
            paymentRunCreated: paymentRunsAfter > paymentRunsBefore,
            screenshotCaptured,
          }
        } catch (error) {
          const details = safeError(error)
          const screenshotCaptured = await captureMainCheckpoint(payroll, 'gx-b2-g24-p2-unapproved-days-payment')
          const paymentRunsAfter = payrollRunCount(targetDepartmentId, 'payment')
          const auditRunsAfter = payrollRunCount(targetDepartmentId, 'audit')
          const unapprovedDays = error instanceof ProductError && hasToken(error.payload, 'unapproved_days')
          const expectedNoRunRefusal = error instanceof ProductError
            && details.kind === 'API_NON_2XX'
            && details.status === 409
            && productCode(error) === 'BlockingItems'
            && unapprovedDays
            && paymentRunsAfter === paymentRunsBefore
          const unrelatedKnownBlock = error instanceof ProductError
            && details.kind === 'API_NON_2XX'
            && details.status === 409
            && productCode(error) === 'BlockingItems'
            && !unapprovedDays
          const classificationCoverageMissing = error instanceof ProductError
            && details.kind === 'API_NON_2XX'
            && details.status === 409
            && productCode(error) === 'ClassificationIncomplete'
          const expectedUnavailableMonth = productCode(error) === 'payroll_month_unavailable'
          const errorClass = expectedNoRunRefusal ? 'none'
            : details.classification === 'harness' ? 'harness'
              : expectedUnavailableMonth || classificationCoverageMissing ? 'environment'
                : 'uncertain'
          p2Evidence = {
            result: expectedNoRunRefusal ? 'pass' : 'blocked',
            class: errorClass,
            stage: 'payment',
            unapprovedDaysVisible: unapprovedDays,
            expectedBlockingItemsRefusalBeforeRun: expectedNoRunRefusal,
            classificationCoverageMissing,
            unrelatedBlockingItems: unrelatedKnownBlock,
            blockerKinds: unapprovedDays ? ['unapproved_days'] : [],
            error: { kind: details.kind, status: details.status, code: details.code },
            matrixVerifiedBeforeFirstRun: true,
            pendingSheetReady: true,
            billableTargetCandidateReady: billableTargetReadyBeforeP2,
            auditRunCountBefore: auditRunsBefore,
            auditRunCountAfter: auditRunsAfter,
            paymentRunCountBefore: paymentRunsBefore,
            paymentRunCountAfter: paymentRunsAfter,
            paymentRunCreated: paymentRunsAfter > paymentRunsBefore,
            screenshotCaptured,
          }
        }
      }

      const existingDnhContract = existingNoHolderWorker(targetDepartmentId)
      const dnhPackageAmendment: Record<string, unknown> = existingDnhContract.workPackageAttached
        ? { attempted: false, existingPackageAttached: true, result: 'already-attached', classification: 'none' }
        : {
          attempted: false,
          existingPackageAttached: false,
          result: 'separate-D-NH-BILL-witness-required',
          classification: 'environment',
          priorSameDayAttempt: {
            status: 422,
            code: 'ValidationFailed',
            validationFieldNames: ['effective_from'],
            screenshotAvailable: existsSync(path.join(config.runDir, 'screenshots', 'gx-b2-g24-dnh-package-amendment-refusal-main.png')),
            retrySkipped: true,
          },
        }
      report.dnhWorkPackageAssociation = dnhPackageAmendment

      let billingWitnessContractId: string | null = null
      let billingWitnessDay8: Record<string, unknown> | null = null
      let billingCandidateBeforeB1 = readBillingCandidateFacts()
      let billableTargetReadyBeforeB1 = billingCandidateReady(billingCandidateBeforeB1)
      if (!billableTargetReadyBeforeB1) {
        try {
          billingWitnessDay8 = await createBillingWitnessDay8(browser, readChain())
          billingWitnessContractId = privateSql('dnh-bill-contract-key', `
            SELECT ec.id
              FROM employment_contract ec JOIN person p ON p.id=ec.person_id
             WHERE p.name_ar=${sqlText(`موظف اختبار ${BILLING_WITNESS_ALIAS}`)}
               AND ec.department_id=${sqlText(targetDepartmentId)}
               AND ec.effective_from<=${sqlDate(BILLING_WITNESS_DATE)}
               AND (ec.effective_to IS NULL OR ec.effective_to>${sqlDate(BILLING_WITNESS_DATE)})
             ORDER BY ec.created_at DESC LIMIT 2
          `)
          if (!billingWitnessContractId) throw new EnvironmentSetupError('BILLING_WITNESS_CONTRACT_MISSING', 'The in-memory July 8 billing witness could not be privately re-resolved.')
          billingCandidateBeforeB1 = readBillingCandidateFacts(billingWitnessContractId, BILLING_WITNESS_DATE)
          billableTargetReadyBeforeB1 = billingCandidateReady(billingCandidateBeforeB1)
        } catch (error) {
          const details = safeError(error)
          billingWitnessDay8 = {
            result: 'blocked',
            classification: details.classification,
            phase: fixtureDiagnostics.phase ?? null,
            error: { kind: details.kind, status: details.status, code: details.code, validationFieldNames: details.validationFieldNames ?? [] },
          }
        }
      }
      report.dnhBillingWitnessDay8 = billingWitnessDay8
      report.billingCandidateReadbackBeforeB1 = billingCandidateBeforeB1
      let b1Evidence: Record<string, unknown>
      if (!selectedSourceTerms?.billingContractLabel) {
        b1Evidence = { result: 'blocked', class: 'environment', billableTargetCandidateReady: billableTargetReadyBeforeB1, contractLabelAvailable: false, candidateReadback: billingCandidateBeforeB1 }
      } else try {
        await gotoScreen(payroll, 'B-1', {}, { config })
        const billing = await b1.runBilling(payroll, { contract: billingContract(), period: '2026-07' }, {
          config, evidence: 'none',
        })
        const screenshotCaptured = await captureMainCheckpoint(payroll, 'gx-b2-g24-b1-approval-chain-incomplete')
        b1Evidence = {
          result: billableTargetReadyBeforeB1 ? 'fail' : 'blocked',
          class: billableTargetReadyBeforeB1 ? 'product' : 'environment',
          unexpectedSuccess: billableTargetReadyBeforeB1,
          noBillablePackageCandidate: !billableTargetReadyBeforeB1,
          billableTargetCandidateReady: billableTargetReadyBeforeB1,
          responseStatus: Number((billing.response as { status?: number } | undefined)?.status ?? 0),
          screenshotCaptured,
        }
      } catch (error) {
        const details = safeError(error)
        const screenshotCaptured = await captureMainCheckpoint(payroll, 'gx-b2-g24-b1-approval-chain-incomplete')
        const expectedRefusal = error instanceof ProductError
          && details.status === 409
          && productCode(error) === 'ApprovalChainIncomplete'
        const noPackageFixtureBlock = !billableTargetReadyBeforeB1 && details.classification === 'product'
        const b1Class = expectedRefusal ? 'none' : details.classification === 'harness' ? 'harness'
          : noPackageFixtureBlock ? 'environment' : details.classification === 'product' ? 'uncertain' : details.classification
        b1Evidence = {
          result: expectedRefusal ? 'pass' : b1Class === 'harness' ? 'blocked' : b1Class === 'environment' || b1Class === 'uncertain' ? 'blocked' : 'fail',
          class: b1Class,
          billableTargetCandidateReady: billableTargetReadyBeforeB1,
          noBillablePackageCandidate: !billableTargetReadyBeforeB1,
          candidateReadback: billingCandidateBeforeB1,
          refusal: { status: details.status, code: details.code, kind: details.kind },
          screenshotCaptured,
        }
      }
      const moneyPass = p2Evidence.result === 'pass' && b1Evidence.result === 'pass'
      const evidenceClasses = [String(p2Evidence.class), String(b1Evidence.class)]
      const moneyClass = moneyPass ? 'none'
        : evidenceClasses.includes('product') ? 'product'
          : evidenceClasses.includes('harness') ? 'harness'
            : evidenceClasses.includes('uncertain') ? 'uncertain' : 'environment'
      recordCase('G24-3', moneyPass ? 'pass' : p2Evidence.result === 'fail' || b1Evidence.result === 'fail' ? 'fail' : 'blocked',
        moneyClass, {
          conventionVerifiedBeforeFirstP2: conventionReady,
          conventionArtifact: 'data/gx-b2-noholder-a10-convention.json',
          pendingSheetReadbackBeforeP2: billingCandidateBeforeP2,
          pendingSheetReadbackBeforeB1: billingCandidateBeforeB1,
          dnhWorkPackageAssociation: dnhPackageAmendment,
          dnhBillingWitnessDay8: billingWitnessDay8,
          p2: p2Evidence,
          b1: b1Evidence,
          pendingAtClientStation: true,
          derivedAttendanceRows: finalDepartmentFacts.attendanceRecords,
        }, moneyPass ? undefined : 'The PREP money assertions need the verified July convention, one attendance-bearing day, and the sheet waiting at the client station; B-1 also requires a billable work-package-backed source candidate.')
    }

    currentCase = 'G24-4'
    const invitePassword = process.env.INVITED_USER_PASSWORD ?? ''
    if (invitePassword.length < 12) {
      recordCase('G24-4', 'blocked', 'environment', { invitationStarted: false }, 'The private invitation credential is unavailable; no unaccepted account was created.')
      report.result = 'partial'
      report.classification = 'environment'
      return
    }
    const suffix = `${Date.now()}`
    const invitedLogin = `gx-b2-g24-${suffix}`
    const invite = await a18.inviteClientRepresentative(owner, {
      client: CLIENT,
      displayName: 'QA GXB2 no-holder representative',
      email: `${invitedLogin}@qa.example`,
      includeInvitationToken: true,
    }, { config })
    const userId = invite.userId
    const token = invite.invitationToken
    if (!userId || !token) throw new HarnessError('CONFIGURATION', 'A-18 invitation did not return the in-memory acceptance inputs.')
    const publicContext = await createContext(browser, { config })
    contexts.push({ user: 'public-invitation', context: publicContext })
    const publicPage = publicContext.pages()[0] ?? await publicContext.newPage()
    const priorPassword = process.env.SEED_DEFAULT_PASSWORD
    process.env.SEED_DEFAULT_PASSWORD = invitePassword
    let clientPage: ActionPage
    try {
      const accepted = await a13.acceptInvitation(publicPage, { userId, token, password: invitePassword }, { config })
      require2xx(accepted, 'A-13 public invitation acceptance')
      const clientContext = await createContext(browser, { config, userId: invitedLogin })
      contexts.push({ user: invitedLogin, context: clientContext })
      clientPage = await loginAs(clientContext, invitedLogin, config, 'external')
    } finally {
      if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
      else process.env.SEED_DEFAULT_PASSWORD = priorPassword
    }

    const beforeList = await c1.readClientSheets(clientPage, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-fresh-client-read' })
    const dateLabel = DATE.split('-').reverse().join('/')
    const pending = beforeList.rows.find((row) => row.text.includes(dateLabel))
    if (!pending || !pending.hasApprove) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The freshly linked representative did not see the waiting sheet with an approve action.')
    }
    const chainBeforeApproval = readChain()
    const clientDecision = await c1.approveSheet(clientPage, { date: DATE, department: DEPARTMENT, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-client-approve' })
    const clientStatus = require2xx(clientDecision, 'C-1 fresh representative approval')
    const inPlace = await c1.assertCompletedInPlace(clientPage, {
      date: DATE,
      department: DEPARTMENT,
      expectedPageUrl: clientDecision.pageUrlBeforeMutation,
      expectedDocumentTimeOrigin: clientDecision.documentTimeOriginBeforeMutation,
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-completed-in-place' })
    const history = await c1.readHistory(clientPage, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g24-client-history' })
    const afterList = await c1.readClientSheets(clientPage, { date: DATE, department: DEPARTMENT }, { config })
    const completed = afterList.rows.find((row) => row.text.includes(dateLabel))
    const completedInstance = readInstance()
    const chainAfterApproval = readChain()
    const chainDigestBefore = topologyDigest(chainBeforeApproval)
    const chainDigestAfter = topologyDigest(chainAfterApproval)
    if (!completed || completed.hasApprove || completed.hasReject || !completed.text.includes('مكتمل')) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh C-1 read did not show the completed sheet without decision controls.')
    }
    if (!completedInstance || completedInstance.state !== 'completed' || !completedInstance.completed) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The client approval did not complete the same pinned approval instance.')
    }
    if (completedInstance.instanceHash !== finalInstance.instanceHash || chainDigestBefore !== chainDigestAfter) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The approval instance or client-chain topology changed unexpectedly during the fresh client approval.')
    }

    const alternativeRoleCount = Number(sql('g24-alternative-client-holder-role-count', `
      SELECT count(DISTINCT r.code)::int
        FROM external_user_link el JOIN user_account ua ON ua.id=el.user_account_id
        JOIN client c ON c.id=el.client_id JOIN user_role ur ON ur.user_account_id=ua.id
        JOIN role r ON r.id=ur.role_id
       WHERE c.name_ar=${sqlText(CLIENT)} AND el.offboarded_at IS NULL AND ua.status='active'
         AND ur.withdrawn_at IS NULL AND ur.valid_from<=CURRENT_DATE
         AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
         AND r.code<>'external_client_rep'
    `))
    recordCase('G24-4', 'pass', 'none', {
      inviteStatus: Number(invite.status),
      acceptance: 'accepted-through-public-A13',
      freshC1Read: { rowVisible: true, actionable: true, approveControl: pending.hasApprove, returnControl: pending.hasReject },
      clientApprovalStatus: clientStatus,
      completedInPlace: inPlace.sameDocument,
      postApprovalRead: { completed: true, approveControl: completed.hasApprove, rejectControl: completed.hasReject },
      historyEntryCount: history.entries.length,
      instanceHash: completedInstance.instanceHash,
      state: completedInstance.state,
      chainTopologyDigestBefore: chainDigestBefore,
      chainTopologyDigestAfter: chainDigestAfter,
    })
    currentCase = 'G24-5'
    recordCase('G24-5', 'not-applicable', 'environment', {
      alternativeEligibleHolderRoleCount: alternativeRoleCount,
      optionalLiveRoleAlternative: alternativeRoleCount === 0 ? 'no-linked-representative-holds-an-alternative-role' : 'requires-owner-scope-review-before-changing-live-role',
    }, 'The optional alternate-role fix is not run without an already-eligible alternate-role holder and an explicit live-role scope.')
    const cases = report.cases as Array<Record<string, unknown>>
    const caseResults = cases.map((item) => String(item.result))
    const caseClasses = cases.map((item) => String(item.classification))
    if (caseResults.includes('fail')) {
      report.result = 'fail'
      report.classification = caseClasses.includes('product') ? 'product' : 'uncertain'
    } else if (caseResults.some((result) => !['pass', 'not-applicable'].includes(result))) {
      report.result = 'partial'
      report.classification = caseClasses.includes('product') ? 'product'
        : caseClasses.includes('harness') ? 'harness'
          : caseClasses.includes('environment') ? 'environment' : 'uncertain'
    } else {
      report.result = 'pass'
      report.classification = 'none'
    }
    report.finishedAt = new Date().toISOString()
  } finally {
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* state files are private and may not exist */ }
    }
    await browser.close()
  }
}

try {
  await main()
} catch (error) {
  const detail = safeError(error)
  report.failure = { case: currentCase, ...detail }
  report.result = 'fail'
  report.classification = detail.classification
  report.finishedAt = new Date().toISOString()
} finally {
  writeReport()
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
