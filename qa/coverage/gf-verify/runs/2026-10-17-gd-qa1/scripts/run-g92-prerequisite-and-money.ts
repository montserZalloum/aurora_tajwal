import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { classification, p2, p4, t2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Variant = 'control' | 'same-day2' | 'same-mid' | 'rate-change'
type Person = { id: string; jobNumber: string; nameAr: string; departmentId: string; departmentName: string; siteName: string }

const config = loadConfig()
assertGuardedDatabase(config)
const variant = process.env.GDV1_G92_VARIANT as Variant | undefined
const cases: Record<Variant, { database: string; expectedTotal: string; expectedSegments: string[]; expectedVersions: number; rateChange: boolean }> = {
  control: { database: 'tajwal_qa_gdv1_phos_g92_control', expectedTotal: '952.1153', expectedSegments: ['952.1153'], expectedVersions: 1, rateChange: false },
  'same-day2': { database: 'tajwal_qa_gdv1_phos_g92_same', expectedTotal: '952.1153', expectedSegments: [], expectedVersions: 2, rateChange: false },
  'same-mid': { database: 'tajwal_qa_gdv1_phos_g92_mid', expectedTotal: '952.1153', expectedSegments: [], expectedVersions: 2, rateChange: false },
  'rate-change': { database: 'tajwal_qa_gdv1_phos_g92_rate', expectedTotal: '573.5483', expectedSegments: ['16.1290', '557.4193'], expectedVersions: 2, rateChange: true },
}
if (!variant || !(variant in cases) || config.expectedDb !== cases[variant].database) {
  throw new HarnessError('CONFIGURATION', 'G-92 completion requires one matching imported-snapshot Phosphate July clone.')
}
const testCase = cases[variant]
const month = '2026-07'
// Resolve the QA-A roster identities by normalized name hash at runtime; only pseudonymous aliases are written to this run folder.
const decisions = [
  { alias: 'T2-15-A', date: '2026-07-15', nameHash: 'd10749cd1d7385bb1285c8252738891ef5de601152830550cc33e74036cf8c0c' },
  { alias: 'T2-22-A', date: '2026-07-22', nameHash: 'e778440a2850732ba51c387f75277bfd397d85bbd1ff0f617275b1b9ef8501c4' },
  { alias: 'T2-27-A', date: '2026-07-27', nameHash: 'd10749cd1d7385bb1285c8252738891ef5de601152830550cc33e74036cf8c0c' },
  { alias: 'T2-31-A', date: '2026-07-31', nameHash: 'd10749cd1d7385bb1285c8252738891ef5de601152830550cc33e74036cf8c0c' },
  { alias: 'T2-31-B', date: '2026-07-31', nameHash: '84c8b2401d06e1a121e5b27f87e97d2b81d2785286419c035c0f9a69913d92ad' },
  { alias: 'T2-31-C', date: '2026-07-31', nameHash: '5081a2c75333b5250343db06cf06cdfca1896931f1e284d69a8a6b4901a50fd7' },
] as const
const expectedByDate = [
  { date: '2026-07-15', accepted: 1 },
  { date: '2026-07-22', accepted: 1 },
  { date: '2026-07-27', accepted: 1 },
  { date: '2026-07-31', accepted: 3 },
]
const privateIdentifiers = new Set<string>()
const runDir = config.runDir
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })

function sql(value: string) { return `'${value.replaceAll("'", "''")}'` }
function normalizedNameHash(value: string) {
  const normalized = value.normalize('NFKC').replace(/[\u200e\u200f\u061c]/g, '').replace(/\s+/g, ' ').trim()
  return createHash('sha256').update(normalized).digest('hex')
}
function units4(values: readonly string[]): bigint {
  return values.reduce((sum, value) => {
    const raw = value.replaceAll(',', '').trim()
    const negative = raw.startsWith('-')
    const [whole = '0', fraction = ''] = raw.replace(/^-/, '').split('.')
    const valueUnits = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4))
    return sum + (negative ? -valueUnits : valueUnits)
  }, 0n)
}
function format4(value: bigint): string {
  const sign = value < 0n ? '-' : ''
  const magnitude = value < 0n ? -value : value
  return `${sign}${magnitude / 10_000n}.${String(magnitude % 10_000n).padStart(4, '0')}`
}
function errorSummary(error: unknown) {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const code = typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
    const details = payload.details && typeof payload.details === 'object'
      ? payload.details as Record<string, unknown>
      : nested.details && typeof nested.details === 'object' ? nested.details as Record<string, unknown> : {}
    const coverage = Object.fromEntries(['missing', 'stale', 'halted', 'unassessed_days', 'total_gaps']
      .filter((key) => Number.isSafeInteger(details[key])).map((key) => [key, details[key]]))
    return { class: 'product', kind: error.kind, status: error.status ?? null, code, ...(Object.keys(coverage).length ? { coverage } : {}) }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}
function blockerKinds(rows: Array<Record<string, string>>): string[] {
  const kinds = new Set<string>()
  for (const row of rows) {
    const text = Object.values(row).join(' ').toLowerCase()
    if (/ضريب|tax|bracket/.test(text)) kinds.add('missing_tax_bracket')
    if (/ضمان|اجتماع|social|wage|أجر.*حد|حد.*أجر/.test(text)) kinds.add('social_security_wage_bound')
    if (!/ضريب|tax|bracket|ضمان|اجتماع|social|wage|أجر.*حد|حد.*أجر/.test(text)) kinds.add('other_blocker')
  }
  return [...kinds].sort()
}
async function captureT2(page: import('playwright-core').Page, key: string) {
  const main = page.locator('main')
  await main.screenshot({
    path: path.join(runDir, 'screenshots', `${key}.png`),
    animations: 'disabled',
    mask: [
      page.getByTestId('t2-row').locator('td:nth-child(2)'),
      page.getByTestId('t2-row').locator('td:nth-child(3)'),
      main.locator('input'),
      main.locator('select'),
    ],
    maskColor: '#111827',
  })
}
async function captureP2(page: import('playwright-core').Page, key: string) {
  await page.locator('main').screenshot({
    path: path.join(runDir, 'screenshots', `${key}.png`),
    animations: 'disabled',
    mask: [page.locator('main table'), page.locator('main input'), page.locator('main select')],
    maskColor: '#111827',
  })
}
async function captureP4(page: import('playwright-core').Page, key: string) {
  const main = page.locator('main')
  await main.screenshot({
    path: path.join(runDir, 'screenshots', `${key}.png`),
    animations: 'disabled',
    mask: [
      main.locator('input'), main.locator('select'), page.getByTestId('p4-tabs'),
      page.getByTestId('p4-status').locator('xpath=../../..'),
    ],
    maskColor: '#111827',
  })
}

const targetPredicate = testCase.rateChange
  ? "ec.pay_rate=600 AND ec.effective_from=DATE '2026-07-02'"
  : "ec.pay_rate=990.2 AND ec.effective_from<=DATE '2026-07-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')"
const personRows = executePsql(config, `BEGIN READ ONLY;
SELECT DISTINCT p.id, p.master_job_number, p.name_ar, d.id, d.name_ar, s.name_ar
  FROM employment_contract ec
  JOIN person p ON p.id=ec.person_id
  JOIN department d ON d.id=ec.department_id
  JOIN site s ON s.id=d.site_id
 WHERE ${targetPredicate} AND ec.attendance_type='شهري' AND d.name_ar='الفوسفات'
 ORDER BY p.master_job_number, p.id;
ROLLBACK;`).split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
if (personRows.length !== 1 || personRows[0]?.length !== 6) {
  throw new HarnessError('CONFIGURATION', 'G-92 did not resolve exactly one July Phosphate monthly person for this case.')
}
const [personId, jobNumber, nameAr, departmentId, departmentName, siteName] = personRows[0] as [string, string, string, string, string, string]
const person: Person = { id: personId, jobNumber, nameAr, departmentId, departmentName, siteName }
for (const identifier of [person.id, person.jobNumber, person.nameAr, person.departmentId]) privateIdentifiers.add(identifier)
const rosterCandidates = executePsql(config, `BEGIN READ ONLY;
 SELECT DISTINCT p.master_job_number, p.name_ar
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id
  JOIN department d ON d.id=ec.department_id
 WHERE d.name_ar='الفوسفات'
   AND ec.effective_from<=DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')
 ORDER BY p.master_job_number, p.name_ar;
ROLLBACK;`).split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
const rosterPeople = rosterCandidates.map(([candidateJob, candidateName]) => ({ jobNumber: candidateJob ?? '', nameAr: candidateName ?? '' }))
const resolutionSummary = decisions.map((decision) => ({ alias: decision.alias, matches: rosterPeople.filter((candidate) => normalizedNameHash(candidate.nameAr) === decision.nameHash).length }))
if (process.env.GDV1_G92_HASH_DIAGNOSTICS === '1') {
  process.stdout.write(`${JSON.stringify({ case: variant, rosterCandidateCount: rosterPeople.length, resolutionSummary })}\n`)
  process.exit(0)
}
const workers = new Map<string, { jobNumber: string; nameAr: string }>()
for (const decision of decisions) {
  const matches = rosterPeople.filter((candidate) => normalizedNameHash(candidate.nameAr) === decision.nameHash)
  if (matches.length !== 1 || !matches[0]?.jobNumber) {
    throw new HarnessError('CONFIGURATION', `G-92 could not resolve one fixture-safe T-2 worker alias for ${decision.alias}.`)
  }
  workers.set(decision.alias, matches[0])
  privateIdentifiers.add(matches[0].jobNumber)
  privateIdentifiers.add(matches[0].nameAr)
}
if (process.env.GDV1_G92_RESOLVE_ONLY === '1') {
  process.stdout.write(`${JSON.stringify({ case: variant, resolvedT2Aliases: [...workers.keys()], uniqueAliases: workers.size })}\n`)
  process.exit(0)
}

const results: Array<{ alias: string; date: string; decision: string; httpStatus: number; attendanceOrigin: string }> = []
const screenshots: string[] = []
let classificationOutcome: Record<string, unknown> | null = null
let classificationError: ReturnType<typeof errorSummary> | null = null
let p2Error: ReturnType<typeof errorSummary> | null = null
let p4Error: ReturnType<typeof errorSummary> | null = null
let runSummary: Record<string, unknown> | null = null
let browserSlips: Array<{ version: string; status: string; basic: string[] }> = []
let visibleVersionCount = 0

const browser = await launchBrowser(config)
try {
  if (process.env.GDV1_G92_REUSE_T2 === '1') {
    const priorPath = path.join(runDir, 'data', `g92-${variant}-completed.json`)
    const prior = JSON.parse(readFileSync(priorPath, 'utf8')) as { t2?: { decisions?: typeof results }; evidence?: { screenshots?: string[] } }
    const priorDecisions = prior.t2?.decisions ?? []
    const priorCounts = executePsql(config, `BEGIN READ ONLY;
SELECT pp.entry_date::text || E'\\t' || count(*)::text
  FROM punch_pair pp
  JOIN user_account accepter ON accepter.id=pp.accepted_by AND accepter.login='U-121'
  JOIN employment_contract ec ON ec.id=pp.employment_contract_id
  JOIN department d ON d.id=ec.department_id AND d.name_ar='الفوسفات'
 WHERE ec.department_id=${sql(person.departmentId)}
   AND pp.entry_date IN (DATE '2026-07-15', DATE '2026-07-22', DATE '2026-07-27', DATE '2026-07-31')
   AND pp.origin='roster_suggestion_accepted'
 GROUP BY pp.entry_date ORDER BY pp.entry_date;
ROLLBACK;`).split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
    const countMap = new Map(priorCounts.map((row) => [row[0], Number(row[1])]))
    if (priorDecisions.length !== decisions.length || !priorDecisions.every((row) => row.httpStatus === 201)
      || !expectedByDate.every(({ date, accepted }) => countMap.get(date) === accepted)) {
      throw new HarnessError('CONFIGURATION', 'G-92 reuse mode could not verify all six previously accepted T-2 decisions for this person.')
    }
    results.push(...priorDecisions)
    screenshots.push(...(prior.evidence?.screenshots ?? []).filter((file) => file.includes('-t2-assessment-')))
  } else {
    const preparerContext = await createContext(browser, { config, userId: 'U-121' })
    try {
      const preparerPage = await loginAs(preparerContext, 'U-121', config)
      const scope = { department: person.departmentName, site: person.siteName }
      for (const [index, decision] of decisions.entries()) {
        const worker = workers.get(decision.alias)
        if (!worker) throw new HarnessError('CONFIGURATION', `G-92 did not resolve worker alias ${decision.alias}.`)
        const accepted = await t2.acceptRosterSuggestion(preparerPage, { ...scope, date: decision.date, worker: worker.jobNumber }, { config, evidence: 'none' })
        results.push({ alias: decision.alias, date: decision.date, decision: 'accept_roster_suggestion', httpStatus: accepted.status, attendanceOrigin: 'roster_suggestion_accepted' })
        if ([0, 1, 2, decisions.length - 1].includes(index)) {
          const file = `g92-${variant}-t2-assessment-${decision.date}`
          await captureT2(preparerPage, file)
          screenshots.push(`screenshots/${file}.png`)
        }
      }
    } finally { await closeContext(preparerContext) }
  }

  const classificationContext = await createContext(browser, { config, userId: 'U-140' })
  try {
    const projectManagerPage = await loginAs(classificationContext, 'U-140', config)
    try {
      classificationOutcome = await classification.runClassificationScope(projectManagerPage, { departmentName: person.departmentName, period: month }, { config }) as unknown as Record<string, unknown>
      const file = `g92-${variant}-classification`
      await projectManagerPage.locator('main').screenshot({
        path: path.join(runDir, 'screenshots', `${file}.png`), animations: 'disabled',
        mask: [projectManagerPage.locator('main table'), projectManagerPage.locator('main input'), projectManagerPage.locator('main select')],
        maskColor: '#111827',
      })
      screenshots.push(`screenshots/${file}.png`)
    } catch (error) { classificationError = errorSummary(error) }
  } finally { await closeContext(classificationContext) }

  const payrollContext = await createContext(browser, { config, userId: 'U-104' })
  try {
    const payrollPage = await loginAs(payrollContext, 'U-104', config)
    await step(payrollPage, {
      name: `G-92 ${variant} P-2/P-4 after matched T-2 assessments`,
      actor: 'Phosphate payroll owner U-104',
      screen: 'P-2 → P-4',
      action: 'Run the July audit after the same six T-2 decisions and classification in this clone; inspect the person’s basic lines on every contract version even if unrelated blockers halt the run.',
      expected: testCase.rateChange
        ? 'P-4 shows 16.1290 and 557.4193, totaling 573.5483 across both versions.'
        : `P-4 basic totals ${testCase.expectedTotal} across ${testCase.expectedVersions} contract version(s).`,
      observed: (value) => value ? `P-2 status ${String(value.runStatus)}; P-4 ${Array.isArray(value.slips) ? value.slips.length : 0} contract version(s) read.` : 'No browser result.',
    }, async () => {
      let payrollRun: Awaited<ReturnType<typeof p2.runPayroll>>
      try {
        payrollRun = await p2.runPayroll(payrollPage, { month, scope: person.departmentId, stage: 'audit' }, { config })
      } catch (error) {
        p2Error = errorSummary(error)
        const file = `g92-${variant}-p2-refused`
        await captureP2(payrollPage, file).catch(() => undefined)
        screenshots.push(`screenshots/${file}.png`)
        return { runStatus: 'refused', p2Error }
      }

      const rawBlockers = payrollRun.halts as Array<Record<string, string>>
      const kinds = blockerKinds(rawBlockers)
      runSummary = {
        id: payrollRun.id,
        sequence: payrollRun.sequence,
        status: payrollRun.status.replace(/\s+/g, ' ').trim(),
        blockerCount: rawBlockers.length,
        blockerKinds: kinds,
      }
      const p2Shot = `g92-${variant}-p2`
      await captureP2(payrollPage, p2Shot)
      screenshots.push(`screenshots/${p2Shot}.png`)

      try {
        const opened = await p4.openPayslip(payrollPage, { person: person.jobNumber, month }, { config })
        const tabs = payrollPage.locator('[data-testid="p4-tab"][data-row-key]:not([data-row-key="assembled"])')
        visibleVersionCount = await tabs.count()
        const versions: Array<'primary' | 'sibling'> = visibleVersionCount >= 2 ? ['primary', 'sibling'] : ['primary']
        const slips: Array<{ version: string; status: string; basic: string[] }> = []
        for (const version of versions) {
          const slip = visibleVersionCount >= 2
            ? await p4.readPayslip(payrollPage, { person: person.jobNumber, month, slip: version }, { config })
            : await p4.readPayslip(payrollPage, { person: person.jobNumber, month }, { config })
          const basic = slip.lines.filter((line) => /الأجر الأساسي/.test(line.type)).map((line) => line.amount).sort()
          slips.push({ version, status: slip.status, basic })
          const file = `g92-${variant}-p4-${version}`
          await captureP4(payrollPage, file)
          screenshots.push(`screenshots/${file}.png`)
        }
        browserSlips = slips
        return { runStatus: payrollRun.status, blockers: kinds, tabs: opened.tabs.length, slips }
      } catch (error) {
        p4Error = errorSummary(error)
        const file = `g92-${variant}-p4-error`
        await captureP4(payrollPage, file).catch(() => undefined)
        screenshots.push(`screenshots/${file}.png`)
        return { runStatus: payrollRun.status, blockers: kinds, p4Error }
      }
    }, config, { evidence: 'full', evidenceKey: `g92-${variant}-p2-p4-money-path` })
  } finally { await closeContext(payrollContext) }
} finally {
  await browser.close()
  const traceDir = path.join(runDir, 'traces')
  for (const file of readdirSync(traceDir)) {
    if (file.startsWith(`g92-${variant}-`) && file.endsWith('.zip')) {
      sanitizeTraceArchive(path.join(traceDir, file), { identifiers: [...privateIdentifiers] })
    }
  }
}

const contractPredicate = testCase.rateChange
  ? "ec.pay_rate=600 AND ec.effective_from=DATE '2026-07-02'"
  : "ec.pay_rate=990.2 AND ec.effective_from<=DATE '2026-07-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')"
const readbackSql = `WITH target_person AS (
  SELECT DISTINCT p.id, d.id AS department_id
    FROM person p
    JOIN employment_contract ec ON ec.person_id=p.id
    JOIN department d ON d.id=ec.department_id
   WHERE ${contractPredicate} AND ec.attendance_type='شهري' AND d.name_ar='الفوسفات'
), latest_run AS (
  SELECT r.id, r.sequence, r.status
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    JOIN target_person tp ON tp.department_id=ap.department_id
   WHERE ap.year_month=${sql(month)} AND r.version_kind='audit'
   ORDER BY r.sequence DESC LIMIT 1
), target_slips AS (
  SELECT ps.id, ps.employment_contract_id
    FROM latest_run lr JOIN payslip ps ON ps.payroll_run_id=lr.id
    JOIN target_person tp ON tp.id=ps.person_id
), accepted AS (
  SELECT pp.entry_date, count(*)::int AS accepted_count
    FROM punch_pair pp
    JOIN user_account accepter ON accepter.id=pp.accepted_by AND accepter.login='U-121'
    JOIN employment_contract ec ON ec.id=pp.employment_contract_id
    JOIN target_person tp ON tp.department_id=ec.department_id
   WHERE pp.entry_date IN (DATE '2026-07-15', DATE '2026-07-22', DATE '2026-07-27', DATE '2026-07-31')
     AND pp.origin='roster_suggestion_accepted'
   GROUP BY pp.entry_date
), classification_rows AS (
  SELECT count(DISTINCT ar.id)::int AS records,
         count(DISTINCT dc.attendance_record_id)::int AS classified
    FROM attendance_record ar
    JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    JOIN target_person tp ON tp.department_id=ec.department_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
   WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
)
SELECT json_build_object(
  'database', current_database(),
  'run', (SELECT json_build_object('sequence',sequence,'status',status) FROM latest_run),
  'contracts', COALESCE((SELECT json_agg(json_build_object('rate',ec.pay_rate::numeric(18,4)::text,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text) ORDER BY ec.effective_from)
    FROM target_slips ts JOIN employment_contract ec ON ec.id=ts.employment_contract_id), '[]'::json),
  'lines', COALESCE((SELECT json_agg(json_build_object('lineType',pl.line_type::text,'amount',pl.amount::numeric(18,4)::text,'exactAmount',pl.exact_amount::numeric(40,20)::text,'payable',pl.payable,'rate',ec.pay_rate::numeric(18,4)::text,'effectiveFrom',ec.effective_from::text) ORDER BY ec.effective_from,pl.sequence)
    FROM target_slips ts JOIN payslip_line pl ON pl.payslip_id=ts.id JOIN employment_contract ec ON ec.id=ts.employment_contract_id), '[]'::json),
  'acceptedSuggestionsByDate', COALESCE((SELECT json_agg(json_build_object('date',entry_date::text,'accepted',accepted_count) ORDER BY entry_date) FROM accepted), '[]'::json),
  'classificationCoverage', (SELECT json_build_object('records',records,'classified',classified,'unclassified',records-classified) FROM classification_rows)
)::text`
const readback = readonlyQuery(readbackSql, { name: `g92-${variant}-t2-p2-p4-readback`, config })
const persisted = JSON.parse(readback.result.trim()) as {
  database: string
  run: { sequence: number; status: string } | null
  contracts: Array<{ rate: string; effectiveFrom: string; effectiveTo: string | null }>
  lines: Array<{ lineType: string; amount: string; exactAmount: string; payable: boolean; rate: string; effectiveFrom: string }>
  acceptedSuggestionsByDate: Array<{ date: string; accepted: number }>
  classificationCoverage: { records: number; classified: number; unclassified: number }
}
const sqlBasic = persisted.lines.filter((line) => line.lineType === 'basic').map((line) => line.amount)
const basicTotal = format4(units4(sqlBasic))
const visibleVersions = new Set(persisted.contracts.map((contract) => `${contract.rate}@${contract.effectiveFrom}`)).size
const actualByDate = new Map(persisted.acceptedSuggestionsByDate.map((row) => [row.date, row.accepted]))
const sqlT2Matches = expectedByDate.every(({ date, accepted }) => actualByDate.get(date) === accepted)
const t2Matches = results.length === decisions.length && results.every((result) => result.httpStatus === 201 && result.attendanceOrigin === 'roster_suggestion_accepted') && sqlT2Matches
const classResultRecords = Number(classificationOutcome?.coverageRecords ?? 0)
const classResultClassified = Number(classificationOutcome?.coverageClassified ?? 0)
const classificationMatches = !classificationError && classificationOutcome?.coverageStatus === 'complete'
  && classResultRecords === classResultClassified && classResultRecords > 0
  && persisted.classificationCoverage.records === persisted.classificationCoverage.classified
const browserBasic = browserSlips.flatMap((slip) => slip.basic)
const browserTotal = format4(units4(browserBasic))
const browserMatches = browserSlips.length === testCase.expectedVersions && visibleVersionCount === testCase.expectedVersions
  && browserTotal === testCase.expectedTotal
const segmentMatches = !testCase.rateChange || JSON.stringify(sqlBasic.slice().sort()) === JSON.stringify(testCase.expectedSegments.slice().sort())
const moneyMatches = !!persisted.run && basicTotal === testCase.expectedTotal && visibleVersions === testCase.expectedVersions && segmentMatches && browserMatches
const blockerTypes = (runSummary?.blockerKinds as string[] | undefined) ?? []
const onlyKnownUnrelatedBlockers = blockerTypes.length > 0 && blockerTypes.every((kind) => kind === 'missing_tax_bracket' || kind === 'social_security_wage_bound')
const unrelatedHalt = Number(runSummary?.blockerCount ?? 0) > 0 && onlyKnownUnrelatedBlockers
const verdict = moneyMatches && t2Matches && classificationMatches ? 'VERIFIED'
  : !moneyMatches && persisted.run ? 'FAILED'
    : 'BLOCKED'
const failureClass = verdict === 'VERIFIED' ? null
  : p4Error?.class ?? p2Error?.class ?? classificationError?.class ?? (!t2Matches || !classificationMatches ? 'environment' : 'uncertain')
const output = {
  gap: 'G-92', case: variant, database: config.expectedDb,
  aliases: { person: 'P990', department: 'Phosphate' }, month,
  actors: { t2: 'U-121 / preparer', classification: 'U-140 / project manager', payroll: 'U-104 / payroll owner' },
  t2: { decisions: results, targetCount: decisions.length, expectedCountsByDate: expectedByDate, sqlCountsByDate: persisted.acceptedSuggestionsByDate, matched: t2Matches },
  classification: { ui: classificationOutcome, sql: persisted.classificationCoverage, matched: classificationMatches, error: classificationError },
  independentOracle: testCase.rateChange
    ? { formula: '500×8/248 + 600×(192 + 40×24/25)/248', segments: ['16.1290', '557.4193'], monthlyBasic: '573.5483', source: 'lanes-gd/money/REPORT.md Fix round 1; PRD-INV-5/6, BR-10b, PD-747' }
    : { formula: '990.2000×(200 + 40×25/26)/248', monthlyBasic: '952.1153', source: 'lanes-gd/money/REPORT.md G-92 hand calculation; PRD-INV-5/6, BR-10b, PD-747' },
  run: { browser: runSummary, persisted: persisted.run, error: p2Error, unrelatedTaxOrSocialSecurityHalt: unrelatedHalt },
  p4: { browserSlips, browserBasic, browserTotal, sqlBasic, sqlTotal: basicTotal, contracts: persisted.contracts, visibleVersions, expected: { total: testCase.expectedTotal, segments: testCase.expectedSegments, versions: testCase.expectedVersions }, matched: moneyMatches, error: p4Error },
  evidence: { screenshots, trace: `traces/g92-${variant}-p2-p4-money-path.zip`, sql: path.relative(runDir, readback.path).split(path.sep).join('/') },
  verdict, classificationForNonPass: failureClass,
  note: unrelatedHalt ? `P-2 halted on ${blockerTypes.join(' and ')}; P-4 and SQL line evidence were still collected.` : null,
}
writeFileSync(path.join(runDir, 'data', `g92-${variant}-completed.json`), `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: 'G-92', variant, t2: t2Matches, classification: classificationMatches, run: runSummary, basicTotal, browserBasic, visibleVersions, verdict, classificationForNonPass: failureClass })}\n`)
