import type { PunchEventRow, UnresolvedPunchListResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createQueueService, createResolutionService } from '../../../src/operations/attendance/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { FILO_AUG, ammanInstant, type FiloRow } from '../../fixtures/corpus/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  ensureCorpusDevicesFixture,
  seedCorpusIdentitiesFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReviewQueueItemFixture,
  type SeedPunchEventRow,
} from '../../fixtures/p3/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case C9** — «FILO includes other contractors (Tejwal Housekeeping, TOPKEY, BMD…) via
 * client department strings» (`docs/requirements.md` §10, line 503).
 *
 * `gate.md`'s C9 row, verbatim (line 23): *"FILO badges under `Contractors - Tejwal
 * Housekeeping` / `TOPKEY` / `BMD` that resolve to no person → `foreign_candidate` items,
 * bulk-clearable per device + period, retained; a badge that resolves to a live person is
 * **resolved** and raises `department_string_mismatch` (INV-8, INV-18)."* Section 2a carries
 * no correction for this row — it stands exactly as written above. PRD-INV-8 (`PRD.md:933`)
 * and PRD-INV-18 (`PRD.md:943`) both cite case `C9` by name, and `PRD.md:991` states the
 * whole shape this file exists to check: *"a candidate whose badge resolves to a live Tajwal
 * person is resolved and raises `department_string_mismatch` instead of leaving payroll
 * silently. Nothing is discarded either way."*
 *
 * ## The department strings are evidence, never a verdict — read from the corpus, by code
 *
 * `api/test/fixtures/corpus/index.ts:190`, `FiloAug.departments`'s own doc comment, quoted
 * rather than paraphrased: *"The client's own department strings. EVIDENCE, never a verdict
 * (INV-8)."* `FILO_AUG.departments` is exactly six entries; this file reads three of them BY
 * CODE — `'127'` (Contractors - Tejwal Housekeeping), `'122'` (Contractors - TOPKEY - ITI -
 * Boiler & Aux) and `'147'` (BMD-HESSB Running Maintenance), the three `gate.md`'s row names
 * — and never retypes the strings into an expectation. `corpusDepartment()` below throws by
 * name if a code goes missing, exactly as `ensureCorpusDevicesFixture`'s own
 * `corpusDeviceName()` does for a renamed serial: a drifted corpus must fail loudly here,
 * never silently pass on a stale literal this file typed instead of reading.
 *
 * INV-8 is not a decoration on that comment; it is the reason this file has TWO cases and not
 * one, and the SAME department code — `'127'` — is used for both of them on purpose. Section
 * "B" below deliberately reuses `'127'`'s exact string for a punch that belongs to a real
 * Tajwal contract, so that the file's own construction is the proof: identity decides the
 * outcome, never the text a client typed into a spreadsheet column.
 *
 * ## Binding rulings
 *
 * **PD-133 / R-1** (`DECISIONS.md:316`): `client_badge` is scoped to the DEVICE, `biotime_id`
 * to the SITE. A FILO badge is a `client_badge` on a client device (`spec.md:238`), so every
 * identifier this file seeds is DEVICE-scoped to Attarat's serial
 * (`{ scope: { deviceSerial } }`, enforced at the TYPE level by
 * `SeedCorpusIdentitiesOptions`'s discriminated union, `p3/index.ts:1127-1137`) — never
 * site-scoped, which would silently misfile every badge below as `unknown_badge` for a
 * reason that has nothing to do with this case.
 *
 * **PD-152 / R-40** (`DECISIONS.md:350`, `handoff:1208`, its `inv-18` bullet at `:1211`) — boundaries, stated so this
 * file does not re-prove landed work:
 *   - `inv-18.spec.ts` (landed, wave 1) owns `unknown_badge` and `ambiguous_badge` — «an
 *     unknown badge is quarantined … and never auto-creates a person» — and its own header
 *     states the PD-133 scoping this file also relies on. This file never asserts
 *     `unknown_badge`/`ambiguous_badge`; §2.3 AMENDS §2.4's generic "none -> quarantine
 *     (unknown_badge)" (`spec.md:256`) for FILO's own evidence, and the amendment — a badge
 *     nobody claims, carrying a recognised "other contractor" department string, is
 *     `foreign_candidate`, never `quarantined` — is exactly what this file's first case
 *     asserts and `inv-18` does not.
 *   - `inv-08.spec.ts` (landed) already proves, at `:723-750`, that
 *     `unresolved_badge_sighting.status` has no terminal `foreign` value — «only
 *     `foreign_candidate`» — citing this same C9 case and the same v1.1 correction. That
 *     table is phase 1's own per-badge sighting queue (screen E-4); this file's subject is
 *     phase 3's `punch_event.resolution_status` and `review_queue_item(kind IN
 *     ('foreign_candidate', 'department_string_mismatch'))` — a different table, a different
 *     kind, and this file does not re-open `unresolved_badge_sighting`.
 *   - `c2-noise-pair.spec.ts` and `c4-filo-night-split.spec.ts` (landed, this wave) own the
 *     FILO row-pair/night-repair mechanics; `c4`'s own header already names this file as the
 *     one that "owns badge → person resolution for FILO's foreign candidates" and notes that
 *     §2.3's re-pairing runs on raw badges alone, before resolution. This file never asserts
 *     a pair, a night repair, or a shift count — only what `resolve()` decides about one
 *     punch, and what the review queue does with that decision.
 *
 * **R-38** (`handoff:1189-1195`) — the workbook is tracked today (`FILO_20260815-101013.xls`
 * under `docs/files-sent-from-them/`, on its way out under CONVENTIONS §7) and is never this
 * file's input; `filo-aug.json`, read through `FILO_AUG`, is (`spec.md:479`). Nothing below
 * opens a workbook.
 *
 * **PD-147 / R-21** does not bind this file: its list (`DECISIONS.md:345`) is `c1`, `c3`,
 * `no-silent-cleaning`, `pairing-rate`, `c5`, `c6` — files that import the FULL corpus batch
 * once. This file seeds at most four small, hand-picked rows per case and uses the harness's
 * ordinary per-TEST grain (`setup.ts`'s `beforeEach` truncation, PD-147) throughout — no
 * heavy import, no single giant `it()`.
 *
 * ## Where the red comes from
 *
 * `ResolutionService` (`operations/attendance/cleaning.factories.ts`) throws
 * `owedBy('ResolutionService', 'P3-T07')` the instant `createResolutionService()` is called —
 * before the punch or its evidence is ever examined. `QueueService`
 * (`operations/attendance/queues.factories.ts`) throws `owedBy('QueueService', 'P3-T09')` the
 * same way. `AttendanceImportModule` (`operations/attendance/attendance-import.module.ts`)
 * registers `controllers: []` — P3-T05 owes `GET /api/punches/unresolved` — so that request
 * 404s in the real error envelope. Every assertion below each of those three calls is written
 * against the FUTURE correct behaviour — never against today's throw or a bare status code —
 * so each fails today for a sanctioned reason and turns green, unedited, the day its task
 * lands. Assertions that already hold today (the shared `import_batch_id`, the DELETE
 * refusal, the queue's own duplicate-subject refusal) are asserted GREEN, because the
 * behaviour they check already ships.
 */

const ORG_N = 1900

type World = {
  siteId: string
  openDepartmentId: string
  attarat: { id: string; serial: string }
}

/** One dedicated org, and Attarat's client device sitting on its site — the device every FILO
 *  badge in this file resolves against (`spec.md:238`). */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture({ n: ORG_N })
  const devices = await ensureCorpusDevicesFixture({ siteId: org.siteId })
  return { siteId: org.siteId, openDepartmentId: org.openDepartmentId, attarat: devices.attarat }
}

/** `FILO_AUG.departments[code]`, read by name and never retyped — throws by name if the
 *  corpus has drifted, exactly as `ensureCorpusDevicesFixture`'s own `corpusDeviceName()`
 *  does for a renamed serial. */
function corpusDepartment(code: string): string {
  const value = FILO_AUG.departments[code]
  if (value === undefined) {
    throw new Error(
      `c9: FILO_AUG.departments has no entry for code '${code}' — the corpus has drifted. ` +
        `Known codes: ${Object.keys(FILO_AUG.departments).join(', ')}.`,
    )
  }
  return value
}

/** One real, one-sided FILO row for a department code — never `side: 'both'`, so this file
 *  never collides with `c2`'s TEJ465 pair or reimplements §2.3's row-pair formation. */
function oneSidedFiloRow(deptCode: string): FiloRow {
  const row = FILO_AUG.rows.find((r) => r.dept_code === deptCode && r.side !== 'both')
  if (!row) {
    throw new Error(
      `c9: no one-sided FILO_AUG row for department code '${deptCode}' — the corpus has drifted`,
    )
  }
  return row
}

/** Every column `PunchEventRow` declares, read back rather than constructed — the same
 *  SELECT `inv-18.spec.ts` and `c4-filo-night-split.spec.ts` use, so this file's punch object
 *  is built from what the database actually holds. */
async function readPunchEventRow(id: string, punchedAt: string): Promise<PunchEventRow> {
  const { rows } = await ownerPool().query<PunchEventRow>(
    `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
            device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
            temperature, mask, data_source, person_id, resolution_status, resolution_reason,
            foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
            cleaning_state, created_at::text AS created_at
       FROM punch_event
      WHERE id = $1 AND punched_at = $2::timestamptz`,
    [id, punchedAt],
  )
  const row = rows[0]
  if (!row) throw new Error(`c9: readPunchEventRow found nothing for (${id}, ${punchedAt})`)
  return row
}

/** `spec.md:251-254`'s own candidate predicate — device OR site scope (PD-133 already admits
 *  both; this file's badges are all device-scoped) — copied so "no candidate" or "exactly
 *  one candidate" below is a property of the real rule, never of a query this file invented
 *  to get the answer it wanted. Identical to `inv-18.spec.ts`'s own `candidatesFor`. */
async function candidatesFor(
  rawBadge: string,
  deviceSerial: string,
  siteId: string,
  onDate: string,
): Promise<ReadonlyArray<{ person_id: string; kind: string }>> {
  const { rows } = await ownerPool().query<{ person_id: string; kind: string }>(
    `SELECT person_id, kind
       FROM person_identifier
      WHERE kind IN ('client_badge', 'biotime_id')
        AND value = $1
        AND (scope_device_serial = $2 OR scope_site_id = $3)
        AND $4::date >= valid_from
        AND (valid_to IS NULL OR $4::date < valid_to)`,
    [rawBadge, deviceSerial, siteId, onDate],
  )
  return rows
}

const INSUFFICIENT_PRIVILEGE = '42501'
const UNIQUE_VIOLATION = '23505'
const FOREIGN_PERIOD = '2026-08'

/**
 * Three real, one-sided FILO rows — one per department `gate.md`'s row names (127, 122,
 * 147) — none carrying an identity, seeded under ONE `filo_xls` import batch on Attarat's
 * device, and a `foreign_candidate` review-queue item per badge sharing that batch. The
 * punches are pre-set to `resolution_status = 'foreign_candidate'` (the settled state a real
 * resolver would leave them in) because this helper's callers are about what happens to an
 * ALREADY-DECIDED foreign candidate — the queue, the bulk-clear listing, retention — never
 * about the decision itself, which the dedicated `resolve()` test below reaches on its own
 * terms and does not borrow this pre-set value to assert.
 */
async function seedForeignCandidates(world: World): Promise<{
  batchId: string
  rows: readonly FiloRow[]
  events: ReadonlyArray<{ id: string; punchedAt: string }>
  items: ReadonlyArray<{ id: string; subjectKey: string }>
}> {
  const rows = [oneSidedFiloRow('127'), oneSidedFiloRow('122'), oneSidedFiloRow('147')]

  const batch = await seedImportBatchFixture({
    sourceKind: 'filo_xls',
    deviceId: world.attarat.id,
    siteId: world.siteId,
    windowStart: FILO_AUG.window.from,
    windowEnd: FILO_AUG.window.to,
    rowCount: rows.length,
    quarantinedCount: rows.length,
  })

  const seedRows: SeedPunchEventRow[] = rows.map((row) => ({
    deviceSerial: world.attarat.serial,
    rawBadge: row.badge,
    punchedAt: ammanInstant(row.date, row.side === 'in' ? row.in : row.out),
    punchState: row.side === 'in' ? 'check_in' : 'check_out',
    sourceRowNo: row.row,
    dataSource: 'filo',
    // The client's own department string and code, verbatim (§2.3) — never the badge's
    // real name, which stops at the corpus (PD-162, `p3/index.ts:985-991`).
    foreignEvidence: { department_code: row.dept_code, department: row.dept },
    entryDateProvisional: row.date,
    resolutionStatus: 'foreign_candidate',
  }))
  const written = await seedPunchEventsFixture(batch.id, seedRows)
  if (written.inserted !== rows.length) {
    throw new Error(
      `c9: seedForeignCandidates expected ${rows.length} distinct punches, got ${written.inserted} ` +
        `inserted / ${written.alreadyPresent} already present — the three badges/minutes are not ` +
        'as distinct as this file assumed.',
    )
  }

  const items: Array<{ id: string; subjectKey: string }> = []
  for (const row of rows) {
    const item = await seedReviewQueueItemFixture({
      kind: 'foreign_candidate',
      subjectRef: { raw_badge: row.badge, device_serial: world.attarat.serial, period: FOREIGN_PERIOD },
      importBatchId: batch.id,
    })
    items.push(item)
  }

  return { batchId: batch.id, rows, events: written.events, items }
}

describe('C9 — FILO includes other contractors via client department strings (requirements.md §10, line 503)', () => {
  let world!: World

  beforeEach(async () => {
    world = await seedWorld()
  })

  describe('a badge that resolves to NO person → foreign_candidate, bulk-clearable per (device, period), retained (gate.md:23)', () => {
    it('the three foreign candidates share ONE import_batch_id — the real "clear this device\'s foreign candidates for this period" handle (queue.ts:304), never a boolean flag', async () => {
      const group = await seedForeignCandidates(world)

      const { rows: distinct } = await ownerPool().query<{ import_batch_id: string | null }>(
        'SELECT DISTINCT import_batch_id FROM review_queue_item WHERE id = ANY($1::text[])',
        [group.items.map((item) => item.id)],
      )
      expect(distinct, 'all three foreign_candidate items must name the SAME import batch').toHaveLength(1)
      expect(distinct[0]?.import_batch_id).toBe(group.batchId)

      // Three DIFFERENT subjects (three different badges, three different digests) sharing
      // one bulk handle — the shape is real (a foreign-key column on the row), not a flag
      // that merely says "this kind is bulk-clearable".
      expect(new Set(group.items.map((item) => item.subjectKey)).size, 'three distinct badges, three distinct subject_keys').toBe(3)
      expect(group.rows.map((row) => row.dept_code).toSorted()).toEqual(['122', '127', '147'])
    })

    describe('through the real endpoint — GET /punches/unresolved (P3-T05 owes the route)', () => {
      let app: TestApp
      let agent: Agent

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      beforeEach(async () => {
        agent = (await app.asStaff()).agent
      })

      it('would answer the bulk-clear surface (punch.ts:555, UnresolvedPunchListResponse.totals) for this device+period — RED until P3-T05 registers the route', async () => {
        const group = await seedForeignCandidates(world)

        // `device` is `device.id`, not the serial — `unresolvedPunchesQuerySchema`'s own
        // doc comment (punch.ts:527-528): "what GET /devices hands the screen".
        const response = await agent.get(
          `/api/punches/unresolved?device=${world.attarat.id}&period=${FOREIGN_PERIOD}&status=foreign_candidate`,
        )

        // Never a permission failure wearing 404's clothes — asStaff() already grants every
        // code in matrix.ts (PD-164).
        expect(response.status, 'not a permission failure wearing 404\'s clothes (PD-164)').not.toBe(403)

        // GUARDED ON `!== 200` (PD-166). This block asserts the ERROR envelope, so it holds
        // only while the answer IS an error. Unguarded — as it was until PD-166 — it fails on
        // the envelope line the day P3-T05 registers the route and answers
        // `UnresolvedPunchListResponse`, which is the inverting red this file's own «flips
        // red → green, never to a different red» comment below promises it is not. The guard
        // is `assertSanity`'s (`l9:212`), which is the shape the five L files already ship.
        if (response.status !== 200) {
          const envelope = response.body as {
            code: string
            message_ar: string
            message_en: string
            details: Record<string, unknown>
            trace_id: string
          }
          expect(Object.keys(envelope).toSorted()).toEqual([
            'code',
            'details',
            'message_ar',
            'message_en',
            'trace_id',
          ])
          expect(typeof envelope.code, 'the code is a string, never a bare HTTP number').toBe('string')
          expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
        }

        // THE RED, PINNED: `attendance-import.module.ts` registers `controllers: []` — no
        // controller exists to answer this GET with anything but the framework's own 404.
        // The only assertion here that pins the exact status, so the only one expected to
        // flip from red to green the day P3-T05 registers the controller.
        expect(
          response.status,
          `C9 (gate.md:23) — got ${response.status} (${response.text}), red until P3-T05 ` +
            'registers GET /api/punches/unresolved',
        ).toBe(200)

        // Never reached today — kept for the day P3-T05 lands. This IS "bulk-clearable per
        // device + period" as the contract shapes it (punch.ts:555): totals over the WHOLE
        // filtered set (INV-9), never a per-page count and never a boolean flag.
        const body = response.body as UnresolvedPunchListResponse
        expect(body.total_row_count).toBe(3)
        expect(body.totals.foreign_candidate).toBe(3)
        expect(body.totals.distinct_badges).toBe(3)
        expect(body.totals.distinct_devices).toBe(1)
        expect(body.rows.map((row) => row.import_batch_id)).toEqual([
          group.batchId,
          group.batchId,
          group.batchId,
        ])
      })
    })

    it('resolve() would decide foreign_candidate — never quarantine as unknown_badge — because a client department string is evidence for a human, never a verdict (spec.md:238, INV-8)', async () => {
      const group = await seedForeignCandidates(world)
      const target = group.events[0]
      const targetRow = group.rows[0]
      if (!target || !targetRow) throw new Error('c9: seedForeignCandidates returned an empty group')

      // Genuinely reaches the "none" branch (spec.md:256) — not an accident of a badge value
      // nobody thought to check. PD-133/R-1: client_badge is DEVICE-scoped, so the predicate
      // is checked against Attarat's device (and its site, which spec.md:251-254 also admits).
      const candidates = await candidatesFor(targetRow.badge, world.attarat.serial, world.siteId, targetRow.date)
      expect(
        candidates,
        `badge ${targetRow.badge} must have no live claimant for this to be the "none" branch`,
      ).toEqual([])

      const punchRow = await readPunchEventRow(target.id, target.punchedAt)
      const service = createResolutionService()
      // THE RED: `owedBy('ResolutionService', 'P3-T07')`, thrown before the evidence is ever
      // examined — this is this test's sanctioned red, never the assertions below it.
      const resolution = await service.resolve(punchRow, targetRow.date)

      // Never reached today — kept for the day P3-T07 lands. §2.3 amends §2.4's generic
      // "none -> quarantine(unknown_badge)" (spec.md:256) for FILO's own evidence: a badge
      // nobody claims, carrying a recognised "other contractor" department string, is
      // `foreign_candidate` — never `quarantined`/`unknown_badge`, which is `inv-18`'s kind
      // and not this file's (PD-152/R-40).
      expect(resolution.resolution_status).toBe('foreign_candidate')
      expect(resolution.resolution_status).not.toBe('quarantined')
      expect(resolution.person_id, 'a badge nobody claims never mints or guesses a person').toBeNull()
    })

    it('clearing one via QueueService.resolve("accepted_foreign") would settle the ticket and leave every punch exactly where it was — RED until P3-T09 implements it', async () => {
      const group = await seedForeignCandidates(world)
      const item = group.items[0]
      const targetRow = group.rows[0]
      if (!item || !targetRow) throw new Error('c9: seedForeignCandidates returned an empty group')

      const ctx: WriteContext = {
        actorId: fixtureId('USERC9CLR', 1),
        actorRole: 'super_admin',
        realm: 'staff',
        requestId: fixtureId('REQC9CLR', 1),
      }

      const queueService = createQueueService()
      // THE RED: `owedBy('QueueService', 'P3-T09')`, thrown before `resolve()` — the
      // clearing action itself — is ever reached. `accepted_foreign` is admissible for
      // `foreign_candidate` (`RESOLUTION_KINDS_BY_QUEUE_KIND`, enums.ts:311) and points at
      // nothing (`RESOLUTION_REF_FIELD.accepted_foreign === null`) — "the outcome IS the
      // answer; the badge stays where the queue put it".
      const result = await queueService.resolve(
        item.id,
        { resolution_kind: 'accepted_foreign', resolution_ref: null },
        ctx,
      )

      // Never reached today — kept so the day T09 lands this IS the assertion: the TICKET
      // moved, the EVIDENCE did not.
      expect(result.item.status).toBe('resolved')
      expect(result.item.resolution_kind).toBe('accepted_foreign')
      const { rows: punchRows } = await ownerPool().query<{ resolution_status: string }>(
        'SELECT resolution_status FROM punch_event WHERE device_serial = $1 AND raw_badge = $2',
        [world.attarat.serial, targetRow.badge],
      )
      expect(
        punchRows[0],
        'clearing the TICKET must not rewrite the punch — only the implementation, never the ' +
          'schema (0300:238-240 grants UPDATE on this column too), keeps this true once T09 lands',
      ).toEqual({ resolution_status: 'foreign_candidate' })
    })

    it('the database refuses to delete a foreign_candidate punch or its ticket, regardless of status (INV-10 — exercised on THIS file\'s own kind, never re-proving inv-18\'s)', async () => {
      const group = await seedForeignCandidates(world)
      const event = group.events[0]
      const item = group.items[0]
      if (!event || !item) throw new Error('c9: seedForeignCandidates returned an empty group')

      const app = appRolePool()
      try {
        await expect(
          app.query('DELETE FROM punch_event WHERE id = $1', [event.id]),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
        await expect(
          app.query('DELETE FROM review_queue_item WHERE id = $1', [item.id]),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      } finally {
        await app.end()
      }

      // Still there, still readable — "retained" asserted as a fact about the rows, never
      // merely inferred from an UPDATE grant that says nothing about deletion on its own.
      const { rows: stillThere } = await ownerPool().query(
        'SELECT 1 FROM punch_event WHERE id = $1 AND punched_at = $2',
        [event.id, event.punchedAt],
      )
      expect(stillThere).toHaveLength(1)
    })
  })

  describe('a badge that resolves to a LIVE person → resolved, never foreign, and department_string_mismatch on the SAME punch (gate.md:23)', () => {
    const LIVE_BADGE = 'C9-LIVE-01'
    // Reused DELIBERATELY from the no-person case above — INV-8's whole point is that this
    // exact string decides nothing: a man who is genuinely ours does not become foreign
    // because a spreadsheet column says "Contractors".
    const LIVE_DEPT_CODE = '127'

    /** A synthetic badge and person — never a real corpus row. `seedCorpusIdentitiesFixture`'s
     *  own doc comment (`p3/index.ts:1148-1151`) and `spec.md:480` are explicit that a
     *  fixture's identities are fictional; the corpus's real badges (TEJ011 and friends,
     *  above) name real customer contractors and must never be reassigned a Tajwal identity
     *  this file invented. */
    async function seedLivePersonPunch(): Promise<{
      personId: string
      event: { id: string; punchedAt: string }
      entryDate: string
      deptString: string
    }> {
      const deptString = corpusDepartment(LIVE_DEPT_CODE)
      const identities = await seedCorpusIdentitiesFixture({
        kind: 'client_badge',
        // PD-133/R-1: client_badge is DEVICE-scoped — the exact mistake the ruling exists
        // to prevent would be `scope: { siteId }` here.
        scope: { deviceSerial: world.attarat.serial },
        values: [LIVE_BADGE],
        siteId: world.siteId,
        departmentId: world.openDepartmentId,
        validFrom: '2026-01-01',
      })
      const identity = identities.get(LIVE_BADGE)
      if (!identity) {
        throw new Error(`c9: seedCorpusIdentitiesFixture returned nothing for ${LIVE_BADGE}`)
      }

      const entryDate = '2026-08-14'
      const batch = await seedImportBatchFixture({
        sourceKind: 'filo_xls',
        deviceId: world.attarat.id,
        siteId: world.siteId,
        rowCount: 1,
      })
      const written = await seedPunchEventsFixture(batch.id, [
        {
          deviceSerial: world.attarat.serial,
          rawBadge: LIVE_BADGE,
          punchedAt: ammanInstant(entryDate, '07:30'),
          punchState: 'check_in',
          dataSource: 'filo',
          foreignEvidence: { department_code: LIVE_DEPT_CODE, department: deptString },
          entryDateProvisional: entryDate,
          // Left at the DB default ('unresolved') deliberately: this half is about what
          // resolve() DECIDES, unlike the pre-settled group above.
        },
      ])
      const event = written.events[0]
      if (!event) throw new Error('c9: no punch_event came back for the live-person badge')

      return { personId: identity.personId, event, entryDate, deptString }
    }

    it('the same client text sits on a punch that quarantines a stranger AND on one that belongs to a real Tajwal contract — the string never decides either outcome (corpus/index.ts:190)', async () => {
      const foreignRow = oneSidedFiloRow(LIVE_DEPT_CODE)
      expect(foreignRow.dept).toBe(corpusDepartment(LIVE_DEPT_CODE))

      const live = await seedLivePersonPunch()
      expect(
        live.deptString,
        'the exact same client text as the unresolved contractor row above',
      ).toBe(foreignRow.dept)

      const { rows } = await ownerPool().query<{ name_ar: string }>(
        'SELECT name_ar FROM department WHERE id = $1',
        [world.openDepartmentId],
      )
      expect(
        rows[0]?.name_ar,
        'a genuine disagreement exists — the contract\'s real department is not the FILO string',
      ).not.toBe(live.deptString)
    })

    it('resolve() would resolve the punch to the real person AND raise department_string_mismatch on the SAME punch — never leaves him foreign because a spreadsheet column disagrees (spec.md:238)', async () => {
      const live = await seedLivePersonPunch()

      // Genuinely reaches the "exactly one -> resolved" branch (spec.md:255) — not an
      // accident of a badge value nobody checked.
      const candidates = await candidatesFor(LIVE_BADGE, world.attarat.serial, world.siteId, live.entryDate)
      expect(candidates.map((c) => c.person_id)).toEqual([live.personId])

      const punchRow = await readPunchEventRow(live.event.id, live.event.punchedAt)
      const service = createResolutionService()
      // THE RED: `owedBy('ResolutionService', 'P3-T07')`.
      const resolution = await service.resolve(punchRow, live.entryDate)

      // Never reached today — BOTH halves, on the SAME `resolution` object, for the SAME
      // punch: resolved (never quarantined, never foreign_candidate — `inv-18`'s "always
      // resolved" clause, `PRD.md:933`) AND the mismatch is recorded rather than silently
      // dropped (the v1.1 correction `spec.md:33-37` and `punch_event`'s own migration
      // comment, `0300:173-175`, both describe).
      expect(
        resolution.resolution_status,
        'a man who is genuinely ours does not become foreign because a spreadsheet column says "Contractors"',
      ).toBe('resolved')
      expect(resolution.resolution_status).not.toBe('foreign_candidate')
      expect(resolution.person_id).toBe(live.personId)
      expect(
        resolution.resolution_reason,
        'a mismatch nobody records is how two systems drift apart silently',
      ).toBe('department_string_mismatch')
    })

    it('review_queue_item already has a home for department_string_mismatch, keyed on the STRING once per device-period — never once per punch (0302, landed; distinct from inv-18\'s two kinds and from this file\'s own foreign_candidate, PD-152/R-40)', async () => {
      const deptString = corpusDepartment(LIVE_DEPT_CODE)
      const subjectRef = {
        device_serial: world.attarat.serial,
        raw_department: deptString,
        period: FOREIGN_PERIOD,
      }

      const mismatchItem = await seedReviewQueueItemFixture({
        kind: 'department_string_mismatch',
        subjectRef,
      })
      const foreignItem = await seedReviewQueueItemFixture({
        kind: 'foreign_candidate',
        subjectRef: { raw_badge: LIVE_BADGE, device_serial: world.attarat.serial, period: FOREIGN_PERIOD },
      })

      // Two different kinds, two different digests — never reusing one kind's slot for the
      // other, which is the whole reason c9 owns two kinds and not one.
      expect(mismatchItem.subjectKey).not.toBe(foreignItem.subjectKey)

      const { rows } = await ownerPool().query<{ kind: string; subject_ref: Record<string, unknown> }>(
        'SELECT kind, subject_ref FROM review_queue_item WHERE id IN ($1, $2) ORDER BY kind',
        [mismatchItem.id, foreignItem.id],
      )
      expect(rows.map((row) => row.kind)).toEqual(['department_string_mismatch', 'foreign_candidate'])
      expect(Object.keys(rows[0]?.subject_ref ?? {}).toSorted()).toEqual([
        'device_serial',
        'period',
        'raw_department',
      ])
      expect(Object.keys(rows[1]?.subject_ref ?? {}).toSorted()).toEqual([
        'device_serial',
        'period',
        'raw_badge',
      ])

      // The subject is the STRING, once per device-period — not once per punch that carried
      // it (queue.ts:127-129's own comment for `department_string_mismatch`). A SECOND punch
      // under the identical text is the SAME finding, never a second one:
      // `review_queue_item_one_open_per_subject` (0302:133-135) refuses a second open row for
      // one (kind, subject) — pinned to the unique-violation code itself (house precedent
      // `inv-08.spec.ts:743`), not a bare `.toThrow()`, so this cannot be confused with any
      // other fixture failure.
      await expect(
        seedReviewQueueItemFixture({ kind: 'department_string_mismatch', subjectRef }),
      ).rejects.toMatchObject({ code: UNIQUE_VIOLATION })
    })
  })
})
