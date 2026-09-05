import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createImportSchema } from '@tajwal/contracts'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { CSV_UPLOAD_HEADER, buildCsvUploadFixture, ensureCorpusDevicesFixture } from '../../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case L1** — «Column headers lie» (`docs/requirements.md`:609, Group L catalogue). Its
 * PRD example is `«ساعات الاجازة الرسمية» holds rest-day work; JPMC vs Phosphate bind the
 * same two headers to opposite hour classes` — a PAYROLL mapping over `leave_balance`, on
 * tables this phase has no schema for. **PD-163** (`DECISIONS.md`:371, ruling on R-42,
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md`:1230-1232) is what settles it: phase 3
 * keeps `api/test/cases/l/` unrenamed, and the catalogue's LINE is phase 3's to cite while its
 * NUMBERS stay phase 8's (`POST /attendance/paste`'s migration paste tool) — so none of
 * `requirements.md`'s own worked examples appears below; the fixture is invented from the
 * BioTime column contract instead, exactly as PD-142 directs.
 *
 * The phase-3 CASE is `gate.md`:30, verbatim: *"the CSV upload validator binds columns by
 * declared semantics, never by header text; a header/semantics mismatch is a batch error."*
 * `gate.md`:116 (§2a, PD-142) is what obliges anyone to make it green at all — `l1`, `l2`,
 * `l5` and `l9` are named in §2 with no owning task until T03a assigns all four, together
 * with `ingestion/csv-upload.parser.ts`, to **P3-T05**.
 *
 * ## The principle, stated once so every assertion below can be read against it
 *
 * Binding columns by HEADER TEXT is how an import silently reads the wrong column the
 * moment somebody renames a heading in Excel: a column's identity is decided by matching a
 * label the file itself typed, so a mistyped or reordered label quietly redirects every
 * value beneath it. Binding by DECLARED SEMANTICS means the contract fixes what column N
 * IS — `spec.md`:229's `CsvUpload` gets the BioTime export's own ten-column contract
 * (`extract.py`'s `TX_COLS`, reproduced as `CSV_UPLOAD_HEADER` at `p3/index.ts`:1582-1593) —
 * independently of whatever text sits in row 1. A validator built the second way still owes
 * a check: if the header's own words disagree with what the contract declares for that
 * position, that disagreement is evidence the file is not what it claims to be, and the
 * whole batch is refused, loudly, rather than silently trusted on position alone or silently
 * re-bound onto whatever the header said. `gate.md`:30's own wording is exact about the
 * shape of the refusal — **a BATCH error, never a per-row warning** — which is what
 * separates this case from L8's tolerated corruptions (an NBSP, a broken date, a name
 * dropped in the wrong cell), each of which is recorded and the punch is still imported.
 *
 * `buildCsvUploadFixture`'s own doc comment for its `header` option says exactly what this
 * case needs and nothing more: *"Default `CSV_UPLOAD_HEADER`. Anything else is a LYING
 * header — the values do not move"* (`p3/index.ts`:1596). Verified against the builder's own
 * body (`csvDataRow`, `p3/index.ts`:1745-1778): every data cell is written in `TX_COLS`
 * order regardless of what `header` says, so overriding `header` changes ONLY the labels a
 * human (or a naive header-text binder) would read above the columns — the DATE value is
 * still the file's first cell and the TIME value its second, whatever the two labels above
 * them claim. That is the whole of "lying": the file's own header row asserts something
 * about its columns that its own data contradicts.
 *
 * ## R-31 / PD-141 — the branch this case is really about
 *
 * `createImportSchema` (`packages/contracts/src/attendance/punch.ts`:84-136) requires **AT
 * LEAST ONE** of `device_id`/`site_id` for a `csv_upload`, never exactly one: the
 * `superRefine` at `:110-136` raises only when BOTH are absent (`:129-135`), and the
 * "needs a device" branch that forbids naming a site (`:121-128`) is scoped to
 * `biotime_export`/`filo_xls` only — never to `csv_upload`. Contrast `manualPairSchema`
 * (`:850-869`), whose own refinement (`:860-868`) DOES enforce exactly one of
 * `out_event_id`/`out_at` and says so in its error message (`:865`, *"give exactly one
 * of..."*). A spec that asserted 422 for a `csv_upload` naming both would fail against a
 * correct implementation — and, more importantly, an author who believes both are forbidden
 * never constructs the one request that actually exercises the site-attribution rule
 * `import_batch.site_id`'s own column comment names (`0300_attendance_ingestion.sql:121-124`:
 * *"it is attached from `device.site_id` at import"*): a device and a site named together,
 * disagreeing. PD-141 rules that disagreement — **the DEVICE wins**, "the serial is the only
 * thing that was physically at the site" — and the barrel's own `IngestContext` doc comment
 * states the same ruling on the service side
 * (`api/src/operations/attendance/index.ts`:112-113, :127).
 *
 * Below, the schema-level half of R-31 is asserted directly against `createImportSchema`
 * (green — the schema already ships this reading) and the HTTP-level half — that the real
 * route accepts the combination and resolves the disagreement the PD's way — is asserted
 * against `POST /api/imports`, red until P3-T05 lands.
 *
 * ## Where the red comes from, and where it does not
 *
 * `attendance-import.module.ts` registers `controllers: []` (its own header;
 * `app.module.ts`:92, :116) — every path under `/api/imports` 404s in the real error
 * envelope today (brief clause (a)). This file never calls `PunchSourceRunner` /
 * `createPunchSourceRunner()` directly: that port takes already-parsed `PunchRow[]`
 * (`operations/attendance/index.ts`:158-169), and `c1-cleaning-parameters.spec.ts` is what
 * exercises it, against JSON that was never bytes. A `csv_upload` has no such shortcut — no
 * CSV-parsing symbol is exported anywhere in `operations/attendance` (the barrel's own doc
 * comment states the governing principle the handoff's §B.4 also names: a symbol is declared
 * only when a named spec would fail to compile without it, and nothing here needs one) — so
 * the ONLY way to exercise real header-lying CSV bytes is the real multipart route, which is
 * this file's sanctioned 404.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `l2-filtered-totals.spec.ts` (landed, same wave) already says so about itself: *"`l1` owns
 * header-lying, `l5` the window bound, `l8` NBSP/broken-date/name-in-column tolerance, and
 * `l9` the undeclared-unit column — none of `buildCsvUploadFixture`'s other options
 * (`header`, `corrupt`) are touched below"* — so this file is the one that touches `header`,
 * and touches nothing else: no `declaredWindow` (l5's), no `corrupt` (l8's), no undeclared
 * eleventh column (l9's). `import-biotime-idempotent.spec.ts` (landed) owns checksum/
 * natural-key/device-serial-FK/object-store idempotency through the same route and the same
 * builder — none of that is re-asserted here; this file's two HTTP cases open batches with
 * fresh, distinct badges and serials for that reason alone, not to test idempotency. Nothing
 * here reads `ot_authorization_gate_from` or any other `legal_entity` setting, so
 * `withAttendanceSettings` (PD-148/R-16) does not bind this file.
 *
 * ## Every citation above, re-verified against this tree (four HAD moved)
 *
 * `punch.ts`'s `superRefine` "at least one" check is at `:129-135` (unchanged from R-31's own
 * citation). Four others had drifted since the rulings that cite them were written, and are
 * used here at their REAL location, not the cited one:
 *   - `spec.md`'s `CsvUpload`/BioTime-column-contract sentence is at **`:229`**, not the
 *     `:226` that `gate.md`:116, PD-142 and R-12/R-33 all cite (a 3-line drift).
 *   - `manualPairSchema` is at **`:850-869`**, not R-31's own `:766-772` — `:766-772` is now
 *     `PunchPairRow.duration_seconds`'s doc comment, eighty-four lines away and about a
 *     different field entirely; an author who opened R-31's citation literally would land on
 *     the wrong schema.
 *   - PD-141's own quote *"accepted there, it would be a request field that quietly
 *     overrules..."* is at **`punch.ts`:103-106**, not the `:101-104` PD-141 cites.
 *   - PD-141's own quote *"it is attached from `device.site_id` at import"* is at
 *     **`0300_attendance_ingestion.sql`:123** (the `COMMENT ON COLUMN import_batch.site_id`
 *     block runs `:121-124`), not the `:122-123` PD-141 cites.
 * All four are reported in this task's findings rather than silently copied.
 */

/**
 * The FUTURE shape of `POST /imports`'s body — today's body is a 404 envelope carrying none
 * of these fields, and a strict cast would throw before any `expect` ran
 * (`import-biotime-idempotent.spec.ts`'s own `ImportPostBody`, same reason, extended here
 * with the two attribution fields this file actually reads).
 */
type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    id?: string
    status?: string
    error?: string | null
    device_id?: string | null
    site_id?: string | null
  }
}

/**
 * The same sanity check `import-biotime-idempotent.spec.ts` runs before every one of its
 * pinned, future-correct assertions (re-stated here rather than imported: no landed backend
 * file factors this out into shared support, and `l2-filtered-totals.spec.ts` — the same
 * wave, the same route — re-states the equivalent checks inline rather than importing one).
 * `allowed` names every status this request can legitimately answer with, TODAY or once
 * P3-T05 lands; 403 and 500 are excluded unconditionally: `asStaff()` already grants
 * `attendance.import.run` (`api/test/authz/matrix.ts`:286, `:1273-1277`), so a permission
 * failure cannot masquerade as either outcome (PD-164), and `attendance-import.module.ts`
 * registers `controllers: []` — an empty module cannot 500, it can only fail to match a
 * route (handoff §B.4's governing principle).
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, "a controller that exists but throws is not this file's subject (B.4)").not.toBe(500)
}

/**
 * `l2-filtered-totals.spec.ts`'s own pattern: the error envelope (CONVENTIONS §4) is worth
 * checking while the answer IS 404, and stops being this file's business the moment it isn't
 * — it is never the assertion either HTTP case here exists to flip.
 */
function assertEnvelopeIfNotFound(response: { status: number; body: unknown }): void {
  if (response.status !== 404) return
  const envelope = response.body as {
    code?: string
    message_ar?: string
    message_en?: string
    details?: Record<string, unknown>
    trace_id?: string
  }
  expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
  expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
}

describe('L1 — a header that lies about what its columns are (docs/requirements.md:609; gate.md:30, obliged by §2a:116/PD-142)', () => {
  describe('createImportSchema — a csv_upload needs only ONE of device_id/site_id, never exactly one (R-31, packages/contracts/src/attendance/punch.ts, green — already shipped)', () => {
    it('accepts a request naming BOTH device_id and site_id', () => {
      // Shape only — the ids need not resolve to real rows for a Zod parse; the FK-level
      // guarantee (a real device, a real site) is the HTTP cases' concern below.
      const result = createImportSchema.safeParse({
        source_kind: 'csv_upload',
        device_id: 'fixture-device-id',
        site_id: 'fixture-site-id',
      })
      expect(result.success, !result.success ? JSON.stringify(result.error.issues) : undefined).toBe(true)
    })

    it('rejects a request naming NEITHER device_id nor site_id — the one shape "at least one" actually forbids', () => {
      const result = createImportSchema.safeParse({ source_kind: 'csv_upload' })
      expect(result.success).toBe(false)
    })
  })

  describe('through POST /api/imports — RED until P3-T05 registers AttendanceImportModule\'s controller (attendance-import.module.ts)', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('naming both a device and a site is accepted, and when they disagree the DEVICE wins the site attribution (R-31, PD-141)', async () => {
      // Two REAL, DIFFERENT sites. org1 is where the device actually sits; org2 is the site
      // the request separately (and wrongly) names. `seedOrgFixture({ n: 2 })` is p1's own
      // way of minting a second, distinct site (`SeedOrgOptions.n`, `p1/index.ts`:206-221,
      // read at `:233` — `witnessCrossSite` mints its second org the same way, `p1/
      // index.ts`:1789) — this file does not hand-roll a second `site` row.
      const org1 = await seedOrgFixture()
      const org2 = await seedOrgFixture({ n: 2 })
      const devices = await ensureCorpusDevicesFixture({ siteId: org1.siteId })

      const file = buildCsvUploadFixture([
        { biotime_id: '941', time: '07:10', punch_state: 'Check In', serial: devices.karaj.serial },
      ])

      agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .field('site_id', org2.siteId)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201])
      assertEnvelopeIfNotFound(response)
      const body = response.body as ImportPostBody

      // THE FUTURE CORRECT BEHAVIOUR (R-31): naming both is ACCEPTED, never 422 — pinning 201
      // here is what makes this file impossible to satisfy alongside a spec that asserted the
      // opposite reading of "at least one" (the brief's own point: a red spec specifies what
      // must become true, and two contradictory futures cannot both pass).
      expect(response.status, `POST /imports (device + disagreeing site): got ${response.status}`).toBe(201)
      expect(body.result).toBe('accepted')
      expect(body.batch?.device_id, 'the device named on the request').toBe(devices.karaj.id)
      // PD-141: "the DEVICE wins — the serial is the only thing that was physically at the
      // site" (operations/attendance/index.ts:112-113). import_batch.site_id therefore reads
      // org1's id (the device's real site) and NEVER org2's (the named, disagreeing site) —
      // 0300_attendance_ingestion.sql:121-124's own comment on the column names this exact
      // mechanism.
      expect(
        body.batch?.site_id,
        'the DEVICE wins the disagreement (PD-141) — the named, disagreeing site never overrides it',
      ).toBe(org1.siteId)
    })

    it('a header that lies about column semantics fails the whole batch, loudly — even though the values sit exactly where the contract declares them (gate.md:30)', async () => {
      const devices = await ensureCorpusDevicesFixture()

      // THE LIE: the header's first two cells swap the DECLARED labels for Date and Time —
      // the shape of a person reordering column headings in a spreadsheet without moving the
      // data beneath them. `buildCsvUploadFixture`'s own doc comment: "Anything else is a
      // LYING header — the values do not move" (p3/index.ts:1596), and its body writes every
      // data cell in TX_COLS order regardless of `header` (p3/index.ts:1745-1778, csvDataRow)
      // — so the DATE VALUE stays the file's first cell and the TIME VALUE its second; only
      // the two LABELS above them lie about which is which.
      const lyingHeader = [CSV_UPLOAD_HEADER[1], CSV_UPLOAD_HEADER[0], ...CSV_UPLOAD_HEADER.slice(2)]
      expect(lyingHeader, 'the lie must be a same-length relabelling, never a shorter/longer header').toHaveLength(
        CSV_UPLOAD_HEADER.length,
      )

      const file = buildCsvUploadFixture(
        [{ biotime_id: '942', time: '07:15', punch_state: 'Check In', serial: devices.karaj.serial }],
        { header: lyingHeader },
      )

      agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201])
      assertEnvelopeIfNotFound(response)
      const body = response.body as ImportPostBody

      // THE PRINCIPLE (gate.md:30, restated in this file's header): binding by declared
      // semantics never re-binds onto whatever the header claims, and a header that disagrees
      // with the declared contract is a LOUD, WHOLE-BATCH refusal — never a per-row warning
      // (which is what separates this case from l8's tolerated corruptions).
      //
      // A batch is still CREATED — `ImportResult` has no third `result` variant for a parse
      // failure; `import-biotime-idempotent.spec.ts`'s mechanism 3 establishes the identical
      // shape for an unknown embedded device serial — but it is LOUD about failing:
      // `import_batch_failed_has_reason` (`0300_attendance_ingestion.sql`:95) forces a
      // non-null `error` whenever `status = 'failed'`.
      expect(response.status, `POST /imports (lying header): got ${response.status}`).toBe(201)
      expect(body.result).toBe('accepted')
      expect(
        body.batch?.status,
        'a header that lies about its columns is a batch error, never a silent import',
      ).toBe('failed')
      expect(
        body.batch?.error,
        "import_batch_failed_has_reason (0300_attendance_ingestion.sql:95) requires a reason whenever status = 'failed'",
      ).toBeTruthy()
    })
  })
})
