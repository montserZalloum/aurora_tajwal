import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('CEM05 queue status readback requires guarded main DB.')
const world = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(config.runDir, 'system/world.json'), 'utf8')) as { siteDepartment: { siteId: string; departmentId: string } }
const siteId = world.siteDepartment.siteId.replaceAll("'", "''")
const initial = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(config.runDir, 'data/stage2-cem05-queue-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; alias: string | null; entryDate: string; period: string }>; globalOver16Items: Array<{ id: string }>
}
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'siteItems',(SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'period',period,
      'resolutionKind',resolution_kind,'resolutionRef',resolution_ref,'resolutionNote',resolution_note,'personId',person_id,
      'subjectRef',subject_ref,'evidence',evidence) ORDER BY kind,period,id),'[]'::json) FROM review_queue_item
      WHERE site_id='${siteId}' AND period IN ('2026-05','2026-09') AND kind IN ('unauthorised_overtime','roster_mismatch','over_20h_span')),
    'siteCounts',(SELECT COALESCE(json_agg(json_build_object('kind',kind,'period',period,'status',status,'count',n) ORDER BY kind,period,status),'[]'::json)
      FROM (SELECT kind,period,status,count(*)::int AS n FROM review_queue_item WHERE site_id='${siteId}' AND period IN ('2026-05','2026-09')
        AND kind IN ('unauthorised_overtime','roster_mismatch','over_20h_span') GROUP BY kind,period,status) counts),
    'globalOver16Rows',(SELECT COALESCE(json_agg(json_build_object('id',id,'status',status,'period',period,'personId',person_id,'evidence',evidence,
      'resolutionKind',resolution_kind,'resolutionRef',resolution_ref) ORDER BY id),'[]'::json) FROM review_queue_item WHERE kind='over_16h_person_day' AND site_id IS NULL
      AND id IN (${initial.globalOver16Items.map(row => `'${row.id.replaceAll("'", "''")}'`).join(',')}))
  )::text
`, { name: 'stage2-cem05-postdecision-queue-readback', config })
const result = JSON.parse(raw.result.trim()) as { database: string; siteItems: Array<Record<string, any>>; siteCounts: Array<Record<string, any>>; globalOver16Rows: Array<Record<string, any>> }
if (result.database !== config.expectedDb || result.globalOver16Rows.length !== initial.globalOver16Items.length) {
  throw new HarnessError('DATABASE', `Postdecision queue readback escaped the expected database/global ID set: ${JSON.stringify({ database: result.database, globalRows: result.globalOver16Rows.length, initialGlobal: initial.globalOver16Items.length })}.`)
}
const initialIds = new Set(initial.items.map(item => item.id))
const currentIds = new Set(result.siteItems.map(item => String(item.id)))
const addedRows = result.siteItems.filter(row => !initialIds.has(String(row.id)))
const missingInitialIds = initial.items.filter(item => !currentIds.has(item.id)).map(item => ({ id: item.id, kind: item.kind, alias: item.alias, date: item.entryDate }))
const output = { database: config.expectedDb, source: 'One read-only post-decision SQL count/status check; no queue item was acknowledged or dismissed.',
  initialSiteRows: initial.items.length, initialGlobalOver16Rows: initial.globalOver16Items.length,
  postdecisionSiteRows: result.siteItems.length, addedRows, missingInitialIds, siteStatusCounts: result.siteCounts, siteItems: result.siteItems, globalOver16Rows: result.globalOver16Rows,
  statusChanges: result.siteItems.filter(row => initial.items.some(item => item.id === row.id && item.status !== row.status)).map(row => ({ id: row.id, kind: row.kind, status: row.status, resolutionKind: row.resolutionKind })),
  sqlEvidence: raw.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-postdecision-queues.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, initialSiteRows: output.initialSiteRows, postdecisionSiteRows: output.postdecisionSiteRows, addedRows: output.addedRows, missingInitialIds: output.missingInitialIds, initialGlobalOver16Rows: output.initialGlobalOver16Rows, siteStatusCounts: output.siteStatusCounts, statusChanges: output.statusChanges.length, sqlEvidence: raw.path })}\n`)
