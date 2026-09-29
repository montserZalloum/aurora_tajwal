import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = resolve(import.meta.dirname, '../../../..')
const MIGRATION_ID = '01M3PG4Q6Q7C4DKEC9WVE2EYZK'

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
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

function statusCounts(rows: Array<Record<string, unknown>>) {
  return rows.reduce<Record<string, number>>((counts, row) => {
    const status = String(row.status)
    counts[status] = (counts[status] ?? 0) + 1
    return counts
  }, {})
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const context = await createContext(browser, { config: cfg, userId: 'U-152' })
  try {
    const page = await context.newPage()
    await loginAs(context, 'U-152', cfg)
    const evidence = await step(page, {
      name: 'P8-T18 item 5 R-16 second-hand migration approval', actor: 'U-152 permitted second verifier', screen: 'E-9',
      action: 'Approve the already-created fixture migration through POST /api/overrides/migrate/{migration_id}/approve as a distinct user.',
      expected: 'A second user with audit.override.approve applies all 40 rows and the migrated read returns one migration_id with six unexplained rows.',
    }, async () => {
      const before = await request(page, 'GET', '/api/overrides?migrated=true&limit=50&page=1')
      const beforeBody = before.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
      const beforeRows = beforeBody.rows ?? []
      const approval = await request(page, 'POST', `/api/overrides/migrate/${MIGRATION_ID}/approve`, {
        reason: 'اعتماد مستقل لسجل التجاوزات الاصطناعي بعد مراجعة سجل المصدر.',
      })
      if (approval.status !== 200) throw new Error(`Second-person approval returned ${approval.status}: ${JSON.stringify(approval.body)}`)
      const after = await request(page, 'GET', '/api/overrides?migrated=true&limit=50&page=1')
      const afterBody = after.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
      const afterRows = afterBody.rows ?? []
      const migrationIds = [...new Set(afterRows.map((row) => row.migration_id))]
      const unexplainedRows = afterRows.filter((row) => row.reason_code === 'MIG-UNEXPLAINED')
      const result = {
        before: { status: before.status, total_row_count: beforeBody.total_row_count, statuses: statusCounts(beforeRows) },
        approval,
        after: {
          status: after.status,
          total_row_count: afterBody.total_row_count,
          page_row_count: afterRows.length,
          statuses: statusCounts(afterRows),
          migrationIds,
          unexplained: unexplainedRows.length,
          unexplainedRows: unexplainedRows.map((row) => ({ id: row.id, migration_id: row.migration_id, source_ref: row.source_ref, reason_code: row.reason_code, status: row.status, subject_ref: row.subject_ref })),
        },
      }
      if (before.status !== 200 || beforeRows.length !== 40 || statusCounts(beforeRows).proposed !== 40) throw new Error(`Pre-approval API view unexpected: ${JSON.stringify(result.before)}`)
      if (after.status !== 200 || afterBody.total_row_count !== 40 || afterRows.length !== 40 || statusCounts(afterRows).applied !== 40 || migrationIds.length !== 1 || unexplainedRows.length !== 6) {
        throw new Error(`Post-approval API view unexpected: ${JSON.stringify(result.after)}`)
      }
      return result
    }, cfg)
    await writeFile(join(RUN_DIR, 'evidence', 'item-5-approval-api.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(evidence, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
