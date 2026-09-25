import type {
  BreakdownEntry,
  RequiredHoursQuery,
  RequiredHoursResponse,
  RosterHoursQuery,
  RosterHoursResponse,
  ListTransitionDaysQuery,
  TransitionDayListTotals,
  TransitionDayRow,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import type { ListResult, RefreshScope } from '../index.js'
import { absenceReductionKey, absenceReductionsFor, NoAbsences } from './absence-source.js'
import { refreshProjection } from './refresh.js'
import { rosterDays } from './roster-day.js'
import { monthWindow } from '../pattern-support.js'

/**
 * The read side of the two projections and R-11's `/transition-days` (spec §4). P2-T09.
 *
 * `/required-hours` and `/roster-hours` are the READ-ONLY half of PRD-INV-2: there is no
 * PUT here and no service method below takes a `RequiredHours`/`RosterHours` value as a
 * parameter. Both MATERIALISE their own answer before reading it back — "the interactive
 * path awaits its own refresh" (spec §2.4) — by opening a transaction, calling
 * `refreshRosteringProjection(tx, scope)` inside it (mechanism 2's own contract: the
 * refresh runs in ITS caller's transaction), and reading `rostering_projection` back on the
 * SAME transaction before it commits, so a reader never sees a month the refresh it just
 * asked for has not finished writing.
 *
 * `/transition-days` needs none of that: `transition_day_override` is a FACT the flip
 * already wrote (migration 0200), not a cache, so this is a plain scoped read.
 */

/** legal_entity only — the same reasoning `assignment.service.ts`'s `SCOPE_COLUMNS` gives:
 *  naming `department` here would make every context that grants no department scope (every
 *  staff context the phase-1/2 fixtures build) answer with no rows at all. */
const CONTRACT_SCOPE_COLUMNS = { legal_entity: 'ec.legal_entity_id' } as const
const TRANSITION_SCOPE_COLUMNS = { legal_entity: 't.legal_entity_id' } as const

type ResolvedContract = {
  id: string
  person_id: string
  person_name_ar: string
  master_job_number: string | null
}

/** Employment contracts matching the query's filters, inside the caller's scope. */
async function resolveContracts(
  ctx: ScopeContext,
  filters: { person?: string; contract?: string; department?: string; site?: string; client?: string },
): Promise<ResolvedContract[]> {
  const clauses: string[] = []
  const values: unknown[] = []

  if (filters.contract) {
    values.push(filters.contract)
    clauses.push(`ec.id = $${values.length}`)
  }
  if (filters.person) {
    values.push(filters.person)
    clauses.push(`ec.person_id = $${values.length}`)
  }
  if (filters.department) {
    values.push(filters.department)
    clauses.push(`ec.department_id = $${values.length}`)
  }
  if (filters.site) {
    values.push(filters.site)
    clauses.push(`ec.site_id = $${values.length}`)
  }
  if (filters.client) {
    values.push(filters.client)
    clauses.push(`ec.site_id IN (SELECT s.id FROM site s WHERE s.client_id = $${values.length})`)
  }

  const base = {
    text: `SELECT ec.id, ec.person_id, p.name_ar AS person_name_ar, p.master_job_number
             FROM employment_contract ec JOIN person p ON p.id = ec.person_id${
      clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''
    }`,
    values,
  }
  const query = scoped(base, ctx, CONTRACT_SCOPE_COLUMNS)
  const { rows } = await appPool().query<ResolvedContract>(`${query.text} ORDER BY ec.id`, query.values)
  return rows
}

type ProjectionRow = {
  employment_contract_id: string
  period: string
  face: 'payroll' | 'billing'
  required_seconds: number
  roster_seconds: number
  employed_days: number
  breakdown: BreakdownEntry[]
  computed_at: string
  inputs_hash: string
}

/** Refreshes `scope`'s (contract, period) pairs inside their own transaction, then reads
 *  the rows straight back — the materialise-then-read pair every projection read is. */
async function refreshThenRead(
  contractIds: readonly string[],
  period: string,
  face: 'payroll' | 'billing',
  absenceReductionSeconds: Readonly<Record<string, number>>,
): Promise<ProjectionRow[]> {
  if (contractIds.length === 0) return []

  const scope: RefreshScope = { contractIds, periods: [period], absenceReductionSeconds }
  return withTransaction(async (tx) => {
    await refreshProjection(tx, scope)
    const { rows } = await tx.query<ProjectionRow>(
      `SELECT employment_contract_id, period::text AS period, face, required_seconds,
              roster_seconds, employed_days, breakdown, computed_at::text AS computed_at,
              inputs_hash
         FROM rostering_projection
        WHERE employment_contract_id = ANY($1::text[]) AND period = $2 AND face = $3
        ORDER BY employment_contract_id`,
      [[...contractIds], period, face],
    )
    const window = monthWindow(period)
    const days = await rosterDays(contractIds, window.start, window.end, face, tx)
    const patternNames = new Map(
      days
        .filter((day) => day.pattern_code !== null)
        .map((day) => [`${day.employment_contract_id}|${day.date}`, day.pattern_name_ar]),
    )
    return rows.map((row) =>
      Object.assign({}, row, {
        breakdown: row.breakdown.map((entry) => ({
          ...entry,
          pattern_name_ar:
            entry.pattern_code === null
              ? null
              : patternNames.get(`${row.employment_contract_id}|${entry.date}`) ?? null,
        })),
      }),
    )
  })
}

export async function requiredHours(
  ctx: ScopeContext,
  query: RequiredHoursQuery,
): Promise<ListResult<RequiredHoursResponse>> {
  const contracts = await resolveContracts(ctx, {
    person: query.person,
    contract: query.contract,
    department: query.department,
    site: query.site,
    client: query.client,
  })
  const contractIds = contracts.map((c) => c.id)
  const contractOf = new Map(contracts.map((c) => [c.id, c]))

  const reductions = await absenceReductionsFor(NoAbsences, contractIds, [query.period])
  const rows = await refreshThenRead(contractIds, query.period, query.face, reductions)

  const responses: RequiredHoursResponse[] = rows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    person_id: contractOf.get(row.employment_contract_id)?.person_id ?? '',
    person_name_ar: contractOf.get(row.employment_contract_id)?.person_name_ar,
    master_job_number: contractOf.get(row.employment_contract_id)?.master_job_number ?? null,
    period: row.period,
    face: row.face,
    required: { seconds: row.required_seconds },
    employed_days: row.employed_days,
    absence_reduction: {
      seconds: reductions[absenceReductionKey(row.employment_contract_id, row.period)] ?? 0,
    },
    absence_source: NoAbsences.name,
    breakdown: row.breakdown,
    computed_at: row.computed_at,
    inputs_hash: row.inputs_hash,
  }))

  return {
    rows: responses,
    total_row_count: responses.length,
    totals: {
      required_seconds_total: responses.reduce((sum, row) => sum + row.required.seconds, 0),
      public_holiday_affected_count: responses.reduce(
        (sum, row) => sum + row.breakdown.filter((entry) => entry.day_kind === 'public_holiday').length,
        0,
      ),
    },
  }
}

export async function rosterHours(
  ctx: ScopeContext,
  query: RosterHoursQuery,
): Promise<ListResult<RosterHoursResponse>> {
  const contracts = await resolveContracts(ctx, {
    person: query.person,
    contract: query.contract,
    department: query.department,
    site: query.site,
    client: query.client,
  })
  const contractIds = contracts.map((c) => c.id)
  const contractOf = new Map(contracts.map((c) => [c.id, c]))

  // `roster_hours` takes no `face` (spec §2.4, gate row): it is what the PATTERN demanded
  // of the man, always the payroll walk — a client's billing preference is never a term of
  // BR-6a's rest proration. The refresh still materialises both faces (one set-oriented
  // pass); this reads only the payroll-face row.
  const reductions = await absenceReductionsFor(NoAbsences, contractIds, [query.period])
  const rows = await refreshThenRead(contractIds, query.period, 'payroll', reductions)

  const responses: RosterHoursResponse[] = rows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    person_id: contractOf.get(row.employment_contract_id)?.person_id ?? '',
    person_name_ar: contractOf.get(row.employment_contract_id)?.person_name_ar,
    master_job_number: contractOf.get(row.employment_contract_id)?.master_job_number ?? null,
    period: row.period,
    roster: { seconds: row.roster_seconds },
    employed_days: row.employed_days,
    breakdown: row.breakdown,
    computed_at: row.computed_at,
    inputs_hash: row.inputs_hash,
  }))

  return {
    rows: responses,
    total_row_count: responses.length,
    totals: {
      roster_seconds_total: responses.reduce((sum, row) => sum + row.roster.seconds, 0),
    },
  }
}

export async function transitionDays(
  ctx: ScopeContext,
  query: ListTransitionDaysQuery,
): Promise<ListResult<TransitionDayRow>> {
  const clauses: string[] = []
  const values: unknown[] = []

  if (query['contract']) {
    values.push(query['contract'])
    clauses.push(`t.employment_contract_id = $${values.length}`)
  }
  if (query['department']) {
    values.push(query['department'])
    clauses.push(`ec.department_id = $${values.length}`)
  }
  if (query['period']) {
    values.push(`${query['period']}-01`)
    const i = values.length
    clauses.push(
      `t.date >= $${i}::date AND t.date < ($${i}::date + INTERVAL '1 month')::date`,
    )
  }

  const base = {
      text: `SELECT t.id, t.employment_contract_id, ec.person_id, person.name_ar AS person_name_ar,
                  person.master_job_number,
                  to_char(t.date, 'YYYY-MM-DD') AS date,
                  t.seconds, t.day_kind, t.rule_applied,
                  t.outgoing_pattern_id, op.code AS outgoing_pattern_code,
                  op.name_ar AS outgoing_pattern_name_ar,
                  t.incoming_pattern_id, ip.code AS incoming_pattern_code,
                  ip.name_ar AS incoming_pattern_name_ar,
                  t.outgoing_seconds, t.incoming_seconds, t.flip_event_id,
                  fe.scope_kind AS flip_scope_kind,
                  COALESCE(
                    fe.preview_report->>'scope_name_ar',
                    CASE fe.scope_kind
                      WHEN 'site' THEN flip_site.name_ar
                      WHEN 'department' THEN flip_department.name_ar
                      WHEN 'contract' THEN flip_person.name_ar
                      ELSE NULL
                    END
                  ) AS flip_scope_name_ar,
                  fe.effective_from::text AS flip_effective_from,
                  COALESCE(fe.preview_report->>'new_pattern_name_ar', ip.name_ar) AS flip_pattern_name_ar,
                  to_char(fe.cutover_moment, 'HH24:MI') AS cutover_moment,
                  t.created_at::text AS created_at
             FROM transition_day_override t
             JOIN employment_contract ec ON ec.id = t.employment_contract_id
             JOIN person ON person.id = ec.person_id
             JOIN roster_pattern ip ON ip.id = t.incoming_pattern_id
             LEFT JOIN roster_pattern op ON op.id = t.outgoing_pattern_id
             JOIN flip_event fe ON fe.id = t.flip_event_id
             LEFT JOIN site flip_site ON fe.scope_kind = 'site' AND flip_site.id = fe.scope_ref
             LEFT JOIN department flip_department ON fe.scope_kind = 'department' AND flip_department.id = fe.scope_ref
             LEFT JOIN employment_contract flip_contract
               ON fe.scope_kind = 'contract' AND flip_contract.id = fe.scope_ref
             LEFT JOIN person flip_person ON flip_person.id = flip_contract.person_id${
               clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''
             }`,
    values,
  }
  const scopedQuery = scoped(base, ctx, TRANSITION_SCOPE_COLUMNS)
  return await pagedList<TransitionDayRow, TransitionDayListTotals>(appPool(), {
    select: 'transition_days.*',
    from: `(${scopedQuery.text}) AS transition_days`,
    values: scopedQuery.values,
    orderBy: ['date ASC', 'id'],
    aggregates: {
      affected_people_count: 'COUNT(DISTINCT person_id)',
      flip_count: 'COUNT(DISTINCT flip_event_id)',
    },
    mapRow: (raw) => raw as unknown as TransitionDayRow,
    mapTotals: (raw) => ({
      affected_people_count: Number(raw.affected_people_count ?? 0),
      flip_count: Number(raw.flip_count ?? 0),
    }),
    page: pageOf(query),
  })
}
