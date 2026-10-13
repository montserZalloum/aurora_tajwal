import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { t16 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The G-16 evidence recapture is restricted to tajwal_qa_gx_b2.')

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const DATE = '2026-07-07'
const RUN_DIR = config.runDir
const REPORT = path.join(RUN_DIR, 'data/scopeux-g16-readonly-recapture.json')
const BASELINE = path.join(RUN_DIR, 'data/scopeux-g16-g03-live.json')
const MATRIX_ARTIFACT = path.join(RUN_DIR, 'data/scopeux-a10-whole-july.json')
const GLOBAL_CLOCK_ARTIFACT = path.join(RUN_DIR, 'data/gx-b2-original-clock-final.json')
const ACTOR_HR = 'QA-B2-HR'
const ACTOR_COMPOSITE = 'QA-B2-HR-SUPERVISOR'
const D01_NAME = 'موظف اختبار QA-D01'
const D02_NAME = 'موظف اختبار QA-D02'

type RuleCondition = { attr?: unknown; attribute?: unknown; value?: unknown }
type PrivateWorker = { personId: string; jobNumber: string }

function quote(value: string): string { return `'${value.replaceAll("'", "''")}'` }
function readRows(sql: string, applicationName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName })
  return output.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function oneValue(sql: string, applicationName: string): string {
  const rows = readRows(sql, applicationName)
  if (rows.length !== 1 || rows[0]?.length !== 1 || !rows[0]?.[0]) throw new HarnessError('DATABASE', `Read-only lookup ${applicationName} did not return one value.`)
  return rows[0][0]
}
function save(result: Record<string, unknown>): void {
  mkdirSync(path.dirname(REPORT), { recursive: true, mode: 0o700 })
  writeFileSync(REPORT, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(REPORT, 0o600)
}
function privateWorker(name: string): PrivateWorker {
  const rows = readRows(`
    SELECT p.id, COALESCE(p.master_job_number,'')
    FROM person p
    JOIN employment_contract ec ON ec.person_id=p.id
    WHERE p.name_ar=${quote(name)}
      AND ec.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
      AND ec.effective_from<=DATE '${DATE}' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${DATE}')
    ORDER BY ec.created_at LIMIT 2`, 'scopeux-g16-readonly-private-person-lookup')
  if (rows.length !== 1 || !rows[0]?.[0] || rows[0].length !== 2) throw new HarnessError('DATABASE', 'The private derived-worker lookup did not resolve exactly one July contract.')
  return { personId: rows[0][0], jobNumber: rows[0][1] ?? '' }
}
function collectConditions(value: unknown, output: RuleCondition[] = []): RuleCondition[] {
  if (!value || typeof value !== 'object') return output
  if (Array.isArray(value)) {
    for (const item of value) collectConditions(item, output)
    return output
  }
  const record = value as Record<string, unknown>
  const attr = record.attr ?? record.attribute
  if (typeof attr === 'string') output.push({ attr, attribute: attr, value: record.value })
  for (const child of Object.values(record)) collectConditions(child, output)
  return output
}
function activeMatrix(): { effectiveFrom: string; rows: Array<{ attendanceType: string; multiplier: string; enabled: boolean }> } {
  const siteId = oneValue(`SELECT id FROM site WHERE name_ar=${quote(SITE)} AND archived_at IS NULL ORDER BY id LIMIT 1`, 'scopeux-g16-readonly-site-lookup')
  const rows = readRows(`
    SELECT rs.effective_from::text, r.targeting::text, r.parameters::text
    FROM rule_set rs
    JOIN rule r ON r.rule_set_id=rs.id
    WHERE rs.kind='system' AND rs.status='active'
      AND rs.legal_entity_id=(SELECT legal_entity_id FROM site WHERE id=${quote(siteId)})
      AND rs.effective_from=DATE '2026-07-01'
      AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL
    ORDER BY r.priority, r.id`, 'scopeux-g16-readonly-active-matrix')
  const expectedTypes = ['شهري', 'شفتات', 'يوميات']
  const matrix: Array<{ attendanceType: string; multiplier: string; enabled: boolean }> = []
  let effectiveFrom = ''
  for (const row of rows) {
    if (row.length !== 3) throw new HarnessError('DATABASE', 'Active A-10 rule readback returned an incomplete row.')
    effectiveFrom ||= row[0] ?? ''
    const targeting = JSON.parse(row[1] ?? '{}') as unknown
    const parameters = JSON.parse(row[2] ?? '{}') as Record<string, unknown>
    const conditions = collectConditions(targeting)
    const siteMatches = conditions.some((condition) => (condition.attr ?? condition.attribute) === 'site' && condition.value === siteId)
    const type = conditions.find((condition) => (condition.attr ?? condition.attribute) === 'attendance_type')?.value
    if (!siteMatches || typeof type !== 'string' || !expectedTypes.includes(type)) continue
    matrix.push({ attendanceType: type, multiplier: String(parameters.multiplier ?? ''), enabled: parameters.enabled === true })
  }
  return { effectiveFrom: effectiveFrom.slice(0, 10), rows: matrix }
}
function clockSnapshot(worker: PrivateWorker): Record<string, unknown> {
  const row = readRows(`
    SELECT
      (SELECT count(*) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),''),
      (SELECT count(*) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),''),
      (SELECT count(*) FROM attendance_record WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}' AND source_flag='آلي' AND NOT voided_by_reattribution)
  `, 'scopeux-g16-readonly-device-clock-digest')[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The D01 device-clock readback was incomplete.')
  return {
    rawEventCount: Number(row[0]),
    rawEventClockDigest: row[1],
    pairCount: Number(row[2]),
    pairClockDigest: row[3],
    automaticAttendanceRows: Number(row[4]),
  }
}
function originalClockSnapshot(): Record<string, unknown> {
  const cutoff = '2026-10-13T13:58:38.998229+00:00'
  const row = readRows(`
    SELECT
      (SELECT count(*) FROM punch_event WHERE created_at<='${cutoff}'),
      COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE created_at<='${cutoff}'),''),
      (SELECT count(*) FROM punch_pair WHERE created_at<='${cutoff}'),
      COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE created_at<='${cutoff}'), '')
  `, 'scopeux-g16-readonly-original-source-clocks')[0]
  if (!row || row.length !== 4) throw new HarnessError('DATABASE', 'The original-source clock digest readback was incomplete.')
  return { punchEventCount: Number(row[0]), punchClockDigest: row[1], punchPairCount: Number(row[2]), pairClockDigest: row[3] }
}
function workflowSnapshot(): { sheetCount: number; state: string | null; station: string | null } {
  const row = readRows(`
    SELECT
      (SELECT count(*) FROM daily_sheet WHERE department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND sheet_date=DATE '${DATE}'),
      COALESCE((SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),''),
      COALESCE((SELECT r.code FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),'')
  `, 'scopeux-g16-readonly-returned-workflow')[0]
  if (!row || row.length !== 3) throw new HarnessError('DATABASE', 'The returned-sheet state readback was incomplete.')
  return { sheetCount: Number(row[0]), state: row[1] || null, station: row[2] || null }
}
async function createActor(browser: Awaited<ReturnType<typeof launchBrowser>>, actor: string) {
  const context = await createContext(browser, { config, userId: actor })
  const page = await loginAs(context, actor, config)
  return { context, page }
}
async function captureNativeMaskedScreenshot(
  page: Awaited<ReturnType<typeof createActor>>['page'],
  stem: string,
  options: { jobNumber?: string; maskPersonSelector?: string; maskProfileSlots?: boolean },
): Promise<{ path: string; maskedJobNumberOccurrences: number; maskedProfileSlots: number; maskedPersonSelectors: number }> {
  const screenshotPath = path.join(RUN_DIR, 'screenshots', `${stem}.png`)
  const profileMasks = [page.locator('aside > div.shrink-0.border-t'), page.locator('footer > div:first-child > span:first-child')]
  const profileCounts = options.maskProfileSlots ? await Promise.all(profileMasks.map((locator) => locator.count())) : []
  const maskedProfileSlots = profileCounts.filter((count) => count > 0).length
  if (options.maskProfileSlots && maskedProfileSlots !== profileMasks.length) throw new HarnessError('AUTOMATION', 'The expected account-profile screenshot masks were not present.')
  const masks = options.maskProfileSlots ? [...profileMasks] : []

  let maskedJobNumberOccurrences = 0
  if (options.jobNumber) {
    const jobNumberText = page.getByText(options.jobNumber, { exact: false })
    maskedJobNumberOccurrences = await jobNumberText.count()
    if (maskedJobNumberOccurrences > 0) masks.push(jobNumberText)
    const visibleTextContainsJobNumber = await page.locator('body').innerText().then((text) => text.includes(options.jobNumber!))
    if (visibleTextContainsJobNumber && maskedJobNumberOccurrences === 0) {
      throw new HarnessError('AUTOMATION', 'The visible job-number text could not be targeted by a native screenshot mask.')
    }
  }
  let maskedPersonSelectors = 0
  if (options.maskPersonSelector) {
    const personSelector = page.locator(options.maskPersonSelector)
    maskedPersonSelectors = await personSelector.count()
    if (maskedPersonSelectors !== 1) throw new HarnessError('AUTOMATION', 'The expected person selector was not uniquely available for native masking.')
    masks.push(personSelector)
  }
  mkdirSync(path.dirname(screenshotPath), { recursive: true, mode: 0o700 })
  await page.screenshot({ path: screenshotPath, fullPage: true, animations: 'disabled', mask: masks })
  chmodSync(screenshotPath, 0o600)
  return { path: `screenshots/${stem}.png`, maskedJobNumberOccurrences, maskedProfileSlots, maskedPersonSelectors }
}
function protectScreenshot(stem: string): string {
  const screenshotPath = path.join(RUN_DIR, 'screenshots', `${stem}.png`)
  chmodSync(screenshotPath, 0o600)
  return `screenshots/${stem}.png`
}
function sameSegments(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 1) return false
  const segment = value[0] as Record<string, unknown>
  return segment.in_at === '06:03' && segment.out_at === '12:17'
    && segment.ends_next_day === false && segment.starts_next_day === false
}

const result: Record<string, any> = {
  case: 'G-16 read-only evidence recapture on the derived July 7 sheet',
  database: config.expectedDb,
  fixture: { source: 'DERIVED', site: 'PHOS-SHD', department: 'DERIVED-GX-B2', date: DATE, aliases: ['QA-D01', 'QA-D02'] },
  status: 'RUNNING',
  privacy: {
    rawPersonIds: false, jobNumbers: false, nationalIds: false, recordKeys: false,
    screenshotMasking: 'native Playwright locator masks for visible job/person controls',
    syntheticQaPersonaLabelsMayAppear: true, t6PersonChoiceMasked: true,
  },
  screenshots: {},
  steps: {},
  startedAt: new Date().toISOString(),
}
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined

try {
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, any>
  const matrixArtifact = JSON.parse(readFileSync(MATRIX_ARTIFACT, 'utf8')) as Record<string, any>
  const globalClockArtifact = JSON.parse(readFileSync(GLOBAL_CLOCK_ARTIFACT, 'utf8')) as Record<string, any>
  const matrix = activeMatrix()
  const matrixExpected = [
    { attendanceType: 'شهري', multiplier: '1.5000' },
    { attendanceType: 'شفتات', multiplier: '1.2500' },
    { attendanceType: 'يوميات', multiplier: '1.0000' },
  ]
  const currentMatrix = matrix.rows.map(({ attendanceType, multiplier, enabled }) => ({ attendanceType, multiplier, enabled }))
  const matrixMatches = matrix.effectiveFrom === '2026-07-01'
    && currentMatrix.length === 3
    && matrixExpected.every((expected) => currentMatrix.filter((actual) => actual.attendanceType === expected.attendanceType && actual.multiplier === expected.multiplier && actual.enabled).length === 1)
    && matrixArtifact.status === 'PASS'
    && matrixArtifact.effectiveFrom === '2026-07-01'
  const d01 = privateWorker(D01_NAME)
  const d02 = privateWorker(D02_NAME)
  const deviceBefore = clockSnapshot(d01)
  const globalBefore = originalClockSnapshot()
  const workflow = workflowSnapshot()
  const baselineDeviceMatches = deviceBefore.rawEventCount === baseline.source.d01RawEventCount
    && deviceBefore.rawEventClockDigest === baseline.source.d01RawEventClockDigest
    && deviceBefore.pairCount === baseline.source.d01PairCount
    && deviceBefore.pairClockDigest === baseline.source.d01PairClockDigest
  const globalSourceMatches = globalBefore.punchEventCount === globalClockArtifact.originalPunchEvents
    && globalBefore.punchClockDigest === globalClockArtifact.originalPunchClockDigest
    && globalBefore.punchPairCount === globalClockArtifact.originalPunchPairs
    && globalBefore.pairClockDigest === globalClockArtifact.originalPairClockDigest
  result.preflight = {
    matrix: { effectiveFrom: matrix.effectiveFrom, rows: currentMatrix, matchesWholeJulyArtifact: matrixMatches },
    originalSourceClocks: { unchangedFromCutoffBaseline: globalSourceMatches, counts: { punchEvents: globalBefore.punchEventCount, punchPairs: globalBefore.punchPairCount } },
    d01DeviceClocks: { unchangedFromG16Baseline: baselineDeviceMatches, rawEventCount: deviceBefore.rawEventCount, pairCount: deviceBefore.pairCount, automaticAttendanceRows: deviceBefore.automaticAttendanceRows },
    returnedSheet: workflow,
  }
  if (!matrixMatches || !baselineDeviceMatches || !globalSourceMatches || workflow.sheetCount !== 1 || workflow.state !== 'returned' || workflow.station !== 'hr') {
    result.status = 'BLOCKED'
    result.classification = 'environment/setup'
    result.blocker = 'Read-only preflight did not confirm the whole-July matrix, unchanged device/source clocks, and the single returned July 7 sheet held at HR.'
  } else {
    browser = await launchBrowser(config)
    const key = { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE }
    const hr = await createActor(browser, ACTOR_HR)
    contexts.push(hr.context)
    const hrPerson = privateWorker(D01_NAME)
    const standardHr = await t16.inspectDeviceGuidance(hr.page, {
      ...key, worker: D01_NAME, expectedPersonId: hrPerson.personId, followLink: false,
    }, { config })
    const standardHrShot = await captureNativeMaskedScreenshot(hr.page, 'scopeux-g16-recapture-hr-guidance-no-link', { jobNumber: hrPerson.jobNumber })
    result.steps.standardHrNoT6 = {
      expected: 'device guidance visible, no T-6 link, no follow',
      actual: { guidanceVisible: standardHr.guidanceVisible, linkVisible: standardHr.linkVisible, followed: standardHr.followed },
      verdict: standardHr.guidanceVisible && !standardHr.linkVisible && !standardHr.followed ? 'PASS' : 'FAIL',
    }
    result.screenshots.standardHrNoT6 = standardHrShot.path
    result.privacy.standardHrNativeMasks = standardHrShot

    const composite = await createActor(browser, ACTOR_COMPOSITE)
    contexts.push(composite.context)
    const compositePerson = privateWorker(D01_NAME)
    const supervisorGuidance = await t16.inspectDeviceGuidance(composite.page, {
      ...key, worker: D01_NAME, expectedPersonId: compositePerson.personId, followLink: false,
    }, { config })
    const supervisorShot = await captureNativeMaskedScreenshot(composite.page, 'scopeux-g16-recapture-supervisor-guidance-link', { jobNumber: compositePerson.jobNumber })
    result.steps.supervisorGuidanceLink = {
      expected: 'device guidance visible, T-6 link visible, expected D01 linked, not followed yet',
      actual: {
        guidanceVisible: supervisorGuidance.guidanceVisible,
        linkVisible: supervisorGuidance.linkVisible,
        linkPersonIdPresent: supervisorGuidance.linkPersonIdPresent,
        linkDateMatchesSheet: supervisorGuidance.linkDateMatchesSheet,
        linkedPersonMatchesExpected: supervisorGuidance.linkedPersonMatchesExpected,
        followed: supervisorGuidance.followed,
      },
      verdict: supervisorGuidance.guidanceVisible && supervisorGuidance.linkVisible
        && supervisorGuidance.linkPersonIdPresent && supervisorGuidance.linkDateMatchesSheet
        && supervisorGuidance.linkedPersonMatchesExpected && !supervisorGuidance.followed ? 'PASS' : 'FAIL',
    }
    result.screenshots.supervisorGuidanceLink = supervisorShot.path
    result.privacy.supervisorNativeMasks = supervisorShot

    const followed = await t16.inspectDeviceGuidance(composite.page, {
      ...key, worker: D01_NAME, expectedPersonId: compositePerson.personId, followLink: true,
    }, { config })
    const t6Shot = await captureNativeMaskedScreenshot(composite.page, 'scopeux-g16-recapture-t6-person-day', {
      jobNumber: compositePerson.jobNumber, maskPersonSelector: '[data-testid="t6-person"]',
    })
    result.steps.followT6Link = {
      expected: 'T-6 opens for QA-D01 on July 7; private person selector masked in screenshot',
      actual: {
        followed: followed.followed,
        destination: followed.destination,
        expectedPersonSelected: followed.selectedPersonMatchesExpected,
        expectedDateSelected: followed.selectedDateMatchesLink,
        selectedDate: DATE,
      },
      verdict: followed.followed && followed.destination === 'T-6' && followed.selectedPersonMatchesExpected && followed.selectedDateMatchesLink ? 'PASS' : 'FAIL',
    }
    result.screenshots.followT6Link = t6Shot.path
    result.privacy.t6NativeMasks = t6Shot

    const typed = await t16.readReturnedSegments(composite.page, { ...key, worker: D02_NAME }, {
      config, evidence: 'shot', evidenceKey: 'scopeux-g16-recapture-d02-typed-editor',
    })
    result.steps.typedEditorReadOnly = {
      expected: 'pure typed D02 editor opens, exposes the final typed clocks, and cancels without saving',
      actual: { segmentCount: typed.segments.length, segments: typed.segments },
      finalTypedClocksMatch: sameSegments(typed.segments),
      verdict: sameSegments(typed.segments) ? 'PASS' : 'FAIL',
    }
    result.screenshots.typedEditorOpen = protectScreenshot('scopeux-g16-recapture-d02-typed-editor-editor-open')
    result.screenshots.typedEditorClosed = protectScreenshot('scopeux-g16-recapture-d02-typed-editor')

    const deviceAfter = clockSnapshot(d01)
    const globalAfter = originalClockSnapshot()
    const deviceUnchanged = JSON.stringify(deviceBefore) === JSON.stringify(deviceAfter)
    const globalUnchanged = JSON.stringify(globalBefore) === JSON.stringify(globalAfter)
    const workflowAfter = workflowSnapshot()
    const workflowUnchanged = JSON.stringify(workflow) === JSON.stringify(workflowAfter)
    result.postflight = {
      d01DeviceClocksUnchanged: deviceUnchanged,
      originalSourceClocksUnchanged: globalUnchanged,
      returnedSheetRemainsAtHr: workflowUnchanged && workflowAfter.state === 'returned' && workflowAfter.station === 'hr',
      workflow: workflowAfter,
    }
    const passed = [result.steps.standardHrNoT6, result.steps.supervisorGuidanceLink, result.steps.followT6Link, result.steps.typedEditorReadOnly]
      .every((item: { verdict: string }) => item.verdict === 'PASS')
      && deviceUnchanged && globalUnchanged && workflowUnchanged
    result.status = passed ? 'PASS' : 'FAIL'
    result.classification = passed ? null : 'uncertain'
    if (!passed) result.blocker = 'At least one read-only G-16 witness, final typed-editor read, clock invariant, or unchanged returned-HR state did not match its oracle.'
  }
} catch (error) {
  result.status = 'BLOCKED'
  result.classification = error instanceof HarnessError ? 'harness' : 'uncertain'
  result.failure = { kind: error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown' }
} finally {
  for (const context of contexts.reverse()) await closeContext(context).catch(() => undefined)
  if (browser) await browser.close().catch(() => undefined)
  result.finishedAt = new Date().toISOString()
  save(result)
  process.stdout.write(`G-16 read-only recapture ${String(result.status)}; output contains aggregates only.\n`)
}
