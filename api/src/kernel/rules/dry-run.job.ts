import { PgBoss } from 'pg-boss'
import { ulid } from 'ulid'
import { DomainError } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { dbConfig } from '../../platform/db/config.js'
import { publishEvent } from '../../platform/sse.js'
import { createContractCohortSource } from '../identity/index.js'
import { createMonthlyEvaluator } from './dry-run.factories.js'
import { createPgDryRunner } from './dry-run/dry-runner.js'
import { createRuleSetService } from './authoring.factories.js'

/** The same pg-boss transport used by payroll and billing; the business status is durable in dry_run_job. */
export const DRY_RUN_QUEUE = 'rule-set-dry-run'

export type DryRunJobData = {
  job_id: string
  rule_set_id: string
  period: string
  effective_from?: string
  requested_by: string
  version_hash: string
}

type JobRow = DryRunJobData & {
  status: 'queued' | 'running' | 'complete' | 'failed'
  report_id: string | null
  error: Record<string, unknown> | null
}

let boss: PgBoss | undefined
let starting: Promise<PgBoss> | undefined
let workerRegistered = false

async function queue(): Promise<PgBoss> {
  if (!starting) {
    starting = (async () => {
      const instance = new PgBoss({ connectionString: dbConfig().ownerUrl })
      await instance.start()
      await instance.createQueue(DRY_RUN_QUEUE)
      boss = instance
      return instance
    })().catch((error: unknown) => {
      starting = undefined
      throw error
    })
  }
  return starting
}

function progress(data: DryRunJobData, status: JobRow['status'], reportId?: string, error?: Record<string, unknown>): void {
  publishEvent({
    type: 'rules.dry_run.progress',
    recipient_user_id: data.requested_by,
    job_id: data.job_id,
    rule_set_id: data.rule_set_id,
    status,
    ...(reportId ? { report_id: reportId } : {}),
    ...(error ? { error } : {}),
  })
}

/** A POST only persists intent and sends a queue message. It never invokes the evaluator. */
export async function enqueueDryRunJob(
  ruleSetId: string,
  period: string,
  requestedBy: string,
  effectiveFrom?: string,
): Promise<{ job_id: string; status: 'queued' }> {
  const { rows } = await appPool().query<{ version_hash: string | null }>(
    'SELECT version_hash FROM rule_set WHERE id = $1', [ruleSetId],
  )
  if (!rows[0]) throw new Error(`rule set ${ruleSetId} does not exist`)
  const versionHash = rows[0].version_hash ?? await createRuleSetService().versionHash(ruleSetId)
  const data: DryRunJobData = {
    job_id: ulid(), rule_set_id: ruleSetId, period, requested_by: requestedBy, version_hash: versionHash,
    ...(effectiveFrom ? { effective_from: effectiveFrom } : {}),
  }
  await appPool().query(
    `INSERT INTO dry_run_job (id, rule_set_id, period, effective_from, requested_by, version_hash)
     VALUES ($1, $2, $3, $4::date, $5, $6)`,
    [data.job_id, ruleSetId, period, effectiveFrom ?? null, requestedBy, versionHash],
  )
  try {
    const sent = await (await queue()).send(DRY_RUN_QUEUE, data)
    if (!sent) throw new Error('pg-boss did not accept the dry-run job')
  } catch (error) {
    await appPool().query(
      `UPDATE dry_run_job SET status = 'failed', error = $2::jsonb, updated_at = now() WHERE id = $1`,
      [data.job_id, JSON.stringify({ code: 'QueueUnavailable', message_ar: 'تعذّر بدء التشغيل الجاف', message_en: 'dry-run queue unavailable' })],
    )
    throw error
  }
  progress(data, 'queued')
  return { job_id: data.job_id, status: 'queued' }
}

/** Worker body is exported so the HTTP gate can finish a queued job deterministically. */
export async function handleDryRunJob(data: DryRunJobData): Promise<void> {
  // A queue message whose business request was removed during test reset or
  // maintenance must not manufacture a report without an accountable request.
  const { rows: requests } = await appPool().query<{ id: string }>(
    'SELECT id FROM dry_run_job WHERE id = $1', [data.job_id],
  )
  if (!requests[0]) return
  const { rows: existing } = await appPool().query<{ status: string }>(
    'SELECT status FROM dry_run_report WHERE id = $1', [data.job_id],
  )
  if (existing[0]?.status === 'complete') {
    await appPool().query(
      `UPDATE dry_run_job SET status = 'complete', report_id = $2, updated_at = now() WHERE id = $1`,
      [data.job_id, data.job_id],
    )
    progress(data, 'complete', data.job_id)
    return
  }
  await appPool().query(
    `UPDATE dry_run_job SET status = 'running', error = NULL, updated_at = now() WHERE id = $1`,
    [data.job_id],
  )
  progress(data, 'running')
  try {
    const runner = createPgDryRunner({ evaluator: createMonthlyEvaluator(), cohorts: createContractCohortSource() })
    const report = await runner.run(data.rule_set_id, data.period, data.requested_by, {
      effectiveFrom: data.effective_from,
      reportId: data.job_id,
      expectedHash: data.version_hash,
    })
    await appPool().query(
      `UPDATE dry_run_job SET status = 'complete', report_id = $2, updated_at = now() WHERE id = $1`,
      [data.job_id, report.id],
    )
    progress(data, 'complete', report.id)
  } catch (caught) {
    const error = caught instanceof DomainError
      ? caught.toEnvelope()
      : { code: 'DryRunFailed', message_ar: 'تعذّر إكمال التشغيل الجاف', message_en: 'dry run failed' }
    await appPool().query(
      `UPDATE dry_run_job SET status = 'failed', error = $2::jsonb, updated_at = now() WHERE id = $1`,
      [data.job_id, JSON.stringify(error)],
    )
    progress(data, 'failed', undefined, error)
  }
}

export async function getDryRunJob(jobId: string, ruleSetId: string, requestedBy: string): Promise<JobRow | undefined> {
  const { rows } = await appPool().query<JobRow>(
    `SELECT id AS job_id, rule_set_id, period, requested_by, version_hash, status, report_id, error
       FROM dry_run_job WHERE id = $1 AND rule_set_id = $2 AND requested_by = $3`,
    [jobId, ruleSetId, requestedBy],
  )
  return rows[0]
}

/** Production bootstrap registers the worker; HTTP tests leave it idle and drive the handler explicitly. */
export async function startDryRunWorker(): Promise<void> {
  const instance = await queue()
  if (workerRegistered) return
  await instance.work<DryRunJobData>(DRY_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) await handleDryRunJob(job.data)
  })
  workerRegistered = true
}

export async function stopDryRunQueue(): Promise<void> {
  await boss?.stop()
  boss = undefined
  starting = undefined
  workerRegistered = false
}
