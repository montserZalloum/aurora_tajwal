import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/sql.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { normalizeT2WorkerText } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'
import * as c1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/c1.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 approval route requires tajwal_qa_oc_s2.')
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const safeAlias = (displayName: string) => Object.entries(names).find(([, name]) =>
  normalizeT2WorkerText(displayName).includes(normalizeT2WorkerText(name)))?.[0] ?? 'unmapped'
const reasonRow = (sql: string, label: string) => {
  const result = readonlyQuery(sql, { name: label, config }).result.trim()
  if (!result) throw new HarnessError('CONFIGURATION', `S2 needs an active ${label} reason.`)
  return result.split('\t')
}
const workflowReason = reasonRow("SELECT code || E'\\t' || name_ar FROM reason_code WHERE domain='workflow' AND code='RC-W1' AND retired_at IS NULL ORDER BY id LIMIT 1", 'client-return')
const correctionReason = reasonRow("SELECT code || E'\\t' || name_ar || E'\\t' || requires_note::text FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL ORDER BY code,id LIMIT 1", 'attendance-correction')
const [reasonCode, reasonLabel] = workflowReason
const [correctionReasonCode, correctionReasonLabel, correctionRequiresNote] = correctionReason
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, actors: ['U-112/department-head', 'U-133/hr-reviewer', 'U-171b/client-representative'],
  stages: [], workflowReturnReason: reasonCode,
}
const browser = await launchBrowser(config)
const departmentHeadContext = await createContext(browser, { config, userId: 'U-112' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const clientContext = await createContext(browser, { config, userId: 'U-171b' })
const prepContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const departmentHead = await loginAs(departmentHeadContext, 'U-112', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const staffPassword = process.env.SEED_DEFAULT_PASSWORD
  const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD
  if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Both staff and invited QA passwords must be loaded from their designated private sources.')
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  let external: Awaited<ReturnType<typeof loginAs>>
  try { external = await loginAs(clientContext, 'U-171b', config, 'external') }
  finally { process.env.SEED_DEFAULT_PASSWORD = staffPassword }
  const prep = await loginAs(prepContext, 'U-121', config)
  const departmentHeadInboxBefore = await t16.readInbox(departmentHead, { from: date, to: date }, { config })
  const hrInboxBefore = await t16.readInbox(hr, { from: date, to: date }, { config })
  const approvalStripBefore = await t2.readApprovalStrip(prep, { date, site, department }, { config })
  const dayRows = departmentHeadInboxBefore.pending.filter((row) =>
    normalizeT2WorkerText(row.department ?? '').includes(normalizeT2WorkerText(department)) &&
    normalizeT2WorkerText(row.site ?? '').includes(normalizeT2WorkerText('الشيدية')))
  out.departmentHeadInboxBefore = {
    pendingCount: departmentHeadInboxBefore.pendingCount,
    returnedCount: departmentHeadInboxBefore.returnedCount,
    dayRows: dayRows.map((row) => ({ date: row.date ?? '', department: row.department ?? '', site: row.site ?? '', client: row.client ?? '', station: row.station ?? '' })),
  }
  out.hrInboxBefore = { pendingCount: hrInboxBefore.pendingCount, returnedCount: hrInboxBefore.returnedCount }
  out.approvalStripBefore = approvalStripBefore
  if (dayRows.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one U-112 T-16 pending row for ${department} on ${date}; found ${dayRows.length}.`)
  const key = { date, department, site: dayRows[0]!.site, client: dayRows[0]!.client }
  const startingPath = await t16.readPath(departmentHead, key, { config })
  const head = await t16.approve(departmentHead, { ...key, route: ['الموارد البشرية'] }, { config })
  const hrInboxAfterHead = await t16.readInbox(hr, { from: date, to: date }, { config })
  const hrPendingRows = hrInboxAfterHead.pending.filter((row) =>
    normalizeT2WorkerText(row.department ?? '').includes(normalizeT2WorkerText(department)) &&
    normalizeT2WorkerText(row.site ?? '').includes(normalizeT2WorkerText('الشيدية')))
  if (hrPendingRows.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `U-112's routed approval did not land as one row in the U-133 HR inbox; found ${hrPendingRows.length}.`)
  const hrToClient = await t16.approve(hr, { ...key, route: ['ممثل العميل'] }, { config })
  const clientSheetsBefore = await c1.readClientSheets(external, { date, department }, { config })
  const visibleClientSheet = clientSheetsBefore.rows.filter((row) => row.text.includes('29/07/2026'))
  if (visibleClientSheet.length !== 1 || !visibleClientSheet[0]!.hasReject) {
    throw new HarnessError('SELECTOR_NOT_FOUND', `U-171b C-1 did not show one rejectable July 29 sheet; found ${visibleClientSheet.length}.`)
  }
  const returned = await c1.rejectSheet(external, {
    date, department, reason: { code: reasonCode!, label: reasonLabel! },
    note: 'يرجى مراجعة ساعات الدوام المسجلة قبل إعادة الإرسال.',
  }, { config })
  const hrInbox = await t16.readInbox(hr, { from: date, to: date }, { config })
  const departmentHeadInbox = await t16.readInbox(departmentHead, { from: date, to: date }, { config })
  const matchingReturned = (rows: typeof hrInbox.returned) => rows.filter((row) =>
    normalizeT2WorkerText(row.department ?? '').includes(normalizeT2WorkerText(department)) &&
    normalizeT2WorkerText(row.site ?? '').includes(normalizeT2WorkerText('الشيدية')))
  const hrReturned = matchingReturned(hrInbox.returned)
  const headReturned = matchingReturned(departmentHeadInbox.returned)
  let returnedActor: 'U-133' | 'U-112'
  if (hrReturned.length === 1 && headReturned.length === 0) returnedActor = 'U-133'
  else if (headReturned.length === 1 && hrReturned.length === 0) returnedActor = 'U-112'
  else throw new HarnessError('SELECTOR_NOT_FOUND', 'The C-1 return did not arrive in the expected internal T-16 inbox.')
  if ((returnedActor === 'U-133' ? hrReturned.length : headReturned.length) !== 1) {
    throw new HarnessError('SELECTOR_NOT_FOUND', 'The C-1 returned row was not uniquely present at the station owner selected from the T-16 inbox.')
  }
  const returnedPage = returnedActor === 'U-133' ? hr : departmentHead
  const returnedDetail = await t16.openSheet(returnedPage, key, { config })
  const returnedWorkers = ['E12', 'E18', 'E04', 'E25', 'E37', 'E39'].flatMap((alias) => {
    const workerName = names[alias]
    if (!workerName) return []
    const row = returnedDetail.workers.find((candidate) =>
      normalizeT2WorkerText(candidate.text).includes(normalizeT2WorkerText(workerName)))
    return row ? [{ alias, segmentsText: row.cells.segments ?? '' }] : []
  })
  const editCandidate = returnedWorkers.find((row) => row.alias === 'E12' && row.segmentsText.trim()) ?? returnedWorkers.find((row) => row.segmentsText.trim()) ?? null
  const editControlCount = await returnedPage.getByTestId('t16-edit-worker').count()
  if (!editCandidate || editControlCount < 1) {
    throw new HarnessError('SELECTOR_NOT_FOUND', 'The returned T-16 sheet did not show an editable recorded worker such as E12.')
  }
  const workerTable = returnedPage.getByTestId('dialog-t16-sheet').locator('table').last()
  const workerIdentities = await workerTable.locator('tbody tr td:first-child').all()
  await workerTable.screenshot({
    path: path.join(config.runDir, 'screenshots/s2-client-returned-t16.png'),
    animations: 'disabled',
    mask: workerIdentities,
  })
  out.stages = [
    { stage: 'U-112-department-head-to-HR', status: head.status },
    { stage: 'U-133-to-client', status: hrToClient.status },
    { stage: 'C-1-return', status: returned.response.status, returnsTo: returned.returnsTo },
  ]
  out.startingApprovalPathStations = ['مشرف الموقع', 'رئيس القسم', 'مدير المشروع', 'الموارد البشرية', 'ممثل العميل']
    .filter((station) => startingPath.text.includes(station))
  out.clientSheetBeforeReturn = { count: clientSheetsBefore.count, rejectable: visibleClientSheet.length === 1 && visibleClientSheet[0]!.hasReject }
  out.inboxAfterReturn = {
    hrReturnedCount: hrInbox.returnedCount, departmentHeadReturnedCount: departmentHeadInbox.returnedCount,
    matchingHrRows: hrReturned.length, matchingDepartmentHeadRows: headReturned.length, returnedActor,
  }
  out.returnedT16 = { actor: returnedActor, editableWorkerControls: editControlCount, visibleWorkerRows: returnedDetail.workers.length }
  out.returnedWorkers = returnedWorkers
  out.editCandidate = editCandidate
  out.step2 = {
    verdict: 'PASS', route: ['U-112/department-head', 'U-133/hr-reviewer', 'U-171b/client-representative'],
    returnReason: reasonCode, returnsTo: returned.returnsTo, editOwner: returnedActor, editSurface: 'T-16',
  }
  out.segmentEditReason = { code: correctionReasonCode, label: correctionReasonLabel, requiresNote: correctionRequiresNote === 'true' }
  out.verdict = 'PASS'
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
  writeFileSync(path.join(config.runDir, 'data/s2-return-to-client-and-return.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(departmentHeadContext)
  await closeContext(hrContext)
  await closeContext(clientContext)
  await closeContext(prepContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
