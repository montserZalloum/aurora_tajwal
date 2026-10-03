import {
  adjustRecordSchema,
  attendanceRecordDetailSchema,
  gracePolicyParameters,
  postAdjustmentSchema,
  roundingParameters,
  Hours,
  type TargetingSubject,
} from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createPayableService } from '../../../src/operations/attendance/index.js'
import { createResolver, createRuleSetService } from '../../../src/kernel/rules/index.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedReasonCode,
  target,
  type RuleSpec,
} from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedPunchPairFixture,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md:56` — «14 min late → grace adjustment, no lateness flag, `payable_seconds =
 * device_seconds`; a 45 min discretion needs a reason code; 1 h 30 above the 1.0 h ceiling
 * → 422 unless attached to an approved override». `gate.md` §2a carries no correction for
 * this row (checked against the current tree). All three of the row's own numbers are
 * asserted below — 14 and 45 verbatim, and «1 h 30 above the 1.0 h ceiling» walked
 * LITERALLY, against the row's own SHIPPED 1.0000 h default, in its own case in the third
 * describe block. That case sits BESIDE a second one, which deliberately OVERRIDES the
 * ceiling to a non-default 2.0000 h: the row's own numbers alone cannot show the ceiling is
 * READ from the active rule rather than hardcoded — a service that hardcodes `1.0` passes a
 * test that only ever exercises the schema default. Two cases, not a substitution: the row
 * walked exactly as written, and the resolved-not-hardcoded property proved beside it (an
 * earlier draft of this file replaced the row's literal case with the override case instead
 * of adding to it — that was the defect a rework fixed).
 *
 * ## THE DISTINCTION THIS FILE EXISTS FOR (`record.ts:44-92`)
 *
 * A **grace** is applied by a rule, to everyone, with no human in the loop and no hours
 * added: the man was fourteen minutes late and the policy says that is not lateness. A
 * **discretion** is a supervisor deciding, on the record, with a reason code, bounded by a
 * ceiling a supervisor cannot raise alone. `record.ts:88-91`: *"A machine may not write a
 * `discretion` and a human may not write a `grace`."* A system that lets the second look
 * like the first has removed the signature from a decision about pay. Three mechanisms,
 * three describe blocks below, and they do not share a fixture on purpose — sharing one
 * would be the same conflation this file is about.
 *
 *   1. **grace** (`kind = 'grace'`) — automatic, `from_seconds = to_seconds` by
 *      `0301_attendance_record.sql:191-192`'s own CHECK (`attendance_adjustment_grace_
 *      adds_nothing`), asserted through the real `PayableService` (P3-T08).
 *   2. **discretion, within the ceiling** (`kind = 'discretion'`) — a human act that
 *      `0301_attendance_record.sql:194-195`'s CHECK (`attendance_adjustment_discretion_
 *      has_reason`) refuses without BOTH `reason_code_id` and `note`, asserted at three
 *      layers: the schema (`adjustRecordSchema`), the migration, and the HTTP write
 *      (`PUT /attendance/{id}`, P3-T11).
 *   3. **discretion, above the ceiling** — refused with `DiscretionCeilingExceededDetails`
 *      (`record.ts:518-529`) unless an approved `override` (phase 0 entity, BR-16) is
 *      attached. `discretion_ceiling_hours` is resolved through the rules engine below,
 *      never hardcoded as `1.0` — see the third describe block's own header.
 *
 * ## PD-137 (R-6) — `seedRosterCoverFixture` IS MANDATORY, EVERYWHERE IN THIS FILE
 *
 * `attendance-records.ts:190-206`: without phase-2 roster cover, `0301:289-297`'s AFTER
 * INSERT statement trigger sets `out_of_roster = true`, and `record.ts:648-653`'s
 * `PayableOutOfRosterGate` withholds the WHOLE DAY's payable seconds. `payable_seconds =
 * device_seconds` is the central claim of case 1 — an out-of-roster zero would make it
 * true for a reason that has nothing to do with grace. Every record below is covered
 * first, and `outOfRoster` is asserted `false`, never assumed (PD-137's own instruction:
 * "`seedAttendanceRecordFixture` RETURNS `outOfRoster` so a caller asserts rather than
 * assumes").
 *
 * ## PD-138 (R-7) — WHICH CASES NEED AN INCUMBENT, AND WHICH DO NOT
 *
 * `0006_rules.sql:77-78`'s `rule_set_one_active_system` is a partial UNIQUE on
 * `(legal_entity_id) WHERE status = 'active' AND kind = 'system'` with **no date
 * predicate**, so a second *activation* collides — a new DRAFT does not, because the
 * index is partial on `status = 'active'` (`resolver.ts:93-94` is also date- and
 * status-filtered in the SAME predicate, so a `kind = 'site_profile'` escape resolves
 * for nobody). `api/test/setup.ts` truncates `rule_set` before EACH test (PD-147), so a
 * test that never seeds the rule layer has no incumbent to collide with:
 *
 *   - **Cases 1 and 2, and the gate row's own literal ceiling case, need no incumbent at
 *     all.** They need exactly two rule kinds (`rounding`, so `PayableService` has
 *     something to resolve at all per spec.md:336; `grace_policy`, at the shipped
 *     defaults) and nothing about them is overridden, so a fresh minimal draft —
 *     `seedRuleTemplates()` + `seedDraftRuleSet` + `activateSeededRuleSet` — is authored
 *     and activated directly, exactly the shape `c7-rounding-is-a-choice.spec.ts:97-109`
 *     uses for its own one rule and explains why: *"`supersedeActiveSystemRuleSetFixture`
 *     is deliberately NOT used — PD-138 reserves it for files that must supersede a real
 *     incumbent (`grace-vs-discretion`, `per-department-policy`)"*
 *     (`c7-rounding-is-a-choice.spec.ts:106-108`). `p3/index.ts`'s own doc on
 *     `seedAttendanceRuleLayer` agrees from the other side: *"a spec that needs only ONE
 *     kind's parameters and no resolution is cheaper served by p0's draft builders
 *     directly"* (`p3/index.ts:328-330`). `gate.md:56`'s own 1 h 30-over-1.0 h-ceiling
 *     scenario is exactly this shape — the SHIPPED default IS the ceiling the row names —
 *     so it is grouped with cases 1 and 2 rather than with the case below.
 *   - **The resolved-ceiling case is the named exception.** It needs the SHIPPED rule
 *     layer to exist first — a real, fully-authored `grace_policy` — and then needs
 *     exactly one parameter of it changed, which is `supersedeActiveSystemRuleSetFixture`'s
 *     own stated reason to exist (`p3/index.ts:366-372`). It supersedes-then-activates a
 *     v2 system set carrying every one of the incumbent's 24 rules unchanged except
 *     `grace_policy`'s `discretion_ceiling_hours` — never a hand-built 24-rule set, which
 *     would silently drift from what `seedSystemRuleSet()` actually ships.
 *
 * ## WHERE THE RED COMES FROM
 *
 * `createPayableService()` throws `owedBy('PayableService', 'P3-T08')`
 * (`operations/attendance/records.factories.ts:10-12`) the instant it is called, before
 * `recordId` is read — the grace case's sanctioned red. `PUT /attendance/{id}` is P3-T11's
 * route (`attendance-grid.module.ts`'s own header names it) and `AttendanceGridModule` is
 * registered with `controllers: []`, so it 404s in the real error envelope today — every
 * OTHER case's sanctioned red (the 45-minute write, the gate row's literal 1 h 30 refusal,
 * the overridden-ceiling refusal, and the override-approved write). Every assertion below
 * is written against the FUTURE response — the 200 with the real trace, the 422 with the
 * real ceiling — never against today's 404 or a bare `.rejects.toThrow()`. The schema-level
 * and migration-level assertions (the two `adjustRecordSchema` `it()`s, the CHECK-constraint
 * `it()`, and both resolver-only `it()`s) are GREEN today: `adjustRecordSchema`, the two
 * CHECK constraints, and the rules engine are all shipped.
 *
 * ## ONE GAP FOUND AND NOT FIXED (reported, not silently patched)
 *
 * `record.ts:511` and `spec.md:438` both pin the ceiling refusal at HTTP `422`, but
 * `packages/contracts/src/errors.ts`'s `DOMAIN_ERROR_CODES` union names no code for it —
 * unlike `ReasonRequired` or `AmbiguousBadge`, which exist for exactly this kind of
 * refusal. So the tests below assert the STATUS and the `details` shape
 * (`DiscretionCeilingExceededDetails`) and deliberately do NOT assert a `code` string,
 * which nothing in the tree has named yet. P3-T11's brief should add one.
 *
 * ## BOUNDARY — what this file does not re-prove
 *
 * `c7-rounding-is-a-choice.spec.ts` owns rounding; this file owns grace and discretion.
 * Both touch `payable_seconds`, so every device-seconds figure below (28,800 s = exactly
 * 8 h) is chosen to be an EXACT multiple of all four `ROUNDING_STEP_SECONDS` (1, 900,
 * 1800, 3600) — rounding is a no-op on it under any granularity, so nothing here can be
 * mistaken for a rounding assertion, and nothing here asserts a granularity or an
 * `applied_at`. This file does not test `first_day_back_allowance` (`grace_policy`'s
 * OTHER discretion path, PD-121) or `queue_sla`/person-day alerts (`queue-sla-per-
 * kind.spec.ts`, `person-day-alerts.spec.ts`). `withAttendanceSettings` (PD-148/R-16) does
 * NOT bind this file: `discretion_ceiling_hours` and `lateness_grace_minutes` resolve
 * through the RULE layer (`rule_set`/`rule`, truncated per test, PD-147), never through a
 * `legal_entity` column — PD-148's cross-file leak is specifically about
 * `ot_authorization_gate_from` and `sync_staleness_window_days`, neither of which this
 * file reads.
 */

const ENTRY_DATE = dateOf(JULY, 6)

/** officeId: `07:00`–`15:00`, 8 h (`p2/index.ts:345`, `COVER_SHIFT_BY_HOURS[8] = 'officeId'`
 *  at `p2/index.ts:702`). Chosen because it is an EXACT multiple of every rounding step —
 *  see the boundary note above. */
const NOMINAL_SHIFT_SECONDS = 8 * 3_600
/** officeId's own window, same source as the shift note above: `07:00`–`15:00`. */
const SHIFT_START_HOUR = 7
const SHIFT_END_HOUR = 15
const LATE_MINUTES = 14
const DISCRETION_MINUTES = 45
const DISCRETION_SECONDS = DISCRETION_MINUTES * 60
/** gate.md:56's own ceiling number — the SHIPPED default (`grace_policy.ts:46`). */
const GATE_ROW_CEILING_HOURS = '1.0000'
/** gate.md:56 — «1 h 30 above the 1.0 h ceiling». This is the TOTAL requested discretion
 *  (`to_seconds − device_seconds`, `record.ts:523`), not an amount added on top of the
 *  ceiling — it exceeds `GATE_ROW_CEILING_HOURS` by 30 minutes, same as the override case
 *  below exceeds its own (different) ceiling by 30 minutes. */
const GATE_ROW_REQUESTED_DISCRETION_SECONDS = 90 * 60
/** Deliberately NOT the shipped default (`'1.0000'`, `grace_policy.ts:46`) — see the
 *  resolved-ceiling describe block's header for why a non-default value is the point.
 *  `gate.md:56`'s own ceiling (`GATE_ROW_CEILING_HOURS`, above) is walked literally in a
 *  separate case; this one exists to prove the number is READ, not hardcoded. */
const OVERRIDDEN_CEILING_HOURS = '2.0000'
const EXCESS_ABOVE_OVERRIDDEN_CEILING_SECONDS = 30 * 60

/** `resolve(kind, subject, date)`'s subject — only `legal_entity`, `tags` and `date`
 *  matter here: every rule below targets `legal_entity eq 'TAJWAL'` at system scope. */
function subject(): TargetingSubject {
  return { legal_entity: 'TAJWAL', tags: [], date: ENTRY_DATE }
}

/** `HH:MM` at `hour`, `minutes` minutes past — used below to DERIVE each punch clock time
 *  from `LATE_MINUTES` rather than writing an independent literal that could drift from it
 *  unnoticed (both stay named constants; only the string formatting is shared). Callers
 *  keep `minutes` under 60 — this file never crosses an hour boundary with it. */
function clockTime(hour: number, minutes: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/**
 * PD-138: no incumbent to supersede — a fresh `system` set with exactly the two rule
 * kinds `PayableService` needs (spec.md:336, `r := resolve(rounding, …)` runs
 * unconditionally; `grace := resolve(grace_policy, …)` is what cases 1 and 2 are about),
 * both at their shipped schema defaults. Mirrors `c7-rounding-is-a-choice.spec.ts`'s own
 * `activateRounding` for the same reason it gives.
 */
async function activateGraceAndRounding(): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({}),
      },
      {
        kind: 'grace_policy',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('grace_policy'),
        parameters: gracePolicyParameters.parse({}),
      },
    ],
  })
  await activateSeededRuleSet(id)
}

/**
 * PD-138's named exception: the shipped rule layer, real and complete (24 rules,
 * `seedAttendanceRuleLayer`), superseded with every rule UNCHANGED except `grace_policy`'s
 * `discretion_ceiling_hours` — never a hand-built replacement, which would silently drift
 * from what `seedSystemRuleSet()` actually ships (`p3/index.ts:408-437`'s own guarantees).
 */
async function supersedeGraceCeiling(ceilingHours: string): Promise<void> {
  const { rows: incumbents } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const incumbentId = incumbents[0]?.id
  if (!incumbentId) {
    throw new Error(
      'supersedeGraceCeiling: no active system rule set to supersede — call ' +
        'seedAttendanceRuleLayer() first (this would be a fixture error, not a red test).',
    )
  }
  const incumbent = await createRuleSetService().get(incumbentId)
  const rules: RuleSpec[] = incumbent.rules.map((rule) => ({
    kind: rule.kind,
    targeting: rule.targeting,
    priority: rule.priority,
    scopeLevel: rule.scopeLevel,
    templateId: rule.templateId,
    parameters:
      rule.kind === 'grace_policy'
        ? { ...rule.parameters, discretion_ceiling_hours: ceilingHours }
        : rule.parameters,
  }))
  await supersedeActiveSystemRuleSetFixture(rules)
}

/** PD-137/R-6: roster cover first, or every payable second is withheld to 0
 *  (`PayableOutOfRosterGate`). Mirrors `c7-rounding-is-a-choice.spec.ts`'s own
 *  `seedWitnessContract`. */
async function seedCoveredContract(): Promise<{
  contractId: string
  departmentId: string
  personId: string
}> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'grace-vs-discretion fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY })
  return { contractId: contract.id, departmentId: contract.departmentId, personId: contract.personId }
}

/** Postgres SQLSTATE for a CHECK violation (`override-ledger.spec.ts`'s own constant). */
const CHECK_VIOLATION = '23514'

type PgRefusal = { code?: string; column?: string; constraint?: string; message?: string }

/** `import-biotime-idempotent.spec.ts`'s own helper, replicated: throws — failing the
 *  case loudly — if the statement was accepted, so a fixed bug cannot leave this file
 *  silently green for the wrong reason. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgRefusal> {
  try {
    await run()
  } catch (error) {
    return error as PgRefusal
  }
  throw new Error('the statement was accepted — the refusal this case tests for did not happen')
}

/**
 * `import-biotime-idempotent.spec.ts`'s own `assertSanity`, replicated: `allowed` names
 * every status this request can legitimately answer with, TODAY or once P3-T11 lands.
 * 403 and 500 are excluded unconditionally — `asStaff()` already grants the thirteen
 * attendance permission codes (PD-164), so a permission failure cannot masquerade as
 * either outcome, and `AttendanceGridModule`'s empty `controllers: []` cannot 500.
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, "a controller that exists but throws is not this file's subject (B.4)").not.toBe(
    500,
  )
}

/**
 * PD-673 R8 / study §14: every «the hours change» write in this file now goes to
 * `POST /attendance/{id}/adjustments` (`conflict-resolution.service.ts:1173`), NOT to
 * `PUT /attendance/{id}`'s retired `to_seconds` arm. One helper so the endpoint, the path
 * and the sanity guard cannot drift apart across the four cases that share them — the same
 * reason the file's other three fixtures do not share a day: the grace case and the
 * discretion cases must not be able to pass on the same world.
 */
async function postAdjustmentTo(agent: Agent, recordId: string, body: Record<string, unknown>): Promise<Response> {
  return agent.post(`/api/attendance/${recordId}/adjustments`).send(body)
}

describe('grace-vs-discretion — gate.md:56; PD-137, PD-138, PD-148', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('grace: automatic, no actor, adds no hours (spec.md:344; 0301:191-192)', () => {
    it('a 14-minute-late arrival is forgiven: no other adjustment, and payable_seconds equals device_seconds exactly — RED until P3-T08 implements PayableService', async () => {
      await activateGraceAndRounding()

      // Self-documenting: 14 minutes only means something if it is inside the RESOLVED
      // grace window. Read through the engine, never hardcoded — the shipped default is
      // 15 (`grace_policy.ts:35`), but this assertion holds for whatever value the
      // active rule actually carries.
      const graceResolution = await createResolver().resolve('grace_policy', subject(), ENTRY_DATE)
      const graceParams = gracePolicyParameters.parse(graceResolution.parameters)
      expect(
        LATE_MINUTES,
        'this case only means something if 14 minutes is inside the resolved grace window',
      ).toBeLessThanOrEqual(graceParams.lateness_grace_minutes)

      const { contractId, departmentId, personId } = await seedCoveredContract()
      const pair = await seedPunchPairFixture({
        // DERIVED from LATE_MINUTES (not an independent '07:14' literal) — see clockTime's
        // own doc comment for why: the two must not be able to drift apart unnoticed.
        inAt: ammanInstant(ENTRY_DATE, clockTime(SHIFT_START_HOUR, LATE_MINUTES)),
        outAt: ammanInstant(ENTRY_DATE, clockTime(SHIFT_END_HOUR, LATE_MINUTES)),
        entryDate: ENTRY_DATE,
        personId,
        employmentContractId: contractId,
      })
      expect(
        pair.duration_seconds,
        'an 8-hour shift starting and ending 14 minutes late — device_seconds unaffected by grace',
      ).toBe(NOMINAL_SHIFT_SECONDS)
      if (pair.duration_seconds === null) return

      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: pair.duration_seconds,
        punchPairId: pair.id,
      })
      expect(
        record.outOfRoster,
        'PD-137 — without roster cover this would be true and payable withheld to 0, which is ' +
          'not this case',
      ).toBe(false)

      // RED below this line: createPayableService() throws owedBy('PayableService', 'P3-T08')
      // synchronously, the instant it is called.
      const trace = await createPayableService().payable(record.id)

      expect(trace.device_seconds).toEqual({ seconds: NOMINAL_SHIFT_SECONDS })
      const grace = trace.adjustments.find((adjustment) => adjustment.kind === 'grace')
      expect(
        grace,
        'a rule that fired invisibly and one that never fired look identical in a dispute ' +
          '(record.ts:62-63) — the row is the proof it ran',
      ).toBeDefined()
      expect(grace?.from_seconds).toEqual(grace?.to_seconds)
      expect(grace?.delta, 'grace ADDS NO HOURS — 0301:191-192\'s own CHECK').toEqual({ seconds: 0 })
      expect(
        trace.adjustments.filter((adjustment) => adjustment.kind !== 'grace'),
        'no lateness deduction and no other adjustment — the day is untouched beyond the grace row',
      ).toHaveLength(0)
      expect(trace.out_of_roster_gate.withheld_seconds).toEqual({ seconds: 0 })
      expect(
        trace.payable_seconds,
        'grace forgives lateness; it does not pay for it — payable_seconds equals device_seconds',
      ).toEqual(trace.device_seconds)
      expect(trace.payable_seconds).toEqual({ seconds: NOMINAL_SHIFT_SECONDS })
    })
  })

  describe('discretion: a human deciding, on the record — BR-16 requires a reason code AND a note (0301:194-195)', () => {
    it('the schema refuses a discretion with no reason code, and refuses one with a code but no note — the other half of "required" (green, already shipped)', () => {
      // PD-673 R8 / study §14: BR-16's note rule moved to `postAdjustmentSchema` with the
      // payable-target arm, and this case follows it there. `adjustRecordSchema` is now the
      // re-time body and owns no `note` requirement at all, so a `discretion` on it is not
      // the same decision any more — the `kind` label survives there, the hours target does not.
      const base = {
        kind: 'discretion' as const,
        to_seconds: { seconds: NOMINAL_SHIFT_SECONDS + DISCRETION_SECONDS },
        expected_version: 1,
      }

      const noReasonCode = postAdjustmentSchema.safeParse(base)
      expect(
        noReasonCode.success,
        'reason_code_id has no default and no .nullable() (record.ts:696) — required for every ' +
          'kind on the R8 endpoint',
      ).toBe(false)
      if (!noReasonCode.success) {
        expect(noReasonCode.error.issues.some((issue) => issue.path.includes('reason_code_id'))).toBe(
          true,
        )
      }

      const REASON_CODE_ID = fixtureId('GVDRSN', 1)
      const noNote = postAdjustmentSchema.safeParse({ ...base, reason_code_id: REASON_CODE_ID, note: null })
      expect(
        noNote.success,
        'BR-16 (record.ts:713-720): a reason code alone is a dropdown; the note is the sentence ' +
          'somebody defends',
      ).toBe(false)
      if (!noNote.success) {
        // Precise about WHICH refusal fired (record.ts:719's own `path: ['note']`) —
        // this case's positive control (`complete`, below) already shows a code alone is
        // not enough on its own; this pins the refusal to the note, not to some other field.
        expect(noNote.error.issues.some((issue) => issue.path.includes('note'))).toBe(true)
      }

      const complete = postAdjustmentSchema.safeParse({
        ...base,
        reason_code_id: REASON_CODE_ID,
        note: 'مدير المشروع اعتمد نصف ساعة إضافية بعد اجتماع طارئ مع العميل',
      })
      expect(
        complete.success,
        'a required field is only required if something refuses without it — this is the other half',
      ).toBe(true)

      // PD-673 R8: the same payload is now REFUSED by the re-time schema, and the refusal has
      // to name BOTH retired arms — a client that sent the old body has to be able to tell
      // which half moved. `to_seconds` is an UNRECOGNIZED key (not a wrong value — no
      // payable target exists on this shape at all), and `correction` is not a kind this
      // shape has. A 422 that said only «invalid body» would let a client think it had sent a
      // malformed re-time, which is the one reading R8 forbids: a body that states a total in
      // hours is a different ACT, on a different endpoint.
      const retiredArm = adjustRecordSchema.safeParse(base)
      expect(
        retiredArm.success,
        'PD-673 R8: the payable-target arm left `adjustRecordSchema` — a total in hours is ' +
          '`POST /attendance/{id}/adjustments` now',
      ).toBe(false)
      if (!retiredArm.success) {
        expect(
          retiredArm.error.issues.some(
            (issue) => issue.code === 'unrecognized_keys' && issue.path.length === 0,
          ),
          'the refusal names `to_seconds` as an unrecognized key on the re-time schema',
        ).toBe(true)
      }
      const retiredKind = adjustRecordSchema.safeParse({
        kind: 'correction',
        in_at: '08:00',
        out_at: '16:15',
        reason_code_id: REASON_CODE_ID,
        note: null,
        expected_version: 1,
      })
      expect(
        retiredKind.success,
        'PD-673 R8: `correction` left the re-time schema too — a change to WHAT HAPPENED is a ' +
          'segment change, and the re-time arm is not it',
      ).toBe(false)
      if (!retiredKind.success) {
        expect(
          retiredKind.error.issues.some((issue) => issue.path[0] === 'kind'),
          'the refusal names `kind`, so the client is told the label moved rather than guessing',
        ).toBe(true)
      }
    })

    it('attendance_adjustment_discretion_has_reason already refuses the same shape at the database, not only at the schema (green — migration-level, already shipped)', async () => {
      await activateGraceAndRounding()
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: NOMINAL_SHIFT_SECONDS,
      })

      const refusal = await refusalOf(() =>
        ownerPool().query(
          `INSERT INTO attendance_adjustment (id, attendance_record_id, kind, from_seconds, to_seconds)
           VALUES ($1, $2, 'discretion', $3, $3)`,
          [fixtureId('GVDNOREASON', 1), record.id, NOMINAL_SHIFT_SECONDS],
        ),
      )
      expect(refusal).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'attendance_adjustment_discretion_has_reason',
      })
    })

    it('a well-formed 45-minute discretion is written and shows up in the payable trace — RED until P3-T11 registers the controller', async () => {
      await activateGraceAndRounding()

      // Same guard as the grace case above, for the same reason: this expects 200, so it
      // only means something if 45 minutes is inside the ACTIVE ceiling — not merely below
      // whatever `gracePolicyParameters` happens to default to today. Read through the
      // engine rather than assumed against `grace_policy.ts:46`'s '1.0000'.
      const ceilingResolution = await createResolver().resolve('grace_policy', subject(), ENTRY_DATE)
      const ceilingParams = gracePolicyParameters.parse(ceilingResolution.parameters)
      const activeCeilingSeconds = Hours.fromDecimalHours(ceilingParams.discretion_ceiling_hours).seconds
      expect(
        DISCRETION_SECONDS,
        'this case only means something if 45 minutes is inside the ACTIVE ceiling',
      ).toBeLessThanOrEqual(activeCeilingSeconds)

      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: NOMINAL_SHIFT_SECONDS,
        // PD-673 R8: the base the ceiling is measured above is the day's EFFECTIVE SEGMENT
        // SECONDS (`conflict-resolution.service.ts:1221-1229`), so the day has to actually
        // HAVE its segments. A totals-only fixture would measure the 45 minutes against zero
        // and the case would be about a different question than the one it asks.
        segmentSeconds: NOMINAL_SHIFT_SECONDS,
      })
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'DISCRETION' })
      const NOTE = 'مدير المشروع اعتمد نصف ساعة إضافية بعد اجتماع طارئ مع العميل'
      const requestedTo = NOMINAL_SHIFT_SECONDS + DISCRETION_SECONDS

      const agent: Agent = (await app.asStaff()).agent
      const response = await postAdjustmentTo(agent, record.id, {
        kind: 'discretion',
        to_seconds: { seconds: requestedTo },
        reason_code_id: reasonCodeId,
        note: NOTE,
        expected_version: record.version,
      })
      assertSanity(response, [404, 200])
      expect(
        response.status,
        `POST /api/attendance/{id}/adjustments (45-minute discretion): got ${response.status}`,
      ).toBe(200)

      // R8's endpoint answers with raw seconds on a `record` key rather than the re-time
      // route's `SecondsObject`s under `payable` (`PostAdjustmentResult`,
      // conflict-resolution.service.ts:1098-1111). The NUMBERS are what this case is about,
      // and they are the same numbers the old arm produced.
      const body = response.body as {
        adjustment?: {
          kind?: string
          from_seconds?: number
          to_seconds?: number
          reason_code_id?: string
          note?: string
        }
        record?: { payable_seconds?: number }
      }
      expect(body.adjustment?.kind).toBe('discretion')
      expect(body.adjustment?.from_seconds).toBe(NOMINAL_SHIFT_SECONDS)
      expect(body.adjustment?.to_seconds).toBe(requestedTo)
      expect(body.adjustment?.reason_code_id).toBe(reasonCodeId)
      expect(body.adjustment?.note).toBe(NOTE)
      expect(body.record?.payable_seconds).toBe(requestedTo)
    })
  })

  describe('the discretion ceiling: resolved from the rule, never hardcoded (BR-16, record.ts:80-82)', () => {
    describe('gate.md:56 walked literally — the shipped 1.0 h ceiling breached by 1 h 30', () => {
      it('a 1 h 30 discretion request against the SHIPPED default ceiling is refused, naming both of gate.md:56\'s own numbers exactly — RED until P3-T11 registers the controller', async () => {
        // PD-138: no incumbent needed — same shape as cases 1 and 2, see the header.
        await activateGraceAndRounding()
        const { contractId, departmentId } = await seedCoveredContract()
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contractId,
          departmentId,
          entryDate: ENTRY_DATE,
          deviceSeconds: NOMINAL_SHIFT_SECONDS,
          // R8: the base is the day's effective segment seconds, so the day must HAVE them —
          // the 1 h 30 below is measured above this, not above a totals-only zero.
          segmentSeconds: NOMINAL_SHIFT_SECONDS,
        })
        expect(
          record.outOfRoster,
          'PD-137 — the withheld-day trap this file guards against everywhere, not only in the ' +
            'grace case',
        ).toBe(false)

        // Read through the engine rather than assumed — this only walks gate.md:56 AS WRITTEN
        // if the resolved ceiling is still the schema default the row's own number assumes.
        const resolution = await createResolver().resolve('grace_policy', subject(), ENTRY_DATE)
        const params = gracePolicyParameters.parse(resolution.parameters)
        expect(
          params.discretion_ceiling_hours,
          "gate.md:56 names the ceiling as 1.0 h — this case only walks the row if that's still " +
            'the resolved value',
        ).toBe(GATE_ROW_CEILING_HOURS)
        const ceilingSeconds = Hours.fromDecimalHours(params.discretion_ceiling_hours).seconds
        expect(
          GATE_ROW_REQUESTED_DISCRETION_SECONDS,
          'this case only means something if 1 h 30 is actually above the resolved ceiling',
        ).toBeGreaterThan(ceilingSeconds)
        const requestedTo = NOMINAL_SHIFT_SECONDS + GATE_ROW_REQUESTED_DISCRETION_SECONDS

        const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'DISCRETION_GATE_ROW' })
        const NOTE = 'طلب تجاوز سقف السماح بساعة ونصف بعد نوبة إضافية بموافقة المدير المباشر'

        const agent: Agent = (await app.asStaff()).agent
        const response = await postAdjustmentTo(agent, record.id, {
          kind: 'discretion',
          to_seconds: { seconds: requestedTo },
          reason_code_id: reasonCodeId,
          note: NOTE,
          expected_version: record.version,
        })
        assertSanity(response, [404, 422])
        expect(
          response.status,
          `POST /api/attendance/{id}/adjustments (gate.md:56 literal — 1 h 30 over the 1.0 h ` +
            `ceiling): got ${response.status}`,
        ).toBe(422)

        // Same shape as the overridden-ceiling case below, minus the override half — that
        // "unless" is proved there once; this case exists to walk gate.md's own numbers, not
        // to repeat the OverrideService round trip a second time (BOUNDARY).
        const details = response.body.details as {
          ceiling_seconds?: unknown
          discretion_ceiling_hours?: string
          excess_seconds?: unknown
          requested_to_seconds?: unknown
          device_seconds?: unknown
          ceiling_rule_id?: string | null
        }
        expect(
          details.discretion_ceiling_hours,
          'gate.md:56 states 1.0 h exactly — the SHIPPED default, not an override',
        ).toBe(GATE_ROW_CEILING_HOURS)
        expect(details.ceiling_seconds).toEqual({ seconds: ceilingSeconds })
        expect(details.excess_seconds, 'record.ts:523 — to_seconds − device_seconds').toEqual({
          seconds: GATE_ROW_REQUESTED_DISCRETION_SECONDS,
        })
        expect(details.requested_to_seconds).toEqual({ seconds: requestedTo })
        // The field KEEPS the name `device_seconds` while the number under it is now the
        // day's EFFECTIVE SEGMENT SECONDS (R8, `conflict-resolution.service.ts:1221-1229`) —
        // the same 8 h here, because this fixture's segments ARE its device hours. The number
        // is the one the operator needs («how many hours was the day worth?») either way.
        expect(details.device_seconds).toEqual({ seconds: NOMINAL_SHIFT_SECONDS })
        expect(
          details.ceiling_rule_id,
          'record.ts:513-515 — the operator\'s next question is always "says who"',
        ).toBe(resolution.rule.id)
      })
    })

    describe('the ceiling is READ from the active rule, not hardcoded — proved with a NON-default value', () => {
      beforeEach(async () => {
        await seedAttendanceRuleLayer()
        await supersedeGraceCeiling(OVERRIDDEN_CEILING_HOURS)
      })

      it('resolving grace_policy reports the OVERRIDDEN ceiling, never the schema default (green — the supersede fixture and the resolver are both landed)', async () => {
        const resolution = await createResolver().resolve('grace_policy', subject(), ENTRY_DATE)
        const params = gracePolicyParameters.parse(resolution.parameters)
        expect(params.discretion_ceiling_hours).toBe(OVERRIDDEN_CEILING_HOURS)
        expect(
          params.discretion_ceiling_hours,
          'proves the number came from the ACTIVE rule, not from the schema default',
        ).not.toBe(gracePolicyParameters.parse({}).discretion_ceiling_hours)
      })

      it('a discretion above the resolved ceiling is refused, naming the ceiling and the excess; an approved override lets it through — RED until P3-T11 registers the controller', async () => {
        // Captured for `ceiling_rule_id` below — "says who" (record.ts:513-515) has to name
        // an actual rule, and this is the ONE call in this file that resolves against the
        // OVERRIDDEN set rather than the fresh minimal one `activateGraceAndRounding` builds.
        const resolution = await createResolver().resolve('grace_policy', subject(), ENTRY_DATE)
        const ceilingSeconds = Hours.fromDecimalHours(OVERRIDDEN_CEILING_HOURS).seconds
        const excessSeconds = ceilingSeconds + EXCESS_ABOVE_OVERRIDDEN_CEILING_SECONDS
        const requestedTo = NOMINAL_SHIFT_SECONDS + excessSeconds

        const { contractId, departmentId } = await seedCoveredContract()
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contractId,
          departmentId,
          entryDate: ENTRY_DATE,
          deviceSeconds: NOMINAL_SHIFT_SECONDS,
          // R8: the base the excess above is measured from — see the literal case above.
          segmentSeconds: NOMINAL_SHIFT_SECONDS,
        })
        const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'DISCRETION_CEILING' })
        const NOTE = 'طلب تجاوز سقف السماح بعد عمل إضافي بموافقة مدير الموقع'

        const agent: Agent = (await app.asStaff()).agent

        const refused = await postAdjustmentTo(agent, record.id, {
          kind: 'discretion',
          to_seconds: { seconds: requestedTo },
          reason_code_id: reasonCodeId,
          note: NOTE,
          expected_version: record.version,
        })
        assertSanity(refused, [404, 422])
        expect(
          refused.status,
          `POST /api/attendance/{id}/adjustments (above the resolved ceiling, no override): got ` +
            `${refused.status}`,
        ).toBe(422)

        // No `code` assertion here — see the header's "ONE GAP FOUND AND NOT FIXED": no
        // DomainErrorCode names this refusal yet. R8 has since NAMED it: this endpoint
        // raises `DiscretionCeilingExceeded`, and BD-B13 below pins that, so the gap this
        // comment records is closed for this route and only this route.
        const details = refused.body.details as {
          ceiling_seconds?: unknown
          discretion_ceiling_hours?: string
          excess_seconds?: unknown
          requested_to_seconds?: unknown
          device_seconds?: unknown
          ceiling_rule_id?: string | null
        }
        expect(
          details.discretion_ceiling_hours,
          'the CONFIGURED ceiling (2.0000), never the schema default (1.0000) — this is what ' +
            'proves the number is resolved, not hardcoded',
        ).toBe(OVERRIDDEN_CEILING_HOURS)
        expect(details.ceiling_seconds).toEqual({ seconds: ceilingSeconds })
        expect(details.excess_seconds, 'record.ts:523 — to_seconds − device_seconds').toEqual({
          seconds: excessSeconds,
        })
        expect(details.requested_to_seconds).toEqual({ seconds: requestedTo })
        expect(details.device_seconds).toEqual({ seconds: NOMINAL_SHIFT_SECONDS })
        expect(
          details.ceiling_rule_id,
          'record.ts:513-515 — the operator\'s next question is always "says who"',
        ).toBe(resolution.rule.id)

        // An approved override is the "unless" half — real service, not a fixture
        // (kernel/audit/index.ts:404; propose→approve is fully landed, P0-T06).
        const overrideService = createOverrideService()
        const proposed = await overrideService.propose({
          subjectRef: { entity: 'attendance_record', id: record.id, field: 'payable_seconds' },
          computedValue: { to_seconds: NOMINAL_SHIFT_SECONDS },
          appliedValue: { to_seconds: requestedTo },
          // "an attendance correction, say" is the OverrideService interface's own example
          // for a null money effect (kernel/audit/index.ts:112-114).
          moneyEffect: null,
          reasonCodeId: await seedReasonCode({ domain: 'attendance_correction', // 'DISCRETION_CEILING_OVERRIDE' collided with 'DISCRETION_CEILING' under fixtureId()'s 26-char
        // truncation (both → RSNATTENDANCED0SCRET00NCE0, 23505 before the route was ever called) —
        // found by the P3-T11b lane, renamed by the orchestrator 7 Sep 2026.
        code: 'CEILING_OVERRIDE' }),
          note: 'اعتماد تجاوز سقف السماح بموجب BR-16',
          proposedBy: 'fixture-proposer',
        })
        expect(proposed.status).toBe('proposed')
        const approved = await overrideService.approve(
          proposed.id,
          'fixture-approver',
          'BR-16 — تجاوز سقف السماح بعد المراجعة',
        )
        expect(approved.status).toBe('approved')

        const allowed = await postAdjustmentTo(agent, record.id, {
          kind: 'discretion',
          to_seconds: { seconds: requestedTo },
          reason_code_id: reasonCodeId,
          note: NOTE,
          override_id: approved.id,
          expected_version: record.version,
        })
        assertSanity(allowed, [404, 200])
        expect(
          allowed.status,
          `POST /api/attendance/{id}/adjustments (above ceiling, with an approved override): got ` +
            `${allowed.status}`,
        ).toBe(200)
        const allowedBody = allowed.body as {
          adjustment?: { to_seconds?: number }
          record?: { payable_seconds?: number }
        }
        expect(allowedBody.adjustment?.to_seconds).toBe(requestedTo)
        expect(allowedBody.record?.payable_seconds).toBe(requestedTo)
        // R8's response does not echo `override_id` back (`PostAdjustmentResult` carries no
        // such field), so the override is proved where it actually has to be: ON THE ROW.
        // A 200 alone would only say the ceiling was not applied, not that the approval that
        // lifted it is the one somebody will read in T-8's trail months later.
        const persistedOverride = await ownerPool().query<{ override_id: string | null; note: string | null }>(
          'SELECT override_id, note FROM attendance_adjustment WHERE attendance_record_id = $1',
          [record.id],
        )
        expect(persistedOverride.rows).toEqual([{ override_id: approved.id, note: NOTE }])
      })
    })
  })

  it('BD-B13: numeric correction above device seconds is governed as discretion', async () => {
    await activateGraceAndRounding()
    const { contractId, departmentId } = await seedCoveredContract()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contractId,
      departmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: NOMINAL_SHIFT_SECONDS,
      // R8: the ceiling is measured above the day's effective segment seconds, and BD-B13's
      // whole claim is that a raise above «what the day recorded» is governed — so the day
      // has to actually record 8 h, or the case would be a raise above zero.
      segmentSeconds: NOMINAL_SHIFT_SECONDS,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'NUMERIC_CEILING' })
    const agent: Agent = (await app.asStaff()).agent
    const requestedTo = NOMINAL_SHIFT_SECONDS + GATE_ROW_REQUESTED_DISCRETION_SECONDS
    const body = {
      kind: 'discretion',
      to_seconds: { seconds: requestedTo },
      reason_code_id: reasonCodeId,
      override_id: null,
      expected_version: record.version,
    }

    // THE ROW BD-B13 USED TO WALK, kept as its own assertion. It used to be a 422 for the
    // missing NOTE while `kind: 'correction'` was still accepted; R8 retired that arm, so
    // this refusal is now the arm itself: `PUT /attendance/{id}` has no payable target, and
    // `correction` is not a kind this shape has. Asserted rather than dropped because BD-B13's
    // claim («a numeric change to a total is governed») is only honest once it says WHICH
    // request is refused, and a reader who sent the old body deserves a test that names it.
    const retiredArm = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'correction',
      to_seconds: { seconds: requestedTo },
      reason_code_id: reasonCodeId,
      override_id: null,
      expected_version: record.version,
    })
    expect(retiredArm.status, retiredArm.text).toBe(422)
    expect(retiredArm.body.code).toBe('ValidationFailed')
    expect(
      retiredArm.body.message_en ?? '',
      'the refusal names the retired arm, so a client that still sends it learns why',
    ).toContain('"to_seconds"')
    expect(
      retiredArm.body.message_en ?? '',
      'and it names the kinds that survived, so «send one of these instead» is answerable',
    ).toContain('approved_reduction')

    const missingNote = await postAdjustmentTo(agent, record.id, { ...body, note: null })
    expect(missingNote.status).toBe(422)
    expect(missingNote.body.code).toBe('ValidationFailed')

    const aboveCeiling = await postAdjustmentTo(agent, record.id, {
      ...body,
      note: 'طلب منح ساعة ونصف فوق وقت الجهاز المسجل',
    })
    expect(aboveCeiling.status).toBe(422)
    expect(aboveCeiling.body.code).toBe('DiscretionCeilingExceeded')
    expect(aboveCeiling.body.details).toMatchObject({
      kind: 'discretion',
      device_seconds: { seconds: NOMINAL_SHIFT_SECONDS },
      requested_to_seconds: { seconds: requestedTo },
    })
    const persisted = await ownerPool().query(
      'SELECT id FROM attendance_adjustment WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(persisted.rows).toHaveLength(0)

    const governed = await postAdjustmentTo(agent, record.id, {
      ...body,
      to_seconds: { seconds: NOMINAL_SHIFT_SECONDS + DISCRETION_SECONDS },
      note: 'نصف ساعة إضافية مبررة ضمن سقف التقدير المعتمد',
    })
    expect(governed.status, governed.text).toBe(200)
    expect(governed.body.adjustment.kind).toBe('discretion')
    const storedKind = await ownerPool().query<{ kind: string }>(
      'SELECT kind FROM attendance_adjustment WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(storedKind.rows).toEqual([{ kind: 'discretion' }])
  })

  it('BD-B13 Delta 1 (SUPERSEDED by PD-673 R8): a raise on a MANUAL record is a discretion, so it needs a note', async () => {
    await activateGraceAndRounding()
    const { contractId, departmentId } = await seedCoveredContract()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contractId,
      departmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: NOMINAL_SHIFT_SECONDS,
      sourceFlag: 'يدوي',
      // R8: the base is the day's effective segment seconds ON EVERY ORIGIN — that is the
      // sentence that supersedes PD-615 — so a `يدوي` day needs its segments too.
      segmentSeconds: NOMINAL_SHIFT_SECONDS,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MANUAL_RAISE' })
    const requestedTo = NOMINAL_SHIFT_SECONDS + GATE_ROW_REQUESTED_DISCRETION_SECONDS
    const agent: Agent = (await app.asStaff()).agent

    // THE OLD ROW, KEPT AS ITS OWN ASSERTION: BD-B13 Delta 1 used to hold that a raise on
    // `يدوي` stayed a note-free `correction`, because PD-615/PD-270 read the `آلي/مصلح/مرحّل`
    // set as «only these are device-evidenced». PD-673 R8 SUPERSEDES that: the ceiling is
    // measured above the day's EFFECTIVE SEGMENT SECONDS on EVERY origin, so a raise is a
    // `discretion` here too — and BR-16's note is required with it. The `correction` LABEL
    // went with the arm: `POST /attendance/{id}/adjustments` takes only `discretion` and
    // `approved_reduction`, because a correction of *what happened* is a segment change now.
    const withoutNote = await postAdjustmentTo(agent, record.id, {
      kind: 'discretion',
      to_seconds: { seconds: requestedTo },
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: record.version,
    })
    expect(
      withoutNote.status,
      'R8 — a raise on a typed origin is a discretion, so BR-16\'s note is mandatory on it too',
    ).toBe(422)
    expect(withoutNote.body.code).toBe('ValidationFailed')
    expect(
      withoutNote.body.details?.fields?.some((field: { path: string }) => field.path === 'note'),
      'the refusal names the field that is missing',
    ).toBe(true)

    // WITH the note it is now governed, and the BR-16 CEILING bites on a `يدوي` origin — which
    // is the half of R8 that has no equivalent in the old row: PD-615 read this origin as
    // non-device-evidenced and applied no ceiling to it at all.
    const overCeiling = await postAdjustmentTo(agent, record.id, {
      kind: 'discretion',
      to_seconds: { seconds: requestedTo },
      reason_code_id: reasonCodeId,
      note: 'ساعة تقديرية على يوم مكتوب يدوياً',
      override_id: null,
      expected_version: record.version,
    })
    expect(overCeiling.status, 'R8 — the ceiling applies on a typed origin too').toBe(422)
    expect(overCeiling.body.code).toBe('DiscretionCeilingExceeded')
    expect(
      overCeiling.body.details?.excess_seconds,
      'the excess is the 90 min raise, measured above the day',
    ).toEqual({ seconds: GATE_ROW_REQUESTED_DISCRETION_SECONDS })
    expect(
      overCeiling.body.details?.ceiling_seconds,
      'the resolved 1.0000 h ceiling from the seeded grace_policy',
    ).toEqual({ seconds: 3600 })

    // UNDER the ceiling it lands, as a `discretion` — and the `correction` the caller used to
    // be able to ask for is REFUSED by name, which is what R8 replaced (the old comment here
    // said «the arm is still accepted (deprecated); WS-F removes it» — WS-F has now landed
    // and the answer is a refusal, not a silent re-labelling).
    const retiredKind = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'correction',
      in_at: '08:00',
      out_at: '16:15',
      reason_code_id: reasonCodeId,
      note: 'ساعة تقديرية على يوم مكتوب يدوياً',
      override_id: null,
      expected_version: record.version,
    })
    expect(
      retiredKind.status,
      'R8: `correction` is not a kind the re-time body has — a change to WHAT HAPPENED is a ' +
        'segment change, and the payable target moved to the adjustments endpoint',
    ).toBe(422)
    expect(retiredKind.body.code).toBe('ValidationFailed')

    const requestedToUnderCeiling = NOMINAL_SHIFT_SECONDS + 30 * 60
    const withNote = await postAdjustmentTo(agent, record.id, {
      kind: 'discretion',
      to_seconds: { seconds: requestedToUnderCeiling },
      reason_code_id: reasonCodeId,
      note: 'نصف ساعة تقديرية على يوم مكتوب يدوياً',
      override_id: null,
      expected_version: record.version,
    })
    expect(withNote.status, withNote.text).toBe(200)
    expect(
      withNote.body.adjustment.kind,
      'R8 supersedes PD-615: the kind that gets stored is the one the endpoint decides on',
    ).toBe('discretion')
    const stored = await ownerPool().query<{ kind: string; to_seconds: number; note: string | null }>(
      'SELECT kind, to_seconds, note FROM attendance_adjustment WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(stored.rows).toEqual([
      { kind: 'discretion', to_seconds: requestedToUnderCeiling, note: 'نصف ساعة تقديرية على يوم مكتوب يدوياً' },
    ])
  })

  it('BD-A29: record detail reads every persisted adjustment without a read audit', async () => {
    const { contractId, departmentId } = await seedCoveredContract()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contractId,
      departmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: NOMINAL_SHIFT_SECONDS,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'HISTORY_READ' })
    const firstId = fixtureId('ADJHISTORY', 1)
    const secondId = fixtureId('ADJHISTORY', 2)
    await ownerPool().query(
      `INSERT INTO attendance_adjustment
         (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note, seq, at)
       VALUES ($1, $3, 'correction', 28800, 27000, $4, 'تصحيح أول موثّق', 1, '2026-07-06T08:00:00Z'),
              ($2, $3, 'correction', 27000, 26000, $4, 'تصحيح ثان موثّق', 2, '2026-07-06T09:00:00Z')`,
      [firstId, secondId, record.id, reasonCodeId],
    )

    const updatesBefore = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'update'`,
      [record.id],
    )
    const response = await (await app.asStaff()).agent.get(`/api/attendance/${record.id}`)
    expect(response.status).toBe(200)
    expect(attendanceRecordDetailSchema.safeParse(response.body).success).toBe(true)
    expect(response.body.record.id).toBe(record.id)
    expect(response.body.adjustments.map((step: { attendance_adjustment_id: string }) => step.attendance_adjustment_id))
      .toEqual([firstId, secondId])
    expect(response.body.adjustments[0]).toMatchObject({
      note: 'تصحيح أول موثّق',
      at: '2026-07-06T08:00:00.000Z',
    })
    const audits = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'read'`,
      [record.id],
    )
    expect(audits.rows).toHaveLength(0)
    const updatesAfter = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'update'`,
      [record.id],
    )
    expect(updatesAfter.rows).toHaveLength(updatesBefore.rows.length)
    const secondEntity = await seedSecondLegalEntity()
    try {
      const foreign = await (await app.asStaffOf(secondEntity.id)).agent.get(`/api/attendance/${record.id}`)
      expect(foreign.status).toBe(404)
      expect(foreign.body.message_en).toContain('does not exist')
      const servedReads = await ownerPool().query(
        `SELECT id FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'read'`,
        [record.id],
      )
      expect(servedReads.rows).toHaveLength(0)
    } finally {
      await secondEntity.cleanup()
    }
  })
})
