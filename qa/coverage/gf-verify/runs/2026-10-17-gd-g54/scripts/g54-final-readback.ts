import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const sourcePath = path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as any
const people: any[] = Array.isArray(source) ? source : source.people ?? source.rows ?? []
const jobNumber = (alias: string) => {
  const row = people.find(item => item.alias === alias)
  const value = String(row?.jobNumber ?? row?.masterJobNumber ?? row?.master_job_number ?? '')
  if (!/^\d{5}$/.test(value)) throw new Error('registered alias lookup failed')
  return value
}
const target = jobNumber('J01')
const control = jobNumber('J03')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const targetSql = quote(target)
const controlSql = quote(control)
const sql = `
SELECT json_build_object(
  'database', current_database(),
  'date', '2026-07-31',
  'roster', (
    SELECT COALESCE(json_agg(json_build_object(
      'alias', CASE WHEN p.master_job_number=${targetSql} THEN 'J01' ELSE 'J03' END,
      'dayKind', pd.day_kind,
      'rosterHours', pd.seconds::numeric / 3600,
      'patternCode', rp.code,
      'validFrom', pa.valid_from,
      'validTo', pa.valid_to
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM pattern_assignment pa
    JOIN person p ON p.id=pa.person_id
    JOIN employment_contract ec ON ec.id=pa.employment_contract_id AND ec.id=p.primary_contract_id
    JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
    JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date=DATE '2026-07-31'
    WHERE p.master_job_number IN (${targetSql}, ${controlSql})
      AND ec.attendance_type='يوميات' AND ec.pay_rate_kind='daily'
      AND pa.valid_from<=DATE '2026-07-31'
      AND (pa.valid_to IS NULL OR pa.valid_to>DATE '2026-07-31')
  ),
  'attendance', (
    SELECT COALESCE(json_agg(json_build_object(
      'alias', CASE WHEN p.master_job_number=${targetSql} THEN 'J01' ELSE 'J03' END,
      'hours', ar.payable_seconds::numeric / 3600,
      'source', ar.source_flag
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM attendance_record ar
    JOIN day_classification dc ON dc.attendance_record_id=ar.id
    JOIN person p ON p.id=ar.person_id
    WHERE p.master_job_number IN (${targetSql}, ${controlSql})
      AND ar.entry_date=DATE '2026-07-31'
  ),
  'classification', (
    SELECT COALESCE(json_agg(json_build_object(
      'alias', CASE WHEN p.master_job_number=${targetSql} THEN 'J01' ELSE 'J03' END,
      'actualHours', dc.actual_seconds::numeric / 3600,
      'basicHours', dc.basic_seconds::numeric / 3600,
      'restHours', dc.rest_day_seconds::numeric / 3600,
      'rosterDayKind', dc.roster_day_kind
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM day_classification dc
    JOIN attendance_record ar ON ar.id=dc.attendance_record_id
    JOIN person p ON p.id=ar.person_id
    WHERE p.master_job_number IN (${targetSql}, ${controlSql})
      AND ar.entry_date=DATE '2026-07-31'
  ),
  'rule', (
    SELECT json_build_object(
      'kind', r.kind, 'ruleSetStatus', rs.status, 'templateVersion', rt.template_version,
      'variant', r.parameters->>'variant', 'flatHourly', r.parameters->>'flat_hourly',
      'multiplier', r.parameters->>'multiplier', 'enabled', r.parameters->>'enabled'
    )
    FROM site s JOIN site_profile sp ON sp.id=s.profile_id
    JOIN rule_set rs ON rs.id=sp.rule_set_id JOIN rule r ON r.rule_set_id=rs.id
    JOIN rule_template rt ON rt.id=r.template_id
    WHERE s.name_ar='الأبيض' AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL
      AND r.targeting @> jsonb_build_object('all', jsonb_build_array(
        jsonb_build_object('op','eq','attr','site','value',s.id),
        jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')
      ))
    ORDER BY r.priority DESC LIMIT 1
  ),
  'classificationRun', (
    SELECT json_build_object('status', cr.status, 'recordCount', cr.record_count, 'haltedCount', cr.halted_count)
    FROM classification_run cr
    WHERE cr.scope_kind='department' AND cr.period='2026-07'
      AND cr.scope_ref=(SELECT id FROM department WHERE name_ar='Belt JPMC'
        AND site_id=(SELECT id FROM site WHERE name_ar='الأبيض' ORDER BY id LIMIT 1))
      AND cr.record_count>0
    ORDER BY cr.started_at DESC LIMIT 1
  ),
  'dailySheet', (
    SELECT json_build_object('status', ds.status, 'approvalState', ai.state,
      'actionCount', (SELECT count(*)::int FROM approval_action aa
        WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id))
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.sheet_date=DATE '2026-07-31'
      AND ds.department_id=(SELECT id FROM department WHERE name_ar='Belt JPMC'
        AND site_id=(SELECT id FROM site WHERE name_ar='الأبيض' ORDER BY id LIMIT 1))
    ORDER BY ds.created_at DESC LIMIT 1
  ),
  'payrollRuns', (
    SELECT COALESCE(json_agg(json_build_object('sequence', pr.sequence, 'status', pr.status,
      'versionKind', pr.version_kind, 'haltCount', CASE
        WHEN jsonb_typeof(to_jsonb(pr.halt_reasons))='array' THEN jsonb_array_length(to_jsonb(pr.halt_reasons))
        ELSE NULL END) ORDER BY pr.sequence), '[]'::json)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
    WHERE ap.year_month='2026-07'
      AND ap.department_id=(SELECT id FROM department WHERE name_ar='Belt JPMC'
        AND site_id=(SELECT id FROM site WHERE name_ar='الأبيض' ORDER BY id LIMIT 1))
  ),
  'dryRunJob', (
    SELECT json_build_object('status', j.status, 'code', j.error->>'code',
      'kind', j.error#>>'{details,kind}', 'subjectDate', j.error#>>'{details,subject,date}',
      'attendanceType', j.error#>>'{details,subject,attendance_type}',
      'messageAr', COALESCE(j.error#>>'{details,message_ar}', j.error->>'message_ar'),
      'messageEn', COALESCE(j.error#>>'{details,message_en}', j.error->>'message_en'))
    FROM dry_run_job j
    WHERE j.rule_set_id=(SELECT sp.rule_set_id FROM site s JOIN site_profile sp ON sp.id=s.profile_id
      WHERE s.name_ar='الأبيض' ORDER BY s.id LIMIT 1)
      AND j.period='2026-07'
    ORDER BY j.created_at DESC LIMIT 1
  ),
  'payslipLines', (
    SELECT COALESCE(json_agg(json_build_object(
      'alias', CASE WHEN p.master_job_number=${targetSql} THEN 'J01' ELSE 'J03' END,
      'lineType', l.line_type, 'quantityHours', l.quantity_seconds::numeric / 3600,
      'unitRate', l.unit_rate::text, 'amount', l.amount::text, 'exactAmount', l.exact_amount::text,
      'attendanceLinkedToTestDay', COALESCE(l.attendance_record_id IN (
        SELECT ar.id FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date=DATE '2026-07-31'
      ), false)
    ) ORDER BY p.master_job_number, l.line_type), '[]'::json)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
    JOIN payslip ps ON ps.payroll_run_id=pr.id JOIN person p ON p.id=ps.person_id
    JOIN payslip_line l ON l.payslip_id=ps.id
    WHERE ap.year_month='2026-07'
      AND ap.department_id=(SELECT id FROM department WHERE name_ar='Belt JPMC'
        AND site_id=(SELECT id FROM site WHERE name_ar='الأبيض' ORDER BY id LIMIT 1))
      AND pr.sequence=(SELECT max(pr2.sequence) FROM payroll_run pr2
        WHERE pr2.accounting_period_id=ap.id)
      AND p.master_job_number IN (${targetSql}, ${controlSql})
  ),
  'approvalSteps', (
    SELECT COALESCE(json_agg(json_build_object('decision', aa.decision) ORDER BY aa.at), '[]'::json)
    FROM daily_sheet ds JOIN approval_action aa
      ON aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id
    WHERE ds.sheet_date=DATE '2026-07-31'
      AND ds.department_id=(SELECT id FROM department WHERE name_ar='Belt JPMC'
        AND site_id=(SELECT id FROM site WHERE name_ar='الأبيض' ORDER BY id LIMIT 1))
  )
)::text`
const result = readonlyQuery(sql, { name: 'g54-final-browser-readback', config })
const readback = JSON.parse(result.result.trim()) as Record<string, unknown>
const evidence = path.relative(config.runDir, result.path).split(path.sep).join('/')
const outputPath = path.join(config.runDir, 'data/g54-final-readback.json')
writeFileSync(outputPath, `${JSON.stringify({ ...readback, sqlEvidence: evidence }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
chmodSync(outputPath, 0o600)
console.log(JSON.stringify({ sqlEvidence: evidence, readback }))
