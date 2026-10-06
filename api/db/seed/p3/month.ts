import { SEED_PERIOD, DEVICES, EMPLOYEES, daysInMonth, isoDay, seeded } from '@tajwal/seed-data'
import {
  isLegacyUnconfirmedSystemRoundingDefault,
  ROUNDING_STEP_SECONDS,
  roundingParameters,
  type RoundingGranularity,
} from '@tajwal/contracts'
import { appPool } from '../../../src/platform/db/pool.js'
import { employmentContractId } from '../p1/keys.js'
import { ownerPool } from '../owner-pool.js'
import { SEED_ACTOR, attendanceRecordId, importBatchId, punchEventId, punchPairId, storedObjectKey } from './keys.js'
import { placeholderSha256, placeholderSizeBytes } from './placeholders.js'

/**
 * `loadAttendanceMonth()` — one generated month (`SEED_PERIOD`, آب 2026) of
 * `punch_event → punch_pair → attendance_record` for the ~259 seeded employment
 * contracts (`packages/seed-data` `EMPLOYEES`, phase-1 spec §6). Migrations 0300/0301.
 *
 * FIVE RULES SHAPE EVERY LINE BELOW, and each is a real constraint this module lost
 * an argument with, not a style preference:
 *
 *   PRD-INV-7   A day nothing was captured for gets NO `attendance_record` — the T-1
 *               grid renders it blank. A day something WAS captured for, even a zero
 *               (نظام يقترح ولم يُلتقط شيء بعد، or hours captured but not yet accepted
 *               on a rest day) is a ROW with `payable_seconds = 0`. Both shapes are
 *               seeded on purpose, in the same month, so a reviewer sees the
 *               difference rather than reading about it (see the work-day branches
 *               inside `loadAttendanceMonth`'s per-contract loop, and their comments).
 *   BR-5        A shift belongs to the day it STARTED. `شفتات` contracts rotate
 *               day/night shifts (`pushDeviceDay`'s `night` flag); a night shift's
 *               `entry_date` is the evening it began, and `crosses_midnight` is left
 *               to the GENERATED column — this module never writes it. One contract's
 *               31 Aug is FORCED into a night shift (`crossingContractId`) so the
 *               month-boundary case (31 Aug → 1 Sep) is never left to chance the way
 *               every other night shift is.
 *   PD-110      `payable_seconds` is refused outside a transaction that has declared
 *               `tajwal.payable_recompute = on` (0301's guard trigger). This seed IS
 *               standing in for the payable layer — there is no separate rounding run
 *               afterwards — so `insertAttendanceRecords` declares the flag once for
 *               the whole batched insert (option (b) of the two the guard allows) and
 *               says so at the call site, rather than working around the trigger.
 *               STATION D (`punch_pair.duration_seconds`'s own 0300 comment: "Rounding
 *               is station D and lives in one place") is simulated by this seed through
 *               `roundPayable()`, which reads the ACTIVE system policy. PD-697 makes the
 *               default `exact_minutes` (one second), so seeded payable seconds stay exact;
 *               only an explicitly configured rounding rule changes them. Configured modes
 *               remain symmetric nearest, never floor or ceil. `device_seconds` stays exact
 *               either way. A future real payable layer replaces `roundPayable()`; until
 *               then this is the one place in the seed that derives the seeded payable value.
 *   PD-109      `out_of_roster` is set by a STATEMENT trigger over 0299's
 *               `rostering_day()`, running AFTER this module's own INSERT. This
 *               module never computes or writes the column; it seeds a handful of
 *               real out-of-roster days (the loop's non-`work`-day branch, below —
 *               a device capture on a day `rostering_day()` says is not `work`) and
 *               leaves `out_of_roster_accepted_by` NULL so §5.3.8's acceptance step
 *               has something real to accept.
 *   roster-aware Every work day's existence AND length comes from 0299's
 *               `rostering_day()`, called ONCE for every contract over the whole
 *               month (P3-T00b's whole point — a second calendar invented here would
 *               make المطلوب and الفعلي incomparable). `rostering_day()` does not
 *               expose a shift's START time, only its `day_kind` and total seconds —
 *               so the day/night placement that produces midnight crossings is this
 *               module's own fabrication, not a roster fact, and is documented as
 *               such at `pushDeviceDay`.
 *
 * FIVE MORE FIXES FROM THE ADVERSARIAL PASS, each driven off real seed-data rather than
 * a special case for the one row that happens to trigger it today:
 *
 *   provenance    `insertImportBatches()` writes `csv_upload`, not `biotime_pull` — the
 *                 estate has no working credentials anywhere (`p3/devices.ts`'s header),
 *                 so a scheduler could never have completed eight pulls; what reaches
 *                 this system with no credentials is a file a site sent, so that is what
 *                 the month's own batches say arrived, `stored_object` placeholder and
 *                 derived checksum included, `p3/imports.ts`'s own shape reused rather
 *                 than reinvented.
 *   dark device   A device `DEVICES` marks `status: 'صامت'` stops producing `punch_event`
 *                 rows after its own `lastPull` date (`darkDeviceCutoffDate`, read off
 *                 `DEVICES` — never a hard-coded serial); a work day past that cutoff
 *                 falls through to يدوي, which is the honest reading of a silent device
 *                 (a supervisor types the hours because the machine did not report them).
 *   manual pairs  `pushManual()` now SYNTHESISES a `punch_pair` (`pairing_method =
 *                 'manual'`, `confidence = 'manual'`, NULL event ids, PD-12/PD-108) —
 *                 the from-to entry IS a pair with no events behind it, not a pair-less
 *                 attendance row; the entry-day rule and the night/day split both read
 *                 `punch_pair`, and had nothing to read before this fix.
 *   dual-site     The ~8% of employees with a second, different-site contract
 *                 (`p1/keys.ts`-derived `is_primary`) get the SECOND contract seeded
 *                 only on a day the PRIMARY's own roster does not already give a work
 *                 day — never both on the same day. Deliberate: the seeded month
 *                 contains no `geographic_implausibility` / `over_16h_person_day` by
 *                 construction; the ones T-7 shows come from `p3/queue.ts`'s own seeded
 *                 items and the real detector, not from an accident of generation.
 *   exempt+rest   `contract.fingerprintExempt` now also gates the rest-day
 *                 out-of-roster branch and the month-crossing candidate filter, not only
 *                 the work-day branch — a person on «الدوام بالكشف اليدوي» never gets a
 *                 device punch, on any kind of day.
 *
 * THE POPULATION IS THE 240-PERSON CORPUS, NOT `employment_contract` WHOLESALE. The
 * table also carries the ten `p1/witnesses.ts` case-study contracts (A1's four ID
 * chains, A2's swapping rates, A8's rate-change memo day, …), each built around
 * specific facts a random month of attendance would only muddy. `expectedContractIds`
 * below is exactly `EMPLOYEES.flatMap(e => e.contracts)`, run through the SAME
 * `employmentContractId()` phase 1 used, so this loader asks the database for those
 * rows rather than re-deriving site/department and risking the drift
 * `p2/calendar.ts`'s `yearlyPlanId()` comment warns about.
 *
 * Nothing here calls `ulid()`, `crypto.randomUUID()`, `Math.random()`, `Date.now()` or
 * bare `new Date()`. Every id is `seedId`-derived (`./keys.js`); every timestamp is
 * built from `SEED_PERIOD` through `ammanInstant()`/`addDaysStr()` below, including
 * the audit columns (`created_at`, `imported_at`, `captured_at`) — a DEFAULT now() on
 * any of them would make `pnpm db:seed` answer differently depending on when it ran,
 * which is exactly what `gates/p3/seed-idempotent.spec.ts`'s from-scratch case exists
 * to catch.
 */

// ---------------------------------------------------------------- Amman wall clock
//
// Jordan abolished the seasonal clock change in October 2022 and has run permanent
// UTC+3 since — so every instant in this seed's window (August 2026) converts with a
// fixed offset. No Intl/tz-database read, so nothing here can answer differently on a
// different host, which a `toLocaleString`-style conversion could.

const AMMAN_OFFSET_HOURS = 3

/** An Asia/Amman wall-clock instant, as the UTC ISO string Postgres will store it as.
 *  `hour`/`minute` may be negative or ≥ their normal range — callers doing shift
 *  arithmetic (a night shift starting at 18:00 the day before) pass exactly that, and
 *  `Date.UTC` normalises it into the right neighbouring day. */
function ammanInstant(date: string, hour: number, minute: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, hour - AMMAN_OFFSET_HOURS, minute, 0)).toISOString()
}

/** `epochMs` of an `ammanInstant()`/`addSeconds()` string, for shift-duration arithmetic. */
function addSeconds(instant: string, seconds: number): string {
  return new Date(Date.parse(instant) + seconds * 1000).toISOString()
}

/** `YYYY-MM-DD` + n calendar days (civil arithmetic; matches `p2/calendar.ts` and
 *  `p2/patterns.ts`'s own `addDaysStr`, reimplemented here rather than shared because
 *  every loader in this seed keeps this four-line helper to itself). */
function addDaysStr(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + n)).toISOString().slice(0, 10)
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

const PERIOD_START = `${SEED_PERIOD.year}-${pad2(SEED_PERIOD.month)}-01`
const PERIOD_DAYS = daysInMonth(SEED_PERIOD.year, SEED_PERIOD.month)
const PERIOD_END = isoDay(SEED_PERIOD.year, SEED_PERIOD.month, PERIOD_DAYS)
/** One day past the period — the exclusive upper bound `effective_to` and the
 *  contract-window comparisons below are written against (0103's `daterange(…, '[)')`). */
const NEXT_PERIOD_START = addDaysStr(PERIOD_END, 1)

// -------------------------------------------------------------------- the day mix
//
// rule 5's "believable mix" and rule 1's blank-vs-zero pair, as one random draw's
// thresholds, checked in order. What's left over from the roll (~80.5 %) is آلي, the
// device-backed majority — there is no `P_AUTO` constant because it is never compared
// against, only produced by falling through the three checks above it.
//
// MINOR (found in review): that ~80.5 / 12 / 3 split is the roll's OWN arithmetic, not
// what the seeded database actually contains — a contract with no usable badge, a
// fingerprint-exempt contract, and (since this round) a dark-device work day are all
// FORCED to يدوي regardless of the roll (`goManual`, below), which the naive arithmetic
// does not account for. MEASURED against the seeded database, 2026-09-04, one
// `GROUP BY source_flag` over `attendance_record` after `pnpm db:reset && pnpm db:seed`:
// آلي 78.62 % (4770), يدوي 18.58 % (1127), مقترح 2.80 % (170) — 6067 rows. يدوي is
// meaningfully higher than the roll alone implies; if the constants above ever change,
// re-run that query rather than trusting this comment's numbers or the roll's.

/** Nothing captured — PRD-INV-7's blank cell. No row, not a zero. */
const P_ABSENT = 0.045
/** «مقترح»: the roster's own number, nothing captured yet — device_seconds = 0,
 *  payable_seconds = 0, a RECORDED zero (the other half of rule 1's pair). */
const P_SUGGESTED = 0.03
/** «يدوي»: a supervisor's from-to entry, no device behind it. */
const P_MANUAL = 0.12
/** rule 4's "a handful" — a device capture on a day `rostering_day()` will mark
 *  `out_of_roster`, left unaccepted. Applied per (contract, non-work day); with ~259
 *  contracts × ~9 non-work days/month this lands in the low tens, not per-contract. */
const P_WORKED_ON_REST_DAY = 0.006

/** `شفتات` night shifts are what produces BR-5 crossings across the corpus (not only
 *  on the forced boundary day) — rolled only for a shift this long, so an 8h `يوميات`
 *  contract never gets "night-shifted" into an implausible schedule. */
const LONG_SHIFT_SECONDS = 10 * 3600
const NIGHT_ROLL = 0.45

/** Device-punch start times drift from the nominal hour; ±25 minutes is a device
 *  queue's worth of jitter, not a different shift. */
const DAY_START_JITTER_MIN = 25
/** Fallback shift length on a `work` day whose `roster_seconds` is somehow absent —
 *  pattern_day's own CHECK (0200) makes this unreachable in practice; it exists so a
 *  future roster gap fails soft here rather than inserting a NULL duration. */
const DEFAULT_SHIFT_SECONDS: Record<string, number> = {
  'شفتات': 12 * 3600,
  'شهري': 8 * 3600,
  'يوميات': 8 * 3600,
  'مقطوع': 8 * 3600,
}
/** A worked rest day gets a plain day shift — nobody is rostered onto a night shift
 *  on their day off, that would BE a roster assignment. */
const REST_DAY_SECONDS = 8 * 3600

// ------------------------------------------------------------------------ queries

type ContractRow = {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  attendanceType: string
  overtimeEligible: boolean
  effectiveFrom: string
  effectiveTo: string | null
  fingerprintExempt: boolean
  /** `employment_contract.is_primary` (0103) — `employees.ts`'s own `Contract.primary`,
   *  written by `p1/persons.ts` and read back here rather than re-derived, for the same
   *  reason `p2/calendar.ts`'s `yearlyPlanId()` comment gives for every other column on
   *  this row: two loaders deriving "which contract is primary" independently is how
   *  they eventually disagree. Used by the dual-site exclusivity rule (this file's
   *  header) to find, for a SECONDARY contract, the PRIMARY one at the same person. */
  isPrimary: boolean
}

/** The EMPLOYEES-derived contracts, read back from the table phase 1 wrote — never
 *  re-derived (`p2/calendar.ts`'s `yearlyPlanId()` comment is the reason why). The
 *  `WHERE id = ANY` scopes strictly to `EMPLOYEES`' ~259 contracts, deliberately
 *  excluding `p1/witnesses.ts`'s ten case-study contracts (see this file's header). */
async function loadContracts(): Promise<ContractRow[]> {
  const expectedIds = EMPLOYEES.flatMap((e) => e.contracts.map((c) => employmentContractId(c.id)))
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
    attendance_type: string
    overtime_eligible: boolean
    effective_from: string
    effective_to: string | null
    fingerprint_exempt: boolean
    is_primary: boolean
  }>(
    `SELECT ec.id, ec.person_id, ec.site_id, ec.department_id, ec.attendance_type,
            ec.overtime_eligible,
            ec.effective_from::text, ec.effective_to::text, p.fingerprint_exempt, ec.is_primary
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.id = ANY($1::text[])
      ORDER BY ec.id`,
    [expectedIds],
  )
  if (rows.length !== expectedIds.length) {
    throw new Error(
      `loadAttendanceMonth: expected ${expectedIds.length} EMPLOYEES contracts in employment_contract, ` +
        `found ${rows.length} — did p1/persons.ts's loadPersons() run first?`,
    )
  }
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    siteId: r.site_id,
    departmentId: r.department_id,
    attendanceType: r.attendance_type,
    overtimeEligible: r.overtime_eligible,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    fingerprintExempt: r.fingerprint_exempt,
    isPrimary: r.is_primary,
  }))
}

/** `site.id → site.code`, for a readable import-batch key (`attendance-2026-08:CEM`
 *  rather than the hashed site id) and for `usableBadge()`'s device/site match below. */
async function loadSiteCodes(): Promise<Map<string, string>> {
  const { rows } = await ownerPool().query<{ id: string; code: string }>(`SELECT id, code FROM site`)
  return new Map(rows.map((r) => [r.id, r.code]))
}

type Badge = { badge: string; deviceSerial: string }

/** One badge per person — the EARLIEST-registered one (`ORDER BY valid_from`), which
 *  is always the `<SITE>-DEV-01` badge `employees.ts` gives everyone; the ~18 % second
 *  badge (`<SITE>-DEV-02`) is a real alternate device this generator does not need to
 *  model. Scoped to the same person ids `loadContracts()` already validated, so a
 *  witness's badges never enter this map either. */
async function loadPrimaryBadges(personIds: readonly string[]): Promise<Map<string, Badge>> {
  if (personIds.length === 0) return new Map()
  const { rows } = await ownerPool().query<{ person_id: string; badge: string; device_serial: string | null }>(
    `SELECT DISTINCT ON (person_id) person_id, value AS badge, scope_device_serial AS device_serial
       FROM person_identifier
      WHERE kind = 'client_badge' AND person_id = ANY($1::text[])
      ORDER BY person_id, valid_from, value`,
    [personIds],
  )
  const out = new Map<string, Badge>()
  for (const r of rows) {
    if (r.device_serial) out.set(r.person_id, { badge: r.badge, deviceSerial: r.device_serial })
  }
  return out
}

type RosterCell = { dayKind: string | null; rosterSeconds: number | null }

/** ONE call for every contract over the whole month — `rostering_day()`'s own header:
 *  the cost is a month per call, so a per-contract or per-day loop here would be
 *  exactly the N× re-walk it warns against. Keyed `${contractId}|${date}` because a
 *  composite-key Map is simpler than a nested one for a lookup this shaped. */
async function loadRoster(contractIds: readonly string[]): Promise<Map<string, RosterCell>> {
  const { rows } = await ownerPool().query<{ employment_contract_id: string; date: string; day_kind: string | null; roster_seconds: number | null }>(
    `SELECT employment_contract_id, date::text AS date, day_kind, roster_seconds
       FROM rostering_day($1::text[], $2::date, $3::date)`,
    [contractIds, PERIOD_START, PERIOD_END],
  )
  const out = new Map<string, RosterCell>()
  for (const r of rows) {
    out.set(`${r.employment_contract_id}|${r.date}`, { dayKind: r.day_kind, rosterSeconds: r.roster_seconds })
  }
  return out
}

/**
 * The ACTIVE system `rounding` policy (OD-6 / PD-697, PD-110's station D), read back
 * exactly the way `p3/queue.ts`'s `systemQueueSlaRule()` reads `queue_sla`: through
 * `appPool()` — this is a SELECT off `rule`/`rule_set`, not a write the app role is
 * refused — never `ownerPool()`, which stays reserved for the writes 0301's guard
 * actually gates. `seedSystemRuleSet()` (root `index.ts` step 9) seeds it on the
 * template's own defaults (`granularity = exact_minutes`, one-second precision), ACTIVE,
 * well before `seedPhase3()` runs, so this always finds exactly one row. The reader also
 * maps the frozen pre-OD-6 system seed marker to the no-rounding default without changing
 * that activated rule.
 */
async function systemRoundingRule(): Promise<{ granularity: RoundingGranularity; appliedPerDay: boolean }> {
  const { rows } = await appPool().query<{
    parameters: unknown
    notes: string | null
    scope_level: number
  }>(
    `SELECT r.parameters, r.notes, r.scope_level
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'
        AND r.kind = 'rounding' AND r.archived_at IS NULL`,
  )
  if (rows.length !== 1) {
    throw new Error(
      `loadAttendanceMonth: expected exactly one active system rounding rule, found ${rows.length} — ` +
        'did seedSystemRuleSet() run before loadAttendanceMonth()?',
    )
  }
  const parsed = roundingParameters.parse(rows[0]!.parameters)
  if (isLegacyUnconfirmedSystemRoundingDefault({
    scopeLevel: rows[0]!.scope_level,
    notes: rows[0]!.notes,
    parameters: parsed,
  })) {
    return { granularity: 'exact_minutes', appliedPerDay: true }
  }
  return { granularity: parsed.granularity, appliedPerDay: parsed.applied_at === 'per_day' }
}

/**
 * `Math.round(seconds / step) * step` is SYMMETRIC — nearest, never always up, never
 * always down — which is the one property `rounding.ts`'s own header says the enum
 * exists to guarantee (there is no `always_up`/`always_down` granularity to round
 * toward). Every duration here is already a non-negative integer number of seconds
 * (CONVENTIONS §3), so there is no sign to reason about and no float ever enters.
 */
function roundToStep(seconds: number, stepSeconds: number): number {
  return stepSeconds <= 1 ? seconds : Math.round(seconds / stepSeconds) * stepSeconds
}

// ------------------------------------------------------------------- row shapes

type PunchEventRow = {
  id: string
  batchId: string
  rowNo: number
  deviceSerial: string
  rawBadge: string
  punchedAt: string
  punchState: 'check_in' | 'check_out'
  personId: string
  entryDate: string
}

type PunchPairRow = {
  id: string
  /** NULL for a manual from-to entry (PD-12/PD-108) — `punch_pair_manual_has_no_events`
   *  (0300) requires it, and `punch_pair_in_event_complete` requires `inEventPunchedAt`
   *  NULL exactly when this is. */
  inEventId: string | null
  inAt: string
  /** NULL for a manual entry, same reasoning as `inEventId`. */
  outEventId: string | null
  outAt: string
  entryDate: string
  durationSeconds: number
  personId: string
  contractId: string
  /** NULL for a manual entry — nothing was imported, so nothing backs it (this file's
   *  header, "manual pairs"). */
  batchId: string | null
  pairingMethod: 'state_machine' | 'manual'
  confidence: 'machine' | 'manual'
}

type AttendanceRecordRow = {
  id: string
  personId: string
  contractId: string
  siteId: string
  departmentId: string | null
  entryDate: string
  deviceSeconds: number
  payableSeconds: number
  sourceFlag: 'آلي' | 'يدوي' | 'مقترح'
  punchPairId: string | null
  capturedAt: string
}

// ------------------------------------------------------------------------- writes

/** Every batch here is a spreadsheet; the bucket names what kind of object it is, the
 *  way `p3/imports.ts`'s own `IMPORT_BUCKET` names its (identical) placeholders. */
const IMPORT_BUCKET = 'attendance-imports'

/**
 * `import_batch` (one per site) AND the placeholder `stored_object` each one's
 * `source_file_key` points at — the generated month's OWN batches, not to be confused
 * with `p3/imports.ts`'s five `IMPORT_BATCHES` console-history rows, which carry no
 * punches at all (that file's own header says so, twice).
 *
 * `csv_upload`, NOT `biotime_pull` (MAJOR, this file's header, "provenance"). Every
 * device in this estate has `has_credentials = false` (`p3/devices.ts`'s header, PRD
 * §11.3) and every seeded `device_pull` for these same sites is `skipped_no_credentials`
 * (`p3/estate.ts`) — a scheduler that never had credentials could not have completed
 * eight successful pulls, `row_count = inserted_count ≈ 1000+` and all. With no
 * credentials anywhere, what actually reaches this system is a file a site SENT — PRD
 * §5.3's Excel/CSV upload path — so that is the provenance this batch claims: a
 * placeholder `stored_object` and a derived `checksum`, from `./placeholders.js` — the
 * one shared shape `p3/imports.ts`'s own import-batch files and `p3/authorisations.ts`'s
 * overtime PDFs already use, reused a third time here rather than invented again.
 */
async function insertImportBatches(
  siteIds: readonly string[],
  batchIdBySite: ReadonlyMap<string, string>,
  siteCodeById: ReadonlyMap<string, string>,
  rowCountBySite: ReadonlyMap<string, number>,
  periodKey: string,
): Promise<void> {
  if (siteIds.length === 0) return
  const importedAt = ammanInstant(NEXT_PERIOD_START, 6, 0)
  // 0304's own scheduler comment (device_pull.window_start/end): [first of month − 1
  // day, first of next month + 2 days], so a month-crossing night shift is never
  // outside the declared window. `NEXT_PERIOD_START + 2`, not `PERIOD_END + 2` — the
  // two differ by exactly the one day PERIOD_END (the month's LAST day) is short of
  // NEXT_PERIOD_START (the FIRST day of the next month); the arithmetic used to quote
  // this invariant and then compute the other one (found in review, MINOR (a)).
  const windowStart = addDaysStr(PERIOD_START, -1)
  const windowEnd = addDaysStr(NEXT_PERIOD_START, 2)
  const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

  const batchIds = siteIds.map((s) => batchIdBySite.get(s) as string)
  const counts = siteIds.map((s) => rowCountBySite.get(s) ?? 0)
  // ASCII, unique per site — a storage PATH (`p3/keys.ts`'s note on `stored_object.key`)
  // is better off staying ASCII even when it is only ever a stand-in.
  const objectNames = siteIds.map((s) => `attendance-${periodKey}-${siteCodeById.get(s) as string}.xlsx`)
  const objectKeys = objectNames.map((name) => storedObjectKey(IMPORT_BUCKET, name))
  const sha256s = batchIds.map((id, i) => placeholderSha256(`tajwal-seed:import-placeholder:${id}:${objectNames[i]}`))
  const sizes = counts.map((n) => placeholderSizeBytes(2048, 96, n))

  await ownerPool().query(
    // `stored_object` FIRST — `import_batch.source_file_key REFERENCES stored_object(key)`
    // (0300), the same ordering `p3/imports.ts`'s own header insists on for the identical
    // reason.
    `INSERT INTO stored_object
       (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by, uploaded_at)
     SELECT r.key, $2, r.sha256, r.size_bytes, $3, r.name, $4, $5::timestamptz
       FROM unnest($1::text[], $6::text[], $7::int[], $8::text[]) AS r(key, sha256, size_bytes, name)
     ON CONFLICT (key) DO NOTHING`,
    [objectKeys, IMPORT_BUCKET, contentType, SEED_ACTOR, importedAt, sha256s, sizes, objectNames],
  )

  await ownerPool().query(
    `INSERT INTO import_batch
       (id, site_id, source_kind, source_file_key, source_file_name, imported_by, imported_at,
        window_start, window_end, row_count, inserted_count, quarantined_count, status, checksum)
     SELECT r.id, r.site_id, 'csv_upload', r.key, r.name, $2, $3::timestamptz, $4::date, $5::date,
            r.n, r.n, 0, 'completed', r.sha256
       FROM unnest($1::text[], $6::text[], $7::int[], $8::text[], $9::text[], $10::text[])
            AS r(id, site_id, n, key, name, sha256)
       ON CONFLICT (id) DO NOTHING`,
    [batchIds, SEED_ACTOR, importedAt, windowStart, windowEnd, siteIds, counts, objectKeys, objectNames, sha256s],
  )
}

async function insertPunchEvents(rows: readonly PunchEventRow[]): Promise<void> {
  if (rows.length === 0) return
  await ownerPool().query(
    // §3.5 already ran, in effect: every punch here belongs to a known contract, so
    // this seed writes `resolved` directly rather than inserting `unresolved` and
    // relying on a resolution pass that has nothing left to decide. `created_at` is
    // `punched_at` itself — this synthetic corpus has no ingestion latency to model.
    `INSERT INTO punch_event
       (id, import_batch_id, source_row_no, device_serial, raw_badge, punched_at, punch_state,
        person_id, resolution_status, entry_date_provisional, created_at)
     SELECT r.id, r.batch_id, r.row_no, r.device_serial, r.raw_badge, r.punched_at::timestamptz,
            r.punch_state, r.person_id, 'resolved', r.entry_date::date, r.punched_at::timestamptz
       FROM unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::timestamptz[],
                   $7::text[], $8::text[], $9::date[])
            AS r(id, batch_id, row_no, device_serial, raw_badge, punched_at, punch_state,
                 person_id, entry_date)
     ON CONFLICT (id, punched_at) DO NOTHING`,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.batchId),
      rows.map((r) => r.rowNo),
      rows.map((r) => r.deviceSerial),
      rows.map((r) => r.rawBadge),
      rows.map((r) => r.punchedAt),
      rows.map((r) => r.punchState),
      rows.map((r) => r.personId),
      rows.map((r) => r.entryDate),
    ],
  )
}

async function insertPunchPairs(rows: readonly PunchPairRow[]): Promise<void> {
  if (rows.length === 0) return
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    // The deterministic QA seed is an explicit fixture writer and may materialize its
    // historical month inside a cloned DB whose accounting period is already closed.
    // Keep the guard active for ordinary writes; this transaction-local override is
    // scoped to this one seed insert and cannot leak through the owner pool.
    await client.query(`SELECT set_config('tajwal.closed_period_write', 'on', true)`)
    await client.query(
    // `crosses_midnight` is GENERATED (0300) — writing it is refused, so it is not in
    // this column list. `created_at` is `out_at`: the pair is materialised the instant
    // the closing punch arrives (or, for a manual entry, the instant the supervisor's
    // typed out-time closes it), which is this seed's stand-in for the state machine.
    // `in_event_punched_at`/`out_event_punched_at` are NULL exactly when the matching
    // event id is (the CASE below), never `r.in_at`/`r.out_at` unconditionally — a
    // manual row (PD-12/PD-108) has real `in_at`/`out_at` but no events behind them, and
    // `punch_pair_in_event_complete`/`punch_pair_out_event_complete` (0300) refuse a row
    // where one of a pair is set and the other is not.
    // origin (PD-673 R1, WS-B) is NOT NULL, so the seed writes it with the SAME mapping
    // every other writer uses -- segments/origin.ts, reproduced here in SQL because the
    // rows arrive through unnest() and the mapping's one flag branch is a record lookup
    // this seed can make itself. state_machine/roster_window/filo_* are device; a manual
    // row is supervisor_typed unless the record it backs is مقترح (an accepted
    // suggestion), which is the branch origin.ts exists to keep out of every call site.
    `INSERT INTO punch_pair
       (id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, import_batch_id, created_by, created_at,
        accepted_by, accepted_at, legal_entity_id)
     SELECT r.id, r.in_event_id,
            CASE WHEN r.in_event_id IS NOT NULL THEN r.in_at::timestamptz END,
            r.out_event_id,
            CASE WHEN r.out_event_id IS NOT NULL THEN r.out_at::timestamptz END,
            r.in_at::timestamptz, r.out_at::timestamptz, r.entry_date::date, r.duration_seconds,
            r.pairing_method,
            CASE
              WHEN r.pairing_method IN ('manual', 'offline') AND EXISTS (
                    SELECT 1 FROM attendance_record ar
                     WHERE ar.punch_pair_id = r.id AND ar.source_flag = 'مقترح')
                THEN 'roster_suggestion_accepted'
              WHEN r.pairing_method IN ('state_machine', 'roster_window', 'filo_row', 'filo_night_repair')
                THEN 'device'
              WHEN r.pairing_method IN ('manual_completion', 'manual_pair')
                THEN 'device_repaired'
              WHEN r.pairing_method = 'suggested'
                THEN 'roster_suggestion_accepted'
              ELSE 'supervisor_typed'
            END,
            r.confidence, r.person_id, r.contract_id, r.batch_id, $13, r.out_at::timestamptz,
            -- PD-673 R1/R5: the two HUMAN origins (supervisor_typed, roster_suggestion_accepted)
            -- must record who accepted them once WS-F's cut-over date is set
            -- (punch_pair_acceptance_is_recorded, 1150:154-160 — a trigger, so pre-cut-over rows
            -- keep updating). A machine origin records nobody, hence the CASE on the same
            -- origin expression as the column above. The acceptor is the active staff account of
            -- the contract's own legal entity; accepted_at is the pair's own out-time, the
            -- instant the typed out-time closed it — the same reading as created_at.
            CASE WHEN r.pairing_method IN ('state_machine', 'roster_window', 'filo_row', 'filo_night_repair', 'manual_completion', 'manual_pair')
                 THEN NULL
                 ELSE (SELECT ua.id FROM user_account ua
                        JOIN employment_contract ec ON ec.legal_entity_id = ua.legal_entity_id
                       WHERE ec.id = r.contract_id AND ua.realm = 'staff' AND ua.status = 'active'
                       ORDER BY ua.created_at LIMIT 1) END,
            CASE WHEN r.pairing_method IN ('state_machine', 'roster_window', 'filo_row', 'filo_night_repair', 'manual_completion', 'manual_pair')
                 THEN NULL
                 ELSE r.out_at::timestamptz END,
            (SELECT ec.legal_entity_id FROM employment_contract ec WHERE ec.id = r.contract_id)
       FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[], $5::timestamptz[],
                   $6::date[], $7::int[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[])
            AS r(id, in_event_id, in_at, out_event_id, out_at, entry_date, duration_seconds,
                 person_id, contract_id, batch_id, pairing_method, confidence)
      -- PostgreSQL fires BEFORE INSERT triggers before resolving ON CONFLICT. Keep an
      -- unchanged deterministic segment out of the insert so a re-seed remains a no-op
      -- after its accounting period has closed.
      WHERE NOT EXISTS (SELECT 1 FROM punch_pair existing WHERE existing.id = r.id)
     ON CONFLICT (id) DO NOTHING`,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.inEventId),
      rows.map((r) => r.inAt),
      rows.map((r) => r.outEventId),
      rows.map((r) => r.outAt),
      rows.map((r) => r.entryDate),
      rows.map((r) => r.durationSeconds),
      rows.map((r) => r.personId),
      rows.map((r) => r.contractId),
      rows.map((r) => r.batchId),
      rows.map((r) => r.pairingMethod),
      rows.map((r) => r.confidence),
      SEED_ACTOR,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

/**
 * PD-110: `attendance_record.payable_seconds` is refused from outside a transaction
 * that has declared `tajwal.payable_recompute = on` (0301's `attendance_payable_only_by_layer`
 * trigger). This seed IS the payable layer for this generated month — there is no
 * separate rounding/adjustment run afterwards to hand the number to — so the flag is
 * declared once for the WHOLE batched insert (0301's comment offers this as option
 * (b), explicitly, over doing it per row) rather than worked around. `SELECT
 * set_config(..., true)` sets it `is_local`, so it reverts at COMMIT regardless of
 * what the pooled connection is used for next; rows with `payable_seconds = 0`
 * (`مقترح`, an unaccepted out-of-roster day) would have passed the guard either way —
 * the flag only matters for the nonzero ones sharing this statement.
 */
async function insertAttendanceRecords(rows: readonly AttendanceRecordRow[]): Promise<void> {
  if (rows.length === 0) return
  const params = [
    rows.map((r) => r.id),
    rows.map((r) => r.personId),
    rows.map((r) => r.contractId),
    rows.map((r) => r.siteId),
    rows.map((r) => r.departmentId),
    rows.map((r) => r.entryDate),
    rows.map((r) => r.deviceSeconds),
    rows.map((r) => r.payableSeconds),
    rows.map((r) => r.sourceFlag),
    rows.map((r) => r.punchPairId),
    rows.map((r) => r.capturedAt),
  ]

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          device_seconds, payable_seconds, source_flag, punch_pair_id,
          created_by, captured_at, created_at, updated_at)
       SELECT r.id, r.person_id, r.contract_id, r.site_id, r.department_id, r.entry_date::date,
              r.device_seconds, r.payable_seconds, r.source_flag, r.punch_pair_id, $12,
              r.captured_at::timestamptz, r.captured_at::timestamptz, r.captured_at::timestamptz
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[],
                     $7::int[], $8::int[], $9::text[], $10::text[], $11::timestamptz[])
              AS r(id, person_id, contract_id, site_id, department_id, entry_date,
                   device_seconds, payable_seconds, source_flag, punch_pair_id, captured_at)
       -- RE-012/0724: a re-seed's row is already there, on a month a LATER seed phase
       -- (p5/walk.ts's own close) may since have closed — ON CONFLICT (id) DO NOTHING
       -- alone is not enough, because 0724's BEFORE INSERT closed-period guard fires per
       -- row before Postgres ever reaches the conflict check. Filtering the already-
       -- present id out of the SELECT means a re-run never hands that row to INSERT at
       -- all, so the trigger has nothing to refuse; a genuinely new row (an open month)
       -- still lands exactly as before.
       WHERE NOT EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.id = r.id)
       -- out_of_roster is left at its column DEFAULT here (false); the AFTER INSERT
       -- statement trigger (0301's attendance_set_out_of_roster) overwrites it from
       -- rostering_day() for every row this statement just wrote, in one walk (PD-109).
       ON CONFLICT (id) DO NOTHING`,
      [...params, SEED_ACTOR],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// -------------------------------------------------------------------- generation

/** The device serial's own site prefix (`CEM-DEV-01` → `CEM`) — devices.ts's naming
 *  convention, not a stored fact anywhere, which is why this is string surgery rather
 *  than a join. Used only by `usableBadge()`, immediately below. */
function deviceSiteCode(serial: string): string {
  return serial.split('-DEV-')[0] ?? serial
}

/**
 * A badge is USABLE for a contract only when it is registered to a device at THAT
 * contract's site. This is a real gap `packages/seed-data/src/employees.ts` leaves:
 * the ~8 % of employees with a second, secondary-site contract (`multi` in
 * `makeEmployees()`) get their badges array built ONLY from their primary site
 * (`badges: [{ device: \`${site.id}-DEV-01\` }, …]`, `site` being the first contract's
 * site) — the secondary contract's site never gets one. Ignoring this would seed a
 * device punch under a badge/device pairing `person_identifier` never actually
 * registered, which is worse than not seeding the day at all. So a contract whose
 * site does not match its person's registered badge falls through to the manual
 * branch below, same as a person with no badge at all — see this file's report for
 * why this is flagged as a genuine gap rather than quietly worked around.
 */
function usableBadge(
  badgeByPerson: ReadonlyMap<string, Badge>,
  siteCodeById: ReadonlyMap<string, string>,
  contract: ContractRow,
): Badge | null {
  const badge = badgeByPerson.get(contract.personId)
  if (!badge) return null
  const contractSite = siteCodeById.get(contract.siteId)
  return contractSite && deviceSiteCode(badge.deviceSerial) === contractSite ? badge : null
}

/**
 * `device.serial → the last calendar date (Asia/Amman) it is still believable a punch
 * came from it`, for every device `DEVICES` (`packages/seed-data`) marks `status:
 * 'صامت'` — DATA-DRIVEN, never a hard-coded serial: today that is GAS-DEV-01
 * (`silentHours: 54`, `lastPull: '2026-08-24 03:12'`), and if the corpus ever marks a
 * second device dark this map picks it up with no code change here. A day AFTER the
 * cutoff date falls through to يدوي in the per-contract loop below (rule "dark device",
 * this file's header) — the honest reading of `p3/estate.ts`'s own `silent` alert and
 * `IMPORT_BATCHES`' failed batch for the same serial (gate.md §3 item 10): the device
 * stopped reporting, so a supervisor is who has the hours now, not the machine. Day
 * granularity, not minute granularity — `lastPull`'s own time (03:12, well before any
 * shift start in this corpus) already puts the cutoff date itself out of reach for a
 * normal day/night shift, so rounding to the date loses nothing a finer cutoff would
 * have kept. */
function darkDeviceCutoffDate(): ReadonlyMap<string, string> {
  return new Map(
    DEVICES.filter((device) => device.status === 'صامت').map((device) => [device.serial, device.lastPull.slice(0, 10)]),
  )
}

export async function loadAttendanceMonth(): Promise<void> {
  const contracts = await loadContracts()
  if (contracts.length === 0) return

  const siteCodeById = await loadSiteCodes()
  const badgeByPerson = await loadPrimaryBadges(contracts.map((c) => c.personId))
  const roster = await loadRoster(contracts.map((c) => c.id))
  const roundingRule = await systemRoundingRule()
  const darkCutoff = darkDeviceCutoffDate()

  /** SYMMETRIC nearest-`step` rounding, applied only when the active rule's own
   *  `applied_at` is `'per_day'` — `'per_month_total'` leaves the day exact by design
   *  (rounding.ts's own header: "per_month_total leaves the DAY exact and rounds the
   *  month's sum"), which this seed has no monthly-rollup pass to hand that number to,
   *  so a `per_month_total` rule leaves every day's `payable_seconds` un-rounded here
   *  rather than fabricating a rollup this module does not own. */
  const roundPayable = (seconds: number): number =>
    roundingRule.appliedPerDay ? roundToStep(seconds, ROUNDING_STEP_SECONDS[roundingRule.granularity]) : seconds

  /** True once `date` is past a dark device's own `lastPull` date (this file's header,
   *  "dark device") — the badge's device stopped reporting, so no device-backed row may
   *  be generated for this (contract, date) regardless of which branch would otherwise
   *  produce one. `badge` may be null (no usable badge at all), in which case there is
   *  no device to be dark and this is trivially false — the existing no-badge path
   *  already sends the day to يدوي. */
  const pastDarkCutoff = (badge: Badge | null, date: string): boolean => {
    if (!badge) return false
    const cutoff = darkCutoff.get(badge.deviceSerial)
    return cutoff !== undefined && date > cutoff
  }

  const periodKey = `${SEED_PERIOD.year}-${pad2(SEED_PERIOD.month)}`
  const siteIds = Array.from(new Set(contracts.map((c) => c.siteId)))
  const batchIdBySite = new Map(
    siteIds.map((siteId) => {
      const code = siteCodeById.get(siteId)
      if (!code) throw new Error(`loadAttendanceMonth: site ${siteId} has no site.code row`)
      return [siteId, importBatchId(`${periodKey}:${code}`)]
    }),
  )

  /** `person_id → their PRIMARY contract's id` (`employment_contract.is_primary`,
   *  `ContractRow.isPrimary` above) — every `EMPLOYEES` person has exactly one, so a
   *  SECONDARY contract can always look its own primary up here. Used only by the
   *  dual-site exclusivity rule (this file's header) in the per-contract loop below. */
  const primaryContractIdByPerson = new Map(contracts.filter((c) => c.isPrimary).map((c) => [c.personId, c.id]))

  // rule 2's month-boundary crossing MUST exist, not merely be likely to — so it is
  // found deterministically (first شفتات contract, by id, with a long work day on the
  // period's last date and an actually-usable badge) rather than left to the same
  // random night/day roll every other شفتات day gets. `contracts` is already
  // `ORDER BY ec.id`, so "first" is stable across re-seeds.
  let crossingContractId: string | undefined
  for (const contract of contracts) {
    if (contract.attendanceType !== 'شفتات') continue
    if (contract.fingerprintExempt) continue // exempt+rest: never a device punch, not even the forced day
    const cell = roster.get(`${contract.id}|${PERIOD_END}`)
    if (cell?.dayKind !== 'work' || (cell.rosterSeconds ?? 0) < LONG_SHIFT_SECONDS) continue
    const badge = usableBadge(badgeByPerson, siteCodeById, contract)
    if (!badge || pastDarkCutoff(badge, PERIOD_END)) continue // dark device: nothing to force a punch onto
    crossingContractId = contract.id
    break
  }
  if (!crossingContractId) {
    throw new Error(
      `loadAttendanceMonth: no شفتات contract has a long work day with a usable badge on ` +
        `${PERIOD_END} — BR-5's month-boundary crossing (31 Aug → 1 Sep) has nothing to attach ` +
        'to. Did phase 2 (assignments) run first?',
    )
  }

  const punchEvents: PunchEventRow[] = []
  const punchPairs: PunchPairRow[] = []
  const records: AttendanceRecordRow[] = []
  const rowNoBySite = new Map<string, number>()

  function nextRowNo(siteId: string): number {
    const n = (rowNoBySite.get(siteId) ?? 0) + 1
    rowNoBySite.set(siteId, n)
    return n
  }

  /** A device-backed day: two punch_event rows, one punch_pair, one attendance_record.
   *  `outOfRoster` only changes payable_seconds — device_seconds is what the machine
   *  said either way (rule 3's "the two numbers are not the same number", 0301's own
   *  header), and out_of_roster itself is left for the trigger (rule 4). */
  function pushDeviceDay(
    contract: ContractRow,
    badge: Badge,
    batchId: string,
    date: string,
    night: boolean,
    baseSeconds: number,
    rnd: () => number,
    outOfRoster: boolean,
  ): void {
    const startHour = night ? 18 : 7
    const startMinute = Math.round((rnd() - 0.5) * 2 * DAY_START_JITTER_MIN)
    const jitterSeconds = Math.round((rnd() - 0.5) * 1200)
    // A non-eligible contract cannot receive an overtime premium. Keep generated regular
    // shifts at or below their roster instead of inventing a few seconds of unauthorised OT.
    const durationSeconds = Math.max(
      1800,
      baseSeconds + (contract.overtimeEligible ? jitterSeconds : Math.min(jitterSeconds, 0)),
    )
    const inAt = ammanInstant(date, startHour, startMinute)
    const outAt = addSeconds(inAt, durationSeconds)

    // punch_event's natural key (0300) is FOUR columns, `punch_state` included — an
    // in-punch and an out-punch at the same minute must derive DIFFERENT ids (MINOR,
    // `p3/keys.ts`'s own comment on `punchEventId`).
    const inEventId = punchEventId(badge.deviceSerial, badge.badge, inAt, 'check_in')
    const outEventId = punchEventId(badge.deviceSerial, badge.badge, outAt, 'check_out')
    const pairId = punchPairId(contract.id, date)

    // §3.5: an out-punch's provisional entry day is the PENDING IN-PUNCH's date, not
    // its own — both events carry the shift's start date, which is what makes a night
    // shift's out-punch (already past midnight) still attribute to the right day.
    punchEvents.push({
      id: inEventId, batchId, rowNo: nextRowNo(contract.siteId), deviceSerial: badge.deviceSerial,
      rawBadge: badge.badge, punchedAt: inAt, punchState: 'check_in', personId: contract.personId,
      entryDate: date,
    })
    punchEvents.push({
      id: outEventId, batchId, rowNo: nextRowNo(contract.siteId), deviceSerial: badge.deviceSerial,
      rawBadge: badge.badge, punchedAt: outAt, punchState: 'check_out', personId: contract.personId,
      entryDate: date,
    })
    punchPairs.push({
      id: pairId, inEventId, inAt, outEventId, outAt, entryDate: date, durationSeconds,
      personId: contract.personId, contractId: contract.id, batchId,
      pairingMethod: 'state_machine', confidence: 'machine',
    })
    records.push({
      id: attendanceRecordId(contract.id, date), personId: contract.personId, contractId: contract.id,
      siteId: contract.siteId, departmentId: contract.departmentId, entryDate: date,
      deviceSeconds: durationSeconds,
      // Evidence captured on a day the roster does not cover is not payable until a
      // supervisor accepts it (§5.3.8) — the "recorded zero" half of PRD-INV-7's pair,
      // richer than مقترح's because device_seconds here is real and nonzero. When it IS
      // payable, it is `roundPayable()`'s result (station D). Under PD-697's default
      // that remains the exact device duration; an explicit policy may change it.
      payableSeconds: outOfRoster ? 0 : roundPayable(durationSeconds),
      sourceFlag: 'آلي', punchPairId: pairId,
      capturedAt: ammanInstant(addDaysStr(date, 1), 7, 0),
    })
  }

  /**
   * PD-673 R10: AN UNACCEPTED SUGGESTION IS NOT A RECORD. It used to push a typed zero —
   * `device_seconds = 0`, `payable_seconds = 0`, `source_flag = 'مقترح'`, and a
   * `suggested_seconds` carrying the roster's number — so the month contained days that
   * asserted «nobody punched, and the roster says 8 h» while having no instants behind it.
   * That is the ambiguity R1 removes, and `attendance_record_has_effective_segment` (1150:342-
   * 375) refuses such a row at COMMIT once WS-F's cut-over date is set.
   *
   * So the day is now expressed the way the product expresses it — as a day state: the roster
   * still says 8 h, and `attendance_record` says nothing at all until someone ACCEPTS. A reader
   * that needs the suggestion asks the roster (`suggestedSecondsForRosterDay`), which is where
   * the number lives, and the «did they accept?» question is answered by a row existing rather
   * than by a zero in one. The day is still a WORK day for every downstream count, so this
   * only removes the record, not the day.
   */
  function pushSuggested(contract: ContractRow, date: string, rosterSeconds: number | null): void {
    void contract
    void date
    void rosterSeconds
  }

  /** A from-to entry: no `punch_event` rows, but — PD-12, repeated by PD-108 — it DOES
   *  get a `punch_pair`, synthesised with `pairing_method = 'manual'`, NULL event ids,
   *  and real `in_at`/`out_at` (0300's `punch_pair_manual_has_no_events` CHECK is what
   *  makes this legal: it demands NULL events, not NULL times). PD-12's own words:
   *  "without it the entry-day rule and night/day split break" — both read `punch_pair`,
   *  and the pair belongs in the table those rules actually query. No `import_batch_id`:
   *  nothing was imported, so nothing backs it. */
  function pushManual(contract: ContractRow, date: string, rosterSeconds: number | null, rnd: () => number): void {
    const baseSeconds = rosterSeconds ?? DEFAULT_SHIFT_SECONDS[contract.attendanceType] ?? 8 * 3600
    const jitterSeconds = Math.round((rnd() - 0.5) * 900)
    const durationSeconds = Math.max(
      1800,
      baseSeconds + (contract.overtimeEligible ? jitterSeconds : Math.min(jitterSeconds, 0)),
    )
    const startMinute = Math.round((rnd() - 0.5) * 30)
    const manualInAt = ammanInstant(date, 7, startMinute)
    const manualOutAt = addSeconds(manualInAt, durationSeconds)
    const pairId = punchPairId(contract.id, date)
    punchPairs.push({
      id: pairId, inEventId: null, inAt: manualInAt, outEventId: null, outAt: manualOutAt,
      entryDate: date, durationSeconds, personId: contract.personId, contractId: contract.id,
      batchId: null, pairingMethod: 'manual', confidence: 'manual',
    })
    records.push({
      id: attendanceRecordId(contract.id, date), personId: contract.personId, contractId: contract.id,
      siteId: contract.siteId, departmentId: contract.departmentId, entryDate: date,
      // The typed times, exact — rounding (BLOCKER, station D) still applies: a
      // supervisor's from-to entry is payable exactly like a device day, and the
      // system rounding rule governs every non-zero payable value, not only آلي's.
      deviceSeconds: 0, payableSeconds: roundPayable(durationSeconds), sourceFlag: 'يدوي',
      punchPairId: pairId,
      capturedAt: ammanInstant(addDaysStr(date, 1), 8, 0),
    })
  }

  for (const contract of contracts) {
    // Keyed on the contract id, per the brief: the same contract always gets the same
    // month, and `seedId`'s sha256 hex is already uniform, so its first 8 hex chars
    // make a fine uint32 seed with no extra hashing.
    const rnd = seeded(parseInt(contract.id.slice(0, 8), 16))
    const badge = usableBadge(badgeByPerson, siteCodeById, contract)
    const batchId = batchIdBySite.get(contract.siteId) as string

    // Only inside the contract's employment window (rule: "only seed days INSIDE the
    // contract's employment window"). Every EMPLOYEES contract starts well before 2026
    // and never ends (`effective_to` is always NULL in this corpus), so this clips
    // nothing today — it is here so a contract added later that DOES start or end
    // mid-August is handled correctly rather than by accident.
    const windowFrom = contract.effectiveFrom > PERIOD_START ? contract.effectiveFrom : PERIOD_START
    const windowToExclusive =
      contract.effectiveTo && contract.effectiveTo < NEXT_PERIOD_START ? contract.effectiveTo : NEXT_PERIOD_START

    // dual-site: this contract's PRIMARY sibling (itself, if `isPrimary`) — a SECONDARY
    // contract is seeded on a date only when the PRIMARY's own roster does NOT already
    // give that date a work day (this file's header, "dual-site"). `undefined` when
    // this contract has no sibling at all (single-contract employees, ~92%), in which
    // case the check below is always skipped.
    const primaryContractId = contract.isPrimary ? undefined : primaryContractIdByPerson.get(contract.personId)

    for (let d = 1; d <= PERIOD_DAYS; d++) {
      const date = isoDay(SEED_PERIOD.year, SEED_PERIOD.month, d)
      if (date < windowFrom || date >= windowToExclusive) continue

      // dual-site (MAJOR): a SECONDARY contract never gets a day the PRIMARY's roster
      // already calls a work day — otherwise this generator seeds one person working a
      // full shift at two sites on the same day, a `geographic_implausibility` /
      // `over_16h_person_day` the seed would be manufacturing against itself. On a day
      // the primary is NOT working (rest, or no roster cell), the secondary is seeded
      // exactly as it would be if it were the only contract.
      if (primaryContractId && roster.get(`${primaryContractId}|${date}`)?.dayKind === 'work') continue

      const cell = roster.get(`${contract.id}|${date}`)
      const dayKind = cell?.dayKind ?? null
      const rosterSeconds = cell?.rosterSeconds ?? null
      const isCrossingDay = contract.id === crossingContractId && date === PERIOD_END

      if (dayKind === 'work') {
        const r = rnd()

        if (!isCrossingDay && r < P_ABSENT) continue // PRD-INV-7: nothing captured, no row

        if (!isCrossingDay && r < P_ABSENT + P_SUGGESTED) {
          pushSuggested(contract, date, rosterSeconds)
          continue
        }

        // Fingerprint-exempt staff (TAGS' «معفى من البصمة» — "الإدارة والمشرفون —
        // الدوام بالكشف اليدوي"), a badge that is not usable at THIS contract's site,
        // and a badge whose device has gone dark past its own `lastPull` (MAJOR, "dark
        // device") all mean the same thing: no device to punch on, so every such work
        // day is يدوي.
        const goManual =
          !isCrossingDay &&
          (!badge || contract.fingerprintExempt || pastDarkCutoff(badge, date) || r < P_ABSENT + P_SUGGESTED + P_MANUAL)
        if (goManual) {
          pushManual(contract, date, rosterSeconds, rnd)
          continue
        }

        // آلي — the device-backed majority, and the ONLY path the forced crossing day
        // takes regardless of the roll above.
        const longShift = (rosterSeconds ?? 0) >= LONG_SHIFT_SECONDS
        const night = isCrossingDay || (contract.attendanceType === 'شفتات' && longShift && rnd() < NIGHT_ROLL)
        const baseSeconds = rosterSeconds ?? DEFAULT_SHIFT_SECONDS[contract.attendanceType] ?? 8 * 3600
        pushDeviceDay(contract, badge as Badge, batchId, date, night, baseSeconds, rnd, false)
      } else if (
        // exempt+rest / dark device (MINOR / MAJOR): a fingerprint-exempt person and a
        // dark device's badge get no device punch on ANY kind of day, rest days
        // included — this branch is the out-of-roster device capture (rule 4), and
        // neither of those two can produce one.
        badge &&
        !contract.fingerprintExempt &&
        contract.overtimeEligible &&
        !pastDarkCutoff(badge, date) &&
        rnd() < P_WORKED_ON_REST_DAY
      ) {
        pushDeviceDay(contract, badge, batchId, date, false, REST_DAY_SECONDS, rnd, true)
      }
    }
  }

  await insertImportBatches(siteIds, batchIdBySite, siteCodeById, rowNoBySite, periodKey)
  await insertPunchEvents(punchEvents)
  await insertPunchPairs(punchPairs)
  await insertAttendanceRecords(records)
}
