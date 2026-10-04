import {
  ClassificationIncomplete,
  DOMAIN_ERROR_CODES,
  deriveClassificationCoverageStatus,
  type BillingRunScope,
  type ClassificationIncompleteDetails,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
  unassessedDayMessageAr,
} from '../../../operations/attendance/facts/unassessed-day-gaps.js'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { BillingWriteContext } from './shared.js'

/**
 * PD-543 — billing's classification readiness gate, the billing twin of payroll's start gate
 * and the close block (PD-542).
 *
 * Before this gate a billing run silently dropped every approved record without a
 * `day_classification` row (a trace count, no line) and priced a stale row's old buckets.
 * Now a run refuses with `ClassificationIncomplete` while any record it would bill is
 * missing or stale.
 *
 * ONE DEFINITION OF «COMPLETE». The gaps come from 0408's `classification_coverage_gaps`,
 * the SQL function payroll, close and T-1/T-4 read through `readClassificationCoverage*`, and
 * the status from the contracts' `deriveClassificationCoverageStatus`. Billing calls the SQL
 * function directly because R-7 forbids `money/billing` from importing
 * `operations/classification` (`gates/p7/dependency-law.spec.ts`); the function is the shared
 * definition, the TypeScript readers only wrap it.
 *
 * THE RECORD POPULATION IS THE RUN'S OWN APPROVED CANDIDATES. Coverage is read over their
 * contracts and the billing month, then narrowed to the approved, in-scope records this run
 * selects: an unapproved record, or a record attributed to another work package, is not billed
 * here and does not hold this run. PD-673 R10 day gaps are read over every attendance-based
 * contract in the run scope, regardless of whether that contract has an approved record
 * candidate; a day with no record has no id to narrow by, and an empty candidate set must not
 * make an unresolved contract-day disappear.
 *
 * ## PD-673 R10: A DAY THAT HAS NO RECORD IS NOW A GAP OF ITS OWN
 * Before the cut-over, a day the person did not attend still produced a typed-zero record,
 * and a record with no `day_classification` row was a missing-classification gap like any
 * other. R10 deletes that row, so the finished rostered work day that nobody has decided
 * about is invisible to a record-keyed check — and a billing run would then quietly price the
 * period without it. The owner ruled (3 Oct 2026) that this is a LOUD REFUSAL, never a silent
 * drop, so `readUnassessedDayGaps` adds it: `pending` and `not_assessed` work days, finished
 * days only, exempt contract-days excluded (R13). A day RESOLVED as `absent` by the absence
 * policy is not a gap — the policy is the decision — and neither are leave, rest or a public
 * holiday, which never asked for attendance.
 *
 * The gate only reads. It does not reclassify (the import queue and the classification
 * sweep own that, PD-542) and has no override: nothing may be invoiced from a day whose
 * hours were never classified.
 */

/** The first 200 gaps cross the wire, as on payroll's refusal; the counts are always whole. */
const GAP_DETAIL_LIMIT = 200

export type BillingClassificationCandidate = {
  id: string
  employment_contract_id: string
}

type GapRow = {
  attendance_record_id: string
  employment_contract_id: string
  entry_date: string
  gap: 'missing' | 'stale'
  halt: Record<string, unknown> | null
}

function monthBounds(period: string): { from: string; to: string } {
  const [year, month] = period.split('-').map(Number)
  const last = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
  return { from: `${period}-01`, to: last }
}

function scopeDetails(scope: BillingRunScope, period: string): Record<string, string | null> {
  return {
    billing_period: period,
    commercial_contract_id: scope.commercial_contract_id ?? null,
    work_package_id: scope.work_package_id ?? null,
    site_id: scope.site_id ?? null,
    department_id: scope.department_id ?? null,
  }
}

/** `null` when candidate records are classified/current and run-scope days are resolved. */
export async function readBillingClassificationGaps(
  tx: Tx,
  entityId: string,
  scope: BillingRunScope,
  period: string,
  candidates: readonly BillingClassificationCandidate[],
  scopeContractIds: readonly string[],
): Promise<ClassificationIncompleteDetails | null> {
  // Record gaps apply only to attendance records the run could bill. A record without
  // approval is not billed by this run and must not hold it here. Day gaps have a broader
  // population: every attendance-based contract in the run scope, including a contract with
  // no approved candidates at all.
  const candidateContractIds = [...new Set(candidates.map((candidate) => candidate.employment_contract_id))].toSorted()
  const candidateIds = new Set(candidates.map((candidate) => candidate.id))
  const { from, to } = monthBounds(period)
  const { rows } = candidateContractIds.length === 0
    ? { rows: [] as GapRow[] }
    : await tx.query<GapRow>(
        `SELECT attendance_record_id, employment_contract_id,
                to_char(entry_date, 'YYYY-MM-DD') AS entry_date, gap, halt
           FROM classification_coverage_gaps($1::text[], $2::date, $3::date)
          ORDER BY employment_contract_id, entry_date, attendance_record_id`,
        [candidateContractIds, from, to],
      )
  const gaps = rows.filter((row) => candidateIds.has(row.attendance_record_id))

  // PD-673 R10 — the DAY gaps. 0408's function is record-keyed, and after the cut-over the day
  // that most needs to be priced and the day that has no record at all are the same day. This
  // is the loud refusal for it: the run stops, naming the person and the date, instead of
  // billing the period as if the undecided day did not exist.
  const dayGaps = await readUnassessedDayGaps(tx, legalEntityGateScope(entityId, to), {
    legalEntityId: entityId,
    contractIds: scopeContractIds,
    from,
    to,
  })

  if (gaps.length === 0 && dayGaps.length === 0) return null

  const missing = gaps.filter((gap) => gap.gap === 'missing').length
  const stale = gaps.length - missing
  const halted = gaps.filter((gap) => gap.gap === 'missing' && gap.halt !== null).length
  const shown = gaps.slice(0, GAP_DETAIL_LIMIT)
  const people = await readGapPeople(tx, entityId, shown)
  return {
    status: deriveClassificationCoverageStatus({
      records: candidates.length,
      classified: candidates.length - missing,
      missing,
      stale,
    }),
    records: candidates.length,
    missing,
    stale,
    halted,
    // Day gaps ride in the same list as the record gaps, so one refusal carries every reason
    // the run cannot proceed and the operator fixes them in one pass. The record count stays
    // the record count — a day with no record is not a record, and must not be counted as one.
    unassessed_days: dayGaps.length,
    gaps: [
      ...shown.map((gap) => ({
        contract: gap.employment_contract_id,
        attendance_record_id: gap.attendance_record_id,
        person_name_ar: people.get(gap.employment_contract_id)?.person_name_ar ?? null,
        job_no: people.get(gap.employment_contract_id)?.job_no ?? null,
        date: gap.entry_date,
        gap: gap.gap,
        halt: gap.halt,
      })),
      ...dayGaps.slice(0, Math.max(0, GAP_DETAIL_LIMIT - shown.length)).map((gap) => ({
        contract: gap.employment_contract_id,
        person_name_ar: gap.person_name_ar,
        job_no: gap.job_no,
        date: gap.date,
        gap: 'unassessed_day' as const,
        halt: null,
        message_ar: unassessedDayMessageAr(gap),
      })),
    ],
    total_gaps: gaps.length + dayGaps.length,
    scope: scopeDetails(scope, period),
  }
}

/** One read for the names on the shown gaps, inside the run's legal entity. */
async function readGapPeople(
  tx: Tx,
  entityId: string,
  gaps: readonly GapRow[],
): Promise<Map<string, { person_name_ar: string | null; job_no: string | null }>> {
  const contractIds = [...new Set(gaps.map((gap) => gap.employment_contract_id))]
  if (contractIds.length === 0) return new Map()
  const { rows } = await tx.query<{
    employment_contract_id: string
    person_name_ar: string | null
    job_no: string | null
  }>(
    `SELECT ec.id AS employment_contract_id,
            p.name_ar AS person_name_ar,
            p.master_job_number AS job_no
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.legal_entity_id = $1
        AND ec.id = ANY($2::text[])`,
    [entityId, contractIds],
  )
  return new Map(rows.map((row) => [row.employment_contract_id, {
    person_name_ar: row.person_name_ar,
    job_no: row.job_no,
  }]))
}

export function billingClassificationIncomplete(details: ClassificationIncompleteDetails): ClassificationIncomplete {
  return new ClassificationIncomplete(details, 'billing')
}

/**
 * The refusal's audit row, written after the run transaction rolled back (so it survives
 * it). `entity_id` is the refused run's id: on the synchronous path no row was inserted,
 * on the worker path the claimed row is marked `failed` by the caller.
 */
export async function writeBillingClassificationRefusalAudit(
  runId: string,
  context: BillingWriteContext,
  details: ClassificationIncompleteDetails,
): Promise<void> {
  // A worker may have inserted the failed run; the synchronous refusal has no row.
  const { rows: runs } = await appPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM billing_run WHERE id = $1', [runId],
  )
  await createAuditWriter().write({
    legalEntityId: runs[0]?.legal_entity_id ?? context.legalEntityId,
    actorId: context.actorId,
    actorRole: context.actorRole,
    realm: context.realm,
    entityType: 'billing_run',
    entityId: runId,
    action: 'reject',
    before: null,
    after: {
      start_refused: true,
      code: DOMAIN_ERROR_CODES.ClassificationIncomplete,
      ...details,
    },
    reason: 'Billing run refused because attendance classification coverage is incomplete.',
    reasonCodeId: null,
    ip: context.ip ?? null,
    station: context.station ?? null,
    requestId: context.requestId,
  })
}
