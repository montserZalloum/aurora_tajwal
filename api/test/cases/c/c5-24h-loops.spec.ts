import { describe, expect, it } from 'vitest'
import {
  PHOSPHATE_FINGERPRINT_IDS,
  TADAMON_FINGERPRINT_IDS,
  TRANSACTION_JULY,
  ammanInstant,
  punchesOf,
  type BioTimePunch,
} from '../../fixtures/corpus/index.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureCorpusDevicesFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedCorpusIdentitiesFixture,
  seedCorpusPunchesFixture,
} from '../../fixtures/p3/index.js'
import { createAlertsService, createPairingService } from '../../../src/operations/attendance/index.js'
import { ownerPool } from '../../setup.js'

/**
 * **Case C5** — «الزغول & البياري: ~24h continuous punch loops; statement credits flat
 * 18h/day (unexplained) → device pathology + unnamed crediting rule» (`docs/requirements.md`
 * §10, line 499).
 *
 * ## `gate.md`'s own row names the wrong man, and PD-136 is why this file is shaped the way it is
 *
 * `gate.md` §2's row (line 19) reads: «الزغول / البياري continuous loops produce
 * `over_20h_span` items and a `over_24h_person_day` flag; no crediting rule is applied
 * silently — the record stays at the exact seconds.» **The first half names the wrong men.**
 * Pairing every one of الزغول's (biotime_id 49, 79 punches) and البياري's (biotime_id 50, 70
 * punches) punches — 149 in all — under spec.md §2.6's own rule gives 68 spans (35 + 33), a
 * maximum of 12.4167 h (44,700 s, the night of 17→18 July, for BOTH men), and **zero** spans
 * over 20 h. They are not the `over_20h_span` case. They are the `over_24h_person_day` case,
 * exactly: two individually-innocent ~12 h spans on one entry day summing past 24 h — 49 on
 * 2026-07-29 (43,140 + 43,320 = **86,460 s**), 50 on 2026-07-29 (43,320 + 43,260 = **86,580
 * s**) and 50 on 2026-07-04 (44,160 + 42,300 = **86,460 s**). أيمن دويرج (biotime_id 32) is the
 * `over_20h_span` case the row never names: 11 of his own 29 spans exceed 20 h, maximum
 * 25.8667 h (93,120 s, 30 Jul 13:56 → 31 Jul 15:48) — eleven of the corpus's thirteen
 * (`spec.md:271`; the other two belong to ids 12 and 16, out of this file's scope and asserted
 * only as `> 0` by `pairing-rate.spec.ts:458`, which explicitly defers the exact count here).
 *
 * `gate.md` §2a corrects the row at line 113 and cites `DECISIONS.md`'s **PD-136** (line 319),
 * which REVERSES the contradiction ledger's own recommendation
 * (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:933-941`, its **R-10**) to STRIKE
 * `over_20h_span` from this row on the evidence that 49 and 50 have no span over 20 h — true,
 * but the wrong conclusion. The corpus holds thirteen such spans and eleven of them belong to
 * a third man the row never mentions. Striking the clause would have deleted the only
 * corpus-backed test of a landed queue kind across five contract files, two migrations and the
 * seed (PD-136). Both kinds stay in this file, each on the man who actually produces it.
 *
 * **A CITATION THAT HAS MOVED, reported rather than silently reused.** `gate.md:113` (§2a)
 * says «`spec.md:268`'s «up to 20.7 h» is corrected to 25.87 h». `spec.md:268` is now the
 * same-state-duplicates row of §2.5's table, not the over-long-spans row — the table gained a
 * row between when that citation was written and now. The corrected text — «13 spans over
 * 20 h, up to 25.87 h — eleven of them biotime_id 32 (PD-136)» — is at **`spec.md:271`** today,
 * and it already carries the fix; this file cites the real location, not the stale one.
 *
 * ## The three things PD-136 (`DECISIONS.md:319`) requires of this file
 *
 * 1. **Exact seconds, never `> 24 h`.** The person-day margins are 60, 180 and 60 seconds over
 *    86,400 — one minute of cleaning away from vanishing. A `>` assertion would survive a
 *    change that silently deleted the case, which is exactly what a golden-number test exists
 *    to catch.
 * 2. **PD-133 is a PRECONDITION, not a caveat** (`DECISIONS.md:316`). أيمن دويرج punches
 *    EXCLUSIVELY on `BRMC220860113`, the 156-punch reader — a DEVICE-scoped identity would
 *    quarantine his entire month as `unknown_badge`, not ten percent of it: `biotime_id` is
 *    SITE-scoped, never device (`seedCorpusIdentitiesFixture`'s `scope: {siteId}`, which makes
 *    the wrong pairing a type error rather than a convention).
 * 3. **PD-137 applies** (`DECISIONS.md:325`). `0301:289-297`'s AFTER INSERT/UPDATE *statement*
 *    trigger (`attendance_set_out_of_roster`) sets `out_of_roster` from `rostering_day()` for
 *    every row a statement writes, and `record.ts:633-653`'s `PayableOutOfRosterGate` withholds
 *    the whole day's payable seconds when `out_of_roster && accepted_by IS NULL`. An unrostered
 *    fixture therefore zeroes every payable second and the `over_24h_person_day` flag NEVER
 *    FIRES — not a wrong number, an absent one. `seedRosterCoverFixture` (`p2/index.ts:797`) is
 *    MANDATORY here for 49 and 50's two entry days, and `seedAttendanceRecordFixture` RETURNS
 *    `outOfRoster` so this file asserts it rather than assumes it.
 *
 * ## The third clause is the case's whole point
 *
 * «No crediting rule is applied silently — the record stays at the exact seconds.» A system
 * that quietly capped a 25.87 h span at 24 h, or at a roster's 12, would have decided something
 * about a man's pay with nobody's signature on it. This file asserts the `punch_pair` holds
 * the EXACT 93,120 seconds and that the alert is raised BESIDE it, never instead of it —
 * `spec.md` §2.5's table says an over-long span is «pair created, flagged; never auto-closed» —
 * and that the two person-day alerts fire at THEIR own exact seconds, never at a rounded 24 h.
 *
 * ## PD-128 (`gate.md:111`, §2a) — this batch runs through NO cleaning station
 *
 * Every count in this phase names its cleaning station, because a number can die — or move —
 * at one station and survive another (PD-128). The pairing block below writes أيمن دويرج's 63
 * raw punches straight from the corpus JSON via `seedCorpusPunchesFixture`; `CleaningEngine` is
 * never constructed, let alone run, on this batch. So `11` and `93,120` below are the
 * PRE-cleaning numbers — the same scan `TRANSACTION_JULY.expected` itself is (PD-128) and the
 * same footing `c3-midnight-month-crossing.spec.ts:230` states for its own 263 («263 SURVIVES
 * cleaning station A … this batch has been through no `CleaningEngine` run at all»). **They are
 * not invariant under cleaning.** Two of أيمن's own rows sit inside spec.md §2.5's 5-minute
 * «Sub-minute in/out noise pairs» default (`spec.md:269`): row 650/651, both `Check In`/`Check
 * Out` at `2026-07-21 17:15` (0 s apart), and row 661/662, `Check In 06:43` / `Check Out 06:44`
 * on `2026-07-16` (60 s apart). Station B discards both pairs outright, which drops his span
 * count from 29 to 28, RAISES `over_20h_spans_flagged` from 11 to **12**, and replaces the
 * 93,120 s maximum with a **132,300 s** one (20→22 July) — the 93,120 s pair itself survives
 * station B unchanged; only the COUNT and the MAX move. `pairing-rate.spec.ts:126-134` runs
 * `CleaningEngine.clean()` THEN `PairingService.pair()` on the very same corpus for exactly this
 * reason; this file deliberately does not, and says so beside the assertion below rather than
 * leaving a P3-T07 implementer to discover the discrepancy by composing the two services
 * together (as `pairing-rate.spec.ts` legitimately does).
 *
 * ## PD-152 (`DECISIONS.md:350`) — do not assert `blocks_close: true`
 *
 * `record.ts:767-772`'s own doc comment (PD-152 cites this comment at `record.ts:666-671`,
 * which has since moved and is now `PayableTrace`'s opening fields — corrected here) says both
 * person-day kinds default `blocks_close` to `false`: close-blocking is reserved for
 * `unauthorised_overtime` and, in phase 5, `negative_rest_gap` (`queue-sla-per-kind.spec.ts`,
 * already landed, proves the same defaults for real). This file seeds the real rule layer
 * (`seedAttendanceRuleLayer`) so the future `AlertsService` resolves that default for real
 * rather than this file merely assuming it.
 *
 * ## Where the red comes from
 *
 * `createPairingService()` throws `owedBy('PairingService', 'P3-T07')`
 * (`operations/attendance/not-implemented.ts`) the instant it is called; `createAlertsService()`
 * throws `owedBy('AlertsService', 'P3-T08')` the same way. Both throws happen BEFORE any
 * argument is examined, so every assertion below each call is written against what that call
 * will answer once its owning task ships — never against a bare `toThrow()` or a status code,
 * which would assert today's absence and invert the day the task lands (the trap that caught
 * three of wave 1's four lanes).
 *
 * ## One `it()` per heavy setup (PD-147/R-21)
 *
 * `test/setup.ts` truncates every business table before EACH test. The pairing block below
 * imports أيمن دويرج's own July punches (63 rows) once, in one `it()`. The alerts block needs
 * no punch import at all and is a second, independent `it()`: §2.9's alert is computed on
 * `Σ payable_seconds` over RECORDS, and this file feeds those seconds directly — the exact
 * sums verified independently below, never re-derived through a second implementation of
 * pairing the alert does not need. **`payable(record)` itself (spec.md §2.8) is a FUNCTION, not
 * the identity** — `round_symmetric(device_seconds, r)` under `nearest_hour` would round all
 * three of this file's margins (60/180/60 s over 86,400) down to exactly 86,400 and erase every
 * alert invisibly. `payableSeconds` is seeded directly below to hold the margin still; rounding's
 * own correctness is `c7-rounding-is-a-choice.spec.ts`'s (`gate.md:21`) scope, not this file's —
 * recorded here so the gap is a decision, not an oversight.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `c1-cleaning-parameters.spec.ts:81-82` already assigns this file `over_20h_spans_flagged`
 * (PD-136) as its own; `pairing-rate.spec.ts:458` asserts only `over_20h_spans_flagged > 0`
 * over the full population and explicitly defers the exact count here. `person-day-alerts
 * .spec.ts` (not yet landed) owns the SYNTHETIC 8h+9h / 12h+13h person-day cases (`gate.md`
 * line 57) and reads `blocks_close` off the same rule this file seeds — this file's own two
 * person-day alerts are the CORPUS-backed instance of the same kind, not a re-proof of the
 * synthetic ones. `c3-midnight-month-crossing.spec.ts` owns the 263-vs-265 midnight-rule split
 * and the 37-vs-36 employee count; this file does not re-derive either — its own `toHaveLength
 * (37)` below is a GUARD on the population the reproduction iterates, not a re-proof of the
 * count itself. Neither rule's
 * «displaced/stray» bookkeeping is asserted here — only which check-in pairs with which
 * check-out, and at what duration, which is all this case needs.
 */

const ZAGHLOUL = '49' // الزغول
const BAYARI = '50' // البياري
const AYMAN = '32' // أيمن دويرج

const TWENTY_HOURS_MS = 20 * 60 * 60 * 1000

type IndependentSpan = {
  seconds: number
  over20h: boolean
  /** BR-5: the day of the IN punch — the corpus's own `date` field, never derived. */
  entryDate: string
  inDate: string
  inTime: string
  outDate: string
  outTime: string
}

/**
 * A literal transcription of `spec.md` §2.6's pairing pseudocode (lines 280-297, as PD-134
 * corrected it) — run here in plain JS against the raw corpus JSON, NEVER against the
 * not-yet-implemented `PairingService`. CONVENTIONS §5 forbids a golden number the
 * IMPLEMENTER computed; this is the opposite motion, the same one the analysis behind PD-136
 * performed — an INDEPENDENT reproduction from the raw file. The first `it()` below checks it
 * against the corpus's own pinned `oldest_plausible.shifts` field over the FULL population
 * before this file trusts it for one person — and `shifts` (706) alone does not discriminate
 * this rule from the naive state machine, since PD-134 (`DECISIONS.md:317`) states outright
 * that shift COUNT is invariant between them; the same `it()` also checks `midnight_crossings`
 * (265, where naive gives 263 — the one field that DOES discriminate), `month_crossings` (9) and
 * `spans_over_16h` (32), closing that gap in the same reproduction rather than in prose.
 *
 * `punches` must be ONE person's own stream, already chronological — `punchesOf()` (imported
 * above) already guarantees both, so this function never re-sorts and never groups by id:
 * mixing two people's punches here would cross-pair them.
 */
function pairOldestPlausible(punches: readonly BioTimePunch[]): IndependentSpan[] {
  const spans: IndependentSpan[] = []
  let pending: Array<{ atMs: number; date: string; time: string }> = []
  for (const p of punches) {
    const atMs = new Date(ammanInstant(p.date, p.time)).getTime()
    if (p.punch_state === 'Check In') {
      pending.push({ atMs, date: p.date, time: p.time })
      continue
    }
    if (pending.length === 0) continue // orphan_out — outside this file's scope
    const ok = pending.filter((q) => atMs - q.atMs <= TWENTY_HOURS_MS)
    const chosen = ok.length === 0 ? pending[0]! : ok[0]!
    spans.push({
      seconds: (atMs - chosen.atMs) / 1000,
      over20h: ok.length === 0,
      entryDate: chosen.date,
      inDate: chosen.date,
      inTime: chosen.time,
      outDate: p.date,
      outTime: p.time,
    })
    pending = [] // spec.md:296's own "pending := []" after every check-out
  }
  return spans
}

/** Σ seconds per BR-5 entry day, over one person's own spans. */
function sumByEntryDate(spans: readonly IndependentSpan[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const s of spans) totals.set(s.entryDate, (totals.get(s.entryDate) ?? 0) + s.seconds)
  return totals
}

describe('C5 — الزغول (49), البياري (50) and أيمن دويرج (32) (requirements.md §10, line 499)', () => {
  describe('the corpus itself — no database, spec.md §2.6 reproduced independently (PD-136)', () => {
    it("this file's own reproduction of §2.6 matches FOUR of the corpus's own pinned oldest_plausible fields over the FULL population — shifts (706), midnight_crossings (265, the field that actually discriminates this rule from naive's 263), month_crossings (9) and spans_over_16h (32) — plus spec.md:271's 13 over-20h spans, so the per-person numbers below are not this file's invention", () => {
      const allIds = [...new Set([...PHOSPHATE_FINGERPRINT_IDS, ...TADAMON_FINGERPRINT_IDS])]
      expect(allIds, 'PD-105/PD-131 — 34 Phosphate + 3 Tadamon, the population c3 verifies').toHaveLength(37)

      const allSpans = allIds.flatMap((id) => pairOldestPlausible(punchesOf(id)))
      expect(allSpans).toHaveLength(TRANSACTION_JULY.expected.oldest_plausible.shifts) // 706, PD-134
      expect(allSpans.filter((s) => s.over20h)).toHaveLength(13) // spec.md:271, PD-136

      // PD-134 (DECISIONS.md:317): shift COUNT alone is invariant between `oldest_plausible` and
      // the naive machine, so 706 above does not prove this function implements the RIGHT rule.
      // `midnight_crossings` does discriminate — naive gives 263 (spec.md's own naive figure),
      // `oldest_plausible` gives 265 — and `month_crossings` / `spans_over_16h` are two more of
      // the corpus's own pinned fields this same reproduction reaches "for free".
      const midnightCrossings = allSpans.filter((s) => s.inDate !== s.outDate).length
      expect(
        midnightCrossings,
        "265 (naive gives 263): the field that actually tells this rule apart from naive's",
      ).toBe(TRANSACTION_JULY.expected.oldest_plausible.midnight_crossings)

      const monthCrossings = allSpans.filter((s) => s.inDate.slice(0, 7) !== s.outDate.slice(0, 7)).length
      expect(monthCrossings).toBe(TRANSACTION_JULY.expected.oldest_plausible.month_crossings) // 9

      const spansOver16h = allSpans.filter((s) => s.seconds > 16 * 60 * 60).length
      expect(spansOver16h).toBe(TRANSACTION_JULY.expected.oldest_plausible.spans_over_16h) // 32
    })

    it('الزغول (49) and البياري (50) pair, under this rule, into 68 spans combined with a maximum of 12.4167 h and ZERO spans over 20 h — they are NOT the over_20h_span case (PD-136)', () => {
      const zaghloul = pairOldestPlausible(punchesOf(ZAGHLOUL))
      const bayari = pairOldestPlausible(punchesOf(BAYARI))

      expect(zaghloul).toHaveLength(35)
      expect(bayari).toHaveLength(33)
      expect(zaghloul.length + bayari.length).toBe(68)
      expect([...zaghloul, ...bayari].some((s) => s.over20h), 'PD-136: zero, under this rule').toBe(false)

      const maxSeconds = Math.max(...zaghloul.map((s) => s.seconds), ...bayari.map((s) => s.seconds))
      expect(maxSeconds).toBe(44_700) // 12.4167 h — the night of 17→18 July, for both men
    })

    it('أيمن دويرج (32) IS the over_20h_span case: 11 of his own 29 spans exceed 20 h, maximum 25.8667 h / 93,120 s, 30 Jul 13:56 → 31 Jul 15:48 (PD-136, spec.md:271)', () => {
      const ayman = pairOldestPlausible(punchesOf(AYMAN))
      expect(ayman).toHaveLength(29)

      const over20 = ayman.filter((s) => s.over20h)
      expect(over20, "eleven of the corpus's thirteen over-20h spans (PD-136)").toHaveLength(11)

      const max = over20.reduce((m, s) => (s.seconds > m.seconds ? s : m))
      expect(max.seconds).toBe(93_120) // 25.8667 h, exact
      // Tied to the NAMED corpus punches, not only to this function's own arithmetic.
      expect(max.inDate).toBe('2026-07-30')
      expect(max.inTime).toBe('13:56')
      expect(max.outDate).toBe('2026-07-31')
      expect(max.outTime).toBe('15:48')
      expect(max.entryDate, 'BR-5: the day of the IN punch').toBe('2026-07-30')
    })

    it('the three over-24h person-days: 49 on 2026-07-29 (86,460 s), 50 on 2026-07-29 (86,580 s) and 50 on 2026-07-04 (86,460 s) — margins of 60, 180 and 60 seconds over 86,400, and no others (PD-136)', () => {
      const zaghloulDays = sumByEntryDate(pairOldestPlausible(punchesOf(ZAGHLOUL)))
      const bayariDays = sumByEntryDate(pairOldestPlausible(punchesOf(BAYARI)))

      expect(zaghloulDays.get('2026-07-29')).toBe(86_460) // 43,140 + 43,320
      expect(bayariDays.get('2026-07-29')).toBe(86_580) // 43,320 + 43,260
      expect(bayariDays.get('2026-07-04')).toBe(86_460) // 44,160 + 42,300

      // And these are the ONLY three across both men's whole month — the case's whole point is
      // two individually-innocent ~12h spans, never one long one, tipping ONE day past 24h.
      const over24 = [...zaghloulDays.values(), ...bayariDays.values()].filter((s) => s > 86_400)
      expect(over24).toHaveLength(3)
    })
  })

  describe('the pair stays at its exact seconds — PairingService, P3-T07 (one heavy corpus import, PD-147/R-21)', () => {
    it("imports أيمن دويرج's own July punches once; the future PairingService forms his 25.8667h span untouched, flagged, and never auto-closed", async () => {
      // ---- setup: PD-133's precondition — SITE scope, never device (DECISIONS.md:316) ----
      //
      // Pairing (spec.md §2.6) operates on `person` alone — its pseudocode never reads a
      // contract — so this file does not seed one (`c3`'s own note, `withContract: false`).
      const org = await seedOrgFixture()
      await ensureCorpusDevicesFixture({ siteId: org.siteId })
      const identities = await seedCorpusIdentitiesFixture({
        kind: 'biotime_id',
        values: [AYMAN],
        scope: { siteId: org.siteId }, // PD-133 — device scope quarantines his WHOLE month
        siteId: org.siteId,
        withContract: false,
      })
      const ayman = identities.get(AYMAN)
      if (!ayman) {
        throw new Error(
          `أيمن دويرج (biotime_id ${AYMAN}) has no seeded identity — a fixture error, not a red test.`,
        )
      }

      // ---- the one heavy import (PD-147/R-21) ----
      const aymanPunches = punchesOf(AYMAN)
      const written = await seedCorpusPunchesFixture(aymanPunches, {
        siteId: org.siteId,
        personBy: (biotimeId) => identities.get(biotimeId)?.personId ?? null,
      })
      // Green today — fixture-level facts, not the system under test. أيمن's 63 punches share
      // no natural key with `TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`' three rows (ids 13, 61, 8).
      expect(written.inserted).toBe(aymanPunches.length)
      expect(written.alreadyPresent).toBe(0)
      const { rows: unresolved } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM punch_event
          WHERE import_batch_id = $1 AND person_id IS NULL`,
        [written.importBatchId],
      )
      expect(Number(unresolved[0]?.n)).toBe(0)

      // ---- the future correct behaviour: PairingService, P3-T07 ----
      //
      // `createPairingService()` throws `owedBy('PairingService', 'P3-T07')` today — every
      // assertion below is written against what `.pair()` will return once P3-T07 lands, never
      // against today's absence.
      const pairing = createPairingService()
      const summary = await pairing.pair(written.importBatchId, 'oldest_plausible')
      expect(summary.rule).toBe('oldest_plausible')
      // PD-128 (see the file header): `written.importBatchId` has been through NO cleaning
      // station — `CleaningEngine` is never constructed in this it(). 11 is therefore the
      // PRE-cleaning count. Station B (spec.md §2.5's 5-minute noise-pair discard) would remove
      // أيمن's own rows 650/651 (2026-07-21 17:15, 0 s apart) and 661/662 (2026-07-16 06:43→06:44,
      // 60 s apart), which RAISES this to 12 and replaces the 93,120 s max below with 132,300 s —
      // a P3-T07 implementer composing clean-then-pair (as `pairing-rate.spec.ts` does) should
      // expect that number here, not this one.
      expect(
        summary.over_20h_spans_flagged,
        "PD-136: eleven of the corpus's thirteen over-20h spans belong to أيمن دويرج alone",
      ).toBe(11)

      // ---- the record stays at the exact seconds — never capped at 20h, never at a roster's 12 ----
      const { rows: aymanPair } = await ownerPool().query<{
        id: string
        duration_seconds: number
        crosses_midnight: boolean
      }>(
        `SELECT id, duration_seconds, crosses_midnight
           FROM punch_pair
          WHERE person_id = $1 AND entry_date = $2::date`,
        [ayman.personId, '2026-07-30'],
      )
      expect(aymanPair, 'the 30→31 July span must be exactly one pair, never split').toHaveLength(1)
      expect(aymanPair[0]?.duration_seconds, "25.8667h, exact — the case's whole point").toBe(93_120)
      expect(aymanPair[0]?.crosses_midnight).toBe(true)
    })
  })

  describe('the alert fires beside the record, at the exact seconds — AlertsService, P3-T08 (PD-136, PD-137, PD-152)', () => {
    it('49 on 2026-07-29, 50 on 2026-07-29 and 50 on 2026-07-04 each raise over_24h_person_day at their own exact seconds, with blocks_close = false', async () => {
      // ---- the real rule layer, so `blocks_close` resolves for real rather than being
      // ---- assumed (PD-152, DECISIONS.md:350) ----
      await seedAttendanceRuleLayer()

      const org = await seedOrgFixture()
      const identities = await seedCorpusIdentitiesFixture({
        kind: 'biotime_id',
        values: [ZAGHLOUL, BAYARI],
        scope: { siteId: org.siteId },
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
      })
      const zaghloul = identities.get(ZAGHLOUL)
      const bayari = identities.get(BAYARI)
      if (!zaghloul || !bayari) {
        throw new Error('الزغول/البياري have no seeded identity — a fixture error, not a red test.')
      }
      if (!zaghloul.contractId || !bayari.contractId) {
        throw new Error(
          'الزغول/البياري have no seeded contract — withContract defaults true, so this is a ' +
            'fixture error, not a red test.',
        )
      }

      // ---- PD-137's precondition (DECISIONS.md:325): cover, or the payable gate withholds
      // ---- every second silently and the flag never fires ----
      await seedRosterCoverFixture({
        contractIds: [zaghloul.contractId, bayari.contractId],
        period: '2026-07',
      })

      // ---- the exact seconds, independently verified above from the raw corpus (CONVENTIONS
      // ---- §5) — never this file's own invention, and never re-derived through pairing, which
      // ---- this half does not need (see the file header) ----
      const zaghloulRecord = await seedAttendanceRecordFixture({
        employmentContractId: zaghloul.contractId,
        departmentId: org.openDepartmentId,
        entryDate: '2026-07-29',
        deviceSeconds: 86_460,
        payableSeconds: 86_460,
      })
      expect(
        zaghloulRecord.outOfRoster,
        'PD-137: an out-of-roster record withholds payable to 0 and the alert never fires',
      ).toBe(false)

      const bayariRecord29 = await seedAttendanceRecordFixture({
        employmentContractId: bayari.contractId,
        departmentId: org.openDepartmentId,
        entryDate: '2026-07-29',
        deviceSeconds: 86_580,
        payableSeconds: 86_580,
      })
      expect(bayariRecord29.outOfRoster).toBe(false)

      const bayariRecord04 = await seedAttendanceRecordFixture({
        employmentContractId: bayari.contractId,
        departmentId: org.openDepartmentId,
        entryDate: '2026-07-04',
        deviceSeconds: 86_460,
        payableSeconds: 86_460,
      })
      expect(bayariRecord04.outOfRoster).toBe(false)

      // ---- the future correct behaviour: AlertsService, P3-T08 ----
      //
      // `createAlertsService()` throws `owedBy('AlertsService', 'P3-T08')` today — every
      // assertion below is written against what `.personDay()` will return once P3-T08 lands.
      const alerts = createAlertsService()
      const legalEntityId = await defaultLegalEntityId()

      const zaghloulAlerts = await alerts.personDay(zaghloul.personId, '2026-07-29', legalEntityId)
      const zaghloulAlert = zaghloulAlerts.find((a) => a.kind === 'over_24h_person_day')
      expect(zaghloulAlert, 'الزغول 2026-07-29: 86,460 s must raise over_24h_person_day').toBeDefined()
      expect(zaghloulAlert?.person_id).toBe(zaghloul.personId)
      expect(zaghloulAlert?.entry_date).toBe('2026-07-29')
      expect(zaghloulAlert?.total_seconds).toEqual({ seconds: 86_460 })
      expect(zaghloulAlert?.threshold_seconds).toEqual({ seconds: 86_400 })
      expect(zaghloulAlert?.severity).toBe('critical')
      expect(zaghloulAlert?.blocks_close, 'PD-152: person-day kinds default to false').toBe(false)
      expect(zaghloulAlert?.review_queue_item_id, 'a queue item was raised beside the flag').not.toBeNull()
      expect(zaghloulAlert?.contributions, 'one attendance_record, one contribution').toHaveLength(1)

      const bayariAlerts29 = await alerts.personDay(bayari.personId, '2026-07-29', legalEntityId)
      const bayariAlert29 = bayariAlerts29.find((a) => a.kind === 'over_24h_person_day')
      expect(bayariAlert29, 'البياري 2026-07-29: 86,580 s must raise over_24h_person_day').toBeDefined()
      expect(bayariAlert29?.total_seconds).toEqual({ seconds: 86_580 })
      expect(bayariAlert29?.threshold_seconds).toEqual({ seconds: 86_400 })
      expect(bayariAlert29?.blocks_close).toBe(false)

      const bayariAlerts04 = await alerts.personDay(bayari.personId, '2026-07-04', legalEntityId)
      const bayariAlert04 = bayariAlerts04.find((a) => a.kind === 'over_24h_person_day')
      expect(bayariAlert04, 'البياري 2026-07-04: 86,460 s must raise over_24h_person_day').toBeDefined()
      expect(bayariAlert04?.total_seconds).toEqual({ seconds: 86_460 })
      expect(bayariAlert04?.blocks_close).toBe(false)
    })
  })
})
