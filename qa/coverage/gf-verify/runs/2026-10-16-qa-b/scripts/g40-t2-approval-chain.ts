import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-40 T-2 approval chain requires the guarded rules clone on ports 3742/4942.')
}
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g40-t2-chain-${name}`, config }).result.trim()
const json = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
type Scope = { client: string; site: string; department: string; departmentId: string }
const scope = json<Scope>(read(`SELECT json_build_object('client',c.name_ar,'site',s.name_ar,'department',d.name_ar,'departmentId',d.id)::text FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id WHERE s.name_ar='سمنترا — الراجحي' AND d.closed_on IS NULL ORDER BY d.opened_on DESC,d.id LIMIT 1`, 'scope'))
if (!scope.departmentId) throw new Error('Cementra May approval scope is absent.')

const browser = await launchBrowser(config)
const contexts = [
  await createContext(browser, { config, userId: 'QA-GFVB-RULES-SUPERVISOR' }),
  await createContext(browser, { config, userId: 'QA-GFVB-RULES-DEPARTMENT-HEAD' }),
  await createContext(browser, { config, userId: 'QA-GFVB-RULES-HR' }),
  await createContext(browser, { config, userId: 'QA-GFVB-RULES-CLIENT' }),
]
try {
  const supervisor = await loginAs(contexts[0]!, 'QA-GFVB-RULES-SUPERVISOR', config)
  const head = await loginAs(contexts[1]!, 'QA-GFVB-RULES-DEPARTMENT-HEAD', config)
  const hr = await loginAs(contexts[2]!, 'QA-GFVB-RULES-HR', config)
  const client = await loginAs(contexts[3]!, 'QA-GFVB-RULES-CLIENT', config, 'external')
  const key = { date: '2026-05-08', client: scope.client, site: scope.site, department: scope.department, departmentId: scope.departmentId }
  const prepared = await t2.materialiseDailySheetFromT2(supervisor, { date: key.date, site: key.site, department: key.department }, { config, evidence: 'shot', evidenceKey: 'g40-t2-may08-open-sheet' })
  const submitted = await t2.signAndSend(supervisor, { date: key.date, site: key.site, department: key.department, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g40-t2-may08-submit' })
  const departmentHeadApproval = await t16.approve(head, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'g40-t16-may08-department-head-approval' })
  const hrApproval = await t16.approve(hr, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'g40-t16-may08-hr-approval' })
  const clientApproval = await c1.approveSheet(client, { date: key.date, client: key.client, department: key.department, departmentId: key.departmentId, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g40-c1-may08-client-approval' })
  const strip = await t2.readApprovalStrip(supervisor, { date: key.date, site: key.site, department: key.department }, { config, evidence: 'shot', evidenceKey: 'g40-t2-may08-approved-strip' })
  const readback = json<Record<string, unknown>>(read(`SELECT json_build_object('database',current_database(),'sheet',json_build_object('id',ds.id,'date',ds.sheet_date::text,'status',ds.status),'instance',json_build_object('id',ai.id,'state',ai.state,'currentStationId',ai.current_station_id),'steps',(SELECT coalesce(json_agg(json_build_object('ordinal',ais.ordinal,'station',st.station_kind,'role',r.code,'enteredBy',(SELECT ua.login FROM approval_action aa JOIN user_account ua ON ua.id=aa.actor_id WHERE aa.id=ais.entered_by_action_id),'decisionBy',(SELECT ua.login FROM approval_action aa JOIN user_account ua ON ua.id=aa.actor_id WHERE aa.id=ais.popped_by_action_id),'popped',ais.popped_at IS NOT NULL) ORDER BY ais.ordinal),'[]'::json) FROM approval_instance_step ais JOIN approval_station st ON st.id=ais.station_id JOIN role r ON r.id=st.role_id WHERE ais.instance_id=ai.id),'records',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND ar.voided_by_reattribution IS NULL),'recordActions',(SELECT coalesce(json_agg(DISTINCT jsonb_build_object('login',ua.login,'decision',aa.decision) ORDER BY jsonb_build_object('login',ua.login,'decision',aa.decision)),'[]'::json) FROM approval_action aa JOIN user_account ua ON ua.id=aa.actor_id WHERE aa.subject_kind='attendance_record' AND aa.subject_ref IN (SELECT ar.id FROM attendance_record ar WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND ar.voided_by_reattribution IS NULL)),'billingClassificationRows',(SELECT count(*) FROM billing_classification bc JOIN attendance_record ar ON ar.id=bc.attendance_record_id WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND bc.superseded_at IS NULL))::text FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id WHERE ds.site_id=(SELECT s.id FROM site s WHERE s.name_ar=${q(scope.site)} ORDER BY s.id LIMIT 1) AND ds.department_id=${q(scope.departmentId)} AND ds.sheet_date=DATE '2026-05-08' ORDER BY ds.created_at DESC LIMIT 1`, 'may08-final-readback'))
  const report = { database: config.expectedDb, scope, actorChain: ['QA-GFVB-RULES-SUPERVISOR', 'QA-GFVB-RULES-DEPARTMENT-HEAD', 'QA-GFVB-RULES-HR', 'QA-GFVB-RULES-CLIENT'], prepared, submitted: submitted.json, departmentHeadApproval: departmentHeadApproval.json, hrApproval: hrApproval.json, clientApproval: clientApproval.json, strip, readback }
  save('g40-t2-may08-approval-chain', report)
  process.stdout.write(`T-1/T-2 sheet chain ${JSON.stringify({ database: config.expectedDb, status: readback.sheet, approvalState: readback.instance, actions: readback.actions, records: readback.records, billingClassificationRows: readback.billingClassificationRows })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
