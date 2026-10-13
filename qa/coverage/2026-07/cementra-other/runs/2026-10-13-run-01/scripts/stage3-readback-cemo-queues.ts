import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_cemo_202607', 'tajwal_qa_cemo_202607_snap_computed_wc'].includes(config.expectedDb ?? '') || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO queue readback requires the guarded working DB or immutable computed snapshot, with configured 3590/4763 environment.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  contracts: Array<{ id: string; sourceContractId: string; contractKey: string; alias: string; contractRole: string; jobTitle: string; payRate: string }>
  persons: Array<{ id: string; alias: string; jobNumber: string; name: string }>
}
const siteId = String(world.contracts[0]?.siteId ?? '')
if (!siteId) throw new HarnessError('CONFIGURATION', 'Stage-1 world readback has no site ID.')
const raw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,'subject',COALESCE(p.name_ar,''),
    'subjectRef',qi.subject_ref,'evidence',qi.evidence,'candidates',qi.candidates,
    'personId',qi.person_id,'personName',p.name_ar,'jobNumber',p.master_job_number,
    'siteId',qi.site_id,'departmentId',qi.department_id,
    'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,
    'resolutionRef',qi.resolution_ref,'createdAt',qi.created_at
  ) ORDER BY qi.kind,qi.subject_ref->>'entry_date',qi.id),'[]'::json)::text
  FROM review_queue_item qi
  LEFT JOIN person p ON p.id=qi.person_id
  WHERE qi.period IN ('2026-07','2026-09')
    AND qi.status='open'
    AND qi.kind IN ('over_16h_person_day','attribution_ambiguous','roster_mismatch','unauthorised_overtime')
`, { name: 'stage3-cemo-queue-detail-readback', config }).result.trim()
const items = JSON.parse(raw) as Array<Record<string, unknown> & { personId?: string; subjectRef?: Record<string, unknown>; kind: string }>
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.flatMap(contract => [[contract.id, contract] as const, [contract.sourceContractId, contract] as const]))
const rows = items.map(item => {
  const person = personById.get(String(item.personId ?? item.subjectRef?.person_id ?? ''))
  const evidence = item.evidence && typeof item.evidence === 'object' ? item.evidence as Record<string, unknown> : {}
  const contractId = String(item.subjectRef?.employment_contract_id ?? item.subjectRef?.contract_id ?? evidence.employment_contract_id ?? '')
  const contract = contractById.get(contractId)
  return {
    ...item,
    alias: person?.alias ?? null,
    contractId: contractId || null,
    contractKey: contract?.contractKey ?? null,
    contractRole: contract?.contractRole ?? null,
    jobTitle: contract?.jobTitle ?? null,
    personalHourlyRate: contract?.payRate ?? null,
    entryDate: String(item.subjectRef?.entry_date ?? item.subjectRef?.date ?? item.period ?? '2026-07'),
  }
})
const byKind = Object.fromEntries([...new Set(rows.map(row => row.kind))].sort().map(kind => [kind, {
  count: rows.filter(row => row.kind === kind).length,
  items: rows.filter(row => row.kind === kind),
}]))
const report = {
  database: config.expectedDb,
  siteId,
  source: 'Read-only review_queue_item joined to site/person/department and reconciled to stage3 world-wc.json for predecessor/successor contract identifiers; final open-item state is read from immutable _snap_computed_wc.',
  totalOpenItems: rows.length,
  byKind,
  items: rows,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cemo-queue-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totalOpenItems: report.totalOpenItems, byKind: Object.fromEntries(Object.entries(byKind).map(([kind, value]) => [kind, value.count])) })}\n`)
