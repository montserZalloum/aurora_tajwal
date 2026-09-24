import {
  deriveClassificationCoverageStatus,
  type ClassificationCoverage,
  type ClassificationCoverageContract,
  type ClassificationCoverageGap,
  type ClassificationCoverageQuery,
  type ClassificationCoverageResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'

/**
 * The shared SQL-backed coverage reader (0408, phase-4 §2.9; PD-436). Both the
 * summary and payroll consume the same contract/date facts. The reader joins an
 * ambient transaction when present so payroll sees its uncommitted reclassification.
 * PD-CLASSCOV keeps in-flight fields null until the classification request model is
 * available.
 */

type CoverageRow = {
  employment_contract_id: string
  records: number
  classified: number
  missing: number
  stale: number
  halted: number
}

type LastRunRow = {
  employment_contract_id: string
  last_run_at: Date | string | null
}

function queryable() {
  return currentTx() ?? appPool()
}

function periodBounds(period: string): { from: string; to: string } {
  const [year, month] = period.split('-').map(Number)
  const last = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
  return { from: `${period}-01`, to: last }
}

function toCoverage(row: CoverageRow, lastRunAt: string | null): ClassificationCoverage {
  return {
    status: deriveClassificationCoverageStatus(row),
    records: row.records,
    classified: row.classified,
    missing: row.missing,
    stale: row.stale,
    halted: row.halted,
    in_flight: null,
    in_flight_error: null,
    last_run_at: lastRunAt,
  }
}

/** Aggregate and per-contract coverage over the caller-selected contract set. */
export async function readClassificationCoverage(input: {
  contractIds: readonly string[]
  from: string
  to: string
}): Promise<{ coverage: ClassificationCoverage; contracts: ClassificationCoverageContract[] }> {
  const contractIds = [...new Set(input.contractIds)].toSorted()
  if (contractIds.length === 0) {
    const empty: CoverageRow = {
      employment_contract_id: '',
      records: 0,
      classified: 0,
      missing: 0,
      stale: 0,
      halted: 0,
    }
    return { coverage: toCoverage(empty, null), contracts: [] }
  }

  const db = queryable()
  const { rows } = await db.query<CoverageRow>(
    `SELECT employment_contract_id, records, classified, missing, stale, halted
       FROM classification_coverage($1::text[], $2::date, $3::date)`,
    [contractIds, input.from, input.to],
  )
  const { rows: lastRuns } = await db.query<LastRunRow>(
    `SELECT ar.employment_contract_id, MAX(cr.started_at) AS last_run_at
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       JOIN classification_run cr
         ON cr.legal_entity_id = ec.legal_entity_id
        AND cr.period = to_char(ar.entry_date, 'YYYY-MM')
        AND (
          (cr.scope_kind = 'legal_entity' AND cr.scope_ref = ec.legal_entity_id)
          OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
          OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
          OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
          OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
          OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
        )
      WHERE ar.employment_contract_id = ANY($1::text[])
        AND ar.entry_date BETWEEN $2::date AND $3::date
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
      GROUP BY ar.employment_contract_id
      ORDER BY ar.employment_contract_id`,
    [contractIds, input.from, input.to],
  )
  const lastRunByContract = new Map(
    lastRuns.map((row) => [
      row.employment_contract_id,
      row.last_run_at === null ? null : new Date(row.last_run_at).toISOString(),
    ]),
  )
  const rowByContract = new Map(rows.map((row) => [row.employment_contract_id, row]))
  const contracts: ClassificationCoverageContract[] = contractIds.map((contractId) => {
    const row = rowByContract.get(contractId) ?? {
      employment_contract_id: contractId,
      records: 0,
      classified: 0,
      missing: 0,
      stale: 0,
      halted: 0,
    }
    return {
      employment_contract_id: contractId,
      ...toCoverage(row, lastRunByContract.get(contractId) ?? null),
    }
  })
  const aggregate: CoverageRow = contracts.reduce(
    (total, contract) => ({
      employment_contract_id: '',
      records: total.records + contract.records,
      classified: total.classified + contract.classified,
      missing: total.missing + contract.missing,
      stale: total.stale + contract.stale,
      halted: total.halted + contract.halted,
    }),
    { employment_contract_id: '', records: 0, classified: 0, missing: 0, stale: 0, halted: 0 },
  )
  const aggregateLastRun = contracts
    .map((contract) => contract.last_run_at)
    .filter((value): value is string => value !== null)
    .toSorted()
    .at(-1) ?? null

  return { coverage: toCoverage(aggregate, aggregateLastRun), contracts }
}

/** The actual rows blocking a complete result, including best-effort latest-run halt JSON. */
export async function readClassificationCoverageGaps(input: {
  contractIds: readonly string[]
  from: string
  to: string
  limit?: number
}): Promise<ClassificationCoverageGap[]> {
  const contractIds = [...new Set(input.contractIds)].toSorted()
  if (contractIds.length === 0) return []
  const { rows } = await queryable().query<{
    attendance_record_id: string
    employment_contract_id: string
    entry_date: string
    gap: 'missing' | 'stale'
    halt: Record<string, unknown> | null
  }>(
    `SELECT attendance_record_id, employment_contract_id,
            to_char(entry_date, 'YYYY-MM-DD') AS entry_date, gap, halt
       FROM classification_coverage_gaps($1::text[], $2::date, $3::date)
      ORDER BY employment_contract_id, entry_date, attendance_record_id
      ${input.limit === undefined ? '' : 'LIMIT $4::int'}`,
    input.limit === undefined
      ? [contractIds, input.from, input.to]
      : [contractIds, input.from, input.to, input.limit],
  )
  return rows
}

/** Department or contract scope for P-11, constrained by legal entity and data scopes. */
export async function readClassificationCoverageForScope(
  scope: ScopeContext,
  query: ClassificationCoverageQuery,
): Promise<ClassificationCoverageResponse> {
  const { from, to } = periodBounds(query.period)
  const contractSet = scoped(
    {
      text: `SELECT ec.id
               FROM employment_contract ec
              WHERE ec.status = 'active'
                AND ec.effective_from <= $1::date
                AND (ec.effective_to IS NULL OR ec.effective_to > $2::date)
                AND ($3::text IS NULL OR ec.department_id = $3)
                AND ($4::text IS NULL OR ec.id = $4)
              `,
      values: [to, from, query.department ?? null, query.contract ?? null],
    },
    scope,
    { legal_entity: 'ec.legal_entity_id' },
  )
  const { rows } = await queryable().query<{ id: string }>(
    `${contractSet.text} ORDER BY ec.id`,
    contractSet.values,
  )
  const contractIds = rows.map((row) => row.id)
  const [coverage, gaps] = await Promise.all([
    readClassificationCoverage({ contractIds, from, to }),
    readClassificationCoverageGaps({ contractIds, from, to }),
  ])
  return { coverage: coverage.coverage, contracts: coverage.contracts, gaps }
}
