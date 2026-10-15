import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const actor = 'QA-MAINT05-HR'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-9 workbench readback requires the guarded 3640/4813 stack.')
}
const sql = readonlyQuery(`SELECT coalesce(json_agg(json_build_object(
  'id',id,'label',label_ar,'status',status,'asOf',as_of_date::text,'source',control_source
) ORDER BY opened_at),'[]'::json)::text FROM opening_balance_batch`, {
  name: 'maint05-stage2-e9-batches-before-leave-opening', config,
}).result.trim()
const batches = JSON.parse(sql) as Array<{ id: string; label: string; status: string; asOf: string; source: string }>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const workbench = await e9.readWorkbench(page, {}, {
    config, evidence: 'shot', evidenceKey: 'stage2-e9-maint05-current-workbench',
  })
  const result = {
    database,
    actor,
    batches,
    workbench,
    url: page.url(),
    canOpenBatch: workbench.canOpenBatch,
    selectedBatchStatus: batches.find((batch) => batch.status !== 'void')?.status ?? null,
    note: 'Read-only check after E-9 defaulted to the existing non-void batch; no new batch or plan was written.',
  }
  const output = path.join(config.runDir, 'data/stage2-e9-current-workbench.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`MAINT05 E-9 current workbench ${JSON.stringify({ database, batchCount: batches.length, selectedBatchStatus: result.selectedBatchStatus, canOpenBatch: result.canOpenBatch })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
