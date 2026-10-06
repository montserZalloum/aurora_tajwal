import type { ContractFixture, LookupsFixture, OrgFixture, PersonFixture } from '../p1/index.js'
import type { AttendanceType, PayRateKind } from '@tajwal/contracts'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedBillingReadyContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../p2/index.js'
import { seedAttendanceMonthFixture } from '../p3/index.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../approval/complete-sheets.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

/**
 * `seedPayrollMonthFixture` — a person, one contract, a roster and a month of
 * `attendance_record`, classified through the REAL phase-4 runner so `day_classification`
 * is produced by the engine payroll reads (phase-5 spec §2.2), never hand-written.
 *
 * THIS IS THE PHASE-5 INPUT-TRUTH BUILDER (CONVENTIONS §5: a fixture creates the SUBJECT
 * of a test, never its OUTCOME). The `weekdayMonth` pattern (through
 * `seedRosterCoverFixture`) and the attendance records are the SUBJECT; the
 * `day_classification` rows the runner writes are the outcome of PHASE 4 and are the input
 * phase 5 reads. A payroll spec that wants to assert about a run's output never writes a
 * `day_classification` row itself.
 *
 * PRECONDITIONS.
 *   · An ACTIVE system rule set must exist before `classify: true` — call
 *     `seedPayrollRuleLayer()` (or `seedAttendanceRuleLayer()`) first. This fixture does
 *     not seed one: the rule layer is shared across a spec file and seeding it here would
 *     activate 24 rules for every call.
 *   · `period` must be a month the contract is effective in.
 *
 * WHAT IT COMPOSES (the atwil-496h chain, `gates/p4/atwil-496h.spec.ts:57-101`):
 *   seedOrgFixture → seedLookupsFixture → seedPersonFixture → seedContractFixture →
 *   seedRosterCoverFixture → seedHolidayFixture (when `publicHolidays`) →
 *   seedAttendanceMonthFixture → `createClassificationRunner().run({ scope: 'person', … })`.
 *
 * PUBLIC HOLIDAYS. `seedRosterCoverFixture` builds its pattern with `weekdayMonth(…, {hours,
 * restWeekdays, shiftTypeId})` and has NO `publicHolidays` option, so after the cover is
 * built this fixture converts the pattern's WORK days on each PH date to `public_holiday`
 * (keeping their seconds — the generator's own semantics, PD-66), and writes the holiday
 * calendar through `seedHolidayFixture`. That conversion is the roster INPUT phase 4 reads;
 * it is not a classification output.
 *
 * INV-7. A person with NO worked days is `workedDays: []` — no records at all. The fixture
 * never writes a zero-second record for a WORK day unless `zeroSecondDays` names the day
 * explicitly, and PD-673 R10 retires that shape anyway: a typed zero is not attendance.
 *
 * PUBLIC HOLIDAYS (PD-673 R10, 3 Oct 2026 — the default FLIPPED from `true`). Phase 4 used to
 * yield `ph_allowance` only from a record with `A = 0` on a `public_holiday` cover
 * (`sources/roster-comparison.ts:66`), so this fixture wrote a typed zero on every unworked
 * Eid day to have something to price. R10 makes the unworked holiday a DAY STATE: absence,
 * leave, rest, public holiday and exempt are expressed by day state, and no record is created
 * to express one. So an unworked PH date now gets NO record, the `public_holiday` cover and
 * the holiday calendar are what a reader consults, and `phZeroRecords` defaults to `false`.
 * The default `workedDays` are the pattern's WORK days only (a PH day is unworked unless the
 * caller lists it). Listing a PH day in `workedDays` writes a WORKED holiday (holiday hours,
 * no allowance) — E2's «14 PH hours at ×1.5».
 */

const HOUR = 3600

/** Per-call disambiguators for the builders keyed on `n` (`seedPersonFixture`, …). */
let monthSequence = 0

const MONTH_CTX: WriteContext = {
  actorId: 'p5-fixture',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-fixture-month',
}

export type SeedPayrollMonthOptions = {
  /** `yyyy-MM`. */
  period: string
  attendanceType: AttendanceType
  payRateKind: PayRateKind
  /** A decimal STRING, as the column stores it (INV-5). */
  payRate: string
  nameAr?: string
  /** Pattern hours per work day. 8 by default; 12/16 need a matching shift type. */
  hoursPerDay?: number
  /** Days of the month with a record. Default: every pattern WORK or PH day. */
  workedDays?: readonly number[]
  /** Per worked day. Default `hoursPerDay × 3600`. */
  secondsPerWorkedDay?: number
  /**
   * Per-day overrides of the worked seconds, keyed by day of month (E2's «14 PH hours»,
   * E1's one 7 h 45 min day). A day listed here is a worked day whether or not it is in
   * `workedDays`; the value is its record's seconds (0 is a typed zero — INV-7).
   */
  secondsByDay?: Readonly<Record<number, number>>
  /** ISO weekdays with no pattern day. Default `[5]` (Friday). */
  restWeekdays?: readonly number[]
  /**
   * Dates that are rest whatever their weekday — irregular patterns (E9's MHD rosters, the
   * PRD's 14-day 12 h pattern, a worked Friday inside Eid). Passed to the roster cover.
   */
  restDates?: readonly string[]
  /** ISO dates recognised as public holidays for the site. */
  publicHolidays?: readonly string[]
  contractFrom?: string
  contractTo?: string | null
  hireDate?: string
  /**
   * PD-673 §12.0 — the UNDATED person flag. The exempt PREDICATE needs it AND a
   * `monthly` pay rate AND a resolved `fingerprint_exempt_policy` of
   * `fixed_salary_no_premiums`, so a case that wants a genuinely exempt person must set this
   * alongside `payRateKind: 'monthly'` and the policy rule. Default false: an existing case
   * that never mentions the flag is an ordinary attendance-based worker.
   */
  fingerprintExempt?: boolean
  departmentId?: string
  siteId?: string
  /** Reuse an existing org (a second contract at the same site). */
  org?: OrgFixture
  /** A second contract on an existing person. */
  personId?: string
  /** Distinguish concurrent contracts held by one person at the same site and department. */
  jobTitleId?: string
  /**
   * J1/PD-410: reuse an EXISTING contract (and its person) instead of minting a new one, so ONE
   * contract can carry a free-date cycle's two calendar-month grids. When `contractFrom` /
   * `contractTo` are also given the row's `effective_from` / `effective_to` are WIDENED in place
   * — the same contract, never a second one — which is how a contract seeded for the first month
   * is extended to cover the second.
   */
  contractId?: string
  ssRegisteredWage?: string
  ssEnrolled?: boolean
  primary?: boolean
  /** Default `true`; `false` seeds the month and skips the runner. */
  classify?: boolean
  /**
   * The DEVICE length of a `zeroSecondDays` day, in seconds. Default 28 800 (8 h).
   *
   * Post-cut-over a `zeroSecondDays` day is R10's REDUCED DAY: real segments, and a payable
   * adjusted to zero. So it needs a length, and this is where a case states one when the
   * default shift is not what it means. `payable_seconds` is 0 regardless — that is the point
   * of the day.
   */
  reducedDaySeconds?: number
  /** Default `true`; `false` keeps the legacy untitled, unpriced contract for negative controls. */
  billingReady?: boolean
  /** Rest-day work days whose positive acceptance decision is part of this payroll fixture. */
  acceptOutOfRosterDays?: readonly number[]
  /** `completed` by default for normal payroll fixtures; approval-gate cases opt into `unsigned`. */
  approvalState?: 'completed' | 'unsigned'
  /**
   * Days to write a ZERO-second RECORD for. **RETIRED BY PD-673 R10** — a typed zero is not
   * attendance: an unworked holiday is a DAY STATE, expressed by the roster and the
   * `public_holiday` cover, not by a record that exists to say nothing. Kept only for the
   * legacy negative probes that assert the old shape, and those are refused at COMMIT once
   * `attendance_segment_cutover.segments_required_from` is set — see the lane report.
   */
  zeroSecondDays?: readonly number[]
  /**
   * **DEFAULT `false` (PD-673 R10).** Unworked public-holidays are day states, so this fixture
   * writes NO record for them; the `public_holiday` roster cover and the holiday calendar are
   * what a reader consults. It was `true`, and it existed only because
   * `sources/roster-comparison.ts:66` priced `ph_allowance` from a zero-hour record — the
   * dependency WS-F removes by taking holiday dates from the roster instead.
   *
   * `true` restores the pre-R10 shape for a legacy probe, with the same COMMIT caveat as
   * `zeroSecondDays`.
   */
  phZeroRecords?: boolean
}

export type PayrollMonthFixture = {
  org: OrgFixture
  lookups: LookupsFixture
  person: Pick<PersonFixture, 'id' | 'nameAr' | 'masterJobNumber' | 'nationalId' | 'identifierId'>
  contract: ContractFixture
  department: { id: string }
  period: string
  /** The phase-4 `classification_run.id`, or `null` when `classify: false`. */
  classificationRunId: string | null
  /** `attendance_record` rows written for this contract in this period. */
  dayCount: number
}

export async function seedPayrollMonthFixture(
  options: SeedPayrollMonthOptions,
): Promise<PayrollMonthFixture> {
  monthSequence += 1
  const n = monthSequence
  const hoursPerDay = options.hoursPerDay ?? 8
  const org = options.org ?? (await seedOrgFixture())
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })

  // PD-410: a reuse call reads the row it was handed rather than minting a second contract,
  // so a cycle's two monthly grids hang off ONE contract. Extending the window in place is
  // the reuse contract's stated purpose: the first month's seed writes the dates, the second
  // widens them.
  let person: Pick<PersonFixture, 'id' | 'nameAr' | 'masterJobNumber' | 'nationalId' | 'identifierId'>
  let contract: ContractFixture
  if (options.contractId) {
    contract = await readContract(options.contractId)
    person = await readPerson(options.personId ?? contract.personId)
    if (options.contractFrom !== undefined || options.contractTo !== undefined) {
      await ownerPool().query(
        `UPDATE employment_contract
            SET effective_from = COALESCE($2::date, effective_from),
                effective_to = CASE WHEN $3::boolean THEN $4::date ELSE effective_to END
          WHERE id = $1`,
        [
          contract.id,
          options.contractFrom ?? null,
          options.contractTo !== undefined,
          options.contractTo ?? null,
        ],
      )
      contract = {
        ...contract,
        effectiveFrom: options.contractFrom ?? contract.effectiveFrom,
        effectiveTo: options.contractTo === undefined ? contract.effectiveTo : options.contractTo,
      }
    }
  } else {
    person = options.personId
      ? await readPerson(options.personId)
      : await seedPersonFixture({
          n,
          ...(options.nameAr === undefined ? {} : { nameAr: options.nameAr }),
          ...(options.hireDate === undefined ? {} : { hireDate: options.hireDate }),
          // PD-395: a payroll subject is an ENROLLED person with a registered pot unless the
          // case says otherwise — the registered wage defaults to the contract's pay rate
          // (a monthly salary; a day/hour rate × its divisor is a case's own statement).
          ssRegisteredWage:
            options.ssRegisteredWage ??
            (options.payRateKind === 'monthly' ? options.payRate : null),
          ssEnrolled: options.ssEnrolled ?? true,
          fingerprintExempt: options.fingerprintExempt ?? false,
        })
    contract = await seedBillingReadyContractFixture({
      lookups,
      billingReady: options.billingReady ?? true,
      n,
      personId: person.id,
      siteId: options.siteId ?? org.siteId,
      departmentId: options.departmentId ?? org.openDepartmentId,
      jobTitleId: options.jobTitleId ?? lookups.jobTitleIds[0],
      attendanceType: options.attendanceType,
      payRateKind: options.payRateKind,
      payRate: options.payRate,
      effectiveFrom: options.contractFrom ?? '2026-01-01',
      effectiveTo: options.contractTo ?? null,
      isPrimary: options.primary ?? false,
    })
  }

  const departmentId = options.departmentId ?? contract.departmentId ?? org.openDepartmentId

  const restWeekdays = options.restWeekdays ?? [5]
  const cover = await seedRosterCoverFixture({
    contractIds: [contract.id],
    period: options.period,
    hours: hoursPerDay,
    restWeekdays,
    ...(options.restDates === undefined ? {} : { restDates: options.restDates }),
  })

  if (options.publicHolidays && options.publicHolidays.length > 0) {
    // PD-66: convert WORK days only, keeping their seconds. A rest day among them stays rest.
    await ownerPool().query(
      `UPDATE pattern_day SET day_kind = 'public_holiday'
        WHERE roster_pattern_id = $1 AND date = ANY($2::date[]) AND day_kind = 'work'`,
      [cover.patternId, [...options.publicHolidays]],
    )
    await seedHolidayFixture({ dates: options.publicHolidays })
  }

  const { rows: patternDays } = await ownerPool().query<{ day: number }>(
    `SELECT extract(day FROM date)::int AS day
       FROM pattern_day
      WHERE roster_pattern_id = $1 AND day_kind = 'work'
      ORDER BY date`,
    [cover.patternId],
  )
  const workedDays = options.workedDays ?? patternDays.map((row) => row.day)
  const overriddenDays = new Set(Object.keys(options.secondsByDay ?? {}).map(Number))
  const phDaysUnworked = (options.publicHolidays ?? [])
    .filter((date) => date.startsWith(`${options.period}-`))
    .map((date) => Number(date.slice(8, 10)))
    .filter((day) => !workedDays.includes(day) && !overriddenDays.has(day))
  const zeroSecondDays = [
    ...(options.zeroSecondDays ?? []),
    ...((options.phZeroRecords ?? false) ? phDaysUnworked : []),
  ].filter((day, index, all) => all.indexOf(day) === index)
  const secondsPerWorkedDay = options.secondsPerWorkedDay ?? hoursPerDay * HOUR

  let dayCount = 0
  const overridden = new Set(Object.keys(options.secondsByDay ?? {}).map(Number))
  const uniformDays = workedDays.filter((day) => !overridden.has(day))
  if (uniformDays.length > 0) {
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: [contract.id],
      period: options.period,
      secondsPerDay: secondsPerWorkedDay,
      days: uniformDays,
      payable: true,
    })
    // `seedAttendanceMonthFixture` returns the TOTAL for the contract-period, not the rows
    // this call inserted, so a second call REPLACES the count rather than adding to it.
    dayCount = recordCount
  }
  // One call per distinct override value — the month helper takes one seconds figure.
  //
  // PD-673 R10: a `0` in the caller's grid is a day that was NOT WORKED, so it gets NO record —
  // it is a day state. It used to seed `device_seconds = 0`, which since 1156 is a row the
  // `attendance_record_has_effective_segment` trigger refuses at COMMIT (a zero-length window is
  // not a segment either), so the caller was asking for a shape that no longer exists. Dropping
  // the day is R10's own answer and it does not move the money: a work day with no record prices
  // `basic = 0` through the same absent-day branch (`money/payroll/run/inputs.ts:1404-1418`)
  // that a zero-hour record used to reach with a stored zero.
  //
  // «Worked, then reduced to nothing» is NOT this and stays expressible: `zeroSecondDays` below
  // writes a real segment with `payable: false` — R10's REDUCED DAY.
  const bySeconds = new Map<number, number[]>()
  for (const [day, seconds] of Object.entries(options.secondsByDay ?? {})) {
    if (Number(seconds) <= 0) continue
    const list = bySeconds.get(Number(seconds)) ?? []
    list.push(Number(day))
    bySeconds.set(Number(seconds), list)
  }
  for (const [seconds, days] of bySeconds) {
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: [contract.id],
      period: options.period,
      secondsPerDay: seconds,
      days,
      payable: true,
    })
    dayCount = recordCount
  }
  for (const day of options.acceptOutOfRosterDays ?? []) {
    const entryDate = `${options.period}-${String(day).padStart(2, '0')}`
    const accepted = await ownerPool().query(
      `UPDATE attendance_record
          SET out_of_roster_accepted_by = 'fixture-supervisor',
              out_of_roster_accepted_at = $3::timestamptz
        WHERE employment_contract_id = $1 AND entry_date = $2::date
          AND out_of_roster = true AND out_of_roster_accepted_at IS NULL
        RETURNING id`,
      [contract.id, entryDate, `${entryDate}T21:00:00+03:00`],
    )
    if (accepted.rowCount !== 1) {
      throw new Error(
        `seedPayrollMonthFixture: expected one unresolved out-of-roster record to accept for ${entryDate}; ` +
          `updated ${accepted.rowCount ?? 0}`,
      )
    }
  }
  if (zeroSecondDays.length > 0) {
    // A REDUCED DAY (PD-673 R10), not a row with no hours in it.
    //
    // This used to seed `secondsPerDay: 0`, which wrote a record with `device_seconds = 0` and
    // no segment behind it — the shape R1 refuses at COMMIT once the cut-over date is set, and
    // the shape R10 retires as a way to SAY anything: a day that was worked and then adjusted
    // down to nothing is a day that HAS segments and pays zero. `payable: false` is exactly
    // that — the device seconds are recorded, `payable_seconds` stays 0 — and the 8 h default
    // is this fixture's standard day (see `seedAttendanceMonthFixture`), so the reduced day is
    // an ordinary shift that was not paid rather than a number that was never measured.
    //
    // What this CHANGES is the argument `cases/g/g4-zero-vs-blank-decides-money` used to make:
    // it could no longer point at a stored `0` and say «this zero is what the money turned on».
    // The R10 answer is that there is no such row — the day is absence, and the state carries
    // the meaning. That spec was rewritten to say so.
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: [contract.id],
      period: options.period,
      secondsPerDay: options.reducedDaySeconds ?? 28_800,
      days: zeroSecondDays,
      payable: false,
    })
    dayCount = recordCount
  }

  let classificationRunId: string | null = null
  if (options.classify ?? true) {
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(
      { scope: 'person', ref: person.id, period: options.period },
      MONTH_CTX,
    )
    classificationRunId = run_id
    // Roster seeding can queue one last derived refresh. Drain it before the readiness-gated
    // sign fixture so its new baseline reflects the completed roster generation.
    await withTransaction((tx) => drainRefreshQueue(tx))
  }

  if (options.approvalState !== 'unsigned' && dayCount > 0) {
    await completeDepartmentDaysFixture({ departmentId, yearMonth: options.period })
  }

  return {
    org,
    lookups,
    person,
    contract,
    department: { id: departmentId },
    period: options.period,
    classificationRunId,
    dayCount,
  }
}

/** An existing contract, in the shape `seedContractFixture` returns (PD-410's reuse). */
async function readContract(contractId: string): Promise<ContractFixture> {
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
    job_title_id: string
    attendance_type: AttendanceType
    pay_rate_kind: PayRateKind
    pay_rate: string
    effective_from: string
    effective_to: string | null
  }>(
    `SELECT id, person_id, site_id, department_id, job_title_id, attendance_type,
            pay_rate_kind, pay_rate::text AS pay_rate,
            to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
            CASE WHEN effective_to IS NULL THEN NULL ELSE to_char(effective_to, 'YYYY-MM-DD') END AS effective_to
       FROM employment_contract WHERE id = $1`,
    [contractId],
  )
  const row = rows[0]
  if (!row) throw new Error(`seedPayrollMonthFixture: no employment_contract ${contractId}`)
  return {
    id: row.id,
    personId: row.person_id,
    siteId: row.site_id,
    departmentId: row.department_id,
    jobTitleId: row.job_title_id,
    attendanceType: row.attendance_type,
    payRateKind: row.pay_rate_kind,
    payRate: row.pay_rate,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
  }
}

/** The five public fields of a person the month fixture returns, by id. */
async function readPerson(
  personId: string,
): Promise<Pick<PersonFixture, 'id' | 'nameAr' | 'masterJobNumber' | 'nationalId' | 'identifierId'>> {
  const { rows } = await ownerPool().query<{
    id: string
    name_ar: string
    master_job_number: string | null
    national_id: string | null
  }>('SELECT id, name_ar, master_job_number, national_id FROM person WHERE id = $1', [personId])
  const row = rows[0]
  if (!row) throw new Error(`seedPayrollMonthFixture: no person ${personId}`)
  const { rows: identifiers } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM person_identifier WHERE person_id = $1 AND kind = 'internal_reference' LIMIT 1`,
    [personId],
  )
  return {
    id: row.id,
    nameAr: row.name_ar,
    masterJobNumber: row.master_job_number,
    nationalId: row.national_id,
    identifierId: identifiers[0]?.id ?? null,
  }
}
