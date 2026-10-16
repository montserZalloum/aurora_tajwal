import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator } from 'playwright-core'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_phos_closed'
const actor = 'QA-GFVB-PHOSCLOSED-HR'
const evidenceKey = 'g43-phosphate-e3-closed-month-refusal'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-43 Phosphate refusal requires the guarded closed-Phosphate clone on ports 3742/4942.')
}
assertGuardedDatabase(config)

type Candidate = { personId: string; contractId: string; effectiveFrom: string; payRate: string }
type State = {
  effectiveFrom: string
  effectiveTo: string | null
  payRate: string
  workPackageAssigned: boolean
  gradeAssigned: boolean
  attendanceType: string
  julyAttendance: Array<{ entryDate: string; deviceSeconds: number; payableSeconds: number; sourceFlag: string; billable: boolean }>
}

const candidateResult = readonlyQuery(`
  SELECT json_build_object('personId', p.id, 'contractId', ec.id,
    'effectiveFrom', ec.effective_from::text, 'payRate', ec.pay_rate::text)::text
  FROM employment_contract ec
  JOIN person p ON p.id = ec.person_id
  WHERE ec.effective_from = DATE '2026-07-01' AND ec.status = 'active'
    AND EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.employment_contract_id = ec.id
      AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
      AND NOT ar.voided_by_reattribution)
  ORDER BY ec.id LIMIT 1
`, { name: 'g43-phosphate-candidate', config })
const candidate = JSON.parse(candidateResult.result) as Candidate | null
if (!candidate?.personId || !candidate.contractId || candidate.effectiveFrom !== '2026-07-01' || !candidate.payRate) {
  throw new Error('The closed Phosphate clone needs an active July 1 contract with July attendance and a rate.')
}
writeFileSync(candidateResult.path, JSON.stringify({ contractAlias: 'PHOS-C01', effectiveFrom: candidate.effectiveFrom, rate: candidate.payRate }) + '\n', { mode: 0o600 })
const requestedRate = (Number(candidate.payRate) + 1).toFixed(4)
const stateSql = `
  WITH target AS (
    SELECT ec.* FROM employment_contract ec JOIN person p ON p.id = ec.person_id
    WHERE p.id = '${candidate.personId.replaceAll("'", "''")}'
      AND ec.id = '${candidate.contractId.replaceAll("'", "''")}'
  )
  SELECT json_build_object(
    'effectiveFrom', ec.effective_from::text,
    'effectiveTo', ec.effective_to::text,
    'payRate', ec.pay_rate::text,
    'workPackageAssigned', ec.work_package_id IS NOT NULL,
    'gradeAssigned', ec.grade_id IS NOT NULL,
    'attendanceType', ec.attendance_type,
    'julyAttendance', COALESCE((
      SELECT json_agg(json_build_object(
        'entryDate', ar.entry_date::text,
        'deviceSeconds', ar.device_seconds,
        'payableSeconds', ar.payable_seconds,
        'sourceFlag', ar.source_flag,
        'billable', ar.billable
      ) ORDER BY ar.entry_date, ar.captured_at, ar.payable_seconds)
      FROM attendance_record ar
      WHERE ar.employment_contract_id = ec.id
        AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
        AND NOT ar.voided_by_reattribution
    ), '[]'::json)
  )::text
  FROM target ec
`
const beforeResult = readonlyQuery(stateSql, { name: 'g43-phosphate-before-contract-and-july-attendance', config })
const before = JSON.parse(beforeResult.result) as State

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let responseStatus: number | null = null
let responsePayload: unknown = null
let arabicRefusal = ''
let arabicVisible = false
let tracePath = path.join(config.runDir, 'traces', `${evidenceKey}.zip`)
let screenshotPath = path.join(config.runDir, 'screenshots', `${evidenceKey}.png`)
try {
  const page = await loginAs(context, actor, config)
  try {
    await e3.amendContract(page, {
      person: 'PHOS-C01', personId: candidate.personId, contract: candidate.contractId,
      effectiveFrom: candidate.effectiveFrom, asOf: candidate.effectiveFrom,
      newRate: requestedRate,
      reason: 'اختبار رفض التصحيح من بداية العقد لتداخل شهر تم إقفاله. لا تحفظ أي تغيير.',
      correctionFromStart: true,
    }, { config, evidence: 'full', evidenceKey })
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    responseStatus = error.status ?? null
    responsePayload = error.payload ?? null
  }

  const refusalTargets = [page.getByTestId('toast'), page.locator('[role="alert"]'), page.locator('[data-testid$="-error"]')]
  let refusalScreenshotTarget: Locator | null = null
  for (const target of refusalTargets) {
    const count = await target.count().catch(() => 0)
    for (let index = 0; index < count; index += 1) {
      const item = target.nth(index)
      if (await item.isVisible().catch(() => false)) {
        const text = (await item.innerText().catch(() => '')).trim()
        if (text) { arabicRefusal = text; refusalScreenshotTarget = item; break }
      }
    }
    if (arabicRefusal) break
  }
  if (!arabicRefusal) {
    const visibleCopy = page.getByText(/الفترة المحاسبية.{0,40}(?:مغلقة|مقفلة)|(?:مغلقة|مقفلة).{0,40}الفترة المحاسبية/u).first()
    await visibleCopy.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => undefined)
    if (await visibleCopy.isVisible().catch(() => false)) {
      arabicRefusal = (await visibleCopy.innerText()).trim()
      arabicVisible = true
      refusalScreenshotTarget = visibleCopy
    }
  } else {
    arabicVisible = true
  }
  if (!arabicRefusal) {
    const payload = JSON.stringify(responsePayload ?? {})
    arabicRefusal = payload.match(/[\u0600-\u06FF][^"}]{0,240}/)?.[0] ?? ''
  }
  if (refusalScreenshotTarget) {
    await refusalScreenshotTarget.screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
  }
  for (const suffix of ['-before', '-after']) {
    unlinkSync(path.join(config.runDir, 'screenshots', `${evidenceKey}${suffix}.png`))
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterResult = readonlyQuery(stateSql, { name: 'g43-phosphate-after-contract-and-july-attendance', config })
const after = JSON.parse(afterResult.result) as State
const stateUnchanged = JSON.stringify(before) === JSON.stringify(after)
const closedMonthArabic = /(?:شهر|الفترة).{0,40}(?:مغلق|مقفل|مقفلة)|(?:مغلق|مقفل|مقفلة).{0,40}(?:شهر|الفترة)/u.test(arabicRefusal)
const refusalReceived = responseStatus !== null && responseStatus >= 400 && responseStatus < 500
sanitizeTraceArchive(tracePath, { identifiers: [candidate.personId, candidate.contractId] })

const report = {
  database,
  gap: 'G-43',
  actor: 'QA HR / E-3',
  contractAlias: 'PHOS-C01',
  sourcePeriod: '2026-07 closed through P-11',
  fieldAttempted: 'first-day pay rate',
  requestedRate,
  reasonEntered: true,
  responseStatus,
  responsePayload: arabicRefusal ? { messageAr: arabicRefusal } : null,
  arabicRefusal,
  checks: { closedMonthArabic, arabicVisible, refusalReceived, stateUnchanged },
  contractAndAttendanceReadback: { before, after, equal: stateUnchanged },
  evidence: {
    screenshot: path.relative(config.runDir, screenshotPath),
    trace: path.relative(config.runDir, tracePath),
    beforeSql: path.relative(config.runDir, beforeResult.path),
    afterSql: path.relative(config.runDir, afterResult.path),
  },
  verdict: closedMonthArabic && arabicVisible && refusalReceived && stateUnchanged ? 'PASS' : 'FAIL',
}
const outputPath = path.join(config.runDir, 'data/g43-phosphate-closed-refusal.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-43 closed-month refusal ${JSON.stringify({ database, responseStatus, closedMonthArabic, stateUnchanged, verdict: report.verdict })}\n`)
if (report.verdict !== 'PASS') throw new Error('G-43 closed-month refusal did not satisfy browser and SQL expectations.')
