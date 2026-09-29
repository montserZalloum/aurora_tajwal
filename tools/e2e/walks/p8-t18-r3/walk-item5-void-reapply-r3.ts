import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const TARGET_JOB_NUMBER = '81179'
const TARGET_NAME = 'سليمان سعيد السرحان'
const TARGET_PERSON_ID = 'fa4252de82dbb76d9e862ca0b4'
const REAPPLY_SOURCE_REF = 'SYNTHETIC/verification-scripts/05/explained-replacement/81179!walkR3'

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

async function request(page: import('playwright-core').Page, method: 'GET' | 'POST', path: string, body?: unknown) {
  return page.evaluate(async ({ method, path, body }) => {
    const response = await fetch(path, {
      method,
      credentials: 'include',
      ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, { method, path, body })
}

async function openMigratedPanel(page: import('playwright-core').Page, cfg: ReturnType<typeof config>) {
  await gotoScreen(page, 'E-9', { panel: 'migrated-overrides' }, { config: cfg })
  await page.locator('section[data-testid="e9-migrated-overrides"]').waitFor({ state: 'visible' })
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const result: Record<string, unknown> = { target: { job_number: TARGET_JOB_NUMBER, person_id: TARGET_PERSON_ID, name_ar: TARGET_NAME } }
  let replacementMigrationId = ''
  let replacementOverrideId = ''
  try {
    const proposerContext = await createContext(browser, { config: cfg, userId: 'U-104' })
    try {
      const page = await proposerContext.newPage()
      page.setDefaultTimeout(10_000)
      await loginAs(proposerContext, 'U-104', cfg)

      result.before = await step(page, {
        name: 'P8-T18 item 5 RP-3 open unexplained subject in E-9', actor: 'U-104 payroll accountant', screen: 'RP-3',
        action: 'Open the first migrated unexplained chase row and inspect its E-9 migrated-override panel, including the seeded person mapping.',
        expected: 'RP-3 shows five remaining unexplained rows; the row opens E-9 and its source employee is on the mapped current monthly contract.',
      }, async () => {
        await gotoScreen(page, 'RP-3', {}, { config: cfg })
        await page.getByTestId('rp3-filter-reason').selectOption('NONE')
        await page.getByTestId('rp3-chase-count').waitFor({ state: 'visible' })
        await page.waitForTimeout(300)
        const ledgerBefore = await request(page, 'GET', '/api/reports/exceptions-ledger')
        const chaseBefore = await request(page, 'GET', '/api/reports/exceptions-ledger?unexplained=true')
        const chase = page.getByTestId('rp3-chase-row')
        const chaseRows = await chase.allInnerTexts()
        const count = await page.getByTestId('rp3-chase-count').innerText()
        const ledgerEditControls = await page.getByTestId('rp3-ledger-row').locator('input,textarea,select,button,[contenteditable="true"]').count()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-before-void-reapply.png'), fullPage: true })
        if (!chaseRows.some((row) => row.includes(TARGET_NAME))) throw new Error(`Target mapped person ${TARGET_NAME} is not in the five-row chase list.`)
        const selected = chase.filter({ hasText: TARGET_NAME }).first()
        const selectedText = await selected.innerText()
        await selected.getByRole('link').click()
        await page.waitForURL(/employee\/opening-balances\?panel=migrated-overrides/)
        await openMigratedPanel(page, cfg)
        const panelRowsPage1 = await page.getByTestId('e9-override-row').allInnerTexts()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-e9-panel-page1.png'), fullPage: true })
        const data = {
          count,
          chaseRows,
          selectedText,
          url: page.url(),
          panelRowsPage1,
          ledgerBefore,
          chaseBefore,
          ledgerEditControls,
        }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-before-void-reapply.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        return data
      }, cfg)

      result.void = await step(page, {
        name: 'P8-T18 item 5 void the unexplained migrated override in E-9', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Find the mapped unexplained row in «تجاوزات مرحّلة», void it through the UI, select its Arabic migration reason and record the reason note.',
        expected: 'The applied migrated override becomes void through the existing override void route and a reversal ledger row is written.',
      }, async () => {
        const pager = page.getByTestId('e9-override-pager')
        const next = pager.getByRole('button', { name: 'التالي' })
        let targetRow = page.getByTestId('e9-override-row').filter({ hasText: TARGET_NAME }).first()
        for (let attempt = 0; attempt < 3 && await targetRow.count() === 0; attempt += 1) {
          if (!(await next.isEnabled())) break
          await next.click()
          await page.waitForTimeout(250)
          targetRow = page.getByTestId('e9-override-row').filter({ hasText: TARGET_NAME }).first()
        }
        await targetRow.waitFor({ state: 'visible' })
        const beforeText = await targetRow.innerText()
        await targetRow.getByRole('button', { name: 'إبطال' }).click()
        const voidReason = page.locator('#e9-void-reason')
        await voidReason.waitFor({ state: 'visible' })
        await voidReason.selectOption({ label: 'تجاوز قائم بلا تفسير موثق' })
        await page.locator('#e9-void-note').fill('إبطال الصف الاصطناعي غير المفسر تمهيداً لإعادة ترحيله بسبب موثق في هذا المسار التجريبي.')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-void-dialog.png'), fullPage: true })
        const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/void'))
        await page.getByRole('button', { name: 'إبطال' }).last().click()
        const response = await responsePromise
        const body = await response.json().catch(() => null)
        if (!response.ok()) throw new Error(`Void action returned ${response.status()}: ${JSON.stringify(body)}`)
        await page.waitForTimeout(500)
        const migrated = await request(page, 'GET', '/api/overrides?migrated=true&limit=50&page=1')
        const ledger = await request(page, 'GET', '/api/reports/exceptions-ledger')
        const data = { beforeText, responseStatus: response.status(), responseBody: body, migrated, ledger }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-void-response.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-after-void-in-e9.png'), fullPage: true })
        return data
      }, cfg)

      result.reapply = await step(page, {
        name: 'P8-T18 item 5 reapply with a recorded reason from the E-9 migrated panel', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Use «ترحيل صف» in «تجاوزات مرحّلة» to re-migrate the same mapped employee as a documented MIG-SS-POT row.',
        expected: 'A new single-row migration is proposed with migration provenance and a non-unexplained reason; the old override remains void and immutable.',
      }, async () => {
        await page.getByRole('button', { name: 'ترحيل صف' }).click()
        const personSearch = page.getByTestId('person-picker-input')
        await personSearch.fill(TARGET_JOB_NUMBER)
        const personOption = page.getByTestId('person-picker-option').filter({ hasText: TARGET_JOB_NUMBER }).first()
        await personOption.waitFor({ state: 'visible' })
        await personOption.click()
        const kindSearch = page.getByTestId('e9-migrate-kind-input')
        await kindSearch.click()
        await kindSearch.fill('وعاء ضمان اجتماعي يدوي قائم')
        await page.getByTestId('e9-migrate-kind-option').filter({ hasText: 'وعاء ضمان اجتماعي يدوي قائم' }).click()
        await page.locator('#e9-migrate-computed').fill('1.2500')
        await page.locator('#e9-migrate-applied').fill('1.5000')
        await page.locator('#e9-migrate-source-ref').fill(REAPPLY_SOURCE_REF)
        await page.locator('#e9-migrate-reason').fill('إعادة ترحيل صف اختبار موثق كوعاء ضمان اجتماعي يدوي بعد إبطال علامة بلا تفسير.')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-reapply-dialog.png'), fullPage: true })
        const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/overrides/migrate')
        await page.getByRole('button', { name: 'ترحيل الصف' }).click()
        const response = await responsePromise
        const body = await response.json().catch(() => null) as { migration_id?: string; created?: number; unexplained?: number } | null
        if (!response.ok()) throw new Error(`Single-row re-migration returned ${response.status()}: ${JSON.stringify(body)}`)
        replacementMigrationId = body?.migration_id ?? ''
        if (!replacementMigrationId) throw new Error(`Single-row migration response had no migration_id: ${JSON.stringify(body)}`)
        await page.waitForTimeout(500)
        const migrated = await request(page, 'GET', '/api/overrides?migrated=true&limit=50&page=1')
        const ledger = await request(page, 'GET', '/api/reports/exceptions-ledger')
        const data = { responseStatus: response.status(), responseBody: body, migration_id: replacementMigrationId, migrated, ledger }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-reapply-proposal.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-reapply-proposed-in-e9.png'), fullPage: true })
        return data
      }, cfg)
    } finally { await closeContext(proposerContext) }

    if (!replacementMigrationId) throw new Error('The E-9 panel did not create a single-row replacement migration.')
    const verifierContext = await createContext(browser, { config: cfg, userId: 'U-152' })
    try {
      const page = await verifierContext.newPage()
      page.setDefaultTimeout(10_000)
      await loginAs(verifierContext, 'U-152', cfg)
      result.replacementApproval = await step(page, {
        name: 'P8-T18 item 5 approve the E-9 replacement with a second user', actor: 'U-152 permitted second verifier', screen: 'E-9',
        action: 'Open «تجاوزات مرحّلة» as U-152 and approve the one-row replacement migration proposed by U-104.',
        expected: 'A distinct permitted user approves the re-applied row; the migration remains separately traceable by migration_id.',
      }, async () => {
        await openMigratedPanel(page, cfg)
        const read = await request(page, 'GET', '/api/overrides?migrated=true&limit=100&page=1')
        const body = read.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
        const proposed = (body.rows ?? []).find((row) => row.migration_id === replacementMigrationId && row.status === 'proposed')
        if (!proposed) throw new Error(`U-152 did not see the replacement proposal. API status=${read.status}, rows=${body.rows?.length ?? 0}, total=${body.total_row_count}.`)
        replacementOverrideId = String(proposed.id)
        const pages = page.getByTestId('e9-override-pager')
        let row = page.locator(`tr[data-testid="e9-override-row"][data-row-key="${replacementOverrideId}"]`)
        for (let attempt = 0; attempt < 3 && await row.count() === 0; attempt += 1) {
          const next = pages.getByRole('button', { name: 'التالي' })
          if (!(await next.isEnabled())) break
          await next.click()
          await page.waitForTimeout(200)
        }
        await row.waitFor({ state: 'visible' })
        const rowTextBefore = await row.innerText()
        await row.getByRole('button', { name: 'اعتماد' }).click()
        const approveReason = page.locator('#e9-approve-reason')
        await approveReason.waitFor({ state: 'visible' })
        await approveReason.fill('اعتماد مستقل لإعادة ترحيل الصف بسبب موثق بعد مراجعة التغيير من المستخدم الآخر.')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-reapply-approval-dialog.png'), fullPage: true })
        const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/overrides/migrate/${replacementMigrationId}/approve`)
        await page.getByRole('button', { name: 'اعتماد' }).last().click()
        const response = await responsePromise
        const responseBody = await response.json().catch(() => null)
        if (!response.ok()) throw new Error(`Second-hand replacement approval returned ${response.status()}: ${JSON.stringify(responseBody)}`)
        await page.waitForTimeout(500)
        const updated = await request(page, 'GET', '/api/overrides?migrated=true&limit=100&page=1')
        const ledger = await request(page, 'GET', '/api/reports/exceptions-ledger')
        const data = { readStatus: read.status, totalBefore: body.total_row_count, rowTextBefore, responseStatus: response.status(), responseBody, updated, ledger }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-reapply-approval.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-reapply-approved-in-e9.png'), fullPage: true })
        return data
      }, cfg)
    } finally { await closeContext(verifierContext) }

    const finalContext = await createContext(browser, { config: cfg, userId: 'U-104' })
    try {
      const page = await finalContext.newPage()
      await loginAs(finalContext, 'U-104', cfg)
      result.after = await step(page, {
        name: 'P8-T18 item 5 RP-3 after void and explained re-application', actor: 'U-104 payroll accountant', screen: 'RP-3',
        action: 'Return to RP-3 and compare the unexplained chase list and full ledger row count with the captured pre-action values.',
        expected: 'The handled subject leaves the five-row chase list, the full ledger count rises by two, and nothing in the ledger is editable.',
      }, async () => {
        await gotoScreen(page, 'RP-3', {}, { config: cfg })
        await page.getByTestId('rp3-filter-reason').selectOption('ALL')
        await page.getByTestId('rp3-chase-count').waitFor({ state: 'visible' })
        await page.waitForTimeout(500)
        const unfiltered = await request(page, 'GET', '/api/reports/exceptions-ledger')
        const unexplained = await request(page, 'GET', '/api/reports/exceptions-ledger?unexplained=true')
        const migrated = await request(page, 'GET', '/api/overrides?migrated=true&limit=100&page=1')
        const chaseRows = await page.getByTestId('rp3-chase-row').allInnerTexts()
        const chaseCount = await page.getByTestId('rp3-chase-count').innerText()
        const fullText = await page.locator('body').innerText()
        const ledgerEditControls = await page.getByTestId('rp3-ledger-row').locator('input,textarea,select,button,[contenteditable="true"]').count()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-after-void-reapply.png'), fullPage: true })
        const baseline = JSON.parse(await readFile(join(RUN_DIR, 'evidence', 'item-5-before-void-reapply.json'), 'utf8')) as { ledgerBefore?: { body?: { total_row_count?: number; kpis?: Record<string, unknown> } } }
        const beforeCount = baseline.ledgerBefore?.body?.total_row_count ?? null
        const beforeKpis = baseline.ledgerBefore?.body?.kpis ?? {}
        const afterBody = unfiltered.body as { total_row_count?: number; kpis?: Record<string, unknown> }
        const unexplainedBody = unexplained.body as { total_row_count?: number }
        const migratedBody = migrated.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
        const replacementRows = (migratedBody.rows ?? []).filter((row) => row.migration_id === replacementMigrationId)
        const data = {
          unfiltered: { status: unfiltered.status, total_row_count: afterBody.total_row_count, before_row_count: beforeCount,
            delta: beforeCount === null || afterBody.total_row_count === undefined ? null : afterBody.total_row_count - beforeCount,
            before_kpis: beforeKpis, after_kpis: afterBody.kpis },
          unexplained: { status: unexplained.status, total_row_count: unexplainedBody.total_row_count },
          chaseCount,
          chaseRows,
          targetStillInChase: chaseRows.some((row) => row.includes(TARGET_NAME)),
          ledgerEditControls,
          migrated: { status: migrated.status, total_row_count: migratedBody.total_row_count,
            statusCounts: (migratedBody.rows ?? []).reduce<Record<string, number>>((acc, row) => { const key = String(row.status); acc[key] = (acc[key] ?? 0) + 1; return acc }, {}),
            replacementMigrationId, replacementOverrideId, replacementRows: replacementRows.map((row) => ({ id: row.id, migration_id: row.migration_id, status: row.status, reason_code_code: row.reason_code_code, source_ref: row.source_ref, subject_ref: row.subject_ref })) },
          fullText,
        }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-void-reapply-final.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-rp3-after-void-reapply.txt'), `${fullText}\n\nChase rows:\n${chaseRows.join('\n')}\n\nFull ledger count: ${afterBody.total_row_count}; delta: ${data.unfiltered.delta}\nUnexplained count: ${unexplainedBody.total_row_count}\nLedger edit controls: ${ledgerEditControls}\n`, { mode: 0o600 })
        return data
      }, cfg)
    } finally { await closeContext(finalContext) }

    await writeFile(join(RUN_DIR, 'evidence', 'item-5-void-reapply-workflow.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
