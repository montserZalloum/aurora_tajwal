import {
  ATTENDANCE_DAY_KINDS,
  ROSTER_DAY_SOURCES,
  secondsObject,
  suggestedSegmentSchema,
  type SliceRosterDay,
  type SyncReferenceDataQuery,
  type SyncReferenceSliceResponse,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSyncService } from '../../../src/surfaces/sync/index.js'
import { dayOf, seedAttendanceRuleLayer, seedInoutWorld, type InoutWorld } from '../../fixtures/inout/index.js'
import { P5_PERIOD_MAY, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'

/**
 * `SliceRosterDay.contract_exempt` — PD-673 R9 / study §12.1 on the OFFLINE surface: the
 * reference slice T-10 is handed says which contract-days are exempt from device/fingerprint
 * attendance, so the capture screen can render «معفى من البصمة» and grey the row out with
 * nothing to fill. `T10OfflineCapture.tsx` passed a hard `contractExempt={false}` while the
 * offline slice had no such field, which is the honest-looking lie that greys out exactly the
 * wrong rows.
 *
 * ## What is under test
 * ONE thing: that `PgSyncService.referenceSlice`'s `roster_days` rows PROJECT the verdict of the
 * ONE dated, per-contract predicate, `isFixedPayExempt(contract, date)` (`fixed-pay-exempt.ts`),
 * at the grain the predicate answers at — one contract-day.
 *
 * The predicate's own three clauses are proven in `operations/attendance/fixed-pay-exempt.spec.ts`
 * and end to end in `gates/inout/exempt.spec.ts`; the ONLINE read of the same predicate is proven
 * in `gates/inout/grid-contract-exempt.spec.ts`. What can silently go wrong HERE — and only HERE —
 * is the PROJECTION: a slice that answered from the undated `person.fingerprint_exempt` flag, or
 * from `suggested_segments`, or from the absence of hours, would hand T-10 a correct-looking
 * exemption on rows that must be attendance-based. §12.0 is explicit that in dev 16 people carry
 * that flag while their resolved policy still pays from classified attendance, five of them on
 * `يوميات` contracts.
 *
 * ## Why the read is called on the service and not over HTTP
 * `SyncController.referenceData` is one line — `createSyncService().referenceSlice(requestScope(req),
 * query)` (`sync.controller.ts:70`) — so this file calls that SAME factory with its own
 * `ScopeContext` and the SAME `SyncReferenceDataQuery` the route's `zodBody` would have produced.
 * Everything the field can be wrong about lives below that line, and `gates/p3/reference-slice.spec.ts`
 * already owns the transport (the `/api` prefix, the permission OR, the `covers_days` string
 * coercion of PD-300, the envelope). Driving the service directly is also what the sibling witness
 * `gates/inout/grid-contract-exempt.spec.ts` does for `GridCell.contract_exempt`, through
 * `createGridService()` — so «the two surfaces project one predicate the same way» is readable as
 * a line of code. It is also the only way this spec can run: with `createTestApp()`'s Nest pool
 * alive, re-seeding the rule layer per case (`beforeEach`) deadlocks against the app's own
 * transactions in `seedSystemRuleSet` — a harness interaction, not a property of this field.
 *
 * ## Why the tests are per-CONFIGURATION and not per-person
 * §12.0's predicate is dated AND per contract, and a person may hold a monthly and a daily
 * engagement at once — so «is this man exempt?» has no single answer, and the field sits on a
 * CONTRACT-DAY's row for that reason (`sync.ts`, the field's own comment). The cases below are
 * therefore different worlds under ONE rule layer, so the only variable is the configuration the
 * predicate branches on. Each world takes its own `n`, and `seedOrgFixture({ n })` is
 * deterministic by `n`, so each names its OWN site and department rather than sharing one.
 *
 * ## The response is PARSED, not cast
 * `reference-slice.spec.ts` reads `response.body as SyncReferenceSliceResponse` — a cast, which
 * asserts nothing: a field the server never sent reads as `undefined`, and a `!== true` assertion
 * would PASS on a slice carrying no such field at all. So every roster day here goes through
 * `rosterDaySchema` before any assertion runs.
 *
 * **THERE IS NO EXPORTED RESPONSE SCHEMA TO PARSE AGAINST, and that is a finding, not a gap in
 * this file.** `SyncReferenceSliceResponse` (`sync.ts:446`) and `SliceRosterDay` (`sync.ts:320`) are
 * plain TYPES — `packages/contracts/src/attendance/sync.ts` exports schemas for the query and the
 * daily-sheet rows but none for the slice. `rosterDaySchema` below is therefore written HERE and
 * pinned to the real type with the annotation `z.ZodType<SliceRosterDay>`: TypeScript refuses to
 * accept it unless it covers every field of the REAL `SliceRosterDay`, so deleting
 * `contract_exempt: z.boolean()` from it is a type error, and `.parse()` then rejects at RUNTIME a
 * roster day the service returned without the field. The TYPE — not this file's memory of it — is
 * the contract, which is what keeps the schema from drifting into a second, laxer spelling.
 * `strictObject` also pins the other direction: the offline row carries `suggested_segments` and
 * never the online `segments`/`reason` it omits (`sync.ts:292-319`).
 *
 * ## What a `true` row is NOT allowed to be derived from
 * `contract_exempt` is CONFIGURATION — the person flag, the contract's pay kind, the resolved
 * `fingerprint_exempt_policy` on THAT date — and nothing about a roster day's own data can answer
 * it (`sync.ts:359-377`). The roster rosters everybody, so an exempt contract-day still arrives
 * here carrying `suggested_segments` and `suggested_seconds`, and the `true` case asserts exactly
 * that: a row that is exempt AND full of proposed clocks is what proves the flag is not being read
 * off the suggestion.
 */

/** §12.0's third clause — the resolved policy that makes a flagged monthly contract exempt. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

/** The same clause resolved the other way: pay follows attendance (§12.0's configuration conflict). */
const STANDARD_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'standard' },
} as const

const PERIOD = P5_PERIOD_MAY
/** A seven-day tablet window, the size T-11 actually asks for (`app/src/api/sync.ts:98`). */
const AS_OF = dayOf(PERIOD, 10)
const COVERS = 7
const WINDOW = Array.from({ length: COVERS }, (_, index) => dayOf(PERIOD, 10 + index))
/** Inside the window, and the same day the grid's own witness reads. */
const EXEMPT_DAY = dayOf(PERIOD, 12)

/**
 * The wire shape of one offline roster day, pinned to the REAL contract type — see the header.
 * `contract_exempt` is REQUIRED, so a slice that omits it fails `.parse()` instead of reading as
 * `undefined`.
 */
const rosterDaySchema: z.ZodType<SliceRosterDay> = z.strictObject({
  employment_contract_id: z.string(),
  person_id: z.string(),
  name_ar: z.string(),
  suggested_seconds: secondsObject.nullable(),
  suggested_hours: z.string().nullable(),
  suggested_segments: z.array(suggestedSegmentSchema).nullable(),
  kind: z.enum(ATTENDANCE_DAY_KINDS),
  pattern_code: z.string().nullable(),
  pattern_name_ar: z.string().nullish(),
  source: z.enum(ROSTER_DAY_SOURCES),
  record_id: z.string().nullable(),
  date: z.string(),
  version: z.number().int().nullable(),
  contract_exempt: z.boolean(),
})

/**
 * A staff scope over the world's own legal entity. `seedInoutWorld({ n })` seeds
 * `seedOrgFixture({ n })` internally and the org fixture is deterministic by `n`, so the same `n`
 * returns the same legal entity rather than a second one — the sibling witness's own
 * `scopeFor(n)`, reused rather than rewritten.
 */
async function scopeFor(n: number): Promise<ScopeContext> {
  const org = await seedOrgFixture({ n })
  return {
    principal: {
      userAccountId: 'wse6-slice-exempt',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dayOf(PERIOD, 31),
  }
}

/** The query T-10 sends, already past the route's `covers_days` coercion (PD-300). */
function queryFor(world: InoutWorld): SyncReferenceDataQuery {
  return { site: world.siteId, department: world.departmentId, as_of: AS_OF, covers_days: COVERS }
}

/**
 * The slice T-10 is handed, with EVERY roster day already parsed through `rosterDaySchema`. A
 * parse failure throws here, which is the point: the assertions below only ever see a row that
 * carries `contract_exempt`.
 */
async function sliceFor(n: number, world: InoutWorld): Promise<SyncReferenceSliceResponse> {
  const body = await createSyncService().referenceSlice(await scopeFor(n), queryFor(world))
  return { ...body, roster_days: body.roster_days.map((row) => rosterDaySchema.parse(row)) }
}

/** The world's own contract-days, in window order. Never the whole slice — the world's only. */
function daysFor(body: SyncReferenceSliceResponse, world: InoutWorld): SliceRosterDay[] {
  const days = body.roster_days.filter((row) => row.employment_contract_id === world.contractId)
  expect(
    days.map((row) => row.date).toSorted(),
    'every (contract, date) inside employment is a row — rest days included (§2.15, PD-306)',
  ).toEqual(WINDOW)
  return days
}

describe('SliceRosterDay.contract_exempt — the offline read of the exempt predicate (PD-673 R9, §12.1)', () => {
  beforeEach(async () => {
    // ONE rule layer for every case, so the variable under test is the CONFIGURATION the
    // predicate branches on and not the policy the fixture happened to seed.
    await seedAttendanceRuleLayer()
  })

  it('is TRUE on every day of the window for a flagged monthly contract under the fixed-salary policy', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 1,
    })
    const days = daysFor(await sliceFor(1, world), world)

    for (const day of days) {
      expect(
        day.contract_exempt,
        `PD-673 R9 / §12.0 — ${day.date}: the person is flagged, the contract pays a fixed monthly ` +
          'rate and the policy resolved for this date is `fixed_salary_no_premiums`, so T-10 ' +
          'must be able to render «معفى من البصمة» on this day and offer nothing to fill',
      ).toBe(true)
    }
    expect(days.find((day) => day.date === EXEMPT_DAY)?.contract_exempt).toBe(true)

    // IT IS NOT DERIVED FROM THE SUGGESTION — the whole point of the field being configuration.
    // The roster rosters everybody, so this exempt day still arrives carrying the clocks the
    // roster proposes. A `true` reached by reading `suggested_segments` (or `suggested_hours`)
    // would pass the loop above and still be a different product: it would go false the day the
    // person stops being rostered, which is the day §12.1 most needs the answer.
    const withClocks = days.filter((day) => day.suggested_segments !== null)
    expect(
      withClocks.length,
      'sanity: the roster covers this window, so the exempt days DO carry clocks — otherwise ' +
        'the loop above would be passing on an empty suggestion rather than on the predicate',
    ).toBeGreaterThan(0)
    for (const day of withClocks) {
      expect(
        day.contract_exempt,
        `${day.date}: exempt AND full of proposed clocks — the flag is configuration, not a ` +
          "reading of the roster (sync.ts, the field's own comment)",
      ).toBe(true)
    }
  })

  it('is FALSE for a FLAGGED person on a daily contract — the person flag alone is not the predicate', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // §12.0b's CONFIGURATION CONFLICT, and the sharp edge of this field: the person is flagged
    // and the policy is the fixed one, but a `يوميات` contract's pay IS attendance-based, so the
    // predicate fails on the pay-kind clause. A projection read from the flag — or a simplified
    // «flagged && fixed policy» — would hand T-10 a greyed row for a man whose hours still decide
    // his pay, and the tablet would stop offering him clocks.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      n: 2,
    })
    const days = daysFor(await sliceFor(2, world), world)

    for (const day of days) {
      expect(
        day.contract_exempt,
        `PD-673 R9 / §12.0 / §12.0b — ${day.date}: the exemption is PER CONTRACT and the ` +
          'pay-kind clause is not optional. A flagged person on a يوميات contract is a ' +
          'configuration conflict and stays attendance-based until the data is corrected, so the ' +
          'row must NOT be exempt and T-10 must keep offering him clocks',
      ).toBe(false)
    }
  })

  it('is FALSE under the `standard` policy — a flagged monthly contract whose resolved policy pays from attendance', async () => {
    await seedPayrollRuleLayer({ parameters: STANDARD_RULES, taxBrackets: false, ssBounds: false })
    // §12.0's THIRD clause, and the one the person flag cannot stand in for. The policy is DATED
    // (`exempt-policy-rule-save.spec.ts` refuses saving a `standard` rule that targets the exempt
    // cohort, but the data already holds those conflicts — §12.0b's own report). Same person,
    // same pay kind, opposite resolved policy: if the slice answered from either of the other two
    // clauses it would say `true` here.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 3,
    })
    const days = daysFor(await sliceFor(3, world), world)

    for (const day of days) {
      expect(
        day.contract_exempt,
        `PD-673 R9 / §12.0 — ${day.date}: both other clauses hold (flagged, monthly) and the ` +
          '`fingerprint_exempt_policy` resolved for this date is `standard`, so pay follows ' +
          'attendance and the row must NOT be exempt. Only a read that consults the DATED rule ' +
          'gets here',
      ).toBe(false)
    }
  })

  it('is FALSE for an ordinary unflagged man, and carries the field on every row rather than on some', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // The same fixed policy and the same monthly pay kind, a person who does NOT carry the flag:
    // the ordinary case, and the one a default-true field would get wrong on every row of every
    // slice. Also the shape guarantee — `.parse()` above already rejected a row without the field,
    // so reaching this line means every day carried a BOOLEAN, never `undefined`.
    const world = await seedInoutWorld({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 4,
    })
    const days = daysFor(await sliceFor(4, world), world)

    for (const day of days) {
      expect(
        day.contract_exempt,
        `PD-673 R9 — ${day.date}: no exemption may be inferred. A slice that defaulted this to ` +
          '`true` would grey out every ordinary man on T-10 and stop the screen offering him a ' +
          'suggestion',
      ).toBe(false)
    }
    expect(
      days.every((day) => typeof day.contract_exempt === 'boolean'),
      '«could not prove it» must still read as a boolean on the wire, never as a missing key',
    ).toBe(true)
  })

  it('is FALSE — not absent — when NO policy rule governs the date: the «could not prove it» this surface can show', async () => {
    // `policy_missing_on_date`: the third reason §12.0b names, and the one the projection's
    // `?? false` exists for. The rule layer is the ATTENDANCE layer alone — `beforeEach` seeds it
    // and this case deliberately does NOT call `seedPayrollRuleLayer`, so no
    // `fingerprint_exempt_policy` rule exists at all and the predicate cannot resolve one. That
    // is the reachable twin of a contract-day ABSENT from the verdict map: the same sentence
    // («the predicate granted nothing, so the row is not exempt») arriving by a different road.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 5,
    })
    const days = daysFor(await sliceFor(5, world), world)

    for (const day of days) {
      expect(
        day.contract_exempt,
        `PD-673 R9 / §12.0b — ${day.date}: the person is flagged and the pay is fixed, but no ` +
          '`fingerprint_exempt_policy` resolves on this date, so the predicate can PROVE nothing ' +
          'and the row reads `false`. An exemption the configuration cannot justify must never ' +
          'reach a tablet',
      ).toBe(false)
    }
  })
})
