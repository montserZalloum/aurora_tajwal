import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureId, seedStoredObjectFixture } from '../../fixtures/p0/index.js'
import { TRANSACTION_JULY_NATURAL_KEY_COLLISIONS, ammanInstant } from '../../fixtures/corpus/index.js'
import {
  buildCsvUploadFixture,
  ensureCorpusDevicesFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md`:66, verbatim: «the same file twice → one batch; an overlapping re-pull inserts
 * only new natural keys; an unknown device serial fails the batch loudly; the source file is
 * in the object store». PD-157 rules that this ONE ROW is FOUR DIFFERENT MECHANISMS, and that
 * a test conflating them proves none of them. This file keeps them apart:
 *
 *   1. THE SAME FILE TWICE. `import_batch_checksum_per_entity` (`0300:110-112`, a partial
 *      UNIQUE INDEX on `(legal_entity_id, checksum)`) is the ONLY thing that can catch a
 *      duplicate, and it can only catch it because the bytes — and therefore the sha256 — are
 *      identical. `spec.md` §2.2: *"a second import of the same file returns the existing
 *      batch with `result = duplicate`."*
 *   2. AN OVERLAPPING RE-PULL. A DIFFERENT mechanism from (1): an overlapping file has a
 *      DIFFERENT checksum (its own new rows change the bytes), so it passes the checksum guard
 *      and reaches `punch_event_natural_key` (`0300:192-193`, UNIQUE on `(device_serial,
 *      raw_badge, punched_at, punch_state)`) instead. `spec.md` §2.2: *"pulls are idempotent
 *      and re-runnable (a re-pull of an overlapping window inserts only new natural keys)."*
 *      PD-128's three real natural-key collisions (`TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`)
 *      are the ready-made, corpus-sourced case for the OVERLAP punch below — CONVENTIONS §5
 *      forbids inventing one.
 *   3. AN UNKNOWN DEVICE SERIAL. NOT the request's `device_id` — `createImportSchema` requires
 *      `device_id` (or, for `csv_upload`, `site_id`) before the request even reaches an
 *      importer, so an absent one never gets this far. It means a punch ROW's own embedded
 *      `Serial Number` column, caught by `punch_event_device_serial_fk` (`0304:84-86`), whose
 *      own migration COMMENT says *"the foreign key is what makes «loudly» unavoidable — a
 *      parser that decided to import anyway would be refused by the database, in the same
 *      transaction, with the serial named."* `import_batch_failed_has_reason` (`0300:95`)
 *      forces the resulting failed batch to carry a reason — that CHECK is what gives "loudly"
 *      something concrete to assert on.
 *   4. THE SOURCE FILE IS IN THE OBJECT STORE. A fourth, independent clause (AD-3, `spec.md`
 *      §2.2: *"The file is stored under `imports/<batch>/<original name>` in the object
 *      store (evidence, AD-3)."*) — `import_batch.source_file_key REFERENCES
 *      stored_object(key)` (`0300:49`) is the FK that makes a batch naming a file that was
 *      never stored impossible, and `seedStoredObjectFixture` (T03a, `api/test/fixtures/p0/
 *      index.ts`) is this file's only way to touch that table.
 *
 * Each `describe` below owns exactly one of the four, and each has two `it()`s: one proving
 * the MIGRATION-LEVEL constraint already holds (green, today — these are real, shipped
 * behaviour, not something to weaken into red), and one proving the IMPORTER reports the same
 * fact through `POST /imports` (`spec.md` §4) — red today, because `AttendanceImportModule` is
 * registered EMPTY (`attendance-import.module.ts`'s own header) until P3-T05 lands, so the
 * route 404s before any handler runs.
 *
 * ## What this file deliberately does NOT do (PD-157)
 *
 * It does NOT exercise idempotency through `POST /devices/{id}/pull`. `BioTimeApi` is a
 * permanent stub that is *"never a fake success"* (`spec.md` §2.2) and every seeded device has
 * `has_credentials = false` (`api/db/seed/p3/devices.ts`, and `ensureDeviceFixture` in
 * `p3/index.ts` hardcodes the same) — a double pull answers `skipped_no_credentials` twice and
 * proves nothing about a natural key or a checksum. `device-pull-and-silence.spec.ts` (wave 7)
 * owns the pull path; this file owns the FILE path only, built with `buildCsvUploadFixture`
 * (PD-142/R-12 — no `exceljs`/`xlsx`/BIFF reader exists anywhere in this workspace, so a
 * `csv_upload`, which `spec.md` §2.2 gives the BioTime column contract, is the only *real
 * bytes* this phase can construct and actually POST).
 *
 * ## Boundaries against territory that is already proven elsewhere (PD-152/R-40)
 *
 * This file does not re-import the 1,560-row July corpus and does not re-prove `c1`'s residue
 * counts, `no-silent-cleaning`'s JOIN, or `pairing-rate`'s ≥99 % figure — those are hand-built,
 * minimal fixtures of two or three rows each, sized to exercise exactly one mechanism, per
 * `gate.md` §2a's own convention that a spec's fixture should be no bigger than its claim.
 * `seed-idempotent.spec.ts` owns row-counting over the fully seeded estate; nothing here reads
 * `ot_authorization_gate_from` or any other `legal_entity` setting, so `withAttendanceSettings`
 * (PD-148/R-16) does not bind this file — it is not in that ruling's caller list.
 *
 * ## The trap this file's own brief names (PD-130), and why no assertion below can hit it
 *
 * `physical_rows − parsed_rows = 148` on the July corpus is ALSO `expected.unpaired_naive`,
 * a coincidence about ONE 1,560-row file that PD-130 warns an author not to read as
 * corroboration. This file's own fixtures are two or three rows each, so no count here is
 * anywhere near 148 and the coincidence cannot arise by construction — recorded so a reviewer
 * does not go looking for it.
 *
 * ## Every migration citation below, re-verified against this tree (none had moved)
 *
 * `0300:95` (`import_batch_failed_has_reason`), `0300:110-112`
 * (`import_batch_checksum_per_entity`), `0300:192-193` (`punch_event_natural_key`),
 * `0304:84-86` (`punch_event_device_serial_fk`, `ALTER TABLE` through the `FOREIGN KEY` line)
 * — all four read exactly as PD-157 and the shared-surface handoff cite them.
 *
 * ## Where the pinned HTTP statuses below come from, since `spec.md` §4 states only one of them
 *
 * `spec.md` §2.2 states the duplicate case explicitly: *"200 with `result: duplicate`"*. It
 * does not restate the ordinary-creation status, so the FIRST upload of a file is asserted at
 * **201** on the strength of `api/src/platform/http/idempotency.interceptor.ts`'s own doc
 * comment — *"Nest computes the HTTP status from the ROUTE's metadata (`@HttpCode()`, else
 * **201 for POST** / 200 otherwise)"* — which is this codebase's stated default and the one
 * every other creating `POST` in `api/src` already uses unimplemented. A "failed" batch (
 * mechanism 3) is still a batch that was *created* — `ImportResult` has no third `result`
 * variant, only `batch.status = 'failed'` — so it is asserted at 201 too, with the loudness on
 * `batch.status`/`batch.error` rather than on the envelope status.
 */

const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

/** The error a statement raised, typed loosely enough to read `pg`'s own fields off it —
 *  `inv-21.spec.ts:100` and `inv-02-no-write-path.spec.ts:236`'s shape. */
type PgRefusal = { code?: string; column?: string; constraint?: string; message?: string }

/** Runs a statement expected to be REFUSED and hands back what refused it. Throws — failing
 *  the case loudly — if the statement was accepted, so a fixed bug cannot leave this file
 *  silently green for the wrong reason. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgRefusal> {
  try {
    await run()
  } catch (error) {
    return error as PgRefusal
  }
  throw new Error('the statement was accepted — the refusal this case tests for did not happen')
}

/**
 * The FUTURE shape of `POST /imports` / `GET /imports/{id}/cleaning-report` (`punch.ts`'s
 * `ImportResult` / `ImportBatchRow` / `CleaningReportResponse`), typed loosely and with every
 * field optional: today's response is a 404 envelope with none of these fields at all, and a
 * strict cast would throw before an `expect` ever ran.
 */
type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  job_id?: string | null
  batch?: {
    id?: string
    status?: string
    error?: string | null
    checksum?: string | null
    row_count?: number
    inserted_count?: number
    source_file_key?: string | null
  }
}

type CleaningReportBody = {
  totals?: {
    parsed_rows?: number
    punch_events_inserted?: number
    punch_events_already_present?: number
    rows_rejected?: number
  }
}

/**
 * The sanity check every HTTP case below runs BEFORE its one pinned, future-correct
 * assertion — `inv-21.spec.ts:259-272`'s own pattern. `allowed` names every status this
 * request can legitimately answer with, TODAY or once P3-T05 lands; 403 and 500 are excluded
 * unconditionally, because `asStaff()` already grants `attendance.import.run` (PD-164, so a
 * permission failure cannot masquerade as either outcome) and `attendance-import.module.ts`
 * registers NO controller — an empty module cannot 500 (B.4's governing principle), only 404.
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, "a controller that exists but throws is not this file's subject (B.4)").not.toBe(
    500,
  )
}

describe('import-biotime-idempotent — gate.md:66, split four ways by PD-157', () => {
  let app: TestApp
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('mechanism 1 — the SAME file twice → one batch (checksum UNIQUE per legal entity)', () => {
    it('import_batch_checksum_per_entity already refuses a second batch sharing a checksum (green — migration-level, already shipped)', async () => {
      const CHECKSUM = 'fixture-checksum-mechanism-1-b9c2'
      await seedImportBatchFixture({ checksum: CHECKSUM })
      const refusal = await refusalOf(() => seedImportBatchFixture({ checksum: CHECKSUM }))
      expect(refusal).toMatchObject({
        code: UNIQUE_VIOLATION,
        constraint: 'import_batch_checksum_per_entity',
      })
    })

    it('POST /imports twice with the identical file answers accepted then duplicate, naming the SAME batch — RED until P3-T05 registers the controller', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const row = {
        biotime_id: '910',
        date: '2026-08-05',
        time: '07:00',
        punch_state: 'Check In' as const,
        serial: devices.karaj.serial,
      }
      // buildCsvUploadFixture is PURE (p3/index.ts's own doc comment): two calls with the same
      // arguments open no database and read no clock, so they must be byte-identical — the
      // one property this whole mechanism depends on, and it is true TODAY.
      const first = buildCsvUploadFixture([row])
      const second = buildCsvUploadFixture([row])
      expect(second.buffer.equals(first.buffer), 'buildCsvUploadFixture must be deterministic for this case to mean anything').toBe(true)

      agent = (await app.asStaff()).agent

      const firstResponse = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', first.buffer, first.filename)
      assertSanity(firstResponse, [404, 201])
      const firstBody = firstResponse.body as ImportPostBody

      const secondResponse = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', second.buffer, second.filename)
      assertSanity(secondResponse, [404, 200])
      const secondBody = secondResponse.body as ImportPostBody

      // THE INVARIANT ITSELF — `spec.md` §2.2: "a second import of the same file returns the
      // existing batch with result = duplicate." Both halves are asserted: the discriminator
      // AND that it is the FIRST call's own batch, never a fresh one the checksum should have
      // refused. `batch?.id` is optional-chained off a `batch?` this file's own `ImportPostBody`
      // declares optional, so `.toBe` between two `undefined`s would pass VACUOUSLY. The guard
      // immediately below pins `firstBody.batch?.id` as a real string FIRST, so the `.toBe`
      // that follows it is guarded, not vacuous — it can only pass once BOTH calls answer with
      // a real, and identical, id.
      expect(firstResponse.status, `POST /imports (first upload): got ${firstResponse.status}`).toBe(201)
      expect(firstBody.result).toBe('accepted')
      expect(secondResponse.status, `POST /imports (same file again): got ${secondResponse.status}`).toBe(
        200,
      )
      expect(secondBody.result).toBe('duplicate')
      expect(firstBody.batch?.id, 'the accepted upload must name a real batch').toEqual(expect.any(String))
      expect(secondBody.batch?.id, 'the duplicate must name the ORIGINAL batch, not a new one').toBe(
        firstBody.batch?.id,
      )
    })
  })

  describe("mechanism 2 — an OVERLAPPING re-pull inserts only new natural keys (PD-128's collisions are the ready-made case)", () => {
    // rows 202/203 of the July export: BRMC220860113, badge 13, 2026-07-03 05:57, Check In —
    // one of the corpus's three real byte-identical natural-key collisions. Reused here as
    // THE OVERLAP punch precisely because it is a corpus-sourced fact, not an invented one
    // (CONVENTIONS §5).
    const COLLISION = TRANSACTION_JULY_NATURAL_KEY_COLLISIONS[0]
    if (!COLLISION) throw new Error('TRANSACTION_JULY_NATURAL_KEY_COLLISIONS is empty — has the corpus drifted?')
    const [collisionDate, collisionTime] = COLLISION.at.split(' ') as [string, string]

    it('punch_event_natural_key already lets a second, overlapping set of rows insert only what is new (green — migration-level, already shipped)', async () => {
      const batch = await seedImportBatchFixture()
      const overlapRow = {
        deviceSerial: COLLISION.serial,
        rawBadge: COLLISION.biotime_id,
        punchedAt: ammanInstant(collisionDate, collisionTime),
        punchState: 'check_in' as const,
      }
      const uniqueRow1 = { ...overlapRow, punchedAt: ammanInstant(collisionDate, '09:00') }
      const firstPull = await seedPunchEventsFixture(batch.id, [overlapRow, uniqueRow1])
      expect(firstPull.inserted).toBe(2)
      expect(firstPull.alreadyPresent).toBe(0)

      // The "overlapping re-pull": the SAME overlap punch offered again, alongside a
      // DIFFERENT new one — modelling the scheduler's [month − 1 day, month + 2 days] window
      // asking for days it already has (`spec.md` §2.2).
      const uniqueRow2 = { ...overlapRow, punchedAt: ammanInstant(collisionDate, '11:00') }
      const secondPull = await seedPunchEventsFixture(batch.id, [overlapRow, uniqueRow2])
      expect(secondPull.inserted, 'only the new punch is new').toBe(1)
      expect(secondPull.alreadyPresent, 'the overlap punch was already there').toBe(1)
      // punch.ts's own identity for a source where one row is one punch, closed on THIS call's
      // own two offered rows (not the corpus's 1,560 — that is c1's territory, PD-128).
      expect(secondPull.inserted + secondPull.alreadyPresent).toBe(2)
    })

    it("POST /imports for an overlapping file reports only the new natural key as inserted, and GET .../cleaning-report closes punch.ts's identity — RED until P3-T05 registers the controller", async () => {
      const devices = await ensureCorpusDevicesFixture()
      const overlapCsvRow = {
        biotime_id: COLLISION.biotime_id,
        date: collisionDate,
        time: collisionTime,
        punch_state: COLLISION.state,
        serial: COLLISION.serial,
      }
      const fileA = buildCsvUploadFixture([overlapCsvRow, { ...overlapCsvRow, time: '09:00' }])
      const fileB = buildCsvUploadFixture([overlapCsvRow, { ...overlapCsvRow, time: '11:00' }])
      // A different physical row makes a different file, hence a different checksum — this
      // is what keeps mechanism 2 a DIFFERENT test from mechanism 1 rather than a repeat of
      // it (PD-157's own point). True today, by construction — not the file's red.
      expect(fileB.buffer.equals(fileA.buffer), 'an overlapping file must NOT be byte-identical to the first').toBe(false)

      agent = (await app.asStaff()).agent

      const responseA = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', fileA.buffer, fileA.filename)
      assertSanity(responseA, [404, 201])
      const bodyA = responseA.body as ImportPostBody

      const responseB = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', fileB.buffer, fileB.filename)
      assertSanity(responseB, [404, 201])
      const bodyB = responseB.body as ImportPostBody

      expect(responseA.status, `POST /imports (fileA): got ${responseA.status}`).toBe(201)
      expect(responseB.status, `POST /imports (overlapping fileB, different checksum): got ${responseB.status}`).toBe(201)
      expect(bodyB.result, 'a different checksum is a NEW batch, never a duplicate').toBe('accepted')
      // `batch?.id` is optional-chained off an optional `batch?`, so `.not.toBe` between an
      // undefined and a real string would pass without proving the two batches actually differ.
      // The guard below pins `bodyA.batch?.id` as a real string FIRST, so the `.not.toBe` that
      // follows it is guarded, not vacuous — it can only pass once BOTH calls answer with real,
      // DIFFERENT batch ids.
      expect(bodyA.batch?.id, "fileA's own batch must be real too").toEqual(expect.any(String))
      expect(bodyB.batch?.id, 'the overlapping file opens its OWN batch').not.toBe(bodyA.batch?.id)
      expect(bodyB.batch?.row_count, 'fileB itself carries two rows').toBe(2)
      expect(bodyB.batch?.inserted_count, 'only the new punch is new; the overlap punch was already present from fileA').toBe(1)

      // punch.ts:588's own identity, read off the batch the overlapping file opened — a
      // fallback id keeps the URL well-formed today, when no real id exists yet to read.
      const batchIdB = bodyB.batch?.id ?? fixtureId('IMPBFALLBACK', 1)
      const reportResponse = await agent.get(`/api/imports/${batchIdB}/cleaning-report`)
      assertSanity(reportResponse, [404, 200])
      const totals = (reportResponse.body as CleaningReportBody).totals
      expect(reportResponse.status, `GET /imports/{id}/cleaning-report: got ${reportResponse.status}`).toBe(
        200,
      )
      expect(totals?.parsed_rows).toBe(2)
      expect(totals?.punch_events_inserted).toBe(1)
      expect(totals?.punch_events_already_present).toBe(1)
      expect(totals?.rows_rejected).toBe(0)
      // punch.ts's identity restated explicitly, for a reader's benefit — with the four
      // literals above already pinned, this sum is arithmetically forced to equal parsed_rows
      // and cannot fail independently of them; it documents the invariant, it does not add
      // coverage beyond the four assertions above it.
      expect(
        (totals?.punch_events_inserted ?? 0) + (totals?.punch_events_already_present ?? 0) + (totals?.rows_rejected ?? 0),
      ).toBe(totals?.parsed_rows)
    })
  })

  describe("mechanism 3 — an UNKNOWN DEVICE SERIAL fails the batch loudly (the ROW's own serial, never the request's device_id)", () => {
    it('punch_event_device_serial_fk already refuses a punch naming a serial with no device row (green — migration-level, already shipped)', async () => {
      const batch = await seedImportBatchFixture()
      const refusal = await refusalOf(() =>
        ownerPool().query(
          `INSERT INTO punch_event (id, import_batch_id, device_serial, raw_badge, punched_at, punch_state)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            fixtureId('PNCHGHOST', 1),
            batch.id,
            'GHOST-SERIAL-000',
            '999',
            ammanInstant('2026-08-06', '07:00'),
            'check_in',
          ],
        ),
      )
      expect(refusal).toMatchObject({
        code: FOREIGN_KEY_VIOLATION,
        constraint: 'punch_event_device_serial_fk',
      })
    })

    it('POST /imports for a row whose OWN Serial Number names no device fails the whole batch, loudly and with a reason — RED until P3-T05 registers the controller', async () => {
      // A REAL, registered device for the REQUEST's device_id — the request-level field
      // createImportSchema checks, and deliberately NOT the mechanism under test.
      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture([
        {
          biotime_id: '920',
          date: '2026-08-06',
          time: '07:00',
          punch_state: 'Check In',
          // The FILE's own embedded Serial Number — a device that was never registered.
          // buildCsvUploadFixture's own fallback (`row.device ?? TRANSACTION_JULY.devices[serial]
          // ?? serial`) copes with an unknown serial without needing a special option.
          serial: 'GHOST-SERIAL-000',
        },
      ])

      agent = (await app.asStaff()).agent
      const response = await agent
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201])
      const body = response.body as ImportPostBody

      // A batch was still CREATED — `ImportResult` has no third `result` variant for a parse
      // failure — but it is LOUD about failing: import_batch_failed_has_reason (0300:95)
      // forces a non-null reason whenever status = 'failed'.
      expect(response.status, `POST /imports (unknown embedded serial): got ${response.status}`).toBe(201)
      expect(body.result).toBe('accepted')
      expect(body.batch?.status, "an unknown serial fails the batch, never a silent partial import").toBe(
        'failed',
      )
      expect(
        body.batch?.error,
        'import_batch_failed_has_reason (0300:95) requires a reason whenever status = failed',
      ).toBeTruthy()
    })
  })

  describe('mechanism 4 — the source FILE is in the object store (AD-3, a fourth and independent clause)', () => {
    it('import_batch.source_file_key already refuses a batch naming an object that was never stored (green — migration-level, already shipped)', async () => {
      const refusal = await refusalOf(() =>
        ownerPool().query(
          // `checksum` is supplied so that `import_batch_file_has_checksum` (0300:98, a NULL
          // checksum is legal only for `biotime_pull`) is satisfied and cannot fire first —
          // the ONLY thing this INSERT is allowed to trip is `source_file_key`'s own FK.
          `INSERT INTO import_batch (id, source_kind, checksum, source_file_key)
           VALUES ($1, 'csv_upload', $2, $3)`,
          [
            fixtureId('IMPBGHOST', 1),
            'fixture-checksum-mechanism-4-green',
            'fixture-objects/never-actually-stored.csv',
          ],
        ),
      )
      expect(refusal).toMatchObject({
        code: FOREIGN_KEY_VIOLATION,
        constraint: 'import_batch_source_file_key_fkey',
      })
    })

    it('a real csv_upload leaves the uploaded bytes retrievable from stored_object under imports/ — RED until P3-T05 registers the controller', async () => {
      // The GREEN control for the RED assertion below: with nothing uploaded yet, the object
      // store holds no row under this prefix at all — so a later non-zero count is this
      // file's own upload and not some other test's leftover (setup.ts truncates stored_object
      // before every test, PD-147, but the prefix scoping is what makes the claim legible).
      const before = await ownerPool().query<{ key: string }>(
        `SELECT key FROM stored_object WHERE key LIKE 'imports/%'`,
      )
      expect(before.rows).toHaveLength(0)

      const devices = await ensureCorpusDevicesFixture()
      const file = buildCsvUploadFixture([
        { biotime_id: '930', date: '2026-08-07', time: '07:00', punch_state: 'Check In', serial: devices.karaj.serial },
      ])

      const agentForUpload = (await app.asStaff()).agent
      const response = await agentForUpload
        .post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', devices.karaj.id)
        .attach('file', file.buffer, file.filename)
      assertSanity(response, [404, 201])
      const body = response.body as ImportPostBody

      // AD-3 / spec.md §2.2: "The file is stored under imports/<batch>/<original name> in
      // the object store." Asserted on the RESPONSE first — `source_file_key` is a plain
      // field on `ImportBatchRow` — then confirmed by an independent read-back of the table
      // itself, so "the key looks right" cannot pass while nothing was actually written.
      expect(response.status, `POST /imports (mechanism 4): got ${response.status}`).toBe(201)
      expect(body.batch?.source_file_key, 'AD-3: the bytes that produced a payroll number are retained').toMatch(
        /^imports\//,
      )

      const after = await ownerPool().query<{ key: string }>(
        `SELECT key FROM stored_object WHERE key LIKE 'imports/%'`,
      )
      expect(after.rows, 'no row landed in stored_object under imports/ — the file never reached the object store').toHaveLength(
        1,
      )
      expect(after.rows[0]?.key).toBe(body.batch?.source_file_key)

      // seedStoredObjectFixture (T03a, p0/index.ts) is this file's only sanctioned way to
      // touch stored_object directly — used here ONLY to prove the table itself is reachable
      // and its digest columns behave, never to fabricate the row this test is asserting the
      // IMPORTER must write on its own.
      const control = await seedStoredObjectFixture({ key: 'fixture-objects/mechanism-4-control.pdf' })
      expect(control.sha256, 'seedStoredObjectFixture control: the digest column is reachable').toBeTruthy()
    })
  })
})
