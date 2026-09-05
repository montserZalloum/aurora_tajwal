import type { IngestContext, PunchSourceRunner } from '../../../src/operations/attendance/index.js'
import { createCleaningEngine, createPunchSourceRunner } from '../../../src/operations/attendance/index.js'
import type { PunchRow } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  TRANSACTION_JULY,
  TRANSACTION_JULY_NATURAL_KEY_COLLISIONS,
  TRANSACTION_JULY_SHA256,
} from '../../fixtures/corpus/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  ensureCorpusDevicesFixture,
  seedAttendanceRuleLayer,
  seedCorpusIdentitiesFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * **Case C1** — «798 Check-In vs 762 Check-Out; 172 unpaired; 49 same-state duplicates ≤3min;
 * 13 in/out pairs ≤5min → cleaning engine parameters» (`docs/requirements.md` §10 line 495,
 * against `Transaction_July_2026.xlsx`). `gate.md` §2's row and requirements.md's own line
 * carry the SAME three wrong numbers (49, 172, and — implicitly, via the sheet's row count —
 * a count this file does not conflate with 148); this file follows `gate.md` §2a's correction
 * and PD-105/PD-128/PD-130, never the requirements.md text, which is left as it was written by
 * the case-bank convention CONVENTIONS §5 states for every other case file in this repository.
 *
 * ## What this file is really guarding
 *
 * P3-T01 read `Transaction_July_2026.xlsx` with a parser whose section-header regex required
 * `Position: [`. Row 140 writes `Position: Position[1]` — employee **[13]** طه حسن المصري — so
 * the match failed, the parser kept employee [12] as `cur`, and [13]'s punches were appended
 * to [12]'s stream. Two people's shifts interleaved manufactured same-state adjacencies and
 * broken pairs that do not exist, which is the whole of the 49-vs-**48** and 172-vs-**148**
 * gaps (PD-105). A regex that matches all 37 headers reproduces the AUDITED unit
 * `verification-scripts/07/transaction-fingerprint/`'s own numbers exactly — this file quotes
 * `TRANSACTION_JULY.expected`, which is that reproduction, and NEVER the doc comment that used
 * to sit above `CleaningSummary` and said «49, 13, 172» a phase after `enums.ts` already said
 * 148 one file away (R-27/PD-131). A test that typed 48/13/148 by hand would be exactly as
 * wrong as the one that typed 49/13/172 — the corpus is the only authority, so every count
 * below is read off `TRANSACTION_JULY.expected`, never off this comment.
 *
 * A second, independent correction sits on top of the first: even the corrected **48** cannot
 * all be COLLAPSED. `0300:192-193`'s `punch_event_natural_key` UNIQUE on `(device_serial,
 * raw_badge, punched_at, punch_state)` refuses the second of each byte-identical pair, and the
 * file has exactly three — rows 202/203, 1470/1471, 1662/1663, all zero-gap, all counted among
 * the 48 (`TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`, §A.5.4). So the FILE's count (48) and the
 * SYSTEM's collapse count (45) are two different, both-true facts about one file, and PD-128 is
 * explicit that neither is converted into the other: `TRANSACTION_JULY.expected` describes a
 * PRE-CLEANING scan of the 1,560-row FILE; the database can hold at most 1,557 punch_events. A
 * fixture — or a future `PunchSourceRunner` — that tried to insert all 1,560 distinct rows
 * would raise `23505`, the one failure mode this task is forbidden to produce; the natural-key
 * rejection is reported as `punch_events_already_present`, never as a collapse.
 *
 * THE CLOSED IDENTITY THIS FILE ASSERTS, THROUGH THE REAL INGEST PATH (PD-128): `1560 = 1557 +
 * 3`. `PairingService` is deliberately NOT used here and carries no `preCleaning` mode — the
 * ledger proposed one and PD-128 rejected it: a service that read `punch_event` after the three
 * rejections would measure 45/145, never the file's 48/148, and this file would be red for a
 * second, different reason. Everything below that needs the FILE's own count reads
 * `TRANSACTION_JULY.expected` directly; everything that needs the SYSTEM's count goes through
 * `PunchSourceRunner`/`CleaningEngine`, and the two are never mixed into one assertion.
 *
 * ## Where the red comes from
 *
 * `POST /imports` 404s — no controller is registered yet — but this file does not call it: the
 * corpus is already-parsed JSON, not a file to upload, and `operations/attendance/index.ts`'s
 * own doc says «the only way for `c1` to exercise the real ingest path is to call
 * [`PunchSourceRunner`] directly». `createPunchSourceRunner()` throws
 * `owedBy('PunchSourceRunner', 'P3-T05')` (`not-implemented.ts`) the instant it is called,
 * before `rows` or `ctx` are examined — that uncaught throw failing the one `it()` below IS
 * this file's red. Once P3-T05 lands, the same call reaches `createCleaningEngine()`, which
 * throws `owedBy('CleaningEngine', 'P3-T07')` in exactly the same way, for exactly as long as
 * P3-T07 has not landed. Every assertion after each call is written against what that call
 * will answer once its task ships — never against a `toThrow()` or a bare status code, which
 * would assert today's absence and invert the moment the task lands (the trap that caught three
 * of wave 1's four lanes).
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * Five siblings share this corpus and this wave; none of their territory is re-proven here.
 * `c2`/`c4` own TEJ465 and the FILO night-repairs; `c3` owns the 263-vs-265 midnight-crossing
 * rule split (`PairingRule`, PD-119) and the 37-vs-36 employee count; `c5` owns the over-20h
 * spans (`over_20h_spans_flagged`, PD-136); `c6` owns the same-state-same-outcome credit rule;
 * `pairing-rate.spec.ts` owns the ≥99% roster-aware MATCH RATE itself. This file DOES seed the
 * same 37 ids at the SAME site scope PD-133 requires — `seedCorpusIdentitiesFixture`'s own
 * caller list (§A.2.8) names `c1` — but only so the "orphan punches ... queued" clause below is
 * checked against a system that has actually resolved something: an engine fed zero identities
 * quarantines or resolves nothing, and `0 <= 148` is then true for free, the exact silent
 * failure PD-133 exists to prevent — not the ≥99% rate, which stays `pairing-rate.spec.ts`'s
 * alone. `no-silent-cleaning` owns the EXHAUSTIVE "no punch leaves `kept` without a row"
 * invariant over the whole batch — this file's own cross-check against `cleaning_action` is
 * scoped to the three rules its own row in `gate.md` (as §2a corrects it) actually names
 * (`same_state_duplicate`, `noise_pair`, `orphan`), never the full six.
 *
 * A fourth shape near the three collisions above is deliberately NOT one: rows 650/651, badge
 * 32, 2026-07-21 17:15, one Check In and one Check Out a minute apart on the same device — the
 * natural key's fourth column (`punch_state`) separates them, so the database takes both, and
 * the pair is one of the 13 `noise_pairs_within_5min`, not a fourth collision
 * (`TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`'s own doc comment names it; `fixtures.spec.ts`
 * asserts it; this file does not re-assert it, only refuses to conflate it with the three above).
 *
 * `fixtures.spec.ts` (landed, `71e4da3`) already proves 798/762/1,560, the 148-row physical gap
 * and its five-term decomposition, and the three collisions — by grouping the real natural key
 * rather than reading a constant back. This file's own corpus-level `describe` block below
 * re-states the same facts the weaker way; it earns its place as the corpus-level half of THIS
 * file's own closed-identity argument (PD-128), never as this wave's proof of those facts.
 *
 * PD-147/R-21: `test/setup.ts` truncates every business table before EACH test, not each file
 * (the harness's own header, 108 lines above the `beforeEach` that actually does it, still says
 * otherwise). Importing 1,560 rows is this file's one expensive step, so every assertion that
 * needs it landed lives inside the SAME, SINGLE `it()` below — splitting it across cases would
 * mean the second case asserts against a table `truncateAll()` has already emptied.
 */
describe('C1 — cleaning parameters on the July BioTime corpus (requirements.md §10 line 495)', () => {
  describe('the corpus itself — TRANSACTION_JULY.expected, independent of any service (CONVENTIONS §5, PD-105, PD-130)', () => {
    it('798 check-ins and 762 check-outs sum to the 1,560 punches the file carries (gate.md §2a: STANDS, verified)', () => {
      expect(TRANSACTION_JULY.expected.check_in).toBe(798)
      expect(TRANSACTION_JULY.expected.check_out).toBe(762)
      expect(
        TRANSACTION_JULY.expected.check_in + TRANSACTION_JULY.expected.check_out,
        'every parsed row is exactly one check-in or one check-out — no third state',
      ).toBe(TRANSACTION_JULY.expected.punches)
    })

    it('48 same-state duplicates in the file, not 49 (PD-105: employee [13]\'s stream was interleaved into [12]\'s)', () => {
      expect(TRANSACTION_JULY.expected.duplicates_within_3min).toBe(48)
    })

    it('13 noise pairs at the 5-minute default, untouched by PD-105\'s correction', () => {
      expect(TRANSACTION_JULY.expected.noise_pairs_within_5min).toBe(13)
    })

    it('148 unpaired under naive pairing, not 172 (PD-105) — and PD-130\'s trap: 1,708 − 1,560 is ALSO 148, a different fact wearing the same integer', () => {
      expect(TRANSACTION_JULY.expected.unpaired_naive).toBe(148)
      expect(TRANSACTION_JULY.expected.rows, 'the sheet\'s physical height (gate.md:31\'s "every row of the file")').toBe(1708)

      // PD-130's decomposition of the 148-ROW gap between "physical rows" and "punches parsed"
      // — 1 title + 1 "From … To …" window line + 37 section headers + 37 column-header rows +
      // 72 blanks — which is a DIFFERENT fact from the 148 UNPAIRED punches above and only
      // coincidentally the same integer. An author who conflates the two ("rows_rejected ===
      // 148") has found a number that looks corroborated twice and means something else.
      const physicalRowGap = TRANSACTION_JULY.expected.rows - TRANSACTION_JULY.expected.punches
      expect(physicalRowGap).toBe(148)
      expect(
        1 /* title */ +
          1 /* "From … To …" window line */ +
          TRANSACTION_JULY.expected.blocks /* one section header per employee */ +
          TRANSACTION_JULY.expected.header_rows /* one column-header row per employee */ +
          TRANSACTION_JULY.expected.blank_rows /* spacer rows between blocks */,
        'the physical-row gap decomposes exactly, per PD-130 — it is not a fudge factor',
      ).toBe(physicalRowGap)
    })

    it('exactly three natural-key collisions, all zero-gap, all counted among the file\'s 48 (PD-128, §A.5.4)', () => {
      expect(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS).toHaveLength(3)

      const byRow = new Map(TRANSACTION_JULY.punches.map((punch) => [punch.row, punch]))
      for (const collision of TRANSACTION_JULY_NATURAL_KEY_COLLISIONS) {
        const [firstRowNo, secondRowNo] = collision.rows
        const first = byRow.get(firstRowNo)
        const second = byRow.get(secondRowNo)
        expect(first, `row ${firstRowNo} is missing from the committed corpus`).toBeDefined()
        expect(second, `row ${secondRowNo} is missing from the committed corpus`).toBeDefined()
        if (!first || !second) continue

        // "Zero-gap" and "byte-identical": the two rows disagree on nothing the natural key
        // reads, and they are adjacent in the sheet — not merely two rows that happen to
        // share a timestamp somewhere in the file.
        expect(secondRowNo - firstRowNo, 'the collision pair is adjacent in the sheet').toBe(1)
        expect(first.serial).toBe(collision.serial)
        expect(first.biotime_id).toBe(collision.biotime_id)
        expect(`${first.date} ${first.time}`).toBe(collision.at)
        // The fourth natural-key column — the loop asserted the other three above, and the
        // `toEqual` below proves the two ROWS agree with EACH OTHER, not that either agrees
        // with the constant this test is actually checking against.
        expect(first.punch_state).toBe(collision.state)

        // "Byte-identical" means every column the natural key does NOT itself distinguish by
        // row number agrees too — compared with `row` excluded, since the two rows are, by
        // definition, two distinct sheet rows.
        const { row: _firstRow, ...firstRest } = first
        const { row: _secondRow, ...secondRest } = second
        expect(secondRest).toEqual(firstRest)
      }
    })
  })

  describe('through the real ingest path — ONE it() (PD-147/R-21): importing 1,560 rows is expensive and test/setup.ts truncates every business table before EACH test, so a second case would run against an empty punch_event', () => {
    it('imports transaction-july.json via PunchSourceRunner and the cleaning report reproduces every PD-128-corrected count', async () => {
      // Fixture setup only — none of this is the behaviour under test. `seedAttendanceRuleLayer`
      // is what gives the eventual `CleaningEngine` its 3-minute/5-minute `grace_policy`
      // defaults. `seedOrgFixture` mints the one real site this file must now name explicitly:
      // `ensureCorpusDevicesFixture`'s own default site is never handed back to a caller, and
      // PD-133 (below) requires the 37 identities to sit at the SAME site the two Phosphate
      // devices sit at — so this file needs the id in hand rather than letting it default
      // anonymously, exactly the pattern `c3` uses against the same corpus for the same reason.
      await seedAttendanceRuleLayer()
      const org = await seedOrgFixture()
      // Registers the two real Phosphate serials at `org.siteId` so an importer that fails an
      // unknown serial loudly (§2.2) does not fail THIS test for a reason that has nothing to do
      // with cleaning.
      await ensureCorpusDevicesFixture({ siteId: org.siteId })
      const legalEntityId = org.legalEntityId

      const employeeByBiotimeId = new Map(TRANSACTION_JULY.employees.map((employee) => [employee.biotime_id, employee]))

      // PD-133 (R-1): resolve the 37 BioTime ids BEFORE the import, at SITE scope — never
      // DEVICE scope, which would quarantine the 156 punches on `BRMC220860113` (ten percent of
      // the month) as `unknown_badge` for a reason that has nothing to do with cleaning. Without
      // this, the "orphan punches ... queued, not dropped" assertion below is checked against an
      // engine that has resolved nothing, and its `<=` bound is satisfied for free — the exact
      // silent failure PD-133 exists to prevent (`seedCorpusIdentitiesFixture`'s own caller list,
      // §A.2.8, names `c1`). `withContract: false`: naive pairing and cleaning (spec.md §§2.5-2.6)
      // read `person` and `person_identifier` alone, never a contract — attribution to one is
      // station C (§2.7) and belongs to `attribution-chain.spec.ts`, not to this file (the
      // boundary above).
      await seedCorpusIdentitiesFixture({
        kind: 'biotime_id',
        values: TRANSACTION_JULY.employees.map((employee) => employee.biotime_id),
        scope: { siteId: org.siteId },
        siteId: org.siteId,
        withContract: false,
      })

      // `TRANSACTION_JULY.punches` → `PunchRow[]`, the port's own input shape (§2.2). Every
      // field the parser would have produced from the sheet; nothing this test invents.
      const rows: PunchRow[] = TRANSACTION_JULY.punches.map((punch): PunchRow => {
        const employee = employeeByBiotimeId.get(punch.biotime_id)
        return {
          device_serial: punch.serial,
          device_name: punch.device,
          raw_badge: punch.biotime_id,
          // Local wall clock, NO offset — the port's own contract. Attaching Asia/Amman is the
          // ingestion layer's job (CONVENTIONS §3), not this test's and not the parser's.
          punched_at_local: `${punch.date}T${punch.time}`,
          punch_state: punch.punch_state === 'Check In' ? 'check_in' : 'check_out',
          work_code: punch.work_code,
          work_code_alias: punch.work_code_alias,
          temperature: punch.temperature,
          mask: punch.mask,
          data_source: punch.data_source,
          // BioTime's own section header — evidence, never a verdict (INV-8). Resolution
          // (§2.4) is P3-T07's, not this port's, so no `person_id` is set anywhere here.
          source_evidence: employee
            ? {
                name: employee.name,
                position: employee.position,
                department: employee.department,
                department_id: employee.department_id,
              }
            : {},
          source_row_no: punch.row,
        }
      })

      const ctx: IngestContext = {
        legalEntityId,
        sourceKind: 'biotime_export',
        declaredWindow: { from: TRANSACTION_JULY.window.start, to: TRANSACTION_JULY.window.end },
        // Stands in for the file's own sha256 (§5.3.7) — the committed JSON IS the test input
        // (CONVENTIONS §5, CI has no openpyxl), so this is the hash of the thing this test
        // actually feeds the port, not a number invented to satisfy the type.
        checksum: TRANSACTION_JULY_SHA256,
        sourceFileName: 'transaction-july.json',
        write: { actorId: 'c1-cleaning-parameters', actorRole: 'staff', realm: 'staff', requestId: 'c1-heavy-import' },
      }

      // THE RED. `createPunchSourceRunner()` throws `owedBy('PunchSourceRunner', 'P3-T05')`
      // the instant this line runs — before `rows` or `ctx` are examined. That uncaught throw
      // failing this test IS the file's sanctioned red: every assertion below is written
      // against the import P3-T05 will perform, never against today's 404 or today's throw.
      const runner: PunchSourceRunner = createPunchSourceRunner()
      const result = await runner.ingest(rows, ctx)

      if (result.result !== 'accepted') {
        throw new Error(`c1: expected a fresh 'accepted' batch, got '${result.result}'`)
      }
      const { batch } = result

      // PD-128's closed identity, read off the real `import_batch` row — not reconstructed by
      // this test, and not the file's 48/148 either.
      expect(batch.row_count, 'row_count = parsed_rows, 1,560 on this corpus').toBe(
        TRANSACTION_JULY.expected.punches,
      )
      expect(batch.physical_rows, 'PD-130\'s separate fact — never the unpaired count').toBe(
        TRANSACTION_JULY.expected.rows,
      )
      expect(
        batch.inserted_count,
        'closed identity: 1560 = 1557 + 3 — the three natural-key rejections are NOT collapses',
      ).toBe(TRANSACTION_JULY.expected.punches - TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)

      // The cleaning report (§2.5). `no-silent-cleaning.spec.ts` owns the exhaustive "no punch
      // leaves `kept` without a row" claim; this file's own boundary is the counts gate.md's
      // C1 row names.
      const engine = createCleaningEngine()
      const summary = await engine.clean(batch.id)

      expect(summary.parsed_rows).toBe(TRANSACTION_JULY.expected.punches)
      expect(summary.physical_rows).toBe(TRANSACTION_JULY.expected.rows)
      // `batch.inserted_count` and `summary.punch_events_inserted` are two independent facts
      // about the same import until something ties them together — an implementation could
      // report the right `inserted_count` on the batch and a wrong `punch_events_inserted` on
      // the summary without either assertion above catching it. `rows_rejected` closes
      // `CleaningSummary`'s own second identity (`punch.ts:656`, `parsed_rows =
      // punch_events_inserted + punch_events_already_present + rows_rejected`) at zero: this
      // source is one-row-one-punch (`biotime_export`), so nothing here is unparseable.
      expect(summary.punch_events_inserted, 'ties the two independently-named counts together').toBe(
        batch.inserted_count,
      )
      expect(summary.rows_rejected, 'one-row-one-punch source — nothing here is unparseable').toBe(0)
      expect(
        summary.punch_events_already_present,
        'the three natural-key collisions, reported as already-present — NEVER as a collapse (PD-128)',
      ).toBe(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)
      expect(
        summary.duplicates_collapsed,
        'at most 45 of the file\'s 48 duplicates can ever be WRITTEN — the other 3 are the natural-key rejections above (PD-128)',
      ).toBe(TRANSACTION_JULY.expected.duplicates_within_3min - TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)
      expect(
        summary.noise_pairs_discarded,
        'sub-minute noise pairs at the 5-minute default — untouched by the natural-key correction',
      ).toBe(TRANSACTION_JULY.expected.noise_pairs_within_5min)
      expect(
        summary.noise_punches_discarded,
        'BOTH punches of a noise pair move to discarded_noise — punches, not pairs (punch.ts)',
      ).toBe(summary.noise_pairs_discarded * 2)

      // Every one of the 37 ids seeded above must have resolved — `fixtures.spec.ts:66-67`
      // already proves `TRANSACTION_JULY.punches.every((p) => known.has(p.biotime_id))`, so a
      // correct resolver quarantines NOTHING on this corpus. This is the assertion that makes
      // the `<=` below non-vacuous: without it, an engine that resolves zero identities and
      // quarantines every punch also satisfies "0 <= 148" and this file would be green on the
      // exact silent failure PD-133 exists to prevent.
      expect(
        summary.punches_quarantined,
        'all 37 badges are seeded above — nothing on this corpus is an unknown badge',
      ).toBe(0)

      // "Orphan punches ... queued, not dropped" (gate.md's C1 row; §2.5's table). PD-128:
      // the file's PRE-cleaning naive scan (148) and the SYSTEM's post-collapse residue are
      // two different facts that do not die together — collapsing the 45 duplicates changes
      // which punches are pending when the state machine runs, so the system's own count is
      // asserted as bounded by the file's, never re-derived as a second exact number this
      // file has no corpus source for (that second number is not asserted anywhere in this
      // wave without a name and a citation, per CONVENTIONS §5).
      expect(
        summary.unpaired_punches_queued + summary.orphan_outs_queued,
        'no punch may vanish: the post-collapse residue is bounded by the file\'s own pre-cleaning count',
      ).toBeLessThanOrEqual(TRANSACTION_JULY.expected.unpaired_naive)

      // The identity `CleaningSummary`'s own doc comment states: inserted = kept + collapsed +
      // discarded. A summary that does not close here is a summary hiding a punch.
      expect(summary.kept + summary.duplicates_collapsed + summary.noise_punches_discarded).toBe(
        summary.punch_events_inserted,
      )

      // "Every action has a cleaning_action row" (gate.md's C1 row) — scoped here to the three
      // rules this file's own row names (as §2a corrects it: same_state_duplicate, noise_pair,
      // orphan); the exhaustive claim over all six rules belongs to `no-silent-cleaning.spec.ts`
      // (the boundary in this file's header).
      const { rows: actionRows } = await ownerPool().query<{ rule: string; action: string; punches: string }>(
        `SELECT rule, action, coalesce(sum(cardinality(punch_event_ids)), 0)::text AS punches
           FROM cleaning_action
          WHERE import_batch_id = $1
          GROUP BY rule, action`,
        [batch.id],
      )
      const collapsed = actionRows.find((row) => row.rule === 'same_state_duplicate' && row.action === 'collapsed')
      expect(
        Number(collapsed?.punches ?? 0),
        'the 45 collapses are real cleaning_action rows, not only a field on the summary object',
      ).toBe(summary.duplicates_collapsed)
      const discarded = actionRows.find((row) => row.rule === 'noise_pair' && row.action === 'discarded')
      expect(Number(discarded?.punches ?? 0)).toBe(summary.noise_punches_discarded)
      // PD-128's row (gate.md §2a): the residue clause is a CONJUNCTION, not only the `<=`
      // bound above — "with a cleaning_action row for every difference". `CLEANING_RULES`
      // carries exactly one `'orphan'` rule for both directions of an unpaired punch
      // (`enums.ts:91-98`), so both `unpaired_punches_queued` (in-with-no-out) and
      // `orphan_outs_queued` (out-with-no-pending-in) land under the SAME `rule='orphan',
      // action='queued'` group — tying their sum to this real row set is what turns the bound
      // above from "no more than 148 queued" into "every queued punch left a row behind", the
      // anti-vacuity guard the bound alone cannot give.
      const queued = actionRows.find((row) => row.rule === 'orphan' && row.action === 'queued')
      expect(
        Number(queued?.punches ?? 0),
        'a queued punch that produced no cleaning_action row is a silent drop, not a queue',
      ).toBe(summary.unpaired_punches_queued + summary.orphan_outs_queued)
    })
  })
})
