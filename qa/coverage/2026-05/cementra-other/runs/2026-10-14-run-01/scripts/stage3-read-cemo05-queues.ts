import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type Person = { id: string; alias: string; jobNumber: string; name: string }
type Contract = { id: string; alias: string; contractKey: string; contractRole: string; salaryRow: number }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo05_202605' || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 T-7 queue read requires the guarded working DB and API/app ports 3610/4783.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; name: string } }; persons: Person[]; contracts: Contract[]
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cemo05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
if (full.database !== config.expectedDb || full.valid !== true) throw new HarnessError('CONFIGURATION', 'Queue checkpoint requires the verified full T-5 import.')
const priorQueue = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cemo05-queue-read.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; period: string; alias?: string | null; contractId?: string | null; contractKey?: string | null; entryDate?: string; salaryRow?: number | null }>
}
const targetOtIds = priorQueue.items.filter(item => item.kind === 'unauthorised_overtime' && item.period === '2026-05').map(item => item.id)
if (targetOtIds.length !== 51) throw new HarnessError('CONFIGURATION', `Attempt2 T-7 readback expected 51 imported OT queue IDs; got ${targetOtIds.length}.`)
const targetOtIdsSql = targetOtIds.map(id => `'${String(id).replaceAll("'", "''")}'`).join(',')
const priorOtById = new Map(priorQueue.items.map(item => [item.id, item]))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-CEMO05-SUPERVISOR' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'QA-CEMO05-SUPERVISOR', config)
  overview = await t7.readQueueOverview(page, { siteName: world.scope.site.name }, {
    config, evidence: 'shot', evidenceKey: 'stage3-t7-cemo05-queue-overview',
  })
  const visibleKinds = new Set(overview.uiKinds.map(row => row.kind))
  const openKinds = overview.kinds.filter(row => Number(row.open_count ?? 0) > 0).map(row => row.kind)
  for (const kind of openKinds) {
    if (!visibleKinds.has(kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 reports open ${kind}, but the queue UI has no visible kind filter.`)
    lists[kind] = await t7.listQueueByKind(page, { kind, siteName: world.scope.site.name }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const siteId = world.scope.site.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,'subjectRef',qi.subject_ref,
    'evidence',qi.evidence,'candidates',qi.candidates,'personId',qi.person_id,'personName',p.name_ar,
    'jobNumber',p.master_job_number,'siteId',qi.site_id,'departmentId',qi.department_id,
    'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolutionRef',qi.resolution_ref,'createdAt',qi.created_at
  ) ORDER BY qi.period,qi.kind,qi.subject_ref->>'entry_date',qi.id),'[]'::json)::text
  FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id
  WHERE qi.site_id='${siteId}' AND qi.status='open'
`, { name: 'stage3-cemo05-t7-open-queue-readback', config })
const dbItems = JSON.parse(raw.result.trim()) as Array<Record<string, any>>
const personById = new Map(world.persons.map(row => [row.id, row]))
const contractById = new Map(world.contracts.map(row => [row.id, row]))
const items = dbItems.map(item => {
  const personId = String(item.personId ?? item.subjectRef?.person_id ?? '')
  const person = personById.get(personId)
  const evidence = item.evidence && typeof item.evidence === 'object' ? item.evidence as Record<string, unknown> : {}
  const contractId = String(item.subjectRef?.employment_contract_id ?? item.subjectRef?.contract_id
    ?? evidence.employment_contract_id ?? evidence.contract_id ?? '')
  const contract = contractById.get(contractId)
  const date = String(item.subjectRef?.entry_date ?? item.subjectRef?.date ?? evidence.entry_date ?? item.period ?? '')
  let classification = 'uncertain (synthetic); inspect the item text before any decision'
  if (item.kind === 'unauthorised_overtime') classification = 'our_input; exact workbook excess; authorize via the named A-17 path only'
  else if (item.kind === 'roster_mismatch') classification = 'our_input; source has a blank/short KK day or an open-ended contract beyond May; retain, do not bulk-acknowledge'
  else if (['over_16h_person_day', 'over_24h_person_day'].includes(item.kind)) classification = 'our_input; synthetic source hours create this person-day total; retain absent a named required route'
  else if (['rest_day_work', 'public_holiday_work', 'holiday_work'].includes(item.kind)) {
    classification = ['2026-05-01', '2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30'].includes(date)
      ? 'finding candidate; inspect rule text, accept ordinary KK work through the named route; cite G-64 if a PH overlay caused the item'
      : 'uncertain; inspect rule text and classify before action'
  } else if (['segment_conflict', 'cross_contract_overlap', 'attribution_ambiguous'].includes(item.kind)) {
    classification = 'product candidate until item detail and named route are read back; check G-62/G-64 before proposing a gap'
  }
  return { ...item, alias: person?.alias ?? null, contractId: contractId || null, contractKey: contract?.contractKey ?? null,
    contractRole: contract?.contractRole ?? null, salaryRow: contract?.salaryRow ?? null, entryDate: date, classification,
    ruleText: String(evidence.rule_text ?? evidence.rule ?? evidence.reason ?? evidence.message ?? evidence.detail ?? '') || null }
})
const otRaw = readonlyQuery(
  "SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'period',period,'resolutionKind',resolution_kind,'resolutionNote',resolution_note,'resolutionRef',resolution_ref) ORDER BY id),'[]'::json)::text FROM review_queue_item WHERE id::text=ANY(ARRAY[" + targetOtIdsSql + "]::text[])",
  { name: 'stage3-cemo05-t7-ot-closure-readback', config })
const overtimeRowsRaw = JSON.parse(otRaw.result.trim()) as Array<Record<string, any>>
const overtimeRows = overtimeRowsRaw.map(row => {
  const prior = priorOtById.get(String(row.id))
  return { ...row, alias: prior?.alias ?? null, contractId: prior?.contractId ?? null, contractKey: prior?.contractKey ?? null,
    salaryRow: prior?.salaryRow ?? null, entryDate: prior?.entryDate ?? null }
})
const overtimeStatuses = Object.fromEntries([...new Set(overtimeRows.map(row => String(row.status)))].sort().map(status => [status, overtimeRows.filter(row => row.status === status).length]))
const overtimeAuthorizationReadback = { expectedCount: 51, readbackCount: overtimeRows.length,
  closedCount: overtimeRows.filter(row => row.status !== 'open').length, statuses: overtimeStatuses,
  valid: overtimeRows.length === 51 && overtimeRows.every(row => row.status !== 'open'), rows: overtimeRows, sqlEvidence: otRaw.path }
const over16OverviewCount = Number(overview.kinds.find(row => row.kind === 'over_16h_person_day')?.open_count ?? 0)
const over16ListCount = lists['over_16h_person_day']?.rows.length ?? 0
const over16DatabaseOpenCount = items.filter(row => row.kind === 'over_16h_person_day' && row.period === '2026-05' && row.status === 'open').length
const over16Discrepancy = { overviewCount: over16OverviewCount, uiListCount: over16ListCount, databaseOpenCount: over16DatabaseOpenCount,
  classification: over16OverviewCount !== over16ListCount || over16OverviewCount !== over16DatabaseOpenCount
    ? 'uncertain; overview count still differs from the returned list and/or open-row readback'
    : 'no count/list discrepancy on this readback' }
const uiByKind = Object.fromEntries(Object.entries(lists).map(([kind, value]) => [kind, { count: value.rows.length, rows: value.rows }]))
const uiCount = Object.values(lists).reduce((sum, value) => sum + value.rows.length, 0)
const byKind = Object.fromEntries([...new Set(items.map(item => item.kind))].sort().map(kind => [kind, items.filter(item => item.kind === kind)]))
const report = {
  database: config.expectedDb, actor: 'QA-CEMO05-SUPERVISOR / scoped site supervisor', site: world.scope.site.name,
  readAt: new Date().toISOString(), queueReadCheckpoint: 'one T-7 overview and one per-open-kind list after PM OT authorizations; one open-item SQL read plus exact OT closure readback',
  overview: { totals: overview.totals, totalRowCount: overview.total_row_count, kinds: overview.kinds, uiKinds: overview.uiKinds },
  overtimeAuthorizationReadback, over16Discrepancy,
  uiListsByKind: uiByKind, uiItemCount: uiCount, databaseItemCount: items.length, byKind, items, sqlEvidence: [raw.path, otRaw.path],
  actionsTaken: 'No bulk acknowledgment; the exact 51 OT items were authorized through A-17 by U-140 before this read.'
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-cemo05-queue-read.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiItemCount: report.uiItemCount, databaseItemCount: items.length,
  byKind: Object.fromEntries(Object.entries(byKind).map(([kind, rows]) => [kind, rows.length])), sqlEvidence: raw.path })}\n`)
