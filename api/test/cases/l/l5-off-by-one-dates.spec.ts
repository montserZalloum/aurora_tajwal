import type { ImportWarning } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TRANSACTION_JULY } from '../../fixtures/corpus/index.js'
import { buildCsvUploadFixture, ensureCorpusDevicesFixture } from '../../fixtures/p3/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case L5** — `requirements.md:613`: *"Golden day-31 excluded from SS counters; day-31
 * header labeled '2026-05-01'; off-by-one date bugs; Golden."* CONVENTIONS §5 (:87) asks
 * every case-bank file to cite that line and it is cited here — but R-42 (the handoff's
 * directory-collision finding, `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1230`)
 * is explicit that the literal example on that line is phase 8's paste-migration case, on a
 * payroll SS-counter table phase 3 has no schema for, and `api/test/cases/l/` is claimed by
 * TWO catalogues (phase 3's `l1…l9`, this wave's live import pipeline, and phase 8's
 * `l01…l10`, the migration tool). What phase 3 owns of "L5" is `gate.md`'s OWN row — the
 * off-by-one-date BUG CLASS requirements.md:613 names, exercised against the CSV upload
 * validator instead of against a spreadsheet phase 3 cannot read (R-12/PD-142, below) — not
 * requirements.md's worked example. This file reuses the bug class and, once, the literal
 * date `2026-05-01` requirements.md:613 names (see the third `it()` below); it does not
 * reuse the day-31/SS-counter column shape.
 *
 * `gate.md:32` (§2's own row): *"a day-31 column labelled `2026-05-01` is rejected; dates
 * are validated against the batch window."* `gate.md:118` (§2a, correcting it) and
 * `DECISIONS.md:369` (PD-161) are the rulings this file actually follows:
 *
 * ## What this file is really guarding, and the trap the brief itself names
 *
 * **THE WINDOW IS INCLUSIVE AT BOTH ENDS, AND FORTY REAL PUNCHES SIT ON THE FAR BOUND.**
 * `punch.ts:327-338`'s own doc comment on `PunchSourceWindow` says so in capitals: *"BOTH
 * BOUNDS ARE INCLUSIVE, which is the one range in this codebase that is not half-open
 * `[from, to)`"* — because BioTime's row 2 declares `From <date> To <date>` inclusively and
 * `import_batch_window`'s CHECK allows `window_start = window_end`. `punch.ts:213-217`
 * repeats the same fact on `ImportBatchRow.window_start`/`window_end` and adds the sentence
 * this file exists to check: *"A row outside the declared window is an L5 validation
 * error, and the two cannot be compared once the declared one is inferred from the
 * rows."* `TRANSACTION_JULY.window` (`corpus/index.ts:120`) is `{start:'2026-07-01',
 * end:'2026-08-01'}`, and **forty of the corpus's real 1,560 punches are dated exactly
 * `2026-08-01`** — verified here at runtime (the first two `it()`s below), not merely quoted, and
 * including biotime_id `10`'s (ناجح المعايطة's) 06:00 out-punch, the pair `c3` already
 * asserts as one shift crossing the month at `entry_date = 2026-07-31` with
 * `duration_seconds = 44160`. So the obvious first fixture a case author reaches for — "a
 * July file containing an August punch" — is a case the corpus PROVES must be **ACCEPTED**,
 * never rejected: rejecting it would silently drop forty real punches, one of them the
 * phase's own signature month-crossing example. An out-of-window fixture has to be dated
 * `2026-08-02` or later (PD-161); the boundary date itself is this file's negative control,
 * asserted GREEN in the second `it()` below precisely because it is not this file's red.
 *
 * ## Where the window comes from, for a `csv_upload` (R-33/R-12, PD-142/PD-161)
 *
 * `punch.ts:394-395`'s own comment on `PunchSourceResult.declared_window` — *"From row 2 for
 * a BioTime export; null for FILO and CSV, which declare nothing"* — describes the DEFAULT:
 * a `csv_upload` that does not ask for a row 2 declares nothing. `spec.md:226` gives
 * `csv_upload` the BioTime column contract, and `buildCsvUploadFixture`'s own
 * `declaredWindow` option (`fixtures/p3/index.ts:1596-1600`) exists precisely so an L5
 * fixture CAN write that row-2 declaration — *"Written as row 2, in BioTime's own `From
 * <date> To <date>` shape. Omitted → no row 2."* No spreadsheet reader or writer exists in
 * this workspace (`api/package.json` has no `exceljs`/`xlsx`/BIFF dependency; CONVENTIONS §2
 * puts ExcelJS in phase 8) — `git grep`/`find` confirm it fresh, today — so this is the only
 * buildable L5 fixture, and it needs no new contract and no library (PD-142).
 *
 * **A NAMING TRAP WORTH THE COMMENT PD-161 ASKS FOR.** `TRANSACTION_JULY.window` and
 * `buildCsvUploadFixture`'s own `declaredWindow` option are BOTH `{start, end}` — used
 * directly below, with no mapping needed. The trap sits one layer further in, inside
 * P3-T05's own future implementation: the PARSER's return type, `PunchSourceWindow`
 * (`punch.ts:339`), is `{from, to}` — byte-identical in shape to `FILO_AUG.window`
 * (`corpus/index.ts:178`) and NOT to `TRANSACTION_JULY.window` (`corpus/index.ts:120`,
 * `{start, end}`). Whoever writes `ingestion/csv-upload.parser.ts` and constructs a
 * `PunchSourceResult.declared_window` from row 2's parsed `start`/`end` must MAP
 * (`{from: start, to: end}`), never spread — a spread produces an object with the wrong
 * keys and no type error if it lands in a loose position. This file's own assertions never
 * need that value: the HTTP-facing type, `ImportBatchRow`, carries the window as two FLAT
 * fields, `window_start`/`window_end` (`punch.ts:219-220`), already `{start, end}`-shaped,
 * so nothing here constructs a `PunchSourceWindow` at all — the note is for whoever does.
 *
 * ## Where the red comes from
 *
 * `ingestion/csv-upload.parser.ts` does not exist (confirmed by `find` against
 * `api/src/operations/attendance/`) and no factory in the attendance barrel exposes a
 * CSV-specific `PunchSource` the way `createPunchSourceRunner()` exposes the ingest step
 * `c1` calls directly (`operations/attendance/index.ts:167-168`, `ingestion.factories.ts`).
 * There is therefore no compiling, in-process way to exercise the window check the way `c1`
 * exercises cleaning — the only real surface is HTTP. `attendance-import.module.ts`
 * registers `controllers: []` (its own header, verbatim: *"An empty module registers NO
 * controller and therefore no route, so every phase-3 path still answers 404 in the real
 * error envelope"*), wired into `AppModule` at `app.module.ts:116`, so `POST /api/imports`
 * and `GET /api/imports/{id}/cleaning-report` both 404 today. Every assertion below is
 * written against the FUTURE response those routes will answer once P3-T05 lands (`spec.md`
 * §2.2's importer, the same task `csv-upload.parser.ts` is filed under, PD-142) — never
 * against today's 404, which is why the red passing today is exactly as informative as a
 * `404` and no more: `assertSanity` below fails every `it()` on today's status precisely
 * because it insists on the FUTURE one.
 *
 * ## The one design choice this file makes that no PD pins yet, stated so it can be checked
 *
 * `gate.md:32`/`:118` say a row outside the window "is rejected"; neither says whether that
 * means the WHOLE upload refuses (a 422, no batch) or the ONE row is dropped while the rest
 * of the file still imports. This file commits to the second reading, on textual grounds
 * strong enough to act on but not yet a ruling:
 *   - `CleaningSummary.rows_rejected` (`punch.ts:688`) is doc-commented, verbatim, *"Rows no
 *     `PunchRow` could be made from at all — an L5 failure, not an L8 warning"* — a COUNT
 *     sitting beside `punch_events_inserted`/`punch_events_already_present` in ONE closed
 *     identity, `parsed_rows = inserted + already_present + rejected` (`punch.ts:656`,
 *     restated `:663`), which only balances if a batch can be PARTIALLY successful.
 *   - `IMPORT_STATUSES` (`enums.ts:39-48`) carries `completed_with_warnings` as a status
 *     distinct from both `completed` and `failed` — a value with nothing to mean if every
 *     row-level defect either passes silently or fails the whole batch.
 *   - `import-biotime-idempotent.spec.ts` (landed, wave 7) already establishes the house
 *     pattern for an analogous per-row defect: mechanism 3's unknown embedded device serial
 *     still gets a CREATED batch (`result: 'accepted'`, HTTP 201) that is merely "loud about
 *     failing" via `batch.status = 'failed'` and `batch.error` — never a 422 with no batch.
 *     An L5 date defect is weaker than an FK-violating serial (nothing stops the ROW from
 *     being written; the parser chooses not to), so if even the harder case gets a created
 *     batch, the softer one plausibly does too.
 * On this reading, `ImportWarning.source_row_no` (`punch.ts:276-283`, quoted below) is what
 * makes a rejection LOCATABLE — the brief's own point: *"a rejection nobody can locate in a
 * 1,700-line file is not actionable."* Two things this file therefore deliberately does
 * NOT assert, because neither is pinned by any PD or contract today: the exact
 * `batch.status` string once a row is rejected (`completed` vs `completed_with_warnings`
 * are both textually defensible; only `failed` is excluded, and only because mechanism 3's
 * own "loud about failing" language ties `failed` to a batch that could not proceed at all,
 * which a single stale row does not make true of the rest of the file); and the `code`
 * string or the `detail` object's key names on the warning itself, since `detail` is typed
 * `Record<string, unknown>` (`punch.ts:282`) and no L5-specific code is registered anywhere
 * (`errors.ts` has no phase-3 entries in `DOMAIN_ERROR_CODES` at all yet). What IS asserted
 * — `source_row_no`, and the offending date appearing somewhere in the warning's own text —
 * is the smallest claim that still makes "rejected, and locatable" checkable.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `import-biotime-idempotent.spec.ts` owns the checksum/natural-key/device-serial/
 * object-store mechanisms of `gate.md:66`; nothing here re-imports a duplicate or an
 * overlapping file. `c1`…`c9` and `no-silent-cleaning.spec.ts` own the CLEANING rules
 * (`CLEANING_RULES`, `enums.ts:91-99`) — an L5 rejection happens at PARSE time (station A,
 * `spec.md:206-212`), before any cleaning rule runs, and none of `same_state_duplicate`,
 * `noise_pair`, `orphan`, `over_20h_span`, `roster_aware_pair`, `punch_state_breach`,
 * `filo_night_repair` or `manual_pair` is exercised or asserted on here. `l1`, `l2`, `l8`,
 * `l9` (siblings, R-12/PD-142's same assignment to P3-T05) own header-binding, the
 * physical-vs-parsed row count, NBSP/broken-date/name-in-column tolerance and the bare-`24`
 * unit ambiguity respectively; none of those corruptions is applied to any fixture below.
 * `withAttendanceSettings`/`setAttendanceSettings` (PD-148) is not called: this file reads
 * no `legal_entity` setting and is not in PD-148's caller list. No fixture here imports the
 * 1,560-row July corpus itself (only `TRANSACTION_JULY.window` and `.punches`, read as pure
 * data, no database involved) — R-21/PD-147's one-`it()`-per-heavy-import rule does not bind
 * this file, and each `it()` below re-seeds its own two-or-three-row fixture fresh, exactly
 * as `import-biotime-idempotent.spec.ts` does for the same reason (`setup.ts:128-130`
 * truncates every business table before EACH test, not each file).
 *
 * ## Every citation above, opened against this tree on 2026-09-05 — three had moved
 *
 * `punch.ts:213-217`, `:276-283`, `:327-338`, `:394-395`, `:656`, `:663`, `:688`;
 * `enums.ts:39-48`, `:91-99`; `corpus/index.ts:120`, `:178`; `fixtures/p3/index.ts:1596-1600`;
 * `app.module.ts:116`; `requirements.md:613`; `gate.md:32`, `:118`; `DECISIONS.md:369`
 * (PD-161), `:335` (PD-142) — all read exactly as quoted above, verified fresh rather than
 * copied from any brief. THREE had drifted from where the ledger/handoff first placed them:
 * `punch.ts`'s *"BOTH BOUNDS ARE INCLUSIVE"* sentence sat at `:283-284` when PD-161 was
 * written (itself already a correction of the ledger's original `:335-345`) and is at
 * `:327-338` now; `declared_window`'s *"null for FILO and CSV"* comment sat at `:349` when
 * R-33 was written and is at `:394-395` now; and the handoff's R-24 cites `support/app.ts:
 * 125` for the global `/api` prefix, which is not where it lives — `support/app.ts` calls
 * `configureApp(nest)` (its own line 118) and the prefix itself is set at
 * `platform/http/bootstrap.ts:26` (`app.setGlobalPrefix('api')`). T03a regenerated the
 * corpus and widened rule templates after these were written; nothing above was mis-cited
 * when written, and nothing here relies on a citation without re-opening it first.
 */

/** The FUTURE shape of `POST /api/imports`, typed loosely because today's response is a 404
 *  envelope with none of these fields — a strict cast would throw before an `expect` ran.
 *  `warnings`/`window_start`/`window_end` come straight off `ImportBatchRow` (`punch.ts:196-
 *  269`), never retyped by hand beyond the optional-everywhere loosening every sibling HTTP
 *  spec in this wave applies for the same reason. */
type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  job_id?: string | null
  batch?: {
    id?: string
    status?: string
    error?: string | null
    row_count?: number
    inserted_count?: number
    window_start?: string | null
    window_end?: string | null
    warnings?: readonly ImportWarning[]
  }
}

/** The FUTURE shape of `GET /api/imports/{id}/cleaning-report` (`CleaningReportResponse`,
 *  `punch.ts:727-739`) — `totals` is `CleaningSummary` (`punch.ts:668-714`). */
type CleaningReportBody = {
  status?: string
  totals?: {
    parsed_rows?: number
    rows_rejected?: number
    punch_events_inserted?: number
    punch_events_already_present?: number
  }
  warnings?: readonly ImportWarning[]
}

type PunchEventReadBack = { punch_state: 'check_in' | 'check_out'; punched_at: Date; source_row_no: number | null }

/**
 * The house pattern for a route this wave has not registered a controller for yet
 * (`travel-matrix-symmetric.spec.ts`'s own copy, itself citing `inv-21.spec.ts:257-303`) — no
 * shared support file per R-21/PD-147's "no fixture-writing lane touches a shared file"
 * spirit, so this is a fourth-or-fifth copy, not an import. `allowed` names every status this
 * request can legitimately answer with TODAY (404) or once P3-T05 registers
 * `AttendanceImportModule`'s controller. 403 and 500 are excluded unconditionally:
 * `asStaff()` grants every code in `PERMISSIONS` including `attendance.import.run`
 * (`authz/matrix.ts:282`, PD-164), so a permission failure cannot masquerade as either
 * outcome, and an empty module cannot 500. Whenever the answer is not yet `future`, it must
 * be the one error envelope (CONVENTIONS §4:78) — never a bare status a wrong URL or a
 * dropped connection could also produce.
 */
function assertSanity(
  response: { status: number; text: string; body: unknown },
  allowed: readonly number[],
  future: number,
  label: string,
): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a controller that exists but throws is not this file\'s subject (handoff §B.4)',
  ).not.toBe(500)
  if (response.status !== future) {
    const envelope = response.body as {
      code?: unknown
      message_ar?: unknown
      message_en?: unknown
      trace_id?: unknown
    }
    // CONVENTIONS §4:78 — the one error envelope, checked rather than assumed: a 404 must
    // arrive as `{code, message_ar, message_en, details, trace_id}`, never a bare status a
    // wrong URL could also produce.
    expect(typeof envelope.code, 'the code is a string, never a bare HTTP number').toBe('string')
    expect(typeof envelope.message_ar).toBe('string')
    expect(typeof envelope.message_en).toBe('string')
    expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
  }
  expect(response.status, `${label}: got ${response.status} (${response.text})`).toBe(future)
}

describe('L5 — the CSV upload validator checks every row against the window it declares (requirements.md:613, gate.md:32/:118, PD-161)', () => {
  describe('the corpus itself — the inclusive bound is a fact, not a reading (CONVENTIONS §5:88)', () => {
    it('TRANSACTION_JULY.window is {2026-07-01, 2026-08-01} — the exact bound every fixture below is built against', () => {
      expect(TRANSACTION_JULY.window).toEqual({ start: '2026-07-01', end: '2026-08-01' })
    })

    it('forty real punches sit exactly on the far bound, including ناجح\'s (biotime_id 10) 06:00 out-punch — the corpus\'s own negative control', () => {
      const onTheBound = TRANSACTION_JULY.punches.filter((p) => p.date === TRANSACTION_JULY.window.end)
      expect(onTheBound).toHaveLength(40)

      const najeh = onTheBound.find(
        (p) => p.biotime_id === '10' && p.time === '06:00' && p.punch_state === 'Check Out',
      )
      // c3-midnight-month-crossing.spec.ts asserts the PAIR this punch belongs to
      // (entry_date=2026-07-31, duration_seconds=44160); this file only needs the punch
      // itself, to prove the far bound is real data and not an invented edge case.
      expect(najeh, 'ناجح\'s 06:00 checkout on 2026-08-01 is missing from the corpus').toBeDefined()
    })
  })

  describe('POST /api/imports validates dates against the DECLARED (row-2) window, per file — not against the rows\' own span (R-33/PD-161)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('the inclusive far bound itself — a punch dated exactly the window\'s own `end` — is ACCEPTED, never rejected as out-of-window', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture(
        [
          { biotime_id: 'l5-981', date: '2026-07-15', time: '07:00', punch_state: 'Check In' },
          // Exactly TRANSACTION_JULY.window.end — the corpus's own far bound, not an
          // invented one, per CONVENTIONS §5.
          { biotime_id: 'l5-981', date: TRANSACTION_JULY.window.end, time: '06:00', punch_state: 'Check Out' },
        ],
        { declaredWindow: { start: TRANSACTION_JULY.window.start, end: TRANSACTION_JULY.window.end } },
      )
      // Row 6 by buildCsvUploadFixture's own documented arithmetic (1 title + 1 window line
      // + 1 employee header + 1 column header + row index 1) — verified against the actual
      // generated buffer while drafting this file, not merely computed by hand.
      const boundaryRowNo = 6

      const agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201], 201, 'POST /api/imports (boundary punch on window.end)')
      const body = response.body as ImportPostBody

      expect(body.result).toBe('accepted')
      expect(
        body.batch?.warnings?.some((w) => w.source_row_no === boundaryRowNo),
        'the boundary row must carry no rejection warning — the bound is inclusive',
      ).toBe(false)
      expect(body.batch?.window_start).toBe(TRANSACTION_JULY.window.start)
      expect(body.batch?.window_end).toBe(TRANSACTION_JULY.window.end)

      // The read-back: BOTH rows landed as real punch_event rows, not just an accepted
      // envelope with the boundary quietly dropped.
      const { rows } = await ownerPool().query<PunchEventReadBack>(
        `SELECT punch_state, punched_at, source_row_no FROM punch_event
          WHERE raw_badge = $1 ORDER BY punched_at`,
        ['l5-981'],
      )
      expect(rows, 'both the ordinary row and the boundary row must be imported').toHaveLength(2)
      const boundaryPunch = rows[1]
      expect(boundaryPunch?.punch_state).toBe('check_out')
      expect(new Date(boundaryPunch!.punched_at).toISOString()).toBe(
        new Date(`${TRANSACTION_JULY.window.end}T06:00:00+03:00`).toISOString(),
      )
      // punch_event.source_row_no (0300:150) is what lets an L8 warning — or, here, a clean
      // import — point at the exact line that produced a punch.
      expect(boundaryPunch?.source_row_no).toBe(boundaryRowNo)
    })

    it('one day past the inclusive end (2026-08-02) is rejected, and the rejection names WHICH row and WHICH date', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture(
        [
          { biotime_id: 'l5-982', date: '2026-07-20', time: '07:00', punch_state: 'Check In' },
          // PD-161: the out-of-window fixture must be dated 2026-08-02 or later — one day
          // past the corpus's own inclusive `end`, never the boundary itself.
          { biotime_id: 'l5-982', date: '2026-08-02', time: '07:00', punch_state: 'Check In' },
        ],
        { declaredWindow: { start: TRANSACTION_JULY.window.start, end: TRANSACTION_JULY.window.end } },
      )
      const rejectedRowNo = 6 // row index 1, same arithmetic as the boundary case above.

      const agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201], 201, 'POST /api/imports (one row past the inclusive end)')
      const body = response.body as ImportPostBody

      // A batch is still CREATED — this file's own header explains why no PD yet pins the
      // exact status string beyond excluding `failed` (mechanism 3's "loud about failing"
      // language ties that value to a batch that could not proceed at all).
      expect(body.result).toBe('accepted')
      expect(body.batch?.status).not.toBe('failed')

      const rejection = body.batch?.warnings?.find((w) => w.source_row_no === rejectedRowNo)
      expect(rejection, `no warning names row ${rejectedRowNo} — the rejection is not locatable`).toBeDefined()
      // `detail` is free-form (`Record<string, unknown>`, punch.ts:282) and no L5-specific
      // `code` is registered anywhere yet, so this checks the INFORMATION the brief asks
      // for — the offending date, present somewhere in the warning's own text — rather than
      // a key name nobody has ruled on.
      expect(
        JSON.stringify(rejection),
        'the rejection must name the offending date, not just a row number nobody can act on',
      ).toContain('2026-08-02')

      const report = await agent.get(
        `/api/imports/${body.batch?.id ?? fixtureId('IMPBFALLBACK', 1)}/cleaning-report`,
      )
      assertSanity(report, [404, 200], 200, 'GET /api/imports/{id}/cleaning-report (one row past the inclusive end)')
      const totals = (report.body as CleaningReportBody).totals
      // punch.ts:656/:663's own identity, closed on this call's own two rows: the valid row
      // is inserted, the out-of-window row is rejected, and rejected is NEVER conflated with
      // collapsed/already-present (PD-128's own warning, restated for this file's own count).
      expect(totals?.parsed_rows).toBe(2)
      expect(totals?.rows_rejected).toBe(1)
      expect(totals?.punch_events_inserted).toBe(1)
      expect(
        (totals?.punch_events_inserted ?? 0) + (totals?.punch_events_already_present ?? 0) + (totals?.rows_rejected ?? 0),
      ).toBe(totals?.parsed_rows)

      // The read-back: the rejected row never became a punch_event at all.
      const { rows } = await ownerPool().query<PunchEventReadBack>(
        `SELECT punch_state, punched_at, source_row_no FROM punch_event WHERE raw_badge = $1`,
        ['l5-982'],
      )
      expect(rows, 'only the in-window row may land; the out-of-window row must not').toHaveLength(1)
      expect(new Date(rows[0]!.punched_at).toISOString()).toBe(
        new Date('2026-07-20T07:00:00+03:00').toISOString(),
      )
    })

    it("gate.md's own worked date, 2026-05-01, on the NEAR side of the window, is rejected and named the same way (requirements.md:613's literal date, never its day-31/SS-counter column shape — R-42)", async () => {
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture(
        [
          { biotime_id: 'l5-983', date: '2026-07-10', time: '07:00', punch_state: 'Check In' },
          { biotime_id: 'l5-983', date: '2026-07-10', time: '15:00', punch_state: 'Check Out' },
          // gate.md:32's own literal date, `2026-05-01` — two months before the window even
          // opens. Reused as a VALUE only: this is an ordinary BioTime-shaped punch row, not
          // requirements.md:613's day-31-labelled SS-counter column (R-42).
          { biotime_id: 'l5-983', date: '2026-05-01', time: '08:00', punch_state: 'Check In' },
        ],
        { declaredWindow: { start: TRANSACTION_JULY.window.start, end: TRANSACTION_JULY.window.end } },
      )
      const rejectedRowNo = 7 // 1 title + 1 window + 1 header + 1 column header + row index 2.

      const agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201], 201, "POST /api/imports (gate.md's own 2026-05-01, near side)")
      const body = response.body as ImportPostBody

      expect(body.result).toBe('accepted')
      const rejection = body.batch?.warnings?.find((w) => w.source_row_no === rejectedRowNo)
      expect(rejection, `no warning names row ${rejectedRowNo}`).toBeDefined()
      expect(JSON.stringify(rejection)).toContain('2026-05-01')

      // The read-back: the two ordinary rows land, dated 2026-05-01 does not — proving the
      // window is checked on BOTH sides, not merely against the far bound the obvious first
      // fixture would exercise.
      const { rows } = await ownerPool().query<PunchEventReadBack>(
        `SELECT punch_state, punched_at, source_row_no FROM punch_event
          WHERE raw_badge = $1 ORDER BY punched_at`,
        ['l5-983'],
      )
      expect(rows).toHaveLength(2)
      expect(rows.every((r) => new Date(r.punched_at).toISOString().startsWith('2026-07-10'))).toBe(true)
    })
  })
})
