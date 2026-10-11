// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// T-2/T-4 rounding read-back for three pre-final cohort days; identifiers stay in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
import * as t4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t4.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S8 requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const sourceName = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohort, inventory], { encoding: 'utf8' }).trim()
const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
const dates = ['2026-07-02', '2026-07-12', '2026-07-29']
const sql = readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','days',COALESCE(json_agg(json_build_object('date',d.entry_date,'pairCount',d.pair_count,'exactPunchSeconds',d.exact_seconds,'exactPunchHours',d.exact_hours) ORDER BY d.entry_date),'[]'::json)) FROM (SELECT p.entry_date,count(*)::int pair_count,sum(p.duration_seconds)::int exact_seconds,round(sum(p.duration_seconds)::numeric/3600,4)::text exact_hours FROM punch_pair p JOIN punch_event i ON i.id=p.in_event_id AND i.punched_at=p.in_event_punched_at JOIN punch_event o ON o.id=p.out_event_id AND o.punched_at=p.out_event_punched_at WHERE i.raw_badge='PHO-E18' AND o.raw_badge='PHO-E18' AND p.entry_date=ANY(ARRAY[DATE '2026-07-02',DATE '2026-07-12',DATE '2026-07-29']) AND p.superseded_by_pair_id IS NULL GROUP BY p.entry_date) d`, { name: 's8-exact-punch-hours', config })
const exact = JSON.parse(sql.result).days as Array<{ date: string; pairCount: number; exactPunchSeconds: number; exactPunchHours: string }>
const browser = await launchBrowser(config)
const preparer = await createContext(browser, { config })
let reviewer: any
try {
  const prep = await loginAs(preparer, 'U-121', config)
  const daily = [] as Array<Record<string, unknown>>
  let personKey = ''
  for (const date of dates) {
    const sheet = await t2.readDailySheet(prep, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
    const row = sheet.rows.find(item => normalize(String(item['اسم الموظف والمسمى التعاقدي'] ?? '')).includes(normalize(sourceName))) as Record<string, unknown> | undefined
    personKey = String(row?.['الرقم الموحد'] ?? '').trim()
    if (!row || !personKey) throw new Error(`E18 T-2 row missing for ${date}.`)
    const grid = await t2.readDailySheetGridCell(prep, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات', worker: sourceName }, { config, evidence: 'none' })
    const hourFields = Object.fromEntries(Object.entries(row).filter(([key]) => /hour|ساعة|ساعات/i.test(key)))
    daily.push({ date, tableHours: hourFields, grid: { recordPresent: grid.recordPresent, hours: grid.hours, locked: grid.locked, segmentCount: grid.segmentCount } })
  }
  reviewer = await createContext(browser, { config })
  const reviewPage = await loginAs(reviewer, 'U-140', config)
  const month = await t4.readEmployeeMonth(reviewPage, { alias: personKey, month: '2026-07' }, { config })
  const monthCells = (month.rows as Array<{ cells?: Array<Record<string, unknown>> }>).flatMap(row => row.cells ?? [])
    .filter(cell => dates.includes(String(cell.date ?? '')))
    .map(cell => ({
      date: cell.date,
      recordPresent: Boolean(cell.attendance_record_id),
      hours: cell.hours ?? null,
      payableSeconds: (cell.payable_seconds as { seconds?: number } | null)?.seconds ?? null,
      locked: cell.locked ?? null,
      segmentCount: Array.isArray(cell.segments) ? cell.segments.length : 0,
    }))
  const monthTotalFields = Object.fromEntries(Object.entries(month.totals).filter(([key]) => /hour|ساعة|ساعات/i.test(key)))
  const result = { buildCommit, database: config.expectedDb, scenario: 'S8 no rounding default', alias: 'E18', days: dates.map(date => ({ date, exactPunchHours: exact.find(day => day.date === date)?.exactPunchHours ?? null, exactPunchSeconds: exact.find(day => day.date === date)?.exactPunchSeconds ?? null, pairCount: exact.find(day => day.date === date)?.pairCount ?? 0, t2: daily.find(day => day.date === date) ?? null, t4: monthCells.find(cell => cell.date === date) ?? null })), t4: { month: month.month, hourTotals: monthTotalFields }, run01: { missingE18PunchHours: '30.0000', diagnosis: 'zero active pairs on Jul 2, 12, 29' } }
  writeFileSync(`${config.runDir}/data/s8-hours-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(preparer)
  if (reviewer) await closeContext(reviewer)
  await browser.close()
}
