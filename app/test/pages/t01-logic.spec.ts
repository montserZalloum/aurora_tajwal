import { describe, expect, it } from 'vitest'
import type { GridCell, GridContractRow, GridPersonGroup, GridTotals, SuggestedFillRow } from '@tajwal/contracts'
import { HOURS_INVALID_AR, HOURS_RANGE_AR } from '../../src/pages/attendance/hours-draft'
import {
  fillToast,
  nextCellKey,
  parsePasteBlock,
  planEditorWrite,
  planSuggestedFill,
  type EditorWriteInput,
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
  has_open_evidence: false, contract_exempt: false,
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

function suggestion(contractId: string, seconds: { seconds: number } | null): SuggestedFillRow {
  return {
    segments: null,
    reason: null,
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

// ── the F2 editor's commit decision ────────────────────────────────────────

const EDITOR_BASE = { recordId: null, version: null, hours: null, contractId: 'C1', date: '2026-08-05' }

function input(overrides: Partial<EditorWriteInput> = {}): EditorWriteInput {
  return {
    mode: 'hours',
    editor: { ...EDITOR_BASE },
    draftHours: '',
    draftIn: '',
    draftOut: '',
    draftKind: 'correction',
    reasonCodeId: 'RC1',
    note: null,
    ...overrides,
  }
}

describe('planEditorWrite', () => {
  it('unchanged text is a noop — a string compare against the cell’s own text, no parsing', () => {
    expect(planEditorWrite(input({ editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' }, draftHours: '8.0' })))
      .toEqual({ kind: 'noop' })
  })

  it('blank on blank is the same noop (INV-7: blank ≠ 0, nothing to write)', () => {
    expect(planEditorWrite(input({ draftHours: '' }))).toEqual({ kind: 'noop' })
    expect(planEditorWrite(input({ draftHours: '   ' }))).toEqual({ kind: 'noop' })
  })

  it('blank on an EXISTING record is refused — PRD-INV-7', () => {
    expect(planEditorWrite(input({ editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' }, draftHours: '' })))
      .toEqual({ kind: 'error', message: 'سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)' })
  })

  it('unparsable hours is refused with the shared invalid-hours string', () => {
    expect(planEditorWrite(input({ draftHours: 'abc' })))
      .toEqual({ kind: 'error', message: HOURS_INVALID_AR })
  })

  it('out-of-range hours is refused with the shared range string', () => {
    expect(planEditorWrite(input({ draftHours: '25' })))
      .toEqual({ kind: 'error', message: HOURS_RANGE_AR })
  })

  it('an adjust with an unknown version is refused (§2.15 — never defaulted)', () => {
    expect(planEditorWrite(input({ editor: { ...EDITOR_BASE, recordId: 'R1', version: null, hours: '8.0' }, draftHours: '9' })))
      .toEqual({ kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' })
  })

  it('an adjust with no reason is refused (§5.8 binds the adjustment)', () => {
    expect(planEditorWrite(input({ editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' }, draftHours: '9', reasonCodeId: '' })))
      .toEqual({ kind: 'error', message: 'اختر رمز السبب' })
  })

  it('hours on an existing record → the adjust payload, field for field', () => {
    expect(planEditorWrite(input({ editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' }, draftHours: '9', note: 'تصحيح' })))
      .toEqual({
        kind: 'adjust',
        id: 'R1',
        body: {
          kind: 'correction',
          to_seconds: { seconds: 32400 },
          reason_code_id: 'RC1',
          note: 'تصحيح',
          override_id: null,
          expected_version: 3,
        },
      })
  })

  it('hours on a blank cell → the manual payload, field for field (reason nullable)', () => {
    expect(planEditorWrite(input({ draftHours: '9' })))
      .toEqual({
        kind: 'manual',
        body: {
          contract_id: 'C1',
          entry_date: '2026-08-05',
          seconds: { seconds: 32400 },
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: 'RC1',
          note: null,
        },
      })
    // An unloaded catalogue does not block a NEW record — `reason_code_id` is nullable there.
    expect(planEditorWrite(input({ draftHours: '9', reasonCodeId: '' })))
      .toEqual({
        kind: 'manual',
        body: {
          contract_id: 'C1',
          entry_date: '2026-08-05',
          seconds: { seconds: 32400 },
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: null,
          note: null,
        },
      })
  })

  it('from–to on an existing record → the adjust payload, field for field', () => {
    expect(planEditorWrite(input({
      mode: 'fromto',
      editor: { ...EDITOR_BASE, recordId: 'R1', version: 3, hours: '8.0' },
      draftIn: '06:00',
      draftOut: '14:00',
    })))
      .toEqual({
        kind: 'adjust',
        id: 'R1',
        body: {
          kind: 'correction',
          in_at: '06:00',
          out_at: '14:00',
          reason_code_id: 'RC1',
          note: null,
          override_id: null,
          expected_version: 3,
        },
      })
  })

  it('from–to on a blank cell → the manual payload, field for field', () => {
    expect(planEditorWrite(input({ mode: 'fromto', draftIn: '06:00', draftOut: '14:00' })))
      .toEqual({
        kind: 'manual',
        body: {
          contract_id: 'C1',
          entry_date: '2026-08-05',
          in_at: '06:00',
          out_at: '14:00',
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: 'RC1',
          note: null,
        },
      })
  })

  it('from–to with one side missing is refused — PD-12 has no half-measure', () => {
    expect(planEditorWrite(input({ mode: 'fromto', draftIn: '06:00', draftOut: '' })))
      .toEqual({ kind: 'error', message: 'أدخل وقتي الدخول والخروج معاً — لا نصف قياس (PD-12)' })
    expect(planEditorWrite(input({ mode: 'fromto', draftIn: '', draftOut: '14:00' })))
      .toEqual({ kind: 'error', message: 'أدخل وقتي الدخول والخروج معاً — لا نصف قياس (PD-12)' })
  })

  it('from–to with equal times is refused', () => {
    expect(planEditorWrite(input({ mode: 'fromto', draftIn: '06:00', draftOut: '06:00' })))
      .toEqual({ kind: 'error', message: 'وقت الخروج يجب أن يختلف عن وقت الدخول' })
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
        { contractId: 'C1', date: '2026-08-05', seconds: { seconds: 28800 } },
        { contractId: 'C2', date: '2026-08-05', seconds: { seconds: 27000 } },
        { contractId: 'C3', date: '2026-08-05', seconds: { seconds: 32400 } },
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
      fills: [{ contractId: 'C2', date: '2026-08-05', seconds: { seconds: 28800 } }],
      skipped: 0,
    })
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

  it('skips a null suggestion — a rest day IS an answer', () => {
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
})
