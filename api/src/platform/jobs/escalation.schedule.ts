import type { PgBoss } from 'pg-boss'
import { createEscalationJob } from '../../surfaces/workflow/index.js'
import { withTransaction } from '../db/tx.js'

/**
 * The 15-minute sweep (spec §2.6, PD-465), in the shape
 * `external-lifecycle.schedule.ts` fixed for this codebase's pg-boss jobs: the queue name
 * and cron expression are the pg-boss half of the contract, and `registerEscalationJobs`
 * itself is deliberately not invoked anywhere in this tree — constructing the process-wide
 * `PgBoss` instance and calling `.start()` is an application-bootstrap concern nothing in
 * this repository does yet (`external-lifecycle.schedule.ts`'s own header says the same of
 * itself). Whoever wires the boot sequence calls this once, after the instance has started.
 *
 * `runStationEscalation` THEN `runClientAging`, each inside its OWN `withTransaction` (the
 * brief's own words) — not one transaction for both: the two sweep different tables for
 * different reasons, and a failure in the client-aging half must not roll back a station
 * sweep that already committed its notifications.
 */

export const ESCALATION_SWEEP_QUEUE = 'workflow-escalation-sweep'

/** Every 15 minutes (spec §2.6: "a pg-boss job every 15 minutes"). */
export const ESCALATION_SWEEP_CRON = '*/15 * * * *'

export type EscalationClock = { now: () => Date }

export async function registerEscalationJobs(boss: PgBoss, deps: { clock: EscalationClock }): Promise<void> {
  await boss.createQueue(ESCALATION_SWEEP_QUEUE)
  await boss.schedule(ESCALATION_SWEEP_QUEUE, ESCALATION_SWEEP_CRON, null, { tz: 'UTC' })
  await boss.work(ESCALATION_SWEEP_QUEUE, async () => {
    const asOf = deps.clock.now().toISOString()
    const job = createEscalationJob()
    const stationCount = await withTransaction((tx) => job.runStationEscalation(tx, asOf))
    const clientCount = await withTransaction((tx) => job.runClientAging(tx, asOf))
    // Operations reads this line, the same idiom `external-lifecycle.schedule.ts` uses for
    // its own two jobs: a healthy tick says so by name, not by its absence.
    console.log(
      `workflow-escalation-sweep ${asOf}: ${stationCount} station breach(es), ${clientCount} client item(s) aged`,
    )
    return { stationCount, clientCount }
  })
}
