import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g54_jpmc07') throw new Error('G-54 probe requires the guarded JPMC approved-sheet clone.')

const sql = `
WITH site_rows AS (
  SELECT s.id AS site_id, s.name_ar AS site_name, sp.id AS profile_id, sp.rule_set_id,
         rs.kind AS set_kind, rs.status AS set_status, r.id AS rule_id, r.kind, r.priority,
         r.scope_level, r.targeting, r.parameters, r.notes, rt.template_version,
         rt.parameter_schema
    FROM site s
    JOIN site_profile sp ON sp.id = s.profile_id
    JOIN rule_set rs ON rs.id = sp.rule_set_id
    JOIN rule r ON r.rule_set_id = sp.rule_set_id
    JOIN rule_template rt ON rt.id = r.template_id
   WHERE r.kind = 'rest_day_multiplier' AND r.archived_at IS NULL
     AND r.targeting @> jsonb_build_object('all', jsonb_build_array(
       jsonb_build_object('op','eq','attr','site','value',s.id),
       jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
), latest AS (
  SELECT DISTINCT ON (ap.department_id) pr.id, pr.sequence, pr.status, ap.department_id
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
   WHERE ap.year_month='2026-07' AND pr.version_kind='audit'
   ORDER BY ap.department_id, pr.sequence DESC
), lines AS (
  SELECT l.id, p.master_job_number, ec.attendance_type, s.name_ar AS site_name,
         pr.sequence, pr.status AS run_status, l.quantity_seconds,
         (l.quantity_seconds::numeric/3600)::text AS quantity_hours,
         l.unit_rate::text, l.amount::text, l.exact_amount::text, l.rule_id, l.rule_set_id,
         r.parameters AS applied_rule_parameters, r.template_id
    FROM latest x
    JOIN payroll_run pr ON pr.id=x.id
    JOIN payslip ps ON ps.payroll_run_id=pr.id
    JOIN employment_contract ec ON ec.id=ps.employment_contract_id
    JOIN person p ON p.id=ps.person_id
    JOIN site s ON s.id=ec.site_id
    JOIN payslip_line l ON l.payslip_id=ps.id AND l.line_type='rest_day_work'
    LEFT JOIN rule r ON r.id=l.rule_id
), approvals AS (
  SELECT ds.department_id,
         count(DISTINCT ds.id)::int AS sheets,
         count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed_approval_instances,
         count(DISTINCT ai.id) FILTER (WHERE ai.state<>'completed')::int AS incomplete_approval_instances
    FROM daily_sheet ds
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
   WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
   GROUP BY ds.department_id
), approval_steps AS (
  SELECT ais.ordinal, st.station_kind, role.code AS role_code,
         count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
         count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
    FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    JOIN approval_instance_step ais ON ais.instance_id=ai.id
    JOIN approval_station st ON st.id=ais.station_id
    JOIN role ON role.id=st.role_id
    LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id
   WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
   GROUP BY ais.ordinal, st.station_kind, role.code
), target_rule_versions AS (
  SELECT s.name_ar AS site_name,s.id AS site_id,r.id AS rule_id,r.rule_set_id,rs.kind AS set_kind,
         rs.status AS set_status,rs.version AS set_version,r.parameters,r.notes,rt.template_version,r.targeting
    FROM site s JOIN rule r ON r.kind='rest_day_multiplier' AND r.archived_at IS NULL
    JOIN rule_set rs ON rs.id=r.rule_set_id JOIN rule_template rt ON rt.id=r.template_id
   WHERE r.targeting @> jsonb_build_object('all',jsonb_build_array(
       jsonb_build_object('op','eq','attr','site','value',s.id),
       jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
)
SELECT json_build_object(
  'database',current_database(),
  'counts',json_build_object(
    'people',(SELECT count(*)::int FROM person),
    'contracts',(SELECT count(*)::int FROM employment_contract),
    'accountingPeriods',(SELECT count(*)::int FROM accounting_period),
    'dailySheets',(SELECT count(*)::int FROM daily_sheet),
    'approvalInstances',(SELECT count(*)::int FROM approval_instance),
    'payrollRuns',(SELECT count(*)::int FROM payroll_run)),
  'profileRows',(SELECT COALESCE(json_agg(json_build_object('site',s.name_ar,'siteRow',to_jsonb(s),'profileRow',to_jsonb(sp)) ORDER BY s.name_ar),'[]'::json)
    FROM site s LEFT JOIN site_profile sp ON sp.id=s.profile_id),
  'targetRuleVersions',(SELECT COALESCE(json_agg(json_build_object('site',site_name,'siteId',site_id,'ruleId',rule_id,
    'ruleSetId',rule_set_id,'setKind',set_kind,'setStatus',set_status,'setVersion',set_version,'parameters',parameters,
    'notes',notes,'templateVersion',template_version,'targeting',targeting) ORDER BY site_name,set_version),'[]'::json)
    FROM target_rule_versions),
  'ruleSetRows',(SELECT COALESCE(json_agg(to_jsonb(rs) ORDER BY rs.id),'[]'::json) FROM rule_set rs
    WHERE rs.id IN (SELECT rule_set_id FROM site_profile)
       OR rs.id IN (SELECT DISTINCT rule_set_id FROM payslip_line WHERE rule_set_id IS NOT NULL)),
  'profileRelatedColumns',(SELECT COALESCE(json_agg(json_build_object('table',table_name,'columns',columns) ORDER BY table_name),'[]'::json)
    FROM (SELECT table_name,string_agg(column_name,',' ORDER BY ordinal_position) AS columns
      FROM information_schema.columns WHERE table_schema='public'
       AND (table_name LIKE '%profile%' OR table_name LIKE '%rule_set%' OR table_name LIKE '%activation%')
      GROUP BY table_name) related),
  'sites',(SELECT COALESCE(json_agg(json_build_object('siteId',site_id,'siteName',site_name,'profileId',profile_id,
    'ruleSetId',rule_set_id,'ruleSetKind',set_kind,'ruleSetStatus',set_status,'ruleId',rule_id,'ruleKind',kind,
    'priority',priority,'scopeLevel',scope_level,'targeting',targeting,'parameters',parameters,'notes',notes,
    'templateVersion',template_version,'parameterSchema',parameter_schema)),'[]'::json) FROM site_rows),
  'restLines',(SELECT COALESCE(json_agg(json_build_object('masterJobNumber',master_job_number,'attendanceType',attendance_type,
    'site',site_name,'sequence',sequence,'runStatus',run_status,'quantitySeconds',quantity_seconds,
    'quantityHours',quantity_hours,'unitRate',unit_rate,'amount',amount,'exactAmount',exact_amount,'ruleId',rule_id,
    'ruleSetId',rule_set_id,'appliedRuleParameters',applied_rule_parameters,'templateId',template_id)
      ORDER BY master_job_number),'[]'::json) FROM lines),
  'approvalSummary',(SELECT COALESCE(json_agg(json_build_object('departmentId',department_id,'sheets',sheets,
    'completedApprovalInstances',completed_approval_instances,'incompleteApprovalInstances',incomplete_approval_instances)
    ORDER BY department_id),'[]'::json) FROM approvals),
  'approvalSteps',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'stationKind',station_kind,
    'roleCode',role_code,'routedSheets',routed_sheets,'completedSteps',completed_steps) ORDER BY ordinal),'[]'::json) FROM approval_steps)
)::text
`
const raw = readonlyQuery(sql, { name: 'g54-jpmc-flat-rest-rule-preflight', config })
const data = JSON.parse(raw.result.trim()) as Record<string, unknown>
const outPath = path.join(config.runDir, 'data/g54-jpmc-preflight.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify({ ...data, sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: data.database, counts: data.counts, sites: data.sites, restLines: data.restLines, approvalSummary: data.approvalSummary, approvalSteps: data.approvalSteps, sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }) + '\n')
