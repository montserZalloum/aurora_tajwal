import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules') throw new Error('G-63 preflight requires the isolated rules clone.')
const read = (sql: string, name: string) => {
  process.stdout.write(`Reading G-63 preflight ${name}.\n`)
  return readonlyQuery(sql, { name: `g63-preflight-${name}`, config }).result.trim()
}
const json = <T>(raw: string): T => JSON.parse(raw || 'null') as T

const result = {
  database: config.expectedDb,
  accountingPeriods: json(read(`SELECT coalesce(json_agg(json_build_object('id',id,'yearMonth',year_month::text,'departmentId',department_id,'status',status) ORDER BY id),'[]'::json)::text FROM accounting_period WHERE legal_entity_id=(SELECT legal_entity_id FROM client WHERE name_ar ILIKE '%cementra%' LIMIT 1) AND year_month='2026-05'`, 'accounting-periods')),
  dailyWageContracts: json(read(`SELECT coalesce(json_agg(json_build_object('person',p.master_job_number,'personId',p.id,'contractId',ec.id,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'departmentId',ec.department_id,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text) ORDER BY p.master_job_number),'[]'::json)::text FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN site s ON s.id=ec.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar ILIKE '%cementra%' AND s.name_ar='سمنترا — الراجحي' AND ec.attendance_type='يوميات' AND ec.effective_from<=DATE '2026-05-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-05-31')`, 'daily-wage-contracts')),
  attendance: json(read(`SELECT json_build_object('records',count(*),'classified',count(*) FILTER (WHERE EXISTS (SELECT 1 FROM day_classification dc WHERE dc.attendance_record_id=ar.id)),'minDate',min(ar.entry_date)::text,'maxDate',max(ar.entry_date)::text)::text FROM attendance_record ar JOIN site s ON s.id=ar.site_id WHERE s.name_ar='سمنترا — الراجحي' AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01'`, 'attendance')),
  activePayModelRules: json(read(`SELECT coalesce(json_agg(json_build_object('id',r.id,'ruleSetId',r.rule_set_id,'template',t.code,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting) ORDER BY r.priority,r.id),'[]'::json)::text FROM rule r JOIN rule_set rs ON rs.id=r.rule_set_id JOIN rule_template t ON t.id=r.template_id WHERE rs.kind='system' AND rs.status='active' AND r.kind='pay_model' AND r.archived_at IS NULL AND r.targeting::text ILIKE '%01M4TX2MJD269GN9CPC659WD1Y%'`, 'active-pay-model-rules')),
}

writeFileSync(path.join(config.runDir, 'data/g63-preflight.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS G-63 preflight ${JSON.stringify({ database: result.database, accountingPeriods: (result.accountingPeriods as unknown[]).length, dailyWageContracts: (result.dailyWageContracts as unknown[]).length, attendance: result.attendance })}\n`)
