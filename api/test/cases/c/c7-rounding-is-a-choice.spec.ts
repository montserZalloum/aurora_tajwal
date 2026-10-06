import { describe, expect, it } from 'vitest'
import {
  ROUNDING_APPLIED_AT,
  ROUNDING_GRANULARITIES,
  ROUNDING_STEP_SECONDS,
  LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE,
  roundingParameters,
  type PayableTrace,
  type RoundingAppliedAt,
  type RoundingGranularity,
} from '@tajwal/contracts'
import { createPayableService } from '../../../src/operations/attendance/index.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { PHOSPHATE_JULY_CELLS, ammanInstant, punchesOf, salaryCell } from '../../fixtures/corpus/index.js'

/**
 * **Case C7** — rounding is a decision somebody has to make, not a fact to discover
 * (`docs/requirements.md:501`, Group C: «11h22m→11.5 but 5h40m→6 in one statement» /
 * «no rounding rule exists (س2 becomes a choice)», echoed at `requirements.md:161`
 * — FR-ATT-12, device/payable are separate layers — and `:162` — FR-ATT-14: «Never
 * round on capture; round only when computing pay … symmetric (nearest) — never
 * always-up or always-down … the corpus proves no rule exists»). OD-6 / PD-697 now
 * makes exact integer seconds the default, and `gate.md:21` records that default while
 * retaining named quarter/half examples as explicitly configured modes. This file checks
 * both: no rounding from the legacy frozen seed marker and the arithmetic of each
 * explicitly selected granularity and application point.
 *
 * ## THE LEDGER WAS WRONG ABOUT THIS FILE, AND THE CORRECTION IS THE OPERATIVE ONE
 * (PD-132, `DECISIONS.md:310`)
 *
 * The contradiction ledger's own closing sentence called `c7` "the one Case-C file
 * with no corpus JSON behind its numbers" — repeated, uncorrected, at the
 * shared-surface handoff's own **R-37**
 * (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1185`). That sentence is
 * FALSE and PD-132 says so in as many words: an author told otherwise invents
 * inputs, which CONVENTIONS §5 (`docs/phases/CONVENTIONS.md:88`: «golden numbers
 * come from the corpus, never from the implementation») forbids. The numbers ARE in
 * `transaction-july.json`, reproduced below directly against `punchesOf()`, never
 * taken on the ledger's word or on PD-132's:
 *
 *   · **40,920 s** — biotime_id 58, 1 Jul 19:08 → 2 Jul 06:30 — Phosphate's own
 *     sheet cell (`phosphate-july-cells.json`, `salaryCell(…, 58, 1)`) is **11.5**.
 *   · **20,400 s** — biotime_id 17, 5 Jul 12:26 → 18:06 — sheet cell is **6**.
 *   · **AND A FOURTH WITNESS**, better than the three the docs have argued from
 *     since v1.0 (`rounding.ts:11-13`, `PRD.md:1436`, `requirements.md:501`):
 *     **biotime_id 14 on 15 Jul is ALSO exactly 40,920 s**, and HIS cell is **12** —
 *     a number NO granularity produces (exact 11.3667 h, quarter 11.25 h, half
 *     11.5 h, hour 11.0 h; checked below against all four `ROUNDING_STEP_SECONDS`).
 *
 * The SAME device duration maps to `11.5` on one row and `12` on another. That is
 * the case's whole thesis, and `phosphate-july-cells.json`'s own `note` field
 * already says it — quoted verbatim, not paraphrased, in the corpus block below.
 *
 * ## R-37 / PD-132 — THE 5h40m DISAGREEMENT IS NOT AN ERROR, IT IS THE POINT
 * (handoff `:1181-1185`)
 *
 * The explicit `nearest_quarter` case below maps `5h40m` → `5.75`; the corpus's own
 * answer for that duration is `6` (`nearest_hour`, verified below). **BOTH ARE TRUE
 * and they answer different questions**: the corpus records what the WORKBOOK did;
 * the test verifies what the SYSTEM does under a NAMED rule. Because of that,
 * every single assertion below NAMES its granularity — an assertion that does not
 * name its granularity is asserting nothing (R-37's own phrase).
 *
 * ## THE ARITHMETIC BELOW IS THIS FILE'S INDEPENDENT ORACLE
 *
 * Production rounding is implemented in `payable.service.ts`; payroll's explicit
 * `per_month_total` consumer is `run/inputs.ts`. `roundToStepSymmetric` below remains
 * an independent oracle rather than calling that implementation, so expected values can
 * catch implementation errors. Verified against `ROUNDING_STEP_SECONDS` under round-half-up:
 * `40920/1800 → 41400`; `40920/900 → 40500`; `20400/900 → 20700`; and this file's
 * own additional case, `20400/1800 → 19800` — proving the rule rounds DOWN too,
 * never `always_up`.
 *
 * ## PD-139 / R-19 — THE TWO VALUE EXPORTS EXIST (verified against the current
 * tree, not assumed from the ruling)
 *
 * `ROUNDING_GRANULARITIES` and `ROUNDING_APPLIED_AT` are values re-exported from
 * `@tajwal/contracts`. `always_up` is absent from both the granularity list and the
 * schema's own key set. The current default is `exact_minutes`, which preserves each
 * integer second; explicit rules retain all existing configured modes.
 *
 * ## PD-138 — THIS FILE NEEDS NO INCUMBENT RULE SET AT ALL (`DECISIONS.md:326`,
 * handoff §A.2.2/§A.2.3 `:122-151`)
 *
 * `api/test/setup.ts:128-131`'s `beforeEach` truncates `rule_set` before EVERY test
 * (PD-147/R-21), so a spec that never seeds the rule layer has nothing to collide
 * with. Each `it()` below that touches the database calls `seedRuleTemplates()` —
 * the REAL production loader (`api/db/seed/templates.ts:61`, the one
 * `queue-sla-per-kind.spec.ts:10` already imports for the same reason) — because
 * p0's own stand-in (`api/test/fixtures/p0/index.ts:81`'s `defaultSchemaFor`) has
 * NO branch for `rounding` and would refuse `granularity`/`applied_at` at
 * `additionalProperties: false` (handoff `:130`). Then `seedDraftRuleSet` +
 * `activateSeededRuleSet` (`p0/index.ts:182`, `:226`) build and activate one fresh
 * `system` set directly. **`supersedeActiveSystemRuleSetFixture` is deliberately
 * NOT used** — PD-138 reserves it for files that must supersede a real incumbent
 * (`grace-vs-discretion`, `per-department-policy`); reaching for it here would add
 * a step that proves nothing, since there is nothing yet to supersede.
 *
 * ## PD-137 / R-6 — `seedRosterCoverFixture` IS MANDATORY HERE (`DECISIONS.md:325`,
 * handoff `:895-901`)
 *
 * Without roster cover, `0301:289-297`'s AFTER INSERT/UPDATE statement trigger sets
 * `out_of_roster = true` on every record, and `record.ts:648-653`'s
 * `PayableOutOfRosterGate` withholds the WHOLE DAY's payable seconds. A rounding
 * assertion against a withheld `0` would be satisfied by every granularity at
 * once — every database-backed `it()` below covers its contract's month FIRST, and
 * reads `outOfRoster` back off the fixture to confirm it, never assumes it.
 *
 * ## APPLIED_AT: A MONTH WHERE THE TWO ANSWERS DIFFER (`spec.md:337-338`,
 * `PRD.md:1434`)
 *
 * `per_day` rounds each day; `per_month_total` leaves each day exact and rounds the
 * SUM once in payroll's `priceWindowRollups` (`run/inputs.ts`; the two can diverge by up to ±3.25 h
 * over 26 days). Two of biotime_id 58's own real days — 1 Jul (40,920 s) and 4 Jul
 * (52,380 s, `18:00 → 08:33`) — build a two-day "month" below: under `per_day` the
 * two independently-rounded days sum to **92,700 s**; under `per_month_total`
 * `PayableService` itself leaves each day exact (asserted directly), and this file's
 * independent oracle rounds the exact sum once to **93,600 s**. The P5 consumer test
 * independently exercises `priceWindowRollups`. If the answers agreed, the case would
 * prove nothing about which rule ran.
 *
 * ## WHERE THE RED COMES FROM
 *
 * This case reaches the implemented `PayableService` with real database-backed records.
 * The no-rounding witness checks the OD-6 compatibility path for a frozen pre-decision
 * system rule; the other service cases assert explicit modes. The schema and corpus blocks
 * remain independent controls for the supported settings and the workbook's recorded
 * values; none treats those workbook values as a universal rule.
 *
 * ## BOUNDARY — what this file does NOT re-prove
 *
 * `c5-24h-loops.spec.ts`'s own header already declines this ground: "`payable
 * (record)` itself (spec.md §2.8) is a FUNCTION, not the identity … rounding's own
 * correctness is `c7-rounding-is-a-choice.spec.ts`'s (`gate.md:21`) scope, not this
 * file's" — this IS that scope, and it does not re-derive `c5`'s person-day alerts,
 * `c6`'s suggested-fill roster walk, or `c8`'s truth-hierarchy resolution. PD-697 records
 * OD-6: the system default is no rounding at exact integer-second precision. This file
 * proves explicitly configured granularities and both application points; the corpus
 * values remain witnesses, not a universal pay rule.
 */

/** Independent oracle — see "THE ARITHMETIC BELOW" above. Round-half-up to the nearest
 *  multiple of `stepSeconds`; do not route expected values through production rounding. */
function roundToStepSymmetric(deviceSeconds: number, stepSeconds: number): number {
  return Math.round(deviceSeconds / stepSeconds) * stepSeconds
}

/** `ammanInstant` gives an ISO instant; the difference in seconds is the exact,
 *  never-rounded `device_seconds` a punch pair would carry (spec.md §2.6). */
function realDurationSeconds(inDate: string, inTime: string, outDate: string, outTime: string): number {
  return (
    (new Date(ammanInstant(outDate, outTime)).getTime() - new Date(ammanInstant(inDate, inTime)).getTime()) / 1000
  )
}

// ---- PD-132's three witnesses, plus the fourth (the applied_at test's second day) ----
const W58_DATE = '2026-07-01'
const W58_SECONDS = 40_920 // 1 Jul 19:08 → 2 Jul 06:30, biotime_id 58
const W58_SECOND_DATE = '2026-07-04'
const W58_SECOND_SECONDS = 52_380 // 4 Jul 18:00 → 5 Jul 08:33, the SAME real person's own next shift
const W17_DATE = '2026-07-05'
const W17_SECONDS = 20_400 // 5 Jul 12:26 → 18:06, biotime_id 17
const W14_DATE = '2026-07-15'
const W14_SECONDS = 40_920 // 15 Jul 06:48 → 18:10, biotime_id 14 — the fourth witness

/** PD-138: no incumbent to supersede — a fresh `system` rounding rule, every time
 *  (`setup.ts:128-131` truncates `rule_set` before EACH test, so there is never one
 *  to collide with). `seedRuleTemplates()` is the REAL production loader — never
 *  p0's `defaultSchemaFor` stand-in, which has no branch for `rounding`. */
async function activateRounding(
  granularity: RoundingGranularity,
  appliedAt: RoundingAppliedAt,
  notes?: string,
): Promise<void> {
  await seedRuleTemplates()
  const { id, ruleIds } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: { enabled: true, granularity, applied_at: appliedAt },
      },
    ],
  })
  if (notes !== undefined) {
    const ruleId = ruleIds[0]
    if (ruleId === undefined) throw new Error('c7 fixture: seeded rounding rule has no id')
    await ownerPool().query('UPDATE rule SET notes = $2 WHERE id = $1', [ruleId, notes])
  }
  await activateSeededRuleSet(id)
}

/** PD-137/R-6: roster cover first, or every payable second is withheld to 0. */
async function seedWitnessContract(): Promise<{ contractId: string; departmentId: string }> {
  const contract = await seedContractFixture({ n: 1 })
  if (contract.departmentId === null) {
    throw new Error(
      'c7 fixture: seedContractFixture returned a NULL departmentId — seedOrgFixture ' +
        'always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-07' })
  return { contractId: contract.id, departmentId: contract.departmentId }
}

async function seedCoveredRecord(
  contractId: string,
  departmentId: string,
  entryDate: string,
  deviceSeconds: number,
): Promise<string> {
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contractId,
    departmentId,
    entryDate,
    deviceSeconds,
    payableSeconds: deviceSeconds,
  })
  expect(record.outOfRoster, `${entryDate}: PD-137 — out-of-roster withholds payable to 0`).toBe(false)
  return record.id
}

describe('C7 — rounding is a decision somebody has to make, not a fact to discover (requirements.md:501)', () => {
  describe('the schema admits four granularities and two applied_at values, symmetric only (PD-139/R-19; rounding.ts:26-45)', () => {
    it('ROUNDING_GRANULARITIES is exactly the four gate.md:21 names, in the schema\'s own order', () => {
      expect(ROUNDING_GRANULARITIES).toEqual(['exact_minutes', 'nearest_quarter', 'nearest_half', 'nearest_hour'])
    })

    it('ROUNDING_APPLIED_AT is exactly per_day and per_month_total', () => {
      expect(ROUNDING_APPLIED_AT).toEqual(['per_day', 'per_month_total'])
    })

    it('defaults to exact punch seconds; exact_minutes has one-second precision (OD-6)', () => {
      const defaults = roundingParameters.parse({})
      expect(defaults.granularity).toBe('exact_minutes')
      expect(defaults.applied_at).toBe('per_day')
      expect(ROUNDING_STEP_SECONDS.exact_minutes).toBe(1)
    })

    it('ROUNDING_STEP_SECONDS gives the exact divisor for each granularity, in seconds (rounding.ts:56-61)', () => {
      expect(ROUNDING_STEP_SECONDS).toEqual({
        exact_minutes: 1,
        nearest_quarter: 900,
        nearest_half: 1800,
        nearest_hour: 3600,
      })
    })

    it('always_up and always_down do not exist — not as a granularity, not as any other field (gate.md:21)', () => {
      // The schema has exactly three parameters. There is no fourth "direction" knob
      // for always_up/always_down to occupy either — the absence is total, not just
      // an unlisted enum value.
      expect(Object.keys(roundingParameters.shape).toSorted()).toEqual(['applied_at', 'enabled', 'granularity'])
      expect(ROUNDING_GRANULARITIES, 'always_up is not a granularity').not.toContain('always_up')
      expect(ROUNDING_GRANULARITIES, 'always_down is not a granularity').not.toContain('always_down')
      expect(
        roundingParameters.safeParse({ granularity: 'always_up', applied_at: 'per_day' }).success,
        'always_up: the schema REFUSES it, not merely omits it',
      ).toBe(false)
      expect(
        roundingParameters.safeParse({ granularity: 'always_down', applied_at: 'per_day' }).success,
        'always_down: the schema REFUSES it too',
      ).toBe(false)
    })
  })

  describe('what the corpus itself says, independent of any rounding rule (CONVENTIONS §5; PD-132)', () => {
    it("biotime_id 58, 1 Jul 19:08 → 2 Jul 06:30, is 40,920 s exactly, and Phosphate's own sheet cell is 11.5", () => {
      const checkIn = punchesOf(58).find(
        (p) => p.date === '2026-07-01' && p.time === '19:08' && p.punch_state === 'Check In',
      )
      const checkOut = punchesOf(58).find(
        (p) => p.date === '2026-07-02' && p.time === '06:30' && p.punch_state === 'Check Out',
      )
      expect(checkIn, "PD-132's first witness — the check-in must be in the raw corpus").toBeDefined()
      expect(checkOut, "PD-132's first witness — the check-out must be in the raw corpus").toBeDefined()
      if (!checkIn || !checkOut) return
      expect(realDurationSeconds(checkIn.date, checkIn.time, checkOut.date, checkOut.time), '11h22m').toBe(
        W58_SECONDS,
      )
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 58, 1), "the sheet cell for entry_date 2026-07-01").toBe(11.5)
    })

    it('biotime_id 17, 5 Jul 12:26 → 18:06, is 20,400 s exactly, and the sheet cell is 6 — nearest_hour, not nearest_quarter (R-37)', () => {
      const checkIn = punchesOf(17).find(
        (p) => p.date === '2026-07-05' && p.time === '12:26' && p.punch_state === 'Check In',
      )
      const checkOut = punchesOf(17).find(
        (p) => p.date === '2026-07-05' && p.time === '18:06' && p.punch_state === 'Check Out',
      )
      expect(checkIn).toBeDefined()
      expect(checkOut).toBeDefined()
      if (!checkIn || !checkOut) return
      expect(realDurationSeconds(checkIn.date, checkIn.time, checkOut.date, checkOut.time), '5h40m').toBe(
        W17_SECONDS,
      )
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 17, 5), 'the sheet cell for entry_date 2026-07-05').toBe(6)
      // R-37, made concrete: the sheet's "6" IS nearest_hour of this exact duration —
      // the workbook's answer and the gate's 5.75 (asserted under nearest_quarter,
      // below, via the real PayableService) are both true, and different.
      expect(
        roundToStepSymmetric(W17_SECONDS, ROUNDING_STEP_SECONDS.nearest_hour),
        'nearest_hour of 5h40m reproduces the corpus sheet cell exactly',
      ).toBe(21_600)
    })

    it("biotime_id 14 on 15 Jul is ALSO exactly 40,920 s, and its cell is 12 — a number NO granularity produces (PD-132's fourth witness)", () => {
      const checkIn = punchesOf(14).find(
        (p) => p.date === W14_DATE && p.time === '06:48' && p.punch_state === 'Check In',
      )
      const checkOut = punchesOf(14).find(
        (p) => p.date === W14_DATE && p.time === '18:10' && p.punch_state === 'Check Out',
      )
      expect(checkIn).toBeDefined()
      expect(checkOut).toBeDefined()
      if (!checkIn || !checkOut) return
      expect(
        realDurationSeconds(checkIn.date, checkIn.time, checkOut.date, checkOut.time),
        'the SAME 40,920 s as biotime_id 58 — the same device duration, a different sheet cell',
      ).toBe(W14_SECONDS)
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 14, 15), 'the sheet cell for entry_date 2026-07-15').toBe(12)

      // Exhaustive: 12h = 43,200 s under every supported granularity.
      for (const [name, step] of Object.entries(ROUNDING_STEP_SECONDS)) {
        expect(roundToStepSymmetric(W14_SECONDS, step), `${name} of 40,920 s is never 12h = 43,200 s`).not.toBe(
          43_200,
        )
      }
    })

    it("the fixture's own note states the case's whole thesis, quoted verbatim", () => {
      expect(PHOSPHATE_JULY_CELLS.note).toBe(
        'Attendance DAYS only. The fingerprint settles presence, never hours: one day in this ' +
          'sheet is rounded to the half hour and the next to the hour, and no single rule ' +
          'connects the two.',
      )
    })
  })

  describe('PayableService rounds under a NAMED granularity, applied_at = per_day (P3-T08; gate.md:21)', () => {
    it('treats only the frozen unconfirmed DD-16 system default as no rounding (OD-6)', async () => {
      await activateRounding('nearest_quarter', 'per_day', LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE)
      const { contractId, departmentId } = await seedWitnessContract()
      const recordId = await seedCoveredRecord(contractId, departmentId, W58_DATE, W58_SECONDS)

      const trace = await createPayableService().payable(recordId)
      expect(trace.rounding.granularity).toBe('exact_minutes')
      expect(trace.rounding.applied).toBe(false)
      expect(trace.rounding.rule_id).toBeNull()
      expect(trace.rounding.to.seconds).toBe(W58_SECONDS)
      expect(trace.payable_seconds.seconds).toBe(W58_SECONDS)
    })

    it('nearest_half: 40,920 s (11h22m) rounds to 41,400 s = 11.5 h', async () => {
      await activateRounding('nearest_half', 'per_day')
      const { contractId, departmentId } = await seedWitnessContract()
      const recordId = await seedCoveredRecord(contractId, departmentId, W58_DATE, W58_SECONDS)

      const trace: PayableTrace = await createPayableService().payable(recordId)
      expect(trace.rounding.granularity, 'nearest_half').toBe('nearest_half')
      expect(trace.rounding.applied_at, 'nearest_half/per_day').toBe('per_day')
      expect(trace.rounding.from.seconds, 'nearest_half: device seconds enter unchanged').toBe(W58_SECONDS)
      expect(trace.rounding.to.seconds, 'nearest_half of 40,920 s').toBe(41_400)
      expect(trace.rounding.delta.seconds, 'nearest_half of 40,920 s').toBe(480)
      expect(trace.payable_seconds.seconds, 'nearest_half of 40,920 s reaches payable_seconds').toBe(41_400)
    })

    it("nearest_quarter: 40,920 s → 11.25 h and 20,400 s → 5.75 h — gate.md:21's own number for 5h40m", async () => {
      await activateRounding('nearest_quarter', 'per_day')
      const { contractId, departmentId } = await seedWitnessContract()
      const record58 = await seedCoveredRecord(contractId, departmentId, W58_DATE, W58_SECONDS)
      const record17 = await seedCoveredRecord(contractId, departmentId, W17_DATE, W17_SECONDS)

      const service = createPayableService()
      const trace58 = await service.payable(record58)
      expect(trace58.rounding.granularity, 'nearest_quarter').toBe('nearest_quarter')
      expect(trace58.rounding.to.seconds, 'nearest_quarter of 40,920 s').toBe(40_500)
      expect(trace58.payable_seconds.seconds, 'nearest_quarter of 40,920 s').toBe(40_500)

      const trace17 = await service.payable(record17)
      expect(trace17.rounding.granularity, 'nearest_quarter').toBe('nearest_quarter')
      expect(
        trace17.rounding.to.seconds,
        "gate.md:21's own number — 5h40m → 5.75 h under quarter, NOT the corpus sheet's 6 (R-37: both true, different questions)",
      ).toBe(20_700)
      expect(trace17.payable_seconds.seconds, 'nearest_quarter of 20,400 s').toBe(20_700)
    })

    it('nearest_half also rounds DOWN: 20,400 s → 19,800 s = 5.5 h — symmetric (nearest), never always_up', async () => {
      await activateRounding('nearest_half', 'per_day')
      const { contractId, departmentId } = await seedWitnessContract()
      const recordId = await seedCoveredRecord(contractId, departmentId, W17_DATE, W17_SECONDS)

      const trace = await createPayableService().payable(recordId)
      expect(trace.rounding.granularity, 'nearest_half').toBe('nearest_half')
      expect(trace.rounding.to.seconds, 'nearest_half of 20,400 s rounds DOWN').toBe(19_800)
      expect(
        trace.rounding.delta.seconds,
        'nearest_half of 20,400 s: a NEGATIVE delta — an always_up rule could never produce this',
      ).toBe(-600)
      expect(trace.payable_seconds.seconds, 'nearest_half of 20,400 s').toBe(19_800)
    })
  })

  describe('applied_at: per_day rounds each day; per_month_total leaves each day exact and payroll rounds once (spec.md:337-338; PD-619)', () => {
    /** The same two-day "month" (biotime_id 58's own 1 Jul and 4 Jul) under whichever
     *  `applied_at` the caller is testing — always `nearest_quarter`, so the two
     *  answers below are comparable numbers, not two different granularities. */
    async function seedMonth(): Promise<{ day1: string; day4: string }> {
      const { contractId, departmentId } = await seedWitnessContract()
      const day1 = await seedCoveredRecord(contractId, departmentId, W58_DATE, W58_SECONDS)
      const day4 = await seedCoveredRecord(contractId, departmentId, W58_SECOND_DATE, W58_SECOND_SECONDS)
      return { day1, day4 }
    }

    it("per_day: two of the SAME witness's own real days sum to 92,700 s under nearest_quarter — each day rounded on its own", async () => {
      await activateRounding('nearest_quarter', 'per_day')
      const { day1, day4 } = await seedMonth()

      const service = createPayableService()
      const trace1 = await service.payable(day1)
      const trace4 = await service.payable(day4)

      expect(trace1.rounding.applied_at, 'per_day').toBe('per_day')
      expect(trace1.rounding.applied, 'per_day rounds THIS day').toBe(true)
      expect(trace1.rounding.to.seconds, 'per_day, nearest_quarter of 40,920 s').toBe(40_500)
      expect(trace4.rounding.applied, 'per_day rounds THIS day too').toBe(true)
      expect(trace4.rounding.to.seconds, 'per_day, nearest_quarter of 52,380 s').toBe(52_200)

      const perDaySum = trace1.payable_seconds.seconds + trace4.payable_seconds.seconds
      expect(perDaySum, 'per_day: the SUM of two independently-rounded days').toBe(92_700)
    })

    it('per_month_total leaves each day EXACT at the record level; the independent monthly calculation gives 93,600 s — 900 s more than per_day', async () => {
      await activateRounding('nearest_quarter', 'per_month_total')
      const { day1, day4 } = await seedMonth()

      const service = createPayableService()
      const trace1 = await service.payable(day1)
      const trace4 = await service.payable(day4)

      expect(trace1.rounding.applied_at, 'per_month_total').toBe('per_month_total')
      expect(trace1.rounding.applied, 'per_month_total leaves the DAY exact — spec.md:337-338').toBe(false)
      expect(trace1.rounding.to.seconds, 'per_month_total: day 1 stays exact').toBe(W58_SECONDS)
      expect(trace1.rounding.delta.seconds, 'per_month_total: no change at the day level').toBe(0)
      expect(trace1.payable_seconds.seconds, 'per_month_total: exact at the record level').toBe(W58_SECONDS)

      expect(trace4.rounding.applied, 'per_month_total leaves day 4 exact too').toBe(false)
      expect(trace4.rounding.to.seconds, 'per_month_total: day 4 stays exact').toBe(W58_SECOND_SECONDS)
      expect(trace4.payable_seconds.seconds, 'per_month_total: exact at the record level').toBe(W58_SECOND_SECONDS)

      // Phase 5 owns the real rollup (spec.md:338); this file's own single extra step
      // — round the exact sum ONCE, since no rollup service exists yet to call — is
      // what shows per_day and per_month_total are DIFFERENT MONEY, not merely
      // different code paths (PRD.md:1434's ±3.25h-over-26-days claim, at 2-day scale).
      const exactMonthSum = trace1.payable_seconds.seconds + trace4.payable_seconds.seconds
      expect(exactMonthSum, 'the exact sum both days agree on, before any rounding at all').toBe(93_300)
      const monthTotalOnceRounded = roundToStepSymmetric(exactMonthSum, ROUNDING_STEP_SECONDS.nearest_quarter)
      expect(
        monthTotalOnceRounded,
        "per_month_total's answer for this month — 900 s more than per_day's 92,700 s (previous test)",
      ).toBe(93_600)
    })
  })
})
