import { SCOPE_LEVELS, type RunClassificationQuery } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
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

/**
 * `gate.md` §2, `gates/p4/run-halts.spec.ts`:
 *
 *   > a seeded ambiguity for one cohort halts only that cohort's subjects; the run finishes
 *   > with `halts[]` naming both rule ids; the API returns them in the phase-0 envelope.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationRunner()` throws
 *   `owedBy('ClassificationRunner', 'P4-T09')`.
 * - **Reaches the writer.** The runner writes `classification_run.halts` and the day rows; the
 *   fixture seeds a REAL activated rule set with an ACTUAL tie (two `ot_rule` rules at the same
 *   person scope and priority for one subject) plus a fully-resolvable subject beside it.
 * - **Golden not from the SUT.** spec §2.9 («`AmbiguousRuleResolution` … halt that subject …
 *   recorded in `classification_run.halts`»), phase-0's 409 envelope (`details.rules` with both
 *   rule ids), the two authored rule ids.
 * - **Negative control is reachable.** The second subject has NO tie and must complete with a
 *   day row, so a runner that halted the whole run fails the unaffected-subject assertion.
 * - **Pins sourced.** spec §2.9, spec §4 (the two 409 codes), `CLASSIFICATION_RUN_STATUSES`.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const DATE = '2026-05-14'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-run-halts',
}

const TIE_OT_A = 'RULE-P4-HALT-OT-A'
const TIE_OT_B = 'RULE-P4-HALT-OT-B'
const BASE_OT = 'RULE-P4-HALT-OT-BASE'

type World = { departmentId: string; tiedPersonId: string; tiedContractId: string; safeContractId: string }

async function seedHaltWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const tied = await seedPersonFixture({ n: 1, nameAr: 'صاحب قاعدة متعارضة' })
  const safe = await seedPersonFixture({ n: 2, nameAr: 'عامل بلا تعارض' })
  const tiedContract = await seedContractFixture({
    n: 1,
    personId: tied.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const safeContract = await seedContractFixture({
    n: 2,
    personId: safe.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })
  await seedRosterCoverFixture({ contractIds: [tiedContract.id, safeContract.id], period: PERIOD, hours: 8 })
  await seedAttendanceRecordFixture({
    employmentContractId: tiedContract.id,
    departmentId: org.openDepartmentId,
    entryDate: DATE,
    payableSeconds: 10 * HOUR,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: safeContract.id,
    departmentId: org.openDepartmentId,
    entryDate: DATE,
    payableSeconds: 8 * HOUR,
  })

  await seedRuleTemplates()
  const legalEntityTarget = { all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: org.legalEntityId }] }
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-HALT',
    name: 'p4 halt by tie',
    rules: [
      {
        id: 'RULE-P4-HALT-SOURCE',
        kind: 'classification_source',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('classification_source'),
        parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
      },
      {
        id: 'RULE-P4-HALT-MIDNIGHT',
        kind: 'midnight_ph',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('midnight_ph'),
        parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
      },
      {
        id: 'RULE-P4-HALT-OTAUTH',
        kind: 'ot_authorization',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_authorization'),
        parameters: { enabled: true, mode: 'required' },
      },
      {
        // The base ot_rule every subject resolves …
        id: BASE_OT,
        kind: 'ot_rule',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '1.0000',
          premium_flat_hourly: '1.2500',
        },
      },
      {
        // … except the tied subject, whose two person-scope rules tie: same scope, same
        // priority, both matching → AmbiguousRuleResolution naming BOTH ids.
        id: TIE_OT_A,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [tied.id] }] },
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
        id: TIE_OT_B,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [tied.id] }] },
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
      {
        id: 'RULE-P4-HALT-REST',
        kind: 'rest_day_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: 'RULE-P4-HALT-PH',
        kind: 'ph_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: 'RULE-P4-HALT-QUALIFYING',
        kind: 'qualifying_day',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('qualifying_day'),
        parameters: { enabled: true, rule: 'any_basic_hours' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  return {
    departmentId: org.openDepartmentId,
    tiedPersonId: tied.id,
    tiedContractId: tiedContract.id,
    safeContractId: safeContract.id,
  }
}

describe('run-halts · a subject halts, the run finishes (spec §2.9)', () => {
  it('halts the tied subject with both rule ids and completes the unaffected one', async () => {
    const world = await seedHaltWorld()
    const query: RunClassificationQuery = {
      scope: 'department',
      ref: world.departmentId,
      period: PERIOD,
    }

    // RED HERE: the factory throws `owedBy('ClassificationRunner', 'P4-T09')`.
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(query, CTX)
    expect(run_id).toBeTruthy()

    const { rows: runRows } = await ownerPool().query<{
      status: string
      halted_count: string
      halts: Array<Record<string, unknown>>
    }>(
      `SELECT status, halted_count::text AS halted_count, halts
         FROM classification_run WHERE id = $1`,
      [run_id],
    )
    expect(runRows[0]?.status, 'a halt halts the subject, never the run').toBe('complete')
    expect(runRows[0]?.halted_count).toBe('1')

    const halts = runRows[0]?.halts ?? []
    const tie = halts.find((halt) => String(halt.subject) === world.tiedPersonId)
    expect(tie, 'the tied subject is the halted one').toBeDefined()
    const rules = (tie?.rules as string[] | undefined) ?? []
    expect(rules.toSorted()).toEqual([TIE_OT_A, TIE_OT_B].toSorted())

    const { rows: safeRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1`,
      [world.safeContractId],
    )
    expect(safeRows[0]?.n, 'the unaffected subject still classified').toBe('1')
    const { rows: tiedRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1`,
      [world.tiedContractId],
    )
    expect(tiedRows[0]?.n, 'the halted subject left at its previous classification').toBe('0')
  })
})
