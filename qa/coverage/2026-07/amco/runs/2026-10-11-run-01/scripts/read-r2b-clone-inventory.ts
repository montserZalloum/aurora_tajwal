import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b') throw new Error('AMCO clone inventory requires the guarded r2b database.')
const read = <T>(name: string, sql: string): T => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as T

const output = {
  database: config.expectedDb,
  source_snapshot: 'tajwal_qa_amco_202607_r2_snap_computed',
  inventory: read('amco-r2b-clone-inventory', `
    SELECT json_build_object(
      'approved_people', (SELECT count(*)::int FROM onboarding_draft WHERE status='approved'),
      'employment_contracts', (SELECT count(*)::int FROM employment_contract ec JOIN department d ON d.id=ec.department_id WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')),
      'contract_rows_by_package_and_start', (
        SELECT COALESCE(json_agg(json_build_object('effective_from',effective_from,'package_attached',work_package_id IS NOT NULL,'rows',n) ORDER BY effective_from, package_attached), '[]'::json)
          FROM (SELECT ec.effective_from, ec.work_package_id, (ec.work_package_id IS NOT NULL) AS package_attached, count(*)::int AS n
                  FROM employment_contract ec JOIN department d ON d.id=ec.department_id
                 WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')
                 GROUP BY ec.effective_from, ec.work_package_id) q
      ),
      'imported_events', (SELECT count(*)::int FROM punch_event WHERE device_serial='AMCO-SYNTH-01'),
      'paired_punches', (SELECT count(*)::int FROM punch_pair pp JOIN punch_event pe ON pe.id=pp.in_event_id AND pe.device_serial='AMCO-SYNTH-01'),
      'attendance_records', (SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01' AND ar.voided_by_reattribution=false),
      'classification_rows', (SELECT count(*)::int FROM day_classification dc JOIN attendance_record ar ON ar.id=dc.attendance_record_id WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'),
      'classification_classifier_versions', (SELECT COALESCE(json_object_agg(version, n), '{}'::json) FROM (SELECT dc.classifier_version::text AS version, count(*)::int AS n FROM day_classification dc JOIN attendance_record ar ON ar.id=dc.attendance_record_id WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01' GROUP BY dc.classifier_version) q),
      'classification_sources', (SELECT COALESCE(json_object_agg(source, n), '{}'::json) FROM (SELECT dc.classification_source AS source, count(*)::int AS n FROM day_classification dc JOIN attendance_record ar ON ar.id=dc.attendance_record_id WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01' GROUP BY dc.classification_source) q),
      'july_1_package_scope', (SELECT COALESCE(json_object_agg(package_attached, n), '{}'::json) FROM (SELECT (ec.work_package_id IS NOT NULL)::text AS package_attached, count(*)::int AS n FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date=DATE '2026-07-01' AND ar.voided_by_reattribution=false GROUP BY ec.work_package_id IS NOT NULL) q),
      'daily_sheets_by_status', (SELECT COALESCE(json_object_agg(status, n), '{}'::json) FROM (SELECT ds.status, count(*)::int AS n FROM daily_sheet ds WHERE ds.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01' GROUP BY ds.status) q),
      'review_queues_by_kind_and_status', (SELECT COALESCE(json_agg(json_build_object('kind',kind,'status',status,'rows',n) ORDER BY kind,status), '[]'::json) FROM (SELECT qi.kind, qi.status, count(*)::int AS n FROM review_queue_item qi WHERE qi.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') GROUP BY qi.kind, qi.status) q),
      'overtime_authorizations_by_scope_and_status', (SELECT COALESCE(json_agg(json_build_object('scope_kind',scope_kind,'status',status,'rows',n) ORDER BY scope_kind,status), '[]'::json) FROM (SELECT oa.scope_kind, oa.status, count(*)::int AS n FROM overtime_authorization oa JOIN department d ON d.id=oa.department_id JOIN site s ON s.id=d.site_id WHERE s.code='AMCO-HK-SITE' AND oa.from_date < DATE '2026-08-01' AND oa.to_date >= DATE '2026-07-01' GROUP BY oa.scope_kind, oa.status) q),
      'payroll_runs', (SELECT COALESCE(json_agg(json_build_object('id',pr.id,'department_code',d.code,'status',pr.status,'version_kind',pr.version_kind,'halts',pr.halt_reasons,'payslips',(SELECT count(*)::int FROM payslip p WHERE p.payroll_run_id=pr.id)) ORDER BY d.code,pr.sequence), '[]'::json) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND trim(ap.year_month::text)='2026-07'),
      'billing_runs', (SELECT COALESCE(json_agg(json_build_object('id',br.id,'scope_kind',br.scope_kind,'status',br.status,'lines',(SELECT count(*)::int FROM billing_line bl WHERE bl.run_id=br.id),'class_totals',(SELECT COALESCE(json_agg(json_build_object('hour_class',hour_class,'records',n,'quantity_seconds',seconds) ORDER BY hour_class),'[]'::json) FROM (SELECT bl.hour_class,count(*)::int AS n,sum(bl.quantity_seconds)::bigint AS seconds FROM billing_line bl WHERE bl.run_id=br.id GROUP BY bl.hour_class) classes)) ORDER BY br.started_at), '[]'::json) FROM billing_run br WHERE br.period='2026-07' AND br.scope_ref=(SELECT id FROM commercial_contract WHERE code='AMCO-2026-07')),
      'effective_july_tax_brackets', (SELECT count(*)::int FROM income_tax_bracket WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')),
      'july_invoices', (SELECT count(*)::int FROM invoice WHERE commercial_contract_id=(SELECT id FROM commercial_contract WHERE code='AMCO-2026-07') AND period='2026-07'),
      'a01_contract_rows', (SELECT COALESCE(json_agg(json_build_object('id',ec.id,'from',ec.effective_from,'to',ec.effective_to,'package_id',ec.work_package_id,'package_name',wp.name) ORDER BY ec.effective_from), '[]'::json) FROM employment_contract ec JOIN person p ON p.id=ec.person_id LEFT JOIN work_package wp ON wp.id=ec.work_package_id WHERE p.master_job_number='90000')
    )::text
  `),
  checked_by: 'read-only SQL before r2b delta-3 mutations',
}

const outputPath = path.join(config.runDir, 'data', 'r2b-clone-inventory.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
