import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  PeriodClosed,
  PeriodProposed,
  type CoverageExceptionDayInput,
  type CoverageExceptionDraft,
  type CoverageExceptionPreview,
  type CoverageExceptionRow,
  type CoverageExceptionStatus,
  type CreateCoverageExceptionInput,
  type ListCoverageExceptionsQuery,
  type ProposeCoverageExceptionInput,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { drainRefreshQueue } from '../projections/drain.js'
import { rosterDaysChangedHooks } from './hooks.js'
import {
  addDays,
  computePreview,
  contractIdentity,
  earliestAllowedDate,
  ensureWindowCached,
  lockedMonths,
  maxBackdateDays,
  nextScheduledWorkDay,
  overlappingException,
  readBaseline,
  type ContractIdentity,
} from './support.js'

/**
 * The coverage exception's lifecycle (0745): propose · preview · request · approve · reject
 * · cancel · revoke. Every write is ONE transaction; approve and revoke additionally drain
 * the roster refresh queue on that transaction (so the projection, out_of_roster and the
 * classification rerun commit with the decision — the flip's own pattern) and then fire
 * `rosterDaysChangedHooks` for the exact changed dates (so touched APPROVED days reopen).
 *
 * WHAT IT NEVER WRITES: `pattern_assignment`, `pattern_day`, the cycle, `transition_day_override`,
 * any attendance record or punch. The roster changes because the walk reads the approved
 * day rows first — and stops reading them when the window ends.
 */

type Queryable = Pick<Tx, 'query'>

const ROW_COLUMNS = `
  e.id, e.legal_entity_id, e.status, e.employment_contract_id, e.person_id,
  p.name_ar AS person_name_ar, p.master_job_number,
  e.department_id, dep.name_ar AS department_name_ar,
  e.from_date::text AS from_date, e.to_date::text AS to_date, e.reason,
  e.absent_employment_contract_id, absent_p.name_ar AS absent_person_name_ar,
  e.covered_shift_type_id, st.name_ar AS covered_shift_name_ar, e.covered_position,
  e.baseline_seconds, e.proposed_seconds,
  e.requested_by, req.display_name AS requested_by_name, e.requested_at::text AS requested_at,
  e.decided_by, dec.display_name AS decided_by_name, e.decided_at::text AS decided_at,
  e.decision_note,
  e.revoked_by, rev.display_name AS revoked_by_name, e.revoked_at::text AS revoked_at,
  e.revoke_reason, e.invalidated_at::text AS invalidated_at, e.invalidation_reason
`
const ROW_FROM = `
  FROM roster_coverage_exception e
  JOIN person p ON p.id = e.person_id
  LEFT JOIN department dep ON dep.id = e.department_id
  LEFT JOIN person absent_p ON absent_p.id = e.absent_person_id
  LEFT JOIN shift_type st ON st.id = e.covered_shift_type_id
  LEFT JOIN user_account req ON req.id = e.requested_by
  LEFT JOIN user_account dec ON dec.id = e.decided_by
  LEFT JOIN user_account rev ON rev.id = e.revoked_by
`
const SCOPE_COLUMNS = { legal_entity: 'e.legal_entity_id' } as const

type HeaderRow = Omit<CoverageExceptionRow, 'days'>

async function daysOf(q: Queryable, ids: readonly string[]): Promise<Map<string, CoverageExceptionRow['days'][number][]>> {
  const out = new Map<string, CoverageExceptionRow['days'][number][]>()
  if (ids.length === 0) return out
  const { rows } = await q.query<{
    coverage_exception_id: string
    date: string
    baseline_source: 'override' | 'segment'
    baseline_day_kind: 'work' | 'rest'
    baseline_seconds: number
    baseline_pattern_code: string | null
    day_kind: 'work' | 'rest'
    seconds: number
    window_start: string | null
    window_end: string | null
    crosses_midnight: boolean | null
  }>(
    `SELECT coverage_exception_id, date::text AS date, baseline_source, baseline_day_kind,
            baseline_seconds, baseline_pattern_code, day_kind, seconds,
            to_char(window_start, 'HH24:MI') AS window_start,
            to_char(window_end, 'HH24:MI') AS window_end, crosses_midnight
       FROM roster_coverage_exception_day
      WHERE coverage_exception_id = ANY($1::text[])
      ORDER BY coverage_exception_id, date`,
    [[...ids]],
  )
  for (const row of rows) {
    const list = out.get(row.coverage_exception_id) ?? []
    list.push({
      date: row.date,
      baseline_source: row.baseline_source,
      baseline_day_kind: row.baseline_day_kind,
      baseline_seconds: row.baseline_seconds,
      baseline_pattern_code: row.baseline_pattern_code,
      day_kind: row.day_kind,
      seconds: row.seconds,
      window:
        row.window_start && row.window_end && row.crosses_midnight !== null
          ? { window_start: row.window_start, window_end: row.window_end, crosses_midnight: row.crosses_midnight }
          : null,
    })
    out.set(row.coverage_exception_id, list)
  }
  return out
}

function stateError(id: string, status: CoverageExceptionStatus, wanted: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.CoverageExceptionState,
    status: 409,
    messageAr: `لا يمكن ${wanted} استثناء التغطية وهو في الحالة الحالية`,
    messageEn: `coverage exception ${id} is ${status}; it cannot be ${wanted}`,
    details: { status },
  })
}

function segregation(requestedBy: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.SegregationOfDuties,
    status: 409,
    messageAr: 'لا يجوز أن يعتمد طالب استثناء التغطية طلبه بنفسه (فصل المهام)',
    messageEn: 'the approver of a coverage exception must be a different user from its requester',
    details: { requested_by: requestedBy },
  })
}

/** The first blocking issue of a preview, as the refusal the API returns. */
function refusalFor(preview: CoverageExceptionPreview, locked: { yearMonth: string; periodId: string; status: string }[]): DomainError {
  const codes = new Set(preview.issues.map((i) => i.code))
  if (codes.has('period_closed') && locked[0]) {
    if (locked[0].status === 'proposed') {
      return new PeriodProposed({ periodId: locked[0].periodId, yearMonth: locked[0].yearMonth })
    }
    return new PeriodClosed({ periodId: locked[0].periodId, yearMonth: locked[0].yearMonth, status: locked[0].status })
  }
  if (codes.has('overlap')) {
    const issue = preview.issues.find((i) => i.code === 'overlap')!
    return new DomainError({
      code: DOMAIN_ERROR_CODES.CoverageExceptionOverlap,
      status: 409,
      messageAr: issue.message_ar,
      messageEn: issue.message_en,
      details: { issues: preview.issues },
    })
  }
  if (codes.has('too_old')) {
    return new DomainError({
      code: DOMAIN_ERROR_CODES.CoverageExceptionTooOld,
      status: 409,
      messageAr: preview.issues.find((i) => i.code === 'too_old')!.message_ar,
      messageEn: preview.issues.find((i) => i.code === 'too_old')!.message_en,
      details: {
        from_date: preview.from_date,
        earliest_allowed: earliestAllowedDate(),
        max_backdate_days: maxBackdateDays(),
      },
    })
  }
  const structural = preview.issues.filter((i) => i.code !== 'unbalanced')
  if (structural.length > 0) {
    return new DomainError({
      code: DOMAIN_ERROR_CODES.CoverageExceptionNotApplicable,
      status: 422,
      messageAr: structural[0]!.message_ar,
      messageEn: structural.map((i) => (i.date ? `${i.date}: ${i.message_en}` : i.message_en)).join('; '),
      details: {
        fields: structural.map((i) => ({
          path: i.date ? `days.${i.date}` : 'days',
          code: i.code,
          message_ar: i.message_ar,
          message_en: i.message_en,
        })),
        issues: preview.issues,
      },
    })
  }
  return new DomainError({
    code: DOMAIN_ERROR_CODES.CoverageExceptionUnbalanced,
    status: 422,
    messageAr: preview.issues.find((i) => i.code === 'unbalanced')!.message_ar,
    messageEn: preview.issues.find((i) => i.code === 'unbalanced')!.message_en,
    details: {
      baseline_seconds: preview.baseline_seconds,
      proposed_seconds: preview.proposed_seconds,
      difference_seconds: preview.difference_seconds,
    },
  })
}

async function absentContext(
  q: Queryable,
  draft: Pick<CoverageExceptionDraft, 'absent_employment_contract_id' | 'covered_shift_type_id' | 'covered_position'>,
  contract: ContractIdentity,
): Promise<{
  absent_employment_contract_id: string | null
  absent_person_id: string | null
  absent_person_name_ar: string | null
  covered_shift_type_id: string | null
  covered_position: string | null
}> {
  let absentPersonId: string | null = null
  let absentName: string | null = null
  if (draft.absent_employment_contract_id) {
    if (draft.absent_employment_contract_id === contract.employment_contract_id) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'الموظف الغائب لا يمكن أن يكون هو نفسه الموظف المغطّي',
        messageEn: 'the absent contract must be a different contract from the covering one',
        details: {
          fields: [{ path: 'absent_employment_contract_id', code: 'same_contract', message_ar: 'نفس العقد', message_en: 'same contract' }],
        },
      })
    }
    const absent = await contractIdentity(q, draft.absent_employment_contract_id, contract.legal_entity_id)
    absentPersonId = absent.person_id
    absentName = absent.person_name_ar
  }
  if (draft.covered_shift_type_id) {
    const { rows } = await q.query('SELECT 1 FROM shift_type WHERE id = $1', [draft.covered_shift_type_id])
    if (rows.length === 0) throw new Error(`shift_type ${draft.covered_shift_type_id} does not exist`)
  }
  return {
    absent_employment_contract_id: draft.absent_employment_contract_id ?? null,
    absent_person_id: absentPersonId,
    absent_person_name_ar: absentName,
    covered_shift_type_id: draft.covered_shift_type_id ?? null,
    covered_position: draft.covered_position ?? null,
  }
}

async function previewDraft(
  q: Tx,
  draft: CoverageExceptionDraft,
  legalEntityId: string,
  options: { excludeId?: string; compensatingRestDate?: string | null } = {},
): Promise<{ preview: CoverageExceptionPreview; contract: ContractIdentity; locked: Awaited<ReturnType<typeof lockedMonths>>; context: Awaited<ReturnType<typeof absentContext>> }> {
  const contract = await contractIdentity(q, draft.employment_contract_id, legalEntityId)
  const context = await absentContext(q, draft, contract)
  const dates = draft.days.map((d) => d.date).toSorted()
  const from = dates[0]!
  const to = dates[dates.length - 1]!
  // A request wider than the schema allows is refused as an issue, not by reading a year.
  const readTo = to > addDays(from, 62) ? addDays(from, 62) : to
  await ensureWindowCached(q, contract.employment_contract_id, from, readTo)
  const baseline = await readBaseline(q, contract, from, readTo)
  const locked = await lockedMonths(q, contract.department_id, from, to)
  const overlapId = await overlappingException(q, contract.employment_contract_id, from, to, options.excludeId)
  const preview = computePreview({
    contract,
    draftDays: draft.days,
    baseline,
    checks: {
      closedMonths: locked.map((m) => m.yearMonth),
      overlappingExceptionId: overlapId,
      earliestAllowed: earliestAllowedDate(),
    },
    context,
    ...(options.compensatingRestDate !== undefined ? { compensatingRestDate: options.compensatingRestDate } : {}),
  })
  return { preview, contract, locked, context }
}

class CoverageExceptionRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'roster_coverage_exception'

  async insert(row: Record<string, unknown>, ctx: WriteContext): Promise<Record<string, unknown>> {
    return this.writeAudited({ ...ctx, action: 'create', entityId: row['id'] as string }, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO roster_coverage_exception
           (id, legal_entity_id, employment_contract_id, person_id, department_id, from_date, to_date,
            status, reason, absent_employment_contract_id, absent_person_id, covered_shift_type_id,
            covered_position, baseline_seconds, proposed_seconds, baseline_hash, requested_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, 'pending', $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [
          row['id'], row['legal_entity_id'], row['employment_contract_id'], row['person_id'],
          row['department_id'], row['from_date'], row['to_date'], row['reason'],
          row['absent_employment_contract_id'], row['absent_person_id'], row['covered_shift_type_id'],
          row['covered_position'], row['baseline_seconds'], row['proposed_seconds'],
          row['baseline_hash'], row['requested_by'],
        ],
      )
      return rows[0] as Record<string, unknown>
    })
  }

  async transition(
    id: string,
    before: Record<string, unknown>,
    set: string,
    values: unknown[],
    ctx: WriteContext,
  ): Promise<Record<string, unknown>> {
    return this.writeAudited({ ...ctx, action: 'update', before, entityId: id }, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE roster_coverage_exception SET ${set} WHERE id = $1 RETURNING *`,
        [id, ...values],
      )
      return rows[0] as Record<string, unknown>
    })
  }
}

async function lockHeader(tx: Tx, id: string, legalEntityId: string): Promise<Record<string, unknown>> {
  const { rows } = await tx.query(
    `SELECT *, from_date::text AS from_date, to_date::text AS to_date
       FROM roster_coverage_exception WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE`,
    [id, legalEntityId],
  )
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) throw new Error(`roster_coverage_exception ${id} does not exist`)
  return row
}

async function changedDates(tx: Tx, id: string): Promise<string[]> {
  const { rows } = await tx.query<{ date: string }>(
    `SELECT date::text AS date FROM roster_coverage_exception_day
      WHERE coverage_exception_id = $1
        AND (day_kind <> baseline_day_kind OR seconds <> baseline_seconds)
      ORDER BY date`,
    [id],
  )
  return rows.map((r) => r.date)
}

/** The roster moved for these dates: refresh + reclassify on this tx, then reopen. */
async function applyRosterChange(tx: Tx, header: Record<string, unknown>, ctx: WriteContext): Promise<void> {
  await drainRefreshQueue(tx, ctx)
  await rosterDaysChangedHooks.run({
    tx,
    legalEntityId: header['legal_entity_id'] as string,
    contractId: header['employment_contract_id'] as string,
    personId: header['person_id'] as string,
    actorId: ctx.actorId,
    dates: await changedDates(tx, header['id'] as string),
    reason: 'coverage_exception',
  })
}

export type CoverageExceptionService = {
  propose(input: ProposeCoverageExceptionInput, scope: ScopeContext): Promise<CoverageExceptionPreview>
  preview(input: CoverageExceptionDraft, scope: ScopeContext): Promise<CoverageExceptionPreview>
  create(input: CreateCoverageExceptionInput, scope: ScopeContext, ctx: WriteContext): Promise<CoverageExceptionRow>
  approve(id: string, note: string | null, scope: ScopeContext, ctx: WriteContext): Promise<CoverageExceptionRow>
  reject(id: string, reason: string, scope: ScopeContext, ctx: WriteContext): Promise<CoverageExceptionRow>
  cancel(id: string, scope: ScopeContext, ctx: WriteContext): Promise<CoverageExceptionRow>
  revoke(id: string, reason: string, scope: ScopeContext, ctx: WriteContext): Promise<CoverageExceptionRow>
  list(scope: ScopeContext, query: ListCoverageExceptionsQuery): Promise<{ rows: CoverageExceptionRow[]; total_row_count: number; totals: Record<string, unknown> }>
  get(id: string, scope: ScopeContext): Promise<CoverageExceptionRow>
}

function legalEntityOf(scope: ScopeContext): string {
  return scope.principal.legalEntityId
}

export function createCoverageExceptionService(): CoverageExceptionService {
  const repo = new CoverageExceptionRepository()

  async function readOne(q: Queryable, id: string, scope: ScopeContext): Promise<CoverageExceptionRow> {
    const base = { text: `SELECT ${ROW_COLUMNS} ${ROW_FROM} WHERE e.id = $1`, values: [id] as unknown[] }
    const scopedQuery = scoped(base, scope, SCOPE_COLUMNS)
    const { rows } = await q.query<HeaderRow>(scopedQuery.text, scopedQuery.values)
    const row = rows[0]
    if (!row) throw new Error(`roster_coverage_exception ${id} does not exist`)
    const days = await daysOf(q, [id])
    return { ...row, days: days.get(id) ?? [] }
  }

  return {
    async propose(input, scope) {
      return inTransaction(async (q) => {
      const contract = await contractIdentity(q, input.employment_contract_id, legalEntityOf(scope))
      const restDate = input.compensating_rest_date ?? (await nextScheduledWorkDay(q, contract, input.cover_date))
      const to = restDate && restDate > input.cover_date ? restDate : input.cover_date
      const from = restDate && restDate < input.cover_date ? restDate : input.cover_date
      const readTo = to > addDays(from, 62) ? addDays(from, 62) : to
      await ensureWindowCached(q, contract.employment_contract_id, from, readTo)
      const baseline = await readBaseline(q, contract, from, readTo)
      const byDate = new Map(baseline.map((d) => [d.date, d]))
      const cover = byDate.get(input.cover_date)
      const rest = restDate ? byDate.get(restDate) : undefined
      const moved = rest?.day_kind === 'work' ? rest.payroll_required_seconds : 0
      const days: CoverageExceptionDayInput[] = baseline.map((d) => {
        if (d.date === input.cover_date) {
          const seconds = Math.min((cover?.day_kind === 'work' ? cover.payroll_required_seconds : 0) + moved, 86_400)
          return { date: d.date, day_kind: seconds > 0 ? 'work' : 'rest', seconds, window_start: cover?.window?.window_start ?? null }
        }
        if (d.date === restDate) return { date: d.date, day_kind: 'rest', seconds: 0, window_start: null }
        const kind = d.day_kind === 'work' ? 'work' : 'rest'
        return {
          date: d.date,
          day_kind: kind,
          seconds: kind === 'work' ? d.payroll_required_seconds : 0,
          window_start: d.window?.window_start ?? null,
        }
      })
      const { preview } = await previewDraft(
        q,
        {
          employment_contract_id: input.employment_contract_id,
          days,
          absent_employment_contract_id: input.absent_employment_contract_id,
          covered_shift_type_id: input.covered_shift_type_id,
          covered_position: input.covered_position,
        },
        legalEntityOf(scope),
        { compensatingRestDate: restDate },
      )
      return preview
      })
    },

    async preview(input, scope) {
      return inTransaction(async (tx) => (await previewDraft(tx, input, legalEntityOf(scope))).preview)
    },

    async create(input, scope, ctx) {
      const id = ulid()
      await inTransaction(async (tx) => {
        const { preview, contract, locked, context } = await previewDraft(tx, input, legalEntityOf(scope))
        if (!preview.can_submit) throw refusalFor(preview, locked)
        await repo.insert(
          {
            id,
            legal_entity_id: contract.legal_entity_id,
            employment_contract_id: contract.employment_contract_id,
            person_id: contract.person_id,
            department_id: contract.department_id,
            from_date: preview.from_date,
            to_date: preview.to_date,
            reason: input.reason.trim(),
            absent_employment_contract_id: context.absent_employment_contract_id,
            absent_person_id: context.absent_person_id,
            covered_shift_type_id: context.covered_shift_type_id,
            covered_position: context.covered_position,
            baseline_seconds: preview.baseline_seconds,
            proposed_seconds: preview.proposed_seconds,
            baseline_hash: preview.baseline_hash,
            requested_by: ctx.actorId,
          },
          { ...ctx, reason: input.reason.trim() },
        )
        for (const day of preview.days) {
          const base = day.baseline
          await tx.query(
            `INSERT INTO roster_coverage_exception_day
               (coverage_exception_id, legal_entity_id, employment_contract_id, date,
                baseline_source, baseline_day_kind, baseline_seconds, baseline_pattern_code,
                day_kind, seconds, window_start, window_end, crosses_midnight)
             VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11::time, $12::time, $13)`,
            [
              id,
              contract.legal_entity_id,
              contract.employment_contract_id,
              day.date,
              base.source === 'none' ? 'segment' : base.source,
              base.day_kind === 'work' ? 'work' : 'rest',
              base.seconds,
              base.pattern_code,
              day.proposed.day_kind,
              day.proposed.seconds,
              day.proposed.window?.window_start ?? null,
              day.proposed.window?.window_end ?? null,
              day.proposed.window?.crosses_midnight ?? null,
            ],
          )
        }
      })
      return readOne(appPool(), id, scope)
    },

    async approve(id, note, scope, ctx) {
      await inTransaction(async (tx) => {
        const header = await lockHeader(tx, id, legalEntityOf(scope))
        const status = header['status'] as CoverageExceptionStatus
        if (status !== 'pending') throw stateError(id, status, 'اعتماد')
        if (header['requested_by'] === ctx.actorId) throw segregation(header['requested_by'] as string)

        // Re-prove the request against the roster AS IT IS NOW: a flip, a holiday or an
        // assignment edit after the request moves the baseline, and a balance proved
        // against a roster that no longer exists proves nothing.
        const days = await daysOf(tx, [id])
        const draft: CoverageExceptionDraft = {
          employment_contract_id: header['employment_contract_id'] as string,
          days: (days.get(id) ?? []).map((d) => ({
            date: d.date,
            day_kind: d.day_kind,
            seconds: d.seconds,
            window_start: d.window?.window_start ?? null,
          })),
          absent_employment_contract_id: (header['absent_employment_contract_id'] as string | null) ?? null,
          covered_shift_type_id: (header['covered_shift_type_id'] as string | null) ?? null,
          covered_position: (header['covered_position'] as string | null) ?? null,
        }
        const { preview, locked } = await previewDraft(tx, draft, legalEntityOf(scope), { excludeId: id })
        if (preview.baseline_hash !== header['baseline_hash']) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.CoverageExceptionStale,
            status: 409,
            messageAr: 'تغيّر الروستر الأصلي بعد تقديم الطلب — يلزم تقديم طلب جديد على الروستر الحالي',
            messageEn: `the roster under coverage exception ${id} changed after it was requested; file a new request`,
            details: { requested_hash: header['baseline_hash'], current_hash: preview.baseline_hash },
          })
        }
        if (!preview.can_submit) throw refusalFor(preview, locked)

        const after = await repo.transition(
          id,
          header,
          `status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3`,
          [ctx.actorId, note],
          { ...ctx, reason: note ?? (header['reason'] as string) },
        )
        await applyRosterChange(tx, after, ctx)
      })
      return readOne(appPool(), id, scope)
    },

    async reject(id, reason, scope, ctx) {
      await inTransaction(async (tx) => {
        const header = await lockHeader(tx, id, legalEntityOf(scope))
        const status = header['status'] as CoverageExceptionStatus
        if (status !== 'pending') throw stateError(id, status, 'رفض')
        if (header['requested_by'] === ctx.actorId) throw segregation(header['requested_by'] as string)
        await repo.transition(
          id,
          header,
          `status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3`,
          [ctx.actorId, reason.trim()],
          { ...ctx, reason: reason.trim() },
        )
      })
      return readOne(appPool(), id, scope)
    },

    async cancel(id, scope, ctx) {
      await inTransaction(async (tx) => {
        const header = await lockHeader(tx, id, legalEntityOf(scope))
        const status = header['status'] as CoverageExceptionStatus
        if (status !== 'pending') throw stateError(id, status, 'إلغاء')
        if (header['requested_by'] !== ctx.actorId) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.CoverageExceptionState,
            status: 409,
            messageAr: 'يلغي الطلبَ مقدّمُه فقط — المعتمد يرفضه',
            messageEn: 'only the requester may cancel a pending coverage exception; an approver rejects it',
            details: { status },
          })
        }
        await repo.transition(id, header, `status = 'cancelled', decided_at = now()`, [], ctx)
      })
      return readOne(appPool(), id, scope)
    },

    async revoke(id, reason, scope, ctx) {
      await inTransaction(async (tx) => {
        const header = await lockHeader(tx, id, legalEntityOf(scope))
        const status = header['status'] as CoverageExceptionStatus
        if (status !== 'approved') throw stateError(id, status, 'سحب')
        const locked = await lockedMonths(
          tx,
          (header['department_id'] as string | null) ?? null,
          header['from_date'] as string,
          header['to_date'] as string,
        )
        if (locked[0]) {
          if (locked[0].status === 'proposed') {
            throw new PeriodProposed({ periodId: locked[0].periodId, yearMonth: locked[0].yearMonth })
          }
          throw new PeriodClosed({ periodId: locked[0].periodId, yearMonth: locked[0].yearMonth, status: locked[0].status })
        }
        const after = await repo.transition(
          id,
          header,
          `status = 'revoked', revoked_by = $2, revoked_at = now(), revoke_reason = $3`,
          [ctx.actorId, reason.trim()],
          { ...ctx, reason: reason.trim() },
        )
        await applyRosterChange(tx, after, ctx)
      })
      return readOne(appPool(), id, scope)
    },

    async list(scope, query) {
      const values: unknown[] = []
      const where: string[] = ['TRUE']
      if (query.status) {
        values.push(query.status)
        where.push(`e.status = $${values.length}`)
      }
      if (query.contract) {
        values.push(query.contract)
        where.push(`e.employment_contract_id = $${values.length}`)
      }
      if (query.period) {
        values.push(`${query.period}-01`)
        where.push(
          `daterange(e.from_date, e.to_date, '[]') && daterange($${values.length}::date, ($${values.length}::date + INTERVAL '1 month')::date, '[)')`,
        )
      }
      const scopedQuery = scoped(
        { text: `SELECT ${ROW_COLUMNS} ${ROW_FROM} WHERE ${where.join(' AND ')}`, values },
        scope,
        SCOPE_COLUMNS,
      )
      const result = await pagedList<HeaderRow>(appPool(), {
        select: 'x.*',
        from: `(${scopedQuery.text}) AS x`,
        values: scopedQuery.values,
        orderBy: ['requested_at DESC', 'id'],
        mapRow: (raw) => raw as unknown as HeaderRow,
        page: pageOf(query),
      })
      const days = await daysOf(appPool(), result.rows.map((r) => r.id))
      return {
        rows: result.rows.map((row) => ({ ...row, days: days.get(row.id) ?? [] })),
        total_row_count: result.total_row_count,
        totals: result.totals ?? {},
      }
    },

    async get(id, scope) {
      return readOne(appPool(), id, scope)
    },
  }
}
