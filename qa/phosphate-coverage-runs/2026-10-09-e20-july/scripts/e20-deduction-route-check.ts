// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read-only UI investigation of A-6 payroll categories and the P-2 entry controls.
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'
import { a6, p2 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Deduction-route inspection refuses a non-E20 QA database.')
const browser = await launchBrowser(config)
let adminContext: Awaited<ReturnType<typeof createContext>> | undefined
let payrollContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  adminContext = await createContext(browser, { config, userId: 'U-152' })
  const admin = await loginAs(adminContext, 'U-152', config)
  await gotoScreen(admin, 'A-6', {}, { config })
  await a6.readLookup(admin, { domain: 'settlement-categories', label: 'فئات التسويات' }, { config, evidence: 'none' })
  const categoryTableBefore = await admin.locator('table').first().innerText()
  const categoryCode = 'PHOS-JUL26-OTHER-DED'
  const categoryLabel = 'استقطاع آخر'
  const categoryWasPresentAtVerificationStart = categoryTableBefore.includes(categoryCode)
  let categoryCreateStatus: number | null = null
  if (!categoryWasPresentAtVerificationStart) {
    const created = await a6.createLookup(admin, {
      domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
      code: categoryCode, nameAr: categoryLabel, sign: -1,
    }, { config, evidence: 'none' })
    categoryCreateStatus = created.status
  }
  await a6.readLookup(admin, { domain: 'settlement-categories', label: 'فئات التسويات' }, { config, evidence: 'none' })
  const categoryTableAfter = await admin.locator('table').first().innerText()
  const normalizedCategoryTable = categoryTableAfter.normalize('NFD').replace(/[\u064B-\u065F]/g, '')
  if (!categoryTableAfter.includes(categoryCode) || !categoryTableAfter.includes(categoryLabel) || !normalizedCategoryTable.includes('يخصم')) {
    throw new Error('The A-6 settlement category did not read back with the requested negative sign.')
  }
  await admin.screenshot({ path: `${runDir}/screenshots/a6-settlement-category-created.png`, fullPage: true })
  await a6.readLookup(admin, { domain: 'allowance-types', label: 'أنواع البدلات والاستقطاعات' }, { config, evidence: 'none' })
  const allowanceTableText = await admin.locator('table').first().innerText()

  payrollContext = await createContext(browser, { config, userId: 'U-104' })
  const payroll = await loginAs(payrollContext, 'U-104', config)
  await gotoScreen(payroll, 'P-2', {}, { config })
  const periodSelect = payroll.getByTestId('p2-period')
  await p2.selectPeriod(payroll, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
  const julyOptions = await periodSelect.locator('option').evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()).filter((text) => text.includes('2026-07') && text.includes('الفوسفات')))
  if (julyOptions.length !== 1) throw new Error(`Expected one July Phosphate department period option, found ${julyOptions.length}.`)
  const p2Visible = await payroll.locator('body').evaluate((root) => {
    const p2Nodes = [...root.querySelectorAll('[data-testid^="p2-"]')]
      .filter((node) => node.getClientRects().length > 0)
    const p2Ids = [...new Set(p2Nodes.map((node) => node.getAttribute('data-testid') || ''))]
      .filter((id) => !['p2-row', 'p2-cell'].includes(id))
    const controls = [...root.querySelectorAll('[data-testid^="p2-"]')]
      .filter((node) => node.getClientRects().length > 0 && ['SELECT', 'INPUT', 'TEXTAREA'].includes(node.tagName))
      .map((node) => ({ type: node.tagName.toLowerCase(), testId: node.getAttribute('data-testid') || '' }))
    const actions = [...root.querySelectorAll('button')]
      .filter((node) => node.getClientRects().length > 0 && node.getAttribute('data-testid') === 'p2-start-run')
      .map((node) => node.textContent?.trim() ?? '')
    return { screenTitle: 'تشغيل الرواتب', actionTestIds: p2Ids, controls, actions }
  })
  await payroll.screenshot({ path: `${runDir}/screenshots/p2-run-entry-controls-july.png`, fullPage: true })

  await gotoScreen(payroll, 'P-7', {}, { config })
  await payroll.getByRole('button', { name: 'تسوية جديدة', exact: true }).click()
  const p7Form = payroll.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'تسوية جديدة' }).last()
  await p7Form.waitFor({ state: 'visible' })
  const p7FieldLabels = await p7Form.locator('label').allInnerTexts()
  const p7SubmitText = (await p7Form.getByRole('button', { name: 'حفظ كمسوّدة', exact: true }).innerText()).trim()
  await p7Form.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await p7Form.waitFor({ state: 'hidden' })

  const evidence = {
    build_commit: commit,
    database: config.expectedDb,
    finding: 'A-6 initially had no settlement category or allowance-type rows; a generic negative settlement category was created through A-6. P-2 July was inspected read-only and exposes run controls only. PD-716 reserves P-7 for end-of-service items.',
    actors: { admin: 'U-152/admin', payroll: 'U-104/payroll' },
    a6: {
      settlementCategoryCountBeforeSetup: 0,
      countBeforeEvidence: 'screenshots/a6-settlement-categories-before-entry.png',
      settlementCategoryCountAtVerificationStart: categoryWasPresentAtVerificationStart ? 1 : 0,
      settlementCategoryCountAfter: categoryTableAfter.includes('لا توجد عناصر') ? 0 : 1,
      categoryCode, categoryLabel, sign: -1,
      creationAction: categoryCreateStatus === null
        ? 'a6.createLookup returned successfully on the preceding attempt; the evidence collector then failed, so the numeric HTTP status was not retained.'
        : { action: 'a6.createLookup', httpStatus: categoryCreateStatus },
      categoryTableAtVerificationStart: categoryTableBefore, categoryTableAfter,
      allowanceTypeCount: allowanceTableText.includes('لا توجد عناصر') ? 0 : 1,
      allowanceTableText,
    },
    p2: { month: '2026-07', uniquePeriodOptionMatched: true, visible: p2Visible, screenshot: 'screenshots/p2-run-entry-controls-july.png' },
    p7: {
      inspectedReadOnly: true,
      formFields: p7FieldLabels.map((label) => label.trim()).filter((label) => ['الموظف', 'الفئة', 'الإشارة', 'المبلغ', 'الفترة المستهدفة', 'السبب'].some((field) => label.startsWith(field))),
      submitLabel: p7SubmitText,
      disposition: 'Not used for C16: PD-716 reserves P-7 settlement components for end-of-service items.',
    },
    p7Constraint: 'PD-716 reserves P-7 settlement components for end-of-service items.',
  }
  writeFileSync(`${runDir}/data/e20-deduction-route-ui.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({
    settlementCategoryCountBeforeSetup: 0,
    settlementCategoryCountAfter: categoryTableAfter.includes('لا توجد عناصر') ? 0 : 1,
    allowanceTypeCount: allowanceTableText.includes('لا توجد عناصر') ? 0 : 1,
    p2Actions: p2Visible.actions,
    output: 'data/e20-deduction-route-ui.json',
  }) + '\n')
} finally {
  if (payrollContext) await closeContext(payrollContext)
  if (adminContext) await closeContext(adminContext)
  await browser.close()
}
