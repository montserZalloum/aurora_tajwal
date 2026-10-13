import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The G-23 final evidence recapture is restricted to tajwal_qa_gx_b2.')

const DATE = '2026-07-07'
const PERIOD = '2026-07'
const D01_NAME = 'موظف اختبار QA-D01'
const D01_ALIAS = 'QA-D01'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const ACTOR = 'U-140'
const EXPECTED_ACTUAL_SECONDS = 22_560
const EXPECTED_ROSTER_SECONDS = 540_000
const RUN_DIR = config.runDir
const REPORT = path.join(RUN_DIR, 'data/scopeux-g23-final-recapture.json')
const SCREENSHOT_STEM = 'scopeux-g23-d01-roster-mismatch-final'
const SCREENSHOT = path.join(RUN_DIR, 'screenshots', `${SCREENSHOT_STEM}.png`)
const CANONICAL_G23 = path.join(RUN_DIR, 'data/gx-b2-g23-queue-refresh.json')
const PROFILE_MASK_SELECTORS = [
  'aside > div.shrink-0.border-t',
  'footer > div:first-child > span:first-child',
]
const NATIVE_TEXT_MASK_COUNT = 2

type PrivateTarget = {
  personId: string
  jobNumber: string
  contractId: string
  itemId: string
  kind: string
  period: string
  status: string
  actualSeconds: number
  rosterSeconds: number
  attendanceRows: number
  july7PayableSeconds: number
  july7OutOfRoster: boolean
  july7Accepted: boolean
}

function quote(value: string): string { return `'${value.replaceAll("'", "''")}'` }

function readRows(sql: string, applicationName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName })
  return output.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}

function privateTarget(): PrivateTarget {
  const rows = readRows(`
    WITH worker AS (
      SELECT p.id, p.master_job_number
      FROM person p
      WHERE p.name_ar=${quote(D01_NAME)} AND p.status <> 'draft'
    ), contracts AS (
      SELECT ec.id, ec.person_id
      FROM employment_contract ec
      JOIN worker w ON w.id=ec.person_id
      JOIN department d ON d.id=ec.department_id
      WHERE d.name_ar=${quote(DEPARTMENT)}
        AND ec.effective_from<=DATE '${DATE}'
        AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${DATE}')
    ), target_items AS (
      SELECT q.id, q.kind, q.period, q.status,
             COALESCE(NULLIF(q.evidence->>'actual_seconds','')::int,-1) AS actual_seconds,
             COALESCE(NULLIF(q.evidence->>'roster_seconds','')::int,-1) AS roster_seconds
      FROM review_queue_item q
      JOIN contracts c
        ON q.person_id=c.person_id
       AND q.subject_ref->>'employment_contract_id'=c.id
      WHERE q.kind='roster_mismatch' AND q.status='open' AND q.period='${PERIOD}'
    )
    SELECT w.id, COALESCE(w.master_job_number,''), c.id,
           q.id, q.kind, q.period, q.status, q.actual_seconds, q.roster_seconds,
           a.record_count, COALESCE(a.payable_seconds,-1),
           COALESCE(a.out_of_roster,false), COALESCE(a.accepted,false)
    FROM worker w
    JOIN contracts c ON c.person_id=w.id
    JOIN target_items q ON true
    CROSS JOIN LATERAL (
      SELECT count(ar.id)::int AS record_count,
             max(ar.payable_seconds)::int AS payable_seconds,
             bool_or(ar.out_of_roster) AS out_of_roster,
             bool_or(ar.out_of_roster_accepted_by IS NOT NULL) AS accepted
      FROM attendance_record ar
      WHERE ar.person_id=w.id AND ar.employment_contract_id=c.id
        AND ar.entry_date=DATE '${DATE}' AND NOT ar.voided_by_reattribution
    ) a
    ORDER BY q.id
  `, 'scopeux-g23-final-private-item-lookup')
  if (rows.length !== 1 || rows[0]?.length !== 13 || !rows[0]?.[0] || !rows[0]?.[1] || !rows[0]?.[2] || !rows[0]?.[3]) {
    throw new HarnessError('DATABASE', 'The private G-23 July roster-mismatch lookup did not resolve exactly one open item.')
  }
  const row = rows[0]
  return {
    personId: row[0]!, jobNumber: row[1]!, contractId: row[2]!, itemId: row[3]!,
    kind: row[4]!, period: row[5]!, status: row[6]!,
    actualSeconds: Number(row[7]), rosterSeconds: Number(row[8]), attendanceRows: Number(row[9]),
    july7PayableSeconds: Number(row[10]), july7OutOfRoster: row[11] === 't', july7Accepted: row[12] === 't',
  }
}

function canonicalWitnessMatches(): boolean {
  const canonical = JSON.parse(readFileSync(CANONICAL_G23, 'utf8')) as Record<string, any>
  const positive = canonical.positiveWitness as Record<string, any> | undefined
  const after = positive?.after as Record<string, any> | undefined
  const checks = positive?.checks as Record<string, unknown> | undefined
  return canonical.result === 'pass'
    && positive?.alias === D01_ALIAS
    && positive?.date === DATE
    && after?.queueStatus === 'open'
    && after?.queueMeasurement === EXPECTED_ACTUAL_SECONDS
    && after?.monthAttendancePayableSeconds === EXPECTED_ACTUAL_SECONDS
    && after?.sameItemListed === true
    && checks?.queueEvidenceMatchesAttendancePayable === true
}

function normalizeDigits(value: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩'
  const easternArabicIndic = '۰۱۲۳۴۵۶۷۸۹'
  return value
    .replace(/[٠-٩]/g, (digit) => String(arabicIndic.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(easternArabicIndic.indexOf(digit)))
    .replace(/[\s,٬،]/g, '')
}

function save(result: Record<string, unknown>): void {
  mkdirSync(path.dirname(REPORT), { recursive: true, mode: 0o700 })
  writeFileSync(REPORT, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(REPORT, 0o600)
}

const result: Record<string, any> = {
  case: 'G-23 final read-only detail recapture after the July 7 derived acceptance',
  database: config.expectedDb,
  actor: 'project_manager',
  fixture: { source: 'DERIVED', alias: D01_ALIAS, date: DATE, queueKind: 'roster_mismatch', period: PERIOD },
  status: 'RUNNING',
  privacy: {
    rawPersonIds: false, rawContractIds: false, rawQueueItemIds: false, jobNumbers: false,
    employeeDisplayNames: false, nationalIds: false, ownerProfileMasked: false,
    screenshotMasking: 'native Playwright locator masks',
    nativeTextMaskTargets: NATIVE_TEXT_MASK_COUNT,
    nativeProfileMaskSelectors: PROFILE_MASK_SELECTORS.length,
    totalNativeMaskTargets: NATIVE_TEXT_MASK_COUNT + PROFILE_MASK_SELECTORS.length,
    profileMaskSelectorCount: PROFILE_MASK_SELECTORS.length,
  },
  screenshots: {},
  startedAt: new Date().toISOString(),
}

let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
let context: Awaited<ReturnType<typeof createContext>> | undefined

try {
  if (!canonicalWitnessMatches()) throw new HarnessError('CONFIGURATION', 'The canonical G-23 positive witness does not match the expected D01 July 7 open-item oracle.')
  const target = privateTarget()
  const targetOracleMatches = target.kind === 'roster_mismatch'
    && target.period === PERIOD && target.status === 'open'
    && target.actualSeconds === EXPECTED_ACTUAL_SECONDS
    && target.rosterSeconds === EXPECTED_ROSTER_SECONDS
    && target.attendanceRows === 1
    && target.july7PayableSeconds === EXPECTED_ACTUAL_SECONDS
    && target.july7OutOfRoster && target.july7Accepted
  result.preflight = {
    canonicalG23WitnessMatches: true,
    uniqueOpenMonthlyItemResolved: true,
    itemIdentitySha256: createHash('sha256').update(target.itemId).digest('hex'),
    item: {
      kind: target.kind, period: target.period, status: target.status,
      evidenceActualSeconds: target.actualSeconds, evidenceRosterSeconds: target.rosterSeconds,
    },
    july7Attendance: {
      activeRowCount: target.attendanceRows, payableSeconds: target.july7PayableSeconds,
      outOfRoster: target.july7OutOfRoster, accepted: target.july7Accepted,
    },
    matchesExpectedOracle: targetOracleMatches,
  }
  if (!targetOracleMatches) throw new HarnessError('DATABASE', 'The open monthly item or its accepted July 7 attendance did not match the expected G-23 witness.')

  browser = await launchBrowser(config)
  context = await createContext(browser, { config, userId: ACTOR })
  const page = await loginAs(context, ACTOR, config)

  // The business action resolves the previously selected monthly item and reads its detail.
  // The action id and private SQL id are compared only in memory; neither is written to evidence.
  const detail = await t7.openItem(page, { id: target.itemId }, { config })
  const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
  const renderedText = typeof detail.renderedText === 'string' ? detail.renderedText : ''
  const actionIdentityMatches = detail.id === target.itemId
  const actionDetailChecks = {
    kindMatches: detail.kind === target.kind,
    periodVerifiedByPrivateReadback: target.period === PERIOD,
    periodFieldNotExposedByT7ReadAction: detail.period === undefined,
    statusMatches: detail.status === target.status,
    actualSecondsMatch: Number(evidence.actual_seconds) === EXPECTED_ACTUAL_SECONDS,
    rosterSecondsMatch: Number(evidence.roster_seconds) === EXPECTED_ROSTER_SECONDS,
    optionalJobNumberConsistent: detail.job_no === undefined || detail.job_no === target.jobNumber,
    optionalEmployeeNameConsistent: detail.person_name_ar === undefined || detail.person_name_ar === D01_NAME,
  }
  const actionDetailMatches = Object.values(actionDetailChecks).every(Boolean)
  const renderedSecondsVisible = normalizeDigits(renderedText).includes(String(EXPECTED_ACTUAL_SECONDS))
  result.actionChecks = { identityMatchesPrivateReadback: actionIdentityMatches, details: actionDetailChecks, visibleSecondsPresent: renderedSecondsVisible }
  const jobNumberText = page.getByText(target.jobNumber, { exact: false })
  const employeeNameText = page.getByText(D01_NAME, { exact: false })
  const jobNumberOccurrences = await jobNumberText.count()
  const employeeNameOccurrences = await employeeNameText.count()
  const profileMasks = PROFILE_MASK_SELECTORS.map((selector) => page.locator(selector))
  const profileMaskCounts = await Promise.all(profileMasks.map((locator) => locator.count()))
  const profileMasked = profileMaskCounts.every((count) => count > 0)
  const privacyValidated = jobNumberOccurrences > 0 && employeeNameOccurrences > 0 && profileMasked
  if (!actionIdentityMatches || !actionDetailMatches || !renderedSecondsVisible || !privacyValidated) {
    throw new HarnessError('AUTOMATION', 'The T-7 detail recapture did not meet the item, visible-seconds, or privacy checks; no screenshot was saved.')
  }

  mkdirSync(path.dirname(SCREENSHOT), { recursive: true, mode: 0o700 })
  await page.screenshot({
    path: SCREENSHOT,
    fullPage: true,
    animations: 'disabled',
    mask: [jobNumberText, employeeNameText, ...profileMasks],
  })
  chmodSync(SCREENSHOT, 0o600)
  result.steps = {
    detailOpenedReadOnly: true,
    samePrivateItemIdUsedAndReturned: actionIdentityMatches,
    actionDetailMatchesSqlReadback: actionDetailMatches,
    actualSecondsVisibleInRenderedDetail: renderedSecondsVisible,
    rawJobNumberMaskedInScreenshot: jobNumberOccurrences > 0,
    employeeDisplayNameMaskedInScreenshot: employeeNameOccurrences > 0,
    ownerProfileMasked: profileMasked,
    visibleMaskMetrics: { jobNumberOccurrences: jobNumberOccurrences, employeeNameOccurrences, profileMaskCounts },
  }
  result.privacy.ownerProfileMasked = profileMasked
  result.outcome = {
    itemIdentitySha256: result.preflight.itemIdentitySha256,
    kind: target.kind, period: target.period, status: target.status,
    evidenceActualSeconds: Number(evidence.actual_seconds), evidenceRosterSeconds: Number(evidence.roster_seconds),
    acceptedJuly7PayableSeconds: target.july7PayableSeconds,
  }
  result.screenshots.finalQueueDetail = `screenshots/${SCREENSHOT_STEM}.png`
  result.status = 'PASS'
  result.classification = null
} catch (error) {
  result.status = 'BLOCKED'
  result.classification = error instanceof HarnessError ? 'harness' : 'uncertain'
  result.failure = { kind: error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown' }
} finally {
  if (context) await closeContext(context).catch(() => undefined)
  if (browser) await browser.close().catch(() => undefined)
  result.finishedAt = new Date().toISOString()
  save(result)
  process.stdout.write(`G-23 final read-only recapture ${String(result.status)}; output contains aggregate and hashed identity evidence only.\n`)
}
