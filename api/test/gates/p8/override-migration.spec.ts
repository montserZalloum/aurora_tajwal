/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:22; spec.md §2.8 and §4.
 * Pins P8-RULINGS.md R-16/A-10/A-11/A-15. Synthetic register has 40 rows, 6 unexplained;
 * 40 source_ref overrides need two actors and 40 immutable applied ledger entries. The
 * retry adds one reversal and one applied row, edits none. Eleven personal rules produce
 * one successor draft with person-scope rules; the base-rate entry is a contract-amend
 * follow-up. No client data. Owed by P8-T12, exceptions read by P8-T11.
 */
import { expect, it } from 'vitest'
import { holidayAllowanceParameters, otRuleParameters, phMultiplierParameters, restDayMultiplierParameters } from '@tajwal/contracts'
import { createStandingOverrideMigrationService } from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp } from '../../support/app.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('migrates the standing register by two hands, preserves ledger entries, and builds one person-scope successor', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const before = await ownerPool().query<{ active_id: string | null; draft_count: string }>(
    `SELECT (SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active' LIMIT 1) AS active_id,
            (SELECT count(*)::text FROM rule_set WHERE kind = 'system' AND status = 'draft') AS draft_count`,
  )
  const activeRuleSetId = before.rows[0]?.active_id
  const initialDraftCount = Number(before.rows[0]?.draft_count ?? '0')
  const migration = createStandingOverrideMigrationService()
  const unexplainedRows = world.overrideRegister.filter((row) => row.reason_code === 'MIG-UNEXPLAINED')
  expect(unexplainedRows).toHaveLength(6)
  expect(unexplainedRows.filter((row) => row.source_ref.includes('/unexplained-anchors/'))).toHaveLength(4)
  expect(unexplainedRows.filter((row) => row.source_ref.includes('/manual-pots/'))).toHaveLength(2)
  const contradictoryAnchors = unexplainedRows.filter((row) => row.source_ref.includes('/unexplained-anchors/'))
  expect(contradictoryAnchors.every((row) => row.note === null && row.money_effect === null && row.computed_value !== row.applied_value)).toBe(true)
  expect(unexplainedRows.filter((row) => row.source_ref.includes('/manual-pots/')).every((row) => row.reason_code === 'MIG-UNEXPLAINED' && row.subject_ref.migration.kind === 'MIG-UNEXPLAINED')).toBe(true)
  for (const row of world.overrideRegister.filter((entry) => entry.rule_kind !== undefined)) {
    if (!row.parameters || !row.rule_kind) throw new Error('synthetic personal-rate row has no strict rule payload')
    const parsed = row.rule_kind === 'rest_day_multiplier'
      ? restDayMultiplierParameters.parse(row.parameters)
      : row.rule_kind === 'ph_multiplier'
        ? phMultiplierParameters.parse(row.parameters)
        : row.rule_kind === 'ot_rule'
          ? otRuleParameters.parse(row.parameters)
          : holidayAllowanceParameters.parse(row.parameters)
    expect(parsed).toBeDefined()
    expect(row.subject_ref).toMatchObject({ person_id: row.person_id, employment_contract_id: row.employment_contract_id })
  }
  const baseRateRow = world.overrideRegister.find((row) => row.follow_up === 'identity.contract.amend')
  if (!baseRateRow || baseRateRow.rule_kind !== undefined) throw new Error('synthetic base-rate follow-up row missing')
  const personalRateRow = world.overrideRegister.find((row) => row.rule_kind !== undefined)
  if (!personalRateRow) throw new Error('synthetic personal-rate row missing')
  const deniedSourceRef = `${personalRateRow.source_ref}/without-rule-permissions`
  const beforeDeniedDrafts = await ownerPool().query<{ count: string }>(
    "SELECT count(*)::text FROM rule_set WHERE kind = 'system' AND status = 'draft'",
  )
  await expectServiceError(
    () => migration.migrate(
      [{ ...personalRateRow, source_ref: deniedSourceRef }],
      migrationWriteContext(actors.entererId, 'Check personal-rate migration grants', 'payroll_accountant'),
    ),
    { status: 403, code: 'PermissionDenied' },
  )
  const deniedOverrides = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text FROM "override" WHERE source_ref = $1', [deniedSourceRef],
  )
  const afterDeniedDrafts = await ownerPool().query<{ count: string }>(
    "SELECT count(*)::text FROM rule_set WHERE kind = 'system' AND status = 'draft'",
  )
  expect(deniedOverrides.rows[0]?.count).toBe('0')
  expect(afterDeniedDrafts.rows[0]?.count).toBe(beforeDeniedDrafts.rows[0]?.count)

  const created = await migration.migrate(
    world.overrideRegister,
    withRuleDraftPermissions(migrationWriteContext(actors.entererId, 'Migrate synthetic standing override register', 'payroll_accountant')),
  )
  const migrationId = created.migration_id
  expect(created.created).toBe(40)
  expect(created.unexplained).toBe(6)
  expect(created.follow_ups).toContainEqual({
    source_ref: baseRateRow.source_ref,
    person_id: baseRateRow.person_id,
    employment_contract_id: baseRateRow.employment_contract_id,
    follow_up: 'identity.contract.amend',
  })
  const sourceRefs = world.overrideRegister.map((row) => row.source_ref)
  const proposalRows = await ownerPool().query<{ id: string; status: string; source_ref: string | null; subject_ref: Record<string, unknown> }>(
    'SELECT id, status, source_ref, subject_ref FROM "override" WHERE source_ref = ANY($1::text[])', [sourceRefs],
  )
  expect(proposalRows.rows).toHaveLength(40)
  expect(proposalRows.rows.every((row) => row.status === 'proposed' && Boolean(row.source_ref))).toBe(true)
  const unexplained = proposalRows.rows.filter((row) => row.subject_ref.migration && (row.subject_ref.migration as { kind?: string }).kind === 'MIG-UNEXPLAINED')
  expect(unexplained).toHaveLength(6)

  const unexplainedSource = world.overrideRegister.find((row) => row.reason_code === 'MIG-UNEXPLAINED')
  const first = proposalRows.rows.find((row) => row.source_ref === unexplainedSource?.source_ref)?.id
  if (!first || !unexplainedSource) throw new Error('synthetic unexplained override proposal missing')
  await expectServiceError(
    () => migration.approve(migrationId, migrationWriteContext(actors.entererId, 'Attempt same-actor approval', 'payroll_accountant'), 'Synthetic review.'),
    { status: 409, code: 'SameActor' },
  )
  await migration.approve(migrationId, migrationWriteContext(actors.approverId, 'Approve synthetic standing override', 'payroll_accountant'), 'Second synthetic reviewer approved the documented value.')
  const proposed = proposalRows.rows.map((row) => row.id)
  const appliedRows = await ownerPool().query<{ id: string; status: string; approved_by: string | null; source_ref: string | null }>(
    'SELECT id, status, approved_by, source_ref FROM "override" WHERE id = ANY($1::text[])', [proposed],
  )
  expect(appliedRows.rows).toHaveLength(40)
  expect(appliedRows.rows.every((row) => row.status === 'applied' && row.approved_by === actors.approverId && Boolean(row.source_ref))).toBe(true)
  const appliedLedgerCount = await ownerPool().query<{ count: string }>(
    "SELECT count(*)::text FROM exception_ledger_entry WHERE override_id = ANY($1::text[]) AND kind = 'applied'", [proposed],
  )
  expect(appliedLedgerCount.rows[0]?.count).toBe('40')

  // item 4 — an ordinary (non-migrated) override in the same entity exists too; the
  // server-side `migrated` filter must exclude it from the service list and the HTTP route.
  const ordinaryOverrideId = 'SYNTHETIC-ORDINARY-OVERRIDE'
  const ordinaryReasonCodeId = world.reasonCodeIds['MIG-EXEMPT']
  const ordinaryPersonId = world.subjects[0]?.person.id
  if (!ordinaryReasonCodeId || !ordinaryPersonId) throw new Error('synthetic ordinary-override fixture is incomplete')
  const ordinaryLegalEntity = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM "override" WHERE id = $1', [first],
  )
  const ordinaryLegalEntityId = ordinaryLegalEntity.rows[0]?.legal_entity_id
  if (!ordinaryLegalEntityId) throw new Error('synthetic migrated override has no legal entity')
  await ownerPool().query(
    `INSERT INTO "override" (id, legal_entity_id, subject_ref, computed_value, applied_value, reason_code_id, status, proposed_by)
     VALUES ($1, $2, $3::jsonb, to_jsonb($4::text), to_jsonb($5::text), $6, 'proposed', $7)`,
    [ordinaryOverrideId, ordinaryLegalEntityId, JSON.stringify({ person_id: ordinaryPersonId }), '1.0000', '2.0000', ordinaryReasonCodeId, actors.entererId],
  )

  // W3-9 — the A-24 panel reads only migrated overrides server-side, and each row carries
  // the migration id the second hand's approve names.
  const payrollOverrides = await import('../../../src/money/payroll/index.js')
  const migratedList = await payrollOverrides.createPayrollOverrideService().list(
    migrationWriteContext(actors.approverId).scopeContext,
    { migrated: true, page: 1, limit: 100 },
  )
  expect(migratedList.total_row_count).toBe(40)
  expect(migratedList.rows.every((row) => row.migration_id === migrationId)).toBe(true)
  expect(migratedList.rows.some((row) => row.id === ordinaryOverrideId)).toBe(false)

  const app = await createTestApp()
  try {
    const proposer = await app.asStaff({ login: 'p8-override-void-review' })
    const replacementApprover = await app.asStaff({ login: 'p8-override-replacement-approver' })
    // W3-9/item 2 — `migrated=true` is a query STRING, not a boolean literal; the schema
    // coerces it and the route returns only the migrated rows (a 422 here was the bug).
    const migratedHttp = await proposer.agent.get('/api/overrides?migrated=true&page=1&limit=100')
    expect(migratedHttp.status).toBe(200)
    expect(migratedHttp.body.rows.length).toBeGreaterThan(0)
    expect(migratedHttp.body.rows.every((row: { migration_id?: string | null }) => row.migration_id === migrationId)).toBe(true)
    // item 4 — the ordinary override is absent from `migrated=true` (and so is its count).
    expect(migratedHttp.body.rows.some((row: { id?: string }) => row.id === ordinaryOverrideId)).toBe(false)
    expect(migratedHttp.body.total_row_count).toBe(40)
    const chase = await proposer.agent.get('/api/reports/exceptions-ledger?unexplained=true')
    expect(chase.status).toBe(200)
    expect(chase.body.rows).toHaveLength(6)
    expect(chase.body.rows.every((row: Record<string, unknown>) => row.reason_code === 'MIG-UNEXPLAINED')).toBe(true)
    const voidReasonCodeId = world.reasonCodeIds['MIG-CONTROL-EXPLAINED']
    const replacementReasonCodeId = world.reasonCodeIds['MIG-EXEMPT']
    if (!voidReasonCodeId || !replacementReasonCodeId) throw new Error('synthetic void or replacement reason code missing')
    const voided = await proposer.agent.post(`/api/overrides/${first}/void`).send({ reason_code_id: voidReasonCodeId, note: 'Synthetic correction replaces the unexplained row.' })
    expect(voided.status).toBe(201)
    const correctedSourceRef = `${unexplainedSource.source_ref}/corrected-after-void`
    const replacementRow = {
      ...unexplainedSource,
      source_ref: correctedSourceRef,
      reason_code: 'MIG-EXEMPT',
      reason_code_id: replacementReasonCodeId,
      money_effect: '5.0000',
      note: 'Synthetic corrected source found.',
      subject_ref: { ...unexplainedSource.subject_ref, migration: { kind: 'MIG-EXEMPT' } },
    }
    const replacement = await proposer.agent.post('/api/overrides/migrate').send({ rows: [replacementRow], reason: 'Replace the void synthetic exception with its corrected source.' })
    expect(replacement.status).toBe(201)
    expect(replacement.body).toMatchObject({ created: 1, unexplained: 0 })
    const replacementMigrationId = replacement.body.migration_id as string
    const approved = await replacementApprover.agent.post(`/api/overrides/migrate/${replacementMigrationId}/approve`).send({ reason: 'Second reviewer approved corrected synthetic source.' })
    expect(approved.status).toBe(200)

    const chaseAfterReapply = await proposer.agent.get('/api/reports/exceptions-ledger?unexplained=true')
    expect(chaseAfterReapply.status).toBe(200)
    expect(chaseAfterReapply.body.rows).toHaveLength(5)
    expect(chaseAfterReapply.body.kpis).toMatchObject({ unreasoned_count: '5' })
    expect(chaseAfterReapply.body.rows.every((row: Record<string, unknown>) => row.reason_code === 'MIG-UNEXPLAINED')).toBe(true)

    const fullLedger = await proposer.agent.get('/api/reports/exceptions-ledger?limit=100')
    expect(fullLedger.status).toBe(200)
    expect(fullLedger.body.total_row_count).toBe(42)
  } finally {
    await app.close()
  }
  const originalLedger = await ownerPool().query<{ count: string; applied_count: string; reversal_count: string }>(
    `SELECT count(*)::text, count(*) FILTER (WHERE kind = 'applied')::text AS applied_count,
            count(*) FILTER (WHERE kind = 'reversal')::text AS reversal_count
       FROM exception_ledger_entry WHERE override_id = $1`, [first],
  )
  expect(originalLedger.rows[0]).toMatchObject({ count: '2', applied_count: '1', reversal_count: '1' })
  const correctedSourceRef = `${world.overrideRegister.find((row) => row.reason_code === 'MIG-UNEXPLAINED')?.source_ref}/corrected-after-void`
  const replacementLedger = await ownerPool().query<{ count: string; applied_count: string }>(
    `SELECT count(*)::text, count(*) FILTER (WHERE kind = 'applied')::text AS applied_count
       FROM exception_ledger_entry WHERE override_id IN (SELECT id FROM "override" WHERE source_ref = $1)`,
    [correctedSourceRef],
  )
  expect(replacementLedger.rows[0]).toMatchObject({ count: '1', applied_count: '1' })
  const immutableOverrides = await ownerPool().query<{ id: string; status: string; source_ref: string | null; computed_value: string; applied_value: string; proposed_by: string; approved_by: string | null }>(
    `SELECT id, status, source_ref, computed_value #>> '{}' AS computed_value, applied_value #>> '{}' AS applied_value, proposed_by, approved_by
       FROM "override" WHERE id = ANY($1::text[])`, [proposed],
  )
  expect(immutableOverrides.rows).toHaveLength(40)
  for (const row of immutableOverrides.rows) {
    const source = world.overrideRegister.find((entry) => entry.source_ref === row.source_ref)
    expect(source).toBeDefined()
    expect(row).toMatchObject({
      status: row.id === first ? 'void' : 'applied',
      source_ref: source?.source_ref,
      computed_value: source?.computed_value,
      applied_value: source?.applied_value,
      proposed_by: actors.entererId,
      approved_by: actors.approverId,
    })
  }

  const successor = await ownerPool().query<{ id: string; forked_from_id: string | null }>(
    `SELECT id, forked_from_id FROM rule_set
      WHERE kind = 'system' AND status = 'draft' AND forked_from_id = $1`, [activeRuleSetId],
  )
  expect(successor.rows).toHaveLength(1)
  const successorRules = await ownerPool().query<{ scope_level: number; targeting: Record<string, unknown> }>(
    'SELECT scope_level, targeting FROM rule WHERE rule_set_id = $1 AND archived_at IS NULL', [successor.rows[0]?.id],
  )
  const personRules = successorRules.rows.filter((row) => row.scope_level === 6)
  expect(personRules).toHaveLength(11)
  const targetedPersonIds = personRules.map((row) => {
    const all = (row.targeting as { all?: Array<{ attr?: string; op?: string; value?: unknown }> }).all
    expect(all).toHaveLength(1)
    expect(all?.[0]).toMatchObject({ attr: 'person', op: 'in' })
    const value = all?.[0]?.value
    expect(Array.isArray(value)).toBe(true)
    if (!Array.isArray(value)) return undefined
    expect(value).toHaveLength(1)
    return value[0]
  }).toSorted()
  const expectedPersonIds = world.overrideRegister.filter((row) => row.rule_kind !== undefined).map((row) => row.person_id).toSorted()
  expect(targetedPersonIds).toEqual(expectedPersonIds)
  const finalDrafts = await ownerPool().query<{ count: string }>("SELECT count(*)::text FROM rule_set WHERE kind = 'system' AND status = 'draft'")
  expect(Number(finalDrafts.rows[0]?.count ?? '0')).toBe(initialDraftCount + 1)
})

function withRuleDraftPermissions(context: ReturnType<typeof migrationWriteContext>): ReturnType<typeof migrationWriteContext> {
  return {
    ...context,
    scopeContext: {
      ...context.scopeContext,
      principal: {
        ...context.scopeContext.principal,
        permissions: [...context.scopeContext.principal.permissions, 'rules.rule_set.fork', 'rules.rule.create'],
      },
    },
  }
}
