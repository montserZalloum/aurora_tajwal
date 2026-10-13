import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, databaseNameFromUrl, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { a2, r2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
const DATABASE = 'tajwal_qa_gx_b2_noholder'
const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'GX-B2-NOHOLDER-ATTENDANCE'
const QA_PREFIX = 'QA-B2-NOHOLDER'
const EFFECTIVE_FROM = '2026-07-01'
const JULY_END = '2026-07-31'
const JULY_CONTROL_DATE = '2026-07-07'
const RUN_DIR = config.runDir
const DATA_DIR = path.join(RUN_DIR, 'data')
const BOOTSTRAP_PATH = path.join(DATA_DIR, 'gx-b2-noholder-bootstrap.json')
const CONVENTION_PATH = path.join(DATA_DIR, 'gx-b2-noholder-a10-convention.json')
const SOURCE_DATA_DIR = DATA_DIR

type SourceTerms = {
  sourceAlias: string
  asOf: string
  terms: Array<Record<string, string>>
  identityFieldsRetained: boolean
}
type SourcePair = {
  entryDate: string
  inAt: string
  outAt: string
  durationSeconds: number
  sourceEventsPresent: boolean
  copiedWithoutClockChanges: boolean
}
type DerivedB1 = {
  sourceScope: string
  site: string
  sourceCycle: {
    code: string
    cycleLengthDays: number
    anchorDate: string
    transitionRule: string
    sequence: Array<{ shift: string; days: number; nominalSeconds: number }>
  }
  pattern: {
    sourceCode: string
    derivedCode: string
    from: string
    to: string
    periodKind: string
  }
  patternDaysMatchSource: boolean
  patternReadback: { days: number; totalSeconds: number; sourceAndDerivedDayDigestEqual: boolean }
  status: string
}
type SiteFacts = {
  siteCount: number
  clientCount: number
  siteId: string | null
  clientId: string | null
  legalEntityId: string | null
}
type DepartmentFacts = {
  departmentCount: number
  departmentId: string | null
  legalEntityId: string | null
  siteId: string | null
  clientId: string | null
  activeContracts: number
  attendanceRecords: number
  dailySheets: number
  cycleCount: number
  monthlyPatternCount: number
}
type ConventionReadback = {
  database?: string
  status?: string
  effectiveFrom?: string
  block?: { class?: string; kind?: string; status?: number | null }
  draftReadback?: Array<{ attendanceType: string; multiplier: string; created?: boolean; readback?: boolean }>
  preActivation?: { completenessStatus?: number; dryRunStatus?: number; period?: string }
  activeReadback?: Array<{ attendanceType: string; multiplier: string; readback: boolean }>
  activation?: { status?: number; effectiveFrom?: string; effectiveDateReadback?: boolean; actorRole?: string }
}

const sourceTermsPath = path.join(SOURCE_DATA_DIR, 'scopeux-source-contract-terms.json')
const sourcePairPath = path.join(SOURCE_DATA_DIR, 'scopeux-source-pair.json')
const derivedB1Path = path.join(SOURCE_DATA_DIR, 'scopeux-derived-b1.json')

const report: Record<string, unknown> = {
  database: config.expectedDb,
  status: 'RUNNING',
  fixture: { client: 'CL-02', site: 'PHOS-SHD', departmentAlias: DEPARTMENT, workerAliasReservedForG24: 'D-NH' },
  qaPersonaPrefix: QA_PREFIX,
  sourceInputs: {},
  actions: {},
  startedAt: new Date().toISOString(),
  privacy: { rawIds: false, employeeNames: false, jobNumbers: false, nationalIds: false, passwords: false },
}

const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
let seedTempDir = ''
let conventionTempDir = ''
let conventionGate: Record<string, unknown> = {
  database: DATABASE,
  status: 'BLOCKED',
  basis: 'CONVENTION',
  effectiveFrom: EFFECTIVE_FROM,
  activation: { status: 0, effectiveFrom: EFFECTIVE_FROM, effectiveDateReadback: false, actorRole: 'project_manager' },
  activeReadback: [],
}

function sqlText(value: string): string { return `'${value.replaceAll("'", "''")}'` }

function queryJson<T>(sql: string, name: string): T {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName: `gx-b2-noholder-${name}` }).trim()
  if (!output) throw new HarnessError('DATABASE', `Guarded read-only lookup returned no row for ${name}.`)
  try { return JSON.parse(output) as T }
  catch { throw new HarnessError('DATABASE', `Guarded read-only lookup returned invalid data for ${name}.`) }
}

function readSourceInputs(): { terms: SourceTerms; pair: SourcePair; derived: DerivedB1 } {
  for (const file of [sourceTermsPath, sourcePairPath, derivedB1Path]) {
    if (!existsSync(file)) throw new HarnessError('CONFIGURATION', `Required source-backed setup record is missing: ${path.basename(file)}.`)
  }
  const terms = JSON.parse(readFileSync(sourceTermsPath, 'utf8')) as SourceTerms
  const pair = JSON.parse(readFileSync(sourcePairPath, 'utf8')) as SourcePair
  const derived = JSON.parse(readFileSync(derivedB1Path, 'utf8')) as DerivedB1
  const sourceTerm = terms.terms?.[0]
  if (terms.sourceAlias !== 'E18' || terms.asOf !== JULY_CONTROL_DATE || terms.identityFieldsRetained !== false
    || terms.terms.length !== 1 || sourceTerm?.grade !== 'بدون درجة'
    || !sourceTerm?.['work-package']?.includes('لن يُفوتر هذا العقد')
    || !sourceTerm?.rate?.startsWith('945.6000')) {
    throw new HarnessError('CONFIGURATION', 'The sanitized E-3 source terms are not the expected July source-backed contract record.')
  }
  if (pair.entryDate !== JULY_CONTROL_DATE || pair.inAt !== '06:02:00' || pair.outAt !== '12:18:00'
    || pair.durationSeconds !== 22_560 || !pair.sourceEventsPresent || !pair.copiedWithoutClockChanges) {
    throw new HarnessError('CONFIGURATION', 'The source-backed July pair does not match the verified second-precision control.')
  }
  const cycleDays = derived.sourceCycle.sequence.reduce((sum, item) => sum + item.days, 0)
  if (derived.status !== 'ready-for-R5' || !derived.patternDaysMatchSource
    || !derived.patternReadback.sourceAndDerivedDayDigestEqual
    || derived.sourceScope !== 'الفوسفات' || derived.site !== SITE
    || derived.sourceCycle.code !== 'B1' || cycleDays !== derived.sourceCycle.cycleLengthDays
    || derived.pattern.sourceCode !== 'B1-2026-07' || derived.pattern.derivedCode !== 'B1'
    || derived.pattern.from !== EFFECTIVE_FROM || derived.pattern.to !== JULY_END
    || derived.pattern.periodKind !== 'monthly_slice') {
    throw new HarnessError('CONFIGURATION', 'The derived B1 source record is incomplete or differs from the verified July source slice.')
  }
  report.sourceInputs = {
    contract: { sourceAlias: terms.sourceAlias, asOf: terms.asOf, grade: sourceTerm.grade, workPackage: 'none', monthlyRate: '945.6000', identityFieldsRetained: false },
    pairedDeviceTimes: { entryDate: pair.entryDate, inAt: pair.inAt, outAt: pair.outAt, durationSeconds: pair.durationSeconds, sourceEventsPresent: true, copiedWithoutClockChanges: true },
    roster: { sourcePatternCode: derived.pattern.sourceCode, derivedPatternCode: derived.pattern.derivedCode, from: derived.pattern.from, to: derived.pattern.to, periodKind: derived.pattern.periodKind, sourceAndDerivedDayDigestEqual: true, days: derived.patternReadback.days, totalSeconds: derived.patternReadback.totalSeconds },
  }
  return { terms, pair, derived }
}

function readSiteFacts(): SiteFacts {
  return queryJson<SiteFacts>(`
    SELECT jsonb_build_object(
      'siteCount', count(DISTINCT s.id),
      'clientCount', count(DISTINCT c.id),
      'siteId', min(s.id),
      'clientId', min(c.id),
      'legalEntityId', min(s.legal_entity_id)
    )::text
    FROM site s
    JOIN client c ON c.id=s.client_id
    WHERE s.name_ar=${sqlText(SITE)} AND c.name_ar=${sqlText(CLIENT)} AND s.archived_at IS NULL
  `, 'site-facts')
}

function readDepartmentFacts(): DepartmentFacts {
  return queryJson<DepartmentFacts>(`
    WITH selected_site AS (
      SELECT s.id, s.client_id, s.legal_entity_id
      FROM site s JOIN client c ON c.id=s.client_id
      WHERE s.name_ar=${sqlText(SITE)} AND c.name_ar=${sqlText(CLIENT)}
    ), selected_department AS (
      SELECT d.id, d.legal_entity_id, d.site_id
      FROM department d JOIN selected_site s ON s.id=d.site_id
      WHERE d.name_ar=${sqlText(DEPARTMENT)}
    )
    SELECT jsonb_build_object(
      'departmentCount', (SELECT count(*) FROM selected_department),
      'departmentId', (SELECT min(id) FROM selected_department),
      'legalEntityId', (SELECT min(legal_entity_id) FROM selected_department),
      'siteId', (SELECT min(id) FROM selected_site),
      'clientId', (SELECT min(client_id) FROM selected_site),
      'activeContracts', (
        SELECT count(*) FROM employment_contract ec
        WHERE ec.department_id=(SELECT min(id) FROM selected_department)
          AND ec.effective_from <= DATE '${JULY_END}'
          AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '${EFFECTIVE_FROM}')
      ),
      'attendanceRecords', (
        SELECT count(*) FROM attendance_record ar
        WHERE ar.department_id=(SELECT min(id) FROM selected_department)
          AND ar.entry_date BETWEEN DATE '${EFFECTIVE_FROM}' AND DATE '${JULY_END}'
          AND NOT ar.voided_by_reattribution
      ),
      'dailySheets', (
        SELECT count(*) FROM daily_sheet ds
        WHERE ds.department_id=(SELECT min(id) FROM selected_department)
          AND ds.sheet_date BETWEEN DATE '${EFFECTIVE_FROM}' AND DATE '${JULY_END}'
      ),
      'cycleCount', (
        SELECT count(*) FROM cycle_definition cy
        WHERE cy.scope_department_id=(SELECT min(id) FROM selected_department) AND cy.code='B1' AND cy.retired_at IS NULL
      ),
      'monthlyPatternCount', (
        SELECT count(*) FROM roster_pattern rp
        WHERE rp.scope_department_id=(SELECT min(id) FROM selected_department) AND rp.code='B1'
          AND rp.period_kind='monthly_slice' AND rp.period_start=DATE '${EFFECTIVE_FROM}'
          AND rp.period_end=DATE '${JULY_END}' AND rp.retired_at IS NULL
      )
    )::text
  `, 'department-facts')
}

function readPatternComparison(source: DerivedB1): { sourceCount: number; derivedCount: number; sourceDays: number; derivedDays: number; sourceTotalSeconds: number; derivedTotalSeconds: number; dayDetailsMatch: boolean } {
  return queryJson(`
    WITH target_patterns AS (
      SELECT rp.id, d.name_ar AS department_name, rp.code, rp.period_kind, rp.period_start, rp.period_end
      FROM roster_pattern rp
      JOIN site s ON s.id=rp.scope_site_id
      JOIN department d ON d.id=rp.scope_department_id
      WHERE s.name_ar=${sqlText(SITE)}
        AND ((d.name_ar=${sqlText(source.sourceScope)} AND rp.code=${sqlText(source.pattern.sourceCode)})
          OR (d.name_ar=${sqlText(DEPARTMENT)} AND rp.code=${sqlText(source.pattern.derivedCode)}))
        AND rp.period_kind=${sqlText(source.pattern.periodKind)}
        AND rp.period_start=DATE '${EFFECTIVE_FROM}' AND rp.period_end=DATE '${JULY_END}'
        AND rp.retired_at IS NULL
    ), rollups AS (
      SELECT tp.department_name, tp.code, tp.id,
        count(pd.date)::int AS days,
        coalesce(sum(pd.seconds),0)::int AS total_seconds,
        md5(string_agg(concat_ws(':', pd.date::text, pd.day_kind, pd.seconds::text, coalesce(st.name_ar,'REST'), pd.boundary_split::text, coalesce(pd.boundary_role,'')), '|' ORDER BY pd.date)) AS day_digest
      FROM target_patterns tp
      LEFT JOIN pattern_day pd ON pd.roster_pattern_id=tp.id
      LEFT JOIN shift_type st ON st.id=pd.shift_type_id
      GROUP BY tp.department_name, tp.code, tp.id
    ), source_row AS (SELECT * FROM rollups WHERE department_name=${sqlText(source.sourceScope)}),
       derived_row AS (SELECT * FROM rollups WHERE department_name=${sqlText(DEPARTMENT)})
    SELECT jsonb_build_object(
      'sourceCount', (SELECT count(*) FROM source_row),
      'derivedCount', (SELECT count(*) FROM derived_row),
      'sourceDays', (SELECT days FROM source_row LIMIT 1),
      'derivedDays', (SELECT days FROM derived_row LIMIT 1),
      'sourceTotalSeconds', (SELECT total_seconds FROM source_row LIMIT 1),
      'derivedTotalSeconds', (SELECT total_seconds FROM derived_row LIMIT 1),
      'dayDetailsMatch', (SELECT day_digest FROM source_row LIMIT 1) = (SELECT day_digest FROM derived_row LIMIT 1)
    )::text
  `, 'july-pattern-comparison')
}

function verifyQaPersonaSeed(departmentId: string, clientId: string): { seededAccounts: number; departmentHeadActive: boolean; departmentHeadRole: boolean; departmentOnlyScope: boolean; noEntityScope: boolean; clientRepLinkedAndActive: boolean } {
  return queryJson(`
    SELECT jsonb_build_object(
      'seededAccounts', (SELECT count(*) FROM user_account ua WHERE ua.login LIKE '${QA_PREFIX}-%' AND ua.created_by='qa-seed' AND ua.status='active'),
      'departmentHeadActive', EXISTS (SELECT 1 FROM user_account ua WHERE ua.login='${QA_PREFIX}-DEPARTMENT-HEAD' AND ua.status='active' AND ua.created_by='qa-seed'),
      'departmentHeadRole', EXISTS (
        SELECT 1 FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL JOIN role r ON r.id=ur.role_id
        WHERE ua.login='${QA_PREFIX}-DEPARTMENT-HEAD' AND r.code='department_head'
      ),
      'departmentOnlyScope', EXISTS (
        SELECT 1 FROM user_account ua JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
        WHERE ua.login='${QA_PREFIX}-DEPARTMENT-HEAD' AND ds.scope_kind='department' AND ds.scope_ref=${sqlText(departmentId)}
      ) AND (SELECT count(*) FROM user_account ua JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL WHERE ua.login='${QA_PREFIX}-DEPARTMENT-HEAD')=1,
      'noEntityScope', NOT EXISTS (
        SELECT 1 FROM user_account ua JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
        WHERE ua.login='${QA_PREFIX}-DEPARTMENT-HEAD' AND ds.scope_kind='legal_entity'
      ),
      'clientRepLinkedAndActive', EXISTS (
        SELECT 1 FROM user_account ua JOIN external_user_link el ON el.user_account_id=ua.id
        WHERE ua.login='${QA_PREFIX}-CLIENT' AND ua.status='active' AND ua.created_by='qa-seed'
          AND ua.client_id=${sqlText(clientId)} AND el.client_id=${sqlText(clientId)} AND el.offboarded_at IS NULL
      )
    )::text
  `, 'qa-persona-readback')
}

function required2xx(value: unknown, label: string): number {
  const status = Number((value as { status?: number } | null)?.status ?? 0)
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${status}.`, { status })
  return status
}

async function seedNoHolderQaAccounts(org: { legalEntityId: string; clientId: string; siteId: string; departmentId: string }): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl || databaseNameFromUrl(databaseUrl) !== DATABASE || !process.env.QA_SEED_PASSWORD) {
    throw new HarnessError('CONFIGURATION', 'No-holder QA user seeding requires its explicit target URL and private QA seed password.')
  }
  seedTempDir = mkdtempSync(path.join(os.tmpdir(), 'gx-b2-noholder-qa-seed-'))
  const manifestPath = path.join(seedTempDir, 'qa-org.json')
  const manifest = {
    ...org,
    prefix: QA_PREFIX,
    compositePersonas: ['department_head'],
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    execFileSync('pnpm', ['-C', 'api', 'db:seed:qa', manifestPath], {
      cwd: config.worktree,
      env: { ...process.env, DATABASE_URL: databaseUrl, QA_EXPECTED_DB: DATABASE },
      stdio: 'ignore',
      timeout: 120_000,
    })
  } catch {
    throw new HarnessError('DATABASE', 'The isolated no-holder QA persona seed failed; command output was withheld.')
  }
  const roles = verifyQaPersonaSeed(org.departmentId, org.clientId)
  if (roles.seededAccounts < 5 || !roles.departmentHeadActive || !roles.departmentHeadRole || !roles.departmentOnlyScope || !roles.noEntityScope || !roles.clientRepLinkedAndActive) {
    throw new HarnessError('DATABASE', 'The QA seed read-back did not confirm the required active linked representative and strict department-head persona.')
  }
  report.actions = {
    ...(report.actions as Record<string, unknown>),
    qaSeed: { status: 'PASS', accountCount: roles.seededAccounts, prefix: QA_PREFIX, departmentHeadRole: true, departmentOnlyScope: true, legalEntityScope: false, linkedClientRepPresent: true },
  }
}

function copyNoHolderConventionGate(): void {
  const sourceScript = path.join(config.worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b2/scripts/scopeux-a10-convention.ts')
  mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 })
  conventionTempDir = mkdtempSync(path.join(RUN_DIR, '.gx-b2-noholder-a10-'))
  const childOut = path.join(conventionTempDir, 'data/scopeux-a10-convention.json')
  const childEnv = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL,
    QA_EXPECTED_DB: DATABASE,
    TAJWAL_E2E_EXPECTED_DB: DATABASE,
    TAJWAL_E2E_WORKTREE: config.worktree,
    TAJWAL_E2E_RUN_DIR: conventionTempDir,
    TAJWAL_E2E_A10_CONVENTION_EFFECTIVE_FROM: EFFECTIVE_FROM,
  }
  let childExitOk = true
  let childExitCode: number | null = 0
  let childExceptionClass: string | null = null
  let childErrorKind: string | null = null
  try {
    execFileSync('pnpm', ['-C', 'tools/e2e', 'exec', 'tsx', sourceScript], {
      cwd: config.worktree,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 240_000,
    })
  } catch (error) {
    childExitOk = false
    const failure = error as { status?: unknown; stdout?: unknown; stderr?: unknown }
    childExitCode = typeof failure.status === 'number' ? failure.status : null
    const childText = [failure.stderr, failure.stdout].map((value) =>
      Buffer.isBuffer(value) ? value.toString('utf8') : typeof value === 'string' ? value : '',
    ).join('\n')
    childExceptionClass = ['HarnessError', 'ProductError', 'TypeError', 'ReferenceError', 'RangeError', 'Error']
      .find((name) => childText.includes(name)) ?? null
    childErrorKind = [
      'SELECTOR_NOT_FOUND', 'SELECTOR_AMBIGUOUS', 'TIMEOUT', 'CONFIGURATION', 'BROWSER', 'DATABASE',
      'NAVIGATION', 'EVIDENCE', 'IO', 'AUTH_RECOVERED', 'AUTOMATION', 'API_NON_2XX', 'VISIBLE_ERROR', 'UI_FEEDBACK_MISMATCH',
    ].find((kind) => childText.includes(kind)) ?? null
  }

  let source: ConventionReadback = {}
  const childReportAvailable = existsSync(childOut)
  if (childReportAvailable) {
    try { source = JSON.parse(readFileSync(childOut, 'utf8')) as ConventionReadback }
    catch { source = {} }
  }
  const childDiagnostic = {
    exitCode: childExitCode,
    exceptionClass: childExceptionClass,
    errorKind: childErrorKind,
    reportAvailable: childReportAvailable,
    reportStatus: source.status ?? null,
    reportBlock: source.block ? {
      class: source.block.class ?? null,
      kind: source.block.kind ?? null,
      status: source.block.status ?? null,
    } : null,
    preActivation: source.preActivation ?? null,
    draftReadback: Array.isArray(source.draftReadback)
      ? source.draftReadback.map(({ attendanceType, multiplier, created, readback }) => ({ attendanceType, multiplier, created: created ?? null, readback: readback ?? null }))
      : [],
  }
  const expected = [
    { attendanceType: 'شهري', multiplier: '1.5000' },
    { attendanceType: 'شفتات', multiplier: '1.2500' },
    { attendanceType: 'يوميات', multiplier: '1.0000' },
  ]
  const actualReadback = Array.isArray(source.activeReadback) ? source.activeReadback : []
  const correctRows = expected.every((wanted) => actualReadback.some((actual) => actual.attendanceType === wanted.attendanceType && actual.multiplier === wanted.multiplier && actual.readback === true))
  const effectiveDateReadback = source.activation?.effectiveDateReadback === true && source.activation?.effectiveFrom === EFFECTIVE_FROM
  const pass = childExitOk && source.database === DATABASE && source.status === 'PASS' && source.effectiveFrom === EFFECTIVE_FROM && effectiveDateReadback && correctRows
  conventionGate = {
    database: DATABASE,
    status: pass ? 'PASS' : 'BLOCKED',
    basis: 'CONVENTION',
    site: 'Phosphate/Shidiya',
    effectiveFrom: EFFECTIVE_FROM,
    matrix: expected,
    actor: 'U-104 payroll-approver / U-140 project-manager',
    activation: {
      status: source.activation?.status ?? 0,
      effectiveFrom: EFFECTIVE_FROM,
      effectiveDateReadback,
      actorRole: 'project_manager',
    },
    childDiagnostic,
    activeReadback: expected.map((wanted) => ({
      ...wanted,
      readback: actualReadback.some((actual) => actual.attendanceType === wanted.attendanceType && actual.multiplier === wanted.multiplier && actual.readback === true),
    })),
  }
  writeFileSync(CONVENTION_PATH, `${JSON.stringify(conventionGate, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })

  const screenshot = path.join(conventionTempDir, 'screenshots/scopeux-a10-convention-activated.png')
  let screenshotCopied = false
  if (pass && existsSync(screenshot) && statSync(screenshot).size <= 1_000_000) {
    const destination = path.join(RUN_DIR, 'screenshots/gx-b2-noholder-a10-activation.png')
    mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
    copyFileSync(screenshot, destination)
    screenshotCopied = true
  }
  report.actions = {
    ...(report.actions as Record<string, unknown>),
    a10Convention: { status: pass ? 'PASS' : 'BLOCKED', effectiveFrom: EFFECTIVE_FROM, matrix: expected, evidenceScreenshotCopied: screenshotCopied, dedicatedReadback: 'data/gx-b2-noholder-a10-convention.json', childDiagnostic },
  }
  if (!pass) throw new HarnessError('CONFIGURATION', 'The no-holder July A-10 CONVENTION gate did not pass its effective-date and matrix read-back.')
}

async function main(): Promise<void> {
  if (config.expectedDb !== DATABASE) throw new HarnessError('CONFIGURATION', `No-holder bootstrap refuses any database other than ${DATABASE}.`)
  const databaseUrl = assertGuardedDatabase(config, process.env, { requireUrl: true })
  if (databaseNameFromUrl(databaseUrl.toString()) !== DATABASE) throw new HarnessError('CONFIGURATION', 'The explicit DATABASE_URL is not the dedicated no-holder QA database.')
  if (!process.env.QA_SEED_PASSWORD) throw new HarnessError('CONFIGURATION', 'The private QA seeding password is not available in the environment.')

  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  writeFileSync(CONVENTION_PATH, `${JSON.stringify(conventionGate, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    const { derived } = readSourceInputs()
    const siteFacts = readSiteFacts()
    if (siteFacts.siteCount !== 1 || siteFacts.clientCount !== 1 || !siteFacts.siteId || !siteFacts.clientId || !siteFacts.legalEntityId) {
      throw new HarnessError('CONFIGURATION', 'The Phosphate source site did not resolve to exactly one persisted site/client/entity hierarchy.')
    }
    const sourcePatternBefore = readPatternComparison(derived)
    if (sourcePatternBefore.sourceCount !== 1 || sourcePatternBefore.sourceDays !== derived.patternReadback.days
      || sourcePatternBefore.sourceTotalSeconds !== derived.patternReadback.totalSeconds) {
      throw new HarnessError('CONFIGURATION', 'The July source B1 pattern no longer matches its recorded source-backed day totals.')
    }

    let facts = readDepartmentFacts()
    if (facts.departmentCount > 1) throw new HarnessError('CONFIGURATION', 'More than one exact no-holder department exists; stopped before writing.')
    if (facts.departmentCount === 0) {
      browser = await launchBrowser(config)
      const context = await createContext(browser, { config, userId: 'U-140' })
      contexts.push({ user: 'U-140', context })
      const owner = await loginAs(context, 'U-140', config)
      const created = await a2.createDepartment(owner, {
        site: SITE,
        nameAr: DEPARTMENT,
        nameEn: DEPARTMENT,
        openedOn: EFFECTIVE_FROM,
      }, { config, evidence: 'shot', evidenceKey: 'gx-b2-noholder-a2-create-derived-department' }) as { status?: number }
      const status = required2xx(created, 'A-2 owning project-manager department creation')
      report.actions = { ...(report.actions as Record<string, unknown>), a2Department: { status, created: true, departmentAlias: DEPARTMENT, actor: 'U-140' } }
      facts = readDepartmentFacts()
    }
    if (facts.departmentCount !== 1 || !facts.departmentId || facts.siteId !== siteFacts.siteId
      || facts.clientId !== siteFacts.clientId || facts.legalEntityId !== siteFacts.legalEntityId) {
      throw new HarnessError('CONFIGURATION', 'The no-holder department did not read back under the exact Phosphate client/site/entity hierarchy.')
    }
    if (facts.activeContracts !== 0 || facts.attendanceRecords !== 0 || facts.dailySheets !== 0) {
      throw new HarnessError('CONFIGURATION', 'The no-holder department already contains July contracts, attendance, or sheets; stopped before further fixture setup.')
    }
    if (!(report.actions as Record<string, unknown>).a2Department) {
      report.actions = { ...(report.actions as Record<string, unknown>), a2Department: { status: 200, created: false, reused: true, departmentAlias: DEPARTMENT, actor: 'U-140' } }
    }

    const org = {
      legalEntityId: facts.legalEntityId,
      clientId: facts.clientId,
      siteId: facts.siteId,
      departmentId: facts.departmentId,
    }
    await seedNoHolderQaAccounts(org)

    const cycle = derived.sourceCycle
    const pattern = derived.pattern
    let cycleWasCreated = false
    let monthlySliceWasGenerated = false
    if (facts.cycleCount === 0 || facts.monthlyPatternCount === 0) {
      if (!browser) browser = await launchBrowser(config)
      let owner = contexts.find((item) => item.user === 'U-140')?.context
      let ownerPage
      if (!owner) {
        owner = await createContext(browser, { config, userId: 'U-140' })
        contexts.push({ user: 'U-140', context: owner })
      }
      ownerPage = await loginAs(owner, 'U-140', config)
      if (facts.cycleCount === 0) {
        const created = await r2.createCycle(ownerPage, {
          code: cycle.code,
          name: 'B1 مشتق GX-B2 NoHolder',
          site: SITE,
          department: DEPARTMENT,
          lengthDays: cycle.cycleLengthDays,
          anchorDate: cycle.anchorDate,
          segments: cycle.sequence.map((segment) => ({ shift: segment.shift === 'rest' ? '' : segment.shift, days: segment.days })),
        }, { config, evidence: 'shot', evidenceKey: 'gx-b2-noholder-r2-create-source-backed-b1-cycle' }) as { status?: number }
        required2xx(created, 'R-2 source-backed B1 cycle creation')
        cycleWasCreated = true
        facts = readDepartmentFacts()
      }
      if (facts.cycleCount !== 1) throw new HarnessError('CONFIGURATION', 'R-2 did not leave exactly one live B1 cycle in the no-holder department.')
      if (facts.monthlyPatternCount === 0) {
        const generated = await r2.generatePatterns(ownerPage, {
          cycle: 'B1 مشتق GX-B2 NoHolder',
          from: pattern.from,
          to: pattern.to,
          periodKind: pattern.periodKind,
          patternCode: pattern.derivedCode,
        }, { config, evidence: 'shot', evidenceKey: 'gx-b2-noholder-r2-generate-july-b1-slice' }) as { status?: number }
        required2xx(generated, 'R-2 July B1 monthly-slice generation')
        monthlySliceWasGenerated = true
      }
    }
    facts = readDepartmentFacts()
    if (facts.cycleCount !== 1 || facts.monthlyPatternCount !== 1) {
      throw new HarnessError('CONFIGURATION', 'Read-only R-2 verification did not find exactly one no-holder B1 cycle and July monthly slice.')
    }
    const patternReadback = readPatternComparison(derived)
    if (patternReadback.sourceCount !== 1 || patternReadback.derivedCount !== 1
      || patternReadback.sourceDays !== patternReadback.derivedDays
      || patternReadback.sourceTotalSeconds !== patternReadback.derivedTotalSeconds
      || !patternReadback.dayDetailsMatch
      || patternReadback.derivedDays !== derived.patternReadback.days
      || patternReadback.derivedTotalSeconds !== derived.patternReadback.totalSeconds) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The no-holder July B1 slice does not match the source pattern day-by-day read-back.')
    }
    report.actions = {
      ...(report.actions as Record<string, unknown>),
      r2SourceBackedPattern: { status: 200, cycleCreated: cycleWasCreated, monthlySliceGenerated: monthlySliceWasGenerated, sourceCode: pattern.sourceCode, derivedCode: pattern.derivedCode, periodKind: pattern.periodKind, from: pattern.from, to: pattern.to, days: patternReadback.derivedDays, totalSeconds: patternReadback.derivedTotalSeconds, sourceAndDerivedDayDigestEqual: patternReadback.dayDetailsMatch },
    }

    copyNoHolderConventionGate()
    report.status = 'PASS'
    report.finishedAt = new Date().toISOString()
  } catch (error) {
    report.status = 'BLOCKED'
    report.failure = error instanceof ProductError
      ? { classification: 'product', kind: error.kind, status: error.status ?? null }
      : error instanceof HarnessError
        ? { classification: 'harness-or-setup', kind: error.kind }
        : { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
    report.finishedAt = new Date().toISOString()
    throw error
  } finally {
    writeFileSync(BOOTSTRAP_PATH, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    writeFileSync(CONVENTION_PATH, `${JSON.stringify(conventionGate, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was persisted */ }
    }
    await browser?.close()
    if (seedTempDir) rmSync(seedTempDir, { recursive: true, force: true })
    if (conventionTempDir) rmSync(conventionTempDir, { recursive: true, force: true })
  }
  process.stdout.write('PASS: no-holder department, strict department-head QA seed, source-backed July B1 slice, and July 1 A-10 convention are ready; raw identifiers were kept private.\n')
}

await main()
