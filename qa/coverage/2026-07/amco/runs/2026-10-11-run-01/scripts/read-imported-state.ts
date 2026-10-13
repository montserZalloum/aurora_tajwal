import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_snap_imported') {
  throw new Error('Imported-snapshot state readback requires the guarded AMCO imported snapshot.')
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'clients', (SELECT count(*)::int FROM client WHERE code='AMCO'),
    'commercial_contracts', (SELECT count(*)::int FROM commercial_contract WHERE code='AMCO-2026-07'),
    'people', (SELECT count(*)::int FROM onboarding_draft WHERE status='approved'),
    'employment_contracts', (SELECT count(*)::int FROM employment_contract ec JOIN onboarding_draft od ON od.person_id=ec.person_id WHERE od.status='approved'),
    'patterns', (SELECT count(DISTINCT rp.id)::int FROM roster_pattern rp WHERE rp.code IN ('AMCO-DAY-2026-07','AMCO-NIGHT-2026-07') AND rp.period_start=DATE '2026-07-01' AND rp.period_end=DATE '2026-07-31'),
    'pattern_assignments', (SELECT count(*)::int FROM pattern_assignment pa JOIN department d ON d.id=pa.department_id WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND pa.valid_from=DATE '2026-07-01'),
    'devices', (SELECT count(*)::int FROM device WHERE serial='AMCO-SYNTH-01'),
    'mapped_badge_sightings', (SELECT count(*)::int FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND status='mapped'),
    'open_badge_sightings', (SELECT count(*)::int FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND status='open'),
    'imported_events', (SELECT count(*)::int FROM punch_event WHERE device_serial='AMCO-SYNTH-01'),
    'paired_events', (SELECT count(*)::int FROM punch_event pe WHERE pe.device_serial='AMCO-SYNTH-01' AND EXISTS (
      SELECT 1 FROM punch_pair pp WHERE (pp.in_event_id=pe.id AND pp.in_event_punched_at=pe.punched_at)
        OR (pp.out_event_id=pe.id AND pp.out_event_punched_at=pe.punched_at)
    )),
    'pairs', (SELECT count(*)::int FROM punch_pair pp WHERE EXISTS (
      SELECT 1 FROM punch_event pe WHERE pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at AND pe.device_serial='AMCO-SYNTH-01'
    )),
    'open_queue_items', (SELECT count(*)::int FROM review_queue_item WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status <> 'resolved'),
    'open_queue_by_kind', (SELECT COALESCE(json_object_agg(kind, n), '{}'::json) FROM (
      SELECT kind, count(*)::int AS n FROM review_queue_item WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status <> 'resolved' GROUP BY kind
    ) q),
    'overtime_authorizations', (SELECT count(*)::int FROM overtime_authorization),
    'overtime_authorizations_by_status', (SELECT COALESCE(json_object_agg(status, n), '{}'::json) FROM (
      SELECT status, count(*)::int AS n FROM overtime_authorization GROUP BY status
    ) q),
    'friday_out_of_roster_records', (SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND EXTRACT(DOW FROM ar.entry_date)=5 AND ar.out_of_roster),
    'friday_rest_day_acceptances', (SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND EXTRACT(DOW FROM ar.entry_date)=5 AND ar.out_of_roster AND ar.out_of_roster_accepted_by IS NOT NULL),
    'daily_sheets', (SELECT count(*)::int FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')),
    'daily_sheets_by_status', (SELECT COALESCE(json_object_agg(status, n), '{}'::json) FROM (
      SELECT ds.status, count(*)::int AS n FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') GROUP BY ds.status
    ) q),
    'approval_instances_by_state', (SELECT COALESCE(json_object_agg(state, n), '{}'::json) FROM (
      SELECT ai.state, count(*)::int AS n FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') GROUP BY ai.state
    ) q),
    'other_snapshot_connections', (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid())
  )::text
`, { name: 'amco-imported-snapshot-complete-state', config }).result.trim()
const state = JSON.parse(raw) as Record<string, unknown>
if (state.database !== config.expectedDb || state.employment_contracts !== 51 || state.imported_events !== 2530 || state.pairs !== 1265) {
  throw new Error(`Imported snapshot state did not match the reviewed stage: ${JSON.stringify(state)}`)
}
const output = path.join(config.runDir, 'data', 'imported-snapshot-r2-readback.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(state)}\n`)
