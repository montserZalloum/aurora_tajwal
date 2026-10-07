import { describe, expect, it } from 'vitest'
import {
  buildSheetFingerprint,
  buildSheetFingerprintV1,
  sheetFingerprintVersion,
  sheetFingerprintsMatch,
  type ApprovedSheetFingerprintSnapshot,
  type LegacySheetSnapshotRow,
  type SheetSnapshotRow,
} from '../../../src/surfaces/workflow/sheet-fingerprint.js'

/**
 * `gates/inout/fingerprint-version.spec.ts` — PD-673 §15.4's fingerprint v2, and the two
 * halves of the requirement it is easy to get wrong in opposite directions.
 *
 * §15.4 says an open `segment_conflict` must re-open an approved sheet. The lane's own scope
 * adds the counterweight: «versioned so stored approvals stay comparable … existing approvals
 * must not all invalidate at deploy — prove it with a spec». Those pull opposite ways — adding
 * material to the hash changes every hash — and this file proves BOTH hold at once:
 *
 *  1. A v1 approval, on a sheet with no conflict, still MATCHES. Nothing is re-opened by the
 *     mere existence of v2.
 *  2. A v1 approval, on a sheet that has since collected an open conflict, does NOT match —
 *     §15.4's re-open, satisfied without a migration and without invalidating its neighbours.
 *  3. A v2 approval changes as soon as the conflict opens, and returns to matching when the
 *     item is resolved (the ids are the material, so resolution genuinely changes the sheet).
 *
 * The rows are the shape `loadDailySheetSnapshot` returns, kept minimal here because the
 * fingerprint is a pure function of them: a reader spec that needed a database would be
 * testing the query, which `effective-readers.spec.ts` already covers.
 */

function row(overrides: Partial<SheetSnapshotRow> = {}): SheetSnapshotRow {
  return {
    attendance_record_id: '01AR0000000000000000000001',
    person_id: '01P0000000000000000000000001',
    person_name_ar: 'مشغول تأشيرة الحضور',
    employment_contract_id: '01C0000000000000000000000001',
    payable_seconds: 4 * 3600,
    actual_seconds: 4 * 3600,
    v1_manual_in_at: null,
    v1_manual_out_at: null,
    first_in_at: '2026-07-08T05:00:00.000Z',
    last_out_at: '2026-07-08T09:00:00.000Z',
    v1_times_unknown: false,
    out_of_roster: false,
    out_of_roster_accepted_by: null,
    out_of_roster_accepted_at: null,
    day_kind: 'work',
    classification_source: 'segment',
    roster_seconds: 12 * 3600,
    ph_allowance_seconds: 0,
    standard_day_applied: true,
    qualifies_as_worked_day: true,
    basic_seconds: 4 * 3600,
    overtime_seconds: 0,
    rest_day_seconds: 0,
    holiday_seconds: 0,
    authorised_overtime_seconds: 0,
    unauthorised_overtime_seconds: 0,
    midnight_split_applied: false,
    midnight_split_source: null,
    source_flag: 'يدوي',
    ...overrides,
  }
}

const QUIET = [row()]
const CONFLICTED = [row({ open_segment_conflict_ids: ['01Q0000000000000000000000001'] })]

function legacySnapshotRow(
  overrides: Partial<LegacySheetSnapshotRow> = {},
): LegacySheetSnapshotRow {
  const fields = Object.fromEntries(Object.entries(row()).filter(([name]) => !name.startsWith('v1_'))) as Omit<
    LegacySheetSnapshotRow,
    'manual_in_at' | 'manual_out_at' | 'times_unknown'
  >
  return {
    ...fields,
    manual_in_at: null,
    manual_out_at: null,
    times_unknown: false,
    ...overrides,
  }
}

describe('PD-673 WS-C · fingerprint v2 — an open segment_conflict re-opens, and nothing else does', () => {
  it('v1 stays computable and unversioned: a stored v1 approval is a bare hex digest', () => {
    const v1 = buildSheetFingerprintV1(QUIET)
    expect(
      /^[0-9a-f]{64}$/.test(v1),
      '§23.1 — v1 must stay byte-identical to the pre-WS-C encoding, or every approval the ' +
        'client already holds would stop matching at deploy',
    ).toBe(true)
    expect(
      sheetFingerprintVersion(v1),
      'an unprefixed stored value IS a v1 approval — the reason no backfill is needed',
    ).toBe(1)
  })

  it('the current fingerprint is v2 and carries the version inside the stored string', () => {
    const v2 = buildSheetFingerprint(QUIET)
    expect(v2, 'the version lives IN the value, so the column needs no migration').toMatch(/^v2:[0-9a-f]{64}$/)
    expect(sheetFingerprintVersion(v2)).toBe(2)
    expect(
      v2,
      'v2 and v1 differ by construction — that is the whole reason stored approvals must be ' +
        'compared in their own version rather than in the current one',
    ).not.toBe(buildSheetFingerprintV1(QUIET))
  })

  it('DEPLOY DOES NOT INVALIDATE: a v1 approval of a quiet sheet still matches', () => {
    // This is the assertion the whole versioning exists for. A stored v1 hash compared with the
    // CURRENT build would never match, and every approved sheet in the client would silently
    // read `changed_after_approval` on the morning this branch deploys.
    expect(
      sheetFingerprintsMatch(buildSheetFingerprintV1(QUIET), QUIET),
      '§23.1 — stored approvals compare against v1, so arriving v2 re-opens nothing',
    ).toBe(true)
  })

  it('§15.4: a v1 approval of a sheet that has since collected an open conflict does NOT match', () => {
    // A v1 hash provably cannot express a conflict, so equality has to be refused explicitly.
    // This is the re-open, and it is scoped to the sheet that actually has a conflict.
    expect(
      sheetFingerprintsMatch(buildSheetFingerprintV1(QUIET), CONFLICTED),
      '§15.4 — an open conflict is in fingerprint v2, so an approved sheet re-opens. The v1 ' +
        'arm refuses equality because v1 could never have carried the fact',
    ).toBe(false)
    expect(
      sheetFingerprintsMatch(buildSheetFingerprintV1(CONFLICTED), CONFLICTED),
      'and a v1 approval on a day that ALWAYS had a conflict was never legitimately approved — ' +
        'it must not match either',
    ).toBe(false)
  })

  it('a v2 approval changes when the conflict opens and matches again once it is resolved', () => {
    const approvedQuiet = buildSheetFingerprint(QUIET)
    expect(
      sheetFingerprintsMatch(approvedQuiet, QUIET),
      'a v2 approval of a quiet sheet is valid',
    ).toBe(true)
    expect(
      sheetFingerprintsMatch(approvedQuiet, CONFLICTED),
      'and the open conflict breaks it — that is the hash doing the work §15.4 asks of it',
    ).toBe(false)
    expect(
      sheetFingerprintsMatch(approvedQuiet, QUIET),
      'resolving the item returns the sheet to the approved fingerprint, so re-approval is a ' +
        'single approval and not a second full cycle',
    ).toBe(true)
  })

  it('keeps a signed legacy v2 approval when 1157 only re-expresses redundant manual clocks as segments', () => {
    const savedRow = legacySnapshotRow()
    const approvedRows = [row({
      v1_manual_in_at: savedRow.manual_in_at,
      v1_manual_out_at: savedRow.manual_out_at,
      v1_times_unknown: savedRow.times_unknown,
    })]
    const stored = buildSheetFingerprint(approvedRows)
    const afterCutover = row({
      v1_manual_in_at: '2026-07-08T05:00:00.000Z',
      v1_manual_out_at: '2026-07-08T09:00:00.000Z',
    })
    const approvedSnapshot: ApprovedSheetFingerprintSnapshot = { fingerprint: stored, rows: [savedRow] }

    expect(sheetFingerprintsMatch(stored, [afterCutover], approvedSnapshot)).toBe(true)
    expect(sheetFingerprintsMatch(stored, [{ ...afterCutover, payable_seconds: afterCutover.payable_seconds + 60 }], approvedSnapshot)).toBe(false)
    expect(sheetFingerprintsMatch(stored, [{ ...afterCutover, basic_seconds: afterCutover.basic_seconds! + 60 }], approvedSnapshot)).toBe(false)
    expect(sheetFingerprintsMatch(stored, [{ ...afterCutover, open_segment_conflict_ids: ['q-1'] }], approvedSnapshot)).toBe(false)
    expect(sheetFingerprintsMatch(stored, [afterCutover], { ...approvedSnapshot, fingerprint: 'v2:' + '0'.repeat(64) })).toBe(false)
    expect(sheetFingerprintsMatch(stored, [afterCutover], {
      fingerprint: stored,
      rows: [{ ...savedRow, manual_in_at: '2026-07-08T06:00:00.000Z' }],
    })).toBe(false)

    const nonredundantSavedRow = legacySnapshotRow({ manual_in_at: '2026-07-08T06:00:00.000Z' })
    const nonredundantApproved = row({ v1_manual_in_at: nonredundantSavedRow.manual_in_at })
    const nonredundantStored = buildSheetFingerprint([nonredundantApproved])
    const currentEquivalent = row({ v1_manual_in_at: '2026-07-08T05:00:00.000Z' })
    expect(sheetFingerprintsMatch(nonredundantStored, [currentEquivalent], {
      fingerprint: nonredundantStored,
      rows: [nonredundantSavedRow],
    })).toBe(false)
  })

  it('is order-independent and conflict-count-sensitive, like every other fingerprint property', () => {
    const twoConflicts = [
      row({ open_segment_conflict_ids: ['01Q0000000000000000000000001', '01Q0000000000000000000000002'] }),
    ]
    expect(
      buildSheetFingerprint(CONFLICTED),
      'a different SET of conflicts is a different sheet, so the hash must not be order-blind',
    ).not.toBe(buildSheetFingerprint(twoConflicts))
  })

  it('a version this build does not know is never «equal»', () => {
    // After a downgrade the encoder that wrote the stored value no longer exists. Claiming
    // equality with an encoding you cannot compute is how a sheet would pass an approval it
    // has never satisfied.
    expect(
      sheetFingerprintsMatch(`v99:${buildSheetFingerprintV1(QUIET)}`, QUIET),
      'an unknown version must read as changed, never as approved',
    ).toBe(false)
  })
})
