import type { PunchEventRow } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  FILO_AUG,
  TB140_NIGHT,
  TEJ465_NOISE,
  ammanInstant,
  filoPairsBy,
  type FiloRow,
} from '../../fixtures/corpus/index.js'
import { seedFiloPunchesFixture } from '../../fixtures/p3/index.js'
import { createFiloRepairer, type FiloRepairedPair } from '../../../src/operations/attendance/index.js'
import { ownerPool } from '../../setup.js'

/**
 * C4 — the FILO night shift the client's own device sheet splits across two calendar rows
 * (requirements.md §10, line 498: "FILO: 212/213 rows one-sided (night shift split across day
 * rows), total blank" → "re-pairing across day boundary"). `gate.md` §2's own `c4` row (line 18)
 * and its §2a correction (line 114, PD-128/R-4) are both quoted below because §2a corrects three
 * words of `c2`'s row, not `c4`'s — this file's own wording already matched the corpus when it
 * was written, which is exactly why the two files' agreement is worth stating rather than
 * assuming.
 *
 * ## The rule, quoted so the assertion is checkable rather than magical
 *
 * `spec.md:236`, verbatim: *"group by badge; an **out-only row at date D joins the in-only row
 * at D−1** when `in_clock > out_clock` (the shift crossed midnight); the pair's `entry_date =
 * D−1` (BR-5); `pairing_method = filo_night_repair`."* `FiloPair`'s own doc comment
 * (`fixtures/corpus/index.ts:154-157`) restates it from the DATA side: *"an out-only row at D
 * joined to an in-only row at D−1 because the in clock is later than the out clock. Its
 * `entry_date` is D−1 (BR-5) — the Friday, not the Saturday — and Friday is a weekly rest day
 * when phase 7 prices it."* That last clause is why this is a commercial rule and not only an
 * arithmetic one: crediting TB140's shift to Saturday instead of Friday does not just mislabel a
 * cell, it moves a night's hours off the day phase 7 will price as رست.
 *
 * ## The count, and the correction (`gate.md` §2a, PD-128/R-4)
 *
 * `FILO_AUG.pairs` holds **15 `filo_night_repair` + 1 `filo_row`**, never 16 night repairs. The
 * one `filo_row` **is TEJ465** (`2026-08-14`, `16:51 → 16:52`, 60 s, row `[207]`) — a same-day
 * pair the FILO *parser* forms (both sides are on one row) and which cleaning then discards as a
 * sub-minute noise pair under §2.5. That pair, and its discard, belong to
 * **`c2-noise-pair.spec.ts`**, named here so the two files visibly agree rather than silently
 * assuming it: `c2` owns the pair `filoPairsBy('filo_row')` names; this file asserts
 * `filoPairsBy('filo_night_repair').length === 15` and goes no further into TEJ465's row.
 * `FiloRepairer`'s own doc comment (`operations/attendance/index.ts:208-221`) states the same
 * boundary from the implementation side: *"this interface only ever produces
 * `filo_night_repair`"* — the same-day pair is never `.repair()`'s to make, which is why the 212
 * rows this file feeds it (below) exclude TEJ465's two-sided row on purpose, not by oversight.
 *
 * ## The closed identity that makes "15 pairs" non-vacuous
 *
 * `2 × night_pairs + same_day_pairs + unpaired_in + orphan_out = rows` — fifteen night pairs
 * consuming two rows each, the one same-day pair (c2's) consuming one, 97 `unpaired_in` and 85
 * `orphan_out` remaining, against `FILO_AUG.counts.rows`. Already **GREEN** at
 * `fixtures/corpus/fixtures.spec.ts:202` — verified against the tree while writing this file;
 * the number this brief was handed (line ~150) has moved, and the move is reported in this
 * task's own report rather than silently followed. Every field below is read off
 * `FILO_AUG.counts` **by name**, never retyped as a literal, so a regenerated corpus that moved
 * one of these numbers would fail this file at the `toBe` rather than pass on a stale digit:
 * `rows`, `badges`, `in_only`, `out_only`, `both`, `night_pairs`, `same_day_pairs`,
 * `unpaired_in`, `orphan_out`.
 *
 * The identity by itself is satisfied by an implementation that pairs the *wrong* fifteen rows
 * — fifteen is fifteen either way. The heavy `it()` below closes that gap: every one of
 * `FiloRepairer`'s 15 returned pairs is traced back, through `source_row_no`, to the *real* FILO
 * row it must have come from, and the file additionally proves the whole 212-row population is
 * partitioned **exactly once** across pairs/unpaired/orphan — no id fabricated, none dropped,
 * none double-counted. That is what makes "the importer's own output satisfies the identity" a
 * different claim from "the corpus does."
 *
 * ## TB140 — the worked example (`gate.md:18`), imported, never re-derived
 *
 * `TB140_NIGHT` (`fixtures/corpus/index.ts:477-485`) is imported whole: badge `TB140`, in
 * `2026-08-14T19:34` (Friday), out `2026-08-15T07:51` (Saturday), `entry_date: '2026-08-14'`,
 * `duration_seconds: 44_220`. Its own doc comment states why this file does not do `19:34 →
 * 07:51` in its head: *"neither number came from arithmetic performed by the thing being
 * tested"* — `44_220` is `FILO_AUG.pairs`' own TB140 entry, read out, and `fixtures.spec.ts:207-
 * 222` already pins it against that same entry. Importing the constant rather than reading the
 * two clock strings and subtracting is the whole difference between a golden number and a
 * computed one (CONVENTIONS §5).
 *
 * ## The residue is part of the case, not a shortfall (`spec.md:236`'s own "never dropped")
 *
 * `FILO_AUG.window` is `{from: '2026-08-14', to: '2026-08-15'}` — **two calendar days**. An
 * in-only row's partner out-only row can only ever appear inside that window; a shift that
 * genuinely started before the 14th or will close after the 15th has no partner the export can
 * show, so it is `unpaired_in` or `orphan_out` **by construction of the export**, not by a
 * failure of the re-pairing. That is why the residue (97 + 85 = 182 of 212 one-sided rows) is
 * *larger* than the paired population, and why `spec.md:236`'s own words for it are "queue
 * items, never dropped" rather than "errors": every id `FiloRepairer` cannot join must still come
 * back to the caller, retained, so a later pull that widens the window can re-attempt them. The
 * heavy `it()` below asserts exactly that — the 97 + 85 ids are real, seeded, addressable rows,
 * never silently absent from the result.
 *
 * ## Where this file's numbers sit relative to cleaning (PD-128's "name the station")
 *
 * Unlike `c1`/`c3`, there is no station ambiguity to name here. The 212 rows this file feeds
 * `FiloRepairer` are exactly `FILO_AUG.rows` **minus** the one `side: 'both'` row — i.e. the
 * population `spec.md:236` describes repair() as receiving is already free of the one duplicate/
 * noise shape this corpus contains (TEJ465's same-day row, `c2`'s subject). No `CleaningEngine`
 * run separates a pre- and post-cleaning count for this file the way it does for `c1`/`c3`'s
 * duplicate and noise-pair numbers; 15/97/85/212 are the same number before and after cleaning
 * because nothing in this population is a duplicate or a noise pair.
 *
 * ## Boundary against the rest of this wave, so no two files re-prove one number
 *
 * `filo-verification-unit.spec.ts` (`gate.md:52`) owns the EXHAUSTIVE claim — "the TypeScript
 * importer reproduces `filo-aug.json` pair for pair" — against the raw `.xls` via `FiloParser`.
 * This file never opens a workbook (R-38, below) and never asserts all fifteen pairs
 * individually against the corpus; it asserts the *count*, the *closed identity*, TB140's own
 * pair, and the *general* D−1/clock rule across whichever fifteen `FiloRepairer` actually
 * returns. `c9-foreign-contractors.spec.ts` owns badge → person resolution for FILO's foreign
 * candidates; `§2.3`'s re-pairing runs on raw badges alone, before resolution
 * (`seedCorpusIdentitiesFixture` is not a caller-list entry for `c2`/`c4` in the T03a handoff,
 * and nothing below seeds an identity).
 *
 * ## Binding rulings
 *
 * **R-4 / PD-128** (the count correction and the c2/c4 boundary, both above). **R-38** — the
 * fifteen tracked customer workbooks (including `FILO_20260815-101013.xls`) are on their way out
 * of the tree (CONVENTIONS §7); `filo-aug.json` is the input, the workbook never is
 * (`fixtures/corpus/index.ts:16-24`) — this file imports only the JSON. **PD-147 / R-21** — one
 * `it()` for the batch import: `test/setup.ts` truncates every business table before EACH test,
 * so seeding the 212-row batch once and asserting several things about it needs to happen inside
 * one `it()`, exactly as `c1`/`c3` already do for their own heavier imports.
 *
 * ## Where the red comes from — and the trap this brief names twice
 *
 * `createFiloRepairer()` (`operations/attendance/filo.factories.ts`) calls `owedBy('FiloRepairer',
 * 'P3-T06')` and throws **synchronously, before `.repair()` is ever reached** — the file never
 * asserts that throw directly (`expect(() => …).toThrow()` would pass today and fail the day
 * P3-T06 ships, which is the inverse of a red-first spec). Every assertion below the call is
 * written against the `FiloRepairResult` P3-T06 owes: the 15 pairs, their entry dates, their
 * exact seconds, and the 97 + 85 residue ids. It fails today at the `owedBy` throw and turns
 * green the day P3-T06 lands, with no edit here.
 */
describe('C4 — FILO night-shift re-pairing across the day boundary (requirements.md §10, line 498)', () => {
  describe('the corpus itself — no database', () => {
    it('FILO_AUG.pairs holds 15 filo_night_repair + 1 filo_row — never "16 pairs" (PD-128/R-4)', () => {
      const night = filoPairsBy('filo_night_repair')
      const sameDay = filoPairsBy('filo_row')

      expect(night).toHaveLength(FILO_AUG.counts.night_pairs) // 15
      expect(sameDay).toHaveLength(FILO_AUG.counts.same_day_pairs) // 1

      // The trap, stated as an inequality rather than a comment: the naive "all of
      // FILO_AUG.pairs are night repairs" reading is FILO_AUG.pairs.length (16), and it is
      // wrong by exactly the one row c2 owns.
      expect(night.length).not.toBe(FILO_AUG.pairs.length)
      expect(night.length + sameDay.length).toBe(FILO_AUG.pairs.length)

      // Named so the two files visibly agree (PD-128's own instruction): the one filo_row
      // pair is TEJ465, c2-noise-pair.spec.ts's subject, and this file goes no further into it.
      expect(sameDay[0]?.badge).toBe(TEJ465_NOISE.badge)

      // The closed identity, by NAMED field — never a retyped literal, so a regenerated
      // corpus that moved one of these numbers fails here rather than passing on a stale
      // digit. Already green at fixtures/corpus/fixtures.spec.ts:202 (this file's own copy of
      // it exists so a reader does not have to open a second file to see why 15 is not 16).
      expect(
        2 * FILO_AUG.counts.night_pairs +
          FILO_AUG.counts.same_day_pairs +
          FILO_AUG.counts.unpaired_in +
          FILO_AUG.counts.orphan_out,
      ).toBe(FILO_AUG.counts.rows)
      expect(FILO_AUG.counts.in_only + FILO_AUG.counts.out_only + FILO_AUG.counts.both).toBe(
        FILO_AUG.counts.rows,
      )
    })

    it('TB140 is Friday 19:34 in → Saturday 07:51 out, one pair credited to Friday, imported whole (gate.md:18)', () => {
      // The corpus's OWN two rows for the badge (side='in' on the 14th, side='out' on the
      // 15th) — read here, never retyped, so a regenerated corpus that changed TB140's rows
      // would fail this assertion instead of leaving a stale constant looking correct.
      const rows = FILO_AUG.rows.filter((r) => r.badge === TB140_NIGHT.badge)
      expect(rows.map((r) => [r.date, r.side, r.in, r.out])).toEqual([
        [TB140_NIGHT.in_date, 'in', TB140_NIGHT.in, ''],
        [TB140_NIGHT.out_date, 'out', '', TB140_NIGHT.out],
      ])

      // The reconstructed pair the verification unit already produced, and the exact entry
      // this file's TB140_NIGHT constant is sourced from (fixtures/corpus/index.ts:470-476).
      const pair = FILO_AUG.pairs.find((p) => p.badge === TB140_NIGHT.badge)
      expect(pair?.method).toBe('filo_night_repair')
      expect(pair?.entry_date).toBe(TB140_NIGHT.entry_date) // the Friday, never the Saturday
      expect(pair?.duration_seconds).toBe(TB140_NIGHT.duration_seconds) // 44,220 — from the pair, not from arithmetic

      // Friday is a weekly rest day (spec's own reason this rule is commercial, not only
      // arithmetic — see the file header). Sanity that the corpus's own weekday label agrees.
      expect(rows[0]?.weekday).toBe('Friday')
      expect(rows[1]?.weekday).toBe('Saturday')
    })

    it('the residue is large because the export window is two calendar days wide, and spec.md:236 never allows dropping it', () => {
      // Named from the corpus, not invented: an in-only row's partner can only appear inside
      // this window, so a shift starting before it or closing after it has no partner the
      // file can show — that is what makes 97 + 85 the EXPECTED shape of this export, not a
      // shortfall of the re-pairing.
      expect(FILO_AUG.window).toEqual({ from: '2026-08-14', to: '2026-08-15' })
      expect(FILO_AUG.unpaired_in).toHaveLength(FILO_AUG.counts.unpaired_in)
      expect(FILO_AUG.orphan_out).toHaveLength(FILO_AUG.counts.orphan_out)
      // More residue than pairs, on a two-day export — the shape spec.md:236's "never
      // dropped" clause exists for.
      expect(FILO_AUG.counts.unpaired_in + FILO_AUG.counts.orphan_out).toBeGreaterThan(
        2 * FILO_AUG.counts.night_pairs,
      )
    })
  })

  describe('the real repairer — FiloRepairer, P3-T06 (one heavy import, PD-147/R-21)', () => {
    it('joins the 212 one-sided rows into exactly the fifteen night pairs the corpus names, and partitions every row exactly once', async () => {
      // ---- setup: exactly the population §2.3 hands `.repair()` (PD-128/R-4's boundary) ----
      //
      // TEJ465's row 207 (side='both') is excluded on purpose: it is the ONE same-day pair
      // the FILO *parser* forms, never FiloRepairer's, and it is c2-noise-pair.spec.ts's
      // subject. Feeding it in here would let a broken implementation smuggle it back in as
      // a sixteenth "night" pair — the exact defect PD-128/R-4 exists to catch.
      const oneSidedRows: readonly FiloRow[] = FILO_AUG.rows.filter((row) => row.side !== 'both')
      expect(oneSidedRows, 'FILO_AUG.counts.in_only + out_only, read off the corpus').toHaveLength(
        FILO_AUG.counts.in_only + FILO_AUG.counts.out_only,
      )

      const written = await seedFiloPunchesFixture(oneSidedRows)

      // Green today — a fixture-level fact, not the system under test. One event per
      // one-sided row; no natural-key collisions exist among these 212 (verified against the
      // committed JSON while writing this file).
      expect(written.synthesised).toBe(oneSidedRows.length)
      expect(written.inserted).toBe(oneSidedRows.length)
      expect(written.alreadyPresent).toBe(0)

      const { rows: dbRows } = await ownerPool().query<PunchEventRow>(
        `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
                device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
                temperature, mask, data_source, person_id, resolution_status, resolution_reason,
                foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
                cleaning_state, created_at::text AS created_at
           FROM punch_event
          WHERE import_batch_id = $1
          ORDER BY source_row_no`,
        [written.importBatchId],
      )
      expect(dbRows).toHaveLength(oneSidedRows.length)
      const eventsById = new Map(dbRows.map((row) => [row.id, row]))
      const filoRowByNumber = new Map(FILO_AUG.rows.map((row) => [row.row, row]))

      function filoRowOfEvent(event: PunchEventRow): FiloRow {
        const row = event.source_row_no === null ? undefined : filoRowByNumber.get(event.source_row_no)
        if (!row) {
          throw new Error(
            `punch_event ${event.id} carries source_row_no ${event.source_row_no}, which is not ` +
              'a row in FILO_AUG — the fixture and the corpus have drifted apart.',
          )
        }
        return row
      }

      // ---- the future correct behaviour: FiloRepairer, P3-T06 ----
      //
      // THE RED: `createFiloRepairer()` throws `owedBy('FiloRepairer', 'P3-T06')` the instant
      // it is called (`filo.factories.ts`) — before `.repair()` is ever reached. Everything
      // below documents the call P3-T06 must satisfy, never a state this file invented for it.
      const repairer = createFiloRepairer()
      const result = repairer.repair(dbRows)

      // The count, and the correction (PD-128/R-4): never 16.
      expect(result.pairs).toHaveLength(FILO_AUG.counts.night_pairs) // 15
      expect(result.pairs.every((pair) => pair.pairing_method === 'filo_night_repair')).toBe(true)

      // ---- the closed identity, over the IMPORTER's own output, not the corpus's ----
      //
      // Every one of the 212 seeded ids is accounted for EXACTLY ONCE — as one side of a
      // pair, as an unpaired-in id, or as an orphan-out id. This is what stops "15 pairs"
      // from being satisfied by an implementation that pairs the wrong fifteen rows: pairing
      // a wrong pair either fabricates an id nothing here seeded (caught by the `has` check
      // below) or leaves a real id out of every bucket (caught by the size check).
      const accounted: string[] = []
      for (const pair of result.pairs) {
        accounted.push(pair.in_event_id, pair.out_event_id)
      }
      accounted.push(...result.unpaired_in_event_ids, ...result.orphan_out_event_ids)
      expect(accounted, 'no id counted twice across pairs/unpaired/orphan').toHaveLength(
        new Set(accounted).size,
      )
      expect(accounted, '2×15 + 97 + 85 = 212 — every seeded id, none fabricated').toHaveLength(
        dbRows.length,
      )
      for (const id of accounted) {
        expect(eventsById.has(id), `id ${id} was returned but never seeded by this file`).toBe(true)
      }
      // Named exactly, not only via the closed identity above: PD-128/R-4's own numbers.
      expect(result.unpaired_in_event_ids).toHaveLength(FILO_AUG.counts.unpaired_in) // 97
      expect(result.orphan_out_event_ids).toHaveLength(FILO_AUG.counts.orphan_out) // 85

      // Retained, never dropped (spec.md:236): every residue id is a real, seeded,
      // addressable punch_event row — not merely absent from the pairs array.
      for (const id of [...result.unpaired_in_event_ids, ...result.orphan_out_event_ids]) {
        const event = eventsById.get(id)
        expect(event, `residue id ${id} does not name a seeded punch_event`).toBeDefined()
      }

      // ---- the rule itself, checked against EVERY pair FiloRepairer actually returned ----
      //
      // Looping the IMPLEMENTATION's output (never the corpus's own `filoPairsBy` list) is
      // the point: a wrong implementation that happened to return fifteen pairs would still
      // fail here the moment one of them traced back to the wrong rows.
      function assertIsANightRepair(pair: FiloRepairedPair): void {
        const inEvent = eventsById.get(pair.in_event_id)
        const outEvent = eventsById.get(pair.out_event_id)
        expect(inEvent, `pair names in_event_id ${pair.in_event_id}, never seeded`).toBeDefined()
        expect(outEvent, `pair names out_event_id ${pair.out_event_id}, never seeded`).toBeDefined()
        if (!inEvent || !outEvent) return

        expect(inEvent.punch_state).toBe('check_in')
        expect(outEvent.punch_state).toBe('check_out')

        const inRow = filoRowOfEvent(inEvent)
        const outRow = filoRowOfEvent(outEvent)
        expect(inRow.badge, 'a pair must join one badge to itself').toBe(outRow.badge)
        expect(inRow.side).toBe('in')
        expect(outRow.side).toBe('out')

        // THE RULE (spec.md:236 / FiloPair's doc comment): the in row's own clock is LATER
        // than the out row's own clock — that is what makes it a night shift. Read off the
        // corpus rows, never off the timestamps this file constructed.
        expect(
          inRow.in > outRow.out,
          `badge ${inRow.badge}: in_clock ${inRow.in} must be later than out_clock ${outRow.out}`,
        ).toBe(true)

        // BR-5: entry_date is D−1, the day of the FIRST (in) punch — the Friday, never the
        // Saturday. On this two-day export D−1 and D are exactly the window's two bounds.
        expect(pair.entry_date).toBe(inRow.date)
        expect(inRow.date).toBe(FILO_AUG.window.from)
        expect(outRow.date).toBe(FILO_AUG.window.to)

        // Exact seconds (FR-ATT-14: nothing rounds at station B) — computed from the two
        // instants the DATABASE returned, never assumed and never rounded.
        const expectedSeconds =
          (new Date(outEvent.punched_at).getTime() - new Date(inEvent.punched_at).getTime()) / 1000
        expect(pair.duration_seconds).toBe(expectedSeconds)
      }

      for (const pair of result.pairs) assertIsANightRepair(pair)

      // ---- TB140, named individually (gate.md:18's own worked example) ----
      const tb140InEvent = dbRows.find(
        (row) => row.raw_badge === TB140_NIGHT.badge && row.punch_state === 'check_in',
      )
      const tb140OutEvent = dbRows.find(
        (row) => row.raw_badge === TB140_NIGHT.badge && row.punch_state === 'check_out',
      )
      expect(tb140InEvent, 'TB140\'s Friday in-punch was not seeded').toBeDefined()
      expect(tb140OutEvent, 'TB140\'s Saturday out-punch was not seeded').toBeDefined()
      const tb140Pair = result.pairs.find(
        (pair) => pair.in_event_id === tb140InEvent?.id && pair.out_event_id === tb140OutEvent?.id,
      )
      expect(tb140Pair, 'TB140\'s in and out punches were never joined into one pair').toBeDefined()
      expect(tb140Pair?.entry_date).toBe(TB140_NIGHT.entry_date)
      expect(tb140Pair?.duration_seconds).toBe(TB140_NIGHT.duration_seconds) // 44,220, imported, not computed

      // The instant this file's own seed produced agrees with `ammanInstant()` — the same
      // constructor `seedFiloPunchesFixture` uses — so TB140's row above and its DB row are
      // provably the same shift, not two coincidentally-matching fixtures.
      if (tb140InEvent) {
        expect(new Date(tb140InEvent.punched_at).getTime()).toBe(
          new Date(ammanInstant(TB140_NIGHT.in_date, TB140_NIGHT.in)).getTime(),
        )
      }
    })
  })
})
