import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2, t6 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig(); assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
if (!mode || !config.expectedDb.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) throw new HarnessError('CONFIGURATION', 'G-60 approval read requires an imported Phosphate pair clone.')
const scopeRaw = readonlyQuery("SELECT json_build_object('department',d.name_ar,'site',s.name_ar)::text FROM department d JOIN site s ON s.id=d.site_id WHERE d.name_ar='الفوسفات' LIMIT 1", { name: `delta2-g60-approval-scope-${mode}`, config })
const scope = JSON.parse(scopeRaw.result.trim()) as { department: string; site: string }
const dates = ['2026-07-15','2026-07-22','2026-07-27','2026-07-31']
const browser = await launchBrowser(config)
const sheets: Array<Record<string, unknown>> = []
let devicePair: Record<string, unknown> | null = null
try {
  const prepContext = await createContext(browser, { config, userId: 'U-121' })
  try {
    const prep = await loginAs(prepContext, 'U-121', config)
    for (const date of dates) {
      const approval = await t2.readApprovalStrip(prep, { date, ...scope }, { config })
      const readiness = await t2.readDailySheetReadiness(prep, { date, ...scope, allowEmpty: true }, { config })
      sheets.push({ date, approval, readiness: { ready: readiness.ready, blockerCount: readiness.blockers.length, blockerKinds: [...new Set(readiness.blockers.map(row => row.kind))].sort(), signDisabled: readiness.signDisabled } })
    }
  } finally { await closeContext(prepContext) }
  const inspectorContext = await createContext(browser, { config, userId: 'U-140' })
  try {
    const inspector = await loginAs(inspectorContext, 'U-140', config)
    const probe = await t6.readPunchesForPersonDay(inspector, { alias: '90000', date: '2026-07-26' }, { config })
    const pairs = probe.pairs as Array<{ crosses_midnight?: boolean; duration_seconds?: number; entry_date?: string }>
    devicePair = { rowCount: (probe.rows as unknown[]).length, pairCount: pairs.length, crossesMidnight: pairs[0]?.crosses_midnight ?? false,
      durationSeconds: pairs[0]?.duration_seconds ?? null, entryDate: pairs[0]?.entry_date ?? null }
  } finally { await closeContext(inspectorContext) }
} finally { await browser.close() }
const output = { gap: 'G-60', mode, database: config.expectedDb, sheets, e04DeviceAttendance: devicePair }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-approval-read-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 }); writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, sheets: sheets.map(row => ({ date: row.date, status: (row.approval as Record<string, unknown>).status, readiness: row.readiness })), e04DeviceAttendance: devicePair })}\n`)
