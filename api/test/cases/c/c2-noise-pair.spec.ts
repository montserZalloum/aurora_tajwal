import type { PunchRow } from '@tajwal/contracts'
import { gracePolicyParameters } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { IngestContext } from '../../../src/operations/attendance/index.js'
import { createCleaningEngine, createPunchSourceRunner } from '../../../src/operations/attendance/index.js'
import { FILO_AUG, TEJ465_NOISE, filoPairsBy, sha256Of } from '../../fixtures/corpus/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ensureCorpusDevicesFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * **Case C2** — «TEJ465: in 16:51 out 16:52, device totals 00:00 → one-minute noise pair»
 * (`docs/requirements.md` §10 line 496, against `FILO_20260815-101013.xls`).
 *
 * ## What this file is really guarding
 *
 * `gate.md`'s C2 row (line 16) reads: «TEJ465 `16:51 → 16:52` (FILO) becomes two
 * `discarded_noise` events and no pair; the batch report itemises it.» **Three of those words
 * are wrong, and correcting them is the whole of this file** (`gate.md` §2a, line 114; R-4;
 * PD-128). `FILO_AUG.pairs` holds exactly one `filo_row` pair — a same-day pair the importer
 * forms from a row that carries both sides — and it **is** TEJ465: `2026-08-14`, in `16:51`,
 * out `16:52`, `duration_seconds: 60`, `rows: [207]`. `fixtures.spec.ts` is already green on
 * this (`filoPairsBy('filo_row')` / `toHaveLength(1)` at line 195; a second, independent
 * `it()` at line 229 re-derives the same pair from `FILO_AUG.rows` and asserts
 * `duration_seconds === 60` at line 234) — a landed, passing pair of assertions that «and no
 * pair» directly contradicts. This file does not re-prove either fact; it cites them, then
 * asserts that the SYSTEM's own output agrees.
 *
 * The ruling (`gate.md` §2a, PD-128): **the importer FORMS the row-pair; cleaning then
 * discards it as noise.** `spec.md:236` already says so in as many words — «A row with both
 * sides is a same-day pair (`filo_row`); TEJ465's `16:51 → 16:52` is a noise pair under §2.5»
 * (moved three lines from the `spec.md:233` the ruling cites — reported, not fixed, per this
 * task's brief). So the pair is not absent; it exists, is discarded under the 5-minute
 * `noise_pair` rule (`CLEANING_RULES` has no `filo_row` entry — `noise_pair` is the only rule
 * that can own this discard), and — INV-10 forbidding hard delete — **it may remain as a row**.
 * What `gate.md`'s «and no pair» actually means, corrected, is that the pair contributes
 * **nothing to the shift count**: both its events leave `kept`, so nothing built on `kept`
 * punches (a person's payable seconds, a shift) ever sees it.
 *
 * **The second correction.** TEJ465 carries a SECOND FILO row — 208, `2026-08-15`, in `07:55`,
 * `side: 'in'`, no matching out inside this corpus slice. §2.3: a `side: 'both'` row (207)
 * synthesises TWO punch events; a one-sided row (208) synthesises ONE. So the badge yields
 * **three** synthesised events in total, of which **two** (207's in and out) become
 * `discarded_noise` — `gate.md`'s «two `discarded_noise` events» is right about the count of
 * DISCARDS and wrong if read as the badge's total, which this file asserts is three.
 *
 * **The parameter.** The 5-minute noise window is `grace_policy.noise_pair_minutes` (spec.md
 * §3), a rules-engine parameter and not a constant this file assumes silently —
 * `seedAttendanceRuleLayer()` authors the shipped default (`api/db/seed/rule-parameters.ts`,
 * via `gracePolicyParameters.parse({})`), and the heavy `it()` below names it before relying
 * on it. TEJ465's 60-second gap sits inside that window by a wide margin either way, which is
 * exactly why naming the parameter matters more here, not less: an assertion that never
 * exercises the boundary is an assertion about one number, not about the rule.
 *
 * ## Where the red comes from
 *
 * `createPunchSourceRunner()` throws `owedBy('PunchSourceRunner', 'P3-T05')` the instant it is
 * called — before `rows` or `ctx` are examined — exactly as it does in `c1`. That uncaught
 * throw failing the heavy `it()` below IS this file's sanctioned red. Once P3-T05 lands, the
 * same call reaches `createCleaningEngine()`, which throws `owedBy('CleaningEngine',
 * 'P3-T07')` in exactly the same way. Every assertion after each call is written against what
 * the FILO import and the noise-pair rule will do once their tasks ship — the future correct
 * behaviour — never against today's throw or a bare status code, which would assert today's
 * absence and invert the moment the task lands.
 *
 * ## The boundary — what this file does NOT re-prove, and does not contradict
 *
 * `c4-filo-night-split.spec.ts` shares this corpus and this wave, and R-4 exists precisely to
 * reconcile the two: `c4` asserts `filoPairsBy('filo_night_repair').length === 15` and names
 * the ONE `filo_row` pair as THIS file's — never «16 night pairs», which would silently count
 * TEJ465's noise as a repaired shift. This file asserts the same `15` for the same reason, as
 * a boundary check, and never touches a night-crossing row. `c9-foreign-contractors.spec.ts`
 * owns TEJ465's badge resolution (`Contractors - Tejwal Housekeeping` → `foreign_candidate`);
 * this file never resolves an identity, because §2.3 places the same-day pair's formation
 * BEFORE §2.4's resolution step and `spec.md`'s pairing pseudocode itself groups a FILO night
 * repair «by badge», not by resolved person. `no-silent-cleaning.spec.ts` owns the exhaustive
 * «no punch leaves `kept` without a row» claim over a whole batch; this file's own read-back
 * is scoped to the two rules its own case actually produces (`noise_pair`, `orphan`).
 * `filo-verification-unit.spec.ts` owns comparing `FiloParser`'s raw-`.xls` output against
 * `FILO_AUG.pairs` pair for pair — neither `FiloParser` nor `FiloRepairer` is imported here
 * (B.1 does not name this file among their compile-time dependents), and R-38 is why: the
 * committed JSON is this file's input, the workbook never is, even though the fifteen
 * `docs/files-sent-from-them` workbooks are (still) tracked in this checkout.
 */
describe('C2 — TEJ465: the sub-minute noise pair (requirements.md §10 line 496)', () => {
  describe('the corpus itself — filo-aug.json, independent of any service (CONVENTIONS §5)', () => {
    it('FILO_AUG has exactly one filo_row pair, and it is TEJ465 — 60 seconds, row 207 alone (already green at fixtures.spec.ts:195,234; gate.md §2a corrects "and no pair", R-4)', () => {
      const sameDayPairs = filoPairsBy('filo_row')
      expect(sameDayPairs).toHaveLength(1)
      const pair = sameDayPairs[0]!
      expect(pair.badge).toBe(TEJ465_NOISE.badge)
      expect(pair.entry_date).toBe(TEJ465_NOISE.date)
      expect(pair.in).toBe(TEJ465_NOISE.in)
      expect(pair.out).toBe(TEJ465_NOISE.out)
      expect(pair.duration_seconds, 'requirements.md §10: "device totals 00:00" — a minute is not zero').toBe(60)
      expect(pair.rows).toEqual([207])
    })

    it('the fifteen filo_night_repair pairs are a disjoint set — never this one (the c2/c4 boundary R-4 exists to hold)', () => {
      const nightRepairs = filoPairsBy('filo_night_repair')
      expect(nightRepairs).toHaveLength(15)
      expect(nightRepairs.some((p) => p.badge === TEJ465_NOISE.badge)).toBe(false)
      // FILO_AUG's own closed identity (fixtures.spec.ts's `2 * night.length + sameDay.length +
      // 97 + 85 === 213`): sixteen pairs total, fifteen of them night repairs, TEJ465 the one
      // exception — restated here because c4 depends on this file never claiming a 16th.
      expect(FILO_AUG.pairs).toHaveLength(16)
      expect(FILO_AUG.counts.same_day_pairs, 'the corpus\'s own name for this one pair').toBe(1)
    })

    it('TEJ465 carries a SECOND row gate.md\'s "two discarded_noise events" does not count — the badge yields three synthesised events, not two (R-4\'s second correction)', () => {
      const tej465Rows = FILO_AUG.rows
        .filter((row) => row.badge === TEJ465_NOISE.badge)
        .toSorted((a, b) => a.row - b.row)
      expect(tej465Rows).toHaveLength(2)

      const [row207, row208] = tej465Rows
      expect(row207!.row).toBe(207)
      expect(row207!.side, 'row 207 carries BOTH sides — one row, two synthesised events (§2.3)').toBe('both')
      expect(row207!.date).toBe(TEJ465_NOISE.date)

      expect(row208!.row).toBe(208)
      expect(row208!.side, 'row 208 is one-sided — one row, one synthesised event').toBe('in')
      expect(row208!.date, 'the next day — no matching out exists in this corpus slice').toBe('2026-08-15')
      expect(row208!.in).toBe('07:55')

      // §2.3's own arithmetic: a 'both' row → 2 events, an 'in'/'out' row → 1. Computed from
      // the two rows above, never asserted as a bare literal (CONVENTIONS §5).
      const synthesisedEventCount = tej465Rows.reduce((count, row) => count + (row.side === 'both' ? 2 : 1), 0)
      expect(
        synthesisedEventCount,
        'gate.md\'s "two discarded_noise events" is right about the DISCARDS, wrong read as the badge\'s TOTAL',
      ).toBe(3)
      // TEJ465's row 207 is the corpus's ONLY both-sided row (FILO_AUG.counts.both === 1) —
      // corroborating evidence that this is not one case among several.
      expect(FILO_AUG.counts.both).toBe(1)
    })
  })

  describe('through the real import + cleaning path — ONE it() (PD-147/R-21: cheap here — two source rows, three events — but ingest() and clean() are one sequence and are kept in one case so the second call never runs against a table test/setup.ts has already truncated)', () => {
    it('the FILO importer forms TEJ465\'s filo_row pair and CleaningEngine discards both its events as noise — itemised, and excluded from the shift count (R-4, PD-128, spec.md §2.5)', async () => {
      const org = await seedOrgFixture()
      const devices = await ensureCorpusDevicesFixture({ siteId: org.siteId })
      await seedAttendanceRuleLayer()

      // Name the parameter this case runs under rather than assume the shipped default
      // silently (spec.md §3): `seedAttendanceRuleLayer()` authors `grace_policy` from
      // `gracePolicyParameters.parse({})`, whose `noise_pair_minutes` is 5. TEJ465's 60-second
      // gap sits inside it either way — naming the window is what makes this an assertion
      // about the RULE the case ran under, not only about one already-comfortable number.
      const noisePairMinutes = gracePolicyParameters.parse({}).noise_pair_minutes
      expect(noisePairMinutes, 'the 5-minute default (spec.md §3, spec.md:269)').toBe(5)

      const tej465Rows = FILO_AUG.rows
        .filter((row) => row.badge === TEJ465_NOISE.badge)
        .toSorted((a, b) => a.row - b.row)
      const [row207, row208] = tej465Rows
      if (!row207 || !row208) {
        throw new Error('c2: TEJ465 rows 207/208 missing from filo-aug.json — the corpus has drifted')
      }

      // §2.3's `PunchRow` shape, split exactly the way `FiloParser` would split it: 207 (both
      // sides) becomes two rows sharing ONE `source_row_no`; 208 (one side) becomes one. The
      // committed JSON is the input — R-38 — never the raw `.xls`, which stays
      // `filo-verification-unit.spec.ts`'s alone to open.
      const rows: PunchRow[] = [
        {
          device_serial: devices.attarat.serial,
          device_name: null,
          raw_badge: row207.badge,
          punched_at_local: `${row207.date}T${row207.in}`,
          punch_state: 'check_in',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          // FILO's own evidence shape (§2.3) minus the customer's name — identity data stops
          // at the corpus, the same line `seedFiloPunchesFixture` draws.
          source_evidence: { department_code: row207.dept_code, department: row207.dept },
          source_row_no: row207.row,
        },
        {
          device_serial: devices.attarat.serial,
          device_name: null,
          raw_badge: row207.badge,
          punched_at_local: `${row207.date}T${row207.out}`,
          punch_state: 'check_out',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: row207.dept_code, department: row207.dept },
          source_row_no: row207.row,
        },
        {
          device_serial: devices.attarat.serial,
          device_name: null,
          raw_badge: row208.badge,
          punched_at_local: `${row208.date}T${row208.in}`,
          punch_state: 'check_in',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: row208.dept_code, department: row208.dept },
          source_row_no: row208.row,
        },
      ]

      const ctx: IngestContext = {
        legalEntityId: org.legalEntityId,
        sourceKind: 'filo_xls',
        // `import_batch_filo_names_a_device` (0300): a filo_xls ingest with no deviceId is a
        // 23514 — the FILO sheet carries no device identity of its own in any of its ten
        // columns (§2.3), so this is the only source of `punch_event.device_serial`.
        deviceId: devices.attarat.id,
        declaredWindow: null, // FILO declares nothing (§2.2) — only BioTime's row 2 does.
        checksum: sha256Of('c2-noise-pair-tej465-rows-207-208'),
        sourceFileName: 'FILO_20260815-101013.xls',
        write: { actorId: 'c2-noise-pair', actorRole: 'staff', realm: 'staff', requestId: 'c2-heavy-import' },
      }

      // THE RED (P3-T05). `createPunchSourceRunner()` throws
      // `owedBy('PunchSourceRunner', 'P3-T05')` the instant this line runs, before `rows` or
      // `ctx` are examined — exactly as it does in `c1`. Everything below is written against
      // what the FILO import will answer once P3-T05 and P3-T06 land, never against today's
      // throw.
      const runner = createPunchSourceRunner()
      const result = await runner.ingest(rows, ctx)

      if (result.result !== 'accepted') {
        throw new Error(`c2: expected a fresh 'accepted' batch, got '${result.result}'`)
      }
      const { batch } = result

      // §2.3's own identity, scaled down from the full corpus's 213 rows → 214 punches: two
      // SOURCE rows (207, 208), three SYNTHESISED events (207 is both-sided).
      expect(batch.row_count, 'two source rows read — 207 and 208, never the event count').toBe(2)
      expect(
        batch.inserted_count,
        'three synthesised events — this file\'s own second correction (R-4)',
      ).toBe(3)

      // THE RED (P3-T07), once P3-T05 lands. `createCleaningEngine()` throws
      // `owedBy('CleaningEngine', 'P3-T07')` in exactly the same way.
      const engine = createCleaningEngine()
      const summary = await engine.clean(batch.id)

      expect(summary.punch_events_inserted, 'ties the two independently-named counts together').toBe(
        batch.inserted_count,
      )
      // The noise-pair rule (5-minute window, named above) discards BOTH events of the
      // 60-second pair — punches, not pairs (`punch.ts`'s own distinction; `c1` asserts the
      // identical shape on the file's thirteen).
      expect(summary.noise_pairs_discarded, 'TEJ465 16:51→16:52 — this batch\'s one filo_row pair').toBe(1)
      expect(summary.noise_punches_discarded).toBe(summary.noise_pairs_discarded * 2)
      // Row 208's lone check-in has no matching check-out inside this two-row batch: queued
      // under the orphan rule with the roster's suggested out-time (§2.5), never dropped and
      // never credited a guess (C6's own point) — and never a noise pair either, since a
      // single unmatched punch cannot be one.
      expect(summary.unpaired_punches_queued, 'row 208\'s stray check-in').toBe(1)
      expect(summary.orphan_outs_queued, 'no out-with-no-pending-in exists in this batch').toBe(0)
      expect(summary.duplicates_collapsed, 'no same-state repeats in a two-row batch').toBe(0)
      expect(
        summary.filo_night_repairs,
        'this batch has no night-crossing rows at all — c4\'s territory, never this file\'s',
      ).toBe(0)
      // `CleaningSummary`'s own closed identity: inserted = kept + collapsed + discarded.
      expect(summary.kept + summary.duplicates_collapsed + summary.noise_punches_discarded).toBe(
        summary.punch_events_inserted,
      )
      // R-4's exclusion clause, restated as a number: `kept` is 1 — only row 208's stray
      // check-in. NEITHER of the filo_row pair's two events survives into `kept`, so nothing
      // built on kept punches (a shift, a payable second) ever sees this pair.
      expect(summary.kept, 'only row 208\'s stray check-in — the noise pair\'s two events do not').toBe(1)
      expect(
        summary.pairs_created,
        'the pair is EXCLUDED FROM THE SHIFT COUNT (R-4) — it may remain as a ROW (INV-10), never as a counted shift',
      ).toBe(0)

      // ---- read-back: the events themselves, named individually rather than assumed from the summary alone ----
      const { rows: events } = await ownerPool().query<{
        id: string
        punch_state: string
        source_row_no: number | null
        cleaning_state: string
      }>(
        `SELECT id, punch_state, source_row_no, cleaning_state
           FROM punch_event
          WHERE import_batch_id = $1
          ORDER BY source_row_no, punch_state`,
        [batch.id],
      )
      expect(events, 'three synthesised events: 2026-08-14 in+out (row 207), 2026-08-15 in (row 208)').toHaveLength(3)

      const row207Events = events.filter((event) => event.source_row_no === row207.row)
      const row208Events = events.filter((event) => event.source_row_no === row208.row)
      expect(row207Events).toHaveLength(2)
      expect(row208Events).toHaveLength(1)
      for (const event of row207Events) {
        expect(event.cleaning_state, `event ${event.id} (row 207, ${event.punch_state}) must be discarded_noise`).toBe(
          'discarded_noise',
        )
      }
      expect(row208Events[0]!.cleaning_state, 'row 208\'s stray check-in is kept, never discarded').toBe('kept')

      const in207 = row207Events.find((event) => event.punch_state === 'check_in')
      const out207 = row207Events.find((event) => event.punch_state === 'check_out')
      if (!in207 || !out207) throw new Error('c2: row 207 did not synthesise one check_in and one check_out')

      // ---- read-back: the pair the importer formed — agrees with the corpus, never re-proves it ----
      const corpusPair = filoPairsBy('filo_row')[0]!
      const { rows: pairs } = await ownerPool().query<{
        entry_date: string
        duration_seconds: number
        pairing_method: string
        in_event_id: string
        out_event_id: string
      }>(
        `SELECT entry_date::text, duration_seconds, pairing_method, in_event_id, out_event_id
           FROM punch_pair
          WHERE import_batch_id = $1`,
        [batch.id],
      )
      expect(pairs, 'the pair remains as a ROW — INV-10 forbids deleting it').toHaveLength(1)
      const pair = pairs[0]!
      expect(pair.pairing_method, 'the importer\'s own tag for a same-day, both-sided row (§2.3, enums.ts)').toBe(
        'filo_row',
      )
      expect(pair.entry_date, 'agrees with fixtures.spec.ts:195 — not re-proved, only matched').toBe(
        corpusPair.entry_date,
      )
      expect(pair.duration_seconds, 'agrees with fixtures.spec.ts:234 — not re-proved, only matched').toBe(
        corpusPair.duration_seconds,
      )
      expect(pair.in_event_id).toBe(in207.id)
      expect(pair.out_event_id).toBe(out207.id)

      // ---- read-back: the batch report itemises it — gate.md's own clause, the one most easily forgotten ----
      const { rows: noiseActions } = await ownerPool().query<{
        action: string
        punch_event_ids: string[]
      }>(
        `SELECT action, punch_event_ids
           FROM cleaning_action
          WHERE import_batch_id = $1 AND rule = 'noise_pair'`,
        [batch.id],
      )
      expect(
        noiseActions,
        'no punch leaves kept without a cleaning_action row naming it (no-silent-cleaning\'s own invariant, scoped here to this batch\'s one rule)',
      ).toHaveLength(1)
      expect(noiseActions[0]!.action).toBe('discarded')
      expect(new Set(noiseActions[0]!.punch_event_ids)).toEqual(new Set([in207.id, out207.id]))

      // The orphan half is itemised too — row 208's stray check-in is queued, not silently
      // absorbed into "kept and forgotten".
      const { rows: orphanActions } = await ownerPool().query<{ punch_event_ids: string[] }>(
        `SELECT punch_event_ids
           FROM cleaning_action
          WHERE import_batch_id = $1 AND rule = 'orphan' AND action = 'queued'`,
        [batch.id],
      )
      expect(orphanActions).toHaveLength(1)
      expect(orphanActions[0]!.punch_event_ids).toContain(row208Events[0]!.id)
    })
  })
})
