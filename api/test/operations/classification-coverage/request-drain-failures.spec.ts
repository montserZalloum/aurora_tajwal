import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  createClassificationRequestDrainer,
  drainClassificationRequests,
  sweepClassificationRequests,
} from '../../../src/operations/classification/request-drain.js'

/**
 * PD-CLASSCOV — the durable request row records missing rules, bounds ordinary retries,
 * recovers an abandoned claim, and gives specs an awaitable/testable drain without patching
 * module globals or closing an app while a background callback still owns its pool.
 */

type RequestState = {
  status: string
  attempts: number
  last_error_code: string | null
  last_error: string | null
  run_id: string | null
}

type RequestOptions = { notBeforeMinutes?: number }

async function insertRequest(
  departmentId: string,
  period = '2026-08',
  options: RequestOptions = {},
): Promise<string> {
  const { rows: entities } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const legalEntityId = entities[0]?.id
  if (!legalEntityId) throw new Error('test fixture has no default legal entity')
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        source_ref, source_refs, requested_by, not_before)
     VALUES ($1, $2, 'department', $3, $4, 'pending', 'import', $5, ARRAY[$5]::text[], NULL,
             CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6::int * interval '1 minute') END)`,
    [id, legalEntityId, departmentId, period, `BATCH-${id}`, options.notBeforeMinutes ?? null],
  )
  return id
}

async function requestSources(id: string): Promise<{ source_ref: string | null; source_refs: string[] }> {
  const { rows } = await ownerPool().query<{ source_ref: string | null; source_refs: string[] }>(
    'SELECT source_ref, source_refs FROM classification_request WHERE id = $1',
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`missing classification_request ${id}`)
  return row
}

async function requestState(id: string): Promise<RequestState> {
  const { rows } = await ownerPool().query<RequestState>(
    `SELECT status, attempts, last_error_code, last_error, run_id
       FROM classification_request WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`missing classification_request ${id}`)
  return row
}

describe('classification request drainer failure handling', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('marks a missing active rule set failed without retrying', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)

    await drainClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'no_active_rule_set',
      run_id: null,
    })
  })

  it('retries a transient runner error and fails after the third attempt', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let calls = 0
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          calls += 1
          throw new Error('injected transient runner failure')
        },
      }),
      retryDelayMs: () => 0,
    })

    await drainer.drainClassificationRequests()
    await drainer.whenClassificationDrainIdle()

    expect(calls).toBe(3)
    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 3,
      last_error_code: 'error',
      last_error: 'injected transient runner failure',
      run_id: null,
    })
  })

  it('merges a retry collision into the pending sibling instead of escaping on the unique index', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let siblingId: string | undefined
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          siblingId = await insertRequest(org.openDepartmentId, '2026-08', { notBeforeMinutes: 30 })
          throw new Error('injected transient runner failure')
        },
      }),
      retryDelayMs: () => 0,
    })

    await drainer.drainClassificationRequests()

    expect(siblingId).toBeTruthy()
    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'merged_into_pending',
    })
    expect(await requestState(siblingId!)).toMatchObject({ status: 'pending', attempts: 0 })
    expect(await requestSources(siblingId!)).toMatchObject({
      source_ref: `BATCH-${siblingId}`,
      source_refs: [`BATCH-${siblingId}`, `BATCH-${id}`],
    })
  })

  it('recovers a stale running row during the sweep and records the recovery attempt', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(`UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`)
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 1
        WHERE id = $1`,
      [id],
    )

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({ status: 'complete', attempts: 3, last_error_code: null })
  })

  it('merges a stale running collision without aborting recovery of the sweep', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 1
        WHERE id = $1`,
      [id],
    )
    const siblingId = await insertRequest(org.openDepartmentId, '2026-08', { notBeforeMinutes: 30 })

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 2,
      last_error_code: 'merged_into_pending',
    })
    expect(await requestState(siblingId)).toMatchObject({ status: 'pending', attempts: 0 })
    expect(await requestSources(siblingId)).toMatchObject({
      source_ref: `BATCH-${siblingId}`,
      source_refs: [`BATCH-${siblingId}`, `BATCH-${id}`],
    })
  })

  it('two concurrent drain instances never run the same claimed row twice', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let calls = 0
    let announceStarted!: () => void
    let releaseRunner!: () => void
    const started = new Promise<void>((resolve) => { announceStarted = resolve })
    const blocked = new Promise<void>((resolve) => { releaseRunner = resolve })
    const createDrainer = () => createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          calls += 1
          announceStarted()
          await blocked
          throw new Error('leave pending for the concurrent-claim assertion')
        },
      }),
      retryDelayMs: () => 60_000,
    })
    const firstDrainer = createDrainer()
    const secondDrainer = createDrainer()

    const first = firstDrainer.drainClassificationRequests()
    await started
    const second = secondDrainer.drainClassificationRequests()
    releaseRunner()
    await Promise.all([first, second])
    await Promise.all([firstDrainer.whenClassificationDrainIdle(), secondDrainer.whenClassificationDrainIdle()])

    expect(calls).toBe(1)
    expect(await requestState(id)).toMatchObject({ status: 'pending', attempts: 1, last_error_code: 'error' })
  })
})
