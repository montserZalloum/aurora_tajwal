import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const snapshot = config.expectedDb
const snapshotPrefix = snapshot?.startsWith('tajwal_qa_amco_202607_r2b_snap_')
  ? 'tajwal_qa_amco_202607_r2b_snap_'
  : snapshot?.startsWith('tajwal_qa_amco_202607_r2_snap_')
    ? 'tajwal_qa_amco_202607_r2_snap_'
    : 'tajwal_qa_amco_202607_snap_'
if (!snapshot?.startsWith(snapshotPrefix)) throw new Error('AMCO stage snapshot readback requires an allowlisted stage snapshot.')
const stage = snapshot.slice(snapshotPrefix.length)
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const database = query('SELECT current_database()', 'amco-stage-snapshot-database')
const counts = JSON.parse(query(`
  SELECT json_build_object(
    'clients', (SELECT count(*) FROM client WHERE code='AMCO'),
    'commercial_contracts', (SELECT count(*) FROM commercial_contract WHERE code='AMCO-2026-07'),
    'sites', (SELECT count(*) FROM site WHERE code='AMCO-HK-SITE'),
    'departments', (SELECT count(*) FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')),
    'job_titles', (SELECT count(*) FROM job_title WHERE code IN ('AMCO-J-EXP','AMCO-J-HK','AMCO-J-SV','AMCO-J-HK-LC')),
    'chains', (SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.code='AMCO' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'),
    'people', (SELECT count(*) FROM onboarding_draft WHERE status='approved'),
    'employment_contracts', (SELECT count(*) FROM employment_contract ec JOIN onboarding_draft od ON od.person_id=ec.person_id WHERE od.status='approved'),
    'imported_events', (SELECT count(*) FROM punch_event WHERE device_serial='AMCO-SYNTH-01'),
    'paired_events', (SELECT count(*) FROM punch_event pe WHERE pe.device_serial='AMCO-SYNTH-01' AND EXISTS (
      SELECT 1 FROM punch_pair pp WHERE (pp.in_event_id=pe.id AND pp.in_event_punched_at=pe.punched_at)
        OR (pp.out_event_id=pe.id AND pp.out_event_punched_at=pe.punched_at)
    )),
    'pairs', (SELECT count(*) FROM punch_pair pp WHERE EXISTS (
      SELECT 1 FROM punch_event pe WHERE pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at AND pe.device_serial='AMCO-SYNTH-01'
    )),
    'open_badge_sightings', (SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND status='open'),
    'mapped_badge_sightings', (SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND status='mapped'),
    'open_queue_items', (SELECT count(*) FROM review_queue_item WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status <> 'resolved'),
    'open_queue_by_kind', (SELECT COALESCE(json_object_agg(kind, count), '{}'::json) FROM (
      SELECT kind, count(*)::int AS count FROM review_queue_item WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status <> 'resolved' GROUP BY kind
    ) q)
  )
`, `amco-snapshot-${stage}-counts`)) as Record<string, unknown>
if (database !== snapshot || counts.clients !== 1 || counts.commercial_contracts !== 1 || counts.sites !== 1
  || counts.departments !== 4 || counts.job_titles !== 4 || counts.chains !== 1 || counts.people !== 51) {
  throw new Error(`AMCO ${stage} snapshot world readback failed: ${JSON.stringify({ database, counts })}`)
}
if (stage === 'imported' && (counts.employment_contracts !== 51 || counts.imported_events !== 2530 || counts.paired_events !== 2530
  || counts.pairs !== 1265 || counts.open_badge_sightings !== 0 || counts.mapped_badge_sightings !== 51 || counts.open_queue_items !== 1021)) {
  throw new Error(`AMCO imported snapshot punch/queue readback failed: ${JSON.stringify({ database, counts })}`)
}
const output = path.join(config.runDir, 'snapshots', `${snapshot}.readback.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify({ database, stage, counts }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`AMCO SNAPSHOT READBACK PASS stage=${stage} database=${database} counts=${JSON.stringify(counts)}\n`)
