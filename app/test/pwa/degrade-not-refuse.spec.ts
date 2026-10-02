import { beforeEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import {
  Hours,
  manualEntrySchema,
  segmentInputsSchema,
  syncCommandSchema,
  syncOutboxSchema,
  type SuggestedSegment,
  type SyncCommandInput,
  type SyncReferenceSliceResponse,
} from '@tajwal/contracts'
import {
  buildCaptureCommands,
  cacheDb,
  readSlice,
  sliceVerdict,
  statusVerdict,
  storeSlice,
  type CaptureRowInput,
} from '../../src/pwa'

/**
 * Degrade, never refuse — the MECHANISM half (PRD §7.2 «Capture always works»; spec.md:417;
 * `sync.ts:307-333`; `record.ts:293-306`; PD-140). OWNER: **P3-T19**. Named as this task's
 * own file by `tasks.md`'s «PWA: T-10, T-11» row and by `t10.spec.tsx`'s boundary note, which
 * asserts what the SCREEN shows on a stale slice and explicitly stops short of «a literal
 * outbox payload». This file is that payload.
 *
 * ## What is red, what is green
 *
 * `sliceVerdict()` / `statusVerdict()` (`staleness.ts`) and `readSlice()` (`cache.ts`) are the
 * orchestrator's shared surface and REAL: §1 and §2 are green by construction and guard the
 * one local derivation the design permits (`sync.ts:309-311`) and the rule that a stale slice
 * is still SERVED. `buildCaptureCommands()` (`capture.ts`) was rewritten by the orchestrator for
 * PD-673 R1 and is REAL too: every test in §3 is green and is the regression guard for the one
 * thing the tablet may say — WHEN.
 *
 * ## Pins, sourced
 *
 *   · THE OUTBOX SENDS SEGMENTS, NEVER SECONDS. `manual_entry`'s payload is
 *     `manualEntrySyncSchema` (`record.ts:455`), the same body `POST /attendance/manual` takes,
 *     and on this path it carries `segments` (`segmentInputsSchema`, `segment.ts:196`) as `HH:mm`
 *     PAIRS with `seconds` ABSENT. The old build went through `Hours.fromDecimalHours(text)` and
 *     sent `{ seconds }` — a man who clocked in at 06:00 and out at 15:30 on a tablet with no
 *     signal was recorded offline as «8.0» and only ever re-validated as a NUMBER on replay.
 *   · fresh + the clocks still exactly the roster's proposal, PAIR FOR PAIR ⇒
 *     `accepted_suggestion: true` — `capture.ts`'s own rule, and D2 hangs the segment's origin
 *     on it.
 *   · stale ⇒ `accepted_suggestion: false` regardless — `sync.ts:317-319` «`source_flag =
 *     'يدوي'` instead of `'مقترح'`»; the server enforces it too («the client does not get to
 *     assert its own freshness», `record.ts:296-298`), and the client not claiming it is what
 *     keeps the two in step.
 *   · `suggested_seconds` is `null` on this path — the pair is what the replay re-walks against,
 *     and carrying a seconds figure beside it would be the second statement of one number.
 *   · a row with NO COMPLETE PAIR produces NO command. A half-typed pair is not a claim yet.
 *   · R1 refuses a zero-length segment (equal clocks with no `ends_next_day`), so there is no
 *     «recorded zero» to send — the thing INV-7's typed «0» used to be, and the reason T-10's
 *     «غياب» button is gone rather than re-spelled.
 *   · `sheet_sign` last — `sync.ts:538-540`.
 *
 * ## Golden numbers
 *
 * The proposal `06:00 → 15:30` Amman is this file's own input, and it is the pair the online
 * screen shows as «9.5» — `Hours.fromSeconds(34_200).toDecimalHours()`, the same figure
 * `t10.spec.tsx` uses for the same roster day, so a drift between the two files is visible
 * rather than invisible. The edit is `08:00 → 12:00`. Ages are the SERVER's `age` (integer
 * seconds on the response, `sync.ts:346-349`) — the verdict never reads `generated_at` against
 * the device's clock (see `staleness.ts`); the stale scenario's 23 days matches `t10.spec.tsx`'s
 * choice for the same reason (unambiguous against a 7-day window). Every command the builder
 * returns is checked with `syncCommandSchema.safeParse`, every `manual_entry` payload with
 * `manualEntrySchema` — the 422 oracle — and the assembled batch with `syncOutboxSchema`.
 */

const NOW = new Date('2026-08-26T15:00:00+03:00')
const SLICE_ID = 'SLICE-DEGRADE-1'
const DEPT = 'DEPT-DEGRADE-1'
const DATE = '2026-08-26'
/** 34,200 s = 9.5 h, through `Hours` rather than hand-typed decimal arithmetic — the figure the
 *  ONLINE row shows for this pair, so the two files agree on what 06:00→15:30 is worth. */
const SUGGESTED_SECONDS = 34_200
const SUGGESTED_TEXT = Hours.fromSeconds(SUGGESTED_SECONDS).toDecimalHours().toFixed(1) // '9.5'
/** THE PROPOSAL, as the slice sends it: ISO INSTANTS composed in Amman (PD-272). What the
 *  supervisor READS is the clock slice of each — `ammanClockOf` (`segment-rows.ts:66-69`). */
const PROPOSED_IN = '2026-08-26T06:00:00+03:00'
const PROPOSED_OUT = '2026-08-26T15:30:00+03:00'
/** The same proposal as the CLOCKS a supervisor would type to produce it. */
const PROPOSAL_CLOCKS = { in_at: '06:00', out_at: '15:30' } as const
const PROPOSAL: SuggestedSegment = { in_at: PROPOSED_IN, out_at: PROPOSED_OUT, crosses_midnight: false }
/** The supervisor's own clocks, in the shape `CaptureRowInput.segments` takes. */
function draft(inAt: string, outAt: string, endsNextDay = false) {
  return { in_at: inAt, out_at: outAt, ends_next_day: endsNextDay, starts_next_day: false }
}

function slice(overrides: Partial<SyncReferenceSliceResponse> = {}): SyncReferenceSliceResponse {
  return {
    reference_slice_id: SLICE_ID,
    site_id: 'JPMC',
    department_id: null,
    covers_from: DATE,
    covers_to: DATE,
    generated_at: '2026-08-26T06:00:00+03:00',
    roster_version_hash: 'RVH-DEGRADE-1',
    server_time: '2026-08-26T06:00:00+03:00',
    age: { seconds: 0 },
    age_days: 0,
    staleness_window_days: 7,
    warning_at_days: 5,
    stale: false,
    employees: [],
    contracts: [],
    roster_days: [],
    reason_codes: [],
    leave_days: [],
    counts: { employees: 0, contracts: 0, roster_days: 0, reason_codes: 0, leave_days: 0 },
    ...overrides,
  }
}

/** A slice whose SERVER-computed age is `days` days (+ `hours`) at the response. */
function aged(days: number, hours = 0, rest: Partial<SyncReferenceSliceResponse> = {}): SyncReferenceSliceResponse {
  const seconds = days * 86_400 + hours * 3_600
  return slice({ age: { seconds }, age_days: days, ...rest })
}
/** The verdict as of the moment the response was received — no device time elapsed. */
function at(s: SyncReferenceSliceResponse) {
  return sliceVerdict(s, NOW.getTime(), NOW)
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 1. the one permitted local derivation (sync.ts:309-311) — green by construction, guarded
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('sliceVerdict(): the server\'s age at the response plus the device\'s elapsed time, against the RESPONSE\'s window — never a client constant, never the device\'s absolute clock', () => {
  it('is fresh at exactly the window, stale one day past it (spec.md:417 «older than»)', () => {
    expect(at(aged(7))).toMatchObject({ age_days: 7, stale: false })
    expect(at(aged(8))).toMatchObject({ age_days: 8, stale: true })
  })

  it('reads the window off the slice — a 30-day window keeps a 9-day-old slice fresh, a 3-day window calls it stale', () => {
    expect(at(aged(9, 0, { staleness_window_days: 30, warning_at_days: 20 })).stale).toBe(false)
    expect(at(aged(9, 0, { staleness_window_days: 3, warning_at_days: 2 })).stale).toBe(true)
  })

  it('counts whole days: 6 days 23 hours is «6 days», on the fresh side of a 7-day window', () => {
    expect(at(aged(6, 23))).toMatchObject({ age_days: 6, stale: false })
  })

  it('grows with the time elapsed on the device SINCE THE RESPONSE WAS RECEIVED — a slice received 2 days old and held 6 days is 8 days old and stale', () => {
    const received = NOW.getTime() - 6 * 86_400_000
    expect(sliceVerdict(aged(2), received, NOW)).toMatchObject({ age_days: 8, stale: true })
    // An ISO `stored_at` reads the same as epoch milliseconds (CachedSliceRow.stored_at).
    expect(sliceVerdict(aged(2), new Date(received).toISOString(), NOW).age_days).toBe(8)
  })

  it('never uses the device\'s ABSOLUTE clock: a device whose clock is a month behind the server still answers the server\'s age', () => {
    // generated_at is a month after this device's «now» — a clock nobody checked. Only the
    // duration since receipt counts, and that is zero here.
    const monthAgoDevice = new Date(NOW.getTime() - 30 * 86_400_000)
    expect(sliceVerdict(aged(3, 0, { generated_at: NOW.toISOString() }), monthAgoDevice.getTime(), monthAgoDevice).age_days).toBe(3)
  })

  it('warns from warning_at_days up to the window, and not once stale (sync.ts:331-333)', () => {
    expect(at(aged(4)).warning).toBe(false)
    expect(at(aged(5)).warning).toBe(true)
    expect(at(aged(7)).warning).toBe(true)
    expect(at(aged(8))).toMatchObject({ warning: false, stale: true })
  })

  it('never overturns the server\'s own stale: true, whatever the local clock says', () => {
    expect(at(aged(0, 0, { stale: true })).stale).toBe(true)
  })

  it('statusVerdict() applies the same rule to GET /sync/status\'s slice summary and answers null when the server issued none', () => {
    const status = {
      device_client_id: 'PWA-X',
      rows: [],
      total_row_count: 0,
      totals: { applied: 0, duplicate: 0, conflict_queued: 0, rejected: 0, open_conflicts: 0 },
      last_synced_at: null,
      server_time: NOW.toISOString(),
      latest_reference_slice: {
        reference_slice_id: SLICE_ID,
        generated_at: '2026-08-16T15:00:00+03:00',
        roster_version_hash: 'H',
        covers_from: DATE,
        covers_to: DATE,
        age: { seconds: 10 * 86_400 },
        age_days: 10,
        stale: true,
      },
      staleness_window_days: 9,
      warning_at_days: 6,
    }
    expect(statusVerdict(status, NOW.getTime(), NOW)).toMatchObject({ age_days: 10, stale: true, staleness_window_days: 9 })
    expect(statusVerdict({ ...status, latest_reference_slice: null }, NOW.getTime(), NOW)).toBeNull()
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 2. a stale slice is still served — green, guarded
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('readSlice() serves a stale slice rather than withholding the cohort (PRD §7.2, sync.ts:313-315)', () => {
  beforeEach(async () => {
    await cacheDb.open()
    await cacheDb.slices.clear()
  })

  it('answers the slice, and the verdict on it is stale — the SCREEN degrades, the STORE does not refuse', async () => {
    await storeSlice(aged(23, 0, { stale: true }))
    const cached = await readSlice('JPMC')
    expect(cached, 'a stale slice must still be served').not.toBeNull()
    expect(sliceVerdict(cached!.slice, cached!.stored_at)).toMatchObject({ age_days: 23, stale: true })
  })

  it('prefers the slice with the later generated_at, whatever order they were stored in', async () => {
    await storeSlice(slice({ reference_slice_id: 'S-NEW', generated_at: '2026-08-25T15:00:00+03:00' }))
    await storeSlice(slice({ reference_slice_id: 'S-OLD', generated_at: '2026-08-06T15:00:00+03:00' }))
    expect((await readSlice('JPMC'))?.reference_slice_id).toBe('S-NEW')
  })

  it('falls back from a department-specific request to the whole-site slice that covers it (sync.ts:108)', async () => {
    await storeSlice(slice({ reference_slice_id: 'S-SITE', department_id: null }))
    expect((await readSlice('JPMC', DEPT))?.reference_slice_id).toBe('S-SITE')
    expect(await readSlice('SHD')).toBeNull()
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 3. the capture becomes commands — the payload carries SEGMENTS, never seconds (PD-673 R1)
// ═══════════════════════════════════════════════════════════════════════════════════════════

const CONTRACT_A = 'CNT-DEGRADE-A'
const CONTRACT_B = 'CNT-DEGRADE-B'
const CONTRACT_REST = 'CNT-DEGRADE-REST'

function build(rows: CaptureRowInput[], stale: boolean, extra: Partial<Parameters<typeof buildCaptureCommands>[0]> = {}) {
  return buildCaptureCommands({
    slice: { reference_slice_id: SLICE_ID },
    department_id: DEPT,
    sheet_date: DATE,
    rows,
    captured_at: '2026-08-26T15:10:00+03:00',
    stale,
    signed_by: null,
    note: null,
    reasonCodeId: 'RC-TYPED-MANUAL',
    reasonNote: 'تأكيد إدخال يدوي',
    reasonRequiresNote: false,
    newKey: () => ulid(),
    ...extra,
  })
}

const untouched: CaptureRowInput = {
  employment_contract_id: CONTRACT_A,
  segments: [draft(PROPOSAL_CLOCKS.in_at, PROPOSAL_CLOCKS.out_at)],
  suggested_segments: [PROPOSAL],
}
const edited: CaptureRowInput = {
  employment_contract_id: CONTRACT_B,
  segments: [draft('08:00', '12:00')],
  suggested_segments: [PROPOSAL],
}
const restUntouched: CaptureRowInput = { employment_contract_id: CONTRACT_REST, segments: null, suggested_segments: null }

function entries(commands: SyncCommandInput[]) {
  return commands.filter((c): c is Extract<SyncCommandInput, { kind: 'manual_entry' }> => c.kind === 'manual_entry')
}

describe('buildCaptureCommands(): the outbox payload PD-140 shaped, and the stale half of «degrade, never refuse»', () => {
  it('a FRESH slice, proposal left as shown: one manual_entry carrying the pair as HH:mm, accepted_suggestion true, and NO seconds at all', () => {
    const commands = build([untouched], false)
    const [entry] = entries(commands)
    expect(entry, 'no manual_entry was built for the untouched row').toBeTruthy()
    expect(entry!.payload).toMatchObject({
      contract_id: CONTRACT_A,
      entry_date: DATE,
      // THE POINT OF THE WHOLE LANE: the queued payload IS the online request body, so a capture
      // taken with no signal re-validates as a CLOCK PAIR rather than as a number of hours.
      segments: [PROPOSAL_CLOCKS],
      accepted_suggestion: true,
      suggested_seconds: null,
    })
    expect(
      'seconds' in entry!.payload,
      'the queued capture still carries a DURATION — a man who clocked in at 06:00 and out at ' +
        '15:30 was recorded as «9.5» and only ever re-validated as a number (PD-673 R1)',
    ).toBe(false)
    // The 24 h flag is sent only when it was set (R1), so a plain pair carries exactly two keys.
    expect(segmentInputsSchema.safeParse(entry!.payload.segments).success).toBe(true)
    expect(entry!.reference_slice_id).toBe(SLICE_ID)
    expect(entry!.captured_at).toBe('2026-08-26T15:10:00+03:00')
    // The 422 oracle: `manualEntrySchema` is what the server parses, reason rule included.
    const asRequest = manualEntrySchema.safeParse(entry!.payload)
    expect(asRequest.success, `the queued body would be refused with 422: ${JSON.stringify(asRequest.success ? null : asRequest.error.issues)}`).toBe(true)
  })

  it('an EDITED row: the supervisor\'s own clocks, accepted_suggestion false, the roster\'s numbers NOT carried beside them', () => {
    const [entry] = entries(build([edited], false))
    expect(entry!.payload).toMatchObject({
      contract_id: CONTRACT_B,
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: 'RC-TYPED-MANUAL',
      note: 'تأكيد إدخال يدوي',
    })
    expect(
      'seconds' in entry!.payload,
      'the totals arm is still on this path — the pair IS the record (PD-673 R1)',
    ).toBe(false)
  })

  it('refuses a typed manual row without a reason while still allowing an untouched fresh proposal without one', () => {
    expect(() => build([edited], false, { reasonCodeId: null })).toThrow('اختر سبب إدخال الدوام')
    expect(() => build([untouched], false, { reasonCodeId: null })).not.toThrow()
  })

  it('a STALE slice with the same clocks as the proposal: accepted_suggestion is FALSE and the pair is queued anyway (sync.ts:317-319)', () => {
    const [entry] = entries(build([untouched], true))
    expect(
      entry!.payload.accepted_suggestion,
      'a stale reference cannot be «accepted» — the record is يدوي whatever the clocks look like',
    ).toBe(false)
    // DEGRADE, NOT REFUSE: the same pair that went out fresh goes out stale. What degraded is
    // the CLAIM (its origin), never the capture.
    expect(entry!.payload.segments).toEqual([PROPOSAL_CLOCKS])
    expect(entry!.payload.suggested_seconds).toBeNull()
    expect(entry!.payload.reason_code_id, 'a stale row is a manual entry, so it carries the reason').toBe('RC-TYPED-MANUAL')
  })

  it('a row with no complete pair is NO command: a rest day, a half-typed pair, and an emptied proposal', () => {
    const halfTyped: CaptureRowInput = {
      employment_contract_id: CONTRACT_B,
      segments: [draft('08:00', '')],
      suggested_segments: [PROPOSAL],
    }
    const emptiedProposal: CaptureRowInput = {
      employment_contract_id: CONTRACT_A,
      segments: [],
      suggested_segments: [PROPOSAL],
    }
    const built = entries(build([restUntouched, halfTyped, emptiedProposal], false))
    expect(
      built,
      'a half-typed pair or an untouched stale proposal queued a command — it was never written, ' +
        'so the replay has nothing to re-validate',
    ).toHaveLength(0)
  })

  it('a row with no proposal that was typed: suggested_seconds null, accepted false, the pair still sent', () => {
    const [entry] = entries(build([{ employment_contract_id: CONTRACT_REST, segments: [draft('08:00', '12:00')], suggested_segments: null }], false))
    expect(entry!.payload).toMatchObject({
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      suggested_seconds: null,
      accepted_suggestion: false,
    })
  })

  it('a 24 h period is the ONLY spelling of a full day — equal clocks PLUS ends_next_day (R1)', () => {
    const [entry] = entries(build([{ employment_contract_id: CONTRACT_B, segments: [draft('06:00', '06:00', true)], suggested_segments: null }], false))
    expect(entry!.payload.segments).toEqual([{ in_at: '06:00', out_at: '06:00', ends_next_day: true }])
  })

  it('exactly one sheet_sign, LAST, addressed by (department_id, sheet_date), carrying signed_by and note', () => {
    const commands = build([untouched, edited, restUntouched], false, { signed_by: 'USR-SUP-1', note: 'ملاحظة' })
    expect(commands).toHaveLength(3)
    const last = commands[commands.length - 1]!
    expect(last.kind).toBe('sheet_sign')
    if (last.kind !== 'sheet_sign') throw new Error('unreachable')
    expect(last).toMatchObject({ department_id: DEPT, sheet_date: DATE, reference_slice_id: SLICE_ID })
    expect(last.payload).toEqual({ signed_by: 'USR-SUP-1', note: 'ملاحظة', route: [] })
    expect(commands.filter((c) => c.kind === 'sheet_sign')).toHaveLength(1)
  })

  it('every command has its own key from newKey(), all distinct, and the whole set parses with the contracts', () => {
    const keys: string[] = []
    const commands = build([untouched, edited], false, {
      newKey: () => {
        const key = ulid()
        keys.push(key)
        return key
      },
    })
    expect(commands.map((c) => c.idempotency_key)).toEqual(keys)
    expect(new Set(keys).size).toBe(commands.length)
    for (const command of commands) {
      const parsed = syncCommandSchema.safeParse(command)
      expect(parsed.success, `command does not parse: ${JSON.stringify(parsed.success ? null : parsed.error.issues)}`).toBe(true)
    }
    expect(syncOutboxSchema.safeParse({ device_client_id: 'pwa-degrade-test', commands }).success).toBe(true)
  })

  it('refuses to build a command the contract refuses — a ZERO-LENGTH segment (equal clocks, no ends_next_day) throws rather than poisoning the outbox', () => {
    // R1: `06:00`/`06:00` without the flag composes to a silent 86 400 s, and the contract calls
    // it a zero-length claim. This is also the reason T-10's «غياب» button is GONE: it used to
    // write a typed «0», and there is no segment spelling of a recorded zero.
    expect(() => build([{ employment_contract_id: CONTRACT_A, segments: [draft('06:00', '06:00')], suggested_segments: null }], false)).toThrow('تعذّر تجهيز أمر المزامنة')
    expect(() => build([{ employment_contract_id: CONTRACT_A, segments: [draft('06:00', '06:00', true), draft('08:00', '08:00')], suggested_segments: null }], false)).toThrow('تعذّر تجهيز أمر المزامنة')
    expect(build([{ employment_contract_id: CONTRACT_A, segments: [draft('06:00', '06:00', true)], suggested_segments: null }], false)).toHaveLength(2)
  })

  it('never throws on a stale slice — capture always works (PRD §7.2)', () => {
    expect(() => build([untouched, edited, restUntouched], true)).not.toThrow()
    // Two entries plus the sign: the rest day queues nothing because it was never written.
    expect(build([untouched, edited, restUntouched], true)).toHaveLength(3)
  })

  it('the numbers the online screen shows and the clocks this file sends are the same day (9.5 h)', () => {
    // The fixture pair's own worth, computed through `Hours` — never hand-typed — so a change to
    // either file's golden number is a visible disagreement rather than a silent one.
    expect(SUGGESTED_TEXT).toBe('9.5')
    expect(SUGGESTED_SECONDS).toBe((15 * 60 + 30 - 6 * 60) * 60)
  })
})

