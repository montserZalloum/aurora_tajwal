import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { b2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO invoice issue requires the guarded r2b DB and 3560/4733 stack.')
}
const before = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id', i.id, 'status', i.status, 'number', i.number)), '[]'::json)::text
    FROM invoice i JOIN commercial_contract cc ON cc.id=i.commercial_contract_id
   WHERE cc.code='AMCO-2026-07' AND trim(i.period::text)='2026-07'
`, { name: 'amco-r2b-invoice-before-issue', config }).result.trim()) as Array<Record<string, unknown>>
if (before.length) throw new Error(`Refusing duplicate AMCO July invoice issue; existing invoices=${JSON.stringify(before)}`)
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
  throw new Error('AMCO B-2 invoice app proxy is not connected to the guarded API.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const result = await b2.issueInvoice(page, { contract: 'AMCO-2026-07', period: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'amco-b2-july-invoice-issued-r2b',
  })
  const output = {
    database: config.expectedDb,
    actor: 'U-140',
    role: 'project_manager (owns billing.invoice.issue)',
    earlier_role_probe: 'U-104 billing.invoice.issue control disabled; no invoice was created.',
    contract: 'AMCO-2026-07',
    period: '2026-07',
    action: 'B-2 issueInvoice (creates draft then issues on confirmation)',
    issue_requires_additional_client_fields: false,
    issue_request_client_fields: [],
    existing_invoices_before: before,
    ...result,
  }
  const outputPath = path.join(config.runDir, 'data', 'invoice-issue-r2b.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
