import type { SecondsObject, SuggestQuery, SuggestResponse, SuggestedFillRow } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { rosterDays, suggestedSecondsFor } from '../../rostering/index.js'
import type { SuggestService } from '../index.js'
import { deriveDayKind, hoursOf, scopedByLegalEntity } from './grid-support.js'
import { suggestedSegmentsForDate } from './suggested-segments.js'

/**
 * `POST /attendance/suggest?department=&date=` (§2.10; P3-T11c). A thin wrapper over
 * `operations/rostering`'s `rosterDays()` (PD-118) — never a fourth walk over the
 * override-first precedence. Every seconds figure below is `roster.roster_seconds` read
 * straight off that function's own answer; nothing here recomputes a shift length.
 *
 * `query.contract` narrows to one contract (a single-cell suggestion); omitted, it answers
 * for every contract of the department on that date (Ctrl+D's fill-the-column call).
 */

type ContractRow = { employment_contract_id: string; person_id: string; person_name_ar: string }

async function loadOrderedContracts(
  ctx: ScopeContext,
  query: SuggestQuery,
): Promise<ContractRow[]> {
  const filters = [
    'ec.department_id = $1',
    'ec.effective_from <= $2',
    '(ec.effective_to IS NULL OR ec.effective_to > $2)',
  ]
  const values: unknown[] = [query.department, query.date]
  if (query.contract !== undefined) {
    filters.push(`ec.id = $${values.length + 1}`)
    values.push(query.contract)
  }

  const contractsInner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, p.name_ar AS person_name_ar
          FROM employment_contract ec
          JOIN person p ON p.id = ec.person_id
         WHERE ${filters.join(' AND ')}
      `,
      values,
    },
    ctx,
    'ec.legal_entity_id',
  )
  const contractsQuery = {
    text: `SELECT * FROM (${contractsInner.text}) contracts ORDER BY person_name_ar, employment_contract_id`,
    values: contractsInner.values,
  }
  const { rows } = await appPool().query<ContractRow>(contractsQuery.text, contractsQuery.values)
  return rows
}

/** Existing records on this one date, for the contracts in scope — the fill's own "a cell
 *  already holding a record" signal (`grid.ts:648-649`). Never used to withhold a row; only
 *  to report `record_id` on it. */
async function loadRecordIds(
  ctx: ScopeContext,
  contractIds: readonly string[],
  date: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (contractIds.length === 0) return map
  const query = scopedByLegalEntity(
    {
      text: `SELECT employment_contract_id, id
               FROM attendance_record
              WHERE employment_contract_id = ANY($1) AND entry_date = $2`,
      values: [contractIds, date],
    },
    ctx,
    'legal_entity_id',
  )
  const { rows } = await appPool().query<{ employment_contract_id: string; id: string }>(
    query.text,
    query.values,
  )
  for (const row of rows) map.set(row.employment_contract_id, row.id)
  return map
}

const EMPTY_RESPONSE = (query: SuggestQuery): SuggestResponse => ({
  department_id: query.department,
  date: query.date,
  rows: [],
  total_row_count: 0,
  totals: { suggested_seconds: { seconds: 0 }, with_suggestion: 0, without_suggestion: 0 },
})

async function suggest(ctx: ScopeContext, query: SuggestQuery): Promise<SuggestResponse> {
  // `grid.service.ts`'s own `departmentQuery` read, for parity: a foreign or non-existent
  // department is not an error here (`suggest`, like `grid()`, is a query filter, never a
  // by-id route — §4's tenancy section owes it no probe) — it is an empty answer, and reading
  // the row explicitly says so rather than leaving it an accident of the contracts join
  // returning nothing.
  const departmentQuery = scopedByLegalEntity(
    { text: 'SELECT name_ar FROM department WHERE id = $1', values: [query.department] },
    ctx,
    'legal_entity_id',
  )
  const { rows: departmentRows } = await appPool().query<{ name_ar: string }>(
    departmentQuery.text,
    departmentQuery.values,
  )
  if (departmentRows.length === 0) return EMPTY_RESPONSE(query)

  const contracts = await loadOrderedContracts(ctx, query)
  const contractIds = contracts.map((row) => row.employment_contract_id)

  // `rosterDays` for `kind`/`pattern_code`/`source` (the walk's own explanation of the day);
  // `suggestedSecondsFor` — already exported by `operations/rostering` — for the SECONDS
  // value itself, rather than re-deriving "day_kind === 'work' → roster_seconds" inline here,
  // which is that same function's own body restated a second time.
  const [roster, suggestedByContract, recordIds, suggestedSegments] = await Promise.all([
    rosterDays(contractIds, query.date, query.date, 'payroll'),
    suggestedSecondsFor(contractIds, query.date),
    loadRecordIds(ctx, contractIds, query.date),
    // PD-673 R5, batched across the whole column. The two roster reads and this one ride the
    // same `Promise.all` the endpoint already had, so a Ctrl+D fill over a department still
    // costs one round trip on threads it already has.
    suggestedSegmentsForDate(contracts, query.date),
  ])
  const rosterByContract = new Map(roster.map((day) => [day.employment_contract_id, day]))

  const rows: SuggestedFillRow[] = contracts.map((contract) => {
    const day = rosterByContract.get(contract.employment_contract_id) ?? null
    const suggestedSeconds = suggestedByContract.get(contract.employment_contract_id) ?? null
    // The segments and the seconds are INDEPENDENT answers and are reported as such: a
    // boundary half-day has six suggested hours and a `window_length_mismatch` with no
    // segments, which is honest — «the roster thinks you worked six hours» and «the roster
    // can name you a start and an end» are different questions. Neither field is derived from
    // the other, so the endpoint cannot accidentally offer a segment set that disagrees with
    // the number beside it without the reason saying so.
    const segments = suggestedSegments.get(contract.employment_contract_id) ?? { segments: null, reason: 'not_rostered' as const }
    return {
      employment_contract_id: contract.employment_contract_id,
      person_id: contract.person_id,
      name_ar: contract.person_name_ar,
      suggested_seconds: suggestedSeconds !== null ? { seconds: suggestedSeconds } : null,
      suggested_hours: suggestedSeconds !== null ? hoursOf(suggestedSeconds) : null,
      // `recordOutOfRoster` is always `false` here (third argument): `suggest` reads the
      // ROSTER's own day kind, never a record's `out_of_roster` — no record need exist yet
      // for a suggestion to be offered, and this endpoint never reads one for this purpose.
      kind: deriveDayKind(day?.day_kind ?? null, false, query.date),
      pattern_code: day?.pattern_code ?? null,
      pattern_name_ar: day?.pattern_name_ar ?? null,
      source: day?.source ?? 'none',
      record_id: recordIds.get(contract.employment_contract_id) ?? null,
      segments: segments.segments,
      reason: segments.reason,
    }
  })

  const withSuggestion = rows.filter((row) => row.suggested_seconds !== null)
  const suggestedSecondsTotal: SecondsObject = {
    seconds: withSuggestion.reduce((sum, row) => sum + (row.suggested_seconds?.seconds ?? 0), 0),
  }

  return {
    department_id: query.department,
    date: query.date,
    rows,
    total_row_count: rows.length,
    totals: {
      suggested_seconds: suggestedSecondsTotal,
      with_suggestion: withSuggestion.length,
      without_suggestion: rows.length - withSuggestion.length,
    },
  }
}

export function createSuggestServiceImpl(): SuggestService {
  return { suggest }
}
