import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createContext, closeContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO P-2 period inspection requires the guarded working DB and 3560/4733 stack.')
}

const departmentRows = JSON.parse(readonlyQuery(`
  SELECT json_agg(json_build_object('id', d.id, 'code', d.code, 'name', d.name_ar) ORDER BY d.code)::text
    FROM department d WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-p2-period-departments', config }).result.trim()) as Array<{ id: string; code: string; name: string }>
if (departmentRows.length !== 3) throw new Error(`Expected 3 staffed departments, got ${departmentRows.length}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const scopes = []
  for (const [index, department] of departmentRows.entries()) {
    const selected = await p2.selectPeriod(page, { month: '2026-07', scope: department.id }, {
      config,
      evidence: index === 0 ? 'shot' : 'none',
      ...(index === 0 ? { evidenceKey: 'amco-p2-july-department-scope' } : {}),
    })
    scopes.push({ code: department.code, label: department.name, ...selected })
  }
  const output = { database: config.expectedDb, actor: 'U-104', period: '2026-07', run_count_before: 0, scopes }
  const outputPath = path.join(config.runDir, 'data', 'p2-period-scope-preflight.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
