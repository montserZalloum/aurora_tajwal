import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedRoles } from '../../../db/seed/access-control.js'
import { recheckQueueItems } from '../../../src/operations/attendance/index.js'
import {
  CLASSIFICATION_MISSING_DEFAULTS,
  createClassificationRunner,
  reconcileClassificationCoverage,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedDepartmentFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedReviewQueueItemFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * The classification module's registered queue re-checks (`queue-rechecks/`, run by the
 * hourly sweep in `queues/auto-close.ts`). Each case raises its item through the REAL raiser,
 * proves the re-check leaves it open while the condition holds (negative control), removes
 * the condition by a path the event-driven closer does NOT see, and proves the sweep closes it
 * as `condition_cleared` by `system` with an Arabic note naming what cleared it.
 *
 *   · over_16h / over_24h_person_day — raised by the person-day pass of a real run; one
 *     contract's record is then voided by reattribution with no classification run.
 *   · unauthorised_overtime — raised by a real run; the OT gate date then moves past the day and
 *     the contract is reclassified: zero unauthorised seconds, no authorisation attached, so the
 *     runner's own reconcile (authorisation-only) leaves the item open.
 *   · classification_missing — raised by the coverage reconciler; the contract then ends before
 *     the gap day, with no run and no gap left for the coverage sweep to visit.
 *   · cross_contract_overlap — legacy-only (R7/1151 store no new overlap; 1140 carried the old
 *     rows), so the item is planted as such a row; a frozen month is the negative control.
 */

const HOUR = 3600

const CTX: WriteContext = {
  actorId: 'queue-rechecks-cls',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'queue-rechecks-cls',
}

type ItemRow = {
  id: string
  status: string
  resolution_kind: string | null
  resolved_by: string | null
  resolution_note: string | null
}

async function itemsOf(kind: string, subject: Record<string, string>): Promise<ItemRow[]> {
  const { rows } = await ownerPool().query<ItemRow>(
    `SELECT id, status, resolution_kind, resolved_by, resolution_note
       FROM review_queue_item
      WHERE kind = $1 AND subject_ref @> $2::jsonb
      ORDER BY detected_at, id`,
    [kind, JSON.stringify(subject)],
  )
  return rows
}

function expectClearedBySystem(row: ItemRow | undefined, noteFragment: string): void {
  expect(row, 'the item exists').toBeDefined()
  expect(row).toMatchObject({ status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system' })
  expect(row!.resolution_note ?? '').toContain(noteFragment)
}

/** PD-542: fixture assignments are direct (no roster drain), so record the classification
 *  consumer as current — `person-month-buckets.spec.ts`'s `markRosterCoverageCurrent`. */
async function markRosterCoverageCurrent(contractIds: readonly string[]): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_generation)
     SELECT q.employment_contract_id, q.period, 'classification', q.generation
       FROM rostering_projection_refresh_queue q
      WHERE q.employment_contract_id = ANY($1::text[])
     ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
       SET consumed_generation = GREATEST(rostering_refresh_consumption.consumed_generation, EXCLUDED.consumed_generation)`,
    [contractIds],
  )
}

async function activateRuleLayer(): Promise<void> {
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
}

let app: TestApp

beforeAll(async () => {
  // Boots the modules, which register the re-checks under test.
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('over_16h / over_24h_person_day re-check', () => {
  const DAY = '2026-05-14'

  it('keeps both open while the day is over 24 h, and closes both once a record is voided without a run', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1 })
    const contractA = await seedContractFixture({
      n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0],
    })
    const contractB = await seedContractFixture({
      n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1],
    })
    await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: '2026-05', hours: 8 })
    await markRosterCoverageCurrent([contractA.id, contractB.id])
    // A day laid out back to back (1151 refuses overlapping effective segments): 12 h + 12 h 1 s.
    await seedAttendanceRecordFixture({
      employmentContractId: contractA.id, departmentId: org.openDepartmentId, entryDate: DAY,
      payableSeconds: 12 * HOUR,
      segments: [{ inAt: `${DAY}T06:00:00+03:00`, outAt: `${DAY}T18:00:00+03:00`, origin: 'supervisor_typed' }],
    })
    const recordB = await seedAttendanceRecordFixture({
      employmentContractId: contractB.id, departmentId: org.openDepartmentId, entryDate: DAY,
      payableSeconds: 12 * HOUR + 1,
      segments: [{ inAt: `${DAY}T18:00:00+03:00`, outAt: '2026-05-15T06:00:01+03:00', origin: 'supervisor_typed' }],
    })
    await activateRuleLayer()

    await createClassificationRunner().run({ scope: 'person', ref: person.id, period: '2026-05' }, CTX)
    const subject = { person_id: person.id, entry_date: DAY }
    const [over16] = await itemsOf('over_16h_person_day', subject)
    const [over24] = await itemsOf('over_24h_person_day', subject)
    expect(over16?.status, 'the person-day pass raised over 16 h').toBe('open')
    expect(over24?.status, 'the person-day pass raised over 24 h').toBe('open')

    // Negative control: the day is still 24 h 1 s.
    expect(await recheckQueueItems({ kinds: ['over_16h_person_day', 'over_24h_person_day'] })).toBe(0)
    expect((await itemsOf('over_16h_person_day', subject))[0]?.status).toBe('open')
    expect((await itemsOf('over_24h_person_day', subject))[0]?.status).toBe('open')

    // Both conditions still hold after a real segment correction and reclassification.
    await ownerPool().query(`UPDATE punch_pair SET out_at = out_at + interval '1 hour', duration_seconds = duration_seconds + 3600
      WHERE employment_contract_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NULL`, [contractB.id, DAY])
    const corrected = await ownerPool().connect()
    try {
      await corrected.query('BEGIN')
      await corrected.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
      await corrected.query('UPDATE attendance_record SET payable_seconds = payable_seconds + 3600 WHERE id = $1', [recordB.id])
      await corrected.query('COMMIT')
    } catch (error) { await corrected.query('ROLLBACK'); throw error } finally { corrected.release() }
    await createClassificationRunner().run({ scope: 'person', ref: person.id, period: '2026-05' }, CTX)
    expect((await ownerPool().query('SELECT actual_seconds FROM day_classification WHERE attendance_record_id = $1', [recordB.id])).rows[0].actual_seconds).toBe(13 * HOUR + 1)
    for (const [kind, id] of [['over_16h_person_day', over16!.id], ['over_24h_person_day', over24!.id]]) {
      const stored = (await ownerPool().query('SELECT id, evidence FROM review_queue_item WHERE id = $1', [id])).rows[0]
      expect(stored.id, kind).toBe(id)
      expect(stored.evidence.total_actual_seconds, kind).toBe(25 * HOUR + 1)
    }

    // Record B is reattributed away (R10 shell) and no classification run reaches the day.
    await ownerPool().query(`UPDATE attendance_record SET voided_by_reattribution = true WHERE id = $1`, [recordB.id])

    // A proposed month is frozen: its person-day findings are not rewritten from today's data.
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, proposed_at)
       VALUES ('APER-PD-FROZEN', $1, '2026-05', 'proposed', now())`,
      [org.openDepartmentId],
    )
    expect(await recheckQueueItems({ kinds: ['over_16h_person_day', 'over_24h_person_day'] })).toBe(0)
    expect((await itemsOf('over_24h_person_day', subject))[0]?.status).toBe('open')
    await ownerPool().query(`UPDATE accounting_period SET status = 'open', proposed_at = NULL WHERE id = 'APER-PD-FROZEN'`)

    expect(await recheckQueueItems({ kinds: ['over_16h_person_day', 'over_24h_person_day'] })).toBe(2)
    expectClearedBySystem((await itemsOf('over_16h_person_day', subject))[0], 'مجموع يوم العامل 12 س')
    expectClearedBySystem((await itemsOf('over_24h_person_day', subject))[0], 'لم يعد يتجاوز 24 س')
  })
})

describe('unauthorised_overtime re-check', () => {
  const PERIOD = '2026-05'
  const ENTRY_DATE = '2026-05-14'
  const CONTROL_DATE = '2026-05-21'

  it('closes the item once reclassification leaves no unauthorised seconds without an authorisation', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: '2026-05-01' }, async () => {
      const org = await seedOrgFixture()
      const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const department = await seedDepartmentFixture({ n: 1, siteId: org.siteId, code: 'QRCOT', nameAr: 'قسم إعادة الفحص' })
      const personA = await seedPersonFixture({ n: 1 })
      const personB = await seedPersonFixture({ n: 2 })
      const target = await seedContractFixture({
        n: 1, personId: personA.id, siteId: org.siteId, departmentId: department.id,
        jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0],
      })
      const control = await seedContractFixture({
        n: 2, personId: personB.id, siteId: org.siteId, departmentId: department.id,
        jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1],
      })
      await seedRosterCoverFixture({ contractIds: [target.id, control.id], period: PERIOD, hours: 8 })
      await markRosterCoverageCurrent([target.id, control.id])
      await seedAttendanceRecordFixture({
        employmentContractId: target.id, departmentId: department.id, entryDate: ENTRY_DATE, payableSeconds: 13 * HOUR,
      })
      await seedAttendanceRecordFixture({
        employmentContractId: control.id, departmentId: department.id, entryDate: CONTROL_DATE, payableSeconds: 13 * HOUR,
      })
      await activateRuleLayer()

      const runner = createClassificationRunner()
      await runner.run({ scope: 'department', ref: department.id, period: PERIOD }, CTX)
      const targetSubject = { employment_contract_id: target.id, entry_date: ENTRY_DATE }
      const controlSubject = { employment_contract_id: control.id, entry_date: CONTROL_DATE }
      expect((await itemsOf('unauthorised_overtime', targetSubject))[0]?.status).toBe('open')
      expect((await itemsOf('unauthorised_overtime', controlSubject))[0]?.status).toBe('open')

      // Negative control: 5 h are still unauthorised on both.
      expect(await recheckQueueItems({ kinds: ['unauthorised_overtime'] })).toBe(0)

      // The OT rule changes (the gate now starts after the day) and the target is reclassified.
      // No authorisation exists, so the runner's authorisation reconcile cannot close it.
      await ownerPool().query(
        `UPDATE legal_entity SET ot_authorization_gate_from = '2026-06-01' WHERE id = default_legal_entity_id()`,
      )
      await runner.run({ scope: 'contract', ref: target.id, period: PERIOD }, CTX)
      const { rows: day } = await ownerPool().query<{ unauthorised_overtime_seconds: number; overtime_seconds: number }>(
        `SELECT unauthorised_overtime_seconds, overtime_seconds FROM day_classification
          WHERE employment_contract_id = $1 AND entry_date = $2::date`,
        [target.id, ENTRY_DATE],
      )
      expect(day[0], 'the reclassified day has overtime but none unauthorised').toEqual({
        unauthorised_overtime_seconds: 0, overtime_seconds: 5 * HOUR,
      })
      expect((await itemsOf('unauthorised_overtime', targetSubject))[0]?.status, 'the runner left it open').toBe('open')

      expect(await recheckQueueItems({ kinds: ['unauthorised_overtime'] })).toBe(1)
      expectClearedBySystem((await itemsOf('unauthorised_overtime', targetSubject))[0], 'بلا ساعات إضافية غير مفوَّضة')
      // The control contract was not reclassified: its persisted 5 h are still unauthorised.
      expect((await itemsOf('unauthorised_overtime', controlSubject))[0]?.status).toBe('open')
    })
  })
})

describe('classification_missing re-check', () => {
  const PERIOD = '2026-08'

  it('closes the department-month item once the gap vanishes without a run (the contract ended)', async () => {
    await seedRoles()
    await activateRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId, effectiveFrom: '2026-01-01',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: `${PERIOD}-05`,
      deviceSeconds: 8 * HOUR, payableSeconds: 8 * HOUR,
    })
    // Past the import grace, as `classification-missing-queue.spec.ts` ages its gap.
    await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
    try {
      await ownerPool().query(
        `UPDATE attendance_record SET updated_at = now() - (($2::int) * interval '1 minute') WHERE id = $1`,
        [record.id, CLASSIFICATION_MISSING_DEFAULTS.graceMinutes + 1],
      )
    } finally {
      await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
    }
    const opened = await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      { actorId: 'system', actorRole: '', realm: 'staff', requestId: ulid(), legalEntityId: org.legalEntityId },
    )
    expect(opened).toMatchObject({ opened: true })
    const subject = { department_id: org.openDepartmentId, period: PERIOD }

    // Negative control: the record is still unclassified.
    expect(await recheckQueueItems({ kinds: ['classification_missing'] })).toBe(0)
    expect((await itemsOf('classification_missing', subject))[0]?.status).toBe('open')

    await seedAttendanceRecordFixture({
      employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: `${PERIOD}-06`, payableSeconds: 8 * HOUR,
    })
    expect(await recheckQueueItems({ kinds: ['classification_missing'] })).toBe(0)
    expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [opened.itemId])).rows[0].evidence.missing).toBe(2)

    // The contract ends before the gap day — no classification run, no gap for the sweep to visit.
    await ownerPool().query(`UPDATE employment_contract SET effective_to = $2::date WHERE id = $1`, [
      contract.id, `${PERIOD}-05`,
    ])

    expect(await recheckQueueItems({ kinds: ['classification_missing'] })).toBe(1)
    expectClearedBySystem((await itemsOf('classification_missing', subject))[0], 'اكتمل تصنيف شهر 2026-08')
  })
})

describe('cross_contract_overlap re-check (legacy rows)', () => {
  const OPEN_DAY = '2026-07-12'
  const FROZEN_DAY = '2026-06-12'

  it('closes a legacy item whose live intervals no longer overlap, and keeps one on a frozen date', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1 })
    const contractA = await seedContractFixture({
      n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0], effectiveFrom: '2026-01-01',
    })
    const contractB = await seedContractFixture({
      n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1], effectiveFrom: '2026-01-01',
    })
    for (const period of ['2026-06', '2026-07']) {
      await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period, hours: 8 })
    }
    // A split shift that TOUCHES (the repaired shape): 08–12 on A, 12–16 on B.
    for (const day of [OPEN_DAY, FROZEN_DAY]) {
      await seedAttendanceRecordFixture({
        employmentContractId: contractA.id, departmentId: org.openDepartmentId, entryDate: day, payableSeconds: 4 * HOUR,
        segments: [{ inAt: `${day}T08:00:00+03:00`, outAt: `${day}T12:00:00+03:00` }],
      })
      await seedAttendanceRecordFixture({
        employmentContractId: contractB.id, departmentId: org.openDepartmentId, entryDate: day, payableSeconds: 4 * HOUR,
        segments: [{ inAt: `${day}T12:00:00+03:00`, outAt: `${day}T16:00:00+03:00` }],
      })
    }
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-06', status: 'closed' })
    // The 1140-era rows: open items for both person-days.
    for (const day of [OPEN_DAY, FROZEN_DAY]) {
      await seedReviewQueueItemFixture({
        kind: 'cross_contract_overlap',
        subjectRef: { person_id: person.id, entry_date: day },
        personId: person.id,
        departmentId: org.openDepartmentId,
        evidence: { overlap_seconds: HOUR },
      })
    }

    expect(await recheckQueueItems({ kinds: ['cross_contract_overlap'] })).toBe(1)
    expectClearedBySystem(
      (await itemsOf('cross_contract_overlap', { person_id: person.id, entry_date: OPEN_DAY }))[0],
      'لا يجد تداخلاً بين العقود (2 عقد، مجموع الفترات 8 س',
    )
    expect(
      (await itemsOf('cross_contract_overlap', { person_id: person.id, entry_date: FROZEN_DAY }))[0]?.status,
      'a closed month’s item is never reconciled',
    ).toBe('open')
  })
})
