import { SCOPE_LEVELS, roundingParameters } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createActivationService, createRuleSetService } from '../../../src/kernel/rules/index.js'
import { activateSeededRuleSet, fixtureId, seedDraftRuleSet, seedUser, target } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { today } from '../../../src/platform/time.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'

/**
 * PD-563 (26 Sep 2026, RE-011/UX-003) — an activation must recompute the payable layer
 * (`payable.service.ts`'s rounding/grace, resolved per record by its OWN `entry_date`) for
 * every OPEN-period attendance record `entry_date >= effective_from` reaches, in the
 * background request drain after activation commits. A live month is stale between those
 * transactions and is repaired by the request's pay-then-classify sequence.
 *
 * This falsifier: a `rounding` rule changes from `nearest_quarter` (900 s step) to
 * `nearest_half` (1800 s step) for one department. `device_seconds = 40920` rounds to
 * 40500 under the OLD rule (round(40920/900)=45 → 40500) and to 41400 under the NEW one
 * (round(40920/1800)=23 → 41400) — the exact figures `fal-c3-manual-writes.spec.ts`'s own
 * doc comment cites for this step. An OPEN-period record must show 41400 the moment
 * activation queues it; after an explicit drain it becomes 41400. A CLOSED-period record
 * must stay at 40500 (untouched) and be counted as skipped.
 */

const AUTHOR = fixtureId('RF563WHO', 1)
const ACTIVATOR = fixtureId('RF563DOER', 2)
const REASON = 'PD-563 falsifier — rounding activation must re-pay open records'
const DEVICE_SECONDS = 40920
const OLD_QUARTER_SECONDS = 40500 // round(40920 / 900) * 900
const NEW_HALF_SECONDS = 41400 // round(40920 / 1800) * 1800
const TODAY_EFFECTIVE = today()

async function seedDryRunReport(ruleSetId: string, versionHash: string, nonce: number): Promise<void> {
  const id = fixtureId('RF563DRY', nonce)
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     VALUES ($1, $2, $3, $4, $5, 'complete')`,
    [id, ruleSetId, versionHash, TODAY_EFFECTIVE.slice(0, 7), AUTHOR],
  )
  await ownerPool().query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [ruleSetId, id])
}

async function seedCleanCompletenessReport(
  ruleSetId: string,
  versionHash: string,
  nonce: number,
): Promise<void> {
  const id = fixtureId('RF563CMPL', nonce)
  await ownerPool().query(
    `INSERT INTO completeness_report
       (id, rule_set_id, version_hash, ran_by, cohort_count, error_count, warning_count, rows)
     VALUES ($1, $2, $3, $4, 4, 0, 0, '[]'::jsonb)`,
    [id, ruleSetId, versionHash, AUTHOR],
  )
  await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
    ruleSetId,
    id,
  ])
}

describe('PD-563 · rule-set activation re-pays rounding on open records, skips closed ones', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('recomputes payable_seconds for an open-period record and leaves a closed-period one untouched', async () => {
    await seedRuleTemplates()
    await seedUser({ id: AUTHOR, login: 'rf563-author' })
    await seedUser({ id: ACTIVATOR, login: 'rf563-activator' })

    // The active system set: rounding stays nearest_quarter everywhere.
    const base = await seedDraftRuleSet({
      id: fixtureId('SETRF563', 1),
      name: 'rf563 base',
      version: 1,
      rules: [
        {
          id: 'RULE-RF563-BASE-ROUND',
          kind: 'rounding',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({
            enabled: true,
            granularity: 'nearest_quarter',
            applied_at: 'per_day',
          }),
        },
      ],
    })
    await activateSeededRuleSet(base.id, { by: ACTIVATOR, effectiveFrom: '2026-01-01' })

    // TWO organisations/departments so the "closed inside the window" case does not close
    // the OPEN record's own department-month (accounting_period is per department-month).
    const org = await seedOrgFixture({ n: 1 })
    const closedOrg = await seedOrgFixture({ n: 2 })
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const closedLookups = await seedLookupsFixture({ commercialContractId: closedOrg.commercialContractId })
    const openPerson = await seedPersonFixture({ n: 1, nameAr: 'سجل مفتوح' })
    const closedPerson = await seedPersonFixture({ n: 2, nameAr: 'سجل مقفل' })
    const closedTodayPerson = await seedPersonFixture({ n: 3, nameAr: 'سجل مقفل اليوم' })
    const openContract = await seedContractFixture({
      n: 1,
      personId: openPerson.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    const closedContract = await seedContractFixture({
      n: 2,
      personId: closedPerson.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      effectiveFrom: '2025-01-01',
    })
    const closedTodayContract = await seedContractFixture({
      n: 3,
      personId: closedTodayPerson.id,
      siteId: closedOrg.siteId,
      departmentId: closedOrg.openDepartmentId,
      jobTitleId: closedLookups.jobTitleIds[0],
      gradeId: closedLookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })

    const todayDate = TODAY_EFFECTIVE
    const closedMonth = '2026-01' // a month distinct from today's, closed below
    await seedRosterCoverFixture({
      contractIds: [openContract.id, closedContract.id],
      period: todayDate.slice(0, 7),
      hours: 8,
    })
    await seedRosterCoverFixture({
      contractIds: [closedContract.id],
      period: closedMonth,
      hours: 8,
    })
    await seedRosterCoverFixture({
      contractIds: [closedTodayContract.id],
      period: todayDate.slice(0, 7),
      hours: 8,
    })

    // OPEN record: dated today (>= the coming activation's effective_from), department 1.
    const openRecord = await seedAttendanceRecordFixture({
      employmentContractId: openContract.id,
      departmentId: org.openDepartmentId,
      entryDate: todayDate,
      deviceSeconds: DEVICE_SECONDS,
      payableSeconds: OLD_QUARTER_SECONDS,
    })

    // CLOSED record: dated inside a month whose accounting_period department 1 already
    // closed, itself BEFORE the coming activation's effective_from — proves the simpler,
    // always-true guarantee: a period this activation's window never reaches is never
    // touched, closed or not.
    //
    // RE-012's 0724 db trigger now refuses to INSERT a nonzero-payable attendance_record
    // into an already-closed department-month — the same guarantee reality enforces
    // (import/manual-entry can only write while the month is open). So the record is
    // seeded FIRST, while the month is still open, and the period is closed AFTER, exactly
    // as an accounting close happens on top of attendance that already exists.
    const closedRecord = await seedAttendanceRecordFixture({
      employmentContractId: closedContract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${closedMonth}-15`,
      deviceSeconds: DEVICE_SECONDS,
      payableSeconds: OLD_QUARTER_SECONDS,
    })
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: closedMonth, status: 'closed' })

    // A CLOSED record INSIDE the activation's OWN window (dated today), on a DIFFERENT
    // department (2) whose current month is closed — exercises the closed-period SKIP
    // itself, not just "outside the window entirely". The draft below also targets
    // department 2 with nearest_half, so a change here would be visible if the guard failed.
    // Same ordering fix: write the record while open, then close.
    const closedTodayRecord = await seedAttendanceRecordFixture({
      employmentContractId: closedTodayContract.id,
      departmentId: closedOrg.openDepartmentId,
      entryDate: todayDate,
      deviceSeconds: DEVICE_SECONDS,
      payableSeconds: OLD_QUARTER_SECONDS,
    })
    await seedAccountingPeriodFixture({
      departmentId: closedOrg.openDepartmentId,
      yearMonth: todayDate.slice(0, 7),
      status: 'closed',
    })

    // The draft: nearest_half for BOTH departments under test (org 1's open department and
    // org 2's closed-today department — the closed-period guard must hold even though this
    // rule targets it too).
    const draft = await seedDraftRuleSet({
      id: fixtureId('SETRF563', 2),
      name: 'rf563 nearest_half',
      version: 2,
      createdBy: AUTHOR,
      rules: [
        {
          id: 'RULE-RF563-DRAFT-SYS-ROUND',
          kind: 'rounding',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({
            enabled: true,
            granularity: 'nearest_quarter',
            applied_at: 'per_day',
          }),
        },
        {
          id: 'RULE-RF563-DEPT-ROUND',
          kind: 'rounding',
          targeting: target('department', 'in', [org.openDepartmentId, closedOrg.openDepartmentId]),
          scopeLevel: SCOPE_LEVELS.department,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({
            enabled: true,
            granularity: 'nearest_half',
            applied_at: 'per_day',
          }),
        },
      ],
    })

    const versionHash = await createRuleSetService().versionHash(draft.id)
    await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [draft.id, versionHash])
    await seedDryRunReport(draft.id, versionHash, 1)
    await seedCleanCompletenessReport(draft.id, versionHash, 1)

    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON)
    expect(activated.status).toBe('active')
    expect(activated.reprocessing?.departmentMonthsQueued).toBeGreaterThanOrEqual(1)
    expect(activated.reprocessing?.closedPeriodsSkipped).toBeGreaterThanOrEqual(1)

    // Activation commits first. The request drainer owns PD-563's pay-then-classify work.
    const { rows: openRows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [openRecord.id],
    )
    expect(
      openRows[0]?.payable_seconds,
      'the activation transaction only queues work; payable seconds change in the drain',
    ).toBe(OLD_QUARTER_SECONDS)

    await drainClassificationRequests()

    const { rows: repairedRows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [openRecord.id],
    )
    expect(repairedRows[0]?.payable_seconds, 'the rule_activation drain re-pays before classifying').toBe(NEW_HALF_SECONDS)

    // CLOSED record outside the window entirely: untouched.
    const { rows: closedRows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [closedRecord.id],
    )
    expect(closedRows[0]?.payable_seconds, 'a record outside the activation window is never touched').toBe(
      OLD_QUARTER_SECONDS,
    )

    // CLOSED record INSIDE the window: skipped, not re-rounded — the closed-period guard.
    const { rows: closedTodayRows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [closedTodayRecord.id],
    )
    expect(
      closedTodayRows[0]?.payable_seconds,
      'a CLOSED period inside the window must be skipped, never re-rounded (RE-012’s guarantee, applied here)',
    ).toBe(OLD_QUARTER_SECONDS)

    // Queue metadata is reported at activation (audit event + counts); run records carry the
    // eventual work result.
    expect(activated.reprocessing?.departmentMonthsQueued ?? 0).toBeGreaterThanOrEqual(1)

    const { rows: auditRows } = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'activate'
        ORDER BY at DESC LIMIT 1`,
      [draft.id],
    )
    const after = auditRows[0]?.after as {
      reprocessing?: { departmentMonthsQueued: number }
      queued_classification_scopes?: unknown[]
    } | undefined
    expect(
      after?.reprocessing?.departmentMonthsQueued,
      'the audit_event.after reports queued work; the drain records eventual pay/classification effects',
    ).toBeGreaterThanOrEqual(1)
    expect(after?.queued_classification_scopes?.length).toBeGreaterThanOrEqual(1)
  })
})
