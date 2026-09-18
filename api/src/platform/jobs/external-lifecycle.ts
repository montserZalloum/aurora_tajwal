import { appPool } from '../db/pool.js'
import { withTransaction } from '../db/tx.js'
import { toBusinessDate, type BusinessDate } from '../time.js'
import {
  commercialOwnersOf,
  createExternalUserServiceImpl,
  daysBetween,
  REVERIFY_LAPSE_REASON,
  suspendAccount,
  writeNotification,
} from '../../kernel/iam/external.service.js'
import type {
  ContractExpiryCascade,
  ContractExpiryCascadeRun,
  ExternalReverifyLapse,
  JobDeps,
} from '../../kernel/iam/phase1.js'

/**
 * The two scheduled halves of the §5.8 client-rep lifecycle — the bodies, following
 * `partition-maintenance.ts`'s shape: the run reports what it did, and an empty report
 * is the healthy answer rather than a silent one. `external-lifecycle.schedule.ts`
 * registers them on pg-boss; `kernel/iam/phase1.ts` re-exports both so the gate spec
 * imports one module.
 *
 * ## Why these are jobs at all
 *
 * A client representative is an employee of the CLIENT, not of Tajwal, so no HR event
 * in this system will ever deactivate him: an ex-employee of the client keeps approving
 * attendance sheets indefinitely, because on Tajwal's side nothing happened and on the
 * client's side the account is invisible. The account therefore carries a clock, and
 * these are the two things that read it. **Silence deactivates; it does not extend** —
 * nothing here treats "nobody objected" as consent, and neither job may push a due date
 * forward under any circumstances.
 *
 * ## Why the clock is a parameter
 *
 * `JobDeps.clock` is what lets `gates/p1/external-lifecycle.spec.ts` advance past a due
 * date and ask what the estate looks like then. A body that called `new Date()` could
 * not be tested for lapse without waiting ninety days, which in practice means the
 * lapse is never tested and ships broken. The Asia/Amman conversion still happens in
 * `platform/time.ts` and nowhere else.
 */

type LapseCandidate = {
  id: string
  reverify_due_at: Date
  sponsor_user_id: string | null
  client_id: string
}

/** §2.9/§2.11: the sponsor is warned a week before the account would lapse. */
const DUE_SOON_DAYS = 7

/**
 * `external-reverify-lapse` (spec §2.5, §2.9, §2.11): every ACTIVE external account
 * whose `reverify_due_at` business date has PASSED moves to `suspended`, with
 * `audit_event(action = 'suspend')` carrying the reason and a `reverification_lapsed`
 * notification to the sponsor and every commercial owner of the client. Due TODAY is
 * not yet overdue — a job that suspends early is not a safer job, it is one that locks
 * a client's approver out of a payroll week for no reason, and the next person asked
 * about it turns the whole control off. Seven days BEFORE due, the sponsor gets a
 * `reverification_due` warning instead — the account stays `active` either way.
 *
 * Idempotent: a second run on the same day finds nothing still `active` past its date
 * and reports an empty list (the suspend half — `notification_dedupe` covers the warn
 * half, whose candidates stay `active` and would otherwise be re-selected every run
 * on the same `asOf`), so an operator who is not sure the schedule fired may simply run
 * it again. One transaction per account, so one failure cannot leave the rest of the
 * estate half-suspended.
 */
export async function runExternalReverifyLapse(deps: JobDeps): Promise<ExternalReverifyLapse> {
  const now = deps.clock.now()
  const asOf: BusinessDate = toBusinessDate(now)

  await warnSponsorsDueSoon(asOf)

  // The SQL narrows on the instant — every row whose business date is before today is
  // necessarily due before this instant, and the partial index `external_user_link_due`
  // serves exactly this predicate. The business-date comparison that DECIDES is made
  // below, in Amman, through the one conversion helper (CONVENTIONS §3).
  const { rows } = await appPool().query<LapseCandidate>(
    `SELECT ua.id, l.reverify_due_at, l.sponsor_user_id, l.client_id
       FROM external_user_link l
       JOIN user_account ua ON ua.id = l.user_account_id
      WHERE l.offboarded_at IS NULL
        AND l.reverify_due_at IS NOT NULL
        AND l.reverify_due_at < $1::timestamptz
        AND ua.status = 'active'
      ORDER BY ua.id`,
    [now],
  )

  const suspended: string[] = []
  for (const row of rows) {
    if (toBusinessDate(row.reverify_due_at) >= asOf) continue
    await withTransaction(async (tx) => {
      await suspendAccount(tx, {
        userAccountId: row.id,
        // PD-28 reserves `system` for exactly this: an act with no human actor.
        by: 'system',
        reason: REVERIFY_LAPSE_REASON,
        after: { reverify_due_at: row.reverify_due_at.toISOString(), lapsed_on: asOf },
      })

      // The sponsor AND every commercial owner (`project_manager` scoped to the
      // client) — a `Set` because the sponsor often IS one of the commercial owners,
      // and each recipient gets exactly one row regardless.
      const recipients = new Set<string>(await commercialOwnersOf(tx, row.client_id, asOf))
      if (row.sponsor_user_id) recipients.add(row.sponsor_user_id)
      for (const recipientUserId of recipients) {
        await writeNotification(tx, {
          recipientUserId,
          kind: 'reverification_lapsed',
          severity: 'critical',
          titleAr: 'انتهاء صلاحية التحقق — تم تعليق الحساب',
          bodyAr: 'تجاوز حساب الممثل الخارجي موعد إعادة التحقق ولم يُجدَّد، فتم تعليقه.',
          entityType: 'user_account',
          entityId: row.id,
          dedupeKey: `reverification_lapsed:${row.id}:${recipientUserId}:${asOf}`,
        })
      }
    })
    suspended.push(row.id)
  }

  return { asOf, suspended }
}

/**
 * §2.9's `due − 7 d` line: warn the sponsor before the clock runs out. A SEPARATE pass
 * from the suspend loop above — these accounts stay `active`, so a same-day rerun would
 * re-select the SAME rows every time; `notification_dedupe`'s `dedupe_key` (keyed to
 * `asOf`, not to a status change) is what makes the rerun a no-op.
 */
async function warnSponsorsDueSoon(asOf: BusinessDate): Promise<void> {
  const { rows } = await appPool().query<LapseCandidate>(
    `SELECT ua.id, l.reverify_due_at, l.sponsor_user_id, l.client_id
       FROM external_user_link l
       JOIN user_account ua ON ua.id = l.user_account_id
      WHERE l.offboarded_at IS NULL
        AND l.reverify_due_at IS NOT NULL
        AND l.sponsor_user_id IS NOT NULL
        AND ua.status = 'active'
      ORDER BY ua.id`,
    [],
  )
  for (const row of rows) {
    const dueDate = toBusinessDate(row.reverify_due_at)
    if (daysBetween(asOf, dueDate) !== DUE_SOON_DAYS) continue
    await withTransaction((tx) =>
      writeNotification(tx, {
        recipientUserId: row.sponsor_user_id as string,
        kind: 'reverification_due',
        severity: 'warning',
        titleAr: 'اقتراب موعد إعادة التحقق',
        bodyAr: `تبقّى ${DUE_SOON_DAYS} أيام على موعد إعادة التحقق من حساب ممثل خارجي`,
        entityType: 'user_account',
        entityId: row.id,
        dedupeKey: `reverification_due:${row.id}:${row.sponsor_user_id}:${asOf}`,
      }),
    )
  }
}

/**
 * `contract-expiry-cascade` (spec §2.5): every commercial contract whose `valid_to` has
 * passed, cascaded through `ExternalUserService.cascadeContractExpiry` — ONE
 * TRANSACTION PER CONTRACT, so one client's failure cannot leave another client's reps
 * half-suspended, and so the rule has one implementation rather than two (the org
 * module calls the same function inside its own transaction when an edit back-dates
 * `valid_to`).
 *
 * `valid_to` is the half-open upper bound every dated table in this schema uses, so a
 * contract with `valid_to = today` ended yesterday and is already expired.
 */
export async function runContractExpiryCascade(deps: JobDeps): Promise<ContractExpiryCascadeRun> {
  const asOf: BusinessDate = toBusinessDate(deps.clock.now())
  const external = createExternalUserServiceImpl(deps)

  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM commercial_contract
      WHERE valid_to IS NOT NULL AND valid_to <= $1::date
      ORDER BY valid_to, id`,
    [asOf],
  )

  const cascades: ContractExpiryCascade[] = []
  for (const row of rows) {
    cascades.push(
      await withTransaction((tx) => external.cascadeContractExpiry(tx, row.id, 'system')),
    )
  }

  return { asOf, cascades }
}
