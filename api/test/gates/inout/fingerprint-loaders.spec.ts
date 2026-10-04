import { describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import {
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readSegments,
} from '../../fixtures/inout/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import {
  loadDailySheetSnapshot,
  loadDailySheetSnapshots,
  sheetFingerprintsMatch,
} from '../../../src/surfaces/workflow/sheet-fingerprint.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/fingerprint-loaders.spec.ts` — the invariant behind WS-C3 Delta 1.
 *
 * `loadDailySheetSnapshot` (one sheet) and `loadDailySheetSnapshots` (a page) are two
 * implementations of ONE fact. The approval engine records `approved_fingerprint` from one of
 * them; the approval PREDICATE compares it against the other. When they disagree, every sheet
 * row reads as `changed_after_approval` and PD-656 refuses the payment run — for the whole
 * department, not for the one person who was actually wrong.
 *
 * They disagreed for fingerprint v2: the plural query never gained the
 * `open_segment_conflict_ids` material, so a day holding an open `segment_conflict` hashed two
 * different ways and a day whose approval was perfectly current could never be current again.
 * That is a whole-department outage caused by a per-person ticket, and nothing in the predicate
 * said so.
 *
 * This spec pins the two together, and pins the SECOND thing that matters: fixing them must not
 * weaken PD-656. A sheet that really changed after approval — for a reason that is not a
 * conflict — must still refuse the run. A fix that made everything agree by ignoring the
 * conflict ids would pass the first case and quietly delete the gate.
 */

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)
const WORKED_DAYS = [1, 2, 3, 4, 5, 6, 7] as const
/** A day the fixture actually wrote a record for, so a sheet exists to be edited. */
const EDIT_DATE = dayOf(PERIOD, 3)

async function approveDays(departmentId: string): Promise<void> {
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
}

async function sheetIdFor(date: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM daily_sheet WHERE sheet_date = $1::date',
    [date],
  )
  const row = rows[0]
  if (!row) throw new Error(`no daily_sheet for ${date}`)
  return row.id
}

describe('PD-673 WS-C3 Delta 1 · the two sheet-snapshot loaders are one fact', () => {
  it('agree on a day carrying an open segment_conflict, and on a clean one', async () => {
    await seedPayrollRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'D1LOADR' })
    const app: TestApp = await createTestApp()
    try {
      const { agent } = await app.asStaff()
      const conflicted = await seedPayrollMonthFixture({
        period: PERIOD,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        workedDays: [...WORKED_DAYS],
      })
      const device = await ensureDeviceFixture('D1-LOADERS-DEV', { siteId: conflicted.org.siteId })
      await seedIdentifierFixture({
        personId: conflicted.person.id,
        kind: 'biotime_id',
        value: 'D1LOADER',
        scopeSiteId: conflicted.org.siteId,
        scopeDeviceSerial: 'D1-LOADERS-DEV',
      })
      const world = {
        personId: conflicted.person.id,
        contractId: conflicted.contract.id,
        siteId: conflicted.org.siteId,
        departmentId: conflicted.department.id,
        deviceId: device.id,
        badge: 'D1LOADER',
        period: PERIOD,
      }
      const typed = await postManualSegment({
        world,
        agent,
        entryDate: ENTRY_DATE,
        inClock: '08:00',
        outClock: '12:00',
        reasonCodeId,
      })
      expect(typed.status, `the typed segment must exist — got ${typed.status} (${typed.text})`).toBe(201)
      const imported = await postDeviceImport(agent, world, [
        { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: 'D1LOADER', serial: 'D1-LOADERS-DEV' },
        { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: 'D1LOADER', serial: 'D1-LOADERS-DEV' },
      ])
      expect(imported.status, `the overlapping import must commit — got ${imported.status} (${imported.text})`).toBe(201)
      const conflicts = (await queueItemsForPerson(ownerPool(), conflicted.person.id)).filter(
        (item) => item.kind === 'segment_conflict',
      )
      expect(conflicts, 'the arrival path must have raised a conflict for this case to mean anything').toHaveLength(1)

      await createClassificationRunner().run(
        { scope: 'person', ref: conflicted.person.id, period: PERIOD },
        { actorId: 'd1', actorRole: 'system', realm: 'staff', requestId: 'd1-loaders' },
      )
      await approveDays(conflicted.department.id)

      const sheetId = await sheetIdFor(ENTRY_DATE)
      const client = await ownerPool().connect()
      const singular = await loadDailySheetSnapshot(client, sheetId)
      client.release()
      const plural = await loadDailySheetSnapshots(ownerPool(), [sheetId])
      const entry = plural.get(sheetId)

      expect(entry, 'the plural loader must return the sheet it was asked for').toBeDefined()
      expect(
        entry?.fingerprint,
        'THE INVARIANT — the singular loader (what the approval records) and the plural loader ' +
          '(what the predicate compares) must hash a sheet identically. When they disagree every ' +
          'row reads as changed_after_approval and PD-656 refuses the whole department over one ' +
          "person's conflict.",
      ).toBe(singular.fingerprint)

      // And the conflict ids must be in the MATERIAL on both sides, not merely equal because
      // both dropped them. This is what stops a "fix" that agrees by ignoring the conflict.
      expect(
        singular.rows[0]?.open_segment_conflict_ids,
        'the singular snapshot must carry the open conflict ids — fingerprint v2 §15.4',
      ).toEqual([conflicts[0]!.id])
      expect(
        entry?.rows[0]?.open_segment_conflict_ids,
        'the plural snapshot must carry them too, or the two agree only by both ignoring them',
      ).toEqual([conflicts[0]!.id])

      // The predicate, asked the question it will be asked at run start.
      const approvals = await readAttendanceDayApprovals(ownerPool(), {
        legalEntityId: '00000000000000000000000000',
        employmentContractIds: [conflicted.contract.id],
        fromDate: ENTRY_DATE,
        toDate: ENTRY_DATE,
      })
      expect(
        approvals.find((row) => row.attendance_record_id === singular.rows[0]?.attendance_record_id)?.reason,
        'the conflicted day must read as APPROVED, not changed_after_approval. §15.4 halts the ' +
          'person; it does not freeze the month.',
      ).toBe('approved')
    } finally {
      await app.close()
    }
  })

  it('PD-656 still refuses a day that REALLY changed after approval, with no conflict involved', async () => {
    // The other half, and the one that would catch a fix by agreement-by-omission. Same loaders,
    // same comparison, no `segment_conflict` anywhere — and the answer must still be
    // `changed_after_approval`.
    await seedPayrollRuleLayer()
    const app: TestApp = await createTestApp()
    try {
      const { agent } = await app.asStaff()
      const person = await seedPayrollMonthFixture({
        period: PERIOD,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        workedDays: [...WORKED_DAYS],
      })
      await createClassificationRunner().run(
        { scope: 'person', ref: person.person.id, period: PERIOD },
        { actorId: 'd1', actorRole: 'system', realm: 'staff', requestId: 'd1-noconflict' },
      )
      await approveDays(person.department.id)

      const sheetId = await sheetIdFor(EDIT_DATE)
      const client = await ownerPool().connect()
      const before = await loadDailySheetSnapshot(client, sheetId)
      client.release()

      // A real, unapproved change, made through a real path: a device pair lands on the day
      // AFTER the approval. A POST to `/attendance/manual` would have been refused (409
      // `AttendanceRecordExists` — the day has a record, and a record is edited, not
      // duplicated), so the importer is the honest way to move a day's content without a
      // conflict: one pair placed clear of the day's own segment, so the arrival path finds
      // nothing to overlap and raises no ticket.
      //
      // WHY «clear of the day's own segment» AND NOT A HARDCODED AFTERNOON. The fixture day is
      // a DERIVED window ending at 20:00 (`p3/attendance-records.ts:125`), so the day already
      // holds 12:00 → 20:00. A pair at 19:00 → 20:00 used to be «well clear of the rostered
      // window» because pre-cut-over the day carried HOURS, not clocks — there was nothing to
      // overlap. Post-cut-over the day is segment-backed (R1), so that same pair overlaps the
      // effective segment and the arrival path correctly stores it HELD and opens a
      // `segment_conflict` (R7) — which made this «NON-conflict change» case test the
      // opposite of what its name says. The fix keeps the INTENT (a change with no conflict
      // anywhere) and moves the pair after the day's real end rather than weakening the
      // assertion about conflicts.
      const [daySegment] = await readSegments(
        ownerPool(),
        person.person.id,
        person.contract.id,
        EDIT_DATE,
      )
      expect(daySegment, 'the fixture day must have a segment for this case to place a pair beside').toBeDefined()
      expect(daySegment!.out_at, 'an effective segment has a complete OUT clock').not.toBeNull()
      const dayEnd = new Date(daySegment!.out_at!)
      expect(
        dayEnd.getTime(),
        'the fixture day is a derived window ending 20:00 Asia/Amman (p3/attendance-records.ts:125) — ' +
          'if this ever moves, LATE_IN below has to move with it',
      ).toBe(new Date(`${EDIT_DATE}T20:00:00+03:00`).getTime())
      // Stated as CLOCKS, not as instants, because that is what the importer takes, and the
      // no-overlap claim is asserted below rather than assumed from a comment. 22:00 → 23:00 is
      // two hours clear of the day's end: far enough that no clock, roster or grouping rule can
      // pull the pair back into the effective segment, and still the same calendar day, so the
      // sheet for EDIT_DATE is the one that moves.
      const LATE_IN = '22:00'
      const LATE_OUT = '23:00'
      expect(
        new Date(`${EDIT_DATE}T${LATE_IN}:00+03:00`).getTime(),
        'the late pair must not overlap the day\'s effective segment, or R7 correctly stores it ' +
          'HELD and this case stops being about a NON-conflict change',
      ).toBeGreaterThanOrEqual(dayEnd.getTime())

      const device = await ensureDeviceFixture('D1-NOCONFLICT-DEV', { siteId: person.org.siteId })
      await seedIdentifierFixture({
        personId: person.person.id,
        kind: 'biotime_id',
        value: 'D1NOCONF',
        scopeSiteId: person.org.siteId,
        scopeDeviceSerial: 'D1-NOCONFLICT-DEV',
      })
      const world = {
        personId: person.person.id,
        contractId: person.contract.id,
        siteId: person.org.siteId,
        departmentId: person.department.id,
        deviceId: device.id,
        badge: 'D1NOCONF',
        period: PERIOD,
      }
      const imported = await postDeviceImport(agent, world, [
        { date: EDIT_DATE, time: LATE_IN, state: 'Check In', badge: 'D1NOCONF', serial: 'D1-NOCONFLICT-DEV' },
        { date: EDIT_DATE, time: LATE_OUT, state: 'Check Out', badge: 'D1NOCONF', serial: 'D1-NOCONFLICT-DEV' },
      ])
      expect(imported.status, `the late import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
      expect(
        (await queueItemsForPerson(ownerPool(), person.person.id)).filter((i) => i.kind === 'segment_conflict'),
        'this case is about a NON-conflict change, so there must be no conflict on it',
      ).toHaveLength(0)

      const client2 = await ownerPool().connect()
      const after = await loadDailySheetSnapshot(client2, sheetId)
      client2.release()
      expect(
        after.fingerprint,
        'an edit after approval MUST change the fingerprint — this is the whole gate. If this ' +
          'assertion ever starts failing, the loaders are not reading the sheet at all and the ' +
          'agreement test above is passing vacuously.',
      ).not.toBe(before.fingerprint)
      expect(
        sheetFingerprintsMatch(before.fingerprint, after.rows),
        'PD-656 — a superseded fingerprint must NOT match the edited sheet',
      ).toBe(false)

      const approvals = await readAttendanceDayApprovals(ownerPool(), {
        legalEntityId: '00000000000000000000000000',
        employmentContractIds: [person.contract.id],
        fromDate: EDIT_DATE,
        toDate: EDIT_DATE,
      })
      // The refusal is asserted as «not approved», NOT as one exact reason, and the reason is
      // named in the message because the two are genuinely different states: a late write to a
      // day re-opens its sheet, so the instance comes back `returned` (it is back at a station
      // waiting for a human), where a write that leaves the sheet standing reads
      // `changed_after_approval` (the approval exists but no longer matches). Both are PD-656
      // refusals and both stop the run — pinning one literal would have this case rot into
      // asserting which of the two the recheck happens to pick.
      const reason = approvals.find(
        (row) => row.attendance_record_id === before.rows[0]?.attendance_record_id,
      )?.reason
      expect(
        reason,
        `PD-656 MUST still refuse: the day changed after approval for a reason that has nothing ` +
          `to do with a segment_conflict (it read ${String(reason)})`,
      ).not.toBe('approved')
    } finally {
      await app.close()
    }
  })
})
