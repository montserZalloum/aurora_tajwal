import { describe, expect, it } from 'vitest'
import { RESOLUTION_REF_FIELD, type ReviewQueueItemDetail } from '@tajwal/contracts'
import {
  admissibleFromDetails,
  defaultDeferUntil,
  evidenceText,
  remainingHours,
  resolveAction,
} from '../../src/pages/attendance/T07/logic'

/**
 * T-7's pure seam (`app/src/pages/attendance/T07/logic.ts`), no DOM: the resolve
 * click's three-way dispatch, the «متبقٍ N س» clock delta, the 422 admissible-list
 * extraction, and the defer modal's «حتى» default. The fixture copies the shape of
 * `t07.spec.tsx`'s `queueRow` (every field of `ReviewQueueItemRow`) plus the detail
 * round-trip's two fields.
 */

// ── fixture — one full detail row, defaulted (t07.spec.tsx's shape) ──────────

function queueDetail(overrides: Partial<ReviewQueueItemDetail> = {}): ReviewQueueItemDetail {
  return {
    id: 'RQ-UP-1',
    kind: 'unpaired_punch',
    legal_entity_id: 'TAJWAL',
    severity: 'high',
    subject_ref: { punch_event_id: 'EVT-RQ-UP-1' },
    subject_key: 'KEY-RQ-UP-1',
    evidence: { device_serial: 'JPMC-DEV-01', punched_at: '2026-08-18T06:03:00+03:00', note: 'دخول 06:03 بلا خروج مقابل' },
    candidates: null,
    site_id: 'JPMC',
    site_name_ar: 'منجم الفوسفات',
    department_id: 'DEPT-0',
    department_name_ar: 'الإنتاج',
    person_id: 'PERSON-1021',
    person_name_ar: 'أحمد الرياحي',
    job_no: '1021',
    import_batch_id: 'IMP-2026-0812',
    detected_at: '2026-08-18T06:10:00+03:00',
    aged_since: '2026-08-18T06:10:00+03:00',
    age: { seconds: 90000 },
    escalates_to_role_id: 'ROLE-ENG',
    escalates_to_role_name_ar: 'مهندس القسم',
    escalated_at: null,
    overdue: false,
    blocks_close: false,
    queue_sla_rule_id: 'RULE-QSLA-1',
    status: 'open',
    assigned_to: null,
    assigned_to_name_ar: null,
    assigned_at: null,
    due_at: '2099-01-01T06:10:00+02:00',
    deferred_until: null,
    defer_reason_code_id: null,
    defer_note: null,
    resolution_kind: null,
    resolution_ref: null,
    resolution_note: null,
    resolved_by: null,
    resolved_by_name_ar: null,
    resolved_at: null,
    reason_code_id: null,
    created_at: '2026-08-18T06:10:00+03:00',
    updated_at: '2026-08-18T06:10:00+03:00',
    admissible_resolutions: ['paired', 'discarded', 'candidate_chosen'],
    resolution_ref_field: RESOLUTION_REF_FIELD,
    ...overrides,
  }
}

// ── resolveAction ────────────────────────────────────────────────────────────

describe('resolveAction', () => {
  it('a judgement (null ref field) resolves outright with a null ref', () => {
    expect(resolveAction(queueDetail(), 'discarded', undefined))
      .toEqual({ kind: 'post', ref: null })
  })

  it('a priced pick without a chosen candidate is refused — the must-pick guard', () => {
    expect(resolveAction(queueDetail(), 'candidate_chosen', undefined))
      .toEqual({ kind: 'need-choice', message: 'اختر أحد الاحتسابين المُسعّرين أولاً' })
  })

  it('a priced pick posts the chosen candidate key', () => {
    expect(resolveAction(queueDetail(), 'candidate_chosen', 'cand-a'))
      .toEqual({ kind: 'post', ref: { candidate_key: 'cand-a' } })
  })

  it('any other ref field opens the inline form for its one required key', () => {
    expect(resolveAction(queueDetail(), 'paired', undefined))
      .toEqual({ kind: 'ask-ref', field: 'punch_pair_id' })
  })
})

// ── remainingHours ───────────────────────────────────────────────────────────

describe('remainingHours', () => {
  const NOW = Date.parse('2026-08-18T06:00:00.000Z')

  it('floors the window to whole hours — 90 minutes ahead is 1', () => {
    expect(remainingHours(new Date(NOW + 90 * 60_000).toISOString(), NOW)).toBe(1)
  })

  it('clamps a past due_at to 0', () => {
    expect(remainingHours(new Date(NOW - 60_000).toISOString(), NOW)).toBe(0)
  })

  it('exactly 6 hours ahead is 6 — the amber/emerald boundary lands on emerald', () => {
    expect(remainingHours(new Date(NOW + 6 * 3_600_000).toISOString(), NOW)).toBe(6)
  })
})

// ── admissibleFromDetails ────────────────────────────────────────────────────

describe('admissibleFromDetails', () => {
  it('filters a mixed-type admissible array to strings', () => {
    expect(admissibleFromDetails({ admissible: ['paired', 3, null, 'discarded'] }))
      .toEqual(['paired', 'discarded'])
  })

  it('a details object without admissible is an empty list', () => {
    expect(admissibleFromDetails({})).toEqual([])
  })

  it('missing details (undefined / null) is an empty list', () => {
    expect(admissibleFromDetails(undefined)).toEqual([])
    expect(admissibleFromDetails(null)).toEqual([])
  })
})

// ── defaultDeferUntil / evidenceText ─────────────────────────────────────────

describe('defaultDeferUntil', () => {
  it('is tomorrow at the same Amman clock time, in the business datetime-local shape', () => {
    // 11:30Z is 14:30 in Asia/Amman; using an instant keeps the pin host-timezone-independent.
    const now = Date.parse('2026-08-18T11:30:00Z')
    expect(defaultDeferUntil(now)).toBe('2026-08-19T14:30')
  })
})

describe('evidenceText', () => {
  it('renders detector evidence verbatim, never parsed', () => {
    expect(evidenceText(null)).toBe('—')
    expect(evidenceText(undefined)).toBe('—')
    expect(evidenceText('دخول 06:03 بلا خروج مقابل')).toBe('دخول 06:03 بلا خروج مقابل')
    expect(evidenceText(42)).toBe('42')
    expect(evidenceText({ a: 1 })).toBe('{"a":1}')
  })
})
