import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 queue readback requires the guarded main DB and ports 3600/4773.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; personId: string; jobNumber: string; contract: { contractId: string } }>
}
const uiRead = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-t7-cem05-queues.json'), 'utf8')) as {
  listsByKind: Record<string, { rows: Array<{ id: string; kind: string }> }>
  openKindTotal: number
  totalListItems: number
}
const { siteId, departmentId } = world.siteDepartment
if (!siteId || !departmentId) throw new HarnessError('CONFIGURATION', 'Accepted CEM05 world has no site/department IDs.')
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'siteId','${siteId.replaceAll("'", "''")}','departmentId','${departmentId.replaceAll("'", "''")}',
    'items',COALESCE((SELECT json_agg(json_build_object(
      'id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
      'subject',COALESCE(p.name_ar,''),'subjectRef',qi.subject_ref,'evidence',qi.evidence,'candidates',qi.candidates,
      'personId',qi.person_id,'personName',p.name_ar,'jobNumber',p.master_job_number,
      'siteId',qi.site_id,'departmentId',qi.department_id,'departmentName',d.name_ar,
      'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolutionRef',qi.resolution_ref,
      'createdAt',qi.created_at
    ) ORDER BY qi.kind,qi.period,qi.subject_ref->>'entry_date',qi.id)
      FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id LEFT JOIN department d ON d.id=qi.department_id
      WHERE qi.site_id='${siteId.replaceAll("'", "''")}' AND qi.status='open'), '[]'::json),
    'countsByKind',COALESCE((SELECT json_agg(json_build_object('kind',counts.kind,'status',counts.status,'period',counts.period,'count',counts.count)
      ORDER BY counts.kind,counts.period,counts.status)
      FROM (SELECT kind,status,period,count(*)::int AS count FROM review_queue_item WHERE site_id='${siteId.replaceAll("'", "''")}' GROUP BY kind,status,period) counts),'[]'::json),
    'globalCountsByKind',COALESCE((SELECT json_agg(json_build_object('kind',counts.kind,'status',counts.status,'count',counts.count)
      ORDER BY counts.kind,counts.status)
      FROM (SELECT kind,status,count(*)::int AS count FROM review_queue_item GROUP BY kind,status) counts),'[]'::json),
    'globalOver16Items',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'siteId',qi.site_id,'period',qi.period,'personId',qi.person_id,
      'personName',p.name_ar,'entryDate',COALESCE(qi.subject_ref->>'entry_date',qi.evidence->>'entry_date'),'evidence',qi.evidence)
      ORDER BY qi.site_id,qi.period,qi.id)
      FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id WHERE qi.kind='over_16h_person_day' AND qi.status='open'),'[]'::json)
  )::text
`, { name: 'stage2-cem05-queue-db-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; siteId: string; departmentId: string
  items: Array<Record<string, unknown> & { id: string; kind: string; period: string | null; personId: string | null; subjectRef: Record<string, unknown> | null; evidence: Record<string, unknown> | null }>
  countsByKind: Array<{ kind: string; status: string; period: string | null; count: number }>
  globalCountsByKind: Array<{ kind: string; status: string; count: number }>
  globalOver16Items: Array<Record<string, unknown>>
}
const personById = new Map(world.persons.map(person => [person.personId, person]))
const items = readback.items.map(item => {
  const person = personById.get(String(item.personId ?? item.subjectRef?.person_id ?? ''))
  const subjectRef = item.subjectRef ?? {}
  const evidence = item.evidence ?? {}
  return {
    ...item,
    alias: person?.alias ?? null,
    contractId: String(subjectRef.employment_contract_id ?? subjectRef.contract_id ?? evidence.employment_contract_id ?? '') || null,
    entryDate: String(subjectRef.entry_date ?? subjectRef.date ?? evidence.entry_date ?? item.period ?? ''),
  }
})
const dbCounts = new Map<string, number>()
for (const item of items) dbCounts.set(item.kind, (dbCounts.get(item.kind) ?? 0) + 1)
const uiRows = Object.values(uiRead.listsByKind).flatMap(value => value.rows)
const uiIds = new Set(uiRows.map(row => row.id))
const dbIds = new Set(items.map(item => item.id))
const report = {
  database: config.expectedDb,
  actor: 'Read-only database verification after U-140 T-7 screen read',
  siteId,
  departmentId,
  source: 'review_queue_item joined to current person and department; alias reconciled to the accepted system/world.json. UI and DB queue IDs compared by exact ID.',
  uiReadCounts: { openKindTotal: uiRead.openKindTotal, listedItems: uiRead.totalListItems, uniqueListedIds: uiIds.size },
  databaseOpenItems: items.length,
  databaseCountsByKind: Object.fromEntries([...dbCounts.entries()].sort(([a], [b]) => a.localeCompare(b))),
  uiMissingIds: items.filter(item => !uiIds.has(item.id)).map(item => ({ id: item.id, alias: item.alias, date: item.entryDate, kind: item.kind, period: item.period })),
  uiExtraIds: [...uiIds].filter(id => !dbIds.has(id)),
  countsByKind: readback.countsByKind,
  globalCountsByKind: readback.globalCountsByKind,
  globalOver16Items: readback.globalOver16Items,
  items,
  sqlEvidence: raw.path,
}
if (readback.database !== config.expectedDb) throw new HarnessError('DATABASE', `Queue readback escaped the guarded DB: ${readback.database}.`)
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-queue-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, databaseOpenItems: items.length, databaseCountsByKind: report.databaseCountsByKind,
  uiReadCounts: report.uiReadCounts, uiMissingCount: report.uiMissingIds.length, uiMissingSample: report.uiMissingIds.slice(0, 8), uiExtraIds: report.uiExtraIds, sqlEvidence: raw.path })}\n`)
