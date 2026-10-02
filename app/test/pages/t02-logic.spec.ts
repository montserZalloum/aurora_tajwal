import { describe, expect, it } from 'vitest'
import type { GridCell, SuggestedFillRow } from '@tajwal/contracts'
import { HOURS_INVALID_AR, HOURS_RANGE_AR } from '../../src/pages/attendance/hours-draft'
import { decideCommit, isDayChange, prefillDrafts } from '../../src/pages/attendance/T02/logic'

/**
 * T-2's pure seam (`app/src/pages/attendance/T02/logic.ts`), no DOM: the inline
 * commit's decision tree, the day-key reset rule, and the suggestion prefill loop.
 * The fixtures copy the shape of `t02.spec.tsx`'s `gridFromSeed` cells and suggest
 * rows; the Arabic refusals are asserted through `hours-draft`'s named exports, as
 * the page shows them.
 */

// ── fixtures — the shapes t02.spec.tsx serves, one row of each, defaulted ─────

const CONTRACT_ID = 'CON-1021'

/** A `GridCell` (grid.ts:122-243) for day 18 of آب 2026 — blank and unlocked by default. */
function gridCell(overrides: Partial<GridCell> = {}): GridCell {
  return {
    segments: [],
    segment_count: 0,
    has_open_evidence: false,
  contract_exempt: false,
    day: 18,
    date: '2026-08-18',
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
    ...overrides,
  }
}

/** A `SuggestedFillRow` (grid.ts:629-660) — 10.75 h on a شفت-أ segment day. */
function suggestion(overrides: Partial<SuggestedFillRow> = {}): SuggestedFillRow {
  return {
    segments: null,
    reason: null,
    employment_contract_id: CONTRACT_ID,
    person_id: 'PERSON-1021',
    name_ar: 'أحمد الرياحي',
    suggested_seconds: { seconds: 38_700 },
    suggested_hours: '10.75',
    kind: 'عمل',
    pattern_code: 'شفت-أ',
    source: 'segment',
    record_id: null,
    ...overrides,
  }
}

// ── decideCommit ─────────────────────────────────────────────────────────────

describe('decideCommit', () => {
  it('commits nothing when the day has no cell', () => {
    expect(decideCommit({
      cell: undefined, text: '8', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'noop' })
  })

  it('commits nothing for a locked cell', () => {
    expect(decideCommit({
      cell: gridCell({ locked: true }), text: '8', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'noop' })
  })

  it('commits nothing on a blur without a touched visit — PD-288\'s dirty check', () => {
    expect(decideCommit({
      cell: gridCell(), text: '8', viaEnter: false, visitTouched: false,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'noop' })
  })

  it('always evaluates on Enter, touched visit or not', () => {
    const decision = decideCommit({
      cell: gridCell(), text: '8', viaEnter: true, visitTouched: false,
      suggestion: undefined, contractId: CONTRACT_ID,
    })
    expect(decision.kind).toBe('write')
  })

  it('commits nothing when a record\'s text is unchanged from the cell\'s own', () => {
    expect(decideCommit({
      cell: gridCell({ record_id: 'REC-1', version: 1, hours: '8.0' }), text: '8.0',
      viaEnter: true, visitTouched: true, suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'noop' })
  })

  it('refuses to blank a record — blank ≠ صفر (PRD-INV-7)', () => {
    expect(decideCommit({
      cell: gridCell({ record_id: 'REC-1', version: 1, hours: '8.0' }), text: '',
      viaEnter: true, visitTouched: true, suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'refuse', message: 'سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)' })
  })

  it('routes a record\'s changed text to the editor', () => {
    expect(decideCommit({
      cell: gridCell({ record_id: 'REC-1', version: 1, hours: '8.0' }), text: '9',
      viaEnter: true, visitTouched: true, suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'open-editor', text: '9' })
  })

  it('commits nothing for blank on a blank cell — INV-7\'s no-op', () => {
    expect(decideCommit({
      cell: gridCell(), text: '', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'noop' })
  })

  it('accepts the suggestion when the text matches it — the suggestion\'s own seconds are written', () => {
    expect(decideCommit({
      cell: gridCell(), text: '10.75', viaEnter: true, visitTouched: true,
      suggestion: suggestion(), contractId: CONTRACT_ID,
    })).toEqual({
      kind: 'write',
      accepted: true,
      body: {
        contract_id: CONTRACT_ID,
        entry_date: '2026-08-18',
        seconds: { seconds: 38_700 },
        accepted_suggestion: true,
        suggested_seconds: { seconds: 38_700 },
        reason_code_id: null,
        note: null,
      },
    })
  })

  it('writes a typed value with accepted_suggestion: false, still carrying the shown suggestion', () => {
    expect(decideCommit({
      cell: gridCell(), text: '8', viaEnter: true, visitTouched: true,
      suggestion: suggestion(), contractId: CONTRACT_ID,
    })).toEqual({
      kind: 'write',
      accepted: false,
      body: {
        contract_id: CONTRACT_ID,
        entry_date: '2026-08-18',
        seconds: { seconds: 28_800 },
        accepted_suggestion: false,
        suggested_seconds: { seconds: 38_700 },
        reason_code_id: null,
        note: null,
      },
    })
  })

  it('writes a typed value with suggested_seconds: null when no suggestion was shown', () => {
    const decision = decideCommit({
      cell: gridCell(), text: '8', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })
    expect(decision).toEqual({
      kind: 'write',
      accepted: false,
      body: {
        contract_id: CONTRACT_ID,
        entry_date: '2026-08-18',
        seconds: { seconds: 28_800 },
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: null,
        note: null,
      },
    })
  })

  it('refuses unparsable text with the invalid-hours string', () => {
    expect(decideCommit({
      cell: gridCell(), text: 'abc', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'refuse', message: HOURS_INVALID_AR })
  })

  it('refuses 25 hours with the range string', () => {
    expect(decideCommit({
      cell: gridCell(), text: '25', viaEnter: true, visitTouched: true,
      suggestion: undefined, contractId: CONTRACT_ID,
    })).toEqual({ kind: 'refuse', message: HOURS_RANGE_AR })
  })

  it('range-checks an accepted suggestion\'s own seconds too — the parser never saw them', () => {
    expect(decideCommit({
      cell: gridCell(), text: '25.0', viaEnter: true, visitTouched: true,
      suggestion: suggestion({ suggested_hours: '25.0', suggested_seconds: { seconds: 90_000 } }),
      contractId: CONTRACT_ID,
    })).toEqual({ kind: 'refuse', message: HOURS_RANGE_AR })
  })
})

// ── isDayChange ──────────────────────────────────────────────────────────────

describe('isDayChange', () => {
  it('mount (prev null) is not a change', () => {
    expect(isDayChange(null, 'dep1|2026-08-01')).toBe(false)
  })

  it('the first department landing on the same day (\'\' → id) is not a change', () => {
    expect(isDayChange('|2026-08-01', 'dep1|2026-08-01')).toBe(false)
  })

  it('a new date is a change', () => {
    expect(isDayChange('dep1|2026-08-01', 'dep1|2026-08-02')).toBe(true)
  })

  it('the same key is not a change', () => {
    expect(isDayChange('dep1|2026-08-01', 'dep1|2026-08-01')).toBe(false)
  })
})

// ── prefillDrafts ────────────────────────────────────────────────────────────

describe('prefillDrafts', () => {
  const cells = new Map<string, GridCell | undefined>([
    ['C-BLANK', gridCell()],
    ['C-RECORD', gridCell({ record_id: 'REC-1', version: 1, hours: '8.0' })],
    ['C-LOCKED', gridCell({ locked: true })],
    ['C-NULL', gridCell()], // its suggestion below is the null answer (a rest day)
    ['C-DRAFTED', gridCell()], // draftable — skipped only because prev already holds it
    // 'C-MISSING' deliberately absent — the row has no cell for the day.
  ])
  const cellOf = (contractId: string) => cells.get(contractId)
  const suggestions = new Map<string, SuggestedFillRow>([
    ['C-BLANK', suggestion({ employment_contract_id: 'C-BLANK' })],
    ['C-DRAFTED', suggestion({ employment_contract_id: 'C-DRAFTED' })],
    ['C-MISSING', suggestion({ employment_contract_id: 'C-MISSING' })],
    ['C-RECORD', suggestion({ employment_contract_id: 'C-RECORD' })],
    ['C-LOCKED', suggestion({ employment_contract_id: 'C-LOCKED' })],
    ['C-NULL', suggestion({ employment_contract_id: 'C-NULL', suggested_seconds: null, suggested_hours: null, kind: 'راحة' })],
  ])

  it('skips the drafted, the cell-less, the recorded, the locked and the null suggestion; fills the rest', () => {
    const prev = { 'C-DRAFTED': '7' } // a supervisor's edit outranks a re-fill
    const next = prefillDrafts(prev, suggestions, cellOf)
    expect(next).toEqual({ 'C-DRAFTED': '7', 'C-BLANK': '10.75' })
  })

  it('does not mutate prev — the effect writes a fresh copy', () => {
    const prev: Record<string, string> = {}
    const next = prefillDrafts(prev, suggestions, cellOf)
    expect(prev).toEqual({})
    expect(next).not.toBe(prev)
  })
})
