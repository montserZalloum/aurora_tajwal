import { describe, expect, it } from 'vitest'
import {
  NAJEH_MONTH_CROSSING,
  PHOSPHATE_FINGERPRINT_IDS,
  TADAMON_FINGERPRINT_IDS,
  TRANSACTION_JULY,
  TRANSACTION_JULY_NATURAL_KEY_COLLISIONS,
  ammanInstant,
} from '../../fixtures/corpus/index.js'
import {
  ensureCorpusDevicesFixture,
  seedCorpusIdentitiesFixture,
  seedCorpusPunchesFixture,
} from '../../fixtures/p3/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { createPairingService } from '../../../src/operations/attendance/index.js'
import { toBusinessDate } from '../../../src/platform/time.js'
import { ownerPool } from '../../setup.js'

/**
 * C3 — shifts that cross midnight, and the nine of them that cross July into August
 * (requirements.md §10's C3 row, line 497; gate.md §2's `c3-midnight-month-crossing` row and
 * §2a's correction of it, PD-119).
 *
 * ## What this file is really guarding
 *
 * requirements.md and gate.md §2 both say «260 midnight-crossing pairs». **That number is
 * wrong, and the correction is the whole point of this file (PD-119, gate.md §2a).** It is
 * **263** under the naive one-slot state machine and **265** under spec §2.6's rule (close
 * against the OLDEST pending check-in within a 20 h window — PD-134 rewrote §2.6's own
 * pseudocode to this after the previous block's single-slot-overwrite branch turned out to
 * silently delete nine real punches). The two numbers differ for a reason that is money, not
 * noise: a forgotten check-out leaves an in-punch pending across a day boundary, and WHICH
 * in-punch the next check-out consumes decides WHICH DAY the shift is credited to — BR-5. Every
 * assertion below names its rule; a count named without its rule asserts nothing (PD-119).
 *
 * **AND EVERY ASSERTION ALSO NAMES ITS CLEANING STATION (PD-128).** `TRANSACTION_JULY.expected`
 * is a scan of the FILE, before any cleaning runs. The two counts do not survive the pipeline
 * the same way: **263 SURVIVES cleaning station A** (collapsing same-state duplicates changes
 * nothing about which check-out consumes which check-in — the 45 collapsible pairs share an
 * identical timestamp with the row they duplicate, so removing one never changes a pairing
 * decision) **and only moves at station B** (discarding the 13 noise pairs removes a real
 * candidate from the pending list and CAN flip which check-in a later check-out consumes — PD-128
 * says this residue is 264, the opposite of what happens to `c1`'s 148, which dies at station A
 * and is unaffected by station B). **This file asserts the pre-station-B number only** — it seeds
 * a batch that has been through NO `CleaningEngine` run at all (every row is at its default
 * `cleaning_state = 'kept'`), which is where 263/265 hold exactly as they hold on the file, per
 * PD-128's own «survives station A» finding. The post-cleaning residue (264) needs `CleaningEngine`
 * — a second not-yet-implemented service — composed with `PairingService`, and it is not asserted
 * here: it is not a field the committed corpus JSON pins (unlike 263/265/9, which are literal
 * `TRANSACTION_JULY.expected` fields), and composing two unimplemented services to chase an
 * unpinned number would be asserting a number nobody but this ledger computed, which CONVENTIONS
 * §5 forbids. `no-silent-cleaning.spec.ts` owns that reconciliation.
 *
 * **BOUNDARY AGAINST SIBLING SPECS, so this file does not re-prove what has its own file:**
 * the 148-unpaired residue and its 12+56+80 decomposition, the 45/48 duplicate-collapse identity,
 * and the 706-shift invariant under the ONE-SLOT machine are `c1-cleaning-parameters.spec.ts`'s
 * numbers (PD-105, PD-128, PD-134); the full clean→pair reconciliation is
 * `no-silent-cleaning.spec.ts`'s; the ≥99 % roster-aware pairing rate is `pairing-rate.spec.ts`'s
 * (PD-129); a badge whose validity edge falls on the shift is `resolution-entry-date.spec.ts`'s.
 * This file asserts exactly three things: the two rules' aggregate midnight/month counts, BR-5's
 * date arithmetic, and ناجح's own pair.
 *
 * **PD-134's invariant, asserted only where the corpus pins a number for it.** «The shift count
 * is invariant between a one-slot and a list machine — both give 706, because a check-out pairs
 * iff at least one unconsumed check-in precedes it.» `TRANSACTION_JULY.expected.oldest_plausible
 * .shifts` pins 706 for the LIST machine (`oldest_plausible`) and this file asserts it as a bonus
 * check on `PairingSummary.pairs_created`; the corpus JSON carries no equivalent `shifts` field
 * for the naive/one-slot machine, so this file does NOT assert 706 there — doing so would be
 * asserting a number this file, not the corpus, computed.
 *
 * **PD-133 is a precondition, not a footnote.** `biotime_id` is scoped to the SITE (BioTime
 * numbering is per-installation, and Phosphate's two readers are one installation): **17 of the
 * 37 ids punch on both `BRMC220860113` (156 punches) and `BRMC225360022` (1,404 punches)**, so a
 * DEVICE-scoped identity would quarantine 156 punches as `unknown_badge` — 10 % of the month —
 * and every count below would be wrong for a reason that has nothing to do with pairing.
 * `seedCorpusIdentitiesFixture`'s `{kind:'biotime_id', scope:{siteId}}` shape makes the wrong
 * pairing a type error, not merely a convention.
 *
 * **PD-105 / PD-131 — the 37, and why it is not the 36 several places in the tree still say.**
 * The July export has 37 section headers and 37 distinct BioTime ids: 34 Phosphate rows
 * (`PHOSPHATE_FINGERPRINT_IDS`) plus the three «يوجد بصمه» employees settled on Tadamon's own
 * salary sheet — ids 8, 65, 68 (`TADAMON_FINGERPRINT_IDS`) — who have no devices of their own and
 * resolve through Phosphate's (FR-ATT-13). **This is a THIRD, different 36 from `c8`'s** —
 * `TADAMON_SITE_VS_SALARY.rows.length`, a true count of Tadamon's salary rows that PD-131 says
 * must NOT be "corrected" to 37. Every one of the 37 ids must resolve for 263/265 to reproduce:
 * a punch that quarantines drops out of every person's pairing stream and changes which check-out
 * consumes which check-in for the person on either side of it.
 *
 * **PD-147 / R-21 — ONE `it()` for the heavy import.** `test/setup.ts` truncates every business
 * table before EACH test, not each file, so a `beforeAll` importing 1,557 punches would be gone
 * before the first assertion runs. The corpus-only and date-arithmetic checks below need no
 * database at all and are ordinary, cheap `it()`s; only the real-pairing-engine block below pays
 * for the import, once.
 *
 * **WHERE THE RED COMES FROM.** `createPairingService()` (`operations/attendance/index.ts`)
 * throws `owedBy('PairingService', 'P3-T07')` synchronously — P3-T07 owns resolution, cleaning
 * and pairing. Every assertion below the call is written against the FUTURE correct payload
 * (the 200/response shape `PairingService.pair()` will one day return, and the `punch_pair` row
 * it will have written) and therefore fails TODAY at that throw, not at a bare
 * `expect(...).toThrow()` — the trap this brief warns about twice.
 *
 * **A REPORTED GAP, not fixed here (`api/src/operations/attendance/index.ts` is frozen for the
 * wave).** `PairingSummary` carries `crosses_midnight: number` but no `month_crossings` field,
 * so «9 cross July→August» cannot be read off a `PairingSummary` the way «263/265 cross
 * midnight» can. This file asserts the 9 directly from `TRANSACTION_JULY.expected` (a legitimate,
 * named corpus source) and proves the concrete case of it — ناجح's own shift — against the real
 * `punch_pair` row instead of against an aggregate the interface does not expose.
 *
 * **A SECOND REPORTED GAP.** `requirements.md:497`'s C3 row still reads «260 midnight-crossing
 * pairs», uncorrected — `gate.md`'s own §2 carries the same stale 260 beside its §2a correction,
 * by that section's own convention (the wrong number stays, the correction sits beside it); the
 * requirements doc has no equivalent §2a and nowhere records that 260 is wrong. Not fixed here —
 * `docs/` is out of this brief's file list — but recorded in the task report.
 */
describe('C3 — shifts across midnight and the July→August boundary (requirements.md §10, line 497)', () => {
  describe('the corpus itself — no database, both rules named (PD-119)', () => {
    it('the 37 BioTime employees are exactly Phosphate\'s 34 plus Tadamon\'s 3 (PD-105, PD-131)', () => {
      // Named source for the population every count below depends on: if this ever drifts, the
      // 263/265 assertions below would be silently seeding the wrong crowd rather than failing
      // where the drift actually happened.
      expect(PHOSPHATE_FINGERPRINT_IDS).toHaveLength(34)
      expect(TADAMON_FINGERPRINT_IDS).toHaveLength(3)
      const combined = new Set<string>([...PHOSPHATE_FINGERPRINT_IDS, ...TADAMON_FINGERPRINT_IDS])
      expect(combined.size, 'the two id sets must be disjoint — 34 + 3, never fewer').toBe(37)
      const fromEmployees = new Set(TRANSACTION_JULY.employees.map((e) => e.biotime_id))
      expect(fromEmployees).toEqual(combined)
    })

    it('263 pairs cross midnight under the naive machine, 265 under §2.6\'s oldest-pending rule, 9 cross July→August under either (PD-119)', () => {
      // Both under TRANSACTION_JULY.expected — the FILE's own pre-cleaning scan, not a number
      // this file or its implementation computed (CONVENTIONS §5).
      expect(TRANSACTION_JULY.expected.midnight_crossings).toBe(263)
      expect(TRANSACTION_JULY.expected.month_crossings).toBe(9)
      expect(TRANSACTION_JULY.expected.oldest_plausible.midnight_crossings).toBe(265)
      // Named separately from the naive month-crossing count, even though the two numbers are
      // numerically equal — CONVENTIONS §5 forbids assuming an unstated invariant, and the fact
      // that discarding-vs-keeping stray check-ins moves the MIDNIGHT count but not the MONTH
      // count on this corpus is itself worth a reader noticing rather than a shared literal.
      expect(TRANSACTION_JULY.expected.oldest_plausible.month_crossings).toBe(9)
    })

    it('exactly three punches share a natural key, all zero-gap — 1560 = 1557 + 3 (PD-128)', () => {
      // The precondition for the two counts above surviving the import at all: the database can
      // only ever hold 1,557 of the file's 1,560 rows, and this file's heavy `it()` below imports
      // the corpus expecting exactly this closure.
      expect(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS).toHaveLength(3)
      expect(TRANSACTION_JULY.punches).toHaveLength(1560)
      for (const collision of TRANSACTION_JULY_NATURAL_KEY_COLLISIONS) {
        expect(collision.at).toContain('2026-07-03')
      }
    })

    it('ناجح (biotime_id 10) is credited to 31 July, never to 1 August — BR-5, in Asia/Amman via platform/time.ts', () => {
      // Pure date arithmetic, no database: `ammanInstant()` is the corpus's own instant
      // constructor (the same one `seedCorpusPunchesFixture` uses at import time) and
      // `toBusinessDate()` is the ONE place CONVENTIONS §3 allows a business date to be derived.
      // ناجح's in-punch and its entry_date already agree in the fixture (both 31 July) — the
      // assertion that matters is the CONTRAST against the out-punch's own local date (1 August),
      // which is what «credited to 31 July» (requirements.md:497) and BR-5 are actually about:
      // the entry day is the day of the FIRST entry punch of the shift, never the punch that
      // happens to close it.
      const inInstant = ammanInstant(NAJEH_MONTH_CROSSING.in.date, NAJEH_MONTH_CROSSING.in.time)
      const outInstant = ammanInstant(NAJEH_MONTH_CROSSING.out.date, NAJEH_MONTH_CROSSING.out.time)
      const entryDayOfFirstPunch = toBusinessDate(new Date(inInstant))
      const localDayOfClosingPunch = toBusinessDate(new Date(outInstant))

      expect(entryDayOfFirstPunch).toBe(NAJEH_MONTH_CROSSING.entry_date) // '2026-07-31'
      expect(localDayOfClosingPunch).toBe(NAJEH_MONTH_CROSSING.out.date) // '2026-08-01'
      expect(entryDayOfFirstPunch, 'BR-5: credited to the IN day, not the OUT day').not.toBe(
        localDayOfClosingPunch,
      )
    })
  })

  describe('the real pairing engine — PairingService, P3-T07 (one heavy corpus import, PD-147/R-21)', () => {
    it(
      'imports the full July export once and reproduces both rules\' counts and ناجح\'s own pair',
      async () => {
        // ---- setup: the population the corpus's own counts assume (PD-133, PD-105) ----
        //
        // `withContract: false` deliberately: pairing (spec.md §2.6) operates on `person` alone —
        // its pseudocode never reads a contract — so seeding phase-1's whole org/lookups catalogue
        // for 37 people here would be weight this file's own case does not need. Attribution to a
        // contract is station C (§2.7) and belongs to `attribution-chain.spec.ts`.
        const org = await seedOrgFixture()
        await ensureCorpusDevicesFixture({ siteId: org.siteId })
        const identities = await seedCorpusIdentitiesFixture({
          kind: 'biotime_id',
          values: [...PHOSPHATE_FINGERPRINT_IDS, ...TADAMON_FINGERPRINT_IDS],
          scope: { siteId: org.siteId }, // PD-133: SITE scope, never DEVICE, for biotime_id
          siteId: org.siteId,
          withContract: false,
        })

        // ---- the one heavy import (PD-147/R-21) ----
        const written = await seedCorpusPunchesFixture(TRANSACTION_JULY.punches, {
          siteId: org.siteId,
          personBy: (biotimeId) => identities.get(biotimeId)?.personId ?? null,
        })

        // The closed identity PD-128 is built on: 1,560 offered, 1,557 landed, 3 already present
        // (the byte-identical collisions the natural key refuses). Green today — this is a
        // fixture-level fact, not the system under test.
        expect(written.inserted + written.alreadyPresent).toBe(TRANSACTION_JULY.punches.length)
        expect(written.alreadyPresent).toBe(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)
        expect(written.inserted).toBe(
          TRANSACTION_JULY.punches.length - TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length,
        )

        // Every one of the 37 ids must have resolved (PD-133) — an unresolved punch quarantines
        // and drops out of its person's pairing stream, which would silently change 263/265 for a
        // reason that has nothing to do with pairing. Also green today.
        const { rows: unresolved } = await ownerPool().query<{ n: string }>(
          `SELECT count(*)::text AS n FROM punch_event
            WHERE import_batch_id = $1 AND person_id IS NULL`,
          [written.importBatchId],
        )
        expect(Number(unresolved[0]?.n)).toBe(0)

        // ---- the future correct behaviour: PairingService, both rules named (PD-119) ----
        //
        // `createPairingService()` throws `owedBy('PairingService', 'P3-T07')` today — every
        // assertion below is written against what `.pair()` will return once P3-T07 lands, never
        // against today's absence.
        const service = createPairingService()

        const naive = await service.pair(written.importBatchId, 'naive')
        expect(naive.rule).toBe('naive')
        // 263 SURVIVES cleaning station A (see the file header) — this batch has been through no
        // `CleaningEngine` run at all, which is exactly where PD-128 says that survival holds.
        expect(naive.crosses_midnight).toBe(TRANSACTION_JULY.expected.midnight_crossings)

        const oldest = await service.pair(written.importBatchId, 'oldest_plausible')
        expect(oldest.rule).toBe('oldest_plausible')
        expect(oldest.crosses_midnight).toBe(
          TRANSACTION_JULY.expected.oldest_plausible.midnight_crossings,
        )
        // PD-134's shift-count invariant, asserted only where the corpus pins a number for it —
        // see the file header for why the naive rule gets no equivalent assertion.
        expect(oldest.pairs_created).toBe(TRANSACTION_JULY.expected.oldest_plausible.shifts)

        // ---- ناجح's own pair: gate.md §1's reference, requirements.md:497's worked example ----
        const najehIdentity = identities.get(NAJEH_MONTH_CROSSING.biotime_id)
        if (!najehIdentity) {
          throw new Error(
            `ناجح (biotime_id ${NAJEH_MONTH_CROSSING.biotime_id}) has no seeded identity — ` +
              'PHOSPHATE_FINGERPRINT_IDS and the corpus have drifted apart.',
          )
        }
        const { rows: najehPairs } = await ownerPool().query<{
          entry_date: string
          duration_seconds: number
          crosses_midnight: boolean
        }>(
          `SELECT entry_date::text, duration_seconds, crosses_midnight
             FROM punch_pair
            WHERE person_id = $1 AND entry_date = $2::date`,
          [najehIdentity.personId, NAJEH_MONTH_CROSSING.entry_date],
        )
        expect(najehPairs, 'ناجح 31 Jul → 1 Aug must be exactly one pair, on 31 July').toHaveLength(1)
        expect(najehPairs[0]?.duration_seconds).toBe(NAJEH_MONTH_CROSSING.duration_seconds) // 44160
        expect(najehPairs[0]?.crosses_midnight).toBe(true)
      },
    )
  })
})
