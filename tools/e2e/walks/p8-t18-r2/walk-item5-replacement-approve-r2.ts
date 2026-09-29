import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = resolve(import.meta.dirname, '../../../..')
const REPLACEMENT_MIGRATION_ID = '01M3PH3X280ES3SKRRQMQ1WBKK'
const REPLACEMENT_OVERRIDE_ID = '01M3PH3X28C8CBA3JTYCVJNHF5'
function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

async function api(page: import('playwright-core').Page, method: 'GET' | 'POST', path: string, body?: unknown) {
  return page.evaluate(async ({ method, path, body }) => {
    const response = await fetch(path, {
      method,
      credentials: 'include',
      ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, { method, path, body })
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const evidence: Record<string, unknown> = {}
  try {
    const verifier = await createContext(browser, { config: cfg, userId: 'U-152' })
    try {
      const page = await verifier.newPage()
      await loginAs(verifier, 'U-152', cfg)
      evidence.approval = await step(page, {
        name: 'P8-T18 item 5 approve the explained E-9 replacement as second verifier', actor: 'U-152 permitted second verifier', screen: 'E-9',
        action: 'Approve the single-row replacement migration created in «تجاوزات مرحّلة» by the distinct payroll accountant, using the ruled R-16 API route.',
        expected: 'The second user applies the replacement row; the original unexplained row remains void.',
      }, async () => {
        const before = await api(page, 'GET', '/api/overrides?migrated=true&limit=100&page=1')
        const beforeRows = (before.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
        const pending = beforeRows.find((row) => row.id === REPLACEMENT_OVERRIDE_ID)
        if (before.status !== 200 || pending?.status !== 'proposed' || pending?.migration_id !== REPLACEMENT_MIGRATION_ID) {
          throw new Error(`Replacement was not in the expected proposed state before approval: ${JSON.stringify({ status: before.status, pending })}`)
        }
        const response = await api(page, 'POST', `/api/overrides/migrate/${REPLACEMENT_MIGRATION_ID}/approve`, {
          reason: 'اعتماد مستقل لإعادة ترحيل الصف بسبب موثق بعد مراجعة التغيير من المستخدم الآخر.',
        })
        const data = { before: { status: before.status, pending }, response, migration_id: REPLACEMENT_MIGRATION_ID, override_id: REPLACEMENT_OVERRIDE_ID }
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-replacement-approval-api.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
        if (response.status !== 200) throw new Error(`Second-person replacement approval returned ${response.status}: ${JSON.stringify(response.body)}`)
        return data
      }, cfg)
    } finally { await closeContext(verifier) }
    await writeFile(join(RUN_DIR, 'evidence', 'item-5-replacement-approval-and-final.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(evidence, null, 2))
  } finally { await browser.close() }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
