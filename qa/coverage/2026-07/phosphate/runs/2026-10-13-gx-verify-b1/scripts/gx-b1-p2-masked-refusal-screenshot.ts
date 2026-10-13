import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('P-2 refusal evidence requires the guarded QB1 clone.')
const runDir = config.runDir
const org = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(runDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const screenshot = 'screenshots/qb1-p2-july-classification-refusal-masked.png'
mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let refusal: { status: number; code: string | null; message: string | null } | null = null
let pageChecks: Record<string, boolean> = {}
try {
  const page = await loginAs(context, 'U-104', config)
  await p2.selectPeriod(page, { month: '2026-07', scope: org.departmentId }, { config, evidence: 'none' })
  try {
    await p2.runPayroll(page, { month: '2026-07', scope: org.departmentId, stage: 'audit' }, { config, evidence: 'none' })
    throw new Error('Expected the known July classification refusal, but P-2 returned a run.')
  } catch (error) {
    if (!(error instanceof ProductError) || error.status !== 409) throw error
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nestedError = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const code = typeof payload.code === 'string' ? payload.code : typeof nestedError.code === 'string' ? nestedError.code : null
    const message = typeof payload.message_ar === 'string' ? payload.message_ar : typeof nestedError.message_ar === 'string' ? nestedError.message_ar : null
    refusal = { status: error.status, code, message }
  }

  const refusalPanel = page.getByTestId('p2-classification-incomplete-refusal')
  await refusalPanel.waitFor({ state: 'visible', timeout: config.timeoutMs })
  const refusalText = await refusalPanel.innerText()
  const selectedMonth = await page.getByTestId('p2-month').inputValue()
  const selectedPeriod = await page.getByTestId('p2-period').inputValue()
  const selectedStage = await page.getByTestId('p2-version-kind').inputValue()
  const emptyRuns = page.getByText('لا توجد تشغيلات', { exact: true })
  const emptyRunsVisible = await emptyRuns.isVisible().catch(() => false)
  pageChecks = {
    refusalCalloutVisible: true,
    refusalCount160Visible: /160/.test(refusalText),
    julySelected: selectedMonth === '2026-07' && selectedPeriod.endsWith('|2026-07'),
    auditSelected: selectedStage === 'audit',
    zeroRunsVisible: emptyRunsVisible,
  }
  assert.equal(pageChecks.refusalCount160Visible, true, 'The visible refusal must retain the 160-day count.')
  assert.equal(pageChecks.julySelected, true, 'The selected P-2 period must remain July 2026.')
  assert.equal(pageChecks.auditSelected, true, 'The attempted version kind must remain audit.')
  assert.equal(pageChecks.zeroRunsVisible, true, 'P-2 must show its empty payroll-runs list.')

  // Forensic crop exception: capture a new native Playwright viewport clip to omit
  // the global account header and sidebar card. The original screenshots remain untouched.
  await page.screenshot({
    path: path.join(runDir, screenshot),
    clip: { x: 0, y: 65, width: 1190, height: 720 },
    animations: 'disabled',
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  actionsUsed: ['p2.selectPeriod', 'p2.runPayroll'],
  result: refusal ? { outcome: 'refused-before-run-creation', status: refusal.status, code: refusal.code, refusalMessageArabic: refusal.message } : null,
  pageChecks,
  screenshot,
  forensicCrop: {
    method: 'native Playwright viewport screenshot clip',
    clip: { x: 0, y: 65, width: 1190, height: 720 },
    rationale: 'Excludes the global account header and sidebar identity card while preserving the refusal callout, selected July period, and empty payroll-runs list.',
    originalsAltered: false,
  },
  capturedAt: new Date().toISOString(),
}
assert.equal(output.result?.status, 409, 'Expected HTTP 409 classification refusal.')
writeFileSync(path.join(runDir, 'data/gx-b1-p2-masked-refusal-screenshot.json'), `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
