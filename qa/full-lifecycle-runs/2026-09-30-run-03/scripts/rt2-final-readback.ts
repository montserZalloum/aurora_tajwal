import { readFileSync, writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('RT-2 final readback requires guarded _open DB.')
const itemId = '01M3SBNYFB7P91YZDDH6G54PK5'
const sql = `SELECT json_build_object(
  'queue_item', (SELECT to_jsonb(q) FROM review_queue_item q WHERE q.id='${itemId}'),
  'active_pairs', (SELECT COALESCE(json_agg(json_build_object('id',pp.id,'pairing_method',pp.pairing_method,
    'duration_seconds',pp.duration_seconds,'in_event_id',pp.in_event_id,'out_event_id',pp.out_event_id,
    'superseded_by_pair_id',pp.superseded_by_pair_id)),'[]'::json) FROM punch_pair pp
    WHERE pp.id=(SELECT q.resolution_ref->>'punch_pair_id' FROM review_queue_item q WHERE q.id='${itemId}')),
  'audit_events', (SELECT COALESCE(json_agg(to_jsonb(a) ORDER BY a.id),'[]'::json) FROM audit_event a
    WHERE a.entity_id='${itemId}' OR to_jsonb(a)::text LIKE '%' || '${itemId}' || '%'),
  'paired_open_count', (SELECT count(*) FROM review_queue_item q JOIN punch_event e
    ON e.id=q.subject_ref->>'punch_event_id' JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
    JOIN LATERAL (SELECT pp.id FROM punch_pair pp WHERE pp.superseded_by_pair_id IS NULL
      AND (pp.in_event_id=e.id OR pp.out_event_id=e.id) LIMIT 1) active_pair ON true
    WHERE p.name_ar LIKE 'موظف اختبار QA-E0%' AND q.kind='unpaired_punch' AND q.status='open'
      AND e.entry_date_provisional>=DATE '2026-07-01' AND e.entry_date_provisional<DATE '2026-08-01')
)::text`
const read = readonlyQuery(sql, { name: 'rt2-final-item-pair-audit-readback', config })
const value = JSON.parse(read.result)
const mainPath = `${runDir}/data/RT2-t5-rerun.json`
const main = JSON.parse(readFileSync(mainPath, 'utf8'))
const before = main.before.pairedOpenItems.find((row: any) => row.alias === 'QA-E04' && row.date === '2026-07-22')
const pair = value.active_pairs.find((row: any) => row.superseded_by_pair_id === null)
const queue = value.queue_item
main.checks.e04PairUnchanged = Boolean(before && pair
  && before.pair_id === pair.id && before.pairing_method === pair.pairing_method
  && before.duration_seconds === pair.duration_seconds && before.in_event_id === pair.in_event_id
  && before.out_event_id === pair.out_event_id)
main.checks.legacyE04QueueOpenAfter = queue?.status === 'open'
main.checks.noPairedButOpenUnpairedItemsRemain = value.paired_open_count === 0
main.checks.systemResolutionAudited = queue?.resolved_by === 'system' && value.audit_events.length > 0
main.checks.e04AuditCountAfter = value.audit_events.length
main.finalReadback = { readonly: true, queueStatus: queue?.status, resolutionKind: queue?.resolution_kind,
  resolvedBy: queue?.resolved_by, resolutionRef: queue?.resolution_ref, auditEventCount: value.audit_events.length,
  activePair: pair ? { id: pair.id, pairing_method: pair.pairing_method, duration_seconds: pair.duration_seconds } : null,
  pairedOpenCount: value.paired_open_count }
writeFileSync(mainPath, `${JSON.stringify(main, null, 2)}\n`, { mode: 0o600 })
const output = { database: read.database, readonly: true, targetItemId: itemId, ...value, evidence: read.path }
writeFileSync(`${runDir}/data/RT2-final-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
