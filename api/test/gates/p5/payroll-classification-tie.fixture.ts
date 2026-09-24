import { SCOPE_LEVELS } from '@tajwal/contracts'
import { templateId } from '../../../db/seed/templates.js'
import { fixtureId, target } from '../../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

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
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  return { month, period }
}
