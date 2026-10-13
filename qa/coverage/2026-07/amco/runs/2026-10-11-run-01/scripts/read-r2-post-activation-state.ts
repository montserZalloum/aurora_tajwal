import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('Post-activation state requires guarded r2 DB.')
const ids = JSON.parse(readFileSync(path.join(config.runDir, 'data/contracts.json'), 'utf8')) as { rows: Array<{ person_id: string }> }
const apply = JSON.parse(readFileSync(path.join(config.runDir, 'data/amco-profile-apply-r2.json'), 'utf8')) as { response: { json: { rule_set_id: string } } }
const activeRuleSetId = apply.response.json.rule_set_id
const personList = [...new Set(ids.rows.map(row => row.person_id))].map(id => `'${id.replaceAll("'", "''")}'`).join(',')
const coverageSql = `
  WITH contract_ids AS (
    SELECT array_agg(ec.id ORDER BY ec.id) AS ids
      FROM employment_contract ec WHERE ec.person_id IN (${personList})
        AND ec.effective_from < DATE '2026-08-01'
        AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
  )
  SELECT json_build_object('records',COALESCE(sum(records),0)::int,'classified',COALESCE(sum(classified),0)::int,
    'missing',COALESCE(sum(missing),0)::int,'stale',COALESCE(sum(stale),0)::int,'halted',COALESCE(sum(halted),0)::int)::text
  FROM classification_coverage((SELECT ids FROM contract_ids), DATE '2026-07-01', DATE '2026-07-31')
`
const coverage = JSON.parse(readonlyQuery(coverageSql, { name: 'amco-r2-post-activation-coverage', config }).result.trim()) as Record<string, number>
const result = JSON.parse(readonlyQuery(`
  WITH amco_records AS (
    SELECT ar.id AS attendance_record_id,ar.entry_date,ar.employment_contract_id AS current_contract_id,
      dc.employment_contract_id AS classification_contract_id,dc.rule_set_id AS classification_rule_set_id,
      dc.rule_set_version,dc.classifier_version,dc.actual_seconds,dc.basic_seconds,dc.overtime_seconds,
      dc.rest_day_seconds,dc.holiday_seconds,dc.unauthorised_overtime_seconds,dc.authorised_overtime_seconds
    FROM attendance_record ar LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
    WHERE ar.person_id IN (${personList}) AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'
      AND NOT ar.voided_by_reattribution
  )
  SELECT json_build_object(
    'database',current_database(),
    'active_rule_sets',(SELECT COALESCE(json_agg(json_build_object('id',id,'legal_entity_id',legal_entity_id,'name',name,'version',version,'effective_from',effective_from::text,'status',status) ORDER BY legal_entity_id),'[]'::json) FROM rule_set WHERE kind='system' AND status='active'),
    'classification_record_counts',(SELECT json_build_object('attendance',count(*)::int,'classified',count(*) FILTER (WHERE classification_rule_set_id IS NOT NULL)::int,'under_active_rule_set',count(*) FILTER (WHERE classification_rule_set_id='${activeRuleSetId}')::int,'current_contract_match',count(*) FILTER (WHERE classification_contract_id=current_contract_id)::int,'stale_classifier_version',count(*) FILTER (WHERE classifier_version IS DISTINCT FROM public.classifier_version())::int) FROM amco_records),
    'classification_requests',(SELECT COALESCE(json_agg(json_build_object('id',cr.id,'scope_kind',cr.scope_kind,'scope_ref',cr.scope_ref,'period',trim(cr.period::text),'status',cr.status,'source_kind',cr.source_kind,'attempts',cr.attempts,'last_error_code',cr.last_error_code,'last_error',cr.last_error,'run_id',cr.run_id,'requested_at',cr.requested_at::text,'started_at',cr.started_at::text,'finished_at',cr.finished_at::text) ORDER BY cr.requested_at DESC),'[]'::json) FROM classification_request cr WHERE trim(cr.period::text)='2026-07'),
    'classification_runs',(SELECT COALESCE(json_agg(json_build_object('id',cr.id,'scope_kind',cr.scope_kind,'scope_ref',cr.scope_ref,'period',cr.period,'trigger_kind',cr.trigger_kind,'status',cr.status,'record_count',cr.record_count,'changed_count',cr.changed_count,'unchanged_count',cr.unchanged_count,'halted_count',cr.halted_count,'queue_items_opened',cr.queue_items_opened,'queue_items_closed',cr.queue_items_closed,'rule_set_id',cr.rule_set_id,'started_at',cr.started_at::text,'finished_at',cr.finished_at::text) ORDER BY cr.started_at DESC),'[]'::json) FROM classification_run cr WHERE cr.period='2026-07'),
    'sample_old_rules',(SELECT COALESCE(json_agg(json_build_object('id',attendance_record_id,'date',entry_date::text,'current_contract',current_contract_id,'classification_contract',classification_contract_id,'rule_set',classification_rule_set_id,'rule_set_version',rule_set_version,'classifier_version',classifier_version,'actual',actual_seconds,'regular',basic_seconds,'ot',overtime_seconds,'rest_day',rest_day_seconds,'holiday',holiday_seconds,'unauthorised_ot',unauthorised_overtime_seconds,'authorised_ot',authorised_overtime_seconds) ORDER BY entry_date,attendance_record_id),'[]'::json) FROM (SELECT * FROM amco_records WHERE classification_rule_set_id IS DISTINCT FROM '${activeRuleSetId}' ORDER BY entry_date,attendance_record_id LIMIT 12) samples)
  )::text
`, { name: 'amco-r2-post-activation-classification-run-state', config }).result.trim()) as Record<string, unknown>
const output = { coverage, ...result }
const out = path.join(config.runDir, 'data/classification-state-r2-post-sheets.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
