import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t16, c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('July 25 post-A17 approval refuses a non-R04e database.')
const date = '2026-07-25'
const department = 'QA Phosphate R04 Operations'
const actions: Array<Record<string, unknown>> = []
async function actAs(userId: string, run: (page: Awaited<ReturnType<typeof loginAs>>) => Promise<unknown>, external = false) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId })
  try {
    const page = await loginAs(context, userId, config, external ? 'external' : undefined)
    return await run(page)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
let stoppedAt: string | null = null
try {
  const t16Result = await actAs('U-140', (page) => t16.approve(page, {
    date, department, client: 'شركة مناجم الفوسفات الأردنية', site: 'QA Phosphate R04 Site', route: 'final',
  }, { config, evidence: 'shot', evidenceKey: 'R04E-T16-jul25-reapproved-after-a17' }))
  actions.push({ actor: 'U-140/project_manager', stage: 'T-16', result: t16Result })
  await writeFile(`${config.runDir}/data/r04e-jul25-post-a17-approval-chain.json`, `${JSON.stringify({ database: config.expectedDb, date, actions, stoppedAt }, null, 2)}\n`, { mode: 0o600 })
  const c1Result = await actAs('U-171', (page) => c1.approveSheet(page, {
    date, department, route: 'final',
  }, { config, evidence: 'shot', evidenceKey: 'R04E-C1-jul25-recompleted-after-a17' }), true)
  actions.push({ actor: 'U-171/external_client_rep', stage: 'C-1', result: c1Result })
} catch (error) {
  stoppedAt = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
} finally {
  const raw = readonlyQuery(`SELECT json_build_object('database',current_database(),'rows',COALESCE(json_agg(json_build_object(
    'attendanceRecordId',attendance_record_id,'date',entry_date,'dailySheetId',daily_sheet_id,
    'instanceState',instance_state,'currentStationId',current_station_id,
    'fingerprintPresent',approved_fingerprint IS NOT NULL,'structuralReason',structural_reason
  ) ORDER BY attendance_record_id),'[]'::json))::text FROM attendance_day_approval
  WHERE entry_date=DATE '2026-07-25' AND job_no IN ('88161','88162','88163','88164')`, { name: 'r04e-jul25-post-a17-approval-readback', config }).result.trim()
  const workflowReadback = JSON.parse(raw)
  const output = { database: config.expectedDb, date, t2: 'U-112 sign/send committed; UI response matcher timed out, confirmed by approval-strip station readback', actions, stoppedAt, workflowReadback }
  await writeFile(`${config.runDir}/data/r04e-jul25-post-a17-approval-chain.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
}
