import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createClassificationRunnerPort } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

const PERIOD = '2026-05'
const CTX: WriteContext = {
  actorId: 'p5-batched-subset-halt', actorRole: 'system', realm: 'staff', requestId: 'batched-subset-contract-halt',
}

describe('batched department subset classification halts', () => {
  it('limits a contract-specific halt to that contract while classifying its sibling', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل بعقدين في تشغيل الرواتب المجمع' })
    const contractA = await seedContractFixture({
      n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0],
    })
    const contractB = await seedContractFixture({
      n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1], isPrimary: false,
    })
    await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8, restWeekdays: [] })
    await seedAttendanceRecordFixture({
      employmentContractId: contractA.id, departmentId: org.openDepartmentId,
      entryDate: '2026-05-04', payableSeconds: 10 * 3600,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contractB.id, departmentId: org.openDepartmentId,
      entryDate: '2026-05-05', payableSeconds: 8 * 3600,
    })

    await seedRuleTemplates()
    const legalEntityTarget = { all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: 'TAJWAL' }] }
    const contractATarget = { all: [{ attr: 'grade' as const, op: 'eq' as const, value: lookups.gradeIds[0] }] }
    const { id: ruleSetId } = await seedDraftRuleSet({
      id: 'RS-P5-BATCHED-CONTRACT-HALT',
      name: 'payroll batched subset contract halt',
      rules: [
        {
          id: 'RULE-BATCH-HALT-SOURCE', kind: 'classification_source', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('classification_source'),
          parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
        },
        {
          id: 'RULE-BATCH-HALT-MIDNIGHT', kind: 'midnight_ph', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('midnight_ph'),
          parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
        },
        {
          id: 'RULE-BATCH-HALT-OTAUTH', kind: 'ot_authorization', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ot_authorization'),
          parameters: { enabled: true, mode: 'required' },
        },
        {
          id: 'RULE-BATCH-HALT-OT-BASE', kind: 'ot_rule', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ot_rule'),
          parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.0000', premium_flat_hourly: '1.2500' },
        },
        ...['A', 'B'].map((suffix, index) => ({
          id: `RULE-BATCH-HALT-OT-TIE-${suffix}`, kind: 'ot_rule' as const,
          targeting: contractATarget, scopeLevel: SCOPE_LEVELS.system, priority: 10,
          templateId: templateId('ot_rule'),
          parameters: {
            enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000',
            basic_hourly: `${index + 2}.0000`, premium_flat_hourly: '2.0000',
          },
        })),
        {
          id: 'RULE-BATCH-HALT-REST', kind: 'rest_day_multiplier', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('rest_day_multiplier'),
          parameters: { enabled: true, multiplier: '1.2500' },
        },
        {
          id: 'RULE-BATCH-HALT-PH', kind: 'ph_multiplier', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ph_multiplier'),
          parameters: { enabled: true, multiplier: '1.5000' },
        },
        {
          id: 'RULE-BATCH-HALT-QUALIFYING', kind: 'qualifying_day', targeting: legalEntityTarget,
          scopeLevel: SCOPE_LEVELS.system, templateId: templateId('qualifying_day'),
          parameters: { enabled: true, rule: 'any_basic_hours' },
        },
      ],
    })
    await activateSeededRuleSet(ruleSetId, { effectiveFrom: '2026-01-01' })

    const run = await withTransaction(() => createClassificationRunnerPort().runInTransaction(
      { scope: 'department', ref: org.openDepartmentId, period: PERIOD },
      ruleSetId,
      CTX,
      { deferCoverageReconcile: true, contractIds: [contractA.id, contractB.id] },
    ))
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1',
      [contractB.id],
    )
    expect(rows[0]?.n).toBe('1')

    const { rows: runRows } = await ownerPool().query<{ halted_count: string; halts: Array<Record<string, unknown>> }>(
      'SELECT halted_count::text AS halted_count, halts FROM classification_run WHERE id = $1',
      [run.run_id],
    )
    expect(runRows[0]?.halted_count).toBe('1')
    expect(runRows[0]?.halts[0]).toMatchObject({ subject: person.id, employment_contract_id: contractA.id })
  })
})
