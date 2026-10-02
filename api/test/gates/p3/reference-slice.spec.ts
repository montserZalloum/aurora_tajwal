import {
  DEFAULT_STALENESS_WARNING_DAYS,
  suggestQuerySchema,
  type ErrorEnvelope,
  type SuggestResponse,
  type SyncReferenceSliceResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureId, seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedOrgFixture,
  type ContractFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import {
  JULY,
  dateOf,
  seedFlipEventFixture,
  seedRosterCoverFixture,
  seedTransitionDayOverrideFixture,
  type RosterCoverFixture,
} from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { sliceStaleness } from '../../../src/surfaces/sync/sync-support.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T26 — `GET /api/sync/reference-data?site=&department=&as_of=&covers_days=` (spec §2.15
 * :414, §4:469; `sync.ts:182-199` is the query, `:334-380` the response). The orchestrator's
 * falsifier, written FIRST (PD-179). Closes carried-forward 33: «nothing in the tree produces
 * a slice» — the three sync gate specs plant slices by direct INSERT.
 *
 * ## Where the red comes from
 *
 * `sync.module.ts` registers `SyncController`, which registers `POST /sync/outbox` and says in
 * words that `GET /sync/reference-data` «stays off SyncModule's controller list» (PD-179).
 * Every request below therefore answers Nest's router-miss 404 in the real envelope today;
 * behind it, `PgSyncService.referenceSlice()` throws `owedBy('SyncService.referenceSlice',
 * 'P3-T26')` (`sync.service.ts:863`). Every assertion states the FUTURE 200/404/403/422.
 *
 * ## What this file is really guarding
 *
 *   1. **PD-300 / PD-294 — the coercion precondition.** `covers_days` is `z.int()` with no
 *      preprocessor and T-10/T-11 send `covers_days=7` unconditionally, as a STRING
 *      (`app/src/api/sync.ts:98`). Every request below carries it as a URL string, so the
 *      route cannot land without the `z.preprocess`.
 *   2. **The slice is the WALK, not a fourth copy of it (PD-118).** `roster_days` is
 *      `SuggestedFillRow & {date, version}` — the same `rosterDays()`/`suggestedSeconds()`
 *      answering as `POST /attendance/suggest` (`suggest.service.ts`). A 12-hour cover
 *      suggests 43 200 s and `'12.0'`, a rest weekday suggests `null` with `kind: 'راحة'`,
 *      and both come from the fixture's own `hours`/`restWeekdays`, never from the service
 *      (`seedRosterCoverFixture`, `p2/index.ts:721-730`).
 *   3. **`record_id` and `version` ride on the row** (`sync.ts:252-268` — «what makes an
 *      offline adjustment possible at all»). Both are read back from the `attendance_record`
 *      row the fixture wrote (`AttendanceRecordFixture.version`, an INSERT starts at 1), never
 *      assumed.
 *   4. **The slice is PERSISTED and RE-SERVABLE.** A `sync_reference_slice` row exists under
 *      `reference_slice_id` with the response's own window and `employee_count`, and
 *      `payload_key` names a `stored_object` whose bytes parse back to the five collections
 *      (`sync.ts:96-100`: «a tablet must be able to be handed exactly the bytes it was handed
 *      before»; `0305:137-140`). The tablet's command will name this id
 *      (`syncCommandSchema.reference_slice_id`), so a slice that is not a row cannot be
 *      captured against.
 *   5. **The age and the window are the SERVER's.** `staleness_window_days` is
 *      `legal_entity.sync_staleness_window_days` read PER REQUEST (PD-181; asserted under
 *      `withAttendanceSettings`, so a client constant of 7 cannot pass), `warning_at_days` is
 *      the contract's `DEFAULT_STALENESS_WARNING_DAYS` (no column carries it — ruled for T26),
 *      a freshly cut slice has `age` of a few seconds and `stale: false`, and `server_time`/
 *      `generated_at` are the server's clock, within seconds of the test's own.
 *   6. **INV-9 in its offline form**: `counts` equal the lengths of the collections they
 *      describe (`sync.ts:365-373`).
 *   7. **Tenancy and the guard.** The site is addressed by id and the route WRITES a row
 *      naming it, so a foreign or unknown site is 404 in the envelope — not an empty slice
 *      (unlike `suggest`, which is a pure query filter; `suggest.service.ts:86-90`). Ruled for
 *      T26. Both T-10 (`attendance.attendance_record.manage`) and T-11
 *      (`attendance.sync_status.read`) call this route (`screens.ts:110-111`), so the guard is
 *      the OR of the two (`permission.guard.ts:137`'s pattern, as `sync.controller.ts` already
 *      does for the outbox), and a session holding neither is 403.
 *
 * ## Deliberately GREEN-by-ruling, declared (ORCHESTRATION §2.5 A)
 *
 *   · `leave_days` is `[]` with `counts.leave_days: 0`. No `leave_*` table exists in this
 *     tree — `leave_type`, `leave_request`, `leave_balance` are phase 5's
 *     (`docs/phases/README.md:53`). The contract (`sync.ts:318-326`) is honoured in shape; the
 *     data arrives with its phase. Asserted so the day a table appears, whoever wires it has
 *     a red line to turn green.
 *   · `times_unknown` is `false` for every contract: no site profile in the fixtures marks
 *     totals-only (`0301:74` is the record's column; the site-level flag is `site_profile`'s
 *     and carried-forward 32 records that Cementra carries none).
 *
 * ## Pins, sourced
 *
 *   · `reason_codes` = every non-retired `reason_code` of the caller's legal entity, with
 *     `applies_to: [domain]` (`0004_audit.sql:22-34` has `domain`, `retired_at` and nothing
 *     else to narrow on; `sync.ts:298-303` says the tablet narrows by `applies_to`). Ruled.
 *   · `employees` is one row per PERSON in scope, `job_no` = `person.master_job_number`,
 *     `job_title_ar` = the contract's `job_title.name_ar` (`0102:100`, `0103:150`);
 *     `contracts` is one row per CONTRACT (`sync.ts:217-222`, «the row unit is a CONTRACT»).
 *   · `as_of` omitted = today in Asia/Amman (`sync.ts:196`); `covers_days` omitted = 1
 *     (`sync.ts:197`). `covers_to = as_of + covers_days − 1`, INCLUSIVE, the way
 *     `rosterDays(from, to)` reads its range (`roster-day.ts`, «inclusive of both ends»).
 *   · `roster_version_hash` is a function of the roster rows: the same scope cut twice yields
 *     the same hash under two different `reference_slice_id`s, and a scope with a different
 *     roster yields a different one (`0305:141-145`; `p3/sync.ts:462-467` seeds the same
 *     property for the fixture). Ruled: sha-256 over the canonical `roster_days`.
 *   · `422 ValidationFailed` — `validation.pipe.ts:33`; `covers_days` is `.min(1).max(31)`.
 */

const SHIFT_HOURS = 12
const SHIFT_SECONDS = SHIFT_HOURS * 3600
/** ISO weekday 5 = Friday; 2026-07-03 is a Friday. */
const REST_WEEKDAY = 5
const AS_OF = dateOf(JULY, 1)
const COVERS = 7
const WINDOW = [1, 2, 3, 4, 5, 6, 7].map((day) => dateOf(JULY, day))
const FRIDAY = dateOf(JULY, 3)
const RECORD_DAY = dateOf(JULY, 2)

type Cohort = {
  org: OrgFixture
  /** Two contracts in the open department on the 12-hour cover, one elsewhere on 8 h. */
  a: ContractFixture
  b: ContractFixture
  c: ContractFixture
  otherDepartmentId: string
  /** The 12 h cover A and B are on — its pattern is what a transition-day override names. */
  coverAB: RosterCoverFixture
}

/** Two persons in «التعبئة» on a 12 h cover with Fridays off, a third person in a second
 *  department of the same site on an 8 h cover — enough to tell «this department» from
 *  «the whole site», and a rest day from a work day. */
async function seedCohort(): Promise<Cohort> {
  const org = await seedOrgFixture()
  const otherDepartmentId = fixtureId('DEPT26X')
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, 'DEP-T26-X', 'الصيانة', $4::date, 'p3-t26')
     ON CONFLICT DO NOTHING`,
    [otherDepartmentId, org.legalEntityId, org.siteId, org.validFrom],
  )
  const a = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId: org.openDepartmentId, attendanceType: 'شفتات' })
  const b = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId: org.openDepartmentId, attendanceType: 'شهري' })
  const c = await seedContractFixture({ n: 3, siteId: org.siteId, departmentId: otherDepartmentId })
  const coverAB = await seedRosterCoverFixture({ contractIds: [a.id, b.id], period: JULY, hours: SHIFT_HOURS, restWeekdays: [REST_WEEKDAY] })
  await seedRosterCoverFixture({ contractIds: [c.id], period: JULY, hours: 8 })
  return { org, a, b, c, otherDepartmentId, coverAB }
}

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a registered route that throws is not this file\'s subject').not.toBe(500)
}

function sliceUrl(params: Record<string, string>): string {
  return `/api/sync/reference-data?${new URLSearchParams(params).toString()}`
}

/** Today in Asia/Amman, computed here with `Intl` and never with the api's own helper. */
function ammanToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

describe('GET /api/sync/reference-data — P3-T26 (PD-179, PD-300; sync.ts:182-380)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('cuts the department\'s slice for a 7-day window — `covers_days` as the STRING "7" (PD-300) — and roster_days is the walk: 12 h on work days, null on the Friday, record_id/version where a record exists', async () => {
    const { org, a, b } = await seedCohort()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: a.id,
      departmentId: org.openDepartmentId,
      entryDate: RECORD_DAY,
      deviceSeconds: SHIFT_SECONDS,
    })
    const { agent } = await app.asStaff()

    const response = await agent.get(
      sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: String(COVERS) }),
    )
    assertSanity(response, [200])
    const body = response.body as SyncReferenceSliceResponse

    expect(body).toMatchObject({
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      covers_from: WINDOW[0],
      covers_to: WINDOW[COVERS - 1],
    })
    expect(body.reference_slice_id).toEqual(expect.any(String))

    // Two contracts × seven days, every (contract, date) present — rest days included.
    expect(body.roster_days).toHaveLength(2 * COVERS)
    for (const contract of [a, b]) {
      const days = body.roster_days.filter((row) => row.employment_contract_id === contract.id)
      expect(days.map((row) => row.date).toSorted()).toEqual(WINDOW)
      for (const day of days) {
        expect(day.person_id).toBe(contract.personId)
        expect(day.pattern_code, `${day.date}: which pattern said so`).toEqual(expect.any(String))
        expect(day.pattern_name_ar, `${day.date}: which pattern said so`).toBe('تغطية 2026-07')
        if (day.date === FRIDAY) {
          expect(day.suggested_seconds, 'a rest day suggests NOTHING (§2.10)').toBeNull()
          expect(day.suggested_hours).toBeNull()
          // PD-673 R5 on the offline surface: the same rest day offers NO SEGMENTS, under the
          // offline field name. `null` and not `[]` — «the roster names no clocks» and «the
          // roster named zero clocks» are different answers, and a pre-filled empty editor is
          // how a rest day becomes a typed absence.
          expect(day.suggested_segments, 'a rest day offers no clocks to accept').toBeNull()
          // The SAME answer the online suggest gives: a Friday rest day is `جمعة`
          // (`grid-support.ts:169`'s `deriveDayKind`), never a second offline spelling (PD-308).
          expect(day.kind).toBe('جمعة')
        } else {
          expect(day.suggested_seconds).toEqual({ seconds: SHIFT_SECONDS })
          // `suggested_hours` is the grid's own string (`grid-support.ts`'s `hoursOf`, inv-09's
          // golden pins the unpadded «14») — one wire form per quantity (PD-308).
          expect(day.suggested_hours).toBe('12')
          // PD-673 R11: a work day ALSO names its clocks, because the offline capture is a
          // segment write and a supervisor with nothing but a total in front of them is
          // composing evidence out of a number. Asserted for SHAPE rather than for exact
          // clocks: the window itself is WS-A's to decide, and the next case pins that this
          // field and the online one are the SAME answer.
          expect(
            day.suggested_segments,
            'a work day names the clocks the roster proposes (WS-A, R5)',
          ).not.toBeNull()
          expect(day.suggested_segments).toHaveLength(1)
          // `in_at`/`out_at` ARE INSTANTS, NOT CLOCKS. `SuggestedSegment` carries the composed
          // instants (the same `in_at`/`out_at` a `punch_pair` will hold), so an offline editor
          // is handed exactly the values the write will store rather than a `HH:mm` it has to
          // re-interpret against an entry date it may not have. Asserted for shape, not for
          // particular clocks — the window itself is WS-A's to decide, and the next case pins
          // that this field and the online one are the SAME answer.
          expect(day.suggested_segments?.[0]).toMatchObject({
            in_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            out_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            crosses_midnight: expect.any(Boolean),
          })
          expect(day.kind).toBe('عمل')
          expect(day.source).toBe('segment')
        }
      }
    }
    // The record: id and version read back from the row, on exactly one (contract, date).
    const withRecord = body.roster_days.filter((row) => row.record_id !== null)
    expect(withRecord).toHaveLength(1)
    expect(withRecord[0]).toMatchObject({
      employment_contract_id: a.id,
      date: RECORD_DAY,
      record_id: record.id,
      version: record.version,
    })
    expect(record.version, 'sanity: an INSERT starts at 1 (0301 touch trigger)').toBe(1)
    for (const bare of body.roster_days.filter((row) => row.record_id === null)) {
      expect(bare.version, `${bare.employment_contract_id} ${bare.date}: null exactly when record_id is`).toBeNull()
    }

    // Employees: one per PERSON, contracts: one per CONTRACT, both only from this department.
    expect(body.employees.map((row) => row.person_id).toSorted()).toEqual([a.personId, b.personId].toSorted())
    expect(body.contracts.map((row) => row.employment_contract_id).toSorted()).toEqual([a.id, b.id].toSorted())
    const { rows: people } = await ownerPool().query<{ id: string; name_ar: string; master_job_number: string }>(
      'SELECT id, name_ar, master_job_number FROM person WHERE id = ANY($1)',
      [[a.personId, b.personId]],
    )
    for (const person of people) {
      const employee = body.employees.find((row) => row.person_id === person.id)
      expect(employee).toMatchObject({ name_ar: person.name_ar, job_no: person.master_job_number })
    }
    expect(body.employees.find((row) => row.person_id === a.personId)?.attendance_type).toBe('شفتات')
    expect(body.employees.find((row) => row.person_id === b.personId)?.attendance_type).toBe('شهري')
    const { rows: titles } = await ownerPool().query<{ contract_id: string; name_ar: string }>(
      `SELECT ec.id AS contract_id, jt.name_ar FROM employment_contract ec JOIN job_title jt ON jt.id = ec.job_title_id WHERE ec.id = ANY($1)`,
      [[a.id, b.id]],
    )
    for (const title of titles) {
      const contractRow = body.contracts.find((row) => row.employment_contract_id === title.contract_id)
      expect(contractRow).toMatchObject({
        site_id: org.siteId,
        department_id: org.openDepartmentId,
        department_name_ar: 'التعبئة',
        times_unknown: false,
      })
      expect(contractRow?.pattern_code).toEqual(expect.any(String))
      expect(contractRow?.pattern_name_ar).toBe('تغطية 2026-07')
      const employee = body.employees.find((row) => row.person_id === contractRow?.person_id)
      expect(employee?.job_title_ar).toBe(title.name_ar)
    }

    // INV-9, offline form.
    expect(body.counts).toEqual({
      employees: body.employees.length,
      contracts: body.contracts.length,
      roster_days: body.roster_days.length,
      reason_codes: body.reason_codes.length,
      leave_days: body.leave_days.length,
    })
    expect(body.counts.employees).toBe(2)
    expect(body.counts.contracts).toBe(2)
    expect(body.counts.roster_days).toBe(2 * COVERS)

    // Green-by-ruling, declared in the header: no leave table exists in phase 3.
    expect(body.leave_days).toEqual([])
  })

  it('persists the slice: a sync_reference_slice row under reference_slice_id with the window and employee_count, and a stored_object whose bytes are the five collections', async () => {
    const { org } = await seedCohort()
    const { agent } = await app.asStaff()

    const response = await agent.get(
      sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: String(COVERS) }),
    )
    assertSanity(response, [200])
    const body = response.body as SyncReferenceSliceResponse

    const { rows } = await ownerPool().query<{
      legal_entity_id: string
      site_id: string
      department_id: string | null
      generated_at: string
      payload_key: string | null
      roster_version_hash: string
      employee_count: number
      covers_from: string
      covers_to: string
    }>(
      `SELECT legal_entity_id, site_id, department_id, generated_at::text AS generated_at, payload_key,
              roster_version_hash, employee_count, covers_from::text AS covers_from, covers_to::text AS covers_to
         FROM sync_reference_slice WHERE id = $1`,
      [body.reference_slice_id],
    )
    expect(rows, 'the slice the tablet will name in every command is a ROW').toHaveLength(1)
    const row = rows[0]!
    expect(row).toMatchObject({
      legal_entity_id: org.legalEntityId,
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      roster_version_hash: body.roster_version_hash,
      employee_count: 2,
      covers_from: body.covers_from,
      covers_to: body.covers_to,
    })
    expect(new Date(row.generated_at).getTime()).toBe(new Date(body.generated_at).getTime())
    expect(row.payload_key, 'the bytes the tablet was handed are re-servable (sync.ts:96-100)').toEqual(expect.any(String))

    const { rows: objects } = await ownerPool().query<{ bucket: string; content_type: string; size_bytes: number }>(
      'SELECT bucket, content_type, size_bytes FROM stored_object WHERE key = $1',
      [row.payload_key],
    )
    expect(objects).toHaveLength(1)
    expect(objects[0]?.bucket, 'PD-306 pins the bucket').toBe('sync-slices')
    expect(objects[0]?.content_type).toBe('application/json')
    // BIGINT arrives as a STRING (`platform/db/pool.ts:29`'s INT8 parser; the same pin as
    // `authorisation-document-required.spec.ts:258-261`).
    expect(Number(objects[0]?.size_bytes)).toBeGreaterThan(0)
    // Read the bytes back through the platform's own store, not the volume path.
    const { createLocalVolumeObjectStore } = await import('../../../src/platform/object-store/index.js')
    const stored = await createLocalVolumeObjectStore().get(row.payload_key!)
    const payload = JSON.parse(new TextDecoder().decode(stored.bytes)) as Partial<SyncReferenceSliceResponse>
    expect(payload.roster_days).toEqual(body.roster_days)
    expect(payload.employees).toEqual(body.employees)
    expect(payload.contracts).toEqual(body.contracts)
    expect(payload.reason_codes).toEqual(body.reason_codes)
    expect(payload.leave_days).toEqual(body.leave_days)
  })

  it('roster_version_hash is a function of the roster: the same scope twice → same hash under two slice ids; a different roster → a different hash', async () => {
    const { org, a, coverAB } = await seedCohort()
    const { agent } = await app.asStaff()
    const department = sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: String(COVERS) })

    const first = await agent.get(department)
    const second = await agent.get(department)
    assertSanity(first, [200])
    assertSanity(second, [200])
    const one = first.body as SyncReferenceSliceResponse
    const two = second.body as SyncReferenceSliceResponse
    expect(one.roster_version_hash).toEqual(expect.any(String))
    expect(one.roster_version_hash.length).toBeGreaterThanOrEqual(32)
    // PD-673 R1: the rule's version LEADS the digest, so a stored value names the rule that
    // produced it. A bare 64-hex value is version 1 — the shape a tablet provisioned before the
    // segment model holds, and the one `rosterHashVersion` refuses to call current.
    //
    // The version is 3 as of WS-E6: R9's `contract_exempt` joined the canonical tuple, so a
    // policy that changed whether a man needs clocks invalidates a queued capture even when the
    // roster itself is untouched. Every slice stored under `v2` is now «must refresh» through
    // the unchanged `rosterHashVersion` → `sliceHashIsCurrent` path.
    expect(
      one.roster_version_hash,
      'PD-673 R1: the hash is `<version>:<sha-256>`, never a bare digest',
    ).toMatch(/^v3:[0-9a-f]{64}$/)
    expect(two.roster_version_hash).toBe(one.roster_version_hash)
    expect(two.reference_slice_id).not.toBe(one.reference_slice_id)

    // The whole site — a third contract on an 8 h cover — is a different roster.
    const site = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, covers_days: String(COVERS) }))
    assertSanity(site, [200])
    const whole = site.body as SyncReferenceSliceResponse
    expect(whole.roster_version_hash).not.toBe(one.roster_version_hash)

    // THE SAME COHORT with a CHANGED ROSTER — the leg a hash over the contract ids alone
    // cannot pass (review C). A transition-day override turns A's 2 July work day into a
    // rest day; the walk reads it FIRST (roster-day-grain.spec.ts), so the row and the hash
    // both move while the contract set does not.
    const flip = await seedFlipEventFixture({
      effectiveFrom: RECORD_DAY,
      scopeKind: 'contract',
      scopeRef: a.id,
      newPatternId: coverAB.patternId,
      affectedContractIds: [a.id],
    })
    await seedTransitionDayOverrideFixture({
      employmentContractId: a.id,
      date: RECORD_DAY,
      seconds: 0,
      dayKind: 'rest',
      incomingPatternId: coverAB.patternId,
      outgoingSeconds: 0,
      incomingSeconds: 0,
      flipEventId: flip.id,
    })
    const third = await agent.get(department)
    assertSanity(third, [200])
    const moved = third.body as SyncReferenceSliceResponse
    expect(moved.contracts.map((row) => row.employment_contract_id).toSorted()).toEqual(
      one.contracts.map((row) => row.employment_contract_id).toSorted(),
    )
    expect(moved.roster_version_hash).not.toBe(one.roster_version_hash)
    const overridden = moved.roster_days.find((row) => row.employment_contract_id === a.id && row.date === RECORD_DAY)
    expect(overridden).toMatchObject({ source: 'override', suggested_seconds: null })
  })

  it(
    'PD-673 R5/R11: `suggested_segments` is the SAME answer the online suggest gives, under the ' +
      'offline field name — one derivation, two surfaces',
    async () => {
      const { org, a, b } = await seedCohort()
      const { agent } = await app.asStaff()

      const slice = await agent.get(
        sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: String(COVERS) }),
      )
      assertSanity(slice, [200])
      const body = slice.body as SyncReferenceSliceResponse

      // THE OFFLINE NAME IS A RENAME, NOT A SECOND FIELD: `SuggestedFillRow.segments` online,
      // `SliceRosterDay.suggested_segments` here, one value. Asserted against the live online
      // route rather than against a literal clock pair, because the window is WS-A's to decide
      // and a test that retypes it would fail the day the roster's window moves — which is
      // exactly the drift a second implementation would cause.
      for (const date of WINDOW) {
        const online = await agent
          .post('/api/attendance/suggest')
          .query(suggestQuerySchema.parse({ department: org.openDepartmentId, date }))
        assertSanity(online, [200])
        const suggested = online.body as SuggestResponse
        const offlineRows = body.roster_days.filter((row) => row.date === date)
        expect(offlineRows, `both contracts, every date — ${date}`).toHaveLength(2)
        for (const contract of [a, b]) {
          const onlineRow = suggested.rows.find((row) => row.employment_contract_id === contract.id)
          expect(onlineRow, `the online route answered no row for ${contract.id} on ${date}`).toBeDefined()
          const offlineRow = offlineRows.find((row) => row.employment_contract_id === contract.id)
          expect(
            offlineRow?.suggested_segments,
            `${contract.id} ${date}: the slice carries the same segments the screen was shown`,
          ).toEqual(onlineRow?.segments)
        }
      }
    },
  )

  it('`department` omitted = the whole site (department_id null, three contracts, the 8 h contract suggesting 28 800 s)', async () => {
    const { org, a, b, c } = await seedCohort()
    const { agent } = await app.asStaff()

    // PD-309: a contract with NO department is EXCLUDED, deliberately — T-10 captures onto a
    // `daily_sheet` keyed (department, date), so there is no sheet for him to be signed on.
    // Seeded so the exclusion is a decision this file can see change, never an accident.
    const noDepartment = await seedContractFixture({ n: 4, siteId: org.siteId, departmentId: null })
    expect(noDepartment.departmentId, 'sanity: the fixture really put him at the site with no department').toBeNull()

    const response = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, covers_days: String(COVERS) }))
    assertSanity(response, [200])
    const body = response.body as SyncReferenceSliceResponse
    expect(body.department_id).toBeNull()
    expect(body.contracts.map((row) => row.employment_contract_id).toSorted()).toEqual([a.id, b.id, c.id].toSorted())
    expect(body.employees.map((row) => row.person_id)).not.toContain(noDepartment.personId)
    expect(body.counts.employees).toBe(3)
    expect(body.counts.roster_days).toBe(3 * COVERS)
    const cDays = body.roster_days.filter((row) => row.employment_contract_id === c.id)
    expect(cDays).toHaveLength(COVERS)
    for (const day of cDays) {
      expect(day.suggested_seconds, `${day.date}: an 8 h cover with no rest weekday`).toEqual({ seconds: 8 * 3600 })
      expect(day.suggested_hours).toBe('8')
    }
    expect(body.contracts.find((row) => row.employment_contract_id === c.id)?.department_name_ar).toBe('الصيانة')
  })

  it('carries the SERVER\'s age and window: staleness_window_days is legal_entity.sync_staleness_window_days read per request (PD-181), warning_at_days the contract\'s default, a fresh cut is seconds old and not stale', async () => {
    const { org } = await seedCohort()
    const { agent } = await app.asStaff()

    await withAttendanceSettings({ syncStalenessWindowDays: 3 }, async () => {
      const before = Date.now()
      const response = await agent.get(
        sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: String(COVERS) }),
      )
      const after = Date.now()
      assertSanity(response, [200])
      const body = response.body as SyncReferenceSliceResponse

      expect(body.staleness_window_days, 'the column, not DEFAULT_STALENESS_WINDOW_DAYS').toBe(3)
      expect(body.warning_at_days).toBe(DEFAULT_STALENESS_WARNING_DAYS)
      expect(body.stale).toBe(false)
      expect(body.age).toEqual({ seconds: expect.any(Number) })
      expect(Number.isInteger(body.age.seconds), 'integer seconds (INV-5)').toBe(true)
      expect(body.age.seconds).toBeGreaterThanOrEqual(0)
      expect(body.age.seconds).toBeLessThanOrEqual(5)
      expect(body.age_days).toBe(0)
      for (const instant of [body.server_time, body.generated_at]) {
        const at = new Date(instant).getTime()
        expect(at).toBeGreaterThanOrEqual(before - 5_000)
        expect(at).toBeLessThanOrEqual(after + 5_000)
      }
    })
  })

  it('the staleness arithmetic (sliceStaleness, the one function the route calls): «older than» the window, integer seconds, whole days — the route always cuts fresh, so the formula is proved directly', () => {
    const at = new Date('2026-07-01T00:00:00Z')
    const seconds = (n: number): Date => new Date(at.getTime() + n * 1000)
    const DAY = 86_400
    expect(sliceStaleness(at, at, 7)).toEqual({ age: { seconds: 0 }, age_days: 0, stale: false })
    expect(sliceStaleness(at, seconds(90.9), 7).age).toEqual({ seconds: 90 })
    // Exactly `window` days old is NOT stale (spec.md:417 «older than»; staleness.ts:19-21).
    expect(sliceStaleness(at, seconds(7 * DAY), 7)).toMatchObject({ age_days: 7, stale: false })
    expect(sliceStaleness(at, seconds(7 * DAY + DAY - 1), 7)).toMatchObject({ age_days: 7, stale: false })
    expect(sliceStaleness(at, seconds(8 * DAY), 7)).toMatchObject({ age_days: 8, stale: true })
    expect(sliceStaleness(at, seconds(3 * DAY + 1), 3)).toMatchObject({ age_days: 3, stale: false })
    expect(sliceStaleness(at, seconds(4 * DAY), 3)).toMatchObject({ age_days: 4, stale: true })
    // A clock behind the row's own `generated_at` reads as zero, never negative.
    expect(sliceStaleness(at, seconds(-30), 7)).toEqual({ age: { seconds: 0 }, age_days: 0, stale: false })
  })

  it('`as_of` omitted = today in Asia/Amman and `covers_days` omitted = 1: a one-day window on today (sync.ts:196-197)', async () => {
    const { org } = await seedCohort()
    const { agent } = await app.asStaff()
    const today = ammanToday()

    const response = await agent.get(sliceUrl({ site: org.siteId, department: org.openDepartmentId }))
    assertSanity(response, [200])
    const body = response.body as SyncReferenceSliceResponse
    expect(body.covers_from).toBe(today)
    expect(body.covers_to).toBe(today)
    // Today is outside the July cover: the walk answers `source: 'none'` for both contracts
    // (0299 expands the full month), and the slice KEEPS those rows exactly as the online
    // suggest does — a man whose day the roster does not cover is on the sheet with no
    // suggestion (`خارج الروستر`), never absent from it (PD-308; «degrade, never refuse»).
    expect(body.roster_days).toHaveLength(2)
    for (const row of body.roster_days) {
      expect(row).toMatchObject({ date: today, source: 'none', kind: 'خارج الروستر', suggested_seconds: null, suggested_hours: null, pattern_code: null })
    }
    expect(body.counts.roster_days).toBe(2)
    expect(body.counts.contracts).toBe(2)
  })

  it('reason_codes are every non-retired reason code of THIS entity with applies_to = [domain]; a retired one and another entity\'s are absent', async () => {
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const { org } = await seedCohort()
      const live = await seedReasonCode({ domain: 'attendance', code: 'T26-LIVE' })
      const retired = await seedReasonCode({ domain: 'attendance_correction', code: 'T26-RETIRED' })
      await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retired])
      // The other entity's reason code — the scope predicate's own falsifier (review C): an
      // unscoped `WHERE retired_at IS NULL` would ship it onto the tablet.
      const foreign = fixtureId('RSNT26FOREIGN')
      await ownerPool().query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar) VALUES ($1, $2, 'attendance', 'T26-FOREIGN', 'سبب الكيان الآخر')
         ON CONFLICT DO NOTHING`,
        [foreign, second.id],
      )
      const { agent } = await app.asStaff()

      const response = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, covers_days: '1' }))
      assertSanity(response, [200])
      const body = response.body as SyncReferenceSliceResponse
      const ids = body.reason_codes.map((row) => row.id)
      expect(ids).toContain(live)
      expect(ids).not.toContain(retired)
      expect(ids).not.toContain(foreign)
      expect(body.counts.reason_codes).toBeGreaterThanOrEqual(1)
      expect(body.reason_codes.find((row) => row.id === live)).toMatchObject({
        code: 'T26-LIVE',
        name_ar: expect.any(String),
        applies_to: ['attendance'],
      })
      expect(body.counts.reason_codes).toBe(body.reason_codes.length)
    } finally {
      await second?.cleanup()
    }
  })

  it('refuses a bad window with 422 ValidationFailed: covers_days 0, covers_days 32, no site, an unknown key (strictObject, sync.ts:191)', async () => {
    const { org } = await seedCohort()
    const { agent } = await app.asStaff()
    const bad: ReadonlyArray<Record<string, string>> = [
      { site: org.siteId, covers_days: '0' },
      { site: org.siteId, covers_days: '32' },
      { covers_days: '7' },
      { site: org.siteId, unknown: '1' },
      // Regex-valid, calendar-impossible: a bare `^\\d{4}-\\d{2}-\\d{2}$` let these reach the
      // date arithmetic as a 500 (review C); the shared `dateString` refuses them now.
      { site: org.siteId, as_of: '2026-13-45' },
      { site: org.siteId, as_of: '2026-02-30' },
    ]
    for (const params of bad) {
      const response = await agent.get(sliceUrl(params))
      assertSanity(response, [422])
      expect((response.body as ErrorEnvelope).code, JSON.stringify(params)).toBe('ValidationFailed')
    }
  })

  it('a site nobody has, or one in ANOTHER legal entity, is 404 in the envelope — never 403, never a slice row (tenancy probe, ORCHESTRATION §2.5 A)', async () => {
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const { org } = await seedCohort()
      const url = sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: '7' })

      // POSITIVE CONTROL FIRST: the owning entity cuts the slice.
      const own = await app.asStaff()
      const control = await own.agent.get(url)
      assertSanity(control, [200])

      const foreign = await app.asStaffOf(second.id)
      const probe = await foreign.agent.get(url)
      expect(probe.status, probe.text).toBe(404)
      expect((probe.body as ErrorEnvelope).code).toBe('NotFoundException')
      // WITHOUT a department — so the SITE predicate answers, not the department's (review C:
      // an unscoped site read stayed green behind the scoped department read, and wrote a row).
      const siteOnly = await foreign.agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, covers_days: '1' }))
      expect(siteOnly.status, siteOnly.text).toBe(404)
      expect((siteOnly.body as ErrorEnvelope).code).toBe('NotFoundException')

      const unknown = await own.agent.get(sliceUrl({ site: 'SITE-T26-NOBODY', covers_days: '7' }))
      expect(unknown.status, unknown.text).toBe(404)

      // A department of ANOTHER SITE in the same entity is 404 too (PD-305), and writes nothing.
      const elsewhere = await seedOrgFixture({ n: 2 })
      expect(elsewhere.siteId, 'sanity: a second site').not.toBe(org.siteId)
      const crossSite = await own.agent.get(
        sliceUrl({ site: org.siteId, department: elsewhere.openDepartmentId, as_of: AS_OF, covers_days: '1' }),
      )
      expect(crossSite.status, crossSite.text).toBe(404)

      // Exactly ONE slice row was written for this site — the control's. Neither refusal wrote one.
      const { rows } = await ownerPool().query<{ count: string }>(
        'SELECT count(*)::text AS count FROM sync_reference_slice WHERE site_id = $1',
        [org.siteId],
      )
      expect(rows[0]?.count).toBe('1')
    } finally {
      await second?.cleanup()
    }
  })

  it('is behind attendance.attendance_record.manage OR attendance.sync_status.read (T-10 and T-11, screens.ts:110-111): either alone is 200, neither is 403', async () => {
    const { org } = await seedCohort()
    const url = sliceUrl({ site: org.siteId, as_of: AS_OF, covers_days: '1' })

    const t10 = await app.asStaffWith(['attendance.attendance_record.manage'])
    const asT10 = await t10.agent.get(url)
    expect(asT10.status, asT10.text).toBe(200)

    const t11 = await app.asStaffWith(['attendance.sync_status.read'])
    const asT11 = await t11.agent.get(url)
    expect(asT11.status, asT11.text).toBe(200)

    const neither = await app.asStaffWith(['attendance.queue.manage'])
    const denied = await neither.agent.get(url)
    expect(denied.status, denied.text).toBe(403)
  })
})
