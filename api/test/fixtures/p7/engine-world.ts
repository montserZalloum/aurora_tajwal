import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Dec, type Buckets, type ClassificationSourceParameters, type DayInput } from '@tajwal/contracts'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { registerApprovalFixtureHooks } from '../approval/complete-sheets.js'
import {
  seedBillingReadyContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type ContractFixture,
  type LookupsFixture,
  type OrgFixture,
  type PersonFixture,
} from '../p1/index.js'
import { dateOf, isoWeekday, seedRosterCoverFixture } from '../p2/index.js'

/**
 * `engine-world.ts` — P7-T04α's lane helper (never another lane's file).
 *
 * It carries ONLY what the P7-T04α specs need and nothing any other lane owns:
 *
 *   · the AMCO 2026-07 daily-sheet fixture (`amco-2026-07-daily-sheets.json`) typed
 *     and loaded, plus its golden totals and the `checkout_threshold` parameter block;
 *   · a SEEDED deterministic PRNG (mulberry32) — the property spec's 1,000 inputs are
 *     reproducible, and `Math.random` is never used (spec §2.4; gate row :26);
 *   · the R-1 bucket→class mapping the billing writer must apply;
 *   · small subject builders over the landed phase-0–3 fixtures (org, lookups, person,
 *     contract, roster cover, attendance records) so a spec's fixture creates the
 *     SUBJECT and never the OUTCOME (CONVENTIONS §5, ORCHESTRATION §2.5 A).
 *
 * Money/hours are decimal STRINGS (INV-5); durations are integer SECONDS.
 */

const DIR = fileURLToPath(new URL('.', import.meta.url))

/** Read a committed p7 fixture by file name (CI has no openpyxl — never a workbook). */
export function readP7Json<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), 'utf8')) as T
}

/* ─────────────────────────────────────────────────────── the seeded PRNG */

/**
 * mulberry32 — a tiny, fast, DETERMINISTIC 32-bit PRNG. The property spec drives 1,000
 * inputs from it; a run is reproducible from its seed, which `Math.random` cannot be.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** An integer in `[min, max]` inclusive from a `[0, 1)` generator. */
export function rngInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

/** One member of a non-empty array, chosen by the generator. */
export function rngPick<T>(rng: () => number, values: readonly T[]): T {
  const value = values[Math.floor(rng() * values.length)]
  if (value === undefined) throw new Error('rngPick: empty array')
  return value
}

/* ─────────────────────────────────────────────────── AMCO 2026-07 sheets */

export type AmcoRow = {
  employee_no: number
  name_ar: string
  name_en: string | null
  off: boolean
  job: string | null
  in: string | null
  out: string | null
  working: string | null
  ot: string | null
}

export type AmcoDay = {
  day: number
  page: number
  date: string
  totals: { headcount: number; working: string; ot: string; grand_total: string }
  rows: AmcoRow[]
}

export type AmcoSheets = {
  period: string
  client: string
  department: string
  source: { kind: string; file: string; note: string }
  signed_paper_total: number
  days: AmcoDay[]
}

/** The AMCO daily sheets, transcribed from the 31 signed PDF pages (never the workbook). */
export function loadAmcoDailySheets(): AmcoSheets {
  return readP7Json<AmcoSheets>('amco-2026-07-daily-sheets.json')
}

/**
 * The corpus unit's per-person cells (`api/test/corpus/units/07-amco-housekeeping/expected.json`)
 * summed by class: `:REG` = 8,655.5, `:OT` = 2,071, `:OTH` = 1,759. This is the Excel grid's
 * own witness, read here so K4's golden is the corpus's and never the implementation's.
 */
export function loadAmcoCorpusCellTotals(): { reg: string; ot: string; oth: string } {
  const path = join(DIR, '..', '..', 'corpus', 'units', '07-amco-housekeeping', 'expected.json')
  const data = JSON.parse(readFileSync(path, 'utf8')) as { cells: Record<string, string> }
  // Hours are summed as decimals (INV-5), never JS numbers, and returned in Dec's canonical
  // form so they compare with AMCO_GOLDEN's strings ('2071', '8655.5') — the wave-0 version
  // summed Numbers and printed toFixed(1), which answered '2071.0' (wave-1 review, 23 Sep 2026).
  const sum = (suffix: string): string => {
    let total = new Dec(0)
    for (const [key, value] of Object.entries(data.cells)) {
      if (key.endsWith(`:${suffix}`)) total = total.plus(value)
    }
    return total.toString()
  }
  return { reg: sum('REG'), ot: sum('OT'), oth: sum('OTH') }
}

export const AMCO_PERIOD = '2026-07'
export const AMCO_DEPARTMENT_CODE = 'AMCO-HK'
export const AMCO_PERSON_COUNT = 51
export const AMCO_DAY_COUNT = 31

/**
 * The golden figures, each pinned to its source (CONVENTIONS §5):
 *   · OT 2,071 h, OT-Holiday 1,759 h — gate.md:14 and the corpus unit's per-person cells
 *     (`api/test/corpus/units/07-amco-housekeeping/expected.json`, sum of `:OT`/`:OTH`).
 *   · computed 12,485.5 vs signed 12,484.9 — gate.md:14; the 0.6 h defect is the three
 *     «6.3»/«4.3» cells (2 × +0.2 + 1 × +0.2).
 *   · the five Fridays carry only OT-Holiday — gate.md:14.
 */
export const AMCO_GOLDEN = {
  ot_hours: '2071',
  overtime_holiday_hours: '1759',
  regular_hours: '8655.5',
  computed_total_hours: '12485.5',
  signed_paper_total_hours: '12484.9',
  parse_defect_hours: '0.6',
  fridays: ['2026-07-03', '2026-07-10', '2026-07-17', '2026-07-24', '2026-07-31'] as const,
  /** The three paper cells written «6.3»/«4.3» that mean 6:30/4:30 (Excel 6.5/4.5). */
  decimal_cells: [
    { date: '2026-07-02', employee_no: 13, printed: '6.3', parsed: '6.5' },
    { date: '2026-07-02', employee_no: 12, printed: '4.3', parsed: '4.5' },
    { date: '2026-07-28', employee_no: 13, printed: '6.3', parsed: '6.5' },
  ] as const,
  /** day 4, worker #25: the Excel/paper pin (8.0 + 1.0 OT) the band formula misses. */
  day4_worker25: {
    date: '2026-07-04',
    employee_no: 25,
    in: '09:00',
    out: '19:00',
    regular: '8.0',
    ot: '1.0',
    band_only_ot: '2',
  },
} as const

/**
 * AMCO's resolved `classification_source` v3 parameters (spec §2.4; R-4): the bands from
 * the contract term, Friday (ISO 5) as holiday, `regular_hours` 8 as a PARAMETER (the
 * day-4/#25 pin decides the OT formula in T06), and the parser's `hh:mm`/0.1 settings.
 */
export const AMCO_CHECKOUT_PARAMS: ClassificationSourceParameters = {
  enabled: true,
  source: 'checkout_threshold',
  standard_day_hours: '10',
  checkout_bands: [
    { at: '19:00', ot_hours: '2' },
    { at: '20:00', ot_hours: '3' },
  ],
  night_bands: [
    { from: '20:00', to: '07:00', ot_hours: '2' },
    { from: '20:00', to: '08:00', ot_hours: '3' },
  ],
  regular_hours: '8',
  weekday_as_holiday: [5],
  partial_hour_unit: '0.1',
  time_parsing: 'hh:mm',
  calendar_base: 'roster_comparison',
  date_overrides: [],
}

/** The `calendar` source parameters (spec §2.4): all actual hours of a declared weekday. */
export const CALENDAR_PARAMS: ClassificationSourceParameters = {
  ...AMCO_CHECKOUT_PARAMS,
  source: 'calendar',
  calendar_base: 'roster_comparison',
  date_overrides: [],
}

/* ────────────────────────────────────────────── clock parsing and DayInput */

/** `"HH:MM"` → integer seconds. Throws on anything that is not clock notation. */
export function hhmmToSeconds(text: string): number {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text)
  if (!match) throw new Error(`hhmmToSeconds: "${text}" is not HH:MM clock notation`)
  return (Number(match[1]) * 60 + Number(match[2])) * 60
}

/** Asia/Amman instant for an entry date and a wall-clock time (UTC+03:00, no DST since 2022). */
export function ammanInstant(date: string, clock: string): string {
  return `${date}T${clock}:00+03:00`
}

/**
 * Build the `DayInput` one AMCO paper row hands `firstPass`: actual seconds are the paper's
 * working + OT (already rounded at station D), the roster cover is the grid's modal work day
 * (10 h), and the in/out instants are on the entry date in Asia/Amman.
 */
export function amcoDayInput(row: AmcoRow, date: string, coverSeconds = 10 * 3600): DayInput {
  const actualSeconds =
    (row.working === null ? 0 : Math.round(Number(row.working) * 3600)) +
    (row.ot === null ? 0 : Math.round(Number(row.ot) * 3600))
  return {
    actualSeconds,
    roster: { kind: 'work', seconds: coverSeconds },
    standardDaySeconds: null,
    entryDate: date,
    weekday: isoWeekday(date),
    ...(row.in === null ? {} : { inAt: ammanInstant(date, row.in) }),
    ...(row.out === null ? {} : { outAt: ammanInstant(date, row.out) }),
    calendarFlags: { recognisedPublicHoliday: false },
  }
}

/* ──────────────────────────────────────────────────── the R-1 mapping */

/**
 * R-1's bucket→class mapping, the billing writer's contract:
 *   regular := basic · overtime := authorised OT · held := unauthorised OT ·
 *   overtime_holiday := holiday + restDay.
 * The `Buckets` a pure source returns carry an unsplit `overtime`; the persisted
 * `day_classification` row carries the split, which is what the writer reads.
 */
export function billingMappingOfDay(day: {
  basic_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
}): {
  regular_seconds: number
  overtime_seconds: number
  overtime_holiday_seconds: number
  held_overtime_seconds: number
} {
  return {
    regular_seconds: day.basic_seconds,
    overtime_seconds: day.authorised_overtime_seconds,
    overtime_holiday_seconds: day.holiday_seconds + day.rest_day_seconds,
    held_overtime_seconds: day.unauthorised_overtime_seconds,
  }
}

/** The BR-1 continuity identity, asserted as a value: basic+ot+rest+holiday === actual. */
export function sourceContinuityHolds(actualSeconds: number, buckets: Buckets): boolean {
  return buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday === actualSeconds
}

/* ───────────────────────────────────────────────────── the world builders */

export type EngineSubject = {
  org: OrgFixture
  lookups: LookupsFixture
  person: PersonFixture
  contract: ContractFixture
}

/**
 * The SUBJECT of a billing spec: one client/contract, its catalogue, one person and one
 * employment contract carrying the billing title. It writes NO billing row — the run under
 * test is the only thing allowed to (CONVENTIONS §5).
 */
export async function seedEngineSubject(options: {
  n?: number
  nameAr?: string
  billingRate?: string | null
  /** Default `true`; `false` keeps the catalogue's unpriced grade for negative controls. */
  billingReady?: boolean
  /** An explicit title override, including `null` for the missing-title negative control. */
  billingTitleId?: string | null
  payRate?: string
  attendanceType?: 'شهري' | 'شفتات' | 'يوميات' | 'مقطوع'
  effectiveFrom?: string
  departmentId?: string | null
} = {}): Promise<EngineSubject> {
  const n = options.n ?? 1
  const org = await seedOrgFixture({ n })
  const lookups = await seedLookupsFixture({
    n,
    commercialContractId: org.commercialContractId,
    // A draft list never prices (the wave-1 ruling on «in force»): the priced world's list is active.
    priceListStatus: 'active',
  })
  const person = await seedPersonFixture({ n, nameAr: options.nameAr })
  const contract = await seedBillingReadyContractFixture({
    lookups,
    billingReady: options.billingReady ?? true,
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: options.departmentId === undefined ? org.openDepartmentId : options.departmentId,
    workPackageId: org.workPackageId,
    jobTitleId: lookups.jobTitleIds[0],
    billingTitleId: options.billingTitleId === undefined ? lookups.billingTitleId : options.billingTitleId,
    billingRate: options.billingRate ?? null,
    attendanceType: options.attendanceType ?? 'شهري',
    payRate: options.payRate,
    effectiveFrom: options.effectiveFrom,
  })
  return { org, lookups, person, contract }
}

export type SeededAttendance = {
  id: string
  personId: string
  employmentContractId: string
  siteId: string
  departmentId: string
  entryDate: string
  payableSeconds: number
}

/**
 * Insert a day of `attendance_record` rows (the SUBJECT of a run) with the paper's
 * in/out instants as `manual_in_at`/`manual_out_at`. `payable_seconds` is written under the
 * payable-recompute setting the phase-3 helper uses (0301's guard).
 */
export async function seedAttendanceDays(options: {
  contract: ContractFixture
  days: ReadonlyArray<{
    date: string
    payableSeconds: number
    inAt?: string
    outAt?: string
    billable?: boolean
    costChargedToDepartmentId?: string | null
  }>
  sourceFlag?: 'آلي' | 'يدوي' | 'مقترح' | 'مرحّل'
}): Promise<SeededAttendance[]> {
  // Direct service specs need the same workflow-owned read-only predicate port that the
  // production WorkflowModule registers. Approval itself remains explicit through
  // completeDepartmentDaysFixture.
  registerApprovalFixtureHooks()
  const siteId = options.contract.siteId
  const departmentId = options.contract.departmentId
  if (departmentId === null) {
    throw new Error('seedAttendanceDays: the contract carries no department_id (0301 grid)')
  }
  const client = await ownerPool().connect()
  const seeded: SeededAttendance[] = []
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    // PD-673 R1: one lookup for the whole batch, and only because a `supervisor_typed` /
    // `roster_suggestion_accepted` segment must name a real accepting user (1150:154-160,
    // enforced as a trigger so pre-cut-over rows keep updating). A machine day names nobody.
    const { rows: acceptorRows } = await client.query<{ id: string }>(
      `SELECT ua.id FROM user_account ua
         JOIN employment_contract ec ON ec.legal_entity_id = ua.legal_entity_id
        WHERE ec.id = $1 AND ua.realm = 'staff' AND ua.status = 'active'
        ORDER BY ua.created_at LIMIT 1`,
      [options.contract.id],
    )
    const acceptedById: string | null = acceptorRows[0]?.id ?? null
    for (const day of options.days) {
      const id = `ATR-P7T04A-${options.contract.id.slice(-8)}-${day.date}`
      // PD-673 R1: the day's COMPLETE SEGMENT, written before the record that sums it. The
      // paper's instants are the segment's instants — this helper has always taken `inAt`/
      // `outAt` and put them in `manual_in_at`/`manual_out_at`, which is R1's shape stored in
      // the wrong column: PD-108/PD-12 make a from-to entry a real `punch_pair`, and
      // `attendance_record_has_effective_segment` (1150:342-375) refuses a record without one
      // at COMMIT once WS-F's cut-over date is set. `origin` follows `sourceFlag`: these are
      // hand-entered days («يدوي» is the default here), so they are `supervisor_typed` and
      // carry an acceptor.
      const needsAcceptor = (options.sourceFlag ?? 'يدوي') !== 'آلي'
      let pairId: string | null = null
      const hasClocks = day.inAt !== undefined && day.outAt !== undefined
      if (day.payableSeconds > 0 || hasClocks) {
        const inAt =
          day.inAt ?? new Date(new Date(`${day.date}T20:00:00+03:00`).getTime() - day.payableSeconds * 1000).toISOString()
        const outAt = day.outAt ?? `${day.date}T20:00:00+03:00`
        if (needsAcceptor && acceptedById === null) {
          throw new Error(
            `seedAttendanceDays: ${options.contract.id} on ${day.date} is a ${options.sourceFlag ?? 'يدوي'} ` +
              'day, so its segment is supervisor_typed and must record an accepting user (PD-673 R1, ' +
              'enforced by punch_pair_acceptance_is_recorded). No active staff account exists in this ' +
              "legal entity — seed one, or pass sourceFlag 'آلي' for a machine day that needs no acceptor.",
          )
        }
        pairId = `PPR-P7T04A-${options.contract.id.slice(-8)}-${day.date}`
        await client.query(
          `INSERT INTO punch_pair
             (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
              in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
              person_id, employment_contract_id, created_by, accepted_by, accepted_at)
           VALUES ($1, (SELECT legal_entity_id FROM employment_contract WHERE id = $2), NULL, NULL,
                   NULL, NULL, $3::timestamptz, $4::timestamptz, $5::date,
                   EXTRACT(EPOCH FROM ($4::timestamptz - $3::timestamptz))::int,
                   $6, $7, $8, $9, $2, $10, $11, $12::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [
            pairId,
            options.contract.id,
            inAt,
            outAt,
            day.date,
            needsAcceptor ? 'manual' : 'state_machine',
            needsAcceptor ? 'supervisor_typed' : 'device',
            needsAcceptor ? 'manual' : 'machine',
            options.contract.personId,
            'p7-t04a-fixture',
            acceptedById,
            needsAcceptor ? `${day.date}T21:00:00+03:00` : null,
          ],
        )
      }
      await client.query(
        `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
            captured_at, device_seconds, payable_seconds, source_flag, manual_in_at, manual_out_at,
            billable, cost_charged_to_department_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7::timestamptz, $8, $9, $10,
                 $11::timestamptz, $12::timestamptz, $13, $14, $15)
         ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
        [
          id,
          options.contract.personId,
          options.contract.id,
          siteId,
          departmentId,
          day.date,
          `${day.date}T20:00:00+03:00`,
          day.payableSeconds,
          day.payableSeconds,
          options.sourceFlag ?? 'يدوي',
          day.inAt ?? null,
          day.outAt ?? null,
          day.billable ?? true,
          day.costChargedToDepartmentId ?? null,
          'p7-t04a-fixture',
        ],
      )
      seeded.push({
        id,
        personId: options.contract.personId,
        employmentContractId: options.contract.id,
        siteId,
        departmentId,
        entryDate: day.date,
        payableSeconds: day.payableSeconds,
      })
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
  return seeded
}

/**
 * Seed a roster cover for the contract over a month (the SUBJECT's roster). Delegates to
 * phase 2's helper so the pattern/precedence is not re-implemented here.
 */
export async function seedRoster(contractId: string, period: string, hours: number): Promise<void> {
  await seedRosterCoverFixture({ contractIds: [contractId], period, hours })
}

/**
 * A whole month of attendance for one contract, with the AMCO-shaped in/out per day, keyed
 * by the paper's working/OT. Used by K4 after seeding the AMCO persons.
 */
export async function seedMonthOfAttendance(options: {
  contract: ContractFixture
  period: string
  perDay: (date: string) => { payableSeconds: number; inAt?: string; outAt?: string }
}): Promise<SeededAttendance[]> {
  const [year, month] = options.period.split('-')
  if (!year || !month) throw new Error(`seedMonthOfAttendance: ${options.period} is not yyyy-MM`)
  const length = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()
  const days = Array.from({ length }, (_, index) => {
    const date = dateOf(options.period, index + 1)
    return { date, ...options.perDay(date) }
  })
  return seedAttendanceDays({ contract: options.contract, days })
}

/**
 * A `day_classification` row (phase 4's OUTPUT) seeded as the SUBJECT of the billing writer
 * spec — never as its outcome. Satisfies 0400's continuity/authorisation CHECKs by
 * construction.
 */
export async function seedDayClassificationRows(
  rows: ReadonlyArray<{
    id: string
    attendanceRecordId: string
    employmentContractId: string
    personId: string
    entryDate: string
    rosterSeconds: number | null
    rosterDayKind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
    basicSeconds: number
    overtimeSeconds: number
    restDaySeconds: number
    holidaySeconds: number
    authorisedOvertimeSeconds: number
    unauthorisedOvertimeSeconds: number
    classificationSource: 'roster_comparison' | 'checkout_threshold' | 'calendar'
    ruleSetId: string
    ruleSetVersion: number
  }>,
): Promise<void> {
  const first = rows[0]
  if (!first) return
  // 0402 gives `computed_by_run_id` a FK to classification_run, so the fixture seeds the run
  // that (in production) produced these rows. One run covers the whole sample.
  const runId = 'CRUN-P7T04A'
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id, finished_at)
     VALUES ($1, 'contract', $2, $3, 'manual', 'complete', $4, now())
     ON CONFLICT (id) DO NOTHING`,
    [runId, first.employmentContractId, first.entryDate.slice(0, 7), first.ruleSetId],
  )
  // A persisted row names the system rule set that GOVERNS its date — the only set the runner
  // (`resolveActiveRuleSet`) ever stamps. Coverage reads a row stamped with any other set as
  // rule-set drift (classification freshness, 1102), so the fixture stamps the governing set
  // when one exists and falls back to the named one (a draft) only when none does.
  for (const row of rows) {
    await ownerPool().query(
      `WITH governing AS (
         SELECT rs.id, rs.version
           FROM rule_set rs
           JOIN employment_contract ec ON ec.id = $3 AND rs.legal_entity_id = ec.legal_entity_id
          WHERE rs.kind = 'system' AND rs.status IN ('active', 'superseded')
            AND rs.effective_from <= $5::date
            AND (rs.effective_to IS NULL OR $5::date < rs.effective_to)
          LIMIT 1
       )
       INSERT INTO day_classification
         (id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds,
          authorised_overtime_seconds, unauthorised_overtime_seconds,
          rule_set_id, rule_set_version, classification_source, qualifies_as_worked_day,
          resolved_multipliers, input_hash, computed_by_run_id)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12, 0,
               $13, $14,
               COALESCE((SELECT id FROM governing), $15::text),
               COALESCE((SELECT version FROM governing), $16::int),
               $17, true, '{}'::jsonb, $18, $19)`,
      [
        row.id,
        row.attendanceRecordId,
        row.employmentContractId,
        row.personId,
        row.entryDate,
        row.rosterSeconds,
        row.rosterDayKind,
        row.basicSeconds +
          row.overtimeSeconds +
          row.restDaySeconds +
          row.holidaySeconds,
        row.basicSeconds,
        row.overtimeSeconds,
        row.restDaySeconds,
        row.holidaySeconds,
        row.authorisedOvertimeSeconds,
        row.unauthorisedOvertimeSeconds,
        row.ruleSetId,
        row.ruleSetVersion,
        row.classificationSource,
        `p7t04a-${row.id}`,
        runId,
      ],
    )
  }
}

/**
 * Moves a seeded record's payable as the payable layer would (0301's guard admits a write
 * under `tajwal.payable_recompute`). A spec that rewrites a day's classified hours calls it
 * so the day stays current: 0408 reads `actual_seconds ≠ payable_seconds` as stale, and a
 * billing run refuses a stale day (PD-543).
 */
export async function setPayableSeconds(recordId: string, seconds: number): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query('UPDATE attendance_record SET payable_seconds = $2 WHERE id = $1', [recordId, seconds])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

/* ────────────────────────────────────────────────── row hashing (gate :18) */

/**
 * A stable hash over the payroll tables' rows, so gate :18 can prove a billing re-run
 * touches NOTHING in payroll. Every row of the named tables is serialised in a fixed order
 * and hashed; two hashes differing means a row was inserted, deleted or changed.
 */
export async function payrollRowHash(): Promise<string> {
  const hash = createHash('sha256')
  for (const table of ['payslip', 'payslip_line', 'rest_entitlement']) {
    const { rows } = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY to_jsonb(t)::text`,
    )
    hash.update(table)
    for (const row of rows) hash.update(row.row)
  }
  return hash.digest('hex')
}

/** A `WriteContext` for an in-process service call. */
export function writeCtx(overrides: Partial<WriteContext> = {}): WriteContext {
  return {
    actorId: 'p7-t04a',
    actorRole: 'commercial_owner',
    realm: 'staff',
    requestId: 'p7-t04a-engine',
    ...overrides,
  }
}
