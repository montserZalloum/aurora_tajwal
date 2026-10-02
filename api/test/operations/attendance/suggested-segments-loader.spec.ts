import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import {
  loadWindows,
  suggestedSegmentsForDate,
} from '../../../src/operations/attendance/grid/suggested-segments.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAssignmentFixture, seedPatternFixture, seedShiftTypesFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `loadWindows` — THE LOADER'S SQL, AGAINST REAL ROWS (delta 1).
 *
 * ## Why the loader needs its own database spec
 *
 * `suggested-segments.spec.ts` exercises `decideSuggestedSegments`, which is a pure function
 * over rows someone else already fetched. That leaves the whole of `loadWindows`'s SQL
 * unproven, and it is the part most likely to be wrong in ways a type cannot see:
 *
 *   · `rostering_shift_windows` takes PERSON ids and returns one row per CONTRACT, including
 *     contracts the caller never named. Getting that shape wrong is what made the
 *     `windows_disagree` bug in delta 1 — the old code compared every window in the request,
 *     so two colleagues on different shifts emptied a whole `Ctrl+D` fill.
 *   · `pattern_day.boundary_role` (`0200:277-280`) is what tells an `incoming` half from an
 *     `outgoing` half on a split day. The function does NOT return it, so it is joined back
 *     through `pattern_assignment` and `pattern_day`, and a join that is off by one row or
 *     one key returns a plausible-looking NULL.
 *   · `pattern_assignment`'s validity window is `[valid_from, valid_to)` with nothing
 *     forbidding overlap, so a plain LEFT JOIN can return TWO rows for one contract-date and
 *     `Map.set` would keep whichever came last — a suggestion that changes when the planner
 *     touches an unrelated assignment. The `LIMIT 1` LATERAL is what makes one row a
 *     property of the query; the last test here holds that property.
 *
 * THE EXACT CLOCKS ARE THE ASSERTION. «The boundary half is six hours» is a statement about
 * a start and an end, so these tests name them rather than counting seconds.
 *
 * NOT COVERED HERE: a 24 h `roster_coverage_exception` day. That row is a full
 * request/approve service flow (`roster-coverage-exception.spec.ts` builds it through the
 * approval chain), not an insert, and standing one up again here would have been the second
 * implementation of that fixture. The 24 h behaviour itself — equal clocks, `ends next day`,
 * `crosses_midnight` — is pinned by `suggested-segments.spec.ts` › *returns ONE segment from
 * 06:00 to the next day 06:00*, and the function that produces the window is
 * `roster-coverage-exception.spec.ts`'s. This file proves the JOIN, not the exception.
 */

const PLAIN_DAY = '2026-05-04'
const INCOMING_DAY = '2026-05-05'
const OUTGOING_DAY = '2026-05-06'
const HOUR = 3600

/** One contract on `morningId`: 06:00–18:00 with a handover at 12:00 — the 6 + 6. */
async function seedSplitWorld(n: number) {
  const org = await seedOrgFixture({ n })
  const contract = await seedContractFixture({
    n,
    orgN: n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const pattern = await seedPatternFixture({
    n: 80 + n,
    id: `PTRN-WSLOAD-${n}`,
    code: `WSLOAD${n}`,
    nameAr: 'نمط التحميل',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'date_range',
    days: [
      { date: PLAIN_DAY, day_kind: 'work', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
      { date: INCOMING_DAY, day_kind: 'work', seconds: 6 * HOUR, shift_type_id: shifts.morningId, boundary_split: true, boundary_role: 'incoming' },
      { date: OUTGOING_DAY, day_kind: 'work', seconds: 6 * HOUR, shift_type_id: shifts.morningId, boundary_split: true, boundary_role: 'outgoing' },
    ],
  })
  await seedAssignmentFixture({
    n: 80 + n,
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-05-01',
    validTo: null,
    reason: 'التحميل',
  })
  return { org, contract, shifts }
}

describe('loadWindows — the join, against real pattern days', () => {
  it('reads a plain pattern day: the whole window, no role, no split', async () => {
    const { contract } = await seedSplitWorld(1)
    const { byContract, byPerson } = await loadWindows([contract.personId], PLAIN_DAY)

    const window = byContract.get(contract.id)
    expect(window).toMatchObject({
      person_id: contract.personId,
      employment_contract_id: contract.id,
      window_start: '07:00',
      window_end: '15:00',
      // `officeId` is the 8 h shift with NO handover, so there is nothing to split on.
      handover_moment: null,
      boundary_role: null,
    })
    // The per-person index carries the same row, and it is what `windows_disagree` reads.
    expect(byPerson.get(contract.personId)).toHaveLength(1)
  })

  it('reads an INCOMING boundary day as handover → window end, with the role attached', async () => {
    const { contract } = await seedSplitWorld(2)
    const { byContract } = await loadWindows([contract.personId], INCOMING_DAY)

    // `boundaryDayWindow(shift, 'incoming')` on `morningId`: 12:00 → 18:00. The shift's own
    // window is 06:00–18:00, so this is the half, and the role is what chose it.
    const window = byContract.get(contract.id)
    expect(window?.window_start).toBe('06:00')
    expect(window?.window_end).toBe('18:00')
    expect(window?.handover_moment).toBe('12:00')
    // THE ASSERTION THAT MATTERS: the role came back, so `decide` halves the window instead
    // of guessing. Without it this is `null` and the day is refused as `no_window_resolved`.
    expect(window?.boundary_role).toBe('incoming')
  })

  it('reads an OUTGOING boundary day as window start → handover', async () => {
    const { contract } = await seedSplitWorld(3)
    const { byContract } = await loadWindows([contract.personId], OUTGOING_DAY)

    const window = byContract.get(contract.id)
    expect(window?.window_start).toBe('06:00')
    expect(window?.window_end).toBe('18:00')
    expect(window?.handover_moment).toBe('12:00')
    expect(window?.boundary_role).toBe('outgoing')
  })

  it('one row per contract-date, because the schema refuses overlapping assignments', async () => {
    // THE UNIQUENESS CLAIM, AND WHERE IT ACTUALLY COMES FROM. This fixture originally tried
    // to insert a second assignment covering the same dates and failed on
    // `pattern_assignment_no_overlap` — which is the answer, not an obstacle:
    //
    //   EXCLUDE USING gist (employment_contract_id WITH =,
    //                      daterange(valid_from, valid_to, '[)') WITH &&)   -- 0200:375-379
    //
    // Two assignments of the same contract cannot cover the same date, so the join in
    // `loadWindows` is provably one-to-one and a suggestion cannot change when the planner
    // touches an unrelated assignment. The `LIMIT 1` LATERAL is belt-and-braces on top of
    // that, and this test is what pins the stronger of the two guarantees. If WS-B ever drops
    // the exclusion constraint, the LATERAL is what still holds — and this test is what will
    // tell you, because it will start succeeding on the second row.
    const { contract, org } = await seedSplitWorld(4)
    // A REAL second pattern, so the insert reaches the exclusion constraint instead of
    // stopping at the `roster_pattern_id` FK — which is what happened the first time.
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const secondPattern = await seedPatternFixture({
      n: 184,
      id: 'PTRN-WSLOAD-DUP',
      code: 'WSLOADDUP',
      nameAr: 'نمط مكرر',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      periodKind: 'date_range',
      days: [{ date: PLAIN_DAY, day_kind: 'work', seconds: 12 * HOUR, shift_type_id: shifts.dailyId }],
    })
    await expect(
      ownerPool().query(
        `INSERT INTO pattern_assignment
           (id, person_id, employment_contract_id, department_id, roster_pattern_id,
            valid_from, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ulid(), contract.personId, contract.id, org.openDepartmentId, secondPattern.id, '2026-05-02', 'تكرار مقصود'],
      ),
    ).rejects.toThrow(/pattern_assignment_no_overlap/)

    // And the real read is still exactly one row, with the first assignment's own window.
    const { byContract, byPerson } = await loadWindows([contract.personId], PLAIN_DAY)
    expect(byPerson.get(contract.personId)).toHaveLength(1)
    expect(byContract.get(contract.id)?.window_start).toBe('07:00')
    expect(byContract.get(contract.id)?.window_end).toBe('15:00')
  })

  it('indexes windows BY PERSON, so a colleague on another shift is a different bucket', async () => {
    // THE `windows_disagree` BUG IN ONE ASSERTION: two men, two shifts, two buckets. The old
    // `personIds.map(...)` built the comparison list from EVERY window the request returned,
    // so these two distinct windows made both rows `windows_disagree` and a whole `Ctrl+D`
    // fill came back empty. `byPerson` is what stops that, and it is asserted structurally
    // here — one bucket per man, one window each — because the failure mode is a DEPARTMENT
    // with more than one shift in it, which no single-man fixture can produce.
    const { org, contract: first } = await seedSplitWorld(5)
    const second = await seedContractFixture({
      n: 6,
      orgN: 5,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const otherPattern = await seedPatternFixture({
      n: 186,
      id: 'PTRN-WSLOAD-OTHER',
      code: 'WSLOADOTH',
      nameAr: 'وردية أخرى',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      periodKind: 'date_range',
      days: [{ date: PLAIN_DAY, day_kind: 'work', seconds: 12 * HOUR, shift_type_id: shifts.dailyId }],
    })
    await seedAssignmentFixture({
      n: 186,
      employmentContractId: second.id,
      rosterPatternId: otherPattern.id,
      validFrom: '2026-05-01',
      validTo: null,
      reason: 'زميل وردية مختلفة',
    })

    // The department shape: ONE call carrying BOTH person ids.
    const { byPerson, byContract } = await loadWindows([first.personId, second.personId], PLAIN_DAY)

    // Two buckets, one window each — nobody sees the other man's shift.
    expect(byPerson.get(first.personId)).toHaveLength(1)
    expect(byPerson.get(second.personId)).toHaveLength(1)
    // And the two windows really do differ, so this fixture would have failed the old code.
    expect(byContract.get(first.id)?.window_start).toBe('07:00')
    expect(byContract.get(second.id)?.window_start).toBe('06:00')
  })
})

/**
 * THE `windows_disagree` BUG, END TO END, THROUGH THE LOADER (delta 1).
 *
 * The two tests above prove the loader BUCKETS windows by person. This proves the decision
 * that consumes the buckets is right for a DEPARTMENT — which is the only shape the bug
 * appeared in, and the shape a single-man fixture cannot produce. It calls
 * `suggestedSegmentsForDate`, which is the loader, the roster walk and the cascade together,
 * so nothing between them can be wrong and the cascade still be right.
 */
describe('suggestedSegmentsForDate — a whole department on one date', () => {
  it('answers every row when two people are on different shifts', async () => {
    // THE REGRESSION. `Ctrl+D` asks for a whole department, and a department has more than
    // one shift in it. The old code compared every window the request returned, so these two
    // different windows made BOTH rows `windows_disagree` and the fill came back with
    // nothing to pre-load — a screen that silently loses every suggestion it could have made.
    const { org, contract: early } = await seedSplitWorld(7)
    const late = await seedContractFixture({
      n: 8,
      orgN: 7,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const latePattern = await seedPatternFixture({
      n: 187,
      id: 'PTRN-WSLOAD-LATE',
      code: 'WSLOADLATE',
      nameAr: 'وردية مسائية',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      periodKind: 'date_range',
      days: [
        { date: PLAIN_DAY, day_kind: 'work', seconds: 16 * HOUR, shift_type_id: shifts.guardId },
        { date: INCOMING_DAY, day_kind: 'work', seconds: 16 * HOUR, shift_type_id: shifts.guardId },
        { date: OUTGOING_DAY, day_kind: 'work', seconds: 16 * HOUR, shift_type_id: shifts.guardId },
      ],
    })
    // `n` 187, NOT 80+7=87: `seedSplitWorld` numbers its own pattern and assignment
    // `80 + n`, and `seedAssignmentFixture` fixes its id from `n` with ON CONFLICT DO
    // NOTHING — so reusing 87 silently inserted NOTHING and the person came back
    // `not_rostered` with no error. That is a fixture trap worth the comment.
    await seedAssignmentFixture({
      n: 187,
      employmentContractId: late.id,
      rosterPatternId: latePattern.id,
      validFrom: '2026-05-01',
      validTo: null,
      reason: 'وردية مختلفة',
    })

    const answers = await suggestedSegmentsForDate(
      [
        { employment_contract_id: early.id, person_id: early.personId },
        { employment_contract_id: late.id, person_id: late.personId },
      ],
      PLAIN_DAY,
    )

    // Both answered, both non-null, and neither refused for the other's shift.
    expect(answers.get(early.id)).toMatchObject({ reason: null })
    expect(answers.get(late.id)).toMatchObject({ reason: null })
    // And the two really are different shifts, so this is the shape that emptied the fill.
    expect(answers.get(early.id)?.segments?.[0]).toMatchObject({
      in_at: '2026-05-04T07:00:00+03:00',
      out_at: '2026-05-04T15:00:00+03:00',
    })
    expect(answers.get(late.id)?.segments?.[0]).toMatchObject({
      in_at: '2026-05-04T06:00:00+03:00',
      out_at: '2026-05-04T22:00:00+03:00',
    })
  })

  it('refuses ONE man with two contracts that disagree, and leaves his colleague alone', async () => {
    // The other half of the same fix: `windows_disagree` must still fire, but only for the
    // person whose own contracts disagree. Two contracts of one man on DIFFERENT shifts is
    // the realistic case — a driver who is also a supervisor on the same day — and the
    // refusal is a statement about him, not about his department.
    const { org, contract: first } = await seedSplitWorld(9)
    // A DIFFERENT POST, because `employment_contract_no_same_post_overlap`
    // (`0103:178-184`) is an EXCLUDE on (person, site, department, job_title, dates) — one
    // man cannot hold two contracts for the SAME post on overlapping dates, and this fixture
    // needs two live contracts of one man. Different posts, same day, which is also the
    // realistic shape of «a driver who is also a supervisor».
    const { seedLookupsFixture } = await import('../../fixtures/p1/index.js')
    const catalogue = await seedLookupsFixture()
    const secondPost = catalogue.jobTitleIds[1]
    if (!secondPost) throw new Error('seedLookupsFixture gave one job title; need two')
    const second = await seedContractFixture({
      n: 10,
      personId: first.personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: secondPost,
    })
    expect(second.personId).toBe(first.personId)
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const secondPattern = await seedPatternFixture({
      n: 189,
      id: 'PTRN-WSLOAD-SECOND',
      code: 'WSLOADSECOND',
      nameAr: 'عقد ثانٍ وردية مختلفة',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      periodKind: 'date_range',
      days: [{ date: PLAIN_DAY, day_kind: 'work', seconds: 12 * HOUR, shift_type_id: shifts.dailyId }],
    })
    await seedAssignmentFixture({
      n: 189,
      employmentContractId: second.id,
      rosterPatternId: secondPattern.id,
      validFrom: '2026-05-01',
      validTo: null,
      reason: 'عقد ثانٍ',
    })

    // A colleague in the same call, so the department is not just the one confused man.
    // The colleague needs a roster of HIS OWN, or `not_rostered` would be the correct
    // answer for him and the test would prove nothing about the other two rows.
    const colleague = await seedContractFixture({
      n: 11,
      orgN: 9,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const colleaguePattern = await seedPatternFixture({
      n: 191,
      id: 'PTRN-WSLOAD-COLLEAGUE',
      code: 'WSLOADCOL',
      nameAr: 'زميل وردية',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      periodKind: 'date_range',
      days: [
        { date: PLAIN_DAY, day_kind: 'work', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
        { date: INCOMING_DAY, day_kind: 'work', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
        { date: OUTGOING_DAY, day_kind: 'work', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
      ],
    })
    await seedAssignmentFixture({
      n: 191,
      employmentContractId: colleague.id,
      rosterPatternId: colleaguePattern.id,
      validFrom: '2026-05-01',
      validTo: null,
      reason: 'زميل',
    })

    const answers = await suggestedSegmentsForDate(
      [
        { employment_contract_id: first.id, person_id: first.personId },
        { employment_contract_id: second.id, person_id: second.personId },
        { employment_contract_id: colleague.id, person_id: colleague.personId },
      ],
      PLAIN_DAY,
    )

    // BOTH of his contracts refuse — the roster has no single answer for that man.
    expect(answers.get(first.id)).toEqual({ segments: null, reason: 'windows_disagree' })
    expect(answers.get(second.id)).toEqual({ segments: null, reason: 'windows_disagree' })
    // And the colleague, who has one contract, is unaffected.
    expect(answers.get(colleague.id)).toMatchObject({ reason: null })
  })
})
