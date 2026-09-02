import type { PgBoss } from 'pg-boss'
import { runContractExpiryCascade, runExternalReverifyLapse } from './external-lifecycle.js'
import type { JobDeps } from '../../kernel/iam/phase1.js'

/**
 * The two §5.8 schedules, in the shape `registerPartitionMaintenance` fixed in P0-T18.
 *
 * The constants live HERE rather than beside the interfaces because a queue name and a
 * cron expression are the pg-boss half of the contract, and `kernel/iam/phase1.ts`
 * re-exports both so the gate spec — which asserts on them by name, since a lapse job
 * that exists and is never registered suspends nobody — imports one module.
 */

/** pg-boss queue name (spec §2.5 names the job `external-reverify-lapse`). */
export const EXTERNAL_REVERIFY_LAPSE_QUEUE = 'external-reverify-lapse'

/**
 * Daily at 03:00 UTC — 06:00 in Asia/Amman, so the run happens after Amman's midnight
 * and before the working day. The comparison itself is on the BUSINESS date, not on the
 * cron's zone: `reverify_due_at < today` and `status = 'active'` → `suspended`, with an
 * audit event whose reason is «انتهاء مدة إعادة التحقق» (spec §2.5).
 */
export const EXTERNAL_REVERIFY_LAPSE_CRON = '0 3 * * *'

export const CONTRACT_EXPIRY_CASCADE_QUEUE = 'contract-expiry-cascade'

/** Half an hour after the lapse job, so the two never contend for the same accounts. */
export const CONTRACT_EXPIRY_CASCADE_CRON = '30 3 * * *'

/**
 * Registers both schedules and their workers on an already-started `PgBoss`.
 *
 * Deliberately not invoked in this tree, exactly like `registerPartitionMaintenance`:
 * constructing the process-wide instance and calling `.start()` is an
 * application-bootstrap concern. Whoever wires the boot sequence calls this once, after
 * the instance has started:
 *
 * ```ts
 * const boss = new PgBoss({ connectionString: dbConfig().ownerUrl })
 * await boss.start()
 * await registerExternalLifecycleJobs(boss, { clock: { now: () => new Date() } })
 * ```
 *
 * The clock is a parameter here too, and the production one is the only place in the
 * whole lifecycle where the wall clock is read.
 */
export async function registerExternalLifecycleJobs(boss: PgBoss, deps: JobDeps): Promise<void> {
  await boss.createQueue(EXTERNAL_REVERIFY_LAPSE_QUEUE)
  await boss.schedule(EXTERNAL_REVERIFY_LAPSE_QUEUE, EXTERNAL_REVERIFY_LAPSE_CRON, null, {
    tz: 'UTC',
  })
  await boss.work(EXTERNAL_REVERIFY_LAPSE_QUEUE, async () => {
    const lapse = await runExternalReverifyLapse(deps)
    // Operations reads this line. An empty list is the healthy answer; a non-empty one
    // names the accounts that went quiet, which somebody at the client has to be told.
    console.log(
      lapse.suspended.length
        ? `external-reverify-lapse ${lapse.asOf}: suspended ${lapse.suspended.join(', ')}`
        : `external-reverify-lapse ${lapse.asOf}: nothing overdue`,
    )
    return lapse
  })

  await boss.createQueue(CONTRACT_EXPIRY_CASCADE_QUEUE)
  await boss.schedule(CONTRACT_EXPIRY_CASCADE_QUEUE, CONTRACT_EXPIRY_CASCADE_CRON, null, {
    tz: 'UTC',
  })
  await boss.work(CONTRACT_EXPIRY_CASCADE_QUEUE, async () => {
    const run = await runContractExpiryCascade(deps)
    const suspended = run.cascades.flatMap((cascade) => cascade.suspended)
    console.log(
      suspended.length
        ? `contract-expiry-cascade ${run.asOf}: suspended ${suspended.join(', ')}`
        : `contract-expiry-cascade ${run.asOf}: nothing to cascade`,
    )
    return run
  })
}
