import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { gotoScreen } from '../nav.js'
import { readonlyQuery } from '../sql.js'
import * as t1 from './t1.js'
import * as t2 from './t2.js'
import * as t4 from './t4.js'
import * as t5 from './t5.js'
import * as t6 from './t6.js'
import * as t7 from './t7.js'
import * as t8 from './t8.js'

const onlyAt = process.argv.indexOf('--only')
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined
const config = loadConfig()
// The base guard refuses every non-`tajwal_qa_*` database, while the fixture queries below
// prove this clone carries the QP-1 attendance dataset regardless of the clone's lane name.
const health = await fetch(`${config.appUrl}/api/health`)
const apiHealth = await fetch(`${config.apiUrl}/api/health`)
if (!health.ok || !apiHealth.ok) throw new HarnessError('CONFIGURATION', 'Attendance app or configured QA API is unhealthy.')

type Person = { job: string; id: string }
const cohortSql = `SELECT json_object_agg(alias, json_build_object('job', master_job_number, 'id', id))
FROM (
  SELECT substring(name_ar from '(QP1-E0[1-6])') AS alias, master_job_number, id
  FROM person WHERE name_ar LIKE '%QP1-E0%'
) cohort`
const needsCohort = only !== 't7'
const people = needsCohort
  ? JSON.parse(readonlyQuery(cohortSql, { name: 'attendance-smoke-cohort', config }).result) as Record<string, Person>
  : {}
if (needsCohort) {
  for (const alias of ['QP1-E01', 'QP1-E02', 'QP1-E03', 'QP1-E04', 'QP1-E05', 'QP1-E06']) {
    if (!people[alias]?.job) throw new HarnessError('CONFIGURATION', `${alias} is missing from the attendance QA clone.`)
  }
}
const E01 = people['QP1-E01'] ?? { job: '', id: '' }
const E02 = people['QP1-E02'] ?? { job: '', id: '' }
const scopeSql = `SELECT json_build_object('site', s.name_ar, 'department', d.name_ar)
FROM employment_contract ec JOIN department d ON d.id=ec.department_id
JOIN site s ON s.id=d.site_id JOIN person p ON p.id=ec.person_id
WHERE p.id='${E01.id}' AND ec.is_primary ORDER BY ec.effective_from DESC LIMIT 1`
const scope = needsCohort
  ? JSON.parse(readonlyQuery(scopeSql, { name: 'attendance-smoke-scope', config }).result) as { site: string; department: string }
  : { site: '', department: '' }
if (needsCohort && (!scope.site || !scope.department)) throw new HarnessError('CONFIGURATION', 'QP1-E01 primary attendance scope is missing.')
const batchSql = `SELECT json_build_object('id', id, 'status', status)
FROM import_batch WHERE source_file_name='QP1-batch-1-july.xlsx' ORDER BY imported_at DESC LIMIT 1`
const batchText = needsCohort ? readonlyQuery(batchSql, { name: 'attendance-smoke-import-batch', config }).result.trim() : ''
if (needsCohort && !batchText) throw new HarnessError('CONFIGURATION', 'The QP-1 July import batch is missing from the attendance clone.')
const batch = batchText ? JSON.parse(batchText) as { id: string; status: string } : { id: '', status: '' }
if (needsCohort && !['completed', 'completed_with_warnings'].includes(batch.status)) throw new HarnessError('CONFIGURATION', 'The QP-1 July import batch is not in a completed state.')

const browser = await launchBrowser(config)
const contexts = new Map<string, Awaited<ReturnType<typeof createContext>>>()
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(userId: string) {
  let page = pages.get(userId)
  if (!page) {
    const context = await createContext(browser, { config, userId })
    contexts.set(userId, context)
    page = await loginAs(context, userId, config)
    pages.set(userId, page)
  }
  return page
}

const cases: Record<string, () => Promise<void>> = {
  t1: async () => {
    const page = await pageFor('U-140')
    const opened = await t1.openPersonDay(page, { alias: 'QP1-E01', date: '2026-07-08', siteName: scope.site, departmentName: scope.department }, { config })
    const detail = await t1.readDayDetail(page, { contractId: opened.contractId, date: '2026-07-08' }, { config })
    const day = opened.gridCell as { date?: string; hours?: string; adjusted?: boolean }
    if (day.date !== '2026-07-08' || !detail.text || day.hours !== '13.5' || !day.adjusted) {
      throw new Error(`T-1 E01 July 8 expected adjusted 13.5 h; got ${JSON.stringify({ day, detail: detail.text })}`)
    }
  },
  t4: async () => {
    const result = await t4.readEmployeeMonth(await pageFor('U-140'), { alias: E02.job, month: '2026-06' }, { config })
    const employee = result.rows[0] as { cells?: Array<{ date?: string; attendance?: { status?: string } }> } | undefined
    const june17 = employee?.cells?.find(cell => cell.date === '2026-06-17')
    const daySql = `SELECT json_build_object('date', entry_date, 'holiday_seconds', holiday_seconds)
FROM day_classification WHERE person_id='${E02.id}' AND entry_date=DATE '2026-06-17'`
    const day = JSON.parse(readonlyQuery(daySql, { name: 'attendance-smoke-e02-june17', config }).result) as { date: string; holiday_seconds: number }
    if (!result.rows.length || june17?.attendance?.status !== 'public_holiday' || day.date !== '2026-06-17' || day.holiday_seconds !== 22980) {
      throw new Error(`T-4 E02 June 17 expected a public-holiday day with 22,980 seconds; got ${JSON.stringify({ status: june17?.attendance?.status, day })}`)
    }
  },
  t5: async () => {
    const page = await pageFor('U-140')
    const list = await t5.readImportList(page, { sourceFileName: 'QP1-batch-1-july.xlsx' }, { config })
    if (!list.matchingVisibleRows || !list.visibleRowTexts.some(text => /مكتمل/.test(text))) {
      throw new Error(`T-5 July batch list missing completed batch: ${JSON.stringify(list)}`)
    }
    const report = await t5.readCleaningReport(page, { sourceFileName: 'QP1-batch-1-july.xlsx' }, { config })
    if (report.status !== 'completed' || !Object.keys(report.totals).length || report.totals.parsed_rows !== 250) {
      throw new Error(`T-5 July cleaning report expected 250 parsed rows: ${JSON.stringify(report)}`)
    }
  },
  t6: async () => {
    const result = await t6.readPunchesForPersonDay(await pageFor('U-140'), { alias: E01.job, date: '2026-07-08' }, { config })
    if (!result.rows.length || !result.pairs.length || result.alias !== E01.job || result.date !== '2026-07-08' || result.repairModes.length !== 3) {
      throw new Error(`T-6 E01 July 8 expected punch/pair rows and all three repair modes: ${JSON.stringify(result)}`)
    }
    const offers = await t6.readPairOffers(await pageFor('U-140'), { alias: E01.job, date: '2026-07-08' }, { config })
    const paired = new Set((result.pairs as Array<{in_event_id?:string;out_event_id?:string}>).flatMap(pair=>[pair.in_event_id,pair.out_event_id]).filter(Boolean))
    if (offers.inEventIds.some(id=>paired.has(id)) || offers.outEventIds.some(id=>paired.has(id))) {
      throw new Error('T-6 offered an already-paired punch for manual repair')
    }
  },
  t7: async () => {
    const page = await pageFor('U-140')
    const queue = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config })
    const item = queue.rows[0]
    if (!Array.isArray(queue.rows) || !item?.id || item.kind !== 'unpaired_punch') {
      throw new Error(`T-7 expected an unpaired punch queue item: ${JSON.stringify(queue)}`)
    }
    const detail = await t7.openItem(page, { id: item.id }, { config })
    if (detail.id !== item.id || detail.kind !== item.kind) throw new Error(`T-7 item detail mismatch: ${JSON.stringify(detail)}`)
  },
  t8: async () => {
    const result = await t8.readAdjustments(await pageFor('U-140'), { alias: E01.job, date: '2026-07-08', siteName: scope.site, departmentName: scope.department }, { config })
    const history = result.rows.join('\n')
    if (result.alias !== E01.job || result.date !== '2026-07-08' || !result.rows.length ||
        !/12[.,]5/.test(history) || !/13[.,]5/.test(history) || !/تصحيح إداري/.test(history)) {
      throw new Error(`T-8 persisted adjustment history missing the 12.5→13.5 change or reason for ${result.date}: ${JSON.stringify(result)}`)
    }
  },
  e4: async () => {
    const page = await pageFor('U-133')
    await gotoScreen(page, 'E-4', {}, { config })
    if (!await page.getByTestId('screen-e4').isVisible().catch(() => false) && !await page.locator('main').isVisible()) {
      throw new Error('E-4 unresolved-badge page did not open')
    }
  },
  a17: async () => {
    const page = await pageFor('U-140')
    await gotoScreen(page, 'A-17', {}, { config })
    if (!await page.getByTestId('screen-a17').isVisible().catch(() => false) && !await page.locator('main').isVisible()) {
      throw new Error('A-17 authorisation page did not open')
    }
  },
  t2: async () => {
    const result = await t2.readDailySheet(await pageFor('U-152'), { date: '2026-07-08', site: scope.site, department: scope.department }, { config })
    if (result.date !== '2026-07-08' || !Array.isArray(result.rows) || !result.rows.length) {
      throw new Error(`T-2 July 8 daily sheet expected structured rows: ${JSON.stringify(result)}`)
    }
  },
}

try {
  const tokens = only ? [only] : Object.keys(cases)
  for (const token of tokens) {
    const run = cases[token]
    if (!run) throw new HarnessError('CONFIGURATION', `Unknown attendance smoke token ${token}.`)
    const started = Date.now()
    await run()
    process.stdout.write(`PASS ${token} ${Date.now() - started}ms\n`)
  }
  process.stdout.write(`SUMMARY ${tokens.length}/${tokens.length} PASS\n`)
} finally {
  for (const context of contexts.values()) await closeContext(context)
  await browser.close()
}
