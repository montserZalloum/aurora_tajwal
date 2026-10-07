import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'
import { computeDailySheetReadiness } from '../../../src/operations/attendance/daily-sheet-readiness.js'
import { createClassificationRequestDrainer } from '../../../src/operations/classification/request-drain.js'

const TARGETED_WAIT_MS = 250
const DRAIN_RESPONSE_BUDGET_MS = TARGETED_WAIT_MS + 1_000
const RESPONSE_BUDGET_MS = 4_000

function setEnv(name: string, value: string): () => void {
  const previous = process.env[name]
  process.env[name] = value
  return () => {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  }
}

async function beforeDeadline<T>(promise: Promise<T>, deadlineMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function insertRunningRequest(input: {
  legalEntityId: string
  departmentId: string
  period: string
  source: string
  startedAgeSeconds?: number
}) {
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        source_ref, source_refs, requested_at, started_at, attempts)
     VALUES ($1, $2, 'department', $3, $4, 'running', 'import', $5, ARRAY[$5]::text[],
             now(), now() - ($6::int * interval '1 second'), 1)`,
    [id, input.legalEntityId, input.departmentId, input.period, `${input.source}-${id}`, input.startedAgeSeconds ?? 0],
  )
  return id
}

describe('targeted sign drain bounds abandoned running requests', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await truncateAll(); await app.close() })

  it('refuses a running request within the wait budget, then signs after it completes', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { n: 791 })
    const sheet = world.sheets[0]!
    const requestId = await insertRunningRequest({
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      period: '2026-09',
      source: 'sign-running',
    })
    const restoreWait = setEnv('CLASSIFICATION_REQUEST_TARGETED_WAIT_MS', String(TARGETED_WAIT_MS))

    const readiness = await computeDailySheetReadiness(ownerPool(), {
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      siteId: world.org.siteId,
      date: sheet.entryDate,
    })
    const target = {
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      date: sheet.entryDate,
    }
    const directDrain = createClassificationRequestDrainer()
      .drainClassificationRequestsForDailySheet(target)
      .then(() => true)
    const directDrainReturnedWithinBudget = await beforeDeadline(directDrain, DRAIN_RESPONSE_BUDGET_MS) === true
    const startedAt = Date.now()
    const signPromise = world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    }).then((value) => ({ value }), (error: unknown) => ({ error }))
    let outcome: Awaited<typeof signPromise> | null = null
    let returnedWithinBudget = false
    try {
      outcome = await beforeDeadline(
        signPromise.then((value) => {
          returnedWithinBudget = Date.now() - startedAt <= RESPONSE_BUDGET_MS
          return value
        }),
        RESPONSE_BUDGET_MS,
      )
      if (!outcome) {
        await ownerPool().query(
          `UPDATE classification_request SET status = 'complete', finished_at = now()
            WHERE id = $1`, [requestId])
        outcome = await beforeDeadline(signPromise, 2_000)
      }
    } finally {
      await ownerPool().query(
        `UPDATE classification_request SET status = 'complete', finished_at = now()
          WHERE id = $1 AND status = 'running'`, [requestId])
      await beforeDeadline(directDrain, 2_000)
      restoreWait()
    }

    const response = outcome && 'value' in outcome ? outcome.value : null

    const blockers = readiness.blockers
    expect(directDrainReturnedWithinBudget).toBe(true)
    expect(readiness.ready).toBe(false)
    expect(blockers).toContainEqual(expect.objectContaining({
      kind: 'classification_in_progress',
      description: expect.stringMatching(/[\u0600-\u06FF]/),
    }))
    expect(returnedWithinBudget, `sign response took ${Date.now() - startedAt} ms`).toBe(true)
    expect(response).not.toBeNull()
    expect(response!.status, response!.text).toBe(409)
    expect(response!.body).toMatchObject({
      code: 'DailySheetNotReady',
      details: { blockers: [expect.objectContaining({ kind: 'classification_in_progress' })] },
    })

    if (response?.status === 409) {
      const completed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [world.final.id],
      })
      expect(completed.status, completed.text).toBe(200)
    }
  })

  it('does not wait for a running request older than the stale recovery threshold', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-02'], { n: 792 })
    const sheet = world.sheets[0]!
    const requestId = await insertRunningRequest({
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      period: '2026-09',
      source: 'sign-stale',
      startedAgeSeconds: 120,
    })
    const restoreWait = setEnv('CLASSIFICATION_REQUEST_TARGETED_WAIT_MS', '5000')
    const restoreStale = setEnv('CLASSIFICATION_REQUEST_STALE_MINUTES', '1')

    const startedAt = Date.now()
    const signPromise = world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    }).then((value) => value)
    let result: Awaited<typeof signPromise> | null = null
    let returnedWithinBudget = false
    let elapsed = 0
    let statusBeforeCleanup: string | null = null
    try {
      result = await beforeDeadline(signPromise, RESPONSE_BUDGET_MS)
      returnedWithinBudget = result !== null
      if (!result) {
        await ownerPool().query(
          `UPDATE classification_request SET status = 'complete', finished_at = now()
            WHERE id = $1`, [requestId])
        result = await beforeDeadline(signPromise, 2_000)
      }
      elapsed = Date.now() - startedAt
      statusBeforeCleanup = (await ownerPool().query<{ status: string }>(
        'SELECT status FROM classification_request WHERE id = $1', [requestId],
      )).rows[0]?.status ?? null
    } finally {
      await ownerPool().query(
        `UPDATE classification_request SET status = 'complete', finished_at = now()
          WHERE id = $1 AND status = 'running'`, [requestId])
      restoreWait()
      restoreStale()
    }

    expect(elapsed).toBeLessThan(RESPONSE_BUDGET_MS)
    expect(returnedWithinBudget).toBe(true)
    expect(statusBeforeCleanup).toBe('running')
    expect(result).not.toBeNull()
    expect(result!.status, result!.text).toBe(409)
    expect(result!.body).toMatchObject({
      code: 'DailySheetNotReady',
      details: { blockers: [expect.objectContaining({ kind: 'classification_in_progress' })] },
    })
  })
})
