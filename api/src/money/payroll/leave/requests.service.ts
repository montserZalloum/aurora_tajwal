import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  NoRuleResolves,
  leaveConditionLabelAr,
  type CreateLeaveRequestInput,
  type DecideLeaveRequestInput,
  type DecimalValue,
  type LeaveRequestApproveResponse,
  type LeaveRequestListTotals,
  type LeaveRequestResponse,
  type LeaveRequestsQuery,
  type LeaveRequestsResponse,
} from '@tajwal/contracts'
import { contractSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { today } from '../../../platform/time.js'
import { loadContract } from '../allowances/support.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import {
  addYears,
  currentContractAnchor,
  dateRange,
  daysText,
  insertBalanceMovement,
  isPreviousContractYear,
  mapLeaveRequestRow,
  missingRow,
  projectedAccrualDays,
  type LeaveRequestDbRow,
  type LeaveTypeDbRow,
} from './leave-support.js'
import type { LeaveRequestService } from '../index.js'
import { approvedLeaveIsFinalError, missingLeaveTierScheduleError, supersededLeaveIsFinalError } from './errors.js'
import { refuseLeaveApprovalForAttendance } from '../sick-leave-attendance-conflict.js'

/**
 * Leave requests and their approval (spec §1.4, §2.7; FR-PAY-15; PD-372).
 *
 * APPROVE resolves, per day, the tier of the condition the approver STATES: the ladder
 * for `condition_kind ?? 'none'`, accumulating over the accrual window (DD-15
 * `per_contract_year`), capping non-sick leave at the person's balance
 * (`capped_at_balance`), and crediting a direct grant (bereavement) before that cap.
 * Sick absence keeps its requested duration; only available entitlement is consumed,
 * and excess days without a qualifying paid tier are recorded at 0%. A
 * day beyond the last tier of the stated condition has NO tier — 0 % — which is exactly
 * the v1.1 fix: a non-hospitalised sick day 20 is not paid at 100 %.
 *
 * The decided `tier_applied` is the record the pay calculator reads; the balance movement
 * is written as one ledger row per event (source 'request' / 'adjustment').
 */

type Tier = {
  sequence: number
  from_day: number
  to_day: number | null
  pay_percentage: string
  condition_kind: string
  condition_evidence_required: boolean
}

type AppliedDay = {
  date: string
  day_index: number
  day_counter: number
  /** Why the day pays what it pays — the P-5 row's text (gate §3.4: «days 15–20 show 0 % with the reason»). */
  reason_ar: string
  sequence: number | null
  tier_sequence: number | null
  pct: string
  pay_percentage: string
  condition_kind: string
  evidence_key: string | null
  condition_evidence_key: string | null
  entitlement_excess?: boolean
  unpaid_sick_day?: boolean
}

export type DecideWrite = {
  status: 'approved' | 'rejected' | 'cancelled'
  days: string
  tierApplied: AppliedDay[]
  cappedAtBalance: boolean
  entitlementDaysTaken: string
  unpaidDays: string
  countsTowardRestWeek: boolean
  documentKey: string | null
  directGrantDaysCredited?: string
}

const LEAVE_REQUEST_READ_COLUMNS = `
  lr.id, lr.legal_entity_id, lr.person_id, lr.employment_contract_id, lr.leave_type_id,
  lr.from_date, lr.to_date, lr.days::text AS days,
  lr.entitlement_days_taken::text AS entitlement_days_taken, lr.unpaid_days::text AS unpaid_days,
  lr.status, lr.document_key, lr.approved_by,
  lr.capped_at_balance, lr.tier_applied, lr.requested_at, lr.decided_at,
  lr.counts_toward_rest_week, lr.root_leave_request_id, lr.supersedes_leave_request_id,
  lr.created_by_correction_id, p.name_ar AS person_name_ar, p.master_job_number,
  jt.name_ar AS job_title_ar, s.name_ar AS site_name_ar, d.name_ar AS department_name_ar,
  ec.effective_from::text AS start_date, approved.display_name AS approved_by_display_name,
  so.original_name AS document_filename`

class LeaveRequestRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'leave_request'

  /** The audited write seam, public because the service drives the transaction. */
  async audited(
    ctx: WriteContext,
    apply: (tx: Tx) => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    return await this.writeAudited({ ...ctx }, apply)
  }

  async create(tx: Tx, id: string, entityId: string | undefined, input: CreateLeaveRequestInput): Promise<LeaveRequestDbRow> {
    await tx.query(
      `INSERT INTO leave_request
         (id, legal_entity_id, person_id, employment_contract_id, leave_type_id, from_date,
          to_date, days, status, document_key, tier_applied, counts_toward_rest_week,
          root_leave_request_id)
       VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6::date, $7::date,
               $8::numeric, 'requested', $9, '[]'::jsonb, NULL, $1)`,
      [
        id,
        entityId ?? null,
        input.person_id,
        input.employment_contract_id,
        input.leave_type_id,
        input.from_date,
        input.to_date,
        input.days,
        input.document_key,
      ],
    )
    return await readRequestTx(tx, id)
  }

  /** The one decided UPDATE; `writeAudited` captures the before/after around it. */
  async decide(
    ctx: WriteContext,
    id: string,
    before: LeaveRequestDbRow,
    write: DecideWrite,
    actorId: string,
  ): Promise<LeaveRequestDbRow> {
    return (await this.writeAudited(
      { ...ctx, action: 'update', entityId: id, before: before as unknown as Record<string, unknown> },
      async (inner) => {
        await inner.query(
          `UPDATE leave_request
              SET status = $2, decided_at = now(), days = $3::numeric, tier_applied = $4::jsonb,
                  capped_at_balance = $5, entitlement_days_taken = $6::numeric,
                  unpaid_days = $7::numeric, counts_toward_rest_week = $8,
                  direct_grant_days_credited = $11::numeric,
                  document_key = COALESCE($9, document_key),
                  approved_by = CASE WHEN $2 IN ('approved', 'rejected')
                                     THEN (SELECT id FROM user_account WHERE id = $10)
                                     ELSE approved_by END
            WHERE id = $1`,
          [
            id,
            write.status,
            write.days,
            JSON.stringify(write.tierApplied),
            write.cappedAtBalance,
            write.entitlementDaysTaken,
            write.unpaidDays,
            write.countsTowardRestWeek,
            write.documentKey,
            actorId,
            write.directGrantDaysCredited ?? '0',
          ],
        )
        return (await readRequestTx(inner, id)) as unknown as Record<string, unknown>
      },
    )) as unknown as LeaveRequestDbRow
  }
}

async function readRequestTx(tx: Tx, id: string): Promise<LeaveRequestDbRow> {
  const { rows } = await tx.query<LeaveRequestDbRow>(
    `SELECT ${LEAVE_REQUEST_READ_COLUMNS}
       FROM leave_request lr
       JOIN person p ON p.id = lr.person_id
       JOIN employment_contract ec ON ec.id = lr.employment_contract_id
       JOIN job_title jt ON jt.id = ec.job_title_id
       JOIN site s ON s.id = ec.site_id
       LEFT JOIN department d ON d.id = ec.department_id
       LEFT JOIN user_account approved ON approved.id = lr.approved_by
       LEFT JOIN stored_object so ON so.key = lr.document_key
      WHERE lr.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw missingRow('leave request', id)
  return row
}

async function readRequestScoped(tx: Tx, id: string, entityId: string | undefined): Promise<LeaveRequestDbRow> {
  const { rows } = await tx.query<LeaveRequestDbRow>(
    `SELECT ${LEAVE_REQUEST_READ_COLUMNS}
       FROM leave_request lr
       JOIN person p ON p.id = lr.person_id
       JOIN employment_contract ec ON ec.id = lr.employment_contract_id
       JOIN job_title jt ON jt.id = ec.job_title_id
       JOIN site s ON s.id = ec.site_id
       LEFT JOIN department d ON d.id = ec.department_id
       LEFT JOIN user_account approved ON approved.id = lr.approved_by
       LEFT JOIN stored_object so ON so.key = lr.document_key
      WHERE lr.id = $1 AND ($2::text IS NULL OR lr.legal_entity_id = $2)`,
    [id, entityId ?? null],
  )
  const row = rows[0]
  if (!row) throw missingRow('leave request', id)
  return row
}

async function readTypeScoped(tx: Tx, id: string, entityId: string | undefined): Promise<LeaveTypeDbRow> {
  const { rows } = await tx.query<LeaveTypeDbRow>(
    `SELECT lt.id, lt.legal_entity_id, lt.kind, lt.name_ar,
            lt.annual_entitlement_days::text AS annual_entitlement_days, lt.accrual_rule,
            lt.carries_over, lt.expires_with_contract_year,
            lt.balance_cap_days::text AS balance_cap_days, lt.requires_document, lt.direct_grant,
            lt.counts_toward_rest_week, lt.archived_at, lt.created_at
       FROM leave_type lt
      WHERE lt.id = $1 AND lt.archived_at IS NULL AND ($2::text IS NULL OR lt.legal_entity_id = $2)`,
    [id, entityId ?? null],
  )
  const row = rows[0]
  if (!row) throw missingRow('leave type', id)
  return row
}

async function loadTiers(tx: Tx, leaveTypeId: string, condition: string): Promise<Tier[]> {
  const { rows } = await tx.query<Tier>(
    `SELECT sequence, from_day, to_day, pay_percentage::text AS pay_percentage,
            condition_kind, condition_evidence_required
       FROM leave_tier
      WHERE leave_type_id = $1 AND condition_kind = $2 AND archived_at IS NULL
      ORDER BY sequence`,
    [leaveTypeId, condition],
  )
  return rows
}

async function windowKind(tx: Tx, leaveTypeId: string): Promise<string> {
  const { rows } = await tx.query<{ window_kind: string }>(
    'SELECT window_kind FROM leave_accrual_window WHERE leave_type_id = $1',
    [leaveTypeId],
  )
  return rows[0]?.window_kind ?? 'per_contract_year'
}

/** The accrual anchor: the newest balance row's, else the contract's own `effective_from`. */
async function resolveAnchor(tx: Tx, personId: string, leaveTypeId: string, fromDate: string): Promise<string> {
  const { rows } = await tx.query<{ anchor: string | null }>(
    `SELECT lb.contract_year_anchor::text AS anchor
       FROM leave_balance lb
      WHERE lb.person_id = $1 AND lb.leave_type_id = $2
        AND lb.reverses_leave_balance_id IS NULL AND lb.leave_correction_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM leave_request lr WHERE lr.id = lb.leave_request_id AND lr.status = 'superseded'
        )
      ORDER BY lb.as_of DESC, lb.created_at DESC LIMIT 1`,
    [personId, leaveTypeId],
  )
  if (rows[0]?.anchor) return rows[0].anchor
  const { rows: contracts } = await tx.query<{ effective_from: string }>(
    `SELECT effective_from::text AS effective_from
       FROM employment_contract
      WHERE person_id = $1 AND effective_from <= $2::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from DESC
      LIMIT 1`,
    [personId, fromDate],
  )
  return contracts[0]?.effective_from ?? fromDate
}

/** The day index a per-contract-year window has reached before `fromDate`. */
async function approvedDaysBefore(
  tx: Tx,
  personId: string,
  leaveTypeId: string,
  fromDate: string,
  kind: string,
  anchor: string,
): Promise<number> {
  if (kind === 'per_request') return 0
  const lower = kind === 'per_contract_year' ? contractYearStart(anchor, fromDate) : null
  const upper = lower === null ? null : addYears(lower, 1)
  const { rows } = await tx.query<{ days: string }>(
    `SELECT COALESCE(SUM(days), 0)::text AS days
       FROM leave_request
      WHERE person_id = $1 AND leave_type_id = $2 AND status = 'approved'
        AND from_date < $3::date
        AND ($4::date IS NULL OR from_date >= $4::date)
        AND ($5::date IS NULL OR from_date < $5::date)`,
    [personId, leaveTypeId, fromDate, lower, upper],
  )
  // Whole days consumed before this request: the tier ladder counts days, so the 2-dp
  // day sum is floored IN SQL and read back as an integer — no float meets a boundary.
  const { rows: whole } = await tx.query<{ days: number }>(
    `SELECT floor($1::numeric)::int AS days`,
    [rows[0]?.days ?? '0'],
  )
  return whole[0]?.days ?? 0
}

/** The `[anchor, anchor + 1 year)` contract year containing `date`. */
function contractYearStart(anchor: string, date: string): string {
  let start = anchor
  while (addYears(start, 1) <= date) start = addYears(start, 1)
  return start
}

async function currentAvailable(
  tx: Tx,
  entityId: string | undefined,
  personId: string,
  type: LeaveTypeDbRow,
  asOf: string,
): Promise<{ available: DecimalValue; hasBalance: boolean }> {
  const { rows } = await tx.query<{
    available: string
    rows: string
    anchor: string | null
    has_entitlement_movement: boolean | null
  }>(
    `SELECT COALESCE(SUM(opening_days + accrued - taken + adjusted), 0)::text AS available,
            COUNT(*)::text AS rows,
            (ARRAY_AGG(lb.contract_year_anchor::text ORDER BY lb.as_of DESC, lb.created_at DESC)
              FILTER (WHERE lb.reverses_leave_balance_id IS NULL AND lb.leave_correction_id IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM leave_request lr WHERE lr.id = lb.leave_request_id AND lr.status = 'superseded'
                )))[1] AS anchor,
            BOOL_OR(source IN ('opening', 'accrual')) AS has_entitlement_movement
       FROM leave_balance lb
      WHERE lb.person_id = $1 AND lb.leave_type_id = $2 AND lb.as_of <= $3::date
        AND ($4::text IS NULL OR lb.legal_entity_id = $4)`,
    [personId, type.id, asOf, entityId ?? null],
  )
  const row = rows[0]
  const hasLedger = Number(row?.rows ?? '0') > 0
  const hasEntitlementMovement = row?.has_entitlement_movement ?? false
  const projectEntitlement = !hasEntitlementMovement
  const anchor = row?.anchor ?? (projectEntitlement ? await currentContractAnchor(tx, personId, asOf) : asOf)
  const projected = projectEntitlement ? projectedAccrualDays(type, anchor, asOf) : null
  let available = new Dec(row?.available ?? '0')
  if (projected !== null) available = available.plus(projected)
  if (hasLedger && type.expires_with_contract_year && isPreviousContractYear(anchor, asOf)) {
    available = new Dec(0)
  }
  return {
    // Days are held at two places (0506 NUMERIC(6,2)) and the balance list shows them rounded
    // down (`daysText`): a projection's 0.0033-day tail is not an available day (PD-757).
    available: available.toDecimalPlaces(2, Dec.ROUND_DOWN),
    hasBalance: hasLedger || projected !== null,
  }
}

/**
 * FR-FRI-12: the (scope × leave type) axis. Resolves the `leave_policy` rule that wins
 * for the CONTRACT's own targeting subject on the request's first day (the kernel
 * resolver over the active set — a site profile's rule beats the system floor) and reads
 * `counts_toward_rest_week_by_type[kind]`, falling back to the type's own column when no
 * rule resolves (a fresh entity). The verdict is stored on the request at approval, and
 * the run reads the stored verdict (spec §2.7: «migrates as-is, tagged, never
 * retro-corrected»).
 */
async function resolveCountsTowardRestWeek(
  tx: Tx,
  type: LeaveTypeDbRow,
  contractId: string,
  date: string,
): Promise<boolean> {
  const contract = await loadContract(tx, contractId)
  let parameters: Record<string, unknown> | null = null
  if (contract) {
    try {
      // The shared runtime builder: client, commercial contract and tags included.
      const subject = await contractSubject(tx, { employmentContractId: contractId, date })
      if (!subject) throw new Error(`leave request: no targeting subject for contract ${contractId}`)
      const resolution = await createResolver().resolve('leave_policy', subject, date)
      parameters = resolution.parameters
    } catch (error) {
      if (!(error instanceof NoRuleResolves)) throw error
    }
  }
  return countsTowardRestWeekForKind(type.kind, parameters, type.counts_toward_rest_week)
}

/** Existing kinds retain the immutable rule defaults; `other` uses its own type column. */
export function countsTowardRestWeekForKind(
  kind: LeaveTypeDbRow['kind'],
  parameters: Record<string, unknown> | null,
  typeValue: boolean,
): boolean {
  const byType = parameters?.['counts_toward_rest_week_by_type']
  if (kind !== 'other' && byType && typeof byType === 'object') {
    const value = (byType as Record<string, unknown>)[kind]
    if (typeof value === 'boolean') return value
  }
  return typeValue
}

export function createLeaveRequestService(): LeaveRequestService {
  const repo = new LeaveRequestRepository()

  return {
    /**
     * P5-FIX-01 — `GET /leave-requests?person=&as_of=` (PD-94): the scoped request list.
     * `as_of` keeps requests whose `from_date` had begun by that date. Ordered
     * `requested_at DESC, id`.
     */
    async list(ctx: ScopeContext, query: LeaveRequestsQuery): Promise<LeaveRequestsResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.person !== undefined) {
        values.push(query.person)
        conditions.push(`lr.person_id = $${values.length}`)
      }
      if (query.as_of !== undefined) {
        values.push(query.as_of)
        conditions.push(`lr.from_date <= $${values.length}::date`)
      }
      const scopedQuery = scoped(
        {
          text: `SELECT ${LEAVE_REQUEST_READ_COLUMNS}
                   FROM leave_request lr
                   JOIN person p ON p.id = lr.person_id
                   JOIN employment_contract ec ON ec.id = lr.employment_contract_id
                   JOIN job_title jt ON jt.id = ec.job_title_id
                   JOIN site s ON s.id = ec.site_id
                   LEFT JOIN department d ON d.id = ec.department_id
                   LEFT JOIN user_account approved ON approved.id = lr.approved_by
                   LEFT JOIN stored_object so ON so.key = lr.document_key${
                     conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
                   }`,
          values,
        },
        ctx,
        { legal_entity: 'lr.legal_entity_id' },
      )
      const result = await pagedList<LeaveRequestsResponse['rows'][number], LeaveRequestListTotals>(appPool(), {
        select: 'requests.*',
        from: '(' + scopedQuery.text + ') AS requests',
        values: scopedQuery.values,
        orderBy: ['requested_at DESC', 'id ASC'],
        aggregates: {
          requested_count: "count(*) FILTER (WHERE status = 'requested')::int",
          approved_count: "count(*) FILTER (WHERE status = 'approved')::int",
          rejected_count: "count(*) FILTER (WHERE status = 'rejected')::int",
          capped_count: 'count(*) FILTER (WHERE capped_at_balance)::int',
        },
        mapRow: (raw) => mapLeaveRequestRow(raw as LeaveRequestDbRow),
        mapTotals: (raw) => ({
          requested_count: Number(raw.requested_count ?? 0),
          approved_count: Number(raw.approved_count ?? 0),
          rejected_count: Number(raw.rejected_count ?? 0),
          capped_count: Number(raw.capped_count ?? 0),
        }),
        page: pageOf(query),
      })
      return result
    },

    async create(input: CreateLeaveRequestInput, ctx: WriteContext): Promise<LeaveRequestResponse> {
      if (input.to_date < input.from_date) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'تاريخ النهاية لا يسبق تاريخ البداية',
          messageEn: 'to_date must not precede from_date',
          details: { fields: [{ path: 'to_date', code: 'custom', message_en: 'to_date < from_date', message_ar: 'تاريخ النهاية قبل البداية' }] },
        })
      }
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId
      return await inTransaction(async (tx) => {
        const { rows: contracts } = await tx.query(
          `SELECT id FROM employment_contract
            WHERE id = $1 AND person_id = $2 AND ($3::text IS NULL OR legal_entity_id = $3)`,
          [input.employment_contract_id, input.person_id, entityId ?? null],
        )
        if (contracts.length === 0) throw missingRow('employment contract', input.employment_contract_id)
        await readTypeScoped(tx, input.leave_type_id, entityId)
        const id = ulid()
        const row = (await repo.audited({ ...ctx, action: 'create', entityId: id }, async (inner) =>
          repo.create(inner, id, entityId, input),
        )) as unknown as LeaveRequestDbRow
        return { request: mapLeaveRequestRow(row) }
      })
    },

    async decide(
      id: string,
      input: DecideLeaveRequestInput,
      ctx: WriteContext,
      decision: 'approve' | 'reject' | 'cancel' = 'approve',
    ): Promise<LeaveRequestApproveResponse> {
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId
      return await inTransaction(async (tx) => {
        const request = await readRequestScoped(tx, id, entityId)
        if (request.status === 'approved') throw approvedLeaveIsFinalError(id)
        if (request.status === 'superseded') throw supersededLeaveIsFinalError(id)
        const decidedOn = today()

        if (decision !== 'approve') {
          const status = decision === 'reject' ? 'rejected' : 'cancelled'
          const updated = await repo.decide(
            ctx,
            id,
            request,
            {
              status,
              days: request.days,
              tierApplied: [],
              cappedAtBalance: false,
              entitlementDaysTaken: '0',
              unpaidDays: '0',
              countsTowardRestWeek: request.counts_toward_rest_week ?? false,
              documentKey: input.document_key,
              directGrantDaysCredited: '0',
            },
            ctx.actorId,
          )
          return { request: mapLeaveRequestRow(updated), tier_applied: [], capped_at_balance: false }
        }

        const type = await readTypeScoped(tx, request.leave_type_id, entityId)
        const { rows: scheduleRows } = await tx.query<{ has_live_tiers: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM leave_tier
              WHERE leave_type_id = $1 AND archived_at IS NULL
           ) AS has_live_tiers`,
          [type.id],
        )
        if (scheduleRows[0]?.has_live_tiers !== true) {
          throw missingLeaveTierScheduleError(type.name_ar, type.id)
        }
        const condition = input.condition_kind ?? 'none'
        const tiers = await loadTiers(tx, type.id, condition)
        const ordinaryTiers = condition === 'none' ? tiers : await loadTiers(tx, type.id, 'none')
        if (tiers.some((tier) => tier.condition_evidence_required) && input.document_key === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: `الشرط «${leaveConditionLabelAr(condition)}» يتطلب مستنداً ولم يُرفع أي مستند`,
            messageEn: `condition ${condition} requires evidence and document_key is null (PD-372)`,
            details: { condition_kind: condition, document_key: input.document_key },
          })
        }

        const anchor = await resolveAnchor(tx, request.person_id, type.id, request.from_date)
        const kind = await windowKind(tx, type.id)
        const prior = await approvedDaysBefore(tx, request.person_id, type.id, request.from_date, kind, anchor)

        const dates = dateRange(request.from_date, request.to_date)
        const tierForDay = (schedule: Tier[], counter: number): Tier | undefined => schedule.find(
          (candidate) => counter >= candidate.from_day && (candidate.to_day === null || counter <= candidate.to_day),
        )
        const entries: AppliedDay[] = dates.map((date, index) => {
          const counter = prior + index + 1
          const tier = tierForDay(tiers, counter)
          return {
            date,
            day_index: index + 1,
            day_counter: counter,
            reason_ar: tier
              ? `الشريحة ${tier.sequence} (${tier.from_day}–${tier.to_day ?? '∞'}) بنسبة ${tier.pay_percentage}٪ — الشرط «${leaveConditionLabelAr(condition)}»`
              : `اليوم ${counter} خارج شرائح الشرط «${leaveConditionLabelAr(condition)}» — لا نسبة`,
            sequence: tier?.sequence ?? null,
            tier_sequence: tier?.sequence ?? null,
            pct: tier?.pay_percentage ?? '0.00',
            pay_percentage: tier?.pay_percentage ?? '0.00',
            condition_kind: condition,
            evidence_key: input.document_key,
            condition_evidence_key: input.document_key,
          }
        })

        const ownedBy = entityId ?? type.legal_entity_id
        const correctionContext = ctx as WriteContext & { leaveCorrectionId?: string }
        const isCorrectionReplacement = Boolean(request.created_by_correction_id || request.supersedes_leave_request_id)

        const { available, hasBalance } = await currentAvailable(
          tx,
          entityId,
          request.person_id,
          type,
          decidedOn,
        )
        const requested = new Dec(request.days)
        // With no balance concept (accrual `none`, no ledger) there is no entitlement to
        // exceed: the tiers alone price the sick days, as before G-84.
        const sickAbsence = type.kind === 'sick' && hasBalance
        const capped = type.kind !== 'sick' && !type.direct_grant && hasBalance && requested.greaterThan(available)
        const credited = capped ? available : requested
        const entitlementTaken = sickAbsence
          ? (available.isNegative() ? new Dec(0) : (available.greaterThan(requested) ? requested : available))
          : (credited.isNegative() ? new Dec(0) : credited)
        // P5-FIX-13 (PD-422): an exhausted balance credits nothing — `days > 0` (0506:130)
        // forbids a zero-day approval and a silent one would hide the decision. 409, the
        // available figure in the details; the request stays `requested`.
        if (capped && !credited.greaterThan(0)) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.LeaveBalanceExhausted,
            status: 409,
            messageAr: `رصيد هذا النوع مستنفد (${daysText(available)} يوم متاح) — لا يمكن اعتماد الطلب؛ ارفضه أو امنحه كنوع غير مدفوع`,
            messageEn: `the ${type.name_ar} balance is exhausted (${daysText(available)} available); reject the request or grant an unpaid type`,
            details: { leave_request_id: id, leave_type_id: type.id, available: daysText(available) },
          })
        }
        if (capped) {
          for (const entry of entries) {
            if (new Dec(entry.day_index).greaterThan(credited)) {
              entry.pct = '0.00'
              entry.pay_percentage = '0.00'
              entry.reason_ar = `مسقوف عند الرصيد (${daysText(credited)} يوم متاح) — لا نسبة`
            }
          }
        }

        let unpaidDays = new Dec(0)
        if (sickAbsence) {
          const excessDays = requested.greaterThan(entitlementTaken)
            ? requested.minus(entitlementTaken)
            : new Dec(0)
          for (const entry of entries) {
            if (!new Dec(entry.day_index).greaterThan(entitlementTaken)) continue
            entry.entitlement_excess = true
            const ordinaryTier = tierForDay(ordinaryTiers, entry.day_counter)
            const qualifyingTierPaysMore = condition !== 'none' &&
              new Dec(entry.pct).greaterThan(ordinaryTier?.pay_percentage ?? '0')
            if (!qualifyingTierPaysMore) {
              entry.pct = '0.00'
              entry.pay_percentage = '0.00'
              entry.unpaid_sick_day = true
              entry.reason_ar =
                `تجاوز الرصيد المستحق؛ الإجازة المرضية خارج الجزء المدفوع وفق الرصيد والشرائح للشرط «${leaveConditionLabelAr(condition)}» — غير مدفوعة بنسبة 0٪`
            }
          }
          const unpaidCount = new Dec(entries.filter((entry) => entry.unpaid_sick_day === true).length)
          unpaidDays = unpaidCount.greaterThan(excessDays) ? excessDays : unpaidCount
        }

        // G-93 refusal must precede every approval write, including bereavement's direct
        // grant. Eligibility is derived from the final snapshot payroll will price: sick is
        // always protected; other kinds need at least one positive applied day. A paid
        // request still covers its zero-percent tail dates once eligible.
        const conflictEligible = type.kind === 'sick' || entries.some((entry) =>
          new Dec(typeof entry.pct === 'string' ? entry.pct : entry.pay_percentage).greaterThan(0))
        if (conflictEligible) {
          await refuseLeaveApprovalForAttendance(tx, {
            legalEntityId: entityId ?? request.legal_entity_id,
            personId: request.person_id,
            employmentContractId: request.employment_contract_id,
            fromDate: request.from_date,
            toDate: request.to_date,
            leaveTypeNameAr: type.name_ar,
          })
        }

        // Bereavement is a direct grant (spec §2.7): credited BEFORE the cap. It is written
        // only after the attendance-first refusal has passed; direct grants are uncapped, so
        // the earlier balance read does not change the approval's entitlement result.
        // A correction replacement inherits its root's grant and never credits it again.
        if (type.direct_grant && !isCorrectionReplacement) {
          await insertBalanceMovement(tx, {
            id: ulid(),
            legalEntityId: ownedBy,
            personId: request.person_id,
            leaveTypeId: type.id,
            asOf: decidedOn,
            anchor,
            accrued: '0',
            taken: '0',
            adjusted: type.annual_entitlement_days,
            source: 'adjustment',
            reasonCodeId: null,
            leaveRequestId: request.id,
            leaveCorrectionId: correctionContext.leaveCorrectionId ?? null,
            leaveEventId: request.root_leave_request_id ?? request.id,
          })
        }

        const countsTowardRestWeek = await resolveCountsTowardRestWeek(
          tx,
          type,
          request.employment_contract_id,
          request.from_date,
        )
        const updated = await repo.decide(
          ctx,
          id,
          request,
          {
            status: 'approved',
            days: daysText(sickAbsence ? requested : entitlementTaken),
            tierApplied: entries,
            cappedAtBalance: capped,
            entitlementDaysTaken: daysText(entitlementTaken),
            unpaidDays: daysText(unpaidDays),
            countsTowardRestWeek,
            documentKey: input.document_key ?? request.document_key,
            directGrantDaysCredited: type.direct_grant && !isCorrectionReplacement ? type.annual_entitlement_days : '0',
          },
          ctx.actorId,
        )

        await insertBalanceMovement(tx, {
          id: ulid(),
          legalEntityId: ownedBy,
          personId: request.person_id,
          leaveTypeId: type.id,
          asOf: decidedOn,
          anchor,
          accrued: '0',
          taken: daysText(entitlementTaken),
          adjusted: '0',
          unpaidDays: daysText(unpaidDays),
          source: 'request',
          reasonCodeId: null,
          leaveRequestId: request.id,
          leaveCorrectionId: correctionContext.leaveCorrectionId ?? null,
          leaveEventId: request.root_leave_request_id ?? request.id,
        })

        return {
          request: mapLeaveRequestRow(updated),
          tier_applied: entries,
          capped_at_balance: capped,
        }
      })
    },
  }
}
