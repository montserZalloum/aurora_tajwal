import type { ImportWarning } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  CSV_UPLOAD_HEADER,
  buildCsvUploadFixture,
  ensureCorpusDevicesFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case L9** — `requirements.md:617`: *"Maint deduction «24» read as 24h ⇒ hand-converted to
 * 12.90 = one day of 400 | deduction units ambiguity | Maint."* CONVENTIONS §5 (`:87`) asks
 * every case-bank file to cite that line, and it is cited here for the CASE — but **PD-163**
 * (`DECISIONS.md:371`, ruling on **R-42**,
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1230`) is explicit that
 * `requirements.md`'s own worked NUMBERS belong to phase 8: Maint's «24» is a PAYROLL
 * deduction, hand-converted against a 400-unit day, on tables this phase has no schema for
 * (`POST /attendance/paste`'s migration tool, not the live import pipeline this file tests).
 * What phase 3 owns of "L9" is the BUG CLASS the line names — *deduction units ambiguity* —
 * exercised against the CSV upload validator instead of against a payroll worksheet, and the
 * fixture below is `buildCsvUploadFixture`'s own `bare_duration_column` corruption, never
 * `requirements.md`'s «24» (R-42/PD-163, and R-12, `handoff:957`, for why a `csv_upload` is
 * the only buildable L fixture at all — no `exceljs`/`xlsx`/BIFF reader exists in any of the
 * five `package.json` files, confirmed fresh by `find` while writing this file).
 *
 * The phase-3 CASE is `gate.md:34`, verbatim: *"a bare `24` in an hours column with no unit
 * declaration is a validation error, not 24 hours."* `gate.md:116` (§2a) is what obliges
 * anyone to make it green at all — `l1`, `l2`, `l5` and `l9` are named in `gate.md` §2 with no
 * owning task until T03a assigns all four, together with `ingestion/csv-upload.parser.ts`, to
 * **P3-T05** (`DECISIONS.md:335`, PD-142).
 *
 * ## The principle, stated first because it is the whole of the case
 *
 * A column of numbers with no declared unit could be hours, days, a running total, or a
 * deduction — the file itself does not say, and nothing downstream can recover the fact once
 * a guess has been made silently. A system that reads a bare number as hours pays for a shape
 * it was never told the number had, and there is no way to tell afterwards that a guess
 * happened at all: the figure that lands in the ledger looks exactly as confident as one that
 * was declared. **The only safe answer is to REFUSE and say why** — the same principle INV-7
 * states one layer up for a different absence (`inv-07.spec.ts`, *"blank is not zero"*): the
 * ABSENCE of a declaration is INFORMATION, and treating it as a default is how a guess becomes
 * indistinguishable from a fact. This file is the CSV-validator's half of that principle;
 * nothing here decodes what an undeclared number might have meant, because deciding that is
 * exactly the guess the case forbids.
 *
 * ## The fixture, and the 6.3 that must not be misread (R-12/PD-142)
 *
 * `buildCsvUploadFixture`'s (`p3/index.ts:1677`, doc'd `:1615-1676`) `corrupt:
 * 'bare_duration_column'` option (`:1600`) is the only buildable L9 fixture: `csvDataRow`
 * (`:1745`), the per-line writer every data row passes through, unconditionally pushes the
 * literal `'6.3'` (`:1776`) as an **eleventh** field onto every row that none of
 * `CSV_UPLOAD_HEADER`'s ten declared columns (`p3/index.ts:1582-1593`) names
 * (`:1664-1669`). It is written as a COLUMN-shaped defect — on every row,
 * not one cell — because that is what makes it an undeclared-UNIT case rather than an L8-style
 * single-cell typo (NBSP, a broken date, a name in the wrong column): a corrupted CELL is
 * still inside a column the header named; an undeclared COLUMN is one nothing named at all.
 *
 * **DO NOT DECODE THE 6.3 HERE.** `gate.md:24`'s own words — *"the tenth-of-hour paper
 * notation (`6.3` meaning 15:30) is rejected by the CSV validator with a named error"* — read
 * the value as the clock time 15:30. `gate.md:115` (§2a) and `DECISIONS.md:335` (PD-142)
 * correct that: `6.3` in the client's own paper notation is the DURATION `6:30` (six and a
 * half hours, hour-notation), not 15:30 and not 6.3 decimal hours (which would be 6 h 18 m) —
 * `verification-scripts/07/amco-housekeeping/تحقق برمجي.md:59-69` and the audited
 * `AMCO Housekeeping 7-2026.py:85,89` both decode it, and the AMCO workbook carries a 0.6 h
 * defect across 31 signed sheets from exactly this confusion (`c10-checkout-time-kept.spec.ts`
 * is `gate.md`'s OWN row for that workbook, and is not this file's territory — see the
 * boundary section below). **PD-142 SPLITS `c10` in two**: the check-out-CLOCK half — which
 * needs the AMCO corpus and a spreadsheet reader neither of which exists — defers to phase 7
 * beside `by_checkout_time`; the CSV-VALIDATOR half — refusing an undeclared column outright,
 * needing no decoding at all — stays in phase 3 and is exactly what this file and
 * `buildCsvUploadFixture` exist for. So this file asserts only that `6.3` in an undeclared
 * column is REFUSED; it never asserts what `6.3` means, because meaning it at all is phase
 * 7's job and would itself be the guess this case exists to prevent.
 *
 * ## Where the red comes from
 *
 * `ingestion/csv-upload.parser.ts` does not exist anywhere under `api/src/` (confirmed by
 * `find` against `api/src/operations/attendance/` while writing this file), and
 * `attendance-import.module.ts` registers `controllers: []` — its own header, verbatim:
 * *"An empty module registers NO controller and therefore no route, so every phase-3 path
 * still answers 404 in the real error envelope"* — wired into `AppModule` at
 * `app.module.ts:116`. So `POST /api/imports` 404s today, before any handler runs, which is
 * the correct red (`handoff §B.4`: *"Registering a controller that threw would turn fifty-one
 * of those correct 404s into 500s"*). Even setting the missing controller aside, the eventual
 * service the parser hands its rows to — `PunchSourceRunner.ingest` (`operations/attendance/
 * index.ts:167-169`, re-exported `:571`) — is produced by `createPunchSourceRunner()`
 * (`ingestion.factories.ts:6-8`), which unconditionally `return`s `owedBy('PunchSourceRunner',
 * 'P3-T05')` (`not-implemented.ts:11-13`) — so this file's red is doubly guaranteed and would
 * need BOTH the controller and the parser before a single assertion below could move. Every
 * assertion is written against the FUTURE response `POST /api/imports` will answer once
 * P3-T05 lands (`spec.md` §2.2's importer; `csv-upload.parser.ts` is filed under the same
 * task, PD-142) — never against today's 404, which is why the red passing today is exactly as
 * informative as a `404` and no more.
 *
 * ## The one design choice this file makes that no PD pins yet, stated so it can be checked
 *
 * Neither `gate.md:34` nor any PD says whether an undeclared column fails the WHOLE batch or
 * merely the rows that carry it. This file commits to the whole-batch reading, on textual
 * grounds strong enough to act on:
 *   - the defect is COLUMN-shaped, not row-shaped (every row carries it) — there is no subset
 *     of rows a partial import could keep that would not ALSO be silently discarding the
 *     eleventh field's data, which is the very guess (*"it never mattered"*) this case forbids;
 *   - `api/test/gates/p3/import-biotime-idempotent.spec.ts`'s own mechanism 3 (landed) already establishes the
 *     house pattern for a defect the database itself cannot recover from — an unknown embedded
 *     device serial still gets a CREATED batch (`result: 'accepted'`, HTTP 201) that is merely
 *     "loud about failing" via `batch.status = 'failed'` and `batch.error`
 *     (`import_batch_failed_has_reason`, `0300:95`) — never a bare 422 with no batch at all.
 *     An undeclared column is a stronger, file-wide defect than one bad serial, so if the
 *     narrower case gets a created-but-failed batch, this one plausibly does too.
 * `l5-off-by-one-dates.spec.ts` — `gate.md`'s neighbouring §2 row (`:32`, corrected at `:118`
 * under PD-161) — commits to the OPPOSITE shape (a per-row rejection, `batch.status` never
 * `'failed'`) for ITS OWN defect, and deliberately so, not as a disagreement: a stale date is
 * wrong about one row's OWN data, while an undeclared column is wrong about what the FILE
 * claims its columns even are, which is a fact about the whole file and not about any one row
 * in it. On the same grounds, and because `errors.ts`
 * carries no phase-3 `DOMAIN_ERROR_CODES` entry at all yet (confirmed by `grep`), this file
 * does NOT assert an exact `code` string. What IS asserted — the offending literal `6.3`
 * appearing somewhere in what the batch reports — is, per `l5`'s own reasoning for the
 * offending date it asserts on, the smallest claim that still makes "named, not merely
 * failed" checkable: an operator handed `batch.error` can search their own file for the exact
 * text and find the column that produced it.
 *
 * ## The negative control (without it, "rejects an undeclared column" is indistinguishable
 * ## from "rejects any numeric column at all")
 *
 * The SAME literal digits, `6.3`, are also written into `Temperature` — `CSV_UPLOAD_HEADER[4]`
 * (`p3/index.ts:1587`), one of the ten columns `spec.md:225` declares and `0300:160`
 * (`temperature TEXT`) stores as free text with no unit of its own to be ambiguous about. A
 * parser that rejected every file containing the digits `6.3` anywhere would pass this file's
 * first `it()` for the wrong reason; the second `it()` below is what rules that parser out.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `c10-checkout-time-kept.spec.ts` owns the AMCO check-out-CLOCK half of PD-142, deferred to
 * phase 7 — nothing here touches `by_checkout_time`, the AMCO corpus, or what `6.3` DECODES
 * to. `l1-headers-lie.spec.ts` owns header/semantics binding, `l2-filtered-totals.spec.ts`
 * owns `physical_rows` vs `parsed_rows`, and `l5-off-by-one-dates.spec.ts` owns the declared
 * window — none of `header`, `extraPhysicalRows` or `declaredWindow` is exercised below, and
 * no fixture here applies `l8`'s `nbsp`/`broken_date`/`name_in_code_column` corruptions. This
 * file also does not call `GET /imports/{id}/cleaning-report`: a batch refused at PARSE time
 * (station A) may never reach the cleaning job that populates `CleaningSummary` at all, so
 * asserting a report's shape here would be asserting something no PD says exists for a batch
 * this file expects to fail outright — the DB read-back below is this file's only proof of
 * what actually landed. `withAttendanceSettings`/`setAttendanceSettings` (PD-148) is not
 * called: this file reads no `legal_entity` setting. Each `it()` below re-seeds its own
 * one-or-two-row fixture fresh (`setup.ts` truncates every business table before EACH test,
 * PD-147) — no `it()` here imports a heavy corpus, so R-21's one-`it()`-per-heavy-import rule
 * does not bind this file.
 *
 * ## Every citation above, opened against this tree on 2026-09-05 — one had moved
 *
 * `requirements.md:617`; `gate.md:24`, `:32`, `:34`, `:115`, `:116`, `:118`; `DECISIONS.md:335` (PD-142),
 * `:371` (PD-163); `handoff:957` (R-12), `:975` (R-13), `:1230` (R-42); `p3/index.ts:1582-1593`,
 * `:1587`, `:1600`, `:1615-1676`, `:1646-1647`, `:1664-1669`, `:1677`, `:1745`, `:1776`;
 * `0300:69-72`, `:95`, `:160`;
 * `punch.ts:196-269`, `:298-300`; `operations/attendance/index.ts:167-169`, `:571`;
 * `ingestion.factories.ts:6-8`;
 * `not-implemented.ts:11-13`; `attendance-import.module.ts` (whole file); `app.module.ts:116`;
 * `authz/matrix.ts:286`; `support/app.ts:153`; `platform/http/bootstrap.ts:26` — all read
 * exactly as quoted above, verified fresh rather than copied from any brief. ONE had drifted:
 * `spec.md`'s *"the manual-upload column contract is the BioTime one"* sentence — the one that
 * gives `csv_upload` its ten-column contract at all — sat at `spec.md:226` when PD-142, R-12
 * and R-13 were written (and still does in `gate.md:116`'s own text, copied from PD-142
 * unchanged) and is at `spec.md:229` now; the ten-column list itself is `spec.md:225`, not
 * `:224` (a rework critic caught this lane repeating the SAME off-by-one at `:127` and
 * `:342` above, both now corrected). T03a regenerated the corpus and widened rule templates
 * after those were written;
 * nothing above was mis-cited when written, and nothing here relies on a citation without
 * re-opening it first.
 */

/** The FUTURE shape of `POST /api/imports`, typed loosely because today's response is a 404
 *  envelope with none of these fields — a strict cast would throw before an `expect` ran.
 *  `batch` fields come straight off `ImportBatchRow` (`punch.ts:196-269`), never retyped by
 *  hand beyond the optional-everywhere loosening every sibling HTTP spec in this wave applies
 *  for the same reason. */
type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    id?: string
    status?: string
    error?: string | null
    warnings?: readonly ImportWarning[]
  }
}

/**
 * The house pattern for a route this wave has not registered a controller for yet
 * (`l5-off-by-one-dates.spec.ts`'s own copy, itself citing `inv-21.spec.ts:259-303`) — no
 * shared support file per R-21/PD-147's "no fixture-writing lane touches a shared file"
 * spirit, so this is a further copy, not an import. `allowed` names every status this request
 * can legitimately answer with TODAY (404) or once P3-T05 registers `AttendanceImportModule`'s
 * controller. 403 and 500 are excluded unconditionally: `asStaff()` grants every code in
 * `PERMISSIONS` including `attendance.import.run` (`authz/matrix.ts:286`, `support/app.ts:153`,
 * PD-164), so a permission failure cannot masquerade as either outcome, and an empty module
 * cannot 500 (`handoff §B.4`). Whenever the answer is not yet `future`, it must be the one
 * error envelope (CONVENTIONS §4:78) — never a bare status a wrong URL or a dropped connection
 * could also produce.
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
    "a controller that exists but throws is not this file's subject (handoff §B.4)",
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

describe('L9 — an undeclared numeric column is refused, never guessed at (requirements.md:617, gate.md:34/:116, PD-142/PD-163)', () => {
  describe("the fixture's own defect, verified from the bytes before it is asserted against (CONVENTIONS §5)", () => {
    it('bare_duration_column adds an eleventh, undeclared field carrying 6.3 to every data row — the header still declares only ten', () => {
      const file = buildCsvUploadFixture(
        [
          { biotime_id: 'l9-900', date: '2026-08-05', time: '07:00', punch_state: 'Check In' },
          { biotime_id: 'l9-900', date: '2026-08-05', time: '15:00', punch_state: 'Check Out' },
        ],
        { corrupt: 'bare_duration_column' },
      )
      const lines = file.buffer.toString('utf8').split('\n')
      // Title + one employee block header + one column-header row + two data rows, with no
      // declaredWindow and no extraPhysicalRows — physicalRowCount's own documented arithmetic
      // (`p3/index.ts:1646-1647`), `1 title + 0 window + 2×1 blocks + 2 rows + 0 extra`, gives
      // exactly 5 lines. Verified against the real buffer, not trusted from the doc comment.
      expect(lines).toHaveLength(5)
      expect(file.physicalRowCount).toBe(5)

      const headerRow = lines[2]!.split(',')
      const firstDataRow = lines[3]!.split(',')
      const secondDataRow = lines[4]!.split(',')
      expect(headerRow, 'the declared header stays ten columns').toHaveLength(CSV_UPLOAD_HEADER.length)
      expect(headerRow).toHaveLength(10)
      expect(
        firstDataRow,
        'a COLUMN-shaped defect sits on every row, not one cell (p3/index.ts:1664-1666)',
      ).toHaveLength(CSV_UPLOAD_HEADER.length + 1)
      expect(secondDataRow).toHaveLength(CSV_UPLOAD_HEADER.length + 1)
      // The eleventh field itself, on BOTH rows — the literal value neither this file nor the
      // future parser may decode as 6:30 or as 15:30 (PD-142); only the phase-7 checkout-clock
      // reading does that, for a different case.
      expect(firstDataRow.at(-1)).toBe('6.3')
      expect(secondDataRow.at(-1)).toBe('6.3')
    })
  })

  describe('POST /api/imports refuses the whole batch, loudly and by name (gate.md:34, PD-142)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('an eleventh, undeclared column carrying 6.3 on every row fails the batch — RED until P3-T05 registers the controller', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture(
        [
          { biotime_id: 'l9-991', date: '2026-08-05', time: '07:00', punch_state: 'Check In' },
          { biotime_id: 'l9-991', date: '2026-08-05', time: '15:00', punch_state: 'Check Out' },
        ],
        { corrupt: 'bare_duration_column' },
      )

      const agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201], 201, 'POST /api/imports (undeclared eleventh column)')
      const body = response.body as ImportPostBody

      // A batch is still CREATED — `ImportResult` (punch.ts:298-300) has no third `result`
      // variant for a parse failure, the same shape `api/test/gates/p3/import-biotime-idempotent.spec.ts`'s
      // own mechanism 3 already establishes for an unknown embedded device serial. The loudness is
      // on `batch.status`/`batch.error`, never on the envelope status (see the header's design
      // note above for why this file reads a column defect as a WHOLE-batch failure).
      expect(body.result).toBe('accepted')
      expect(
        // 'failed' is one of the seven values import_batch.status's own CHECK admits
        // (0300:69-72: received/parsing/cleaning/completed/completed_with_warnings/failed/
        // superseded) — the value this file reads as the correct one for a defect the whole
        // file shares, per the header's design note above.
        body.batch?.status,
        'an undeclared column carrying numbers is refused outright, never silently imported minus its eleventh field',
      ).toBe('failed')
      expect(
        body.batch?.error,
        "import_batch_failed_has_reason (0300:95) requires a non-null reason whenever status = 'failed'",
      ).toBeTruthy()
      // ASSERT THE ERROR IS NAMED. No PD or contract pins an exact `code` or message string
      // yet (`errors.ts` carries no phase-3 `DOMAIN_ERROR_CODES` entry at all), so — per the same
      // REASONING `l5-off-by-one-dates.spec.ts`'s own header gives for the offending DATE it
      // asserts on — the smallest claim that still separates "named" from a bare "invalid row" is
      // that the OFFENDING VALUE itself, the literal `6.3` an operator can search their own file
      // for, appears somewhere the batch actually reports it: in `batch.error` or in a
      // `batch.warnings[].detail` — and ONLY there. `l5-off-by-one-dates.spec.ts:356-357` locates
      // one warning object BEFORE stringifying it (`body.batch?.warnings?.find(...)`, asserted
      // defined) rather than stringifying the whole batch; this file has no per-row warning to
      // locate (the failure is whole-batch, not per-row — see the design-choice section above),
      // so it narrows the haystack to `error` + `warnings` instead of naming one warning by row.
      // Either way, `body.batch` as a whole must NEVER be the haystack: `ImportBatchRow.imported_at`
      // (punch.ts:212) is an ISO instant serialized with milliseconds (e.g.
      // "2026-09-05T21:14:36.300Z") and can carry the literal substring `6.3` BY ACCIDENT, on
      // roughly one run in a hundred, independent of anything the parser decided. Stringifying
      // the whole batch would let a parser that fails with the exactly useless message this case
      // forbids ('invalid row 4') pass this assertion nondeterministically whenever the
      // timestamp's own digits happen to line up — the precise "green for the wrong reason"
      // failure this file exists to rule out, landing on this file's own headline claim.
      expect(
        `${body.batch?.error ?? ''} ${JSON.stringify(body.batch?.warnings ?? [])}`,
        'a validation error that only says "invalid" gives an operator nothing to act on',
      ).toContain('6.3')

      // The read-back: NOTHING landed. A file whose column contract cannot be trusted for ANY
      // row is refused wholesale — silently importing the ten known columns while dropping the
      // eleventh would itself be a guess (that the dropped column never mattered), which is
      // exactly the failure mode this case exists to prevent.
      const { rows } = await ownerPool().query<{ punch_state: string }>(
        `SELECT punch_state FROM punch_event WHERE raw_badge = $1`,
        ['l9-991'],
      )
      expect(rows, 'a failed batch must leave no punch_event behind, not a partial import').toHaveLength(0)
    })

    it('the SAME literal value, sitting in Temperature — one of the ten columns the header DOES declare — is accepted and imported unremarkably (the negative control)', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture([
        {
          biotime_id: 'l9-992',
          date: '2026-08-05',
          time: '07:00',
          punch_state: 'Check In',
          // Temperature is CSV_UPLOAD_HEADER[4] — a real, declared TX_COLS column
          // (spec.md:225) — never interpreted as a duration by anything upstream: it is free
          // TEXT all the way to punch_event.temperature (0300:160), so it has no unit to be
          // ambiguous about at all. Same digits as the corrupted case above, different column.
          temperature: '6.3',
        },
      ])

      const agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(
        response,
        [404, 201],
        201,
        'POST /api/imports (6.3 in a declared column — negative control)',
      )
      const body = response.body as ImportPostBody

      expect(body.result).toBe('accepted')
      expect(
        body.batch?.status,
        'the same digits, sitting in a column the header actually names, are never a validation error',
      ).not.toBe('failed')

      // The read-back: the punch landed, carrying the value verbatim — proving the batch
      // above did not fail because it contained the digits `6.3` ANYWHERE, only because they
      // sat in a column nothing declared.
      const { rows } = await ownerPool().query<{ punch_state: string; temperature: string | null }>(
        `SELECT punch_state, temperature FROM punch_event WHERE raw_badge = $1`,
        ['l9-992'],
      )
      expect(rows, 'the negative control must actually land — an empty result proves nothing').toHaveLength(1)
      expect(rows[0]?.punch_state).toBe('check_in')
      expect(rows[0]?.temperature).toBe('6.3')
    })
  })
})
