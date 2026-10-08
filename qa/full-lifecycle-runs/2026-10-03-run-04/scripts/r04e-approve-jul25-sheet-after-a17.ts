import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { c1, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('July 25 approval refuses a non-R04c database.')
const date = '2026-07-25'
const key = { date, site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }
const evidencePath = `${config.runDir}/data/r04e-jul25-post-a17-approval-chain.json`
const actions: Array<Record<string, unknown>> = []
let stoppedAt: string | null = null

async function actAs(userId: string, body: (page: Awaited<ReturnType<typeof loginAs>>) => Promise<unknown>, external = false) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId })
  try {
    const page = await loginAs(context, userId, config, external ? 'external' : undefined)
    return await body(page)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

try {
  const roleRaw = readonlyQuery(
    `SELECT json_build_object('projectManager',(SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id JOIN client c ON c.id=ac.scope_ref WHERE ac.scope_kind='client' AND c.code='CL-02' AND ac.valid_to IS NULL AND r.code='project_manager' ORDER BY ast.sequence LIMIT 1))`,
    { name: 'r04e-jul25-project-manager-label', config },
  ).result.trim()
  const role = (JSON.parse(roleRaw) as { projectManager: string }).projectManager
  if (!role) throw new Error('No project-manager station was found in the active Phosphate chain.')

  const t2Result = await actAs('U-112', async (page) => {
    const prepared = await t2.materialiseDailySheetFromT2(page, key, { config })
    const sent = await t2.signAndSend(page, { ...key, route: [role] }, { config, evidence: 'shot', evidenceKey: 'R04E-T2-jul25-resent-after-a17' })
    return { prepared, sent }
  })
  actions.push({ actor: 'U-112/site_supervisor', stage: 'T-2', result: t2Result })
  await writeFile(evidencePath, `${JSON.stringify({ database: config.expectedDb, date, actions, stoppedAt }, null, 2)}\n`, { mode: 0o600 })

  const t16Result = await actAs('U-140', async (page) => t16.approve(page, {
    date, department: key.department, client: 'شركة مناجم الفوسفات الأردنية', site: key.site, route: 'final',
  }, { config, evidence: 'shot', evidenceKey: 'R04E-T16-jul25-reapproved-after-a17' }))
  actions.push({ actor: 'U-140/project_manager', stage: 'T-16', result: t16Result })
  await writeFile(evidencePath, `${JSON.stringify({ database: config.expectedDb, date, actions, stoppedAt }, null, 2)}\n`, { mode: 0o600 })

  const c1Result = await actAs('U-171', async (page) => c1.approveSheet(page, {
    date, department: key.department, route: 'final',
  }, { config, evidence: 'shot', evidenceKey: 'R04E-C1-jul25-recompleted-after-a17' }), true)
  actions.push({ actor: 'U-171/external_client_rep', stage: 'C-1', result: c1Result })
  await writeFile(evidencePath, `${JSON.stringify({ database: config.expectedDb, date, actions, stoppedAt }, null, 2)}\n`, { mode: 0o600 })
} catch (error) {
  stoppedAt = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
} finally {
  const approvalRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'rows',COALESCE(json_agg(json_build_object('attendanceRecordId',attendance_record_id,'date',entry_date,'dailySheetId',daily_sheet_id,'instanceState',instance_state,'currentStationId',current_station_id,'fingerprintPresent',approved_fingerprint IS NOT NULL,'structuralReason',structural_reason) ORDER BY attendance_record_id),'[]'::json))::text FROM attendance_day_approval WHERE entry_date=DATE '2026-07-25' AND job_no IN ('88161','88162','88163','88164')`,
    { name: 'r04e-jul25-post-a17-approval-chain-readback', config },
  ).result.trim()
  const readback = JSON.parse(approvalRaw)
  const evidence = { database: config.expectedDb, date, actions, stoppedAt, workflowReadback: readback }
  await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
}
