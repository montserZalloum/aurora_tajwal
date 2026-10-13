import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type DayContract = { contract: string; salary_row: number; actual_hours: string | null }
type RefDay = { date: string; contracts: DayContract[] }
type RefEmployee = { alias: string; expected_classification_by_day: RefDay[] }
type Candidate = { employment_contract_id?: string; label_ar?: string }
type QueueItem = { id: string; kind: string; period: string; alias: string | null; entryDate: string; contractId: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO T-7 attribution assignment requires the guarded DB and 3590/4763 stack.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: RefEmployee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  contracts: Array<{ id: string; alias: string; salaryRow: number; contractKey: string; contractRole: string; payRate: string }>
  persons: Array<{ id: string; alias: string }>
}
const queueReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cemo-queue-details.json'), 'utf8')) as { items: QueueItem[] }
const refDayByKey = new Map(expected.employees.flatMap(employee => employee.expected_classification_by_day.map(day => [`${employee.alias}:${day.date}`, day] as const)))
const contractByRow = new Map(world.contracts.map(contract => [`${contract.alias}:${contract.salaryRow}`, contract]))
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const items = queueReadback.items.filter(item => item.kind === 'attribution_ambiguous' && item.period === '2026-07')
const plan = items.flatMap(item => {
  const day = refDayByKey.get(`${item.alias}:${item.entryDate}`)
  const positive = day?.contracts.filter(row => row.actual_hours !== null && Number(row.actual_hours) > 0) ?? []
  if (positive.length !== 1) return []
  const source = positive[0]!
  const contract = contractByRow.get(`${item.alias}:${source.salary_row}`)
  const person = personByAlias.get(String(item.alias))
  if (!contract || !person) throw new HarnessError('CONFIGURATION', `CEMO attribution source row does not map to a contract: ${item.alias} ${item.entryDate} row ${source.salary_row}.`)
  return [{ itemId: item.id, alias: String(item.alias), personId: person.id, date: item.entryDate,
    contractId: contract.id, contractKey: contract.contractKey, salaryRow: source.salary_row,
    expectedHours: Number(source.actual_hours), rateJodPerHour: contract.payRate }]
})
if (items.length !== 16 || plan.length !== 6) {
  throw new HarnessError('CONFIGURATION', `CEMO attribution resolution expects 16 July ambiguity items and six single-contract source days; got ${items.length} / ${plan.length}.`)
}
const overlappingDays = items.filter(item => !plan.some(row => row.itemId === item.id)).map(item => ({
  id: item.id, alias: item.alias, date: item.entryDate, reason: 'multiple positive P/S contract rows; one-contract day route would misattribute a segment',
}))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, row] of plan.entries()) {
    const priorRaw = readonlyQuery(`
      SELECT json_build_object('status',status,'resolutionKind',resolution_kind,
        'contractId',resolution_ref->>'employment_contract_id')::text
      FROM review_queue_item WHERE id='${row.itemId.replaceAll("'", "''")}'
    `, { name: `stage2-cemo-attribution-prior-${row.alias}-${row.date}`, config }).result.trim()
    const prior = priorRaw ? JSON.parse(priorRaw) as { status: string; resolutionKind: string | null; contractId: string | null } : null
    if (prior?.status === 'resolved') {
      if (prior.resolutionKind !== 'assigned_contract' || prior.contractId !== row.contractId) {
        throw new HarnessError('DATABASE', `Previously resolved CEMO item differs from the unique workbook contract for ${row.alias} ${row.date}: ${JSON.stringify(prior)}.`)
      }
      outcomes.push({ ...row, result: 'already-assigned-matching', ...prior })
      continue
    }
    if (!prior || prior.status !== 'open') throw new HarnessError('DATABASE', `CEMO item ${row.itemId} is missing or not open before its one-contract resolution.`)
    const detail = await t7.openDeepLinkedItem(page, { id: row.itemId }, { config })
    if (detail.kind !== 'attribution_ambiguous') throw new HarnessError('DATABASE', `T-7 item ${row.itemId} no longer reports attribution_ambiguous.`)
    const candidates = Array.isArray(detail.contract_candidates) ? detail.contract_candidates as Candidate[] : []
    const candidate = candidates.filter(option => option.employment_contract_id === row.contractId)
    if (candidate.length !== 1 || !candidate[0]?.label_ar) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 does not expose exactly one candidate label for ${row.contractKey} on ${row.date}: ${JSON.stringify(candidates)}.`)
    }
    const result = await t7.assignAttributionCandidate(page, { itemId: row.itemId, contractLabel: candidate[0].label_ar }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage2-t7-cemo-first-unambiguous-friday-assignment' }
      : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-7 attribution assignment failed for ${row.alias} ${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    const assignedRaw = readonlyQuery(`
      SELECT json_build_object('item',json_build_object('id',qi.id,'status',qi.status,'resolutionKind',qi.resolution_kind,
          'contractId',qi.resolution_ref->>'employment_contract_id'),
        'pairs',COALESCE((SELECT json_agg(json_build_object('id',pp.id,'contractId',pp.employment_contract_id,
          'date',pp.entry_date::text,'durationSeconds',pp.duration_seconds,
          'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
          'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS')) ORDER BY pp.in_at)
          FROM punch_pair pp WHERE pp.person_id='${row.personId}' AND pp.entry_date=DATE '${row.date}'
            AND pp.superseded_by_pair_id IS NULL AND pp.employment_contract_id IS NOT NULL),'[]'::json))::text
      FROM review_queue_item qi WHERE qi.id='${row.itemId.replaceAll("'", "''")}'
    `, { name: `stage2-cemo-attribution-assignment-readback-${row.alias}-${row.date}`, config }).result.trim()
    const readback = JSON.parse(assignedRaw) as {
      item: { id: string; status: string; resolutionKind: string; contractId: string }
      pairs: Array<{ id: string; contractId: string; durationSeconds: number; date: string }>
    }
    if (readback.item.status !== 'resolved' || readback.item.resolutionKind !== 'assigned_contract'
      || readback.item.contractId !== row.contractId || !readback.pairs.length
      || readback.pairs.some(pair => pair.contractId !== row.contractId)
      || readback.pairs.reduce((sum, pair) => sum + pair.durationSeconds, 0) !== row.expectedHours * 3600) {
      throw new HarnessError('DATABASE', `CEMO one-contract attribution readback mismatch for ${row.alias} ${row.date}: ${JSON.stringify(readback)}.`)
    }
    outcomes.push({ ...row, contractLabel: candidate[0].label_ar, action: result, readback })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const unresolved = items.filter(item => !plan.some(row => row.itemId === item.id))
const output = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-7 owning queue role',
  source: 'Only dates where the REF day has positive hours for exactly one contract were assigned through the named person-day route.',
  expectedAmbiguityItems: items.length, assignedMatchingSourceContract: outcomes.length,
  assignedHours: plan.reduce((sum, row) => sum + row.expectedHours, 0),
  leftOpenBecauseMultipleContractsWorked: overlappingDays,
  outcomes, unresolvedIds: unresolved.map(item => item.id),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cemo-unambiguous-attribution.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, expectedAmbiguityItems: output.expectedAmbiguityItems, assignedMatchingSourceContract: output.assignedMatchingSourceContract, assignedHours: output.assignedHours, unresolvedCount: unresolved.length, leftOpenBecauseMultipleContractsWorked: overlappingDays })}\n`)
