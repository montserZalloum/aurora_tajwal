import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { c1, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Rest-day surface readback refuses a non-Phosphate QA database.')
const date = '2026-07-30'
const department = 'الفوسفات'
const site = 'الفوسفات — الشيدية'
const client = 'شركة مناجم الفوسفات الأردنية'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const cohortAliases = (JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }).employees.map((employee) => employee.alias)
const alias = 'E12'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const sourceNameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const sourceName = sourceNameByAlias[alias]
if (!sourceName) throw new Error('The July 30 cohort alias could not be resolved in memory.')
const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!seedPassword) throw new Error('The Phosphate QA seeded-account password is unavailable.')

const browser = await launchBrowser(config)
const repContext = await createContext(browser, { config, userId: 'qa-phos-client-rep' })
const headContext = await createContext(browser, { config, userId: 'U-112' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const repPage = await loginAs(repContext, 'qa-phos-client-rep', config, 'external')
  const headPage = await loginAs(headContext, 'U-112', config)
  const hrPage = await loginAs(hrContext, 'U-133', config)
  const preparerPage = await loginAs(preparerContext, 'U-121', config)
  const knownStations = ['مدير المشروع', 'رئيس القسم', 'الموارد البشرية', 'مسؤول الموارد البشرية', 'ممثل العميل', 'مهندس الموقع', 'مدير المنطقة', 'مسؤول الموقع']
  const c1Rows = await c1.readClientSheets(repPage, { date, department }, { config })
  const t2Sheet = await t2.readDailySheet(preparerPage, { date, site, department, worker: sourceName }, { config })
  const t2Approval = await t2.readApprovalStrip(preparerPage, { date, site, department }, { config })
  const t2ApprovalStations = await preparerPage.getByTestId('t2-approval-path').locator('ol > li').evaluateAll((items) => items.map((item) => {
    const pill = item.querySelector(':scope > span')
    const title = pill?.querySelector(':scope > span')?.textContent?.trim() ?? ''
    const visible = pill?.textContent ?? ''
    return { title, current: visible.includes('بانتظار'), completed: visible.includes('مكتمل'), previous: visible.includes('سابق') }
  }))
  const t2CohortRows = t2Sheet.rows.filter((row) => Object.values(row).some((value) => value.includes(sourceName)))
  const t2AliasMatches = Object.entries(sourceNameByAlias).map(([cohortAlias, candidate]) => ({
    alias: cohortAlias,
    matchingRows: candidate ? t2Sheet.rows.filter((row) => Object.values(row).some((value) => value.includes(candidate))).length : 0,
  }))
  const t2Row = preparerPage.getByTestId('t2-row').filter({ hasText: sourceName })
  const acceptButton = t2Row.getByTestId('t2-accept-out-of-roster')
  const t2Status = (await preparerPage.getByTestId('t2-status').innerText().catch(() => '')).trim()
  const safeT2 = {
    screen: 'T-2', actorRole: 'preparer', rowCount: t2Sheet.rows.length,
    columns: t2Sheet.rows.length ? Object.keys(t2Sheet.rows[0]!) : [],
    cohortAliasMatches: t2AliasMatches,
    cohortRowCount: t2CohortRows.length,
    dayStateMarkers: t2CohortRows.flatMap((row) => ['خارج الروستر', 'بانتظار القبول', 'مقبول', 'معاد'].filter((word) => (row['حالة اليوم'] ?? '').includes(word))),
    acceptControlCount: await acceptButton.count(),
    acceptEnabled: await acceptButton.isEnabled().catch(() => false),
    sheetStateMarkers: ['مفتوح', 'معاد', 'موقّع', 'مكتمل', 'بانتظار'].filter((word) => t2Status.includes(word)),
    signControlEnabled: await preparerPage.getByTestId('t2-sign-off').isEnabled().catch(() => false),
    signControlLabel: (await preparerPage.getByTestId('t2-sign-off').innerText().catch(() => '')).trim(),
    approvalStateMarkers: ['مكتمل', 'معاد', 'بانتظار', 'في مسار', 'أُعيد الكشف'].filter((word) => `${t2Approval.status} ${t2Approval.path} ${t2Approval.completed}`.includes(word)),
    approvalStationLabels: knownStations.filter((label) => t2Approval.path.includes(label)),
    approvalStations: t2ApprovalStations,
    apiCellDiagnostics: t2Sheet.apiCellDiagnostics,
    completedApprovalVisible: t2Approval.completed.includes('اكتمل اعتماد الكشف'),
  }
  const inboxHead = await t16.readInbox(headPage, { client, site, department, from: date, to: date }, { config })
  const inboxHr = await t16.readInbox(hrPage, { client, site, department, from: date, to: date }, { config })
  const inboxSupervisor = await t16.readInbox(preparerPage, { client, site, department, from: date, to: date }, { config })
  async function safeVisibleInboxRows(page: typeof headPage) {
    return page.getByTestId('t16-row').evaluateAll((items) => items.map((item) => {
      const cell = (key: string) => item.querySelector<HTMLElement>(`td[data-col-key="${key}"]`)?.innerText.trim() ?? ''
      const tableId = item.closest('table')?.getAttribute('data-testid') ?? ''
      return {
        state: tableId === 't16-returned' ? 'returned' : 'pending',
        date: cell('date'),
        station: cell('station'),
        departmentCode: cell('department').includes('الفوسفات') ? 'PHOSPHATE' : 'other',
      }
    }))
  }
  const visibleInboxHead = await safeVisibleInboxRows(headPage)
  const visibleInboxHr = await safeVisibleInboxRows(hrPage)
  const visibleInboxSupervisor = await safeVisibleInboxRows(preparerPage)
  async function inspectT16(page: typeof headPage, role: string) {
    try {
      const opened = await t16.openSheet(page, { date, department, client, site }, { config })
      const station = knownStations.find((label) => opened.detail.includes(label)) ?? ''
      return {
        role,
        visible: true,
        currentStation: station,
        returnedMarker: opened.detail.includes('معاد'),
        waitingMarker: opened.detail.includes('بانتظار'),
        rejectControl: await page.getByTestId('t16-reject-open').count() > 0,
        approveControl: await page.getByTestId('t16-approve-open').count() > 0,
        workerRowsInspectedInMemory: opened.workers.length,
      }
    } catch (error) {
      const candidate = error as { name?: unknown; kind?: unknown; message?: unknown }
      return {
        role,
        visible: false,
        failureKind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'UnknownError',
        failureMessage: typeof candidate.message === 'string' ? candidate.message : '',
      }
    }
  }
  const t16OpenHead = await inspectT16(headPage, 'department_head')
  const t16OpenHr = await inspectT16(hrPage, 'hr_station')
  const t16OpenSupervisor = await inspectT16(preparerPage, 'site_supervisor')
  const markerWords = ['مكتمل', 'بانتظار', 'معاد', 'مرفوض', 'إعادة الإرسال', 'اعتماد نهائي']
  const safeRows = c1Rows.rows.map((row) => ({
    hasApprove: row.hasApprove,
    hasReject: row.hasReject,
    markers: markerWords.filter((word) => row.text.includes(word)),
    stationLabels: knownStations.filter((label) => row.text.includes(label)),
  }))
  const result = {
    date,
    departmentCode: 'PHOSPHATE',
    cohortAlias: alias,
    t2: safeT2,
    c1: { screen: 'C-1', rowCount: c1Rows.count, rows: safeRows },
    t16: {
      departmentHead: { returnedCount: inboxHead.returnedCount, pendingCount: inboxHead.pendingCount, rows: visibleInboxHead },
      hr: { returnedCount: inboxHr.returnedCount, pendingCount: inboxHr.pendingCount, rows: visibleInboxHr },
      siteSupervisor: { returnedCount: inboxSupervisor.returnedCount, pendingCount: inboxSupervisor.pendingCount, rows: visibleInboxSupervisor },
      exactSheetRead: [t16OpenHead, t16OpenHr, t16OpenSupervisor],
    },
    source: 'read-only shared action readback; names and row contents discarded in memory',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/rest-day-jul30-surface-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  process.env.SEED_DEFAULT_PASSWORD = seedPassword
  await closeContext(preparerContext)
  await closeContext(hrContext)
  await closeContext(headContext)
  await closeContext(repContext)
  await browser.close()
}
