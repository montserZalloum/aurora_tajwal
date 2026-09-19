import type { PgBoss } from 'pg-boss'
import { withTransaction } from '../db/tx.js'
import { today } from '../time.js'
import { createClosePolicyService } from '../../surfaces/workflow/index.js'

/**
 * P6-T11 — the daily target-day alert job (spec §1.3, §2.7; FR-WFL-5). Alerts, never
 * locks: `runCloseTargetAlerts` never touches `accounting_period.status`, and this
 * file's ONLY job is calling it on a schedule.
 *
 * The queue/cron idiom is `external-lifecycle.schedule.ts`'s (P0-T18's shape, PD-450's
 * precedent): deliberately not invoked anywhere in this tree — constructing the
 * process-wide `PgBoss`, starting it and registering every job is an
 * application-bootstrap concern (`api/src/main.ts` / `AppModule`), not this module's.
 * Whoever wires the boot sequence calls this once, after the instance has started:
 *
 * ```ts
 * const boss = new PgBoss({ connectionString: dbConfig().ownerUrl })
 * await boss.start()
 * await registerCloseTargetAlertJob(boss)
 * ```
 */

export const CLOSE_TARGET_ALERT_QUEUE = 'close-target-alert'

/**
 * 06:00 Asia/Amman — `tz: 'Asia/Amman'` on the schedule itself rather than a UTC
 * offset (`external-lifecycle.schedule.ts` uses `tz: 'UTC'` with a manually-shifted
 * cron because ITS rule compares a stored UTC instant to a business date; this job's
 * whole computation is `today()`, already in Asia/Amman — pg-boss's own `tz` option is
 * the one place the zone needs to be named, so DST is pg-boss's problem, not a cron
 * arithmetic one).
 */
export const CLOSE_TARGET_ALERT_CRON = '0 6 * * *'

export async function registerCloseTargetAlertJob(boss: PgBoss): Promise<void> {
  await boss.createQueue(CLOSE_TARGET_ALERT_QUEUE)
  await boss.schedule(CLOSE_TARGET_ALERT_QUEUE, CLOSE_TARGET_ALERT_CRON, null, {
    tz: 'Asia/Amman',
  })
  await boss.work(CLOSE_TARGET_ALERT_QUEUE, async () => {
    const asOf = today()
    const count = await withTransaction((tx) => createClosePolicyService().runCloseTargetAlerts(tx, asOf))
    // Operations reads this line: zero is the healthy answer on most days (spec §2.7 —
    // the alert only fires on two days per department per month).
    // eslint-disable-next-line no-console
    console.log(
      count > 0
        ? `close-target-alert ${asOf}: ${count} notification(s) written`
        : `close-target-alert ${asOf}: nothing due`,
    )
    return { asOf, count }
  })
}
