import type { SliceRosterDay, SuggestedSegment } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  ROSTER_VERSION_HASH_VERSION,
  rosterHashVersion,
  rosterVersionHashFor,
  sliceHashIsCurrent,
} from '../../../src/surfaces/sync/sync-support.js'

/**
 * PD-306's `roster_version_hash` as a VERSIONED RULE (PD-673 R1, which amends PD-306: «the
 * slice hash covers segments»). No database, no HTTP, no app — the rule is a pure function
 * over the rows, and this file is where its input list is pinned, because the input list IS
 * the decision.
 *
 * ## Why a unit spec and not three more gate cases
 *
 * `reference-slice.spec.ts` already pins the hash's two big properties against real data: the
 * same roster cut twice agrees, and a roster that MOVED does not. Neither can reach the part
 * R11 changed, and the reason is a fixture limitation rather than a testing choice — moving a
 * roster's WINDOW while holding its total at eight hours needs two shift types of the same
 * nominal length, and `seedShiftTypesFixture` seeds one per length. Without this file the
 * segment column could be deleted from the tuple and the suite would still be green, which is
 * the false green `sync-conflict-never-lww.spec.ts` is about in a different key.
 *
 * ## THE PROPERTY THAT MATTERS, in one sentence
 *
 * A suggestion that moved is a change EVEN WHEN THE TOTAL DID NOT. `08:00–16:00` becoming
 * `10:00–18:00` is the same eight hours and a completely different statement about when the
 * man was there, and version 1 could not see it because the seconds were all it hashed.
 */
const DAY = '2026-07-08'

function segment(inAt: string, outAt: string): SuggestedSegment {
  return { in_at: inAt, out_at: outAt, crosses_midnight: false }
}

function row(over: Partial<SliceRosterDay> = {}): SliceRosterDay {
  return {
    employment_contract_id: 'EC-1',
    person_id: 'P-1',
    name_ar: 'عامل',
    suggested_seconds: { seconds: 28_800 },
    suggested_hours: '8.0',
    kind: 'عمل',
    pattern_code: 'P1',
    pattern_name_ar: 'وردية',
    source: 'segment',
    record_id: null,
    date: DAY,
    version: null,
    suggested_segments: [segment('08:00', '16:00')],
    contract_exempt: false,
    ...over,
  }
}

describe('rosterVersionHashFor — PD-306 as amended by PD-673 R1', () => {
  it('is a function of the ROWS, never of their order: the same roster in another order hashes the same', () => {
    const a = row()
    const b = row({ employment_contract_id: 'EC-2', person_id: 'P-2', name_ar: 'آخر' })
    expect(rosterVersionHashFor([a, b])).toBe(rosterVersionHashFor([b, a]))
  })

  it('changes when the SUGGESTED SEGMENTS move while the total stands — the change R1 exists to see', () => {
    const early = rosterVersionHashFor([row({ suggested_segments: [segment('08:00', '16:00')] })])
    const late = rosterVersionHashFor([row({ suggested_segments: [segment('10:00', '18:00')] })])
    expect(
      early,
      'version 1 hashed suggested_seconds and could not see this: same 8 h, different clocks',
    ).not.toBe(late)
  })

  it('changes when a day GAINS segments and when it LOSES them, and a null is not an empty list', () => {
    const offered = rosterVersionHashFor([row({ suggested_segments: [segment('08:00', '16:00')] })])
    const refused = rosterVersionHashFor([row({ suggested_segments: null })])
    const empty = rosterVersionHashFor([row({ suggested_segments: [] })])
    expect(offered).not.toBe(refused)
    expect(
      refused,
      '«the roster names no clocks» and «the roster named zero clocks» are different answers, ' +
        'and a hash that cannot tell them apart cannot be evidence of either',
    ).not.toBe(empty)
  })

  it('changes when a split shift becomes a single segment — same hours, different structure', () => {
    const split = rosterVersionHashFor([
      row({ suggested_segments: [segment('08:00', '12:00'), segment('14:00', '18:00')] }),
    ])
    const whole = rosterVersionHashFor([row({ suggested_segments: [segment('08:00', '18:00')] })])
    expect(split).not.toBe(whole)
  })

  it('STILL changes when the seconds move, when the day kind moves and when the source moves — R1 added a column, it did not replace one', () => {
    const base = rosterVersionHashFor([row()])
    expect(rosterVersionHashFor([row({ suggested_seconds: { seconds: 43_200 } })])).not.toBe(base)
    expect(rosterVersionHashFor([row({ kind: 'راحة', suggested_seconds: null })])).not.toBe(base)
    expect(rosterVersionHashFor([row({ source: 'override' })])).not.toBe(base)
  })

  it('changes when the EXEMPT flag moves — WS-E6 added `contract_exempt`, so the version went to 3', () => {
    // PD-673 R9 / §12.0. The flag lives in CONFIGURATION, not in the roster: the person flag,
    // the contract's pay kind and the dated `fingerprint_exempt_policy`. A slice can therefore
    // be byte-identical in every other column and still disagree about whether this man needs
    // clocks at all — and a capture queued against the one that said he does is re-validated,
    // rather than the tablet filing hours for a contract that does not need them.
    const ordinary = rosterVersionHashFor([row()])
    const exempt = rosterVersionHashFor([row({ contract_exempt: true })])
    expect(
      ordinary,
      'the exempt flag is not hashed — a policy that changed between two slice cuts produces ' +
        'identical hashes, so the stale one is treated as current and the tablet files hours for ' +
        'a fixed-pay exempt contract',
    ).not.toBe(exempt)
  })

  it('carries the rule version IN FRONT of the digest, so a stored hash names the rule that made it', () => {
    const hash = rosterVersionHashFor([row()])
    expect(
      hash,
      'the `v<N>:` prefix is the spelling this branch already uses for a versioned hash with ' +
        'no column for the version (`approved_fingerprint`), and the digest is still bare',
    ).toMatch(/^v3:[0-9a-f]{64}$/)
    expect(
      hash.slice(`v${ROSTER_VERSION_HASH_VERSION}:`.length),
      'the digest itself is still PD-306\'s bare sha-256 — 64 lowercase hex characters',
    ).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('rosterHashVersion — the old-version path, and what it may never be read as', () => {
  it('dates a current hash, and a version this build does not write is dated but NOT current', () => {
    const current = rosterVersionHashFor([row()])
    expect(rosterHashVersion(current)).toBe(ROSTER_VERSION_HASH_VERSION)
    expect(sliceHashIsCurrent(current)).toBe(true)
    // A future build's hash is a version this one can name and must not accept: equality
    // between two rules is not a thing, so «not mine» is the only honest answer.
    expect(rosterHashVersion('v4:deadbeef')).toBe(4)
    expect(sliceHashIsCurrent('v4:deadbeef')).toBe(false)
  })

  it('reads a PRE-VERSION hash as undated, never as version 1 and never as current', () => {
    const bare = 'a'.repeat(64)
    expect(rosterHashVersion(bare), 'undated is not the same claim as «version 1»').toBeNull()
    expect(
      sliceHashIsCurrent(bare),
      'PD-673 R11: a tablet provisioned before the segment model holds a hash this build ' +
        'cannot compare — «must refresh», never «equal»',
    ).toBe(false)
  })
})
