import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { normalizeT2WorkerText } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t7.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 step 1 requires tajwal_qa_oc_s2.')
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const safeAlias = (displayName: string) => Object.entries(names).find(([, name]) =>
  normalizeT2WorkerText(displayName).includes(normalizeT2WorkerText(name)))?.[0] ?? 'unmapped'
const scope = { date: '2026-07-29', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, case: 'S2 item 1 ready and send', date: scope.date,
  actors: ['U-121/preparer', 'U-140/project-manager'], stages: [],
}
const browser = await launchBrowser(config)
const prepContext = await createContext(browser, { config, userId: 'U-121' })
const pmContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const prep = await loginAs(prepContext, 'U-121', config)
  const pm = await loginAs(pmContext, 'U-140', config)
  const smokeFile = path.join(config.runDir, 'data/action-smoke-t2-out-of-roster.json')
  const acceptance = JSON.parse(readFileSync(smokeFile, 'utf8')) as { alias?: string; date?: string; status?: number; acceptedVisible?: boolean; blockerRemains?: boolean }
  if (acceptance.alias !== 'E12' || acceptance.date !== scope.date || acceptance.status !== 200 || !acceptance.acceptedVisible || acceptance.blockerRemains) {
    throw new HarnessError('CONFIGURATION', 'The T-2 out-of-roster action smoke did not establish the expected Jul 29 acceptance.')
  }
  const readinessBeforeT7 = await t2.readDailySheetReadiness(prep, scope, { config })
  out.readinessBeforeT7 = {
    ready: readinessBeforeT7.ready,
    blockers: readinessBeforeT7.blockers.map((blocker) => ({ alias: safeAlias(blocker.employee.display_name), kind: blocker.kind, day: blocker.day, resolverPresent: Boolean(blocker.resolution) })),
  }
  const overtimeBlockers = readinessBeforeT7.blockers.filter((blocker) => blocker.kind === 'unauthorised_overtime')
  if (overtimeBlockers.length !== 1 || safeAlias(overtimeBlockers[0]!.employee.display_name) !== 'E25' || !overtimeBlockers[0]!.resolution) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'Jul 29 readiness did not leave exactly the expected linked overtime review after the E12 acceptance.')
  }
  const target = new URL(overtimeBlockers[0]!.resolution!.href, config.appUrl)
  const itemId = target.searchParams.get('item')
  if (target.pathname !== '/attendance/queues' || !itemId) {
    throw new HarnessError('CONFIGURATION', 'The Jul 29 overtime blocker did not link to one T-7 item.')
  }
  // Temporary before the concurrent T-7 action lands: use the linked /attendance/queues?item=<id> route.
  const detailRead = pm.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/review-queue/${encodeURIComponent(itemId)}`, { timeout: 30_000 })
  await pm.goto(`${config.appUrl}${target.pathname}${target.search}`)
  await pm.waitForLoadState('networkidle')
  const detail = await detailRead
  if (detail.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 deep-linked item read returned HTTP ${detail.status()}.`, { status: detail.status() })
  const offered = await t7.readResolutionControls(pm, {}, { config })
  if (!offered.some((label) => label.includes('قبول غير مفوَّض'))) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The linked Jul 29 overtime item did not offer the expected reviewer decision.')
  }
  const decision = await t7.resolveItem(pm, { resolution: 'accepted_unauthorised' }, { config })
  const readinessAfterT7 = await t2.readDailySheetReadiness(prep, scope, { config })
  out.t7Decision = { alias: 'E25', kind: 'unauthorised_overtime', resolution: 'accepted_unauthorised', status: decision.status, temporaryDirectRoute: true }
  out.readinessAfterT7 = {
    ready: readinessAfterT7.ready,
    blockers: readinessAfterT7.blockers.map((blocker) => ({ alias: safeAlias(blocker.employee.display_name), kind: blocker.kind, day: blocker.day })),
  }
  if (!readinessAfterT7.ready || readinessAfterT7.blockers.length !== 0) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'Jul 29 remained blocked after its linked out-of-roster and T-7 decisions.')
  }
  const rowCount = await prep.getByTestId('t2-row').count()
  const masks = [
    ...await prep.getByTestId('t2-readiness-blocker').locator('div.font-bold').all(),
    ...Array.from({ length: rowCount }, (_, index) => [
      prep.getByTestId('t2-row').nth(index).locator('td:nth-child(2)'),
      prep.getByTestId('t2-row').nth(index).locator('td:nth-child(3)'),
    ]).flat(),
  ]
  await prep.screenshot({ path: path.join(config.runDir, 'screenshots/s2-ready-before-send.png'), fullPage: false, mask: masks })
  const signed = await t2.signAndSend(prep, { ...scope, route: ['رئيس القسم'] }, { config })
  out.signAndSend = { status: signed.status, route: 'department-head' }
  const approvalStrip = await t2.readApprovalStrip(prep, scope, { config })
  out.approvalAfterSend = { status: approvalStrip.status, pathVisible: Boolean(approvalStrip.path.trim()), ready: readinessAfterT7.ready }
  if (signed.status < 200 || signed.status >= 300) throw new ProductError('API_NON_2XX', `T-2 sign-and-send returned HTTP ${signed.status}.`, { status: signed.status })
  out.verdict = 'PASS'
} catch (error) {
  const candidate = error as { kind?: unknown; name?: unknown }
  out.verdict = error instanceof ProductError ? 'FAIL(product)' : 'FAIL(harness-or-setup)'
  out.failure = { class: error instanceof ProductError ? 'product' : 'harness', kind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'Error' }
  throw error
} finally {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-step1-ready-and-send.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(prepContext)
  await closeContext(pmContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
