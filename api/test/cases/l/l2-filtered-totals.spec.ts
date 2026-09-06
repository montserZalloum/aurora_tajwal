import type { CleaningSummary, ImportBatchRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TRANSACTION_JULY } from '../../fixtures/corpus/index.js'
import { buildCsvUploadFixture, ensureCorpusDevicesFixture } from '../../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case L2** — «a batch summary counts every row of the file, hidden/filtered rows
 * included; `row_count` equals the physical row count» (`gate.md`:31, Group L). The row's
 * origin is `docs/requirements.md` §10 line 610: JPMC/Tadamon/shutdown spreadsheets whose
 * PAYROLL total hid rows behind an Excel filter, so a totals cell under-reported the month.
 * **R-42** (`handoff`:1230) names `requirements.md`'s own L1/L5/L9 NUMBERS (the day-31 column,
 * the bare «24» deduction, and the rest) as phase 8's — `POST /attendance/paste` migration
 * cases, on tables this phase has no schema for. R-42's text does not name L2 by row, but its
 * reasoning reaches it identically: L2's own 5,404.22/13,894.82/12,812/18,633.50/42,368.42 are
 * PAYROLL totals on the same migration tables, so none of them is reused below either — only
 * the LINE is cited, per CONVENTIONS.md:87's case-bank rule.
 *
 * ## The second half of the gate row is false as written, and its correction is this file's
 * subject (`gate.md` §2a:117, PD-130, `DECISIONS.md`:308)
 *
 * `row_count` and «the physical row count» CANNOT be one field. `punch.ts`'s own identity —
 * `parsed_rows = punch_events_inserted + punch_events_already_present + rows_rejected`
 * (currently at `:656`; `gate.md`:117 itself cites this as `punch.ts:588` and R-11
 * (`handoff`:945) cites `:586-590` and `:601` — both HAVE MOVED, drifted upward by T03a's own
 * edits to `ImportBatchRow`'s doc comment for this very PD, and are corrected here rather
 * than silently copied, following `inv-18.spec.ts`'s own precedent for a moved citation) —
 * holds on `row_count` at **1,560** (`TRANSACTION_JULY.expected.punches`). But the July
 * export's own physical height is **1,708** (`TRANSACTION_JULY.expected.rows`, `extract.py`'s
 * `ws.max_row`). Both cannot be true of one field, so PD-130 adds a THIRD one:
 * `ImportBatchRow.physical_rows` / `CleaningSummary.physical_rows` (`punch.ts`:239 and :686
 * respectively) carries 1,708, while `row_count` / `parsed_rows` (`punch.ts`:226, :673) keeps
 * the 1,560 identity closed. **A CSV has no Excel filter** — there is nothing to hide — so
 * this file's honest analogue of «hidden/filtered rows included» is the PHYSICAL count
 * INCLUDING the title, the declared window, every section header, every column header and
 * every blank spacer: everything a naive «count the punches» reading would silently drop.
 *
 * **THE TRAP INSIDE THE TRAP (PD-130), named so nobody below falls into it.** 1,708 − 1,560 =
 * 148, and 148 is ALSO `TRANSACTION_JULY.expected.unpaired_naive` — `gate.md` §2a's corrected
 * C1 number, computed by an entirely different mechanism (the naive pairing state machine
 * over CLEANED punches) about an entirely different thing. An author who lands on
 * `rows_rejected === 148` has found a number that looks corroborated TWICE and is
 * corroborated by neither. This file never computes `rows_rejected` — that field belongs to
 * `CleaningEngine`, which this file never calls (see the boundary below) — and the one place
 * the coincidence is written down is a comment, never an assertion that could be satisfied by
 * the wrong arithmetic.
 *
 * **THE DECOMPOSITION, not just the difference.** `gate.md` §2a and PD-130 both spell the gap
 * as 1 title + 1 declared-window line + 37 section headers + 37 column-header rows + 72
 * blanks. `fixtures/corpus/fixtures.spec.ts:70-86` (landed) already proves this arithmetic
 * closes on `TRANSACTION_JULY.expected`'s own five sub-counts — that is a fact about the
 * committed JSON, settled before this task existed, and this file does not re-prove it. What
 * THIS file proves instead, and what fixtures.spec.ts cannot, is that `buildCsvUploadFixture`
 * (`p3/index.ts`:1677-1721, PD-142/R-12), fed the corpus's own 1,560 punches, actually BUILDS
 * a byte-for-byte file whose real, counted line total reproduces that same 1,708 — the
 * builder's own doc comment states the formula at `p3/index.ts`:1646-1653 and this is that
 * formula exercised, not re-typed.
 *
 * ## Where the red comes from, and where it does not
 *
 * `attendance-import.module.ts` registers `controllers: []` (its own header, and
 * `app.module.ts`:92's comment: «AttendanceImportModule P3-T05 imports · cleaning report ·
 * punches») — every path under `/api/imports` 404s in the real error envelope today, which is
 * this file's sanctioned red (brief clause (a)). This file does NOT call
 * `PunchSourceRunner`/`createPunchSourceRunner()` — that is `c1`'s and the rest of case group
 * C's path, exercising the already-parsed-JSON port directly (`c1-cleaning-parameters.
 * spec.ts`:62-75's own header says so) — because the L family's whole point (PD-142) is the
 * OTHER half of ingestion: real CSV BYTES through `POST /imports`'s multipart body, which is
 * what a physical-row count is actually a fact about. The corrected contract fields
 * themselves (`ImportBatchRow.physical_rows`, `CleaningSummary.physical_rows`) are plain TS
 * types with no implementation behind them to be missing, so asserting they exist and are two
 * independent numbers is GREEN today, as the brief allows.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `fixtures.spec.ts:70-86` owns the JSON-only decomposition and the 148-coincidence write-up
 * (this file cites, never repeats, that proof). `c1-cleaning-parameters.spec.ts` (landed) already
 * asserts this SAME `row_count`/`physical_rows` pair, on this same corpus, at `c1`:281/:284 (on
 * `ImportBatchRow`) and `c1`:298/:299 (on `CleaningSummary`) — so the field is not this file's
 * discovery and the boundary is the TRANSPORT, not the numbers: `c1` reaches those fields by
 * calling `PunchSourceRunner.ingest()` directly with already-parsed JSON rows (the port, no
 * bytes, no HTTP, no multipart parsing to get right); this file reaches the identical pair
 * through `POST /api/imports`'s csv_upload BYTE path (PD-142/R-12) — the multipart body, the
 * `createImportSchema` refinement, and the CSV line-count arithmetic (`physicalRowCount`,
 * :168 above) are all upstream of `PunchSourceRunner` and are exactly what `c1` never touches
 * (`c1`:65 says its own corpus «is already-parsed JSON, not a file to upload»). So this file's
 * residue over `c1` is not `physical_rows` itself but the BUILDER/byte-count closure (:168) and
 * the controller/HTTP-envelope path that has to exist before that pair can ever reach a client;
 * once P3-T05 lands, this test and `c1`'s will assert the same two numbers on the same batch
 * through two different doors, which is by design (PD-142 draws the line between the doors, not
 * between the fields). `import-biotime-idempotent.spec.ts` (landed, same builder) owns
 * checksum/natural-key idempotency through two SMALL, mechanism-sized fixtures; it does not
 * assert `physical_rows` (confirmed: the only hit in that file is a doc comment at `:80`). `l1`
 * owns header-lying, `l5` the window bound, `l8` NBSP/broken-date/name-in-column tolerance, and
 * `l9` the undeclared-unit column — none of `buildCsvUploadFixture`'s other options (`header`,
 * `corrupt`) are touched below. Nothing here reads `ot_authorization_gate_from` or any other
 * `legal_entity` setting, so `withAttendanceSettings` (PD-148/R-16) does not bind this file.
 *
 * ## Contract over prose, and the prefix (R-24, CONVENTIONS §4)
 *
 * The request is built from `createImportSchema` (`punch.ts`:84-136), never from `spec.md`
 * §4's table: a `csv_upload` needs at least one of `device_id`/`site_id` (`:129-135` — R-31,
 * `handoff`:1135, notes this is «at least one», not «exactly one»; both is also accepted, but
 * only `device_id` is supplied below). Every path starts `/api` (`bootstrap.ts`:26's
 * `app.setGlobalPrefix('api')`, wired into this harness by `support/app.ts`:125's
 * `configureApp(nest)` — CONVENTIONS §4). `asStaff()` (`support/app.ts`) grants every code in
 * `matrix.ts`,
 * including `attendance.import.run` (`matrix.ts`:286, the permission `ImportsController` will
 * require, `matrix.ts`:1273-1277) — PD-164 — so a 403 can never masquerade as this file's 404,
 * and the sanity checks below assert that directly rather than assuming it.
 */

/**
 * The FUTURE shape of `POST /imports`'s body, typed loosely and with every field optional —
 * today's body is a 404 envelope carrying none of them, and a strict cast would throw before
 * any `expect` ran (`import-biotime-idempotent.spec.ts`'s own `ImportPostBody`, same reason).
 */
type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    row_count?: number
    physical_rows?: number
  }
}

describe('L2 — filtered totals: a batch summary counts every row of the file, hidden rows included (docs/requirements.md §10 line 610)', () => {
  describe('the corrected contract shape (PD-130) — plain TypeScript types, green today, no HTTP and no database', () => {
    it('ImportBatchRow.row_count and .physical_rows, and CleaningSummary.parsed_rows and .physical_rows, are four independent, non-optional numbers', () => {
      // If PD-130's third field did not exist on either type, this object literal would fail
      // to COMPILE (an excess/missing property), which is the whole value of writing it as a
      // typed literal rather than as a loose `{ ... }`. `Pick` narrows to the two fields this
      // case is about; nothing else on either type is this file's business.
      const batchRow: Pick<ImportBatchRow, 'row_count' | 'physical_rows'> = {
        row_count: TRANSACTION_JULY.expected.punches, // 1,560 — punch.ts:226
        physical_rows: TRANSACTION_JULY.expected.rows, // 1,708 — punch.ts:239
      }
      const cleaningTotals: Pick<CleaningSummary, 'parsed_rows' | 'physical_rows'> = {
        parsed_rows: TRANSACTION_JULY.expected.punches, // punch.ts:673
        physical_rows: TRANSACTION_JULY.expected.rows, // punch.ts:686
      }
      expect(batchRow.row_count, "row_count must stay parsed_rows, never the file's line count").toBe(1560)
      expect(batchRow.physical_rows, 'physical_rows is the third field, not a recomputed row_count').toBe(1708)
      expect(batchRow.row_count).not.toBe(batchRow.physical_rows)
      expect(cleaningTotals.parsed_rows).toBe(batchRow.row_count)
      expect(cleaningTotals.physical_rows).toBe(batchRow.physical_rows)
    })

    it("buildCsvUploadFixture, fed the REAL July corpus, reproduces the corpus's own physical height by its own arithmetic — the decomposition, not the bare subtraction", () => {
      // The corpus reports 37 distinct badges independently of anything this file builds;
      // the assertion below only means something if that independent count and the builder's
      // own block-grouping (`p3/index.ts`:1684-1690, keyed by `biotime_id`) agree.
      const distinctBadges = new Set(TRANSACTION_JULY.punches.map((p) => p.biotime_id)).size
      expect(distinctBadges, 'the corpus itself must carry 37 distinct badges for the block count below to mean anything').toBe(
        TRANSACTION_JULY.expected.blocks,
      )

      const fixture = buildCsvUploadFixture(TRANSACTION_JULY.punches, {
        declaredWindow: TRANSACTION_JULY.window, // {start,end} — already the shape buildCsvUploadFixture wants; no mapping needed (contrast l5/FILO, R-33)
        extraPhysicalRows: TRANSACTION_JULY.expected.blank_rows, // 72
      })

      // THE DECOMPOSITION (gate.md §2a, PD-130): 1 title + 1 window line + 37 section
      // headers + 37 column-header rows + 72 blanks, sitting ABOVE the 1,560 punches. Built
      // from `TRANSACTION_JULY.expected`'s own named sub-counts, never from a hand count.
      const decomposition =
        1 /* the 'Transaction' title line */ +
        1 /* the 'From ... To ...' declared-window line */ +
        TRANSACTION_JULY.expected.blocks /* one 'Employee: ...' section header per block */ +
        TRANSACTION_JULY.expected.header_rows /* one 'Date,Time,...' column header per block */ +
        TRANSACTION_JULY.punches.length /* the punches themselves */ +
        TRANSACTION_JULY.expected.blank_rows /* spacer lines between blocks */
      expect(decomposition, 'the five-term decomposition must close on the corpus\'s own rows total').toBe(
        TRANSACTION_JULY.expected.rows,
      )
      // THE FIXTURE's OWN number (p3/index.ts:1719's `lines.length`), not a second hand count —
      // the brief's own instruction, and the property that makes this a test of the BUILDER
      // rather than a second read of the JSON's already-proven internal consistency.
      expect(fixture.physicalRowCount, "buildCsvUploadFixture must produce exactly the decomposition above").toBe(
        decomposition,
      )
      expect(fixture.physicalRowCount).toBe(1708)

      // THE TRAP, named rather than asserted as `rows_rejected` — nothing in this file computes
      // that field, which belongs to `CleaningEngine` (c1's, no-silent-cleaning's territory).
      // `fixture.physicalRowCount - TRANSACTION_JULY.punches.length` is 148, and
      // `TRANSACTION_JULY.expected.unpaired_naive` is ALSO 148 — `fixtures.spec.ts`:84-85
      // (landed) already asserts both halves of that coincidence on the committed JSON; this
      // file adds nothing by re-asserting the same two numbers on the same JSON, so — per the
      // header above — the coincidence is written down HERE ONLY as this comment, never as an
      // assertion this file could satisfy with the wrong arithmetic (`rows_rejected === 148`).
    })
  })

  describe('POST /api/imports must report BOTH counts once P3-T05 lands — RED today (attendance-import.module.ts registers no controller)', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    // ONE it(): building and uploading the full 1,708-line July corpus as csv_upload bytes is
    // this file's one non-trivial step. `test/setup.ts` truncates every business table before
    // EACH test (PD-147/R-21), so nothing expensive seeded in a `beforeAll` would survive past
    // a first `it()` — this file sidesteps the question entirely by seeding only one device row
    // (`ensureCorpusDevicesFixture`) inside this single case, never the corpus itself into the
    // database (which is c1's territory, not this file's).
    it('answers row_count = 1,560 (parsed_rows) and physical_rows = 1,708 for the July corpus uploaded as csv_upload bytes', async () => {
      // THE SESSION IS SEEDED HERE, NOT IN `beforeAll` (PD-173). The paragraph directly above
      // states the rule this block was breaking: `setup.ts` truncates every business table
      // before EACH test — `session` and `user_account` included — so a session minted in
      // `beforeAll` is gone before this body runs, and the request answers 401 SessionInvalid
      // deterministically, for every possible implementation. `assertSanity` allows [404, 201],
      // so 401 is not even a legible red. `l1:221`, `l5:293` and `l9:288` all mint the agent
      // inside their `it()`; this file was the only one that did not, which is why the defect
      // survived P3-T03b's critics — nothing reaches authentication while the route 404s.
      // Found by the P3-T05 lane, which diagnosed it against three clean re-runs and correctly
      // refused to edit the spec itself.
      agent = (await app.asStaff()).agent
      const devices = await ensureCorpusDevicesFixture()
      // Same builder call as the green test above, same corpus, same golden numbers —
      // deliberately not re-derived: this is the FILE this file's whole claim is about.
      const fixture = buildCsvUploadFixture(TRANSACTION_JULY.punches, {
        declaredWindow: TRANSACTION_JULY.window,
        extraPhysicalRows: TRANSACTION_JULY.expected.blank_rows,
      })
      expect(fixture.physicalRowCount, 'sanity: the file this test uploads must itself be the 1,708-line file').toBe(1708)

      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id) // TRANSACTION_JULY's one device (CORPUS_DEVICE_SERIALS.karaj); a csv_upload may name a device directly (createImportSchema, punch.ts:84-136)
        .attach('file', fixture.buffer, fixture.filename)

      // Sanity FIRST, same pattern as `import-biotime-idempotent.spec.ts`'s `assertSanity` and
      // `inv-18.spec.ts`'s inline checks: never a permission failure wearing 404's clothes
      // (PD-164 — asStaff() already grants attendance.import.run), and never a 500 — an EMPTY
      // module (`controllers: []`) cannot throw, it can only fail to match a route.
      expect(response.status, "not a permission failure wearing 404's clothes (PD-164)").not.toBe(403)
      expect(response.status, 'an empty module cannot 500, only 404 (attendance-import.module.ts)').not.toBe(500)

      // The envelope shape TODAY (CONVENTIONS §4's one shape for every failure) — green now,
      // and still true the day the route answers something else entirely for a REAL failure;
      // it is not the assertion this file exists to flip.
      const envelope = response.body as {
        code?: string
        message_ar?: string
        message_en?: string
        details?: Record<string, unknown>
        trace_id?: string
        result?: string
        batch?: unknown
      }
      if (response.status === 404) {
        expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
        expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
      }

      // THE RED, PINNED. `attendance-import.module.ts` registers `controllers: []` — every path
      // under /api/imports 404s today, so this is the ONE assertion in this file expected to
      // flip red -> green, on the day P3-T05 registers the controller. It pins the FUTURE
      // status, never today's: writing `toBe(404)` here would assert today's absence and
      // invert the moment the route ships — the trap that caught three of wave 1's four lanes.
      // 201, not 200: `spec.md` §4 states only the DUPLICATE case's status; the ordinary
      // creation status is asserted on the strength of `idempotency.interceptor.ts`:32-33's own
      // doc comment — "Nest computes the HTTP status from the ROUTE's metadata (`@HttpCode()`,
      // else 201 for POST / 200 otherwise)" — the same reasoning `import-biotime-idempotent.
      // spec.ts` already uses for the same route's first-upload case.
      expect(
        response.status,
        `L2 (gate.md:31, corrected §2a:117/PD-130) — got ${response.status} (${response.text}), red until P3-T05 registers the route`,
      ).toBe(201)

      const body = response.body as ImportPostBody
      expect(body.result, 'a fresh checksum on an empty database is a NEW batch').toBe('accepted')
      // row_count STAYS parsed_rows (PD-130): csv_upload is one of the sources where one row is
      // one punch (punch.ts:654-656's carve-out), so the count is exactly what was offered.
      expect(body.batch?.row_count, 'row_count must stay parsed_rows, never the physical line count').toBe(
        TRANSACTION_JULY.expected.punches, // 1,560
      )
      // physical_rows is PD-130's third field — the CSV's honest analogue of «hidden/filtered
      // rows included»: there is no Excel filter on a text file, so what must not be silently
      // dropped is every LINE — title, window, headers and blanks included.
      expect(body.batch?.physical_rows, "physical_rows must equal the uploaded file's own line count").toBe(
        fixture.physicalRowCount,
      )
      expect(body.batch?.physical_rows).toBe(TRANSACTION_JULY.expected.rows) // 1,708
      // gate.md:31's «row_count equals the physical row count» is FALSE as written (PD-130) —
      // this is that correction, executed as two different numbers on the SAME batch.
      expect(body.batch?.row_count).not.toBe(body.batch?.physical_rows)
    })
  })
})
