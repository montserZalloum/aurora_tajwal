import type {
  DailySheetPrintRow,
  DailySheetPrintView,
  ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  seedDailySheetFixture,
} from '../../fixtures/p3/attendance-records.js'
import { seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T27 — `GET /api/daily-sheets/{id}/print` (T-9's print-ready view; spec §4:468, §5:485;
 * `sync.ts:815-931` — `DailySheetPrintRow`, `DailySheetSignature`, `DailySheetPrintView` — and
 * `grid.ts:270-301` `GridTotals` are the contract, «take the shape from the Zod schema / the
 * type, never from §4's prose», PD-159). The orchestrator's falsifier, written FIRST (PD-179;
 * the P3-T27 row in `tasks.md`: «the orchestrator writes it FIRST»). Rulings: PD-322 (the
 * guard), PD-325 (the view).
 *
 * ## Where the red comes from
 *
 * `sync.module.ts` registers `SyncController` ONLY, and its header says in words that «`GET
 * /daily-sheets`, `/{id}/print` and `POST /{id}/sign` still do NOT (PD-179)» exist;
 * `createDailySheetService()` throws `owedBy('DailySheetService', 'P3-T26/T27')`
 * (`sync.factories.ts`). Every request below answers Nest's router-miss 404 in the real
 * envelope today (`Cannot GET /api/daily-sheets/…/print`); every assertion states the FUTURE
 * 200/403/404.
 *
 * ## What this file is really guarding
 *
 *   1. **The sheet's rows are THE GRID's rows for one day** (PD-325): the department's
 *      contracts effective on `sheet_date` (`grid.service.ts:159-162` — `effective_from <= d
 *      AND (effective_to IS NULL OR effective_to > d)`), ordered `person.name_ar,
 *      employment_contract_id` (`grid.service.ts:169`), one row per CONTRACT (`sync.ts:781`).
 *      The fixture gives the persons names whose order is the REVERSE of their contract ids'
 *      (`ابراهيم` is contract 3, `ياسر` is contracts 1 and 2 — code-point order under
 *      `en_US.utf8`, no hamza forms so the collation cannot surprise), so an implementation
 *      ordering by contract id, person id or job number fails by name; and it seeds a contract
 *      whose `effective_to` precedes the day, which must not print.
 *   2. **The four facts per row are the grid's** — `kind` from `deriveDayKind` over ONE
 *      `rosterDays()` walk (`grid-support.ts:139-171`: a Friday rest day is `جمعة`, an
 *      uncovered day or an out-of-roster record is `خارج الروستر`, and NOTHING derives `غياب`),
 *      `hours` = `hoursOf(payable_seconds)` or `null` with no record (INV-7 — `grid-support.ts:
 *      93-105`: `Hours → decimal hours → 1 dp, ROUND_HALF_UP → toString()`, which renders
 *      28 800 s as `'8'` UNPADDED, 43 200 as `'12'`, 14 400 as `'4'` and 0 as `'0'` — the
 *      Decimal `toString()` drops a trailing `.0`; inv-09's golden pins `'14'` the same way),
 *      `adjusted` = any adjustment of kind ≠ `grace` (`grid.service.ts:374-391, :529`),
 *      `crosses_midnight` = `toBusinessDate(out) !== entry_date` (`grid.service.ts:483`),
 *      `in_at`/`out_at` = the Amman wall clock of `manual_*_at`, else the day's pairs
 *      (`grid.service.ts:340-346`), `null` on `times_unknown` and with no record.
 *   3. **The footer is `GridTotals` plus three counts** (PD-325; `sync.ts:918-929`): `actual`
 *      = `hoursOf(Σ payable)`; `matloub` = `hoursOf(Σ required_seconds)` over rows whose roster
 *      covers the day (`grid.service.ts:534-538`; a covered REST day contributes 0 and still
 *      counts as covered); the five phase-4 fields `null` — never 0; `headcount_present` is per
 *      MAN, not per contract (`grid.service.ts:275`; `t09.spec.tsx:571-579`), and a recorded
 *      zero is not present; `absent_count` = rows on a `work` roster day with NO record (the
 *      sheet's own end-of-shift reading, PD-325 — the grid's `kind` on such a row stays `عمل`);
 *      `exception_count` = the grid's `hasException` (out_of_roster OR adjusted).
 *   4. **Both signature blocks, always** (`sync.ts:899-903`): the supervisor's from
 *      `daily_sheet.supervisor_signed_*` with `signed_by_name_ar` = `user_account.display_name`
 *      (0005_iam.sql:26; `seedUser` writes the login as the display name), the client's
 *      PENDING (`signed_at: null`) — on an `open` sheet both are pending.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A): a by-id read — a session in a SECOND legal entity
 *      naming entity 1's sheet gets 404 in the envelope, never 403 (PD-164), never the view.
 *   6. **The guard is the two-code form** (PD-322; `permission.guard.ts:49-56`):
 *      `attendance.attendance_record.manage` (T-2/T-3/T-10, `screens.ts:102`) OR
 *      `attendance.signed_sheet.read` (T-9, `screens.ts:109`; `matrix.ts:1329`).
 *
 * ## The world, and the goldens derived by hand from it (never from the SUT)
 *
 * One department (`seedOrgFixture`'s «التعبئة»), one FRIDAY — `2026-07-17` (1 Jul 2026 is a
 * Wednesday, so the 17th is a Friday — `isFriday`'s UTC-midnight reading, `grid-support.ts:
 * 132-134`). Seven contracts, period `2026-07`:
 *
 * | # | person (name_ar) | cover                    | record on the day                                   | expected row |
 * |---|------------------|--------------------------|-----------------------------------------------------|--------------|
 * | 1 | ياسر (n=1)       | 8 h, no rest             | manual 07:00→15:00, payable 28 800, يدوي, + GRACE adj | عمل · '8' · 07:00–15:00 · adjusted FALSE |
 * | 2 | ياسر (SAME man, title JT-02) | 8 h, no rest | manual 18:00→06:00 (+1), payable 43 200, يدوي        | عمل · '12' · crosses_midnight TRUE · out_at '06:00' |
 * | 3 | ابراهيم (n=3)    | 8 h, no rest             | none                                                | عمل · null · ABSENT |
 * | 4 | خالد (n=4)       | NONE                     | manual 08:00→12:00, payable 14 400, يدوي, out_of_roster (accepted), + DISCRETION adj with a note | خارج الروستر · '4' · adjusted TRUE · note |
 * | 5 | باسم (n=5)       | 8 h, rest weekday 5      | none                                                | جمعة · null · NOT absent |
 * | 6 | سامي (n=6)       | 8 h, no rest             | payable 0, times_unknown, آلي, stale_reference TRUE  | عمل · '0' · times null · not present |
 * | 7 | زيد (n=7)        | —, effective_to 2026-07-10 | —                                                 | NOT A ROW |
 *
 * Order by `name_ar, employment_contract_id`: ابراهيم(3) · باسم(5) · خالد(4) · سامي(6) ·
 * ياسر(1) · ياسر(2). `total_row_count` 6. `actual` = hoursOf(28 800 + 43 200 + 14 400 + 0 =
 * 86 400) = `'24'`. `matloub` = hoursOf(4 × 28 800 (rows 1, 2, 3, 6 — `weekdayMonth` gives a
 * work day `hours * 3600`, `p2/index.ts:768`, and `RosterDay.required_seconds` is that with no
 * public holiday and no special period, `roster-day.ts:47-48`) + 0 (row 5, a covered rest day)
 * = 115 200) = `'32'`; row 4 has no assignment and contributes nothing. `headcount_present` 2
 * (rows 1+2 are ONE person; row 4; row 6's zero is not present; per `grid.service.ts:275`).
 * `absent_count` 1 (row 3 only — row 5 is rest). `exception_count` 1 (row 4: out_of_roster
 * and adjusted, counted once). `job_no` = `person.master_job_number` = `90000 + n`
 * (`p1/index.ts:733-734`); `job_title_ar` = `'فني'` (the lookups fixture's JT-01) on every row but
 * row 2, which is `'ميكانيكي'` (JT-02 — the same man's second contract must differ in title,
 * `employment_contract_no_same_post_overlap`, 0103:178-184).
 *
 * ## The SECOND world (added after review — the survivors a first green implementation left)
 *
 * The first world let seven mutants live (review C ran them): `||` → `&&` on the exception
 * rule (its one exception is out-of-roster AND adjusted); `matloub`'s `null` branch (every
 * row is covered); the adjustment order (one non-grace adjustment per record); the pairs
 * LATERAL (every timed row has `manual_*`); a hardcoded `signed_by_title_ar: null`; and
 * `crosses_midnight` gated on `times_unknown` (the grid gates only the two CLOCKS —
 * `grid.service.ts:482-483` reads `manual_out_at ?? pair_out_at` regardless). A second
 * department, same Friday, its own org (`seedOrgFixture({ n: 2 })`), five contracts:
 *
 * | # | person   | cover | record                                                             | expected row |
 * |---|----------|-------|--------------------------------------------------------------------|--------------|
 * | W1| أحمد (11)| 8 h   | `times_unknown`, payable 28 800, آلي, AND a pair 20:00→04:00 (+1)   | عمل · '8' · clocks NULL · crosses_midnight TRUE |
 * | W2| بلال (12)| 8 h   | no manual times, payable 28 800, آلي; TWO pairs 06:00→10:00, 11:00→14:00 | عمل · '8' · in '06:00' (MIN) · out '14:00' (MAX) |
 * | W3| جمال (13)| NONE  | manual 09:00→13:00, payable 14 400, out_of_roster, NO adjustment    | خارج الروستر · '4' · adjusted FALSE · exception |
 * | W4| دانا (14)| 8 h   | manual 07:00→15:00, payable 28 800; TWO `correction` adjustments: `at` 16:00 seq 5 «أول», `at` 17:00 seq 1 «ثانٍ» | عمل · '8' · adjusted TRUE · note «ثانٍ» (at DESC wins over seq) · exception |
 * | W5| هادي (15)| 8 h   | none                                                               | عمل · null · ABSENT |
 *
 * `total_row_count` 5; `actual` = hoursOf(28 800 × 3 + 14 400 = 100 800) = `'28'`; `matloub`
 * = hoursOf(4 × 28 800) = `'32'` (W3 uncovered); `headcount_present` 4 (W1–W4 — W1's
 * recorded 28 800 with no clocks is present); `absent_count` 1 (W5); `exception_count` 2 (W3
 * out-of-roster ONLY, W4 adjusted ONLY — an implementation counting the conjunction answers
 * 0). The sheet is `supervisor_signed` and `supervisor_signed_title_ar` is set by a raw
 * UPDATE (no fixture option — a SUBJECT column, 0305:48), pinned on the block. A third,
 * one-contract world with NO cover pins `matloub: null` («null when none», PD-325).
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `404` on unknown/foreign id through the module's
 *     `notFoundOn404` (`sync-support.ts:57-62`, the «… does not exist» text — `tenancy-probe.
 *     spec.ts:112-130`'s shape). `403` from `PermissionGuard` for a session holding neither code.
 *   · Instants are ISO-8601 with an offset (`instantString`, `enums.ts:485-490`; PD-321 §2 —
 *     `Date → toISOString()`, never `timestamptz::text`), compared by instant AND pinned by regex.
 *   · `template: null` — no `daily_sheet_template` table exists in any phase (carried-forward
 *     39; `sync.ts:165-167`). `client`/`site`/`department` `{id, name_ar}` — `site.client_id`
 *     (0101_org.sql:108).
 *   · `DailySheetRow`'s FIFTEEN keys (`sync.ts:159-176`) — `supervisor_signed_title_ar` and
 *     `client_signed_title_ar` (0305:49-50) are NOT on the row; they surface only inside the
 *     signature blocks as `signed_by_title_ar`.
 *
 * ## Boundary (PD-152)
 *
 * `daily-sheet-list.spec.ts` owns the list and its materialising read; `daily-sheet-sign.
 * spec.ts` owns the signature online and offline. This file owns the PRINT and nothing else.
 *
 * ## WS-E3 — `segments` and `contract_exempt` are ADDITIVE, and THIS file's rows say `[]`/`false`
 *
 * PD-673 R1 and R9 added two fields to `DailySheetPrintRow` (T-9's segment lines and the
 * §12.0 exemption). Every row expectation below therefore carries them — and on THIS file's
 * worlds they are `[]` and `false` on every row, for two reasons that are facts about the
 * fixtures rather than a lazy stub:
 *
 *   · No row here seeds a `punch_pair` except W1/W2 of the SECOND world, and that world's
 *     assertions are `toMatchObject` — so the segments those pairs produce are not asserted
 *     here. `gates/inout/print-row-segments.spec.ts` owns them, with a world that seeds pairs
 *     on purpose and pins the ORDER and the `HH:mm` composition.
 *   · No person in this file's worlds is flagged exempt, so §12.0 answers `false` everywhere —
 *     the exempt arm needs the person flag AND the dated `fingerprint_exempt_policy` (see
 *     `gates/inout/exempt.spec.ts`'s `EXEMPT_RULES`), and seeding them here would change what
 *     these rows are about.
 *
 * `ROW_KEYS` still pins the EXACT key set, so a future field added to the row without a
 * decision here fails this file rather than passing silently.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so `seedWorld()` runs inside every test that reads rows, and no
 * session is minted in `beforeAll`.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

/** `instantString`'s own regex (`enums.ts:488`). */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

const PERIOD = '2026-07'
/** A Friday (see the header). */
const SHEET_DATE = '2026-07-17'
const NEXT_DAY = '2026-07-18'
const SUPERVISOR_SIGNED_AT = '2026-07-17T18:30:00+03:00'
const DISCRETION_NOTE = 'تسوية تقديرية — تُطبع على الكشف'

/** `2026-07-17` + `07:00` → the Asia/Amman instant (+03:00, no DST — `corpus/index.ts:270`). */
function amman(date: string, time: string): string {
  return `${date}T${time}:00+03:00`
}

const PERSONS = {
  yaser: { n: 1, nameAr: 'ياسر' },
  ibrahim: { n: 3, nameAr: 'ابراهيم' },
  khaled: { n: 4, nameAr: 'خالد' },
  basem: { n: 5, nameAr: 'باسم' },
  sami: { n: 6, nameAr: 'سامي' },
  zaid: { n: 7, nameAr: 'زيد' },
} as const

type World = {
  sheetId: string
  departmentId: string
  siteId: string
  clientId: string
  names: { client: string; site: string; department: string }
  signerId: string
  contracts: Record<'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7', { id: string; personId: string }>
  records: { r1: string; r2: string; r4: string; r6: string }
}

async function nameOf(table: 'client' | 'site' | 'department', id: string): Promise<string> {
  const { rows } = await ownerPool().query<{ name_ar: string }>(`SELECT name_ar FROM ${table} WHERE id = $1`, [id])
  const name = rows[0]?.name_ar
  if (!name) throw new Error(`seedWorld: no ${table} ${id}`)
  return name
}

async function seedWorld(options: { sheetStatus?: 'open' | 'supervisor_signed' } = {}): Promise<World> {
  const org = await seedOrgFixture()
  const siteId = org.siteId
  const departmentId = org.openDepartmentId

  const person = async (key: keyof typeof PERSONS) =>
    seedPersonFixture({ n: PERSONS[key].n, nameAr: PERSONS[key].nameAr })
  const yaser = await person('yaser')
  const ibrahim = await person('ibrahim')
  const khaled = await person('khaled')
  const basem = await person('basem')
  const sami = await person('sami')
  const zaid = await person('zaid')

  const contract = async (
    n: number,
    personId: string,
    effectiveTo: string | null = null,
    jobTitleId?: string,
  ) => {
    const row = await seedContractFixture({ n, personId, siteId, departmentId, effectiveTo, jobTitleId })
    return { id: row.id, personId: row.personId }
  }
  const c1 = await contract(1, yaser.id)
  // The SAME man's second contract: `employment_contract_no_same_post_overlap` (0103:178-184)
  // excludes two live contracts on one (person, site, department, job title), so this one is
  // the lookups fixture's second title (`JT-02`, «ميكانيكي», p1/index.ts:572) — «same site,
  // different title» is exactly the legal case the constraint's own comment names.
  const c2 = await contract(2, yaser.id, null, fixtureId('JBTT', 2))
  const c3 = await contract(3, ibrahim.id)
  const c4 = await contract(4, khaled.id)
  const c5 = await contract(5, basem.id)
  const c6 = await contract(6, sami.id)
  // Effective 2026-01-01 → 2026-07-10 (half-open): NOT effective on the 17th, so not a row.
  const c7 = await contract(7, zaid.id, '2026-07-10')

  // Row 4 (خالد) gets NO cover on purpose — `خارج الروستر` and `out_of_roster` (PD-137).
  await seedRosterCoverFixture({ contractIds: [c1.id, c2.id, c3.id, c6.id], period: PERIOD, hours: 8 })
  await seedRosterCoverFixture({ contractIds: [c5.id], period: PERIOD, hours: 8, restWeekdays: [5] })

  const r1 = await seedAttendanceRecordFixture({
    employmentContractId: c1.id,
    departmentId,
    entryDate: SHEET_DATE,
    deviceSeconds: 28_800,
    payableSeconds: 28_800,
    sourceFlag: 'يدوي',
    manualInAt: amman(SHEET_DATE, '07:00'),
    manualOutAt: amman(SHEET_DATE, '15:00'),
  })
  if (r1.outOfRoster) throw new Error('seedWorld: row 1 came back out of roster — the cover did not apply (PD-137)')
  // GRACE adds no hours and must NOT mark the row (`grid.service.ts:379`, §2.8).
  await seedAttendanceAdjustmentFixture({ attendanceRecordId: r1.id, kind: 'grace', fromSeconds: 28_800, toSeconds: 28_800 })

  const r2 = await seedAttendanceRecordFixture({
    employmentContractId: c2.id,
    departmentId,
    entryDate: SHEET_DATE,
    deviceSeconds: 43_200,
    payableSeconds: 43_200,
    sourceFlag: 'يدوي',
    manualInAt: amman(SHEET_DATE, '18:00'),
    manualOutAt: amman(NEXT_DAY, '06:00'),
  })
  if (r2.outOfRoster) throw new Error('seedWorld: row 2 came back out of roster — the cover did not apply (PD-137)')

  const r4 = await seedAttendanceRecordFixture({
    employmentContractId: c4.id,
    departmentId,
    entryDate: SHEET_DATE,
    deviceSeconds: 14_400,
    payableSeconds: 14_400,
    sourceFlag: 'يدوي',
    manualInAt: amman(SHEET_DATE, '08:00'),
    manualOutAt: amman(SHEET_DATE, '12:00'),
    acceptOutOfRoster: true,
  })
  if (!r4.outOfRoster) throw new Error('seedWorld: row 4 was rostered — the negative control for خارج الروستر is unreachable')
  await seedAttendanceAdjustmentFixture({
    attendanceRecordId: r4.id,
    kind: 'discretion',
    fromSeconds: 10_800,
    toSeconds: 14_400,
    note: DISCRETION_NOTE,
  })

  // PD-673 R10: this row used to be a TYPED ZERO (`deviceSeconds: 0`, `payableSeconds: 0`,
  // `timesUnknown: true`) whose only job was to carry `stale_reference = true` into the print
  // view. R10 retires that state — a day with no hours is a day state, not a record — and
  // `attendance_record_refuses_times_unknown` refuses the row outright once WS-F's cut-over
  // date is set. So the SUBJECT of this row is preserved (a stale-reference day IS printable,
  // and it is the one the reader must not silently drop) by giving it real attendance: a
  // one-hour machine day. The stale flag is then set on a row that could exist post-cut-over,
  // which is what the case is actually about.
  const r6 = await seedAttendanceRecordFixture({
    employmentContractId: c6.id,
    departmentId,
    entryDate: SHEET_DATE,
    deviceSeconds: 3_600,
    payableSeconds: 3_600,
  })
  if (r6.outOfRoster) throw new Error('seedWorld: row 6 came back out of roster — the cover did not apply (PD-137)')
  // A SUBJECT column the fixture takes no option for (`stale_reference`, 0301:83).
  await ownerPool().query('UPDATE attendance_record SET stale_reference = true WHERE id = $1', [r6.id])

  const signer = await seedUser({ login: 't27-print-signer' })
  const sheetStatus = options.sheetStatus ?? 'supervisor_signed'
  const sheet = await seedDailySheetFixture({
    departmentId,
    siteId,
    sheetDate: SHEET_DATE,
    status: sheetStatus,
    ...(sheetStatus === 'supervisor_signed'
      ? { supervisorSignedBy: signer.id, supervisorSignedAt: SUPERVISOR_SIGNED_AT }
      : {}),
  })

  return {
    sheetId: sheet.id,
    departmentId,
    siteId,
    clientId: org.clientId,
    names: {
      client: await nameOf('client', org.clientId),
      site: await nameOf('site', siteId),
      department: await nameOf('department', departmentId),
    },
    signerId: signer.id,
    contracts: { c1, c2, c3, c4, c5, c6, c7 },
    records: { r1: r1.id, r2: r2.id, r4: r4.id, r6: r6.id },
  }
}

/** The five phase-4 fields — `null` until it lands, never 0 (`sync.ts:825-826`, `grid.ts:291-300`). */
const PHASE_4_NULLS = { basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null } as const

function blankRow(
  world: World,
  contract: 'c3' | 'c5',
  nameAr: string,
  jobNo: string,
  kind: DailySheetPrintRow['kind'],
): DailySheetPrintRow {
  return {
    employment_contract_id: world.contracts[contract].id,
    person_id: world.contracts[contract].personId,
    job_no: jobNo,
    name_ar: nameAr,
    job_title_ar: 'فني',
    kind,
    hours: null,
    ...PHASE_4_NULLS,
    in_at: null,
    out_at: null,
    crosses_midnight: false,
    // PD-673 R1: no `punch_pair` is seeded for this row, so there is no segment to print.
    segments: [],
    // PD-673 R9: no person in this world is flagged exempt, so §12.0 answers false on every row.
    contract_exempt: false,
    source: null,
    adjusted: false,
    out_of_roster: false,
    stale_reference: false,
    note: null,
    record_id: null,
  }
}

/** The six rows, in the PD-325 order, derived by hand (see the header's table). */
function expectedRows(world: World): DailySheetPrintRow[] {
  const { contracts, records } = world
  return [
    blankRow(world, 'c3', 'ابراهيم', '90003', 'عمل'),
    blankRow(world, 'c5', 'باسم', '90005', 'جمعة'),
    {
      employment_contract_id: contracts.c4.id,
      person_id: contracts.c4.personId,
      job_no: '90004',
      name_ar: 'خالد',
      job_title_ar: 'فني',
      kind: 'خارج الروستر',
      hours: '4',
      ...PHASE_4_NULLS,
      in_at: '08:00',
      out_at: '12:00',
      crosses_midnight: false,
      // PD-673 R1 + PD-108: a from-to entry IS a segment, so this row now carries the one
      // `supervisor_typed` pair standing behind its `manual_*_at`. The printed row shows the
      // segment set, not «no pair was seeded» — R1 made the pair the unit of attendance.
      segments: [{ in_at: '08:00', out_at: '12:00', origin: 'supervisor_typed', crosses_midnight: false }],
      // PD-673 R9 — nobody in this world is flagged exempt (§12.0 answers false).
      contract_exempt: false,
      source: 'يدوي',
      adjusted: true,
      out_of_roster: true,
      stale_reference: false,
      note: DISCRETION_NOTE,
      record_id: records.r4,
    },
    {
      employment_contract_id: contracts.c6.id,
      person_id: contracts.c6.personId,
      job_no: '90006',
      name_ar: 'سامي',
      job_title_ar: 'فني',
      kind: 'عمل',
      hours: '1',
      ...PHASE_4_NULLS,
      in_at: '19:00',
      out_at: '20:00',
      crosses_midnight: false,
      // PD-673 R1/R10: the machine day behind this row is ONE `device` segment, derived on
      // the fixture's fixed 20:00 window. It is no longer the typed zero this row used to be.
      segments: [{ in_at: '19:00', out_at: '20:00', origin: 'device', crosses_midnight: false }],
      // PD-673 R9 — nobody in this world is flagged exempt (§12.0 answers false).
      contract_exempt: false,
      source: 'آلي',
      adjusted: false,
      out_of_roster: false,
      stale_reference: true,
      note: null,
      record_id: records.r6,
    },
    {
      employment_contract_id: contracts.c1.id,
      person_id: contracts.c1.personId,
      job_no: '90001',
      name_ar: 'ياسر',
      job_title_ar: 'فني',
      kind: 'عمل',
      hours: '8',
      ...PHASE_4_NULLS,
      in_at: '07:00',
      out_at: '15:00',
      crosses_midnight: false,
      // PD-673 R1 + PD-108: the from-to entry behind this row is one typed segment.
      segments: [{ in_at: '07:00', out_at: '15:00', origin: 'supervisor_typed', crosses_midnight: false }],
      // PD-673 R9 — nobody in this world is flagged exempt (§12.0 answers false).
      contract_exempt: false,
      source: 'يدوي',
      adjusted: false,
      out_of_roster: false,
      stale_reference: false,
      note: null,
      record_id: records.r1,
    },
    {
      employment_contract_id: contracts.c2.id,
      person_id: contracts.c2.personId,
      job_no: '90001',
      name_ar: 'ياسر',
      job_title_ar: 'ميكانيكي',
      kind: 'عمل',
      hours: '12',
      ...PHASE_4_NULLS,
      in_at: '18:00',
      out_at: '06:00',
      crosses_midnight: true,
      // PD-673 R1 + PD-108: the night shift is one typed segment whose OUT lands next day —
      // the crossing is carried by the instants, never re-decided from the clocks (§10).
      segments: [{ in_at: '18:00', out_at: '06:00', origin: 'supervisor_typed', crosses_midnight: true }],
      // PD-673 R9 — nobody in this world is flagged exempt (§12.0 answers false).
      contract_exempt: false,
      source: 'يدوي',
      adjusted: false,
      out_of_roster: false,
      stale_reference: false,
      note: null,
      record_id: records.r2,
    },
  ]
}

const VIEW_KEYS = [
  'client',
  'department',
  'generated_at',
  'rows',
  'sheet',
  'signatures',
  'site',
  'template',
  'total_row_count',
  'totals',
  'trace_id',
] as const

const ROW_KEYS = [
  'adjusted',
  'basic',
  'contract_exempt',
  'crosses_midnight',
  'employment_contract_id',
  'holiday',
  'hours',
  'in_at',
  'job_no',
  'job_title_ar',
  'kind',
  'name_ar',
  'note',
  'ot_authorised',
  'ot_unauthorised',
  'out_at',
  'out_of_roster',
  'person_id',
  'record_id',
  'rest',
  'segments',
  'source',
  'stale_reference',
] as const

const TOTALS_KEYS = [
  'absent_count',
  'actual',
  'basic',
  'exception_count',
  'headcount_present',
  'holiday',
  'matloub',
  'ot_authorised',
  'ot_unauthorised',
  'rest',
] as const

/** `DailySheetRow` (`sync.ts:159-176`) — fifteen keys; the two `*_title_ar` columns are not among them. */
const SHEET_ROW_KEYS = [
  'client_signed_at',
  'client_signed_by',
  'created_at',
  'department_id',
  'document_key',
  'id',
  'legal_entity_id',
  'note',
  'sheet_date',
  'site_id',
  'status',
  'supervisor_signed_at',
  'supervisor_signed_by',
  'template_id',
  'updated_at',
] as const

const PENDING_CLIENT_BLOCK = {
  party: 'client',
  signed_by: null,
  signed_by_name_ar: null,
  signed_by_title_ar: null,
  signed_at: null,
} as const

function printPath(id: string): string {
  return `/api/daily-sheets/${id}/print`
}

/**
 * PD-673 §19, the same idiom `gates/p3/manual-from-to.spec.ts` and
 * `gates/p3/fal-c3-manual-writes.spec.ts` use: a LEGACY `times_unknown` row is not a thing the
 * ordinary fixture can build at a live cut-over, it is a thing to build at a date the gate has
 * not reached. The gate is ONE shared row, so it is restored in a `finally` — a leaked gate is
 * a test that silently disarms 1150 for whatever ran next, which is the exact failure mode §19
 * warns about.
 */
async function withLegacyGate<T>(day: string, run: () => Promise<T>): Promise<T> {
  const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
    'SELECT segments_required_from FROM attendance_segment_cutover WHERE id',
  )
  const previous = rows[0]?.segments_required_from ?? null
  await ownerPool().query(
    `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
     ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
    [day],
  )
  try {
    return await run()
  } finally {
    await ownerPool().query(
      'UPDATE attendance_segment_cutover SET segments_required_from = $1::date WHERE id',
      [previous],
    )
  }
}

describe('GET /api/daily-sheets/{id}/print — P3-T27 (PD-179; sync.ts:815-931; PD-322, PD-325)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the printed day (the grid’s rows and footer for one department-day, both signature blocks)', () => {
    it('answers 200 with the six rows in name_ar, contract-id order, every fact per row as the grid derives it, and a footer whose counts are per man, per absent work day and per exception', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(printPath(world.sheetId))
      assertSanity(response, [200])
      const view = response.body as DailySheetPrintView

      expect(Object.keys(view).toSorted(), 'DailySheetPrintView — exactly these eleven keys').toEqual([...VIEW_KEYS])

      // Order and content, row by row — `toEqual` on the whole array pins both at once; the
      // per-row key check below catches an extra field `toEqual` would let through.
      expect(view.rows).toEqual(expectedRows(world))
      for (const row of view.rows) {
        expect(Object.keys(row).toSorted(), `row ${row.employment_contract_id}`).toEqual([...ROW_KEYS])
      }
      expect(view.total_row_count, 'INV-9 over the whole day — six contracts print, the ended seventh does not').toBe(6)
      expect(
        view.rows.map((row) => row.employment_contract_id),
        'the ended contract (effective_to 2026-07-10) is not a row',
      ).not.toContain(world.contracts.c7.id)

      expect(Object.keys(view.totals).toSorted()).toEqual([...TOTALS_KEYS])
      expect(view.totals).toEqual({
        // PD-673 R10: `actual` and `headcount_present` both move by the one hour row 6 gained
        // when it stopped being a typed zero. A 0 h day was ABSENT; a 1 h day is PRESENT, so
        // the footer reports attendance that now exists rather than a record that used to say
        // nothing. The rest of the footer is unchanged: row 6 is still not an exception.
        actual: '25',
        matloub: '32',
        ...PHASE_4_NULLS,
        headcount_present: 3,
        absent_count: 1,
        exception_count: 1,
      })

      // The sheet row, the fifteen keys, instants as instants.
      expect(Object.keys(view.sheet).toSorted()).toEqual([...SHEET_ROW_KEYS])
      expect(view.sheet).toMatchObject({
        id: world.sheetId,
        site_id: world.siteId,
        department_id: world.departmentId,
        sheet_date: SHEET_DATE,
        template_id: null,
        status: 'supervisor_signed',
        supervisor_signed_by: world.signerId,
        client_signed_by: null,
        client_signed_at: null,
        document_key: null,
      })
      expect(view.sheet.supervisor_signed_at).toMatch(INSTANT)
      expect(new Date(view.sheet.supervisor_signed_at ?? '').toISOString()).toBe(new Date(SUPERVISOR_SIGNED_AT).toISOString())
      expect(view.sheet.created_at).toMatch(INSTANT)
      expect(view.sheet.updated_at).toMatch(INSTANT)

      expect(view.template, 'no daily_sheet_template table exists in any phase (carried-forward 39)').toBeNull()
      expect(view.client).toEqual({ id: world.clientId, name_ar: world.names.client })
      expect(view.site).toEqual({ id: world.siteId, name_ar: world.names.site })
      expect(view.department).toEqual({ id: world.departmentId, name_ar: world.names.department })

      // Both blocks, always (sync.ts:899-903) — the supervisor's live, the client's pending.
      expect(Object.keys(view.signatures).toSorted()).toEqual(['client', 'supervisor'])
      expect(view.signatures.supervisor).toEqual({
        party: 'supervisor',
        signed_by: world.signerId,
        // `seedUser` writes the login as `display_name` (p0/index.ts:301-309).
        signed_by_name_ar: 't27-print-signer',
        signed_by_title_ar: null,
        signed_at: expect.stringMatching(INSTANT) as unknown as string,
      })
      expect(new Date(view.signatures.supervisor.signed_at ?? '').toISOString()).toBe(
        new Date(SUPERVISOR_SIGNED_AT).toISOString(),
      )
      expect(view.signatures.client).toEqual(PENDING_CLIENT_BLOCK)

      expect(view.generated_at).toMatch(INSTANT)
      expect(Math.abs(Date.now() - Date.parse(view.generated_at)), 'generated_at is the server’s now').toBeLessThan(60_000)
      expect(view.trace_id, 'CONVENTIONS §4 — the footer’s actual is money-bearing').toBeTruthy()
    })

    it('an OPEN sheet prints too — both signature blocks pending, the same rows and footer', async () => {
      const world = await seedWorld({ sheetStatus: 'open' })
      const { agent } = await app.asStaff()
      const response = await agent.get(printPath(world.sheetId))
      assertSanity(response, [200])
      const view = response.body as DailySheetPrintView

      expect(view.sheet.status).toBe('open')
      expect(view.sheet.supervisor_signed_by).toBeNull()
      expect(view.sheet.supervisor_signed_at).toBeNull()
      expect(view.signatures.supervisor).toEqual({
        party: 'supervisor',
        signed_by: null,
        signed_by_name_ar: null,
        signed_by_title_ar: null,
        signed_at: null,
      })
      expect(view.signatures.client).toEqual(PENDING_CLIENT_BLOCK)
      expect(view.rows.map((row) => row.employment_contract_id)).toEqual(
        expectedRows(world).map((row) => row.employment_contract_id),
      )
      // PD-673 R10: row 6 is a one-hour day now, so it counts as present (see the main
      // world's footer for the same arithmetic).
      expect(view.totals.actual).toBe('25')
      expect(view.totals.headcount_present).toBe(3)
    })

    it('the SECOND world — pair-derived clocks (MIN in, MAX out), crosses_midnight from the pairs even on a times_unknown row, the two halves of the exception rule counted separately, the LATEST adjustment’s note, the signer’s title', async () => {
      const org = await seedOrgFixture({ n: 2 })
      const siteId = org.siteId
      const departmentId = org.openDepartmentId
      const person = async (n: number, nameAr: string) => seedPersonFixture({ n, nameAr })
      const ahmad = await person(11, 'أحمد')
      const bilal = await person(12, 'بلال')
      const jamal = await person(13, 'جمال')
      const dana = await person(14, 'دانا')
      const hadi = await person(15, 'هادي')
      const contract = async (n: number, personId: string) => {
        const row = await seedContractFixture({ n, personId, siteId, departmentId })
        return { id: row.id, personId: row.personId }
      }
      const w1 = await contract(11, ahmad.id)
      const w2 = await contract(12, bilal.id)
      const w3 = await contract(13, jamal.id)
      const w4 = await contract(14, dana.id)
      const w5 = await contract(15, hadi.id)
      // W3 gets NO cover: out-of-roster with NO adjustment is the half of the exception rule
      // the first world never isolates.
      await seedRosterCoverFixture({ contractIds: [w1.id, w2.id, w4.id, w5.id], period: PERIOD, hours: 8 })

      // W1: a totals-only row (no clocks printed) whose person-contract-day ALSO holds a pair
      // ending the next day — `attendance_record_times_unknown_has_no_times` (0301:105-106)
      // forbids `manual_in_at` and `punch_pair_id`, not a pair keyed on the same
      // (person, contract, entry_date) — so the grid reads `pair_out_at` and marks the crossing.
      //
      // The row is LEGACY and has to be asked for: `timesUnknown: true` is a shape the product
      // no longer writes, and the shared fixture's post-cut-over default is a segment-backed
      // day. Built without it, the row got a real segment, the grid found clocks behind it, and
      // the «clocks are null, the crossing comes off the pair anyway» assertion below was
      // asserting a state the fixture had never created. `withLegacyGate` opens the cut-over to
      // a day AFTER this one — the PD-673 §19 idiom its sibling specs use — so 1150's trigger is
      // dormant for this INSERT and the legacy row is a fact about the past, not a request.
      const rw1 = await withLegacyGate('2026-08-01', () =>
        seedAttendanceRecordFixture({
          employmentContractId: w1.id,
          departmentId,
          entryDate: SHEET_DATE,
          deviceSeconds: 28_800,
          payableSeconds: 28_800,
          timesUnknown: true,
        }),
      )
      if (rw1.outOfRoster) throw new Error('world 2: W1 came back out of roster — the cover did not apply (PD-137)')
      await seedPunchPairFixture({
        inAt: amman(SHEET_DATE, '20:00'),
        outAt: amman(NEXT_DAY, '04:00'),
        entryDate: SHEET_DATE,
        personId: w1.personId,
        employmentContractId: w1.id,
      })

      // W2: no manual times at all — the clocks come from the day's pairs, MIN in / MAX out.
      //
      // ORDER MATTERS HERE, and post-cut-over it is not a style choice. `segments: false` is
      // still right — the two pairs below ARE this record's segments (a split shift,
      // 06:00→10:00 and 11:00→14:00), and a derived 8 h window would overlap both and 1151's
      // exclusion constraint would refuse the fixture rather than the print view. But
      // `attendance_record_has_effective_segment` (1150) is DEFERRABLE INITIALLY DEFERRED to
      // COMMIT, and the fixture owns its own transaction: seeded in the old order the record
      // committed with nothing behind it and raised `PD-673 R1` before a single line of the
      // print view was reached. Deferring to COMMIT buys the pairing a chance to land in the
      // SAME transaction, not a later one — so the pairs go first, and the record's own COMMIT
      // is where the day's segments exist.
      await seedPunchPairFixture({
        inAt: amman(SHEET_DATE, '11:00'),
        outAt: amman(SHEET_DATE, '14:00'),
        entryDate: SHEET_DATE,
        personId: w2.personId,
        employmentContractId: w2.id,
      })
      await seedPunchPairFixture({
        inAt: amman(SHEET_DATE, '06:00'),
        outAt: amman(SHEET_DATE, '10:00'),
        entryDate: SHEET_DATE,
        personId: w2.personId,
        employmentContractId: w2.id,
      })
      const rw2 = await seedAttendanceRecordFixture({
        employmentContractId: w2.id,
        departmentId,
        entryDate: SHEET_DATE,
        deviceSeconds: 28_800,
        payableSeconds: 28_800,
        segments: false,
      })
      if (rw2.outOfRoster) throw new Error('world 2: W2 came back out of roster — the cover did not apply (PD-137)')

      // W3: out-of-roster ONLY.
      const rw3 = await seedAttendanceRecordFixture({
        employmentContractId: w3.id,
        departmentId,
        entryDate: SHEET_DATE,
        deviceSeconds: 14_400,
        payableSeconds: 14_400,
        sourceFlag: 'يدوي',
        manualInAt: amman(SHEET_DATE, '09:00'),
        manualOutAt: amman(SHEET_DATE, '13:00'),
      })
      if (!rw3.outOfRoster) throw new Error('world 2: W3 was rostered — the out-of-roster-only control is unreachable')

      // W4: adjusted ONLY, twice — the LATEST by `at` carries the printed note, and its `seq`
      // is the LOWER one so an implementation ordering by `seq` alone (or `at ASC`) prints «أول».
      const rw4 = await seedAttendanceRecordFixture({
        employmentContractId: w4.id,
        departmentId,
        entryDate: SHEET_DATE,
        deviceSeconds: 28_800,
        payableSeconds: 28_800,
        sourceFlag: 'يدوي',
        manualInAt: amman(SHEET_DATE, '07:00'),
        manualOutAt: amman(SHEET_DATE, '15:00'),
      })
      if (rw4.outOfRoster) throw new Error('world 2: W4 came back out of roster — the cover did not apply (PD-137)')
      const first = await seedAttendanceAdjustmentFixture({
        attendanceRecordId: rw4.id,
        kind: 'correction',
        fromSeconds: 27_000,
        toSeconds: 28_800,
        note: 'تصحيح أول',
        seq: 5,
      })
      const latest = await seedAttendanceAdjustmentFixture({
        attendanceRecordId: rw4.id,
        kind: 'correction',
        fromSeconds: 28_800,
        toSeconds: 28_800,
        note: 'تصحيح ثانٍ',
        seq: 1,
      })
      // `at` defaults to `now()` (0301:186) and takes no fixture option — a SUBJECT column, set
      // so the two instants are distinct and their order is the REVERSE of the seq order.
      await ownerPool().query('UPDATE attendance_adjustment SET at = $2::timestamptz WHERE id = $1', [first.id, amman(SHEET_DATE, '16:00')])
      await ownerPool().query('UPDATE attendance_adjustment SET at = $2::timestamptz WHERE id = $1', [latest.id, amman(SHEET_DATE, '17:00')])

      const signer = await seedUser({ login: 't27-print-signer-2' })
      const sheet = await seedDailySheetFixture({
        departmentId,
        siteId,
        sheetDate: SHEET_DATE,
        status: 'supervisor_signed',
        supervisorSignedBy: signer.id,
        supervisorSignedAt: SUPERVISOR_SIGNED_AT,
      })
      // The title T-9 prints under the name (0305:44-48) — no fixture option, no writer in
      // phase 3 (PD-326 leaves the column untouched), so a hardcoded `null` would pass without it.
      const TITLE = 'مشرف موقع — تجوال'
      await ownerPool().query('UPDATE daily_sheet SET supervisor_signed_title_ar = $2 WHERE id = $1', [sheet.id, TITLE])

      const { agent } = await app.asStaff()
      const response = await agent.get(printPath(sheet.id))
      assertSanity(response, [200])
      const view = response.body as DailySheetPrintView

      const byContract = new Map(view.rows.map((row) => [row.employment_contract_id, row]))
      expect(view.rows.map((row) => row.name_ar)).toEqual(['أحمد', 'بلال', 'جمال', 'دانا', 'هادي'])
      expect(view.total_row_count).toBe(5)
      for (const row of view.rows) {
        expect(Object.keys(row).toSorted(), `row ${row.employment_contract_id}`).toEqual([...ROW_KEYS])
        // The five phase-4 fields are null on EVERY ROW, not only in the footer (sync.ts:825-826).
        expect({ basic: row.basic, ot_authorised: row.ot_authorised, ot_unauthorised: row.ot_unauthorised, rest: row.rest, holiday: row.holiday }).toEqual(PHASE_4_NULLS)
      }

      expect(byContract.get(w1.id), 'W1 — clocks null on times_unknown, crossing read off the pair regardless (grid.service.ts:482-483)').toMatchObject({
        kind: 'عمل',
        hours: '8',
        in_at: null,
        out_at: null,
        crosses_midnight: true,
        source: 'آلي',
        adjusted: false,
        out_of_roster: false,
        record_id: rw1.id,
      })
      expect(byContract.get(w2.id), 'W2 — the pairs LATERAL: MIN(in_at), MAX(out_at) (grid.service.ts:340-346)').toMatchObject({
        kind: 'عمل',
        hours: '8',
        in_at: '06:00',
        out_at: '14:00',
        crosses_midnight: false,
        source: 'آلي',
        adjusted: false,
        record_id: rw2.id,
      })
      expect(byContract.get(w3.id), 'W3 — out of roster and NOT adjusted').toMatchObject({
        kind: 'خارج الروستر',
        hours: '4',
        in_at: '09:00',
        out_at: '13:00',
        adjusted: false,
        out_of_roster: true,
        note: null,
        record_id: rw3.id,
      })
      expect(byContract.get(w4.id), 'W4 — adjusted and NOT out of roster; the note is the LATEST adjustment’s (at DESC, seq DESC — grid.service.ts:374-391)').toMatchObject({
        kind: 'عمل',
        hours: '8',
        adjusted: true,
        out_of_roster: false,
        note: 'تصحيح ثانٍ',
        record_id: rw4.id,
      })
      expect(byContract.get(w5.id), 'W5 — rostered, no record').toMatchObject({ kind: 'عمل', hours: null, record_id: null })

      expect(view.totals).toEqual({
        actual: '28',
        matloub: '32',
        ...PHASE_4_NULLS,
        headcount_present: 4,
        absent_count: 1,
        // out_of_roster OR adjusted — one row each; a conjunction answers 0.
        exception_count: 2,
      })

      expect(view.signatures.supervisor).toEqual({
        party: 'supervisor',
        signed_by: signer.id,
        signed_by_name_ar: 't27-print-signer-2',
        signed_by_title_ar: TITLE,
        signed_at: expect.stringMatching(INSTANT) as unknown as string,
      })
    })

    it('a department whose only contract has NO roster cover on the day prints matloub null — «null when none», never «0» (PD-325; grid.service.ts:534-538)', async () => {
      const org = await seedOrgFixture({ n: 3 })
      const departmentId = org.openDepartmentId
      const walid = await seedPersonFixture({ n: 16, nameAr: 'وليد' })
      const only = await seedContractFixture({ n: 16, personId: walid.id, siteId: org.siteId, departmentId })
      const record = await seedAttendanceRecordFixture({
        employmentContractId: only.id,
        departmentId,
        entryDate: SHEET_DATE,
        deviceSeconds: 18_000,
        payableSeconds: 18_000,
        sourceFlag: 'يدوي',
        manualInAt: amman(SHEET_DATE, '08:00'),
        manualOutAt: amman(SHEET_DATE, '13:00'),
      })
      if (!record.outOfRoster) throw new Error('matloub-null world: the contract was rostered — the uncovered case is unreachable')
      const sheet = await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: SHEET_DATE, status: 'open' })

      const { agent } = await app.asStaff()
      const response = await agent.get(printPath(sheet.id))
      assertSanity(response, [200])
      const view = response.body as DailySheetPrintView

      expect(view.total_row_count).toBe(1)
      expect(view.rows[0]).toMatchObject({ kind: 'خارج الروستر', hours: '5', out_of_roster: true, record_id: record.id })
      expect(view.totals).toEqual({
        actual: '5',
        matloub: null,
        ...PHASE_4_NULLS,
        headcount_present: 1,
        absent_count: 0,
        exception_count: 1,
      })
    })

    it('an id nobody has is 404 in the one error envelope — NotFoundException, «does not exist», a trace id', async () => {
      await seedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(printPath('DSHF00000000000000NOSUCH01'))
      assertSanity(response, [404])
      const envelope = response.body as ErrorEnvelope
      expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
      expect(envelope.code).toBe('NotFoundException')
      // A router miss says «Cannot GET …»; the scoped read says «… does not exist». Only the
      // second is the future this file specifies.
      expect(envelope.message_en).toMatch(/does not exist/)
      expect(envelope.trace_id).toBeTruthy()
    })
  })

  describe('tenancy (ORCHESTRATION §2.5 A — a by-id read answers a foreign caller 404, never 403, never the view)', () => {
    it('a caller in a SECOND legal entity naming entity 1’s sheet gets 404 in the envelope, after the owning entity’s positive control', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()

        // POSITIVE CONTROL FIRST: the owning entity prints it.
        const own = await app.asStaff()
        const control = await own.agent.get(printPath(world.sheetId))
        assertSanity(control, [200])
        expect((control.body as DailySheetPrintView).total_row_count).toBe(6)

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get(printPath(world.sheetId))
        expect(probe.status, `never 403 — a permission failure wearing 404's clothes (PD-164) — got ${probe.status} (${probe.text})`).not.toBe(403)
        expect(probe.status, `a foreign-entity sheet is a sheet that does not exist — got ${probe.status} (${probe.text})`).toBe(404)
        const envelope = probe.body as ErrorEnvelope
        expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
        expect(envelope.code).toBe('NotFoundException')
        expect(envelope.message_en, 'the scoped read’s own text, not a router miss').toMatch(/does not exist/)
        expect(envelope.trace_id).toBeTruthy()
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('the guard (PD-322: attendance.attendance_record.manage OR attendance.signed_sheet.read)', () => {
    it('device_health.read alone is 403; attendance_record.manage alone is 200; signed_sheet.read alone is 200', async () => {
      const world = await seedWorld()

      const denied = await app.asStaffWith(['attendance.device_health.read'])
      const refused = await denied.agent.get(printPath(world.sheetId))
      expect(refused.status, refused.text).toBe(403)

      const supervisor = await app.asStaffWith(['attendance.attendance_record.manage'])
      const okSupervisor = await supervisor.agent.get(printPath(world.sheetId))
      expect(okSupervisor.status, okSupervisor.text).toBe(200)
      expect((okSupervisor.body as DailySheetPrintView).total_row_count).toBe(6)

      const reader = await app.asStaffWith(['attendance.signed_sheet.read'])
      const okReader = await reader.agent.get(printPath(world.sheetId))
      expect(okReader.status, okReader.text).toBe(200)
      expect((okReader.body as DailySheetPrintView).total_row_count).toBe(6)
    })
  })

  it('sanity: the fixture writes the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // The rows, `kind`, `hours`, the three counts and both name lookups are computed by the
    // route at read time; the fixtures write the sheet, the contracts, the roster and the
    // records. This guards the file against a future fixture that starts writing a derived
    // column onto `daily_sheet`.
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'daily_sheet'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of [
      'headcount_present',
      'absent_count',
      'exception_count',
      'hours',
      'kind',
      'actual',
      'matloub',
      'signed_by_name_ar',
      'total_row_count',
    ]) {
      expect(columns.has(derived), `${derived} must be read-time, never a daily_sheet column`).toBe(false)
    }
    // And the fixture's own subject columns ARE there — the sanity check is not vacuous.
    for (const subject of ['supervisor_signed_by', 'supervisor_signed_at', 'supervisor_signed_title_ar', 'status']) {
      expect(columns.has(subject), subject).toBe(true)
    }
  })
})
