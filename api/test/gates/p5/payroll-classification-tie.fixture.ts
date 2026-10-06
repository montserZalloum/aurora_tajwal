import { SCOPE_LEVELS } from '@tajwal/contracts'
import { templateId } from '../../../db/seed/templates.js'
import { createClassificationRunner, drainClassificationRequests } from '../../../src/operations/classification/index.js'
import { fixtureId, target } from '../../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { seedLegacyApprovedMissingClassification } from '../../fixtures/approval/legacy-approved.js'

/**
 * P5 classification-gate fixture: a real monthly contract with records and a complete
 * seven-kind payroll rule set, plus two person-level `ot_rule` candidates that tie. The
 * classification runner persists the tie in `classification_run.halts` and leaves the
 * record unclassified, which is the incomplete-input subject for the start-gate specs.
 */
export async function seedPayrollMonthWithClassificationTie() {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    workedDays: [4, 5],
    classify: false,
  })

  await seedPayrollRuleLayer({
    extraRules: [
      {
        id: fixtureId('RULEBCOTTA', 1),
        kind: 'ot_rule',
        targeting: target('person', 'in', [month.person.id]),
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '2.0000',
          premium_flat_hourly: '2.0000',
        },
      },
      {
        id: fixtureId('RULEBCOTTB', 2),
        kind: 'ot_rule',
        targeting: target('person', 'in', [month.person.id]),
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '3.0000',
          premium_flat_hourly: '3.0000',
        },
      },
    ],
  })

  // This downstream refusal now represents a pre-gate approved-but-unresolved day. The
  // live sign path correctly blocks the tie, so ownerPool replays the historical state:
  // move the existing completed instances to an in-flight state, remove the old decisions,
  // run the real classifier to persist its AmbiguousRuleResolution halt, then restore the
  // completed approvals with fingerprints over that legacy snapshot.
  const { rows: legacySheets } = await ownerPool().query<{
    daily_sheet_id: string
    approval_instance_id: string
    first_station_id: string | null
  }>(
    `SELECT DISTINCT ds.id AS daily_sheet_id, ai.id AS approval_instance_id,
            (SELECT step.station_id FROM approval_instance_step step
              WHERE step.instance_id = ai.id ORDER BY step.ordinal LIMIT 1) AS first_station_id
       FROM daily_sheet ds
       JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state = 'completed'
       JOIN attendance_record ar ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
      WHERE ar.employment_contract_id = $1 AND ds.sheet_date >= $2::date
        AND ds.sheet_date < ($2::date + interval '1 month')
      ORDER BY ds.id`,
    [month.contract.id, `${P5_PERIOD_MAY}-01`],
  )
  if (legacySheets.length === 0 || legacySheets.some((sheet) => !sheet.first_station_id)) {
    throw new Error('payroll classification tie: expected completed attendance approvals to seed legacy state')
  }
  await ownerPool().query(
    `UPDATE approval_instance ai
        SET state = 'at_station', current_station_id = legacy.first_station_id,
            current_station_since = now(), completed_at = NULL, approved_fingerprint = NULL
       FROM unnest($1::text[], $2::text[]) AS legacy(instance_id, first_station_id)
      WHERE ai.id = legacy.instance_id`,
    [legacySheets.map((sheet) => sheet.approval_instance_id), legacySheets.map((sheet) => sheet.first_station_id)],
  )
  const recordIds = await ownerPool().query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date >= $2::date
        AND entry_date < ($2::date + interval '1 month')
      ORDER BY entry_date, id`,
    [month.contract.id, `${P5_PERIOD_MAY}-01`],
  )
  await ownerPool().query(
    `DELETE FROM day_classification WHERE attendance_record_id = ANY($1::text[])`,
    [recordIds.rows.map(({ id }) => id)],
  )
  await createClassificationRunner().run(
    { scope: 'contract', ref: month.contract.id, period: P5_PERIOD_MAY },
    {
      actorId: 'p5-classification-tie-legacy',
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p5-classification-tie-legacy',
      legalEntityId: month.org.legalEntityId,
    },
  )
  await drainClassificationRequests()
  await ownerPool().query(
    `UPDATE approval_instance
        SET state = 'completed', current_station_id = NULL, current_station_since = NULL,
            completed_at = now(), approved_fingerprint = 'legacy-seed-pending-fingerprint'
      WHERE id = ANY($1::text[])`,
    [legacySheets.map((sheet) => sheet.approval_instance_id)],
  )
  await seedLegacyApprovedMissingClassification(recordIds.rows.map(({ id }) => id))

  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  return { month, period }
}
