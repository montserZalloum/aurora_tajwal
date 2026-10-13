import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO work-package setup requires the guarded r2 DB and 3560/4733 stack.')
}
const contract = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',id,'code',code,'valid_from',valid_from::text)::text
    FROM commercial_contract WHERE code='AMCO-2026-07'
`, { name: 'amco-r2-work-package-contract-before', config }).result.trim()) as { id: string; code: string; valid_from: string }
const existing = readonlyQuery(`
  SELECT id FROM work_package WHERE name='AMCO Housekeeping July 2026 — QA billing package'
    AND commercial_contract_id='${contract.id}'
`, { name: 'amco-r2-work-package-existing-check', config }).result.trim()
if (existing) throw new Error('The run-scoped AMCO billing package already exists; inspect before creating another.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let actionResult: { status: number; body?: unknown }
try {
  const page = await loginAs(context, 'U-140', config)
  actionResult = await a3.createWorkPackage(page, {
    clientCode: 'AMCO',
    commercialContractCode: contract.code,
    commercialContractValidFrom: contract.valid_from,
    name: 'AMCO Housekeeping July 2026 — QA billing package',
    validFrom: '2026-07-01',
    validTo: '2026-08-01',
    status: 'active',
  }, { config, evidence: 'shot', evidenceKey: 'r2-a3-amco-work-package' })
  if (actionResult.status < 200 || actionResult.status >= 300) throw new Error(`A-3 createWorkPackage returned HTTP ${actionResult.status}.`)
} finally {
  await closeContext(context)
  await browser.close()
}
const readback = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',wp.id,'client_id',wp.client_id,'client_code',c.code,
    'commercial_contract_id',wp.commercial_contract_id,'commercial_contract_code',cc.code,
    'name',wp.name,'po_number',wp.po_number,'valid_from',wp.valid_from::text,'valid_to',wp.valid_to::text,'status',wp.status)::text
    FROM work_package wp JOIN client c ON c.id=wp.client_id
    LEFT JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
   WHERE wp.name='AMCO Housekeeping July 2026 — QA billing package'
`, { name: 'amco-r2-work-package-ui-readback', config }).result.trim()) as Record<string, unknown>
if (readback.client_code !== 'AMCO' || readback.commercial_contract_code !== 'AMCO-2026-07'
  || readback.valid_from !== '2026-07-01' || readback.valid_to !== '2026-08-01' || readback.status !== 'active') {
  throw new Error(`A-3 SQL read-back did not match the AMCO package setup: ${JSON.stringify(readback)}`)
}
const output = { actor: 'U-140/project_manager', action: '@tajwal/e2e/actions a3.createWorkPackage', decision: 'CONVENTION setup for the AMCO July billing scope; PO left blank because none was supplied', http_status: actionResult.status, response: actionResult.body ?? null, readback }
const file = path.join(config.runDir, 'data', 'work-package-r2.json')
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
