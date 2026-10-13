import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO r2 P-2 inspection requires the guarded redo DB and 3560/4733 stack.')
}
const departments = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id', id, 'code', code, 'name', name_ar) ORDER BY code), '[]'::json)::text
    FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-r2-p2-inspection-departments', config }).result.trim()) as Array<{ id: string; code: string; name: string }>

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const periodResponses: Array<{ url: string; status: number; body?: unknown }> = []
  page.on('response', async response => {
    if (!response.url().includes('/payroll/periods?')) return
    let body: unknown
    try { body = await response.json() } catch { body = await response.text().catch(() => undefined) }
    periodResponses.push({ url: response.url(), status: response.status(), body })
  })
  let selected: Record<string, unknown> | null = null
  let actionError: Record<string, unknown> | null = null
  try {
    selected = await p2.selectPeriod(page, { month: '2026-07', scope: departments[0]!.id }, {
      config, evidence: 'shot', evidenceKey: 'amco-p2-july-period-inspection-r2',
    })
  } catch (error) {
    actionError = {
      name: error instanceof Error ? error.name : 'UnknownError',
      kind: (error as { kind?: string }).kind,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  const output = { database: config.expectedDb, actor: 'U-104', departments, selected, actionError, periodResponses }
  const outputPath = path.join(config.runDir, 'data', 'p2-period-inspection-r2.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
