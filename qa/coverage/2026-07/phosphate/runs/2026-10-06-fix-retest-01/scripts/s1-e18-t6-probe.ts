// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only T-6 repair-candidate probe for E18; raw business keys remain in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t6.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('Probe requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const sourceName = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohort, inventory], { encoding: 'utf8' }).trim()
const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
const readerSerial = executePsql(config, `BEGIN READ ONLY; SELECT device_serial FROM unresolved_badge_sighting u WHERE u.raw_badge='PHO-E18' AND (SELECT count(*) FROM punch_event e WHERE e.raw_badge=u.raw_badge AND e.device_serial=u.device_serial)=9 LIMIT 1; ROLLBACK;`, { applicationName: 'tajwal-e2e-s1-t6-readonly' }).split(/\r?\n/).filter(Boolean).at(-1) ?? ''
const browser = await launchBrowser(config)
const preparer = await createContext(browser, { config })
let manager: any
try {
  const prep = await loginAs(preparer, 'U-121', config)
  const sheet = await t2.readDailySheet(prep, { date: '2026-07-02', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
  const row = sheet.rows.find(item => normalize(String(item['اسم الموظف والمسمى التعاقدي'] ?? '')).includes(normalize(sourceName))) as Record<string, unknown> | undefined
  const personKey = String(row?.['الرقم الموحد'] ?? '').trim()
  if (!personKey) throw new Error('T-2 could not supply E18 business key.')
  manager = await createContext(browser, { config })
  const page = await loginAs(manager, 'U-140', config)
  const day = await t6.readPunchesForPersonDay(page, { alias: personKey, date: '2026-07-02' }, { config })
  const offers = await t6.readPairOffers(page, { alias: personKey, date: '2026-07-02' }, { config })
  const events = day.rows as Array<Record<string, any>>
  const safeEvents = events.map(event => ({ reader: event.device_serial === readerSerial ? 'Karaj' : 'Restaurant', state: event.punch_state, cleaning: event.cleaning_state, resolution: event.resolution_status, paired: Boolean(event.paired), time: new Date(event.punched_at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }) }))
  const result = { buildCommit, database: config.expectedDb, scenario: 'S1 E18 T-6 linked repair inspection', alias: 'E18', date: day.date, apiEventCount: events.length, apiPairCount: (day.pairs as unknown[]).length, availableInCount: day.availableIn.length, availableOutCount: day.availableOut.length, offers: { inCount: offers.inEventIds.length, outCount: offers.outEventIds.length, selectedOutPresent: Boolean(offers.selectedOutEventId) }, events: safeEvents }
  writeFileSync(`${config.runDir}/data/s1-e18-t6-probe.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(preparer)
  if (manager) await closeContext(manager)
  await browser.close()
}
