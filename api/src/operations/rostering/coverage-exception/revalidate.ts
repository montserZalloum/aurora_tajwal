import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { rosterDaysChangedHooks } from './hooks.js'
import { baselineHash, contractIdentity, readBaseline, type BaselineDay } from './support.js'

/**
 * A coverage exception is proved balanced against the roster of its window (0745). When that
 * roster moves underneath it — a public holiday declared in the window, a special period, an
 * authored pattern day edited, anything else a roster writer enqueues — the proof is void,
 * and an approved exception left standing would mask the change silently (its day overrides
 * outrank the pattern day the holiday just converted).
 *
 * So `drainRefreshQueue` calls this FIRST, on the writer's own transaction, for the pairs the
 * write dirtied: every pending or approved exception over those (contract, month) pairs is
 * re-read against the roster WITHOUT itself (`tajwal.coverage_exception_exclude`); when the
 * baseline hash differs from the one it was requested (and approved) against, it moves to
 * `invalidated` with a reason naming the changed dates. Its status change re-dirties the
 * window's months, so the projection refresh and every consumer that runs next in the same
 * drain (out_of_roster, classification) already see the roster without it, and the approved
 * attendance days of the changed dates reopen. The remedy is a new request.
 *
 * Deliberately strict — ANY change under the window invalidates, not only an unbalancing
 * one: an approver approved a specific before/after picture, and a different «before» is a
 * different decision.
 */

type Candidate = {
  id: string
  status: 'pending' | 'approved'
  employment_contract_id: string
  legal_entity_id: string
  person_id: string
  from_date: string
  to_date: string
  baseline_hash: string
  decided_by: string | null
  requested_by: string
}

const EXCLUDE_SETTING = 'tajwal.coverage_exception_exclude'

async function baselineWithout(tx: Tx, exception: Candidate): Promise<BaselineDay[]> {
  await tx.query('SELECT set_config($1, $2, true)', [EXCLUDE_SETTING, exception.id])
  try {
    const contract = await contractIdentity(tx, exception.employment_contract_id)
    return await readBaseline(tx, contract, exception.from_date, exception.to_date)
  } finally {
    await tx.query('SELECT set_config($1, $2, true)', [EXCLUDE_SETTING, ''])
  }
}

async function storedBaseline(tx: Tx, id: string): Promise<Map<string, { kind: string; seconds: number }>> {
  const { rows } = await tx.query<{ date: string; baseline_day_kind: string; baseline_seconds: number }>(
    `SELECT date::text AS date, baseline_day_kind, baseline_seconds
       FROM roster_coverage_exception_day WHERE coverage_exception_id = $1`,
    [id],
  )
  return new Map(rows.map((r) => [r.date, { kind: r.baseline_day_kind, seconds: r.baseline_seconds }]))
}

function describeChange(now: readonly BaselineDay[], stored: Map<string, { kind: string; seconds: number }>): string {
  const KIND_AR: Record<string, string> = { work: 'عمل', rest: 'راحة', public_holiday: 'عطلة رسمية' }
  const changed = now
    .filter((day) => {
      const was = stored.get(day.date)
      return !was || was.kind !== (day.day_kind ?? 'none') || was.seconds !== day.payroll_required_seconds
    })
    .map((day) => {
      const was = stored.get(day.date)
      const before = was ? `${KIND_AR[was.kind] ?? was.kind} ${was.seconds / 3600} س` : '—'
      const after = day.day_kind ? `${KIND_AR[day.day_kind] ?? day.day_kind} ${day.payroll_required_seconds / 3600} س` : 'بلا روستر'
      return `${day.date}: ${before} ← أصبح ${after}`
    })
  const detail = changed.length > 0 ? changed.join('؛ ') : 'تغيّر مصدر الروستر أو ساعات الفوترة لأيام النافذة'
  return `تغيّر الروستر الأصلي تحت الاستثناء بعد إثبات توازنه (${detail}) — أُبطل الاستثناء وعاد الروستر الأصلي؛ يلزم طلب جديد`
}

export async function revalidateCoverageExceptions(
  tx: Tx,
  pairs: readonly { employment_contract_id: string; period: string }[],
  ctx?: WriteContext,
): Promise<number> {
  if (pairs.length === 0) return 0
  const { rows: candidates } = await tx.query<Candidate>(
    `SELECT e.id, e.status, e.employment_contract_id, e.legal_entity_id, e.person_id,
            e.from_date::text AS from_date, e.to_date::text AS to_date, e.baseline_hash,
            e.decided_by, e.requested_by
       FROM roster_coverage_exception e
      WHERE e.status IN ('pending', 'approved')
        AND EXISTS (
              SELECT 1 FROM unnest($1::text[], $2::text[]) AS p(contract_id, period)
               WHERE p.contract_id = e.employment_contract_id
                 AND daterange(e.from_date, e.to_date, '[]')
                     && daterange((p.period || '-01')::date,
                                  ((p.period || '-01')::date + INTERVAL '1 month')::date, '[)')
            )
      ORDER BY e.id
      FOR UPDATE OF e`,
    [pairs.map((p) => p.employment_contract_id), pairs.map((p) => p.period)],
  )

  let invalidated = 0
  for (const exception of candidates) {
    const now = await baselineWithout(tx, exception)
    if (baselineHash(now) === exception.baseline_hash) continue

    const reason = describeChange(now, await storedBaseline(tx, exception.id))
    const { rows: changedDays } = await tx.query<{ date: string }>(
      `SELECT date::text AS date FROM roster_coverage_exception_day
        WHERE coverage_exception_id = $1
          AND (day_kind <> baseline_day_kind OR seconds <> baseline_seconds)
        ORDER BY date`,
      [exception.id],
    )
    const { rows: after } = await tx.query(
      `UPDATE roster_coverage_exception
          SET status = 'invalidated', invalidated_at = now(), invalidation_reason = $2
        WHERE id = $1 RETURNING *`,
      [exception.id, reason],
    )
    // The system decided this, on behalf of whoever wrote the roster change.
    const actorId = ctx?.actorId || exception.decided_by || exception.requested_by
    await createAuditWriter().write({
      actorId,
      legalEntityId: exception.legal_entity_id,
      actorRole: ctx?.actorRole || 'system',
      realm: ctx?.realm ?? 'staff',
      entityType: 'roster_coverage_exception',
      entityId: exception.id,
      action: 'update',
      before: { status: exception.status, baseline_hash: exception.baseline_hash },
      after: (after[0] as Record<string, unknown> | undefined) ?? null,
      reason,
      reasonCodeId: null,
      ip: ctx?.ip ?? null,
      station: ctx?.station ?? null,
      requestId: ctx?.requestId ?? `coverage-exception-revalidation:${exception.id}`,
    })
    if (exception.status === 'approved') {
      await rosterDaysChangedHooks.run({
        tx,
        legalEntityId: exception.legal_entity_id,
        contractId: exception.employment_contract_id,
        personId: exception.person_id,
        actorId,
        dates: changedDays.map((d) => d.date),
        reason: 'coverage_exception',
      })
    }
    invalidated += 1
  }
  return invalidated
}
