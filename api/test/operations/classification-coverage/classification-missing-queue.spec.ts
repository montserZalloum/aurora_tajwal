import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HISTORICAL_TEMPLATE_SCHEMAS, templateIdFor } from '../../../db/seed/templates.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import {
  capturePayrollClassificationRefreshPairs,
  createClassificationRunner,
  readClassificationCoverage,
  markPayrollClassificationRefreshPairsConsumed,
  reconcileClassificationCoverage,
  sweepClassificationCoverageGaps,
  CLASSIFICATION_MISSING_DEFAULTS,
} from '../../../src/operations/classification/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { readAttendanceClassificationCoverage } from '../../../src/operations/attendance/grid/classification-coverage-reader.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { createEscalationJob } from '../../../src/surfaces/workflow/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  createClassificationRequestDrainer,
  drainClassificationRequests,
} from '../../../src/operations/classification/request-drain.js'

/**
 * PD-542 — queue ownership, reconciliation, recovery, notification, and escalation for
 * incomplete classification coverage. The fixture creates a live contract-day but never
 * creates its `day_classification`; the 0408 reader therefore supplies the independent gap.
 */

const PERIOD = '2026-08'
const HOURS = 8 * 60 * 60

type GapWorld = {
  org: Awaited<ReturnType<typeof seedOrgFixture>>
  person: Awaited<ReturnType<typeof seedPersonFixture>>
  contract: Awaited<ReturnType<typeof seedContractFixture>>
  record: Awaited<ReturnType<typeof seedAttendanceRecordFixture>>
}

async function seedGapWorld(
  n: number,
  period = PERIOD,
  existingOrg?: Awaited<ReturnType<typeof seedOrgFixture>>,
): Promise<GapWorld> {
  const org = existingOrg ?? (await seedOrgFixture())
  const person = await seedPersonFixture({ n, nameAr: `موظف فجوة التصنيف ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: `${period}-05`,
    deviceSeconds: HOURS,
    payableSeconds: HOURS,
    timesUnknown: true,
  })
  return { org, person, contract, record }
}

function systemContext(legalEntityId: string): WriteContext & { legalEntityId: string } {
  return {
    actorId: 'system',
    actorRole: '',
    realm: 'staff',
    requestId: ulid(),
    legalEntityId,
  }
}

function coverageReadContext(legalEntityId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'W2-COVERAGE-READER',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: `${PERIOD}-31`,
  }
}

async function classificationItem(legalEntityId: string, departmentId: string, period: string) {
  const { rows } = await ownerPool().query<{
    id: string
    escalates_to_role_id: string | null
    role_code: string | null
    blocks_close: boolean
    department_id: string | null
    period: string | null
    due_hours: string | null
    evidence: Record<string, unknown>
    subject_ref: Record<string, unknown>
    status: string
  }>(
    `SELECT q.id, q.escalates_to_role_id, r.code AS role_code, q.blocks_close,
            q.department_id, q.period,
            EXTRACT(EPOCH FROM (q.due_at - q.detected_at)) / 3600 AS due_hours,
            q.evidence, q.subject_ref, q.status
       FROM review_queue_item q
       LEFT JOIN role r ON r.id = q.escalates_to_role_id
      WHERE q.legal_entity_id = $1 AND q.kind = 'classification_missing'
        AND q.department_id = $2 AND q.period = $3 AND q.status <> 'resolved'
      ORDER BY q.detected_at, q.id`,
    [legalEntityId, departmentId, period],
  )
  return rows
}

async function seedQueueSlaV2(legalEntityId: string): Promise<void> {
  const { rows } = await ownerPool().query<{
    kind: RuleSpec['kind']
    targeting: Record<string, unknown>
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set rs ON rs.id = r.rule_set_id
      WHERE rs.legal_entity_id = $1 AND rs.kind = 'system' AND rs.status = 'active'
        AND r.archived_at IS NULL
      ORDER BY r.sort_order, r.id`,
    [legalEntityId],
  )
  if (!rows.some((row) => row.kind === 'queue_sla')) {
    throw new Error(`expected an active queue_sla rule for entity ${legalEntityId}`)
  }
  const rules: RuleSpec[] = rows.map((row) => {
    const parameters = row.parameters
    const byKind = (parameters['by_kind'] ?? {}) as Record<string, unknown>
    return {
      kind: row.kind,
      targeting: row.targeting as RuleSpec['targeting'],
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.kind === 'queue_sla' ? templateIdFor('queue_sla', 2) : row.template_id,
      parameters:
        row.kind === 'queue_sla'
          ? {
              ...parameters,
              by_kind: Object.fromEntries(
                Object.entries(byKind).filter(([kind]) => kind !== 'classification_missing'),
              ),
            }
          : parameters,
    }
  })
  await supersedeActiveSystemRuleSetFixture(rules, { version: 2, effectiveFrom: '2026-01-01' })
}

async function addRequest(
  world: GapWorld,
  period: string,
  scope: { kind: 'department' | 'contract'; ref: string },
  status: 'pending' | 'complete' | 'failed',
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        attempts, started_at, finished_at, last_error_code, last_error)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7,
             CASE WHEN $6 IN ('failed', 'complete') THEN now() ELSE NULL END,
             CASE WHEN $6 IN ('failed', 'complete') THEN now() ELSE NULL END,
             CASE WHEN $6 = 'failed' THEN 'rule_failed' ELSE NULL END,
             CASE WHEN $6 = 'failed' THEN 'No classification rule matched' ELSE NULL END)`,
    [ulid(), world.org.legalEntityId, scope.kind, scope.ref, period, status, Number(status === 'failed')],
  )
}

async function insertFailedRequest(
  world: GapWorld,
  sourceKind: 'manual' | 'import' | 'sweep',
  errorCode: string,
  attempts: number,
): Promise<string> {
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind, source_kinds,
        attempts, started_at, finished_at, last_error_code, last_error)
     VALUES ($1, $2, 'department', $3, $4, 'failed', $5, ARRAY[$5]::text[], $6,
             now() - interval '1 minute', now(), $7, $8)`,
    [id, world.org.legalEntityId, world.org.openDepartmentId, PERIOD, sourceKind, attempts, errorCode, `failure ${errorCode}`],
  )
  return id
}

async function ageGapRecord(recordId: string): Promise<void> {
  // Each statement autocommits on its own — deliberately NOT wrapped in one transaction.
  // `attendance_record` carries a DEFERRABLE INITIALLY DEFERRED constraint trigger
  // (`attendance_record_has_effective_segment`, migration 1150, PD-673 R1), so an UPDATE
  // inside an open transaction leaves a *pending trigger event* on the table and the next
  // `ALTER TABLE ... ENABLE TRIGGER` is refused with `0A000: cannot ALTER TABLE
  // "attendance_record" because it has pending trigger events`. Autocommit lets the deferred
  // trigger fire at the end of the UPDATE's own transaction, so the re-enable finds none.
  // Same shape as `ageRecords` in review-fixes-request-drain-and-sweep.spec.ts.
  await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
  try {
    await ownerPool().query(
      `UPDATE attendance_record
          SET updated_at = now() - (($2::int) * interval '1 minute')
        WHERE id = $1`,
      [recordId, CLASSIFICATION_MISSING_DEFAULTS.graceMinutes + 1],
    )
  } finally {
    await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
  }
}

describe('classification_missing queue item (PD-542)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('freezes queue_sla v2 and opens one department-period item owned by payroll_accountant', async () => {
    const historical = HISTORICAL_TEMPLATE_SCHEMAS.queue_sla?.[2] as {
      properties: {
        by_kind: {
          default: Record<string, Record<string, unknown>>
          propertyNames: { enum: string[] }
          additionalProperties: { properties: Record<string, unknown> }
        }
      }
    }
    expect(Object.keys(historical.properties.by_kind.default).toSorted()).toEqual([
      'negative_net',
      'negative_rest_gap',
      'roster_exceeds_nominal',
      'tax_brackets_missing',
      'unauthorised_overtime',
    ])
    expect(historical.properties.by_kind.propertyNames.enum).toHaveLength(28)
    expect(historical.properties.by_kind.propertyNames.enum).not.toContain('classification_missing')
    expect(historical.properties.by_kind.additionalProperties.properties).not.toHaveProperty('notify_role')

    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54201)
    await seedQueueSlaV2(world.org.legalEntityId)
    const { rows: v2RuleRows } = await ownerPool().query<{
      template_version: number
      has_classification_missing: boolean
      has_notify_role: boolean
    }>(
      `SELECT template.template_version,
              (r.parameters->'by_kind') ? 'classification_missing' AS has_classification_missing,
              EXISTS (
                SELECT 1 FROM jsonb_each(r.parameters->'by_kind') AS entry(kind, value)
                 WHERE entry.value ? 'notify_role'
              ) AS has_notify_role
         FROM rule r JOIN rule_template template ON template.id = r.template_id
         JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.kind = 'queue_sla' AND template.id = $1
          AND rs.legal_entity_id = $2 AND rs.kind = 'system' AND rs.status = 'active'`,
      [templateIdFor('queue_sla', 2), world.org.legalEntityId],
    )
    expect(v2RuleRows).toEqual([{
      template_version: 2,
      has_classification_missing: false,
      has_notify_role: false,
    }])
    await ageGapRecord(world.record.id)
    const ctx = systemContext(world.org.legalEntityId)
    const first = await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      ctx,
    )
    const second = await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      ctx,
    )
    const rows = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)
    expect(first).toMatchObject({ opened: true, inFlight: false })
    expect(second).toMatchObject({ opened: false, inFlight: false })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      role_code: 'payroll_accountant',
      blocks_close: true,
      department_id: world.org.openDepartmentId,
      period: PERIOD,
      subject_ref: { department_id: world.org.openDepartmentId, period: PERIOD },
      evidence: { missing: 1, stale: 0, halted: 0 },
    })
    expect(Number(rows[0]?.due_hours)).toBe(24)
  })

  it.each([
    { label: 'department request', kind: 'department' as const },
    { label: 'contract request', kind: 'contract' as const },
  ])('does not open while a $label is pending', async ({ kind }) => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(kind === 'department' ? 54202 : 54203)
    await addRequest(
      world,
      PERIOD,
      kind === 'department'
        ? { kind, ref: world.org.openDepartmentId }
        : { kind, ref: world.contract.id },
      'pending',
    )
    const result = await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      systemContext(world.org.legalEntityId),
    )
    expect(result).toMatchObject({ opened: false, inFlight: true })
    expect(await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)).toEqual([])
  })

  it('opens immediately for a failed request and stores its error evidence', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54204)
    await addRequest(world, PERIOD, { kind: 'department', ref: world.org.openDepartmentId }, 'failed')
    // A later success for another scope must not mask the department scope's latest failure.
    await addRequest(world, PERIOD, { kind: 'contract', ref: world.contract.id }, 'complete')
    await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      systemContext(world.org.legalEntityId),
    )
    const rows = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.evidence).toMatchObject({
      missing: 1,
      last_error_code: 'rule_failed',
      last_error: 'No classification rule matched',
    })
  })

  it('resolves the item once a real classification run completes the coverage', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54205)
    await ageGapRecord(world.record.id)
    await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      systemContext(world.org.legalEntityId),
    )
    const refreshPairs = await withTransaction(() =>
      capturePayrollClassificationRefreshPairs([world.contract.id], [PERIOD]),
    )
    const actor = await app.asStaff()
    const runnerContext: WriteContext & { legalEntityId: string } = {
      actorId: actor.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: world.org.legalEntityId,
    }
    await createClassificationRunner().run(
      { scope: 'contract', ref: world.contract.id, period: PERIOD },
      runnerContext,
    )
    await withTransaction(() => markPayrollClassificationRefreshPairsConsumed(refreshPairs))
    await reconcileClassificationCoverage(
      { legalEntityId: world.org.legalEntityId, departmentId: world.org.openDepartmentId, period: PERIOD },
      systemContext(world.org.legalEntityId),
    )
    const { rows } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      resolution_note: string | null
      resolved_by: string | null
    }>('SELECT status, resolution_kind, resolution_note, resolved_by FROM review_queue_item WHERE kind = $1', [
      'classification_missing',
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'resolved',
      resolution_kind: 'acknowledged',
      resolution_note: 'اكتمل التصنيف تلقائياً',
      resolved_by: 'system',
    })
  })

  it('the sweep discovers a gap with no import request, coalesces repeated sweeps, then repairs it', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const period = '2026-07'
    const world = await seedGapWorld(54206, period)
    await seedAccountingPeriodFixture({ departmentId: world.org.openDepartmentId, yearMonth: period })
    const target = {
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      period,
    }
    const young = await reconcileClassificationCoverage(target, systemContext(world.org.legalEntityId))
    expect(young).toMatchObject({ opened: false, inFlight: true })
    expect(await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, period)).toEqual([])
    const { rows: prematureNotifications } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM notification WHERE kind = 'classification_missing'`,
    )
    expect(prematureNotifications[0]?.count).toBe(0)

    await ageGapRecord(world.record.id)
    const swept = await sweepClassificationCoverageGaps()
    await sweepClassificationCoverageGaps()
    expect(swept).toBeGreaterThanOrEqual(1)
    const { rows: queued } = await ownerPool().query<{
      count: number
      status: string
      source_kind: string
      attempts: number
    }>(
      `SELECT count(*) OVER ()::int AS count, status, source_kind, attempts
         FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2 AND period = $3
        ORDER BY requested_at DESC LIMIT 1`,
      [world.org.legalEntityId, world.org.openDepartmentId, period],
    )
    expect(queued[0]).toMatchObject({ count: 1, status: 'pending', source_kind: 'sweep', attempts: 0 })
    expect(await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, period)).toEqual([])

    await drainClassificationRequests()
    const { rows: coverage } = await ownerPool().query<{ missing: number; stale: number }>(
      `SELECT missing, stale FROM classification_coverage($1::text[], $2::date, $3::date)`,
      [[world.contract.id], `${period}-01`, `${period}-31`],
    )
    expect(coverage[0]).toMatchObject({ missing: 0, stale: 0 })
    expect(await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, period)).toEqual([])
  })

  it('recovers an import request after its third drain attempt with one sweep request', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54208)
    const failedId = await insertFailedRequest(world, 'import', 'error', 3)

    await sweepClassificationCoverageGaps()
    const { rows: queued } = await ownerPool().query<{
      status: string
      source_kind: string
      attempts: number
    }>(
      `SELECT status, source_kind, attempts FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2 AND period = $3
          AND id <> $4 ORDER BY requested_at DESC LIMIT 1`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD, failedId],
    )
    expect(queued[0]).toMatchObject({ status: 'pending', source_kind: 'sweep', attempts: 0 })

    await drainClassificationRequests()
    const { rows: recovered } = await ownerPool().query<{ status: string; run_id: string | null }>(
      'SELECT status, run_id FROM classification_request WHERE id <> $1 AND scope_ref = $2 ORDER BY requested_at DESC LIMIT 1',
      [failedId, world.org.openDepartmentId],
    )
    expect(recovered[0]?.status).toBe('complete')
    const { rows: trigger } = await ownerPool().query<{ trigger_kind: string }>(
      'SELECT trigger_kind FROM classification_run WHERE id = $1',
      [recovered[0]?.run_id],
    )
    expect(trigger[0]?.trigger_kind).toBe('sweep')
  })

  it('records all three failed attempts and surfaces request_failed coverage', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54218)
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01'
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
      [world.org.legalEntityId],
    )
    const requestId = ulid()
    const error = 'injected terminal classification failure'
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
          source_ref, source_refs, requested_by)
       VALUES ($1, $2, 'department', $3, $4, 'pending', 'manual', $5, ARRAY[$5]::text[], NULL)`,
      [requestId, world.org.legalEntityId, world.org.openDepartmentId, PERIOD, `MANUAL-${requestId}`],
    )
    const drainer = createClassificationRequestDrainer({
      retryDelayMs: () => 0,
      runnerFactory: () => ({
        runWithTrigger: async () => { throw new Error(error) },
      }),
    })

    await drainer.drainClassificationRequests()

    const { rows: requestRows } = await ownerPool().query<{
      status: string
      attempts: number
      last_error: string | null
    }>(
      `SELECT status, attempts, last_error FROM classification_request WHERE id = $1`,
      [requestId],
    )
    const { rows: failedRuns } = await ownerPool().query<{
      id: string
      status: string
      error: string | null
      classification_request_id: string | null
    }>(
      `SELECT id, status, error, classification_request_id FROM classification_run
        WHERE classification_request_id = $1 ORDER BY started_at, id`,
      [requestId],
    )
    const { coverage } = await readClassificationCoverage({
      contractIds: [world.contract.id],
      from: `${PERIOD}-01`,
      to: `${PERIOD}-31`,
    })

    expect(requestRows).toEqual([{ status: 'failed', attempts: 3, last_error: error }])
    expect(failedRuns).toHaveLength(3)
    expect(new Set(failedRuns.map((run) => run.id)).size).toBe(3)
    expect(failedRuns.every((run) =>
      run.status === 'failed' && run.error === error && run.classification_request_id === requestId,
    )).toBe(true)
    expect(coverage).toMatchObject({
      refresh_state: 'attention',
      refresh_reason_code: 'request_failed',
    })
  })

  it('opens a durable recovery item after three sweep requests in 24 hours and stops enqueueing', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54209)
    await insertFailedRequest(world, 'sweep', 'error', 3)
    await insertFailedRequest(world, 'sweep', 'error', 3)
    await insertFailedRequest(world, 'sweep', 'error', 3)

    await sweepClassificationCoverageGaps()
    await sweepClassificationCoverageGaps()
    const { rows: requests } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2 AND period = $3`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(requests[0]?.count).toBe(3)
    const items = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)
    expect(items).toHaveLength(1)
    expect(items[0]?.evidence).toMatchObject({
      last_error_code: 'error',
      attempts: 3,
      why_auto_recovery_stopped: 'sweep_request_budget_exhausted',
      sweep_requests_in_last_24_hours: 3,
      sweep_request_budget: 3,
    })
    const { coverage } = await readClassificationCoverage({
      contractIds: [world.contract.id],
      from: `${PERIOD}-01`,
      to: `${PERIOD}-31`,
    })
    expect(coverage).toMatchObject({
      refresh_state: 'attention',
      refresh_reason_code: 'retry_budget_exhausted',
    })
  })

  it('does not auto-enqueue after no_active_rule_set and stores the human-decision reason', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54210)
    await insertFailedRequest(world, 'import', 'no_active_rule_set', 1)

    await sweepClassificationCoverageGaps()
    const { rows: requests } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2 AND period = $3`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(requests[0]?.count).toBe(1)
    const items = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)
    expect(items[0]?.evidence).toMatchObject({
      last_error_code: 'no_active_rule_set',
      why_auto_recovery_stopped: 'no_active_rule_set_requires_human_rule_activation',
    })
    const { coverage } = await readClassificationCoverage({
      contractIds: [world.contract.id],
      from: `${PERIOD}-01`,
      to: `${PERIOD}-31`,
    })
    expect(coverage).toMatchObject({
      refresh_state: 'attention',
      refresh_reason_code: 'no_active_rule_set',
    })
  })

  it('stops on fresh subject halts and records the halt evidence instead of retrying', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54211)
    await ageGapRecord(world.record.id)
    const { rows: rules } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
      [world.org.legalEntityId],
    )
    const runId = `CRUN-SWEEP-HALT-${world.contract.id}`
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status,
          rule_set_id, started_at, finished_at, record_count, halted_count, halts)
       VALUES ($1, $2, 'person', $3, $4, 'manual', 'complete', $5,
               now(), now(), 1, 1, $6::jsonb)`,
      [runId, world.org.legalEntityId, world.person.id, PERIOD, rules[0]!.id,
        JSON.stringify([{ subject: world.person.id, code: 'NoRuleResolves', rules: ['RULE-MISSING'] }])],
    )

    await sweepClassificationCoverageGaps()
    const { rows: requests } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2 AND period = $3`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(requests[0]?.count).toBe(0)
    const items = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD)
    expect(items[0]?.evidence).toMatchObject({
      halted: 1,
      halt_code: 'NoRuleResolves',
      why_auto_recovery_stopped: 'all_remaining_gaps_are_halts_after_last_record_change',
    })
    const { coverage } = await readClassificationCoverage({
      contractIds: [world.contract.id],
      from: `${PERIOD}-01`,
      to: `${PERIOD}-31`,
    })
    expect(coverage).toMatchObject({
      refresh_state: 'attention',
      refresh_reason_code: 'halted',
      refresh_reason: 'أيام متوقفة بسبب تعارض في قواعد الاحتساب — راجع القواعد.',
    })
    expect(coverage.halted).toBe(1)
  })

  it('does not let a failed latest run suppress a live coverage repair', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54217)
    await ageGapRecord(world.record.id)
    const { rows: rules } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
      [world.org.legalEntityId],
    )
    const halt = JSON.stringify([{ subject: world.person.id, code: 'AmbiguousRuleResolution', rules: [] }])
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status,
          rule_set_id, started_at, finished_at, record_count, halted_count, halts)
       VALUES ($1, $2, 'person', $3, $4, 'manual', 'complete', $5,
               now() - interval '2 hours', now() - interval '2 hours', 1, 1, $6::jsonb),
              ($7, $2, 'person', $3, $4, 'sweep', 'failed', $5,
               now(), now(), 1, 1, $8::jsonb)`,
      [
        `CRUN-COVERAGE-HALT-${world.contract.id}`,
        world.org.legalEntityId,
        world.person.id,
        PERIOD,
        rules[0]!.id,
        halt,
        `CRUN-COVERAGE-FAILED-${world.contract.id}`,
        JSON.stringify([{ subject: world.person.id, code: 'WorkerCrash', rules: [] }]),
      ],
    )

    await sweepClassificationCoverageGaps()

    const { rows: requests } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2
          AND period = $3 AND source_kind = 'sweep'`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(requests).toEqual([{ status: 'pending' }])
  })

  it('keeps a complete contract current beside a department-level missing item', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    const gapWorld = await seedGapWorld(54214, PERIOD, org)
    const completeWorld = await seedGapWorld(54215, PERIOD, org)
    await ageGapRecord(gapWorld.record.id)
    await insertFailedRequest(gapWorld, 'manual', 'rule_failed', 1)
    await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      systemContext(org.legalEntityId),
    )

    const refreshPairs = await withTransaction(() =>
      capturePayrollClassificationRefreshPairs([completeWorld.contract.id], [PERIOD]),
    )
    const actor = await app.asStaff()
    await createClassificationRunner().run(
      { scope: 'contract', ref: completeWorld.contract.id, period: PERIOD },
      {
        actorId: actor.userAccountId,
        actorRole: 'payroll_accountant',
        realm: 'staff',
        requestId: ulid(),
        legalEntityId: org.legalEntityId,
      },
    )
    await withTransaction(() => markPayrollClassificationRefreshPairsConsumed(refreshPairs))

    const input = {
      contractIds: [gapWorld.contract.id, completeWorld.contract.id],
      from: `${PERIOD}-01`,
      to: `${PERIOD}-31`,
    }
    const serviceResult = await readClassificationCoverage(input)
    const gridResult = await readAttendanceClassificationCoverage({
      ctx: coverageReadContext(org.legalEntityId),
      ...input,
    })
    expect(serviceResult.contracts.find((row) => row.employment_contract_id === gapWorld.contract.id))
      .toMatchObject({ refresh_state: 'attention', refresh_reason_code: 'request_failed' })
    expect(serviceResult.contracts.find((row) => row.employment_contract_id === completeWorld.contract.id))
      .toMatchObject({ status: 'complete', refresh_state: 'current', refresh_reason_code: null })
    expect(gridResult.contracts.get(gapWorld.contract.id))
      .toMatchObject({ refresh_state: 'attention', refresh_reason_code: 'request_failed' })
    expect(gridResult.contracts.get(completeWorld.contract.id))
      .toMatchObject({ status: 'complete', refresh_state: 'current', refresh_reason_code: null })
  })

  it('notifies both roles once on open and escalates to notify_role with the close link', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const world = await seedGapWorld(54207)
    await seedQueueSlaV2(world.org.legalEntityId)
    const payroll = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const manager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    await ageGapRecord(world.record.id)
    const target = {
      legalEntityId: world.org.legalEntityId,
      departmentId: world.org.openDepartmentId,
      period: PERIOD,
    }
    await reconcileClassificationCoverage(target, systemContext(world.org.legalEntityId))
    await reconcileClassificationCoverage(target, systemContext(world.org.legalEntityId))
    const item = (await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, PERIOD))[0]
    if (!item) throw new Error('classification_missing item did not open')
    const { rows: openedNotifications } = await ownerPool().query<{
      recipient_user_id: string
      kind: string
      severity: string
      entity_type: string
      entity_id: string
      link: string | null
      dedupe_key: string
    }>(
      `SELECT recipient_user_id, kind, severity, entity_type, entity_id, link, dedupe_key
         FROM notification WHERE entity_type = 'review_queue_item' AND entity_id = $1
        ORDER BY recipient_user_id`,
      [item.id],
    )
    const closeLink = `/payroll/close?department=${world.org.openDepartmentId}&period=${PERIOD}`
    expect(openedNotifications).toHaveLength(2)
    expect(openedNotifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipient_user_id: payroll.userAccountId,
          kind: 'classification_missing',
          severity: 'warning',
          entity_type: 'review_queue_item',
          entity_id: item.id,
          link: closeLink,
        }),
        expect.objectContaining({
          recipient_user_id: manager.userAccountId,
          kind: 'classification_missing',
          severity: 'info',
          entity_type: 'review_queue_item',
          entity_id: item.id,
          link: closeLink,
        }),
      ]),
    )
    expect(openedNotifications.every((row) => row.dedupe_key.startsWith(`classification_missing:${world.org.openDepartmentId}:${PERIOD}:`))).toBe(true)

    await ownerPool().query(`UPDATE review_queue_item SET due_at = '2026-08-01T00:00:00Z' WHERE id = $1`, [item.id])
    await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, '2026-08-03T12:00:00Z'))
    const { rows: escalations } = await ownerPool().query<{
      recipient_user_id: string
      kind: string
      severity: string
      link: string | null
    }>(
      `SELECT recipient_user_id, kind, severity, link
         FROM notification WHERE entity_id = $1 AND kind = 'escalation'`,
      [item.id],
    )
    expect(escalations).toContainEqual(
      expect.objectContaining({
        recipient_user_id: manager.userAccountId,
        kind: 'escalation',
        severity: 'info',
        link: closeLink,
      }),
    )
  })
})
