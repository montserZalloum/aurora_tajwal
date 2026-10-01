import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SCOPE_LEVELS } from '@tajwal/contracts'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { type RuleSpec, target } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  createClassificationRequestDrainer,
  drainClassificationRequests,
} from '../../../src/operations/classification/request-drain.js'
import { sweepClassificationCoverageGaps } from '../../../src/operations/classification/coverage-reconcile.js'

const PERIOD = '2026-08'
const EIGHT_HOURS = 8 * 60 * 60

type World = {
  org: Awaited<ReturnType<typeof seedOrgFixture>>
  person: Awaited<ReturnType<typeof seedPersonFixture>>
  contract: Awaited<ReturnType<typeof seedContractFixture>>
  record?: Awaited<ReturnType<typeof seedAttendanceRecordFixture>>
}

async function seedWorld(n: number, recordDates: readonly string[] = []): Promise<World> {
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n, nameAr: `عامل طلب مراجعة التصنيف ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [] })
  let record: World['record']
  for (const entryDate of recordDates) {
    record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: EIGHT_HOURS,
      timesUnknown: true,
    })
  }
  return { org, person, contract, record }
}

async function setSystemRulesEffectiveFrom(legalEntityId: string, effectiveFrom: string): Promise<void> {
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = $2::date
      WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
    [legalEntityId, effectiveFrom],
  )
}

async function ageRecords(recordIds: readonly string[]): Promise<void> {
  await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
  try {
    await ownerPool().query(
      `UPDATE attendance_record SET updated_at = now() - interval '1 day' WHERE id = ANY($1::text[])`,
      [recordIds],
    )
  } finally {
    await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
  }
}

async function insertRequest(
  world: World,
  sourceKind: 'sweep' | 'import',
  requestedMinutesAgo = 0,
): Promise<string> {
  const id = ulid()
  const sourceRef = `review-fix-${sourceKind}-${id}`
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind, source_kinds,
        source_ref, source_refs, requested_at)
     VALUES ($1, $2, 'department', $3, $4, 'pending', $5, ARRAY[$5]::text[], $6,
             ARRAY[$6]::text[], now() - ($7::int * interval '1 minute'))`,
    [id, world.org.legalEntityId, world.org.openDepartmentId, PERIOD, sourceKind, sourceRef, requestedMinutesAgo],
  )
  return id
}

async function addRoundingRuleAfterExistingLayer(): Promise<void> {
  await seedRuleTemplates()
  const { rows } = await ownerPool().query<{
    kind: RuleSpec['kind']
    targeting: RuleSpec['targeting']
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set rs ON rs.id = r.rule_set_id
      WHERE rs.kind = 'system' AND rs.status = 'active' AND r.archived_at IS NULL
      ORDER BY r.sort_order, r.id`,
  )
  const rules: RuleSpec[] = rows
    .filter((row) => row.kind !== 'rounding')
    .map((row) => ({
      kind: row.kind,
      targeting: row.targeting,
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.template_id,
      parameters: row.parameters,
    }))
  rules.push({
    kind: 'rounding',
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    priority: 10_000,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: templateId('rounding'),
    parameters: { enabled: true, granularity: 'nearest_quarter', applied_at: 'per_day' },
  })
  await supersedeActiveSystemRuleSetFixture(rules, {
    ruleSetId: `RS-REVIEW-ROUND-${ulid()}`,
    version: 2,
    effectiveFrom: '2026-01-01',
  })
}

describe('classification review fixes · request windows, pacing, priority, and re-pay', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('completes a queued month whose first system rule set starts mid-month', async () => {
    await seedAttendanceRuleLayer()
    const world = await seedWorld(11201, ['2026-08-10', '2026-08-16', '2026-08-20'])
    await setSystemRulesEffectiveFrom(world.org.legalEntityId, '2026-08-16')
    await insertRequest(world, 'import')

    await drainClassificationRequests()

    const { rows: request } = await ownerPool().query<{
      status: string; last_error_code: string | null; run_id: string | null
    }>(
      `SELECT status, last_error_code, run_id FROM classification_request
        WHERE legal_entity_id = $1 AND scope_ref = $2 AND period = $3`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(request[0]).toMatchObject({ status: 'complete', last_error_code: null })
    expect(request[0]?.run_id).toBeTruthy()
    const { rows: days } = await ownerPool().query<{ entry_date: string; classified: boolean }>(
      `SELECT ar.entry_date::text AS entry_date, dc.id IS NOT NULL AS classified
         FROM attendance_record ar LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.employment_contract_id = $1 ORDER BY ar.entry_date`,
      [world.contract.id],
    )
    expect(days).toEqual([
      { entry_date: '2026-08-10', classified: false },
      { entry_date: '2026-08-16', classified: true },
      { entry_date: '2026-08-20', classified: true },
    ])
  })

  it('paces new sweep requests at the configured cap and picks the remaining scope up next tick', async () => {
    await seedAttendanceRuleLayer()
    const worlds = await Promise.all([
      seedWorld(11202, ['2026-08-05']),
      seedWorld(11203, ['2026-08-05']),
      seedWorld(11204, ['2026-08-05']),
    ])
    await Promise.all(worlds.map((world) => setSystemRulesEffectiveFrom(world.org.legalEntityId, '2026-01-01')))
    await ageRecords(worlds.flatMap((world) => world.record ? [world.record.id] : []))

    const previousCap = process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_ENQUEUE_PER_TICK
    process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_ENQUEUE_PER_TICK = '2'
    try {
      await sweepClassificationCoverageGaps()
      const firstTick = await ownerPool().query<{ scope_ref: string }>(
        `SELECT scope_ref FROM classification_request
          WHERE source_kind = 'sweep' AND period = $1 ORDER BY scope_ref`,
        [PERIOD],
      )
      expect(firstTick.rows).toHaveLength(2)
      const pacedOut = worlds.filter((world) => !firstTick.rows.some((row) => row.scope_ref === world.org.openDepartmentId))
      expect(pacedOut).toHaveLength(1)
      const { rows: pacedItems } = await ownerPool().query<{ count: number }>(
        `SELECT count(*)::int AS count FROM review_queue_item
          WHERE kind = 'classification_missing' AND department_id = $1
            AND period = $2 AND status <> 'resolved'`,
        [pacedOut[0]?.org.openDepartmentId, PERIOD],
      )
      expect(pacedItems[0]?.count).toBe(0)

      await sweepClassificationCoverageGaps()
      const secondTick = await ownerPool().query<{ scope_ref: string }>(
        `SELECT scope_ref FROM classification_request
          WHERE source_kind = 'sweep' AND period = $1 ORDER BY scope_ref`,
        [PERIOD],
      )
      expect(secondTick.rows).toHaveLength(3)
      expect(new Set(secondTick.rows.map((row) => row.scope_ref))).toEqual(
        new Set(worlds.map((world) => world.org.openDepartmentId)),
      )
    } finally {
      if (previousCap === undefined) delete process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_ENQUEUE_PER_TICK
      else process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_ENQUEUE_PER_TICK = previousCap
    }
  })

  it('claims an import request before an older pending sweep request', async () => {
    await seedAttendanceRuleLayer()
    await setSystemRulesEffectiveFrom((await seedOrgFixture()).legalEntityId, '2026-01-01')
    const sweepWorld = await seedWorld(11205)
    const importWorld = await seedWorld(11206)
    const sweepId = await insertRequest(sweepWorld, 'sweep', 20)
    const importId = await insertRequest(importWorld, 'import')
    const claimOrder: string[] = []
    let announceFirstClaim!: () => void
    let releaseFirstClaim!: () => void
    const firstClaimed = new Promise<void>((resolve) => { announceFirstClaim = resolve })
    const blocked = new Promise<void>((resolve) => { releaseFirstClaim = resolve })
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async (_trigger, selection) => {
          claimOrder.push(selection.scopeRef)
          if (claimOrder.length === 1) {
            announceFirstClaim()
            await blocked
          }
          return { run_id: undefined as unknown as string }
        },
      }),
    })

    const draining = drainer.drainClassificationRequests()
    await firstClaimed
    try {
      expect(claimOrder[0]).toBe(importWorld.org.openDepartmentId)
    } finally {
      releaseFirstClaim()
    }
    await draining
    await drainer.whenClassificationDrainIdle()
    expect(claimOrder).toEqual([importWorld.org.openDepartmentId, sweepWorld.org.openDepartmentId])
    const { rows: requests } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM classification_request WHERE id = ANY($1::text[])`,
      [[sweepId, importId]],
    )
    expect(requests.every((row) => row.status === 'complete')).toBe(true)
  })

  it('re-pays a sweep scope under the active rounding rules before classifying its day', async () => {
    await seedAttendanceRuleLayer()
    const world = await seedWorld(11207)
    await setSystemRulesEffectiveFrom(world.org.legalEntityId, '2026-01-01')
    await addRoundingRuleAfterExistingLayer()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contract.id,
      departmentId: world.org.openDepartmentId,
      entryDate: '2026-08-05',
      deviceSeconds: 20_400,
      payableSeconds: 20_400,
    })
    await insertRequest({ ...world, record }, 'sweep')

    await drainClassificationRequests()

    const { rows } = await ownerPool().query<{
      payable_seconds: number
      actual_seconds: number
      basic_seconds: number
      overtime_seconds: number
      rest_day_seconds: number
      holiday_seconds: number
    }>(
      `SELECT ar.payable_seconds, dc.actual_seconds, dc.basic_seconds, dc.overtime_seconds,
              dc.rest_day_seconds, dc.holiday_seconds
         FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.id = $1`,
      [record.id],
    )
    expect(rows[0]).toMatchObject({ payable_seconds: 20_700, actual_seconds: 20_700 })
    const row = rows[0]
    if (!row) throw new Error('sweep repair left the day unclassified')
    expect(row.basic_seconds + row.overtime_seconds + row.rest_day_seconds + row.holiday_seconds).toBe(20_700)
  })
})
