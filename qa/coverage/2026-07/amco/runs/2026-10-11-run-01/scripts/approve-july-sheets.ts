import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Sheet = { department_code: string; date: string }
type ResultRow = Record<string, unknown>

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO July-sheet approval requires the guarded working DB and ports 3560/4733.')
}
const runDir = config.runDir
const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!originalPassword) throw new Error('The QA seeded-account password is unavailable.')
const externalPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? `${originalPassword}-AMCO`
const departmentRaw = readonlyQuery(`
  SELECT COALESCE(json_object_agg(code, name_ar), '{}'::json)
    FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-sheet-department-labels', config }).result.trim()
const departmentNames = JSON.parse(departmentRaw) as Record<string, string>
const siteName = readonlyQuery(`SELECT name_ar FROM site WHERE code='AMCO-HK-SITE'`, { name: 'amco-sheet-site-label', config }).result.trim()
const clientName = readonlyQuery(`SELECT name_ar FROM client WHERE code='AMCO'`, { name: 'amco-sheet-client-label', config }).result.trim()
const sheetsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('department_code',d.code,'date',ar.entry_date)
           ORDER BY d.code,ar.entry_date),'[]'::json)
    FROM (SELECT DISTINCT department_id, entry_date FROM attendance_record
           WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
             AND entry_date>=DATE '2026-07-01' AND entry_date<DATE '2026-08-01') attended
    JOIN department d ON d.id=attended.department_id
    JOIN attendance_record ar ON ar.department_id=attended.department_id AND ar.entry_date=attended.entry_date
`, { name: 'amco-sheet-date-department-list', config }).result.trim()
const allRows = JSON.parse(sheetsRaw) as Sheet[]
const sheets = [...new Map(allRows.map(row => [`${row.department_code}|${String(row.date).slice(0, 10)}`, { ...row, date: String(row.date).slice(0, 10) }])).values()]
  .filter(row => ['AMCO-D-EXP', 'AMCO-D-HK', 'AMCO-D-SV'].includes(row.department_code))
  .sort((a, b) => a.date.localeCompare(b.date) || a.department_code.localeCompare(b.department_code))
if (sheets.length !== 87) throw new Error(`Expected 87 July sheets with imported attendance, found ${sheets.length}.`)
if (!siteName || !clientName || ['AMCO-D-EXP', 'AMCO-D-HK', 'AMCO-D-SV'].some(code => !departmentNames[code])) {
  throw new Error('AMCO July-sheet approval could not resolve the stage-1 client/site/departments.')
}
const output: ResultRow[] = []
const completedBeforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',ds.sheet_date,'department_code',d.code,'instance_state',ai.state,
    'action_count',acts.action_count,'client_action_count',acts.client_action_count,
    'client_action_by',acts.client_action_by,'current_station_kind',current_station.station_kind)
    ORDER BY ds.sheet_date,d.code),'[]'::json)
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    LEFT JOIN approval_station current_station ON current_station.id=ai.current_station_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS action_count,
        count(*) FILTER (WHERE station.station_kind='client_rep')::int AS client_action_count,
        max(actor.login) FILTER (WHERE station.station_kind='client_rep') AS client_action_by
        FROM approval_action action
        JOIN approval_station station ON station.id=action.station_id
        JOIN user_account actor ON actor.id=action.actor_id
       WHERE action.subject_kind='daily_sheet' AND action.subject_ref=ds.id
    ) acts ON true
   WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
     AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-july-sheet-prior-chain-state', config }).result.trim()
const completedBeforeRows = JSON.parse(completedBeforeRaw) as Array<Record<string, unknown>>
const completedBefore = new Set(completedBeforeRows.filter(row => row.instance_state === 'completed'
  && Number(row.action_count) === 4 && Number(row.client_action_count) === 1 && row.client_action_by === 'qa-amco-july-client-rep')
  .map(row => `${String(row.department_code)}|${String(row.date).slice(0, 10)}`))
const clientPendingBefore = new Set(completedBeforeRows.filter(row => row.instance_state === 'at_station'
  && row.current_station_kind === 'client_rep' && Number(row.action_count) === 3 && Number(row.client_action_count) === 0)
  .map(row => `${String(row.department_code)}|${String(row.date).slice(0, 10)}`))
for (const key of completedBefore) output.push({ date: key.split('|')[1], departmentCode: key.split('|')[0], status: 'approved', priorChainReadback: '4 approval_action rows including external client_rep; approval_instance.state=completed' })
function save() {
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/daily-sheets-july.json'), `${JSON.stringify({ clientCode: 'AMCO', siteCode: 'AMCO-HK-SITE', sheetCount: sheets.length, approvalChain: ['U-121', 'U-112', 'U-133', 'qa-amco-july-client-rep'], sheets: output }, null, 2)}\n`, { mode: 0o600 })
}
function classify(error: unknown): string {
  if (error instanceof HarnessError) return 'harness'
  if (error instanceof ProductError) return 'product'
  return 'uncertain'
}
function shortError(error: unknown): Record<string, unknown> {
  return {
    class: classify(error),
    kind: error instanceof Error && 'kind' in error ? String((error as { kind: unknown }).kind) : error instanceof Error ? error.name : 'UnknownError',
    message: error instanceof Error ? error.message : String(error),
    status: error instanceof Error && 'status' in error ? (error as { status: unknown }).status : null,
  }
}

const browser = await launchBrowser(config)
const actorIds = ['U-121', 'U-112', 'U-133', 'qa-amco-july-client-rep']
const contexts = await Promise.all(actorIds.map(userId => createContext(browser, { config, userId })))
const pages: Awaited<ReturnType<typeof loginAs>>[] = []
let firstBlocker: ResultRow | null = null
try {
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = index === 3 ? externalPassword : originalPassword
    pages.push(await loginAs(contexts[index]!, actorIds[index]!, config, index === 3 ? 'external' : 'staff'))
  }
  process.env.SEED_DEFAULT_PASSWORD = originalPassword

  for (const [index, sheet] of sheets.entries()) {
    const sheetKey = `${sheet.department_code}|${sheet.date}`
    if (completedBefore.has(sheetKey)) continue
    const department = departmentNames[sheet.department_code]!
    const key = { date: sheet.date, site: siteName, department, departmentCode: sheet.department_code }
    const approvalKey = { date: sheet.date, site: siteName, department, client: clientName }
    const row: ResultRow = { date: sheet.date, departmentCode: sheet.department_code, department, stages: {} }
    output.push(row)
    const evidenceKey = output.filter(item => item.status === 'approved').length === completedBefore.size
      ? 'stage2-july-sheet-first-pending'
      : null
    try {
      if (clientPendingBefore.has(sheetKey)) {
        ;(row.stages as ResultRow).priorChainActionCount = 3
        const clientApproval = await c1.approveSheet(pages[3]!, { date: sheet.date, department, route: 'final' }, {
          config,
          ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey: `${evidenceKey}-client-approved` } : {}),
        })
        if (clientApproval.status < 200 || clientApproval.status >= 300) throw new Error(`Client final approval returned HTTP ${clientApproval.status}.`)
        ;(row.stages as ResultRow).clientRepresentative = clientApproval.status
        row.status = 'approved'
        save()
        continue
      }
      const materialised = await t2.materialiseDailySheetFromT2(pages[0]!, key, {
        config,
        ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey: `${evidenceKey}-materialised` } : {}),
      })
      ;(row.stages as ResultRow).materialise = materialised.status
      const readiness = await t2.readDailySheetReadiness(pages[0]!, key, {
        config,
        ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey: `${evidenceKey}-readiness` } : {}),
      })
      ;(row.stages as ResultRow).readiness = { ready: readiness.ready, blockerCount: readiness.blockers.length, blockers: readiness.blockers }
      if (!readiness.ready) {
        row.status = 'blocked_before_sign'
        row.class = 'uncertain'
        row.blockReason = 'T-2 readiness returned one or more blockers; no signature was submitted for this sheet.'
        firstBlocker = row
        save()
        break
      }
      const signed = await t2.signAndSend(pages[0]!, { ...key, route: ['رئيس القسم'] }, {
        config,
        ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey: `${evidenceKey}-signed` } : {}),
      })
      if (signed.status < 200 || signed.status >= 300) throw new Error(`T-2 sign/send returned HTTP ${signed.status}.`)
      ;(row.stages as ResultRow).preparerSign = signed.status
      const departmentApproval = await t16.approve(pages[1]!, { ...approvalKey, route: ['الموارد البشرية'] }, { config })
      if (departmentApproval.status < 200 || departmentApproval.status >= 300) throw new Error(`Department-head approval returned HTTP ${departmentApproval.status}.`)
      ;(row.stages as ResultRow).departmentHead = departmentApproval.status
      const hrApproval = await t16.approve(pages[2]!, { ...approvalKey, route: ['ممثل العميل'] }, { config })
      if (hrApproval.status < 200 || hrApproval.status >= 300) throw new Error(`HR approval returned HTTP ${hrApproval.status}.`)
      ;(row.stages as ResultRow).hr = hrApproval.status
      const clientApproval = await c1.approveSheet(pages[3]!, { date: sheet.date, department, route: 'final' }, {
        config,
        ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey: `${evidenceKey}-client-approved` } : {}),
      })
      if (clientApproval.status < 200 || clientApproval.status >= 300) throw new Error(`Client final approval returned HTTP ${clientApproval.status}.`)
      ;(row.stages as ResultRow).clientRepresentative = clientApproval.status
      row.status = 'approved'
    } catch (error) {
      row.status = 'failed'
      row.error = shortError(error)
      firstBlocker = row
      save()
      break
    }
    save()
    if ((index + 1) % 10 === 0 || index + 1 === sheets.length) {
      process.stdout.write(`AMCO sheet approval progress ${index + 1}/${sheets.length}; approved=${output.filter(item => item.status === 'approved').length}\n`)
    }
  }
} finally {
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  for (const context of contexts) await closeContext(context)
  await browser.close()
}

const completed = output.filter(row => row.status === 'approved').length
const pending = sheets.length - completed
const sqlReadbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',ds.sheet_date,'department_code',d.code,'status',ds.status,
    'supervisor_signed_by',su.login,'supervisor_signed_at',ds.supervisor_signed_at,
    'client_signed_by',acts.client_action_by,'instance_state',ai.state,
    'approval_action_count',acts.action_count,'client_action_count',acts.client_action_count,
    'approval_actions',acts.actions,'current_station',r.code,'completed_at',ai.completed_at)
    ORDER BY ds.sheet_date,d.code),'[]'::json)
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    LEFT JOIN user_account su ON su.id=ds.supervisor_signed_by
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    LEFT JOIN approval_station ast ON ast.id=ai.current_station_id
    LEFT JOIN role r ON r.id=ast.role_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS action_count,
        count(*) FILTER (WHERE station.station_kind='client_rep')::int AS client_action_count,
        max(actor.login) FILTER (WHERE station.station_kind='client_rep') AS client_action_by,
        COALESCE(json_agg(json_build_object('decision',action.decision,'station',station.station_kind,'actor',actor.login,'at',action.at) ORDER BY action.at),'[]'::json) AS actions
        FROM approval_action action
        JOIN approval_station station ON station.id=action.station_id
        JOIN user_account actor ON actor.id=action.actor_id
       WHERE action.subject_kind='daily_sheet' AND action.subject_ref=ds.id
    ) acts ON true
   WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
     AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-july-sheet-approval-readback', config }).result.trim()
const readback = JSON.parse(sqlReadbackRaw) as Array<Record<string, unknown>>
const approvedReadback = readback.filter(row => row.instance_state === 'completed' && Number(row.approval_action_count) === 4
  && Number(row.client_action_count) === 1 && row.client_signed_by === 'qa-amco-july-client-rep')
const outputSummary = { expectedSheets: sheets.length, completedThroughUi: completed, pending: pending, databaseRows: readback.length, clientApprovedReadback: approvedReadback.length, firstBlocker, readback }
writeFileSync(path.join(runDir, 'data/daily-sheets-july-readback.json'), `${JSON.stringify(outputSummary, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ expectedSheets: sheets.length, completedThroughUi: completed, pending, databaseRows: readback.length, clientApprovedReadback: approvedReadback.length, firstBlocker })}\n`)
if (completed !== sheets.length || approvedReadback.length !== sheets.length) {
  throw new Error(`Only ${completed}/${sheets.length} July sheets completed through the approval chain; database read-back completed=${approvedReadback.length}.`)
}
