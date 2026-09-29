import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

async function get(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const context = await createContext(browser, { config: cfg, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', cfg)
    const result = await step(page, {
      name: 'P8-T18 item 5 final post-approval RP-3 read', actor: 'U-104 payroll accountant', screen: 'RP-3',
      action: 'Read the full exception ledger, the unexplained chase and migrated override statuses after the approved void and replacement.',
      expected: 'RP-3 chase contains four rows, ledger total increases from 42 to 44, and no ledger row is editable.',
    }, async () => {
      await gotoScreen(page, 'RP-3', {}, { config: cfg })
      await page.getByTestId('rp3-filter-reason').selectOption('الكل')
      await page.getByTestId('rp3-chase-count').waitFor({ state: 'visible' })
      await page.waitForTimeout(500)
      const fullLedger = await get(page, '/api/reports/exceptions-ledger?limit=100&page=1')
      const unexplained = await get(page, '/api/reports/exceptions-ledger?unexplained=true&limit=100&page=1')
      const migrated = await get(page, '/api/overrides?migrated=true&limit=100&page=1')
      const fullBody = fullLedger.body as { total_row_count?: number; kpis?: Record<string, unknown>; rows?: Array<Record<string, unknown>> }
      const chaseBody = unexplained.body as { total_row_count?: number; rows?: Array<Record<string, unknown>> }
      const migratedBody = migrated.body as { total_row_count?: number; rows?: Array<Record<string, unknown>> }
      const screenRows = await page.getByTestId('rp3-chase-row').allInnerTexts()
      const chaseText = await page.getByTestId('rp3-chase-count').innerText()
      const ledgerEditControls = await page.getByTestId('rp3-ledger-row').locator('input,textarea,select,button,[contenteditable="true"]').count()
      const before = JSON.parse(await (await import('node:fs/promises')).readFile(join(RUN_DIR, 'evidence', 'item-5-before-void-reapply.json'), 'utf8')) as { ledgerBefore?: { body?: { total_row_count?: number; kpis?: Record<string, unknown> } } }
      const beforeCount = before.ledgerBefore?.body?.total_row_count ?? null
      const beforeKpis = before.ledgerBefore?.body?.kpis ?? {}
      const fullText = await page.locator('body').innerText()
      const migratedRows = migratedBody.rows ?? []
      const statusCounts = migratedRows.reduce<Record<string, number>>((counts, row) => {
        const status = String(row.status)
        counts[status] = (counts[status] ?? 0) + 1
        return counts
      }, {})
      const targetEntries = (chaseBody.rows ?? []).filter((row) => row.person_name_ar === 'سليمان سعيد السرحان')
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-after-void-reapply.png'), fullPage: true })
      const evidence = {
        ledger: { status: fullLedger.status, before_total_row_count: beforeCount, after_total_row_count: fullBody.total_row_count,
          delta: beforeCount === null || fullBody.total_row_count === undefined ? null : fullBody.total_row_count - beforeCount,
          before_kpis: beforeKpis, after_kpis: fullBody.kpis,
          rows: (fullBody.rows ?? []).map((row) => ({ id: row.id, override_id: row.override_id, kind: row.kind, reason_code: row.reason_code, person_name_ar: row.person_name_ar })) },
        unexplained: { status: unexplained.status, total_row_count: chaseBody.total_row_count,
          kpis: chaseBody['kpis'], rows: (chaseBody.rows ?? []).map((row) => ({ id: row.id, override_id: row.override_id, kind: row.kind, reason_code: row.reason_code, person_name_ar: row.person_name_ar })) },
        targetEntries,
        migrated: { status: migrated.status, total_row_count: migratedBody.total_row_count, statusCounts,
          rows: migratedRows.map((row) => ({ id: row.id, migration_id: row.migration_id, status: row.status, reason_code_code: row.reason_code_code, subject_ref: row.subject_ref })) },
        ui: { chaseText, chaseRowCount: screenRows.length, chaseRows: screenRows, targetStillInChase: screenRows.some((row) => row.includes('سليمان سعيد السرحان')), ledgerEditControls, fullText },
      }
      await writeFile(join(RUN_DIR, 'evidence', 'item-5-void-reapply-final.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
      return evidence
    }, cfg)
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
