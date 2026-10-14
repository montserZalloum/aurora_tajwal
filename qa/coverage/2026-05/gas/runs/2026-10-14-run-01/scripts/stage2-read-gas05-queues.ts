import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 T-7 queue read requires the guarded working DB and API/app ports 3620/4793.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; name: string } }; persons: Array<{ id: string; alias: string; jobNumber: string; name: string }>
  contracts: Array<{ id: string; alias: string; contractKey: string; attendanceType: string; effectiveTo: string | null }>
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gas05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorisations: { entries: Array<{ alias: string; date: string; authorisation_hours: string }> }
  rest_day_work_acceptances: { entries: Array<{ alias: string; date: string; hours: string }> }
  public_holiday_work_acceptances: { entries: Array<{ alias: string; date: string; hours: string }> }
  roster_shortfall_or_absence: { entries: Array<{ alias: string; date: string; shortfall_hours: string }> }
}
if (full.database !== config.expectedDb || full.valid !== true) throw new HarnessError('CONFIGURATION', 'Queue checkpoint requires the verified full T-5 import.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
  overview = await t7.readQueueOverview(page, { siteName: world.scope.site.name }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-gas05-queue-overview',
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
    'id',qi.id,'kind',qi.kind,'severity',qi.severity,'status',qi.status,'period',qi.period,'subjectRef',qi.subject_ref,
    'evidence',qi.evidence,'candidates',qi.candidates,'personId',qi.person_id,'personName',p.name_ar,
    'jobNumber',p.master_job_number,'siteId',qi.site_id,'departmentId',qi.department_id,
    'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolutionRef',qi.resolution_ref,'createdAt',qi.created_at
  ) ORDER BY qi.period,qi.kind,qi.subject_ref->>'entry_date',qi.id),'[]'::json)::text
  FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id
  WHERE qi.site_id='${siteId}' AND qi.status='open'
`, { name: 'stage2-gas05-t7-open-queue-readback', config })
const dbItems = JSON.parse(raw.result.trim()) as Array<Record<string, any>>
const personById = new Map(world.persons.map(row => [row.id, row]))
const contractById = new Map(world.contracts.map(row => [row.id, row]))
const dailyAliases = new Set(world.contracts.filter(row => row.attendanceType === 'يوميات').map(row => row.alias))
const key = (alias: string, date: string) => `${alias}:${date}`
const otPlan = new Map(source.overtime_authorisations.entries.map(row => [key(row.alias, row.date), row]))
const restPlan = new Map(source.rest_day_work_acceptances.entries.map(row => [key(row.alias, row.date), row]))
const phPlan = new Map(source.public_holiday_work_acceptances.entries.map(row => [key(row.alias, row.date), row]))
const rosterPlan = new Map(source.roster_shortfall_or_absence.entries.map(row => [key(row.alias, row.date), row]))
const phDates = new Set(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30'])
const items = dbItems.map(item => {
  const personId = String(item.personId ?? item.subjectRef?.person_id ?? '')
  const person = personById.get(personId)
  const evidence = item.evidence && typeof item.evidence === 'object' ? item.evidence as Record<string, unknown> : {}
  const contractId = String(item.subjectRef?.employment_contract_id ?? item.subjectRef?.contract_id
    ?? evidence.employment_contract_id ?? evidence.contract_id ?? '')
  const contract = contractById.get(contractId)
  const date = String(item.subjectRef?.entry_date ?? item.subjectRef?.date ?? evidence.entry_date ?? evidence.date ?? item.period ?? '')
  const alias = person?.alias ?? null
  const exactKey = alias ? key(alias, date) : ''
  const ruleText = String(evidence.rule_text ?? evidence.rule ?? evidence.reason ?? evidence.message ?? evidence.detail ?? item.resolutionNote ?? '') || null
  let classification = 'uncertain; rule text and source not matched; no resolution issued'
  let existingGap: string | null = null
  if (item.kind === 'unauthorised_overtime') {
    classification = otPlan.has(exactKey) ? 'our_input; exact OT excess from the synthetic source; authorize through A-17 only' : 'source_inconsistency; OT queue item has no sidecar plan; inspect before any action'
  } else if (item.kind === 'rest_day_work') {
    classification = restPlan.has(exactKey) ? 'our_input; exact positive off-pattern work; accept through T-2' : 'source_inconsistency; rest queue item has no sidecar plan; inspect before any action'
  } else if (item.kind === 'public_holiday_work' || item.kind === 'holiday_work') {
    if (phPlan.has(exactKey)) classification = 'our_input; exact Shifts PH work date from sidecar; accept through T-2'
    else if (alias && dailyAliases.has(alias) && phDates.has(date)) {
      classification = 'product; G-64 instance — legal-entity A-8 calendar overlays PH on K; accept this work through T-2 and preserve rule text'
      existingGap = 'G-64'
    } else classification = 'source_inconsistency; PH queue item has no sidecar plan or K/G-64 match; inspect before any action'
  } else if (item.kind === 'roster_mismatch') {
    if (rosterPlan.has(exactKey)) classification = 'our_input; source has no/short attendance on this rostered date and supplies no absence reason; retain, do not acknowledge'
    else if (contract?.effectiveTo === null && date > '2026-05') {
      classification = 'our_input; open-ended contract creates a post-May roster comparison; lesson 24; retain, do not acknowledge'
      existingGap = 'lesson 24'
    } else classification = 'source_inconsistency; roster mismatch has no sidecar shortfall or post-May open-ended-contract match; inspect rule text'
  } else if (['over_16h_person_day', 'over_24h_person_day'].includes(item.kind)) {
    classification = 'our_input; synthetic source hours produce this person-day total; retain with its rule text'
  } else if (['segment_conflict', 'cross_contract_overlap', 'attribution_ambiguous'].includes(item.kind)) {
    classification = 'product candidate; import attribution queue requires item detail and named lesson-8 route; no acknowledgement issued'
  }
  return { ...item, alias, contractId: contractId || null, contractKey: contract?.contractKey ?? null, entryDate: date,
    ruleText, classification, existingGap }
})
const uiByKind = Object.fromEntries(Object.entries(lists).map(([kind, value]) => [kind, { count: value.rows.length, rows: value.rows }]))
const uiCount = Object.values(lists).reduce((sum, value) => sum + value.rows.length, 0)
const byKind = Object.fromEntries([...new Set(items.map(item => item.kind))].sort().map(kind => [kind, items.filter(item => item.kind === kind)]))
const unclassified = items.filter(item => item.classification.startsWith('uncertain') || item.classification.startsWith('source_inconsistency'))
const report = {
  database: config.expectedDb, actor: 'QA-GAS05-SUPERVISOR / scoped site supervisor', site: world.scope.site.name,
  readAt: new Date().toISOString(), queueReadCheckpoint: 'one T-7 overview and one per-open-kind UI list after full import; one aggregate read-only SQL readback of all open site rows',
  overview: { totals: overview.totals, totalRowCount: overview.total_row_count, kinds: overview.kinds, uiKinds: overview.uiKinds },
  uiListsByKind: uiByKind, uiItemCount: uiCount, databaseItemCount: items.length, byKind, items, unclassified, sqlEvidence: raw.path,
  actionsTaken: 'No T-7 item was acknowledged or bulk-resolved; OT rows proceed through A-17 and rest/PH rows proceed through T-2 from the sidecar plan.'
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gas05-queue-read.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiItemCount: uiCount, databaseItemCount: items.length,
  byKind: Object.fromEntries(Object.entries(byKind).map(([kind, rows]) => [kind, rows.length])), unclassified: unclassified.length, sqlEvidence: raw.path })}\n`)
