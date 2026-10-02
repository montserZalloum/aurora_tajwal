import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { PersonMonthDayCell } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createGridService } from '../../../src/operations/attendance/index.js'
import { P5_PERIOD_MAY, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/person-month-exempt-evidence.spec.ts` — PD-673 R9 and R6 on the OTHER read.
 *
 * T-1's grid already carries `contract_exempt` and `has_open_evidence` (`grid.ts:350` and
 * `:304`, proven by this directory's `grid-contract-exempt.spec.ts`). T-4's `PersonMonthDayCell`
 * carried NEITHER, so the person's own month — the screen a supervisor opens when a man's month
 * «looks wrong» — could not say «this day is exempt, do not expect a punch here» or «this day is
 * still waiting on a human». These two fields close that gap.
 *
 * ## The rule under test is not restated here, it is REUSED
 * There is ONE exempt predicate (`facts/fixed-pay-exempt.ts`) and ONE open-evidence reader
 * (`segments/effective-segments.ts`, `loadOpenEvidence`), and T-4 answers both by calling them —
 * a second implementation is what would let two screens disagree about the same man. So what is
 * pinned here is the READ, not the predicate: each `it` names the configuration the predicate
 * branches on and reads the month through the very endpoint the T-4 screen calls.
 *
 * ## Why `has_open_evidence` and `segment_conflict` are separate witnesses
 * PD-673 R6 gives the flag exactly two kinds — an OPEN `unpaired_punch` (a lone IN, a check-in
 * displaced mid-stream included) or an OPEN `orphan_out` — and `loadOpenEvidence`'s own comment
 * says so out loud («KINDS ARE NAMED, NOT "ANY OPEN ITEM"»). A `segment_conflict` is neither: it
 * leaves the approved segments and the payable hours untouched. The fourth `it` below proves the
 * two stay apart, because merging them would turn T-4's «بانتظار المراجعة» line into a
 * duplicate of the conflict line on the very day the supervisor must choose between them.
 */

const PERIOD = P5_PERIOD_MAY
const EXEMPT_DAY = dayOf(PERIOD, 12)
const OTHER_DAY = dayOf(PERIOD, 13)

/** The policy that makes a flagged monthly contract exempt — §12.0's third clause. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

let app: TestApp | undefined

afterAll(async () => {
  await app?.close()
})

/** Lazy, never in `beforeAll`: booting there stamps a literal on every import hook. */
async function testApp(): Promise<TestApp> {
  app ??= await createTestApp()
  return app
}

/**
 * A staff scope over the world's own legal entity. `seedInoutWorld({ n })` seeds
 * `seedOrgFixture({ n })` internally and the org fixture is deterministic by `n`, so the same
 * `n` returns the same legal entity rather than a second one.
 */
async function scopeFor(n: number): Promise<ScopeContext> {
  const org = await seedOrgFixture({ n })
  return {
    principal: {
      userAccountId: 'wse5-t4-flags',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dayOf(PERIOD, 31),
  }
}

/** One cell of one contract-day, read off the person-month the T-4 screen actually calls. */
async function cellFor(ctx: ScopeContext, personId: string, contractId: string, date: string): Promise<PersonMonthDayCell> {
  const month = await createGridService().personMonth(ctx, {
    person: personId,
    period: PERIOD,
    include_superseded: false,
  })
  const cell = month.rows
    .find((row) => row.employment_contract_id === contractId)
    ?.cells.find((candidate) => candidate.date === date)
  if (!cell) throw new Error(`no cell for contract ${contractId} on ${date}`)
  return cell
}

describe('PersonMonthDayCell.contract_exempt — T-4 reads the SAME exempt predicate as T-1 (PD-673 R9, study §14)', () => {
  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  it('is TRUE on a flagged MONTHLY contract under the fixed-salary policy, and the day is otherwise EMPTY', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 11,
    })
    const cell = await cellFor(await scopeFor(11), world.personId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 / §12.0 — person flagged AND `pay_rate_kind = monthly` AND the dated ' +
        '`fingerprint_exempt_policy` = `fixed_salary_no_premiums`, so the day must be readable ' +
        'as «معفى من البصمة» with nothing to fill, exactly as the grid cell reads it',
    ).toBe(true)

    // R9's other half, and the reason the flag cannot be inferred from a blank cell: nothing is
    // created to compensate for a punch that was never required.
    expect(cell.hours, 'R9 — no record is created to compensate for a missing punch').toBeNull()
    expect(cell.attendance_record_id).toBeNull()
    expect(cell.segments).toEqual([])
  })

  it('is FALSE for a FLAGGED person on a daily contract — the person flag alone is not the predicate', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // §12.0b's CONFIGURATION CONFLICT: the flag and the policy both agree, but a `يوميات`
    // contract's pay IS attendance-based, so the pay-kind clause fails and the day stays
    // judgeable as an absence. A read from the person flag would mute a real worker.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      n: 12,
    })
    const cell = await cellFor(await scopeFor(12), world.personId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 / §12.0b — the exemption is PER CONTRACT and the pay-kind clause is not ' +
        'optional, so a flagged person on a يوميات contract must NOT read exempt on T-4',
    ).toBe(false)
  })

  it('is FALSE for an ordinary contract-day, and the whole month agrees', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({ period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', n: 13 })
    const ctx = await scopeFor(13)
    const cell = await cellFor(ctx, world.personId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 — no exemption may be inferred. A field that defaulted to `true` would label ' +
        'every ordinary man exempt and stop T-4 offering a suggestion on his days',
    ).toBe(false)

    // Per DAY, because the resolved policy is dated: the rest of the month carries the same
    // answer rather than only the day the fixture happened to read.
    const month = await createGridService().personMonth(ctx, {
      person: world.personId,
      period: PERIOD,
      include_superseded: false,
    })
    const strip = month.rows.find((row) => row.employment_contract_id === world.contractId)
    expect(strip?.cells.every((candidate) => candidate.contract_exempt === false)).toBe(true)
  })
})

describe('PersonMonthDayCell.has_open_evidence — T-4 reads the SAME open-evidence reader as T-1 (PD-673 R6)', () => {
  beforeEach(async () => {
    // The template DEFAULT policy is `standard`, so these worlds are genuinely NOT exempt and a
    // lone punch is genuinely a missing half of a shift — `gates/inout/exempt.spec.ts` proves the
    // exempt arm with `EXEMPT_RULES` applied.
    await seedAttendanceRuleLayer()
  })

  it('is TRUE on the person-day holding an OPEN unpaired punch, and FALSE on the rest of the month', async () => {
    const { agent } = await (await testApp()).asStaff()
    const world = await seedInoutWorld({ period: PERIOD, n: 14 })

    const imported = await postDeviceImport(agent, world, [{ date: EXEMPT_DAY, time: '09:00', state: 'Check In' }])
    expect(imported.status, `the device file must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const open = (await queueItemsForPerson(ownerPool(), world.personId)).filter((item) => item.status !== 'resolved')
    expect(
      open.map((item) => item.kind),
      'fixture completion: a lone device IN for an attendance-based person is an open ' +
        '`unpaired_punch`, or this witness is measuring nothing',
    ).toContain('unpaired_punch')

    const ctx = await scopeFor(14)
    const cell = await cellFor(ctx, world.personId, world.contractId, EXEMPT_DAY)
    expect(
      cell.has_open_evidence,
      'PD-673 R6 — an open `unpaired_punch` for this person on this date is exactly what ' +
        '`loadOpenEvidence` reports, so T-4 can say the day is not settled beside its own ' +
        '«بانتظار المراجعة» line',
    ).toBe(true)

    // A neighbour's cell must not inherit it: the flag is keyed `${person}|${date}`, so a
    // lookup that forgot the date part would light the whole month.
    const other = await cellFor(ctx, world.personId, world.contractId, OTHER_DAY)
    expect(
      other.has_open_evidence,
      'R6 — the open item is on ONE date; another day of the same month carries no evidence',
    ).toBe(false)
  })

  it('stays FALSE while a segment_conflict is open — the conflict is a DIFFERENT answer', async () => {
    const { agent } = await (await testApp()).asStaff()
    const world = await seedInoutWorld({ period: PERIOD, n: 15 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSE5T4CONF' })

    const typed = await postManualSegment({
      world,
      agent,
      entryDate: EXEMPT_DAY,
      inClock: '08:00',
      outClock: '12:00',
      reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    // Overlapping but not identical, so the importer's cleaning cannot de-duplicate it away.
    const imported = await postDeviceImport(agent, world, [
      { date: EXEMPT_DAY, time: '09:00', state: 'Check In' },
      { date: EXEMPT_DAY, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the overlapping import must commit — got ${imported.status} (${imported.text})`).toBe(201)

    const conflicts = (await queueItemsForPerson(ownerPool(), world.personId)).filter(
      (item) => item.kind === 'segment_conflict' && item.status !== 'resolved',
    )
    expect(conflicts, 'the arrival path must have opened exactly one conflict, or this proves nothing').toHaveLength(1)

    const cell = await cellFor(await scopeFor(15), world.personId, world.contractId, EXEMPT_DAY)
    expect(
      cell.has_open_evidence,
      'PD-673 R6 names two kinds — `unpaired_punch` and `orphan_out` — and `loadOpenEvidence` ' +
        'says so in its own comment. An open `segment_conflict` leaves the approved segments ' +
        'and the payable hours unchanged, so this flag must stay false and T-4 must keep ' +
        'reporting the conflict on its own line rather than through this one',
    ).toBe(false)
  })
})
