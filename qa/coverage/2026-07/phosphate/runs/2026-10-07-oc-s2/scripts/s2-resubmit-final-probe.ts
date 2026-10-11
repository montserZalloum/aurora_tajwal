import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import { normalizeT2WorkerText } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'
import * as c1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/c1.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 final path requires tajwal_qa_oc_s2.')
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const key = { date, site, department, client }
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, step3CellEditCompleted: false, returnedStation: 'U-133/hr', stages: [],
}
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const historyContext = await createContext(browser, { config, userId: 'U-133' })
const clientContext = await createContext(browser, { config, userId: 'U-171b' })
const prepContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const historyPage = await loginAs(historyContext, 'U-133', config)
  const staffPassword = process.env.SEED_DEFAULT_PASSWORD
  const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD
  if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Both staff and invited QA passwords must be loaded from their designated private sources.')
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  let external: Awaited<ReturnType<typeof loginAs>>
  try { external = await loginAs(clientContext, 'U-171b', config, 'external') }
  finally { process.env.SEED_DEFAULT_PASSWORD = staffPassword }
  const prep = await loginAs(prepContext, 'U-121', config)

  const returnedInbox = await t16.readInbox(hr, { from: date, to: date }, { config })
  const returnedRows = returnedInbox.returned.filter((row) =>
    normalizeT2WorkerText(row.department ?? '').includes(normalizeT2WorkerText(department)) &&
    normalizeT2WorkerText(row.site ?? '').includes(normalizeT2WorkerText('الشيدية')))
  if (returnedRows.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one July 29 returned sheet in U-133's inbox; found ${returnedRows.length}.`)
  const returnedHistory = await t16.readHistory(historyPage, key, { config })
  out.returnedInbox = { returnedCount: returnedInbox.returnedCount, matchingRows: returnedRows.length, station: returnedRows[0]!.station ?? '' }
  out.returnedHistory = {
    entryCount: returnedHistory.entries.length,
    mentionsDepartmentHead: returnedHistory.text.includes('رئيس القسم'),
    mentionsHrStation: returnedHistory.text.includes('الموارد البشرية'),
  }

  const resubmitted = await t16.resubmit(hr, { date, department, client, site, route: ['ممثل العميل'] }, { config })
  out.stages = [{ stage: 'U-133-hr-resubmit-to-client', status: resubmitted.status }]
  const sheetsBeforeFinal = await c1.readClientSheets(external, { date, department }, { config })
  const oneSheetBeforeFinal = sheetsBeforeFinal.rows.length === 1 && sheetsBeforeFinal.rows[0]!.hasApprove
  if (!oneSheetBeforeFinal) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one approvable July 29 C-1 sheet after resubmission; found ${sheetsBeforeFinal.rows.length}.`)
  const finalApproval = await c1.approveSheet(external, { date, department, route: 'final' }, { config })
  const sheetsAfterFinal = await c1.readClientSheets(external, { date, department }, { config })
  const finalRow = sheetsAfterFinal.rows.find((row) => row.text.includes('29/07/2026'))
  const finalControlsHidden = Boolean(finalRow && !finalRow.hasApprove && !finalRow.hasReject)
  if (!finalRow || !finalControlsHidden) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'C-1 did not read back a final sheet with its decision controls hidden.')
  out.stages = [
    { stage: 'U-133-hr-resubmit-to-client', status: resubmitted.status },
    { stage: 'U-171b-client-final', status: finalApproval.status },
  ]
  out.clientFinal = { sheetCount: sheetsAfterFinal.count, finalControlsHidden }
  await external.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4-client-final.png'), fullPage: false })

  const aliases = ['E12', 'E18', 'E04', 'E25', 'E37', 'E39']
  let probeCell: { alias: string; worker: string; locked: boolean; segmentCount: number } | null = null
  const candidates: Array<{ alias: string; locked: boolean | null; recordPresent: boolean; segmentCount: number }> = []
  for (const alias of aliases) {
    const worker = names[alias]
    if (!worker) continue
    try {
      const cell = await t2.readDailySheetGridCell(prep, { date, site, department, worker }, { config })
      candidates.push({ alias, locked: cell.locked, recordPresent: cell.recordPresent, segmentCount: cell.segmentCount })
      if (cell.recordPresent && cell.locked && cell.segmentCount > 0) {
        probeCell = { alias, worker, locked: cell.locked, segmentCount: cell.segmentCount }
        break
      }
    } catch (error) {
      if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_NOT_FOUND') throw error
      candidates.push({ alias, locked: null, recordPresent: false, segmentCount: 0 })
    }
  }
  if (!probeCell) throw new HarnessError('SELECTOR_NOT_FOUND', 'No final locked recorded T-2 cell with segments was available for the required one write probe.')
  const immutable = await t2.assertDailySheetImmutable(prep, { date, site, department, worker: probeCell.worker }, { config })
  out.finalCellCandidates = candidates
  out.immutableProbe = { alias: probeCell.alias, ...immutable, editedCell: false }
  out.verdict = 'PARTIAL_PRODUCT_STEP3_BLOCKED_STEP4_PASS'
  out.step3Finding = {
    class: 'product', severity: 'high',
    rootCause: 'The actual returned owner U-133 is denied the T-2 screen by its current attendance permission; a segment edit cannot be performed at that station.',
  }
  const rowCount = await prep.getByTestId('t2-row').count()
  const masks = Array.from({ length: rowCount }, (_, rowIndex) => [
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(2)'),
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(3)'),
  ]).flat()
  await prep.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4-t2-final-lock.png'), fullPage: false, mask: masks })
} catch (error) {
  const candidate = error as { kind?: unknown; name?: unknown }
  out.verdict = 'FAIL'
  out.failure = {
    class: error instanceof HarnessError ? 'harness' : error instanceof ProductError ? 'product' : 'uncertain',
    kind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'Error',
    rootCause: error instanceof Error ? error.message : 'Unknown error.',
  }
  throw error
} finally {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-resubmit-final-probe.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(hrContext)
  await closeContext(historyContext)
  await closeContext(clientContext)
  await closeContext(prepContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
