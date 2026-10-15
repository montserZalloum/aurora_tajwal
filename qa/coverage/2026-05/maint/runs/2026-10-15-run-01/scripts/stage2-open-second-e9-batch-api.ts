import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const actor = 'QA-MAINT05-HR'
const label = 'MAINT05-MAY26-SICK-OPENING'
const asOf = '2026-05-01'
const source = 'customer'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'E9-SECOND-BATCH requires the guarded Maint 3640/4813 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const readBatches = (name: string) => JSON.parse(readonlyQuery(`
  SELECT json_build_object('currentDatabase',current_database(),'batches',coalesce((SELECT json_agg(json_build_object(
    'id',id,'label',label_ar,'status',status,'asOf',as_of_date::text,'source',control_source,'openedBy',opened_by
  ) ORDER BY opened_at) FROM opening_balance_batch),'[]'::json))::text
`, { name, config }).result.trim()) as {
  currentDatabase: string
  batches: Array<{ id: string; label: string; status: string; asOf: string; source: string; openedBy: string }>
}
const before = readBatches('maint05-stage2-e9-second-batch-before')
if (before.currentDatabase !== database) throw new HarnessError('DATABASE', `E9-SECOND-BATCH connected to ${before.currentDatabase}.`)
if (before.batches.length !== 1 || before.batches[0]?.status !== 'posted' || before.batches[0]?.label !== 'MAINT05-MAY26-OPENING-ADV') {
  throw new HarnessError('DATABASE', `E9-SECOND-BATCH expected the one previously posted advances batch; got ${JSON.stringify(before.batches)}.`)
}
if (before.batches.some((batch) => batch.label === label)) {
  throw new HarnessError('DATABASE', `E9-SECOND-BATCH refuses a duplicate label already present: ${label}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let response: { status: number; body: unknown; idempotencyKey: string }
try {
  const page = await loginAs(context, actor, config)
  const idempotencyKey = `maint05-e9-second-${randomUUID()}`
  const result = await page.evaluate(async ({ label, asOf, source, idempotencyKey }) => {
    const res = await fetch('/api/opening-balances/batches', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ as_of_date: asOf, label_ar: label, control_source: source }),
    })
    const text = await res.text()
    let body: unknown = text
    try { body = text ? JSON.parse(text) : null } catch { /* retain refusal text */ }
    return { status: res.status, body }
  }, { label, asOf, source, idempotencyKey })
  response = { ...result, idempotencyKey }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readBatches('maint05-stage2-e9-second-batch-after')
const successfulId = (response.body && typeof response.body === 'object' && 'id' in response.body)
  ? String((response.body as { id: unknown }).id)
  : null
if (response.status >= 200 && response.status < 300) {
  if (!successfulId || after.batches.length !== 2 || !after.batches.some((batch) => batch.id === successfulId && batch.label === label && batch.status === 'open' && batch.openedBy)) {
    throw new HarnessError('DATABASE', `E9-SECOND-BATCH returned success without the expected row: ${JSON.stringify({ response, after })}.`)
  }
} else if (after.batches.length !== before.batches.length || after.batches.some((batch) => batch.label === label)) {
  throw new HarnessError('DATABASE', `E9-SECOND-BATCH returned a refusal but changed the batch list: ${JSON.stringify({ response, after })}.`)
}

const result = {
  database,
  actor: `${actor} / scoped HR owning role`,
  workaround: 'WORKAROUND E9-SECOND-BATCH',
  endpoint: 'POST /api/opening-balances/batches (same endpoint used by E-9 form)',
  uiPathAttempt: {
    url: 'http://localhost:4813/employee/opening-balances with no batch query parameter',
    result: 'No open form: E-9 auto-selected the only non-void batch, already posted; selector has no empty/new option.',
    evidence: 'data/stage2-e9-current-workbench.json; screenshots/stage2-e9-maint05-current-workbench.png',
  },
  payload: { as_of_date: asOf, label_ar: label, control_source: source },
  idempotencyKey: response.idempotencyKey,
  status: response.status,
  body: response.body,
  before,
  after,
  createdBatchId: successfulId,
}
const output = path.join(config.runDir, 'data/stage2-e9-second-batch-api.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`E9-SECOND-BATCH ${JSON.stringify({ database, actor, status: response.status, createdBatchId: successfulId, batchesAfter: after.batches.length })}\n`)
