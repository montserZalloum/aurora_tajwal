import { describe, expect, it } from 'vitest'
import {
  SEGMENT_ORIGINS,
  SUGGESTED_SEGMENT_NULL_REASONS,
  type GridCell,
  type GridContractRow,
  type GridPersonGroup,
  type GridTotals,
  type SuggestedFillRow,
} from '@tajwal/contracts'
import { HOURS_INVALID_AR, HOURS_RANGE_AR } from '../../src/pages/attendance/hours-draft'
import {
  fillToast,
  nextCellKey,
  parsePasteBlock,
  planSegmentWrite,
  planSuggestedFill,
  SEGMENT_ORIGIN_AR,
  segmentDraftsFromCell,
  SUGGEST_NULL_REASON_AR,
  validateSegmentDrafts,
  type SegmentDraft,
  type SegmentWriteInput,
  type RowEntry,
} from '../../src/pages/attendance/T01/logic'

/**
 * T-1's extracted pure logic (`app/src/pages/attendance/T01/logic.ts`), tested
 * without a DOM. The fixtures below copy the SHAPE of `t01.spec.tsx`'s grid payload
 * (`BASE_CELL` etc. — the spec itself is not imported); the DOM-level specs remain
 * the proof that the page executes these plans unchanged.
 */

// ── fixtures, shaped from @tajwal/contracts (grid.ts) ──────────────────────

const TOTALS: GridTotals = {
  actual: '0.0',
  matloub: null,
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
}

/** `GridCell` (grid.ts:119-239), every field given a harmless default. */
const BASE_CELL: Omit<GridCell, 'day' | 'date'> = {
  segments: [],
  segment_count: 0,
  has_open_evidence: false,
  contract_exempt: false,
  hours: null,
  kind: 'عمل',
  adjusted: false,
  corrected: false,
  source: null,
  crosses_midnight: false,
  locked: false,
  out_of_roster: false,
  out_of_roster_accepted_at: null,
  record_id: null,
  version: null,
  suggested_hours: null,
  times_unknown: false,
  midnight_split: null,
  note: null,
}

function cell(day: number, overrides: Partial<GridCell> = {}): GridCell {
  return { ...BASE_CELL, day, date: `2026-08-${String(day).padStart(2, '0')}`, ...overrides }
}

function row(contractId: string, cells: GridCell[]): GridContractRow {
  return {
    employment_contract_id: contractId,
    site_id: 'JPMC',
    department_id: '01DEPARTMENT0000JPMCMAINT1',
    department_name_ar: 'الصيانة المركزية',
    job_title_ar: 'فني اختبار',
    attendance_type: 'شهري',
    pattern_code: null,
    cells,
    totals: TOTALS,
  }
}

const GROUP: GridPersonGroup = {
  person_id: '01PERSON00000000T01STUB001',
  job_no: 'T01-STUB-01',
  name_ar: 'اختبار الشبكة الشهرية',
  site_id: 'JPMC',
  contract_count: 1,
  alerts: [],
  totals: TOTALS,
  rows: [],
}

function entry(contractId: string, day: number, overrides: Partial<GridCell> = {}): RowEntry {
  // `cells` is dense, index 0 = day 1 (grid.ts:118-121) — the walk reads `cells[day - 1]`.
  const cells = Array.from({ length: day }, (_, i) => cell(i + 1))
  cells[day - 1] = cell(day, overrides)
  return { group: GROUP, row: row(contractId, cells) }
}

/**
 * One contract's answer for one date. The SEGMENTS are what Ctrl+D fills (PD-673 R5) — a
 * fill that wrote seconds would record a day whose times nobody ever saw, and the day after
 * a fill has to render the same rows the suggestion named. `suggested_seconds` stays on the
 * wire because the read still carries it.
 */
function suggestion(contractId: string, seconds: { seconds: number } | null): SuggestedFillRow {
  return {
    segments: seconds === null ? null : [{ in_at: '2026-08-05T05:00:00.000Z', out_at: '2026-08-05T13:00:00.000Z', crosses_midnight: false }],
    reason: seconds === null ? 'rest_day' : null,
    employment_contract_id: contractId,
    person_id: GROUP.person_id,
    name_ar: GROUP.name_ar,
    suggested_seconds: seconds,
    suggested_hours: seconds === null ? null : String(seconds.seconds / 3600),
    kind: seconds === null ? 'راحة' : 'عمل',
    pattern_code: null,
    source: 'segment',
    record_id: null,
  }
}

/** What one suggested 8 h day fills as: the Amman clocks, no day-span flag. */
const FILL_08_16 = [{ in_at: '08:00', out_at: '16:00' }]

// ── the F2 SEGMENT editor's commit decision (PD-673 §14) ───────────────────

const EDITOR_BASE = { recordId: null, version: null, hours: null, contractId: 'C1', date: '2026-08-05' }

/** One typed period — the editor's unit of work. `key` is React's and never crosses the wire. */
function draft(key: string, inAt: string, outAt: string, extra: Partial<SegmentDraft> = {}): SegmentDraft {
  return { key, in_at: inAt, out_at: outAt, ends_next_day: false, starts_next_day: false, ...extra }
}

function input(overrides: Partial<SegmentWriteInput> = {}): SegmentWriteInput {
  return {
    editor: { ...EDITOR_BASE },
    drafts: [],
    original: [],
    hourOverride: '',
    adjustmentKind: 'discretion',
    reasonCodeId: 'RC1',
    note: null,
    ...overrides,
  }
}

describe('planSegmentWrite', () => {
  it('an unchanged segment list is a noop — the hours field alone never triggers a write', () => {
    const rows = [draft('a', '08:00', '16:00')]
    expect(planSegmentWrite(input({ drafts: rows, original: rows }))).toEqual({ kind: 'noop' })
  })

  it('a blank day with typed periods → POST /attendance/manual carrying `segments`, never `seconds`', () => {
    expect(planSegmentWrite(input({ drafts: [draft('a', '08:00', '16:00')] })))
      .toEqual({
        kind: 'create',
        body: {
          contract_id: 'C1',
          entry_date: '2026-08-05',
          segments: [{ in_at: '08:00', out_at: '16:00' }],
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: 'RC1',
          note: null,
        },
      })
  })

  it('a split shift sends both periods on the ONE day — the segment arm, not two writes', () => {
    const plan = planSegmentWrite(input({ drafts: [draft('a', '08:00', '12:00'), draft('b', '14:00', '18:00')] }))
    expect(plan.kind).toBe('create')
    if (plan.kind !== 'create') return
    expect(plan.body.segments).toEqual([
      { in_at: '08:00', out_at: '12:00' },
      { in_at: '14:00', out_at: '18:00' },
    ])
  })

  it('an EXISTING day with changed periods → PUT /attendance/{id}/segments, with the record’s version', () => {
    expect(planSegmentWrite(input({
      editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' },
      drafts: [draft('a', '09:00', '17:00')],
      original: [draft('a', '08:00', '16:00')],
      note: 'تصحيح',
    })))
      .toEqual({
        kind: 'replace',
        id: 'R1',
        body: {
          segments: [{ in_at: '09:00', out_at: '17:00' }],
          reason_code_id: 'RC1',
          note: 'تصحيح',
          expected_version: 3,
        },
      })
  })

  it('an hour-only change → R8’s adjustments endpoint, and it CARRIES no segments', () => {
    expect(planSegmentWrite(input({
      editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' },
      drafts: [draft('a', '08:00', '16:00')],
      original: [draft('a', '08:00', '16:00')],
      hourOverride: '9',
      adjustmentKind: 'discretion',
    })))
      .toEqual({
        kind: 'hours',
        id: 'R1',
        body: {
          kind: 'discretion',
          to_seconds: { seconds: 32400 },
          reason_code_id: 'RC1',
          note: null,
          override_id: null,
          expected_version: 3,
        },
      })
  })

  it('an hour change on a day with NO record is refused — the adjustments endpoint is by id', () => {
    expect(planSegmentWrite(input({ drafts: [draft('a', '08:00', '16:00')], hourOverride: '9' })))
      .toEqual({ kind: 'error', message: 'سجّل فترات اليوم أولاً — تعديل الساعات يحتاج سجلاً قائماً' })
  })

  it('an unparsable or out-of-range hour override is refused with the SHARED hours strings', () => {
    const base = { editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' } }
    expect(planSegmentWrite(input({ ...base, hourOverride: 'abc' }))).toEqual({ kind: 'error', message: HOURS_INVALID_AR })
    expect(planSegmentWrite(input({ ...base, hourOverride: '25' }))).toEqual({ kind: 'error', message: HOURS_RANGE_AR })
  })

  it('a segment change with an unknown version is refused (§2.15 — never defaulted)', () => {
    expect(planSegmentWrite(input({
      editor: { ...EDITOR_BASE, recordId: 'R1', version: null, hours: '8.0' },
      drafts: [draft('a', '09:00', '17:00')],
    })))
      .toEqual({ kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' })
  })

  it('a segment change with no reason is refused, and so is an hour change with no reason', () => {
    expect(planSegmentWrite(input({
      editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' },
      drafts: [draft('a', '09:00', '17:00')],
      reasonCodeId: '',
    })))
      .toEqual({ kind: 'error', message: 'اختر سبب تعديل الفترات' })
    expect(planSegmentWrite(input({
      editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' },
      hourOverride: '9',
      reasonCodeId: '',
    })))
      .toEqual({ kind: 'error', message: 'اختر سبب تعديل الساعات' })
  })

  it('a NEW day needs a reason, and is refused before the request is built', () => {
    expect(planSegmentWrite(input({ drafts: [draft('a', '08:00', '16:00')], reasonCodeId: '' })))
      .toEqual({ kind: 'error', message: 'اختر سبب إدخال الدوام' })
  })

  it('an ACCEPTED roster suggestion is the one act a reason is not asked for', () => {
    const plan = planSegmentWrite(input({
      drafts: [draft('a', '08:00', '16:00')],
      reasonCodeId: '',
      acceptedSuggestion: true,
    }))
    expect(plan.kind).toBe('create')
    if (plan.kind !== 'create') return
    expect(plan.body.accepted_suggestion).toBe(true)
    expect(plan.body.reason_code_id).toBeNull()
  })
})

// ── the refusals, and what the prefill recovers ────────────────────────────

describe('validateSegmentDrafts', () => {
  it('refuses a half-measured period — no half measure (PD-12)', () => {
    expect(validateSegmentDrafts([draft('a', '08:00', '')])).toBe('أدخل وقت الدخول والخروج معاً لكل فترة — لا نصف قياس')
  })

  it('refuses an empty list', () => {
    expect(validateSegmentDrafts([])).toBe('أضف فترة واحدة على الأقل — اليوم لا يُسجَّل بلا فترات')
  })

  it('equal clocks are refused UNTIL the 24 h flag says so (R1)', () => {
    expect(validateSegmentDrafts([draft('a', '08:00', '08:00')])).toBe(
      'وقت الخروج يجب أن يختلف عن وقت الدخول — أو تعليم «ينتهي في اليوم التالي» لوردية 24 ساعة',
    )
    expect(validateSegmentDrafts([draft('a', '08:00', '08:00', { ends_next_day: true })])).toBeNull()
  })

  it('the 24 h flag on UNEQUAL clocks is refused — the flag is 24 h by definition', () => {
    expect(validateSegmentDrafts([draft('a', '08:00', '16:00', { ends_next_day: true })])).toBe(
      '«ينتهي في اليوم التالي» تعني وردية 24 ساعة كاملة — يجب أن يتساوى وقتا الدخول والخروج',
    )
  })

  it('TOUCHING periods are legal — the half-open [) rule makes them neighbours (§15.1)', () => {
    expect(validateSegmentDrafts([draft('a', '08:00', '14:00'), draft('b', '14:00', '18:00')])).toBeNull()
  })

  it('OVERLAPPING periods are refused with a message the operator can act on', () => {
    expect(validateSegmentDrafts([draft('a', '08:00', '14:00'), draft('b', '13:00', '18:00')]))
      .toBe('فترتان من اليوم هذا متداخلتان — راجع أوقات الدخول والخروج')
  })

  it('the second half of a night shift does not collide with its first half (starts_next_day)', () => {
    expect(validateSegmentDrafts([draft('a', '22:00', '02:00'), draft('b', '03:00', '06:00', { starts_next_day: true })])).toBeNull()
  })
})

describe('segmentDraftsFromCell', () => {
  it('a blank day prefills to nothing — the page opens one blank row', () => {
    expect(segmentDraftsFromCell(cell(5))).toEqual([])
  })

  it('an ordinary day recovers the two Amman clocks, with no day-span flag', () => {
    const drafts = segmentDraftsFromCell(cell(5, {
      segments: [{
        pair_id: 'P1',
        in_at: new Date('2026-08-05T05:00:00.000Z').toISOString(),
        out_at: new Date('2026-08-05T13:00:00.000Z').toISOString(),
        origin: 'supervisor_typed',
        crosses_midnight: false,
      }],
    }))
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ in_at: '08:00', out_at: '16:00', ends_next_day: false, starts_next_day: false })
  })

  it('a 24 h day recovers the flag from equal clocks + crosses_midnight', () => {
    const drafts = segmentDraftsFromCell(cell(5, {
      segments: [{
        pair_id: 'P1',
        in_at: new Date('2026-08-05T05:00:00.000Z').toISOString(),
        out_at: new Date('2026-08-06T05:00:00.000Z').toISOString(),
        origin: 'supervisor_typed',
        crosses_midnight: true,
      }],
    }))
    expect(drafts[0]).toMatchObject({ in_at: '08:00', out_at: '08:00', ends_next_day: true })
  })

  it('a split shift prefills TWO rows — the editor opens on what the day actually holds', () => {
    const drafts = segmentDraftsFromCell(cell(5, {
      segments: [
        { pair_id: 'P1', in_at: '2026-08-05T05:00:00.000Z', out_at: '2026-08-05T09:00:00.000Z', origin: 'device', crosses_midnight: false },
        { pair_id: 'P2', in_at: '2026-08-05T11:00:00.000Z', out_at: '2026-08-05T15:00:00.000Z', origin: 'device', crosses_midnight: false },
      ],
    }))
    expect(drafts).toHaveLength(2)
    expect(drafts.map((d) => [d.in_at, d.out_at])).toEqual([['08:00', '12:00'], ['14:00', '18:00']])
  })
})

describe('the origin vocabulary', () => {
  it('an accepted roster suggestion is NOT a device punch (D2)', () => {
    expect(SEGMENT_ORIGIN_AR.roster_suggestion_accepted).toBe('مقترح من الروستر — اعتمده المشرف')
    expect(Object.values(SEGMENT_ORIGIN_AR)).not.toContain('correction')
  })

  it('every enum key has a wording, and no wording is an enum key', () => {
    for (const key of SEGMENT_ORIGINS) expect(SEGMENT_ORIGIN_AR[key]).toBeTruthy()
    for (const [key, arabic] of Object.entries(SEGMENT_ORIGIN_AR)) expect(arabic).not.toBe(key)
  })
})

describe('the no-suggestion vocabulary', () => {
  it('every closed-list reason has wording, and no wording is a key', () => {
    for (const key of SUGGESTED_SEGMENT_NULL_REASONS) expect(SUGGEST_NULL_REASON_AR[key]).toBeTruthy()
    for (const [key, arabic] of Object.entries(SUGGEST_NULL_REASON_AR)) expect(arabic).not.toBe(key)
  })
})

// ── the clipboard block parser ─────────────────────────────────────────────

describe('parsePasteBlock', () => {
  it('splits one line on tabs', () => {
    expect(parsePasteBlock('9\t8\t7')).toEqual([['9', '8', '7']])
  })

  it('normalises CRLF and strips the trailing empty line', () => {
    expect(parsePasteBlock('9\r\n8\r\n')).toEqual([['9'], ['8']])
  })

  it('strips ALL trailing empty lines, never just one', () => {
    expect(parsePasteBlock('8\n\n\n')).toEqual([['8']])
  })

  it('keeps exactly one cell when everything is empty — the block is never empty', () => {
    expect(parsePasteBlock('')).toEqual([['']])
  })

  it('splits rows on newlines and cells on tabs', () => {
    expect(parsePasteBlock('a\tb\nc')).toEqual([['a', 'b'], ['c']])
  })
})

// ── Ctrl+D's suggested fill-down ───────────────────────────────────────────

describe('planSuggestedFill', () => {
  const DAY = 5

  it('fills every suggested, unrecorded, unlocked row from startIdx downward — in row order', () => {
    const rows = [
      entry('C1', DAY),
      entry('C2', DAY),
      entry('C3', DAY),
    ]
    const suggestions = new Map([
      ['C1', suggestion('C1', { seconds: 28800 })],
      ['C2', suggestion('C2', { seconds: 27000 })],
      ['C3', suggestion('C3', { seconds: 32400 })],
    ])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set())).toEqual({
      fills: [
        { contractId: 'C1', date: '2026-08-05', segments: FILL_08_16 },
        { contractId: 'C2', date: '2026-08-05', segments: FILL_08_16 },
        { contractId: 'C3', date: '2026-08-05', segments: FILL_08_16 },
      ],
      skipped: 0,
    })
  })

  it('rows before startIdx are not visited — not even counted as skipped', () => {
    const rows = [entry('C1', DAY), entry('C2', DAY)]
    const suggestions = new Map([
      ['C1', suggestion('C1', { seconds: 28800 })],
      ['C2', suggestion('C2', { seconds: 28800 })],
    ])
    expect(planSuggestedFill(rows, 1, DAY, suggestions, new Set())).toEqual({
      fills: [{ contractId: 'C2', date: '2026-08-05', segments: FILL_08_16 }],
      skipped: 0,
    })
  })

  it('skips an EXEMPT day — there is nothing to fill on a day that is not fingerprinted (PD-673 §14)', () => {
    const rows = [entry('C1', DAY, { contract_exempt: true })]
    const suggestions = new Map([['C1', suggestion('C1', { seconds: 28800 })]])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set())).toEqual({ fills: [], skipped: 1 })
  })

  it('skips a cell that already holds a record', () => {
    const rows = [entry('C1', DAY, { record_id: 'R1', version: 1, hours: '8.0' })]
    const suggestions = new Map([['C1', suggestion('C1', { seconds: 28800 })]])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set())).toEqual({ fills: [], skipped: 1 })
  })

  it('skips a locked cell', () => {
    const rows = [entry('C1', DAY, { locked: true })]
    const suggestions = new Map([['C1', suggestion('C1', { seconds: 28800 })]])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set())).toEqual({ fills: [], skipped: 1 })
  })

  it('skips a locked DAY column (DS-59’s second lock)', () => {
    const rows = [entry('C1', DAY)]
    const suggestions = new Map([['C1', suggestion('C1', { seconds: 28800 })]])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set([DAY]))).toEqual({ fills: [], skipped: 1 })
  })

  it('skips a contract the server omitted', () => {
    const rows = [entry('C1', DAY)]
    expect(planSuggestedFill(rows, 0, DAY, new Map(), new Set())).toEqual({ fills: [], skipped: 1 })
  })

  it('skips a null suggestion — a rest day IS an answer, and its reason is what the page shows', () => {
    const rows = [entry('C1', DAY)]
    const suggestions = new Map([['C1', suggestion('C1', null)]])
    expect(planSuggestedFill(rows, 0, DAY, suggestions, new Set())).toEqual({ fills: [], skipped: 1 })
  })
})

// ── moveFocus's clamping ───────────────────────────────────────────────────

describe('nextCellKey', () => {
  const ROWS = [entry('C1', 1), entry('C2', 1), entry('C3', 1)]
  const DIM = 31

  it('clamps «up» at row 0 — the focus stays on the first row', () => {
    expect(nextCellKey(ROWS, DIM, 'C1', 5, 'up')).toEqual({ key: 'C1:5', contractId: 'C1' })
  })

  it('clamps «down» at the last row', () => {
    expect(nextCellKey(ROWS, DIM, 'C3', 5, 'down')).toEqual({ key: 'C3:5', contractId: 'C3' })
  })

  it('clamps «left» at day 1', () => {
    expect(nextCellKey(ROWS, DIM, 'C2', 1, 'left')).toEqual({ key: 'C2:1', contractId: 'C2' })
  })

  it('clamps «right» at daysInMonth', () => {
    expect(nextCellKey(ROWS, DIM, 'C2', 31, 'right')).toEqual({ key: 'C2:31', contractId: 'C2' })
  })

  it('moves freely inside the bounds — down a row, right a day', () => {
    expect(nextCellKey(ROWS, DIM, 'C1', 5, 'down')).toEqual({ key: 'C2:5', contractId: 'C2' })
    expect(nextCellKey(ROWS, DIM, 'C2', 5, 'right')).toEqual({ key: 'C2:6', contractId: 'C2' })
  })

  it('returns null for a contract that is not on screen', () => {
    expect(nextCellKey(ROWS, DIM, 'NOPE', 5, 'down')).toBeNull()
  })
})

// ── the fill's toast ───────────────────────────────────────────────────────

describe('fillToast', () => {
  it('reports fills and skips', () => {
    expect(fillToast(2, 3, 0, null)).toBe('عُبِّئت 2 خلية · تخطّي 3')
  })

  it('reports refusals with the first refusal’s message — never as «لا يوجد اقتراح»', () => {
    expect(fillToast(1, 2, 2, 'الفترة مقفلة')).toBe('عُبِّئت 1 خلية · تخطّي 2 · مرفوض 2 — الفترة مقفلة')
  })

  it('says so when nothing was fillable', () => {
    expect(fillToast(0, 5, 0, null)).toBe('لا يوجد اقتراح قابل للتعبئة في هذا العمود من الصف الحالي فما دون')
  })

  it('answers WHY when the server explained itself — a rest day is not «no suggestion»', () => {
    expect(fillToast(0, 1, 0, null, SUGGEST_NULL_REASON_AR.rest_day)).toBe('لا يوجد اقتراح — يوم راحة في الجدول')
  })

  it('never renders the closed-list key — the wording is the operator’s', () => {
    expect(fillToast(0, 1, 0, null, SUGGEST_NULL_REASON_AR.rest_day)).not.toContain('rest_day')
  })
})
