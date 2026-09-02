import { PgBoss } from 'pg-boss'
import { runPartitionMaintenance } from './partition-maintenance.js'

/** pg-boss queue name for the partition-maintenance job (spec §7). */
export const PARTITION_MAINTENANCE_QUEUE = 'partition-maintenance'

/**
 * 06:00 on the 20th of every month. Comfortably before the month turns (spec §7):
 * a job that fires at 06:00 UTC on the 20th and fails leaves nine days for an
 * operator to notice a non-empty `*_default` alarm or a missing month before the
 * runway itself runs out.
 */
export const PARTITION_MAINTENANCE_CRON = '0 6 20 * *'

/**
 * Registers the partition-maintenance schedule and its worker on an already-started
 * `PgBoss` instance.
 *
 * Deliberately not invoked anywhere in this tree. Constructing the process-wide
 * `PgBoss` instance, calling `.start()` on it, and calling this function once are
 * application-bootstrap concerns — `api/src/main.ts` / `AppModule` — and P0-T18's
 * file allowlist is `api/src/platform/jobs/*`, not the bootstrap. Whoever wires the
 * boot sequence calls this once, after the instance has started:
 *
 * ```ts
 * import { PgBoss } from 'pg-boss'
 * import { dbConfig } from './platform/db/config.js'
 * import { registerPartitionMaintenance } from './platform/jobs/partition-maintenance.schedule.js'
 *
 * const boss = new PgBoss({ connectionString: dbConfig().ownerUrl })
 * await boss.start()
 * await registerPartitionMaintenance(boss)
 * ```
 *
 * Owner connection, not `appPool()`: pg-boss maintains its own schema and the job
 * itself issues DDL (`runPartitionMaintenance`), neither of which the least-privileged
 * application role is granted (migration 0002, INV-10).
 */
export async function registerPartitionMaintenance(boss: PgBoss): Promise<void> {
  await boss.createQueue(PARTITION_MAINTENANCE_QUEUE)
  await boss.schedule(PARTITION_MAINTENANCE_QUEUE, PARTITION_MAINTENANCE_CRON, null, {
    tz: 'UTC',
  })
  await boss.work(PARTITION_MAINTENANCE_QUEUE, async () => {
    const { created } = await runPartitionMaintenance()
    // Operations reads this line: empty on the 20th is the healthy answer (see the
    // doc comment on runPartitionMaintenance).
    // eslint-disable-next-line no-console
    console.log(
      created.length
        ? `partition-maintenance: created ${created.join(', ')}`
        : 'partition-maintenance: nothing to create',
    )
    return { created }
  })
}
