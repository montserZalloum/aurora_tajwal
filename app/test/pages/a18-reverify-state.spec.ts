import { describe, expect, it } from 'vitest'
import type { ExternalRepRow } from '@tajwal/contracts'
import { reverifyState } from '../../src/pages/admin/A18/reverify-state'

/**
 * Unit pin for `reverifyState`, the single seam the A-18 reps tab reads its
 * "0..7 days to due" rule through (due-soon KPI, reverify column, row tone).
 * `days_to_due` is the SERVER's whole-day count in Asia/Amman — the function only
 * buckets it, in the order the column checks: closed account, no clock yet, then
 * overdue / soon / ok. Fixture shape copied from `a18.spec.tsx`'s rows (not imported).
 */

const activeRep: ExternalRepRow = {
  user_account_id: '01USER0000000000000000102',
  client_id: '01CLIENT00000000000000001',
  client_name_ar: 'سمنترا',
  login: 'r.momani',
  display_name: 'رشا المومني',
  status: 'active',
  contact_email: 'r.momani@cementra.jo',
  sponsor_contact: 'م. سائدة الحوراني — مديرة الموقع، سمنترا',
  verified_at: '2026-06-09T12:00:00.000Z',
  reverify_due_at: '2026-09-07T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: 4,
  invited_by: '01USER0000000000000000001',
  invited_at: '2026-05-28T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: null,
  offboarded_reason: null,
}

const cases: Array<[string, ExternalRepRow, ReturnType<typeof reverifyState>]> = [
  [
    'deactivated rep → closed (off the clock entirely)',
    { ...activeRep, status: 'deactivated', offboarded_at: '2026-03-01T12:00:00.000Z' },
    'closed',
  ],
  [
    'active rep with null due → no-clock (invitation not accepted yet)',
    { ...activeRep, reverify_due_at: null, days_to_due: null },
    'no-clock',
  ],
  [
    'days_to_due -1 → overdue',
    { ...activeRep, days_to_due: -1 },
    'overdue',
  ],
  ['days_to_due 0 → soon', { ...activeRep, days_to_due: 0 }, 'soon'],
  ['days_to_due 7 → soon (window is inclusive)', { ...activeRep, days_to_due: 7 }, 'soon'],
  ['days_to_due 8 → ok', { ...activeRep, days_to_due: 8 }, 'ok'],
]

describe('reverifyState', () => {
  it.each(cases)('%s', (_label, rep, expected) => {
    expect(reverifyState(rep)).toBe(expected)
  })
})
