import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HISTORICAL_TEMPLATE_SCHEMAS, templateIdFor } from '../../../db/seed/templates.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import {
  capturePayrollClassificationRefreshPairs,
  createClassificationRunner,
  markPayrollClassificationRefreshPairsConsumed,
  reconcileClassificationCoverage,
  sweepClassificationCoverageGaps,
  CLASSIFICATION_MISSING_DEFAULTS,
} from '../../../src/operations/classification/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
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

async function ageGapRecord(recordId: string): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
    await client.query(
      `UPDATE attendance_record
          SET updated_at = now() - (($2::int) * interval '1 minute')
        WHERE id = $1`,
      [recordId, CLASSIFICATION_MISSING_DEFAULTS.graceMinutes + 1],
    )
    await client.query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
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

  it('the scheduled set-based sweep opens a forgotten gap for an open accounting period', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const period = '2026-07'
    const world = await seedGapWorld(54206, period)
    await seedAccountingPeriodFixture({ departmentId: world.org.openDepartmentId, yearMonth: period })
    const payroll = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const manager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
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
    const rows = await classificationItem(world.org.legalEntityId, world.org.openDepartmentId, period)
    expect(swept).toBeGreaterThanOrEqual(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.role_code).toBe('payroll_accountant')
    const { rows: agedNotifications } = await ownerPool().query<{
      recipient_user_id: string
      severity: string
    }>(
      `SELECT recipient_user_id, severity FROM notification
        WHERE kind = 'classification_missing' ORDER BY recipient_user_id`,
    )
    expect(agedNotifications).toHaveLength(2)
    expect(agedNotifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ recipient_user_id: payroll.userAccountId, severity: 'warning' }),
      expect.objectContaining({ recipient_user_id: manager.userAccountId, severity: 'info' }),
    ]))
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
