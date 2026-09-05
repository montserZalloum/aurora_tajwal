import { describe, expect, it } from 'vitest'
import { createCleaningEngine, createPairingService } from '../../../src/operations/attendance/index.js'
import {
  PHOSPHATE_FINGERPRINT_IDS,
  PHOSPHATE_JULY_CELLS,
  TADAMON_FINGERPRINT_IDS,
  TRANSACTION_JULY,
  TRANSACTION_JULY_NATURAL_KEY_COLLISIONS,
  presenceDifferences,
} from '../../fixtures/corpus/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { JULY, phosphateSecondsOn, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureCorpusDevicesFixture,
  seedAttendanceRuleLayer,
  seedCorpusIdentitiesFixture,
  seedCorpusPunchesFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md`:51, verbatim: «**≥ 99 %**: importing `transaction-july.json` with the Phosphate
 * July roster (phase 2 fixtures) and roster-aware pairing, the person-days derived from pairs
 * match `phosphate-july-cells.json` in ≥ 99 % of the cells matched by the verification unit
 * (99.6 % observed); the auto-pair rate without human review is recorded». PRD §9's own gate
 * line: «pairing ≥99% against `Transaction_July`». `gate.md` §2a's PD-129 correction of the
 * row's missing denominator. This is that test.
 *
 * ## No task's «tests to make green» column names this file, and that is worth saying plainly
 *
 * This is the PRD §9 headline metric — the number the whole phase is judged on — and
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md`'s wave plan (§D) simply lists the file
 * under "Wave 2" with no owning task named beside it, unlike every sibling row in that table.
 * The reason is structural, not an oversight: the gate row needs the WHOLE pipeline — import
 * (P3-T05), cleaning and pairing (P3-T07), and (per T03a's own task assignment) attribution and
 * the payable layer (P3-T08) — and T03a records the file against P3-T08 as "the last of the
 * four" to land. **A spec whose owner is implicit is a spec nobody greens**, so this header
 * says it once, loudly, rather than leaving the next reader to infer it from an absent row.
 *
 * A narrower and, on inspection, more useful fact for whoever picks this file up: the RATIO
 * this file actually measures — "the person-days derived from pairs" — is read straight off
 * `punch_pair` (station B, §2.1), which `PairingService` alone writes. It does not need
 * `attendance_record` (station C/D, P3-T08's `AttributionService`/`PayableService`) at all, and
 * this file's own "WHERE THE RED COMES FROM" section below names only P3-T07 (and P3-T05's
 * import path, which this file also bypasses — see below). **Recorded as a possible drift
 * between T03a's task-ownership table and this file's actual dependency graph, not corrected
 * here** (`docs/` is out of this file's brief): the day P3-T07 lands, this file's own gate
 * should already be measurable, before P3-T08 does anything.
 *
 * ## THE DENOMINATOR IS THE WHOLE RULING (PD-129) — and there are two, both real
 *
 * `gate.md`'s "99.6 % observed" names no denominator, and CONVENTIONS §5 is explicit that a
 * ratio with no named denominator asserts nothing — two wrong numbers can produce the same
 * percentage. PD-129 gives TWO candidates and both reproduce **exactly** against the corpus
 * (verified independently while writing this file, not merely copied from the ruling):
 *
 *   - **1,054** = 34 ids (`PHOSPHATE_JULY_CELLS.biotime_id_to_row`'s own key count) × 31 July
 *     days → **99.62 %** with the four named differences below. This is the number this file
 *     asserts as its gate, because it rounds to "99.6 %" — the figure `gate.md` actually quotes.
 *   - **602** = the union of presence days (device ∪ sheet) over the same 34 ids → **99.34 %**,
 *     computed here from the corpus's own two arrays (never hand-typed — CONVENTIONS §5) and
 *     stated beside the first so a reader cannot reach "≈99.6 %" by pairing a wrong numerator
 *     with a wrong denominator and never notice.
 *
 * ## THE MEASURED DAY UNIVERSE MUST BE JULY-ONLY, same as the reference it is checked against
 *
 * Both denominators above are built from `PHOSPHATE_JULY_CELLS`/`presence_by_biotime_day`, which
 * carry ONLY July's 31 days (`presenceDifferences()` has nothing to say about August). But
 * `TRANSACTION_JULY.window` runs `2026-07-01` → `2026-08-01` (PD-161) and the export carries 40
 * real punches dated `2026-08-01` — accepted on import, per PD-161, not rejected — 35 of them on
 * Phosphate-sheet ids. Eight of those ids (verified against the corpus while writing this fix)
 * form a COMPLETE in→out pair lying entirely inside `2026-08-01`, and every one of the eight also
 * has `1 July` marked worked on the sheet. A day extracted from `entry_date` by slicing the
 * day-of-month alone — with no month check — reads such a pair as `day = 1` and credits it to
 * **1 July**, which both masks whatever the real July-1 pairing outcome is for that id AND
 * borrows a cell success from a day the numerator was never supposed to look at. So the numerator
 * query below is windowed to `TRANSACTION_JULY.window` (the corpus's own bounds, not a hand-typed
 * literal) and the loop that turns rows into days RE-CHECKS the same bound before extracting a
 * day number, so a predicate that regresses later fails LOUDLY here rather than quietly
 * re-admitting 1 August into 1 July's cell. This is what makes the measured ratio's day universe
 * the SAME set the 99.62 % reference above is computed over — without it the two are not
 * comparable at all, only coincidentally close.
 *
 * ## PD-131 — THE POPULATION IS 34, and there are two OTHER 36-shaped numbers that are not it
 *
 * `PHOSPHATE_JULY_CELLS.biotime_id_to_row` has **34** keys: the Phosphate salary sheet's own
 * population, and the ratio's denominator. `TRANSACTION_JULY`'s EXPORT carries **37** distinct
 * BioTime ids — the 34 Phosphate ids plus three «يوجد بصمه» employees settled on **Tadamon's**
 * salary sheet (ids 8, 65, 68, `TADAMON_FINGERPRINT_IDS`, FR-ATT-13) who punch on Phosphate's
 * devices but have no row of their own on the Phosphate sheet. PD-131 records that three
 * different "36"s exist in this tree and only one of them is wrong (`TADAMON_SITE_VS_SALARY
 * .rows.length` — c8's 36 — is TRUE and must not be "corrected"). **A found, unfixed instance
 * of exactly that trap, reported rather than corrected here:** `spec.md` §6's own fixture note
 * (currently line 477, not the `:456` PD-131 cites — the file has grown since) still reads "the
 * daily attendance cells of `Phosphate_Salary_7_2026.xlsx` for the **36** BioTime employees",
 * uncorrected. `gate.md` §2a's own row files this under the SAME "36 → 37" fix it applies to
 * `c3`'s population count — but `phosphate-july-cells.json` **is** the Phosphate salary sheet,
 * and its own population (`biotime_id_to_row`) is 34, not 37: the three Tadamon ids have no row
 * in this JSON at all. Applying "→ 37" to this specific sentence would make it wrong in the
 * OTHER direction from today's "36". Neither number has been checked against the file this
 * paragraph seeds.
 *
 * This file nonetheless seeds identities for the full **37** — `spec.md` §6's own instruction
 * ("the tests create their own person + `person_identifier` … for the 37 BioTime IDs") and the
 * literal scope of "importing `transaction-july.json`" — and narrows to the 34-id Phosphate
 * population only when comparing against `phosphate-july-cells.json`. `c3-midnight-month-
 * crossing.spec.ts` already proves the 34+3=37 split in full; this file asserts only the one
 * fact it depends on (34) and does not re-prove the rest.
 *
 * ## PD-133 / R-1 — the trap that matters more here than anywhere else in the phase
 *
 * `biotime_id` is scoped to the **SITE**, never the device. Both Phosphate readers are one
 * BioTime installation at one site: **1,404 punches on `BRMC225360022`, 156 on
 * `BRMC220860113`, and 17 of the 37 ids punch on both**. A DEVICE-scoped identity quarantines
 * the 156 (10 % of the month) as `unknown_badge`, and this file could not reach ≥ 99 % no
 * matter how correct the pairing engine is — for a reason that has nothing to do with pairing.
 * `seedCorpusIdentitiesFixture`'s `{kind: 'biotime_id', scope: {siteId}}` shape makes the wrong
 * pairing a compile error, not merely a convention; this file uses it and no other path.
 *
 * ## PD-128 — the cleaning station, the pairing rule, and why there is no `preCleaning` mode
 *
 * Every count in this phase names its cleaning station and its pairing rule, because the two
 * numbers this ruling is about do not die at the same station. `PairingService` deliberately
 * has NO `preCleaning` flag — it reads `punch_event`, which the natural key already narrows to
 * 1,557 of the corpus's 1,560 rows (PD-128), so a flag toggling "pre-cleaning" behaviour would
 * still never see the file's own 1,560/48/148. **Unlike `c3-midnight-month-crossing.spec.ts`**,
 * which deliberately imports UNCLEANED punches to prove PD-128's "263 survives cleaning station
 * A" claim, this file runs the FULL pipeline — `CleaningEngine.clean()` THEN
 * `PairingService.pair(batchId, 'oldest_plausible')` — because the ≥99 % figure is a
 * post-pipeline production quality bar (PRD §9), not a raw-file survival count. This file does
 * NOT re-assert `c1`'s 45/48 collapse identity or `no-silent-cleaning`'s JOIN invariant; it
 * only needs cleaning to have RUN so that `oldest_plausible` pairs over the cleaned set.
 *
 * ## "The Phosphate July roster (phase 2 fixtures)" — what this file builds, and what it cannot
 *
 * `gate.md`'s row names a roster because §2.6's `roster_window` confidence needs one to
 * disambiguate a same-state punch the state machine alone cannot read. **No committed fixture
 * anywhere in this tree maps a corpus `biotime_id` to one of `PHOSPHATE.patterns`' eight named
 * codes** (`A1`…`B4`, phase 2's own `phosphate-roster-2026.json` — grepped `api/db/seed` and
 * `packages/seed-data` for any such link; there is none). Inventing one would be assigning each
 * of the 34 real Phosphate employees a fictional shift rotation this file has no evidence for,
 * which CONVENTIONS §5 forbids as surely as inventing a punch would. What IS sourced from the
 * corpus: every one of `PHOSPHATE`'s eight patterns runs a **12-hour** work day (43,200 s),
 * never Phosphate's shift-type files' 8 h "office" default — asserted below via
 * `phosphateSecondsOn`. So this file covers the 34 Phosphate contracts for the whole of July
 * with `seedRosterCoverFixture({hours: 12, restWeekdays: []})` — a uniform cover, not each
 * employee's own rotation, sourced and reported as a limitation rather than silently assumed.
 *
 * ## "The auto-pair rate without human review is recorded" — a second, separate number
 *
 * This is not the same claim as the ≥99 % ratio; gate.md §5 requires it recorded in `STATUS.md`
 * beside the ratio, so a spec that computes it and discards it leaves the gate unable to close.
 * `PairingSummary` has no such field directly, but it is exactly derivable: a pair that is
 * `over_20h_span`-flagged (spec.md §2.5) is formed automatically but ALSO raises an
 * `over_20h_span` review-queue item, so it is NOT "without human review". The rate this file
 * computes and prints is therefore **the share of pairs formed with no queue item raised** —
 * `(pairs_created − over_20h_spans_flagged) / pairs_created`, in exactly those words — and it
 * is asserted only as a sane percentage (no golden number exists for it; it is the pipeline's
 * own output, not a corpus fact) and printed so a person running this suite can transcribe it.
 *
 * ## Where the red comes from
 *
 * `createCleaningEngine()` throws `owedBy('CleaningEngine', 'P3-T07')` **synchronously**, the
 * first owed call this file makes — so `PairingService` is never reached today. Every assertion
 * from that call onward is written against the FUTURE correct payload (the real
 * `PairingSummary`, the real `punch_pair` rows) and is unreached until P3-T07 lands; it then
 * turns green with no edit to this file. The import itself does NOT go through the owed
 * `PunchSourceRunner` port (P3-T05) — `spec.md` §6 says the JSON is the test input and the
 * fixture (`seedCorpusPunchesFixture`) is the sanctioned path for that, exactly as `c1`, `c3`
 * and `no-silent-cleaning` already use it; that choice is why this file's only red is P3-T07's.
 *
 * ## PD-147 / R-21 — ONE `it()` for the heavy import, and why
 *
 * `test/setup.ts` truncates every business table before EACH test, not each file. A `beforeAll`
 * that imported the corpus once would be gone before the first `it()` ran. The corpus-only
 * checks below need no database and are ordinary, cheap `it()`s; only the real-pipeline block
 * pays for the import, once.
 *
 * ## Boundary against sibling specs, so this file does not re-prove what already has its own
 *
 * `c1-cleaning-parameters.spec.ts` owns the 45/48 duplicate-collapse identity and the 148
 * unpaired residue; `c3-midnight-month-crossing.spec.ts` owns the 263/265 midnight-crossing
 * totals, ناجح's own pair, and the full 34+3=37 population proof; `no-silent-cleaning.spec.ts`
 * owns the cleaning-action JOIN invariant; `resolution-entry-date.spec.ts` owns identity
 * resolution's day arithmetic (this file, like `c3`, bypasses `ResolutionService` via
 * `seedCorpusPunchesFixture`'s `personBy`, which is the sanctioned pre-resolved path, not a
 * shortcut around P3-T07 — resolution, cleaning and pairing are all P3-T07's, and this file's
 * scope is the pairing RATE, not resolution correctness). This file asserts exactly three
 * things: the ≥99 % cell-match ratio (one denominator named, the other stated beside it), the
 * exact four presence differences the ratio's numerator is built from, and the auto-pair rate.
 *
 * ONE MORE OVERLAP, DELIBERATE: `api/test/fixtures/corpus/fixtures.spec.ts` already asserts the
 * same 34-key population, the same four-entry `presenceDifferences()` `toEqual`, the same
 * `34 × 31 = 1054` identity and the same cell-match ratio arithmetic — because that file exists
 * to prove the FIXTURE accessors are trustworthy, and this file depends on every one of them
 * being so. The three corpus-only `it()`s below re-prove those on purpose (this file's own
 * "WHERE THE RED COMES FROM" section calls them "worth keeping green: they are what makes the
 * ratio checkable") — the duplication is the point, not an oversight.
 *
 * A LIMIT THIS FILE DOES NOT CLOSE: the ratio is DAY-GRAIN — one `punch_pair` row per
 * (person, entry_date) satisfies a cell regardless of how many actual pairs landed on that day.
 * A pairing engine that wrote one (wrong) pair per punch would still reach ≥ 99 % here. Pinning
 * the exact PAIR counts (263/265, under named rules) is `c3-midnight-month-crossing.spec.ts`'s
 * boundary, not this file's; P3-T07's implementer should not read a green run of this file alone
 * as proof that pairing itself is correct.
 */

describe('pairing-rate — PRD §9 headline: pairing ≥ 99 % (gate.md §2/§2a, PD-129)', () => {
  describe('the golden facts — computed from the corpus, no database (PD-129, PD-131)', () => {
    it('the ratio\'s population is 34 — the Phosphate salary sheet\'s own row count, not 36 or 37 (PD-131)', () => {
      // Named source for the denominator every assertion below depends on. The fuller
      // 34-Phosphate + 3-Tadamon = 37-export proof is `c3-midnight-month-crossing.spec.ts`'s;
      // this file needs and asserts only the one number it is the denominator of.
      // The next two lines are the SAME expression by construction
      // (`corpus/index.ts`: `PHOSPHATE_FINGERPRINT_IDS = Object.keys(PHOSPHATE_JULY_CELLS
      // .biotime_id_to_row)`), kept as two lines only because both spellings appear later in
      // this file — not two independent confirmations of 34.
      expect(PHOSPHATE_FINGERPRINT_IDS).toHaveLength(34)
      expect(Object.keys(PHOSPHATE_JULY_CELLS.biotime_id_to_row)).toHaveLength(34)
      // The export's total (37) is a DIFFERENT population — this file seeds it below for
      // identity resolution, but it is never the ratio's denominator.
      expect(TADAMON_FINGERPRINT_IDS).toHaveLength(3)
      expect(TRANSACTION_JULY.employees).toHaveLength(37)
    })

    it('presenceDifferences() computes exactly the four named differences, never the hand-written constant (PD-129)', () => {
      // `presenceDifferences()` COMPUTES this from the fixture's own two arrays. PD-129 corrects
      // a looser claim: the hand-written constant it replaces had ONE committed entry that was
      // FALSE (`{19,15,D}` — device and sheet actually agree there) and ONE that was MISSING
      // (`{25,26,B}`) — a symmetric difference of two positions, not "two false entries" (there
      // is no second false one to go hunting for). The two changes cancelled under a bare
      // `toHaveLength(4)`. Naming every entry, not just the count, is what makes a future pair
      // of cancelling changes visible here.
      const differences = presenceDifferences()
      expect(differences).toEqual([
        { biotime_id: 24, day: 30, kind: 'B' },
        { biotime_id: 25, day: 26, kind: 'B' },
        { biotime_id: 32, day: 27, kind: 'D' },
        { biotime_id: 35, day: 26, kind: 'D' },
      ])
    })

    it('both PD-129 denominators reproduce exactly — this file asserts the 1,054-cell one (99.6 % observed)', () => {
      const differences = presenceDifferences()
      const cellCount = PHOSPHATE_FINGERPRINT_IDS.length * 31 // 34 × 31
      expect(cellCount).toBe(1054)
      expect((cellCount - differences.length) / cellCount).toBeCloseTo(0.9962, 3) // "99.6 %"

      // The union-of-presence-days variant, computed here from the corpus's own two arrays
      // (never hand-typed) and stated BESIDE the ratio above so a reader cannot reach "≈99.6 %"
      // from two wrong numbers. NOT this file's asserted gate.
      let union = 0
      for (const id of PHOSPHATE_FINGERPRINT_IDS) {
        const index = PHOSPHATE_JULY_CELLS.biotime_id_to_row[id]
        const row =
          index === undefined
            ? undefined
            : PHOSPHATE_JULY_CELLS.rows.find((candidate) => candidate.index === index)
        if (!row) {
          throw new Error(`pairing-rate: biotime_id ${id} has no row in PHOSPHATE_JULY_CELLS.rows`)
        }
        const device = new Set(TRANSACTION_JULY.presence_by_biotime_day[id] ?? [])
        const sheet = new Set(row.worked_days)
        union += new Set([...device, ...sheet]).size
      }
      expect(union).toBe(602)
      expect((union - differences.length) / union).toBeCloseTo(0.9934, 3) // the "other" 99.3 %
    })

    it('the Phosphate July roster runs 12-hour shifts, never 8 — sourcing this file\'s roster cover', () => {
      // `seedRosterCoverFixture`'s `hours` option only accepts 8 | 12 | 16
      // (`COVER_SHIFT_BY_HOURS`). Every one of PHOSPHATE's eight named patterns (phase 2's B3
      // fixture, `phosphate-roster-2026.json`) is a 12 h day with occasional 6 h Sunday
      // boundary days — never 8 h — so this file's real-pipeline `it()` below passes `hours:
      // 12`, sourced here rather than assumed. `2026-07-15` is an ordinary July Wednesday: `B1`
      // works it, `A1` rests it (an alternating-crew rotation, not a uniform 12 h/day roster —
      // see the file header's limitation note).
      expect(phosphateSecondsOn('B1', '2026-07-15')).toBe(12 * 3600)
      expect(phosphateSecondsOn('A1', '2026-07-15')).toBe(0)
    })
  })

  describe('the real pipeline — CleaningEngine then PairingService, P3-T07 (one heavy corpus import, PD-147/R-21)', () => {
    it(
      'imports the full July export once; roster-aware pairing must reproduce phosphate-july-cells.json ' +
        'in ≥ 99 % of the 1,054 cells, and the auto-pair rate without human review is recorded',
      async () => {
        // ---- setup: the population, the site, the roster (PD-133, PD-131) ----
        const org = await seedOrgFixture()
        await ensureCorpusDevicesFixture({ siteId: org.siteId })
        await seedAttendanceRuleLayer() // the 3 min / 5 min windows CleaningEngine reads (§2.5)

        // ALL 37 export ids, at SITE scope (PD-133) — never device scope, which would
        // quarantine 156 punches (10 % of the month) as `unknown_badge` for a reason that has
        // nothing to do with pairing. `withContract` defaults true: unlike
        // `c3-midnight-month-crossing.spec.ts` (which needs no contract — pairing reads
        // `person` alone), this file needs an `employment_contract` per Phosphate id so
        // `seedRosterCoverFixture` has something to cover.
        const identities = await seedCorpusIdentitiesFixture({
          kind: 'biotime_id',
          values: [...PHOSPHATE_FINGERPRINT_IDS, ...TADAMON_FINGERPRINT_IDS],
          scope: { siteId: org.siteId },
          siteId: org.siteId,
        })

        function contractOf(biotimeId: string): string {
          const contractId = identities.get(biotimeId)?.contractId
          if (!contractId) {
            throw new Error(
              `pairing-rate: biotime_id ${biotimeId} has no seeded contract — ` +
                'PHOSPHATE_FINGERPRINT_IDS and the identity map have drifted apart.',
            )
          }
          return contractId
        }
        function personOf(biotimeId: string): string {
          const personId = identities.get(biotimeId)?.personId
          if (!personId) {
            throw new Error(`pairing-rate: biotime_id ${biotimeId} has no seeded identity.`)
          }
          return personId
        }

        // The Phosphate July roster (phase 2 fixtures) — 34 contracts, 12 h/day, the whole
        // month covered. Out-of-roster payable-zeroing (PD-137/R-6) does not threaten anything
        // this file reads: the ratio comes from `punch_pair` (station B), never from
        // `attendance_record.payable_seconds` (station C/D), so this roster's only job is
        // giving §2.6's `roster_window` confidence something to consult.
        await seedRosterCoverFixture({
          contractIds: PHOSPHATE_FINGERPRINT_IDS.map(contractOf),
          period: JULY,
          hours: 12,
          siteId: org.siteId,
        })

        // ---- the one heavy import (PD-147/R-21) — punches arrive pre-resolved ----
        //
        // `personBy` is the sanctioned pre-resolved path `c3` also uses: identity resolution
        // (§2.4) is `resolution-entry-date.spec.ts`'s territory, not this file's.
        const written = await seedCorpusPunchesFixture(TRANSACTION_JULY.punches, {
          siteId: org.siteId,
          personBy: (biotimeId) => identities.get(biotimeId)?.personId ?? null,
        })

        // Real, already-shipped behaviour — green today, and a guard: if this ever regresses,
        // it fails LOUDLY here rather than silently corrupting the ratio computed below.
        expect(written.inserted + written.alreadyPresent).toBe(TRANSACTION_JULY.punches.length)
        expect(written.alreadyPresent).toBe(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)

        // PD-133's own trap, made loud: every one of the 37 ids must have resolved, or a
        // quarantined punch silently drops a person-day out of the ratio for a reason that has
        // nothing to do with pairing. Also green today.
        const { rows: unresolved } = await ownerPool().query<{ n: string }>(
          `SELECT count(*)::text AS n FROM punch_event
            WHERE import_batch_id = $1 AND person_id IS NULL`,
          [written.importBatchId],
        )
        expect(Number(unresolved[0]?.n)).toBe(0)

        // ---- the future correct behaviour: clean, then pair (P3-T07) ----
        //
        // `createCleaningEngine()` throws `owedBy('CleaningEngine', 'P3-T07')` synchronously —
        // the sanctioned red. Everything below is written against what the real services will
        // return once P3-T07 lands, never against today's absence.
        const cleaning = createCleaningEngine()
        await cleaning.clean(written.importBatchId)

        const pairing = createPairingService()
        const summary = await pairing.pair(written.importBatchId, 'oldest_plausible')
        expect(summary.rule).toBe('oldest_plausible') // PD-119: a count without its rule asserts nothing
        expect(summary.pairs_created).toBeGreaterThan(0)

        // ---- the ratio: person-days derived from `punch_pair`, against phosphate-july-cells.json ----
        const phosphatePersonIds = PHOSPHATE_FINGERPRINT_IDS.map(personOf)
        const biotimeIdOf = new Map<string, string>()
        for (const id of PHOSPHATE_FINGERPRINT_IDS) biotimeIdOf.set(personOf(id), id)

        // Windowed to `TRANSACTION_JULY.window` (the corpus's own bounds), not a hand-typed
        // '2026-07-01'/'2026-08-01' literal. `window.end` is the corpus's OWN half-open bound —
        // see the header's "THE MEASURED DAY UNIVERSE MUST BE JULY-ONLY" section: without this
        // predicate, the 40 August-dated punches (PD-161, accepted on import) would let a
        // same-day pair on `2026-08-01` be sliced to `day = 1` and falsely credited to 1 July.
        const { rows: pairDays } = await ownerPool().query<{ person_id: string; entry_date: string }>(
          `SELECT DISTINCT person_id, entry_date::text AS entry_date
             FROM punch_pair
            WHERE import_batch_id = $1
              AND person_id = ANY($2::text[])
              AND entry_date >= $3::date
              AND entry_date < $4::date`,
          [
            written.importBatchId,
            phosphatePersonIds,
            TRANSACTION_JULY.window.start,
            TRANSACTION_JULY.window.end,
          ],
        )

        const pairedDaysOf = new Map<string, Set<number>>()
        for (const row of pairDays) {
          const biotimeId = biotimeIdOf.get(row.person_id)
          if (biotimeId === undefined) continue // excluded by the ANY($2) filter; defensive only
          // Guard, not decoration: re-checks the SQL predicate above on every row it returned,
          // so a predicate later weakened to admit `TRANSACTION_JULY.window.end` (2026-08-01)
          // fails LOUDLY here rather than silently re-crediting an August pair to day 1 of July.
          if (row.entry_date < TRANSACTION_JULY.window.start || row.entry_date >= TRANSACTION_JULY.window.end) {
            throw new Error(
              `pairing-rate: punch_pair row for person ${row.person_id} carries out-of-July ` +
                `entry_date ${row.entry_date} — the window predicate above has regressed.`,
            )
          }
          const day = Number(row.entry_date.slice(8, 10))
          const days = pairedDaysOf.get(biotimeId) ?? new Set<number>()
          days.add(day)
          pairedDaysOf.set(biotimeId, days)
        }

        const cellCount = PHOSPHATE_FINGERPRINT_IDS.length * 31 // 1,054 — PD-129's named denominator
        let mismatches = 0
        const mismatchDetail: string[] = []
        for (const id of PHOSPHATE_FINGERPRINT_IDS) {
          const index = PHOSPHATE_JULY_CELLS.biotime_id_to_row[id]
          const row =
            index === undefined
              ? undefined
              : PHOSPHATE_JULY_CELLS.rows.find((candidate) => candidate.index === index)
          if (!row) {
            throw new Error(`pairing-rate: biotime_id ${id} has no row in PHOSPHATE_JULY_CELLS.rows`)
          }
          const sheetWorked = new Set(row.worked_days)
          const paired = pairedDaysOf.get(id) ?? new Set<number>()
          for (let day = 1; day <= row.days.length; day += 1) {
            if (sheetWorked.has(day) !== paired.has(day)) {
              mismatches += 1
              mismatchDetail.push(`biotime_id ${id}, day ${day}`)
            }
          }
        }

        const ratio = (cellCount - mismatches) / cellCount
        // The gate's own bar (PRD §9, gate.md §2) — not a number this file's implementation
        // computed; the exact future mismatch count is system behaviour, not a corpus fact, so
        // this file asserts the THRESHOLD the gate defines rather than inventing an exact count.
        expect(ratio, `mismatched cells (${mismatches}/${cellCount}): ${mismatchDetail.join('; ')}`).toBeGreaterThanOrEqual(0.99)

        // ---- the auto-pair rate without human review — a second number, printed, not thrown away ----
        //
        // "The share of pairs formed with no queue item raised" (this file's header): an
        // `over_20h_span`-flagged pair IS formed automatically but ALSO raises a queue item, so
        // it does not count as "without human review".
        const pairsWithoutReview = summary.pairs_created - summary.over_20h_spans_flagged
        const autoPairRate = pairsWithoutReview / summary.pairs_created
        expect(Number.isFinite(autoPairRate)).toBe(true)
        expect(autoPairRate).toBeGreaterThan(0)
        // Strictly < 1, not <= 1: PD-136 records 13 real over-20h spans in the corpus (11 of
        // them on biotime_id 32 alone, a Phosphate id this file's full-month import always
        // includes), so `over_20h_spans_flagged` must be non-zero and a PairingService that
        // flagged nothing at all — reaching a trivially-passing rate of exactly 1.0 — is wrong.
        expect(summary.over_20h_spans_flagged, 'PD-136: the corpus has 13 real over-20h spans').toBeGreaterThan(0)
        expect(autoPairRate).toBeLessThan(1)

        // gate.md §5 requires this recorded in STATUS.md beside the ratio — printed so a person
        // running this suite has both numbers to transcribe.
        console.log(
          `[pairing-rate] cells matched ${cellCount - mismatches}/${cellCount} ` +
            `(${(ratio * 100).toFixed(2)}%, rule=${summary.rule}); ` +
            `auto-pair rate without human review: ${(autoPairRate * 100).toFixed(2)}% ` +
            `(${pairsWithoutReview}/${summary.pairs_created} pairs)`,
        )
      },
    )
  })
})
