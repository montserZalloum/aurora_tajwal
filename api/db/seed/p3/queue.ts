import { EMPLOYEES, SITES, UNRESOLVED_BADGES, type Employee } from '@tajwal/seed-data'
import {
  PHASE_3_QUEUE_KINDS,
  RESOLUTION_KINDS_BY_QUEUE_KIND,
  resolveQueueSla,
  queueSlaParameters,
  type QueueKind,
  type QueueSeverity,
  type QueueSlaParameters,
  type ResolutionKind,
} from '@tajwal/contracts'
import { appPool } from '../../../src/platform/db/pool.js'
import type { RoleCode } from '../../../test/authz/matrix.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { employmentContractId, personId, reasonCodeId, siteId, userAccountId } from '../p1/keys.js'
import { departmentIdFor } from '../p1/org.js'
import { importBatchId, reviewQueueItemId } from './keys.js'

/**
 * `review_queue_item` — «إجراءات تحت التحقق» (0302), ten representative items per phase-3
 * detector kind (spec §6) plus a handful of resolved, deferred and escalated ones. Two punch
 * examples whose real events already belong to a pair are seeded resolved as `paired` below;
 * they must not leave unrelated contract-days pending.
 *
 * WHICH KINDS, AND WHY NOT ALL OF THEM. `QUEUE_KINDS` (contracts/attendance/enums.ts) lists
 * every kind the rail can display; `PHASE_3_QUEUE_KINDS` is the fifteen this phase detects.
 * Later-phase detectors and kinds without a phase-3 seed builder are deliberately not loaded
 * here. This loader seeds ONLY the fifteen. `ReviewQueueKindRailEntry.detector_shipped`
 * (contracts/attendance/queue.ts) already exists so T-7's rail can draw an undetected kind
 * GREYED — a `0` next to a kind nobody is looking for reads as "not yet looked for", which is
 * the honest state. Ten seeded items under a kind that mechanism marks undetected would read
 * as "the detector works" to anyone who has not read the rail's own source, and a seed's job
 * is to make the demo TRUE, not merely full. So `unauthorised_overtime` and the rest get zero
 * rows here, on purpose, and the rail's `detector_shipped: false` is what carries that fact to
 * the screen once T-7 is wired (P3-T17).
 *
 * `due_at` / `escalates_to_role_id` / `blocks_close` ARE NOT LITERALS. 0302's own header says
 * twice that these three are resolved from the `queue_sla` rule at detection, and
 * `resolveQueueSla()` (contracts/rules/templates/queue_sla.ts) is "the ONE place the fallback
 * is applied" per that file's own header — so this loader reads the SEEDED system rule set's
 * live `queue_sla` rule row and calls that function, exactly as the real detector base class
 * would. It does not know, and must not guess, whether `by_kind` carries an override for any
 * of the fifteen kinds here — it asks. (It happens that none of the fifteen do: PRD §4.3's two
 * blocking kinds, `unauthorised_overtime` and `negative_rest_gap`, are BOTH phase-4/5 kinds,
 * so every item this loader writes resolves the SAME three values — 48 h, `department_head`,
 * `blocks_close = false`. That is reported, not assumed away, because it is worth knowing
 * before someone builds a demo around a blocking phase-3 item that cannot exist today.)
 *
 * `subject_ref` MATCHES `SubjectRefByQueueKind` / `SUBJECT_REF_KEYS`
 * (contracts/attendance/queue.ts) key for key — that module's own header explains why a key
 * added or dropped is a silent duplicate-item bug, and this loader is written against it
 * rather than against 0302's looser comment. Every id inside a `subject_ref` is built through
 * the SAME derivation functions (`p1/keys.ts`, `p3/keys.ts`) a real detector would use, from
 * REAL rows this seed already wrote (real `person`, `employment_contract`, `device`, `site`,
 * `department` ids) — never a made-up string.
 *
 * PUNCH, PAIR AND RECORD SUBJECTS ARE READ BACK OUT OF THE DATABASE, NEVER RE-DERIVED
 * (BLOCKER, fixed). `unpaired_punch`, `orphan_out`, `punch_state_breach` and
 * `geographic_implausibility` used to build `punched_at` in OFFSET form and derive
 * `punch_event_id` from it, while `p3/month.ts` — three steps earlier in the same
 * `seedPhase3()` — derives every real punch id from the UTC ISO form; the two strings hash
 * differently, so every one of those items pointed at a punch that did not exist. `over_20h_span`
 * and `stale_reference_disagreement` had the same shape of bug one level up: their subjects
 * were picked by arithmetic with no reference to what `month.ts` actually wrote, so the row
 * either did not exist or existed with evidence that CONTRADICTED the item (a real pair's
 * roster-shaped 8–12 h duration under an item asserting 20 h+).
 *
 * `loadPools()` below fixes both at once: `SELECT … FROM punch_event` / `punch_pair` /
 * `attendance_record ORDER BY id LIMIT n` — run after `loadAttendanceMonth()` — gives subjects
 * that are GUARANTEED to exist, and every builder derives its evidence FROM the row it was
 * handed: `unpaired_punch`'s `direction` is the row's own `punch_state`, `over_20h_span`'s
 * `duration_seconds` is the row's own, never a number invented to clear the kind's threshold.
 * `punchEventId`/`punchPairId`/`attendanceRecordId` are no longer imported here — that trio's
 * signature is changing in the same round this fix landed in, and this loader has no more use
 * for them: every id it writes into a `subject_ref` now came out of a `SELECT`, not a formula.
 * One honest gap remains, reported rather than hidden: no REAL seeded `punch_pair` in this
 * month clears 20 h (every shift this seed generates is roster-shaped, `p3/month.ts`'s own
 * `LONG_SHIFT_SECONDS`/`DEFAULT_SHIFT_SECONDS`), so `over_20h_span`'s items are real rows
 * correctly described, not real EXAMPLES of the condition they are filed under — see
 * `over20hSpan()`'s own comment.
 *
 * TIME, ONE MORE TIME (RULED). Every `detected_at` and `aged_since` below sits INSIDE the
 * seeded period (آب 2026) — `BASE_SLOTS` spreads ten Asia/Amman instants across August 2026,
 * never a fresh literal, never `now()`, never bare `new Date()`. A 48 h SLA against a period
 * that ended before this file was last touched (2026-09-04) makes almost everything here
 * overdue — that IS the demo's story, not a bug to paper over with a rolling clock this seed
 * does not have. What the demo needs instead of a false "not overdue" stretch is the mechanism
 * 0302 argues an overdue item eventually reaches: `EXTRA_ESCALATED` below seeds a handful of
 * items with `status = 'escalated'` and an `escalated_at` derived FROM `due_at`
 * (`ESCALATION_DELAY_HOURS` later — the nightly escalation job's own cadence), so the
 * escalation mechanism has at least one real row demonstrating it, not only a status value
 * nobody has ever written.
 *
 * CARRIED-FORWARD ITEM 34 IS LIVE AND DELIBERATELY VISIBLE. A deferral moves `aged_since`
 * (one of 0302's two contradictory readings — see the phase report) but 0302 does NOT move
 * `due_at`, so a deferred item stays overdue against a `due_at` frozen at first detection for
 * the whole of its deferral. `EXTRA_DEFERRED.unpaired_punch` below is built from `BASE_SLOTS`'s
 * oldest bucket specifically so its `due_at` is unambiguously in the past while its
 * `deferred_until` is comfortably in the future — the contradiction `review_queue_item_overdue`
 * would surface is not fixed here (the brief is explicit: do not fix it), only made reachable.
 */

// ------------------------------------------------------------------------ constants

const PERIOD = '2026-08'
/** Jordan: fixed UTC+3, no DST since February 2022 (see the header). */
const AMMAN_OFFSET = '+03:00'

/**
 * Ten fixed `detected_at` instants, ALL inside آب 2026 (RULED — see the header's "TIME, ONE
 * MORE TIME" paragraph). Spread across the month so identical-looking rows across kinds do not
 * all share one age, and so T-7's ageing index has real variety to sort on even though — as of
 * any date after this file was last touched — every one of them is overdue against a 48 h SLA.
 */
const BASE_SLOTS: readonly string[] = [
  `2026-08-01T07:12:00${AMMAN_OFFSET}`,
  `2026-08-04T11:35:00${AMMAN_OFFSET}`,
  `2026-08-07T16:30:00${AMMAN_OFFSET}`,
  `2026-08-10T08:00:00${AMMAN_OFFSET}`,
  `2026-08-13T10:15:00${AMMAN_OFFSET}`,
  `2026-08-16T14:50:00${AMMAN_OFFSET}`,
  `2026-08-19T09:30:00${AMMAN_OFFSET}`,
  `2026-08-22T11:05:00${AMMAN_OFFSET}`,
  `2026-08-26T16:20:00${AMMAN_OFFSET}`,
  `2026-08-30T13:40:00${AMMAN_OFFSET}`,
]

/** How much later than `due_at` an escalation job would have run — the nightly cadence a
 *  scheduled escalation sweep would plausibly keep, not a fresh guess per item. */
const ESCALATION_DELAY_HOURS = 24

// -------------------------------------------------------------------------- helpers

/** `new Date(iso)` / `new Date(number)` — both take an argument and parse deterministically;
 *  neither reads the session clock (the house rule bans only the zero-argument forms). */
function addHours(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3600_000).toISOString()
}

function amDate(day: number): string {
  return `2026-08-${String(day).padStart(2, '0')}`
}

function employeeAt(offset: number): Employee {
  return EMPLOYEES[((offset % EMPLOYEES.length) + EMPLOYEES.length) % EMPLOYEES.length] as Employee
}

function primaryContract(employee: Employee) {
  const contract = employee.contracts.find((c) => c.primary) ?? employee.contracts[0]
  if (!contract) throw new Error(`review queue seed: ${employee.jobNo} carries no contract`)
  return contract
}

/** `BASE_SLOTS` rotated per kind so kind #0's item #3 and kind #7's item #3 do not land on
 *  the same instant — real detectors do not run in lockstep either. */
function slotFor(kindIndex: number, i: number): string {
  const slot = BASE_SLOTS[(i + kindIndex) % BASE_SLOTS.length]
  if (!slot) throw new Error('review queue seed: BASE_SLOTS index out of range')
  return slot
}

/** `device_serial`'s own site prefix (`CEM-DEV-01` → `CEM`) — devices.ts's naming convention,
 *  not a stored fact anywhere, so this is string surgery rather than a join — the same
 *  approach `p3/month.ts`'s own private `deviceSiteCode` takes, reimplemented here rather than
 *  shared (every loader in this seed keeps this kind of four-line helper to itself). */
function deviceSiteCode(serial: string): string {
  return serial.split('-DEV-')[0] ?? serial
}

/** Reverse lookups over the SAME derivations `p1/persons.ts` and `p3/month.ts` used to WRITE
 *  a real `punch_event` / `punch_pair` / `attendance_record` row in the first place — turning a
 *  row this loader just read back into the `Employee`/`Contract` it belongs to, never a fresh
 *  guess. */
const EMPLOYEE_BY_PERSON_ID = new Map<string, Employee>(EMPLOYEES.map((e) => [personId(e.jobNo), e]))
const CONTRACT_BY_ID = new Map<string, { employee: Employee; contract: Employee['contracts'][number] }>(
  EMPLOYEES.flatMap((e) => e.contracts.map((c) => [employmentContractId(c.id), { employee: e, contract: c }] as const)),
)

function employeeForPerson(personIdValue: string, context: string): Employee {
  const employee = EMPLOYEE_BY_PERSON_ID.get(personIdValue)
  if (!employee) throw new Error(`review queue seed: ${context} names person ${personIdValue}, not one of EMPLOYEES`)
  return employee
}

function contractForId(contractId: string, context: string): { employee: Employee; contract: Employee['contracts'][number] } {
  const found = CONTRACT_BY_ID.get(contractId)
  if (!found) throw new Error(`review queue seed: ${context} names contract ${contractId}, not one of EMPLOYEES`)
  return found
}

function contractForPunchEvent(row: RealPunchEvent): { employee: Employee; contract: Employee['contracts'][number] } {
  const employee = employeeForPerson(row.personId, `punch_event ${row.id}`)
  const site = deviceSiteCode(row.deviceSerial)
  const contract = employee.contracts.find((c) => c.siteId === site)
  if (!contract) {
    throw new Error(`review queue seed: ${employee.jobNo} has no contract at ${site} for punch_event ${row.id}`)
  }
  return { employee, contract }
}

// --------------------------------------------------------------------- the item shape

type ItemPlan = {
  ordinal: number
  status: 'open' | 'deferred' | 'resolved' | 'escalated'
  subjectRef: Record<string, string>
  evidence: Record<string, unknown>
  severity: QueueSeverity
  siteId: string | null
  departmentId: string | null
  personId: string | null
  importBatchId: string | null
  detectedAt: string
  agedSince: string
  assignedTo: string | null
  deferredUntil: string | null
  deferReasonCodeId: string | null
  resolutionKind: ResolutionKind | null
  resolutionRef: Record<string, string> | null
  resolutionNote: string | null
  resolvedBy: string | null
  resolvedAt: string | null
  reasonCodeId: string | null
  escalatedAt: string | null
}

const OPEN_BASE = {
  status: 'open' as const,
  importBatchId: null,
  assignedTo: null,
  deferredUntil: null,
  deferReasonCodeId: null,
  resolutionKind: null,
  resolutionRef: null,
  resolutionNote: null,
  resolvedBy: null,
  resolvedAt: null,
  reasonCodeId: null,
  escalatedAt: null,
}

/** A handful of open items carry an assignee, so T-7's `assigned=` filter and its unassigned
 *  total both have something real to count against. Rotates through three real accounts. */
const ASSIGNEES = ['U-104', 'U-121', 'U-133']
function assigneeFor(i: number): string | null {
  return i % 3 === 0 ? userAccountId(ASSIGNEES[(i / 3) % ASSIGNEES.length] as string) : null
}

function severityRotate(base: QueueSeverity, i: number): QueueSeverity {
  const order: QueueSeverity[] = ['info', 'normal', 'high', 'critical']
  const start = order.indexOf(base)
  const bumped = i % 4 === 3 ? Math.min(start + 1, order.length - 1) : start
  return order[bumped] as QueueSeverity
}

// --------------------------------------------------------------- real rows: punches, pairs, records

type RealPunchEvent = {
  id: string
  deviceSerial: string
  rawBadge: string
  /** The UTC instant `pg` parsed this row's `punched_at` into, round-tripped through
   *  `.toISOString()` — the row's OWN value, never re-derived from a fresh literal. */
  punchedAt: string
  punchState: 'check_in' | 'check_out'
  personId: string
  entryDate: string
}

type RealPunchPair = {
  id: string
  employmentContractId: string
  entryDate: string
  durationSeconds: number
}

type RealAttendanceRecordRow = {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  entryDate: string
}

/** `punch_event` is monthly-range-partitioned on `punched_at` (0300) with a composite primary
 *  key `(id, punched_at)` — `id` alone is still unique in practice (`punchEventId()`'s hash
 *  input includes `punched_at`), so `ORDER BY id` is a deterministic selection across
 *  partitions. `punched_at` is read as whatever `pg` parses a TIMESTAMPTZ into (a JS `Date`;
 *  `platform/db/pool.ts` overrides NUMERIC/INT8/DATE only) and immediately round-tripped
 *  through `.toISOString()`, never re-derived from a literal — see the header. */
async function loadRealPunchEvents(punchState: 'check_in' | 'check_out' | null, limit: number): Promise<RealPunchEvent[]> {
  const { rows } = await ownerPool().query<{
    id: string
    device_serial: string
    raw_badge: string
    punched_at: Date
    punch_state: 'check_in' | 'check_out'
    person_id: string | null
    entry_date: string
  }>(
    punchState
      ? `SELECT id, device_serial, raw_badge, punched_at, punch_state, person_id,
                entry_date_provisional::text AS entry_date
           FROM punch_event
          WHERE punch_state = $1
          ORDER BY id
          LIMIT $2`
      : `SELECT id, device_serial, raw_badge, punched_at, punch_state, person_id,
                entry_date_provisional::text AS entry_date
           FROM punch_event
          ORDER BY id
          LIMIT $1`,
    punchState ? [punchState, limit] : [limit],
  )
  return rows.map((r) => {
    if (!r.person_id) {
      throw new Error(`review queue seed: punch_event ${r.id} has no person_id — did loadAttendanceMonth() run first?`)
    }
    return {
      id: r.id,
      deviceSerial: r.device_serial,
      rawBadge: r.raw_badge,
      punchedAt: new Date(r.punched_at).toISOString(),
      punchState: r.punch_state,
      personId: r.person_id,
      entryDate: r.entry_date,
    }
  })
}

/** Longest duration first, `id` as the deterministic tiebreak — `over_20h_span` wants the
 *  longest real spans this month actually produced (see the header on why none clears 20 h). */
async function loadRealPunchPairs(limit: number): Promise<RealPunchPair[]> {
  const { rows } = await ownerPool().query<{
    id: string
    employment_contract_id: string
    entry_date: string
    duration_seconds: number
  }>(
    `SELECT id, employment_contract_id, entry_date::text AS entry_date, duration_seconds
       FROM punch_pair
      WHERE employment_contract_id = ANY($2::text[])
      ORDER BY duration_seconds DESC, id
      LIMIT $1`,
    // P8-T18 found owner-added punch rows whose contracts are outside the deterministic seed corpus.
    [limit, [...CONTRACT_BY_ID.keys()]],
  )
  return rows.map((r) => ({
    id: r.id,
    employmentContractId: r.employment_contract_id,
    entryDate: r.entry_date,
    durationSeconds: r.duration_seconds,
  }))
}

async function loadRealAttendanceRecords(limit: number): Promise<RealAttendanceRecordRow[]> {
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
    entry_date: string
  }>(
    // P5-T30a: phase 5's walk seeds its own seasonal contracts (and their attendance)
    // AFTER this loader runs, so a second `pnpm db:seed` would otherwise read a walk row
    // here and `employeeForPerson` would refuse it. This loader's subjects are the rows
    // `p3/month.ts` wrote for `EMPLOYEES`; scoping to those persons is that fact, and it
    // keeps the second seed reading the same pool the first one did.
    `SELECT id, person_id, site_id, department_id, entry_date::text AS entry_date
       FROM attendance_record
      WHERE person_id = ANY($2::text[])
      ORDER BY id
      LIMIT $1`,
    [limit, [...EMPLOYEE_BY_PERSON_ID.keys()]],
  )
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    siteId: r.site_id,
    departmentId: r.department_id,
    entryDate: r.entry_date,
  }))
}

type Pools = {
  /** check_in rows: 10 open + 1 deferred + 1 resolved + 1 escalated. */
  unpairedPunch: RealPunchEvent[]
  /** check_out rows: 10 open. */
  orphanOut: RealPunchEvent[]
  /** any-state rows: 10 open, disjoint from `geographicImplausibility`'s slice. */
  punchStateBreach: RealPunchEvent[]
  /** any-state rows: 10 open, disjoint from `punchStateBreach`'s slice. */
  geographicImplausibility: RealPunchEvent[]
  /** longest-duration-first: 10 open + 1 deferred. */
  overTwentyHourSpan: RealPunchPair[]
  /** 10 open. */
  staleReferenceDisagreement: RealAttendanceRecordRow[]
}

const MIN_CHECK_IN_PUNCHES = 13 // 10 open + 1 deferred + 1 resolved + 1 escalated
const MIN_CHECK_OUT_PUNCHES = 10
const MIN_ANY_STATE_PUNCHES = 24 // 10 for punch_state_breach + 10 for geographic_implausibility
const MIN_PAIRS = 11 // 10 open + 1 deferred
const MIN_RECORDS = 10

/** Every real subject this loader points at, read back once, after `loadAttendanceMonth()`
 *  (see `p3/index.ts`'s own ordering comment) — see the header's "PUNCH, PAIR AND RECORD
 *  SUBJECTS" paragraph for why. */
async function loadPools(): Promise<Pools> {
  const [checkIn, checkOut, anyState, pairs, records] = await Promise.all([
    loadRealPunchEvents('check_in', 20),
    loadRealPunchEvents('check_out', 15),
    loadRealPunchEvents(null, 30),
    loadRealPunchPairs(20),
    loadRealAttendanceRecords(15),
  ])
  if (checkIn.length < MIN_CHECK_IN_PUNCHES) {
    throw new Error(
      `review queue seed: need ${MIN_CHECK_IN_PUNCHES} real check_in punch_event rows for ` +
        `unpaired_punch, found ${checkIn.length} — did loadAttendanceMonth() run first?`,
    )
  }
  if (checkOut.length < MIN_CHECK_OUT_PUNCHES) {
    throw new Error(`review queue seed: need ${MIN_CHECK_OUT_PUNCHES} real check_out punch_event rows for orphan_out, found ${checkOut.length}`)
  }
  if (anyState.length < MIN_ANY_STATE_PUNCHES) {
    throw new Error(`review queue seed: need ${MIN_ANY_STATE_PUNCHES} real punch_event rows, found ${anyState.length}`)
  }
  if (pairs.length < MIN_PAIRS) {
    throw new Error(`review queue seed: need ${MIN_PAIRS} real punch_pair rows for over_20h_span, found ${pairs.length}`)
  }
  if (records.length < MIN_RECORDS) {
    throw new Error(`review queue seed: need ${MIN_RECORDS} real attendance_record rows for stale_reference_disagreement, found ${records.length}`)
  }
  return {
    unpairedPunch: checkIn,
    orphanOut: checkOut,
    punchStateBreach: anyState.slice(0, 12),
    geographicImplausibility: anyState.slice(12, 24),
    overTwentyHourSpan: pairs,
    staleReferenceDisagreement: records,
  }
}

// ---------------------------------------------------------------------- per-kind plans

/** `over_16h_person_day`, `over_24h_person_day`, `attribution_ambiguous` all key on
 *  `{person_id, entry_date}` (queue.ts) — this builds the shared pieces (person, day, site,
 *  department) once and lets each kind add its own evidence. */
function personDayPick(kindIndex: number, i: number, multiOnly: boolean) {
  const pool = multiOnly ? EMPLOYEES.filter((e) => e.contracts.length > 1) : EMPLOYEES
  const employee = pool[(kindIndex * 41 + i * 67 + 5) % pool.length] as Employee
  const entryDate = amDate(2 + ((kindIndex * 5 + i * 7) % 27))
  return { employee, entryDate }
}

function over16(kindIndex: number, i: number): ItemPlan {
  const { employee, entryDate } = personDayPick(kindIndex, i, false)
  const contract = primaryContract(employee)
  const seconds = 16 * 3600 + 600 + i * 900 // 16h10m .. up to ~18h40m — over the 16h line
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { person_id: personId(employee.jobNo), entry_date: entryDate },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      contracts: employee.contracts.map((c) => ({ contract_id: employmentContractId(c.id), site_id: c.siteId })),
      total_device_seconds: seconds,
      threshold_seconds: 16 * 3600,
    },
    severity: severityRotate('normal', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

function over24(kindIndex: number, i: number): ItemPlan {
  const { employee, entryDate } = personDayPick(kindIndex, i, false)
  const contract = primaryContract(employee)
  const seconds = 24 * 3600 + 300 + i * 600 // just over 24h, spread up
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { person_id: personId(employee.jobNo), entry_date: entryDate },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      contracts: employee.contracts.map((c) => ({ contract_id: employmentContractId(c.id), site_id: c.siteId })),
      total_device_seconds: seconds,
      threshold_seconds: 24 * 3600,
    },
    severity: severityRotate('critical', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

function attributionAmbiguous(kindIndex: number, i: number): ItemPlan {
  const { employee, entryDate } = personDayPick(kindIndex, i, true) // §2.7 step 4: needs 2+ contracts
  const contracts = employee.contracts
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { person_id: personId(employee.jobNo), entry_date: entryDate },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      candidate_contracts: contracts.map((c) => ({
        contract_id: employmentContractId(c.id),
        site_id: c.siteId,
        department: c.department,
      })),
      reason: 'أكثر من عقد نشط ونافذة الروستر لا تحسم الإسناد لأحدهما',
    },
    severity: severityRotate('normal', i),
    siteId: siteId(employee.siteId),
    departmentId: departmentIdFor(employee.siteId, employee.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** `unpaired_punch` — a real check_in `punch_event` row. */
function unpairedPunch(row: RealPunchEvent, i: number, kindIndex: number): ItemPlan {
  const { employee, contract } = contractForPunchEvent(row)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { punch_event_id: row.id },
    evidence: {
      device_serial: row.deviceSerial,
      raw_badge: row.rawBadge,
      job_no: employee.jobNo,
      name_ar: employee.name,
      punched_at: row.punchedAt,
      direction: row.punchState,
      entry_date: row.entryDate,
      note: 'دخول بلا خروج مقابل خلال 20 ساعة من وقت البصمة',
    },
    severity: severityRotate('normal', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** `orphan_out` — a real check_out `punch_event` row. */
function orphanOut(row: RealPunchEvent, i: number, kindIndex: number): ItemPlan {
  const { employee, contract } = contractForPunchEvent(row)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { punch_event_id: row.id },
    evidence: {
      device_serial: row.deviceSerial,
      raw_badge: row.rawBadge,
      job_no: employee.jobNo,
      name_ar: employee.name,
      punched_at: row.punchedAt,
      direction: row.punchState,
      entry_date: row.entryDate,
      note: 'خروج بلا دخول سابق معلَّق لهذا الشخص',
    },
    severity: severityRotate('normal', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** `punch_state_breach` — a real `punch_event` row (either state). */
function punchStateBreach(row: RealPunchEvent, i: number, kindIndex: number): ItemPlan {
  const { employee, contract } = contractForPunchEvent(row)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { punch_event_id: row.id },
    evidence: {
      device_serial: row.deviceSerial,
      raw_badge: row.rawBadge,
      job_no: employee.jobNo,
      name_ar: employee.name,
      punched_at: row.punchedAt,
      entry_date: row.entryDate,
      note: 'ثاني بصمتين متتاليتين بنفس الحالة (دخول-دخول أو خروج-خروج) دون تجميع كتكرار',
    },
    severity: severityRotate('info', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** `geographic_implausibility` — a real `punch_event` row. */
function geographicImplausibility(row: RealPunchEvent, i: number, kindIndex: number): ItemPlan {
  const { employee, contract } = contractForPunchEvent(row)
  // §2.9: the arriving punch of a hop travel time cannot explain. The OTHER site is a
  // different real seeded site — never the employee's own — so the pair is genuinely two
  // places, not a formatting accident.
  const otherSite = SITES[(kindIndex + i + 1) % SITES.length]?.id === contract.siteId
    ? SITES[(kindIndex + i + 2) % SITES.length]
    : SITES[(kindIndex + i + 1) % SITES.length]
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { punch_event_id: row.id },
    evidence: {
      device_serial: row.deviceSerial,
      raw_badge: row.rawBadge,
      job_no: employee.jobNo,
      name_ar: employee.name,
      punched_at: row.punchedAt,
      entry_date: row.entryDate,
      arriving_site_id: siteId(contract.siteId),
      previous_site_id: siteId(otherSite?.id ?? contract.siteId),
      gap_minutes: 35 + i,
      minimum_travel_minutes: 120 + i * 5,
    },
    severity: severityRotate('high', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/**
 * §2.6: the PAIR, not either punch, is the subject of `over_20h_span`. Both the subject and
 * `evidence.duration_seconds` now come from the SAME real `punch_pair` row (longest seeded
 * duration first — `loadRealPunchPairs()`), so the item and the row it points at cannot
 * disagree (MAJOR finding, fixed). None of this month's REAL pairs clears 20 h — every seeded
 * shift is roster-shaped, 8–12 h (`p3/month.ts`'s own `LONG_SHIFT_SECONDS`/
 * `DEFAULT_SHIFT_SECONDS`) — so `evidence.duration_seconds` here is honestly UNDER
 * `threshold_seconds`. That gap is reported, not hidden: a real `over_20h_span` EXAMPLE needs
 * a punch generator that occasionally crosses 20 h, which this loader has no business
 * inventing on its own — named in the phase report rather than faked here with a duration the
 * row does not have.
 */
function over20hSpan(row: RealPunchPair, i: number, kindIndex: number): ItemPlan {
  const { employee, contract } = contractForId(row.employmentContractId, `punch_pair ${row.id}`)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { punch_pair_id: row.id },
    evidence: {
      employment_contract_id: row.employmentContractId,
      job_no: employee.jobNo,
      name_ar: employee.name,
      entry_date: row.entryDate,
      duration_seconds: row.durationSeconds,
      threshold_seconds: 20 * 3600,
    },
    severity: severityRotate('high', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** §2.17 / T-13: a contract-MONTH three-way comparison. */
function rosterMismatch(kindIndex: number, i: number): ItemPlan {
  const employee = employeeAt(kindIndex * 47 + i * 59 + 17)
  const contract = primaryContract(employee)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { employment_contract_id: employmentContractId(contract.id), period: PERIOD },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      roster_hours: 208 + (i % 5) * 4,
      actual_hours: 208 + (i % 5) * 4 - (6 + i),
      variance_hours: 6 + i,
      tolerance_hours: 4,
    },
    severity: severityRotate('normal', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** §2.4, BioTime side: `unknown_badge`. Five REAL unresolved sightings this seed already
 *  wrote (`p3/devices.ts`'s registry covers their device serials) plus five synthesised
 *  badges chosen OUTSIDE both of `employees.ts`'s badge ranges (1000–1239, 5000–5239) so
 *  they stay genuinely unmatched by any `person_identifier` row this seed writes.
 *  `import_batch_id` (minor finding c) is the same key `month.ts` uses for this badge's
 *  site — an unknown badge IS an import-time story. */
const UNKNOWN_BADGE_EXTRA: ReadonlyArray<{ badge: string; device: string; site: string }> = [
  { badge: '8801', device: 'GAS-DEV-01', site: 'GAS' },
  { badge: '8802', device: 'TAD-DEV-01', site: 'TAD' },
  { badge: '8803', device: 'JPMC-DEV-01', site: 'JPMC' },
  { badge: '8804', device: 'CEM-DEV-02', site: 'CEM' },
  { badge: '8805', device: 'SHD-DEV-03', site: 'SHD' },
]
function unknownBadge(kindIndex: number, i: number): ItemPlan {
  const sighting = i < UNRESOLVED_BADGES.length
    ? { badge: UNRESOLVED_BADGES[i]!.badge, device: UNRESOLVED_BADGES[i]!.device, site: UNRESOLVED_BADGES[i]!.site }
    : UNKNOWN_BADGE_EXTRA[i - UNRESOLVED_BADGES.length]!
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { raw_badge: sighting.badge, device_serial: sighting.device, period: PERIOD },
    evidence: { punch_count: 12 + i * 3, first_seen: amDate(2 + i), last_seen: amDate(20 + (i % 8)) },
    severity: severityRotate('normal', i),
    // The badge does not resolve to a PERSON, but the DEVICE it was seen on is real and
    // sited — T-7's site filter should still find it there.
    siteId: siteId(sighting.site),
    departmentId: null,
    personId: null,
    importBatchId: importBatchId(`${PERIOD}:${sighting.site}`),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/**
 * §2.4: "many -> quarantine(ambiguous_badge) # a badge reused across periods." A genuine
 * occurrence needs TWO overlapping `person_identifier` validity windows for one (badge,
 * scope) pair, which phase 1's seed does not construct for any of the 240 badges — so these
 * ten stay NOT reproducible against this seed by an actual resolver today, exactly like
 * `unknown_badge`/`foreign_candidate` next to them (reported, not hidden — see the phase
 * report). What changed (minor finding c): the ten used to be built from REAL, cleanly-
 * resolving employee badges — «this badge matches more than one identity», asserted about a
 * badge `month.ts` punches hundreds of times in the same database and resolves to exactly one.
 * `AMBIGUOUS_BADGE_EXTRA` below is out-of-range instead, one entry per real seeded device
 * (the same convention `unknown_badge`/`foreign_candidate` already use), and every item now
 * carries `import_batch_id` for the same reason `unknown_badge` does.
 */
const AMBIGUOUS_BADGE_EXTRA: ReadonlyArray<{ badge: string; device: string; site: string }> = [
  { badge: '8901', device: 'CEM-DEV-01', site: 'CEM' },
  { badge: '8902', device: 'CEM-DEV-02', site: 'CEM' },
  { badge: '8903', device: 'JPMC-DEV-01', site: 'JPMC' },
  { badge: '8904', device: 'JPMC-DEV-02', site: 'JPMC' },
  { badge: '8905', device: 'GLD-DEV-01', site: 'GLD' },
  { badge: '8906', device: 'GAS-DEV-01', site: 'GAS' },
  { badge: '8907', device: 'TAD-DEV-01', site: 'TAD' },
  { badge: '8908', device: 'AMCO-DEV-01', site: 'AMCO' },
  { badge: '8909', device: 'SHD-DEV-03', site: 'SHD' },
  { badge: '8910', device: 'ATR-DEV-01', site: 'ATR' },
]
function ambiguousBadge(kindIndex: number, i: number): ItemPlan {
  const sighting = AMBIGUOUS_BADGE_EXTRA[i % AMBIGUOUS_BADGE_EXTRA.length]!
  const first = employeeAt(kindIndex * 31 + i * 29 + 19)
  const second = employeeAt(kindIndex * 31 + i * 29 + 20)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { raw_badge: sighting.badge, device_serial: sighting.device, period: PERIOD },
    evidence: {
      candidate_persons: [personId(first.jobNo), personId(second.jobNo)],
      note: 'نفس رقم البطاقة يطابق أكثر من هوية سارية خلال الفترة',
    },
    severity: severityRotate('normal', i),
    siteId: siteId(sighting.site),
    departmentId: null, // ambiguous between two identities — no single department to point at
    personId: null,
    importBatchId: importBatchId(`${PERIOD}:${sighting.site}`),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** §2.3, FILO/Attarat only: ten `TB###`/`TEJ###`-shaped badges that never resolve through
 *  `person_identifier(kind = client_badge, scope = ATR-DEV-01)`. */
const FOREIGN_BADGES: readonly string[] = [
  'TB501', 'TB502', 'TB503', 'TB504', 'TB505', 'TEJ601', 'TEJ602', 'TEJ603', 'TEJ604', 'TEJ605',
]
function foreignCandidate(kindIndex: number, i: number): ItemPlan {
  const badge = FOREIGN_BADGES[i % FOREIGN_BADGES.length] as string
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { raw_badge: badge, device_serial: 'ATR-DEV-01', period: PERIOD },
    evidence: {
      punch_count: 8 + i * 4,
      origin_note: 'بطاقة لا تطابق أي موظف مسجَّل على موقع العطارات — قد تعود لمقاول من موقع آخر',
    },
    severity: severityRotate('normal', i),
    siteId: siteId('ATR'),
    departmentId: null,
    personId: null,
    importBatchId: importBatchId(`${PERIOD}:ATR`),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** §2.3: the client's own department/contractor strings from the corpus (spec's own
 *  examples), plus five more in the same voice — every one is once per (device, period),
 *  never once per punch. */
const RAW_DEPARTMENT_STRINGS: readonly string[] = [
  'Contractors - Tejwal Housekeeping',
  'ITI Contractors - MH Maintenance',
  'BMD-HESSB Maintenance Crew',
  'TOPKEY Scaffolding Services',
  'Attarat O&M - Shift Ops',
  'PGESCO Site Support',
  'ACWA Power Contractors',
  'Orascom Sub-crew 4',
  'GS E&C Maintenance Pool',
  'HPGC Operations Contractors',
]
function departmentStringMismatch(kindIndex: number, i: number): ItemPlan {
  const raw = RAW_DEPARTMENT_STRINGS[i % RAW_DEPARTMENT_STRINGS.length] as string
  const contractDept = i % 2 === 0 ? 'التشغيل' : 'الصيانة' // ATR's only two departments
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { device_serial: 'ATR-DEV-01', raw_department: raw, period: PERIOD },
    evidence: { contract_department: contractDept, occurrences: 3 + i },
    severity: severityRotate('info', i),
    siteId: siteId('ATR'),
    departmentId: departmentIdFor('ATR', contractDept),
    personId: null,
    importBatchId: importBatchId(`${PERIOD}:ATR`),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** §2.15: the subject is the offline command's own idempotency key, never a data row —
 *  see `queue.ts`'s header on why. There is no `sync_outbox_receipt` loader in this phase's
 *  seed yet, so the key is a well-shaped placeholder, not one that already exists on that
 *  table (named in the phase report). */
function syncConflict(kindIndex: number, i: number): ItemPlan {
  const employee = employeeAt(kindIndex * 53 + i * 61 + 23)
  const contract = primaryContract(employee)
  // Keep this synthetic, unresolved queue witness outside P7's August signing window.
  // It has a placeholder idempotency key rather than a replayable receipt, so there is no
  // domain action that could resolve it before approval. Model it as a prior-period review
  // item instead of making a current August daily sheet unready at seed time.
  const entryDate = '2026-07-31'
  const idempotencyKey = seedId('sync_outbox_receipt', `${employmentContractId(contract.id)}@${entryDate}#seed-${i}`)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { idempotency_key: idempotencyKey },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      entry_date: entryDate,
      server_version: { source_flag: 'آلي', payable_seconds: 8 * 3600 },
      offline_version: { source_flag: 'يدوي', payable_seconds: 8 * 3600 + 1800, captured_at: `${entryDate}T18:40:00${AMMAN_OFFSET}` },
    },
    severity: severityRotate('high', i),
    siteId: siteId(contract.siteId),
    departmentId: departmentIdFor(contract.siteId, contract.department),
    personId: personId(employee.jobNo),
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** `stale_reference_disagreement` — a real `attendance_record` row; `site_id`/`department_id`/
 *  `person_id` are read straight off it (the table carries all three already), never
 *  recomputed through `siteId()`/`departmentIdFor()`. */
function staleReferenceDisagreement(row: RealAttendanceRecordRow, i: number, kindIndex: number): ItemPlan {
  const employee = employeeForPerson(row.personId, `attendance_record ${row.id}`)
  return {
    ...OPEN_BASE,
    ordinal: i + 1,
    subjectRef: { attendance_record_id: row.id },
    evidence: {
      job_no: employee.jobNo,
      name_ar: employee.name,
      entry_date: row.entryDate,
      slice_generated_at: `${amDate(1)}T06:00:00${AMMAN_OFFSET}`,
      staleness_window_days: 7,
      note: 'سجل مُلتقط ضد نسخة أقدم من نافذة القِدَم وتعارض مع الروستر المعتمد عند إعادة التحقق',
    },
    severity: severityRotate('normal', i),
    siteId: row.siteId,
    departmentId: row.departmentId,
    personId: row.personId,
    detectedAt: slotFor(kindIndex, i),
    agedSince: slotFor(kindIndex, i),
    assignedTo: assigneeFor(i),
  }
}

/** The fifteen kinds' builders, closed over the ONE set of real rows `loadReviewQueue()` reads
 *  before it starts (`Pools`) — a factory rather than a module-level `Record` so the six
 *  real-row kinds can index into `pools` without every OTHER kind's builder taking a `pools`
 *  parameter it would never use. */
function makeBuilders(pools: Pools): Record<QueueKind, (kindIndex: number, i: number) => ItemPlan> {
  return {
    unpaired_punch: (kindIndex, i) => unpairedPunch(pools.unpairedPunch[i]!, i, kindIndex),
    orphan_out: (kindIndex, i) => orphanOut(pools.orphanOut[i]!, i, kindIndex),
    over_20h_span: (kindIndex, i) => over20hSpan(pools.overTwentyHourSpan[i]!, i, kindIndex),
    over_16h_person_day: over16,
    over_24h_person_day: over24,
    attribution_ambiguous: attributionAmbiguous,
    unknown_badge: unknownBadge,
    ambiguous_badge: ambiguousBadge,
    foreign_candidate: foreignCandidate,
    department_string_mismatch: departmentStringMismatch,
    roster_mismatch: rosterMismatch,
    punch_state_breach: (kindIndex, i) => punchStateBreach(pools.punchStateBreach[i]!, i, kindIndex),
    geographic_implausibility: (kindIndex, i) => geographicImplausibility(pools.geographicImplausibility[i]!, i, kindIndex),
    sync_conflict: syncConflict,
    stale_reference_disagreement: (kindIndex, i) => staleReferenceDisagreement(pools.staleReferenceDisagreement[i]!, i, kindIndex),
    // The eleven phase-4/5 kinds are never called — TypeScript requires the full Record, this
    // loader's own `PHASE_3_QUEUE_KINDS` loop below never visits them.
    midnight_ph_choice: () => {
      throw new Error('review queue seed: midnight_ph_choice has no phase-3 detector')
    },
    unauthorised_overtime: () => {
      throw new Error('review queue seed: unauthorised_overtime has no phase-3 detector')
    },
    cross_statement_duplicate: () => {
      throw new Error('review queue seed: cross_statement_duplicate has no phase-3 detector')
    },
    // Phase 5's six (spec §3; migration 0500) — the payroll run and its services raise them;
    // this loader never visits them either.
    negative_net: () => {
      throw new Error('review queue seed: negative_net has no phase-3 detector')
    },
    tax_brackets_missing: () => {
      throw new Error('review queue seed: tax_brackets_missing has no phase-3 detector')
    },
    roster_exceeds_nominal: () => {
      throw new Error('review queue seed: roster_exceeds_nominal has no phase-3 detector')
    },
    cycle_window_breach: () => {
      throw new Error('review queue seed: cycle_window_breach has no phase-3 detector')
    },
    ss_pot_divergence: () => {
      throw new Error('review queue seed: ss_pot_divergence has no phase-3 detector')
    },
    advance_reconciliation_gap: () => {
      throw new Error('review queue seed: advance_reconciliation_gap has no phase-3 detector')
    },
    negative_rest_gap: () => {
      throw new Error('review queue seed: negative_rest_gap has no phase-3 detector')
    },
    advance_recovery: () => {
      throw new Error('review queue seed: advance_recovery has no phase-3 detector')
    },
    // Phase 7's two (spec §2.2 step 5, §2.7; migration 0709) — the billing run raises them;
    // this loader never visits them either.
    billing_no_rate: () => {
      throw new Error('review queue seed: billing_no_rate has no phase-3 detector')
    },
    billing_correction_choice: () => {
      throw new Error('review queue seed: billing_correction_choice has no phase-3 detector')
    },
    // PD-542's department-month item is raised by classification coverage reconciliation.
    classification_missing: () => {
      throw new Error('review queue seed: classification_missing has no phase-3 detector')
    },
    cross_contract_overlap: () => {
      throw new Error('review queue seed: cross_contract_overlap has no phase-3 seed builder')
    },
    // PD-673 §15: a segment_conflict can only exist where a device segment OVERLAPS an
    // approved one, which is WS-C's held-or-effective decision to create. There is nothing to
    // seed before that, and a fabricated one would be an item no resolution could settle.
    segment_conflict: () => {
      throw new Error('review queue seed: segment_conflict has no phase-3 seed builder')
    },
    sick_leave_attendance_conflict: () => {
      throw new Error('review queue seed: sick_leave_attendance_conflict has no phase-3 seed builder')
    },
  }
}

// ------------------------------------------------------------ deferred, resolved, escalated extras

/**
 * One deferred item on a handful of kinds — enough to exercise the partial UNIQUE (an 11th,
 * distinct subject per kind: `status <> 'resolved'` still counts a deferred row) and to give
 * T-7's `status = deferred` filter something real. `unpaired_punch`'s is built from
 * `pools.unpairedPunch[10]` / `BASE_SLOTS[0]` on purpose — see the module header on carried-
 * forward item 34.
 */
function makeExtraDeferred(pools: Pools): Partial<Record<QueueKind, (kindIndex: number) => ItemPlan>> {
  return {
    unpaired_punch: (kindIndex) => {
      const base = unpairedPunch(pools.unpairedPunch[10]!, 10, kindIndex)
      return {
        ...base,
        ordinal: 11,
        status: 'deferred',
        evidence: { ...base.evidence, note: 'بانتظار تأكيد المشرف قبل إقران البصمة يدويًا' },
        // Carried-forward item 34: `due_at` is computed from `detectedAt` and never
        // recomputed on deferral, so pinning `detectedAt` to the OLDEST slot keeps `due_at`
        // unambiguously in the past for the whole life of this deferral.
        detectedAt: BASE_SLOTS[0] as string,
        agedSince: `2026-08-06T09:00:00${AMMAN_OFFSET}`,
        assignedTo: userAccountId('U-121'),
        deferredUntil: `2026-09-18T09:00:00${AMMAN_OFFSET}`,
        deferReasonCodeId: reasonCodeId('RC-03'),
      }
    },
    over_20h_span: (kindIndex) => {
      const base = over20hSpan(pools.overTwentyHourSpan[10]!, 10, kindIndex)
      return {
        ...base,
        ordinal: 11,
        status: 'deferred',
        detectedAt: `2026-08-30T10:20:00${AMMAN_OFFSET}`,
        agedSince: `2026-08-31T09:00:00${AMMAN_OFFSET}`,
        assignedTo: null,
        deferredUntil: `2026-09-15T09:00:00${AMMAN_OFFSET}`,
        deferReasonCodeId: reasonCodeId('RC-04'),
      }
    },
    unknown_badge: () => ({
      ordinal: 11,
      status: 'deferred',
      subjectRef: { raw_badge: '8899', device_serial: 'GAS-DEV-01', period: PERIOD },
      evidence: { punch_count: 6, first_seen: amDate(20), last_seen: amDate(28) },
      severity: 'normal',
      siteId: null,
      departmentId: null,
      personId: null,
      importBatchId: importBatchId(`${PERIOD}:GAS`),
      detectedAt: `2026-08-28T08:40:00${AMMAN_OFFSET}`,
      agedSince: `2026-08-30T09:00:00${AMMAN_OFFSET}`,
      assignedTo: null,
      deferredUntil: `2026-09-16T09:00:00${AMMAN_OFFSET}`,
      deferReasonCodeId: reasonCodeId('RC-02'),
      resolutionKind: null,
      resolutionRef: null,
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
      reasonCodeId: null,
      escalatedAt: null,
    }),
    roster_mismatch: (kindIndex) => {
      const employee = employeeAt(kindIndex * 47 + 10 * 59 + 17)
      const contract = primaryContract(employee)
      return {
        ordinal: 11,
        status: 'deferred',
        subjectRef: { employment_contract_id: employmentContractId(contract.id), period: PERIOD },
        evidence: { roster_hours: 220, actual_hours: 206, variance_hours: 14, tolerance_hours: 4 },
        severity: 'normal',
        siteId: siteId(contract.siteId),
        departmentId: departmentIdFor(contract.siteId, contract.department),
        personId: personId(employee.jobNo),
        importBatchId: null,
        detectedAt: `2026-08-29T13:10:00${AMMAN_OFFSET}`,
        agedSince: `2026-08-31T09:00:00${AMMAN_OFFSET}`,
        assignedTo: null,
        deferredUntil: `2026-09-17T09:00:00${AMMAN_OFFSET}`,
        deferReasonCodeId: reasonCodeId('RC-03'),
        resolutionKind: null,
        resolutionRef: null,
        resolutionNote: null,
        resolvedBy: null,
        resolvedAt: null,
        reasonCodeId: null,
        escalatedAt: null,
      }
    },
  }
}

/** One resolved item on a handful of kinds. Every one here resolves with a `null`
 *  `resolution_ref` (`RESOLUTION_REF_FIELD` in `contracts/attendance/queue.ts`) so this
 *  loader does not have to depend on `punch_pair` / `attendance_adjustment` /
 *  `person_identifier` rows that no lane has written yet — a limitation named in the phase
 *  report, not hidden. */
function makeExtraResolved(pools: Pools): Partial<Record<QueueKind, (kindIndex: number) => ItemPlan>> {
  return {
    unpaired_punch: (kindIndex) => {
      const base = unpairedPunch(pools.unpairedPunch[11]!, 11, kindIndex)
      const fixedAt = `2026-08-11T09:00:00${AMMAN_OFFSET}`
      return {
        ...base,
        ordinal: 12,
        status: 'resolved',
        evidence: {
          device_serial: base.evidence.device_serial,
          raw_badge: base.evidence.raw_badge,
          punched_at: base.evidence.punched_at,
          direction: base.evidence.direction,
        },
        detectedAt: fixedAt,
        agedSince: fixedAt,
        assignedTo: userAccountId('U-121'),
        resolutionKind: 'discarded',
        resolutionRef: null,
        resolutionNote: 'بصمة اختبار على الجهاز — لا يقابلها دوام فعلي',
        resolvedBy: userAccountId('U-121'),
        resolvedAt: `2026-08-12T07:30:00${AMMAN_OFFSET}`,
        reasonCodeId: reasonCodeId('RC-01'),
      }
    },
    unknown_badge: () => ({
      ordinal: 12,
      status: 'resolved',
      subjectRef: { raw_badge: '9401', device_serial: 'CEM-DEV-02', period: PERIOD },
      evidence: { punch_count: 2, first_seen: amDate(5), last_seen: amDate(5) },
      severity: 'info',
      siteId: null,
      departmentId: null,
      personId: null,
      importBatchId: importBatchId(`${PERIOD}:CEM`),
      detectedAt: `2026-08-06T09:00:00${AMMAN_OFFSET}`,
      agedSince: `2026-08-06T09:00:00${AMMAN_OFFSET}`,
      assignedTo: userAccountId('U-133'),
      deferredUntil: null,
      deferReasonCodeId: null,
      resolutionKind: 'discarded',
      resolutionRef: null,
      resolutionNote: 'بطاقة زائر لمرة واحدة — لا تعود لموظف',
      resolvedBy: userAccountId('U-133'),
      resolvedAt: `2026-08-07T10:00:00${AMMAN_OFFSET}`,
      reasonCodeId: reasonCodeId('RC-01'),
      escalatedAt: null,
    }),
    foreign_candidate: () => ({
      ordinal: 12,
      status: 'resolved',
      subjectRef: { raw_badge: 'TB599', device_serial: 'ATR-DEV-01', period: PERIOD },
      evidence: { punch_count: 5, origin_note: 'تأكَّد أن حامل البطاقة مقاول آخر يعمل ضمن موقع العطارات' },
      severity: 'normal',
      siteId: siteId('ATR'),
      departmentId: null,
      personId: null,
      importBatchId: importBatchId(`${PERIOD}:ATR`),
      detectedAt: `2026-08-09T09:00:00${AMMAN_OFFSET}`,
      agedSince: `2026-08-09T09:00:00${AMMAN_OFFSET}`,
      assignedTo: userAccountId('U-121'),
      deferredUntil: null,
      deferReasonCodeId: null,
      resolutionKind: 'accepted_foreign',
      resolutionRef: null,
      resolutionNote: 'ضمن نطاق العطارات فعليًا — يُترك كما هو',
      resolvedBy: userAccountId('U-121'),
      resolvedAt: `2026-08-10T08:15:00${AMMAN_OFFSET}`,
      reasonCodeId: null,
      escalatedAt: null,
    }),
    department_string_mismatch: () => ({
      ordinal: 12,
      status: 'resolved',
      subjectRef: { device_serial: 'ATR-DEV-01', raw_department: 'Legacy Contractors Pool 2025', period: PERIOD },
      evidence: { contract_department: 'الصيانة', occurrences: 2 },
      severity: 'info',
      siteId: siteId('ATR'),
      departmentId: departmentIdFor('ATR', 'الصيانة'),
      personId: null,
      importBatchId: importBatchId(`${PERIOD}:ATR`),
      detectedAt: `2026-08-07T09:00:00${AMMAN_OFFSET}`,
      agedSince: `2026-08-07T09:00:00${AMMAN_OFFSET}`,
      assignedTo: userAccountId('U-133'),
      deferredUntil: null,
      deferReasonCodeId: null,
      resolutionKind: 'acknowledged',
      resolutionRef: null,
      resolutionNote: 'اسم مقاول قديم من نظام العميل — لا يستدعي تعديل بيانات',
      resolvedBy: userAccountId('U-133'),
      resolvedAt: `2026-08-08T09:40:00${AMMAN_OFFSET}`,
      reasonCodeId: null,
      escalatedAt: null,
    }),
    over_16h_person_day: (kindIndex) => {
      const { employee, entryDate } = personDayPick(kindIndex, 11, false)
      const contract = primaryContract(employee)
      return {
        ordinal: 12,
        status: 'resolved',
        subjectRef: { person_id: personId(employee.jobNo), entry_date: entryDate },
        evidence: { total_device_seconds: 16 * 3600 + 1200, threshold_seconds: 16 * 3600 },
        severity: 'normal',
        siteId: siteId(contract.siteId),
        departmentId: departmentIdFor(contract.siteId, contract.department),
        personId: personId(employee.jobNo),
        importBatchId: null,
        detectedAt: `2026-08-10T09:00:00${AMMAN_OFFSET}`,
        agedSince: `2026-08-10T09:00:00${AMMAN_OFFSET}`,
        assignedTo: userAccountId('U-104'),
        deferredUntil: null,
        deferReasonCodeId: null,
        resolutionKind: 'acknowledged',
        resolutionRef: null,
        resolutionNote: 'عقدان متزامنان لنفس اليوم — الساعات صحيحة ومؤكَّدة من المشرفين',
        resolvedBy: userAccountId('U-104'),
        resolvedAt: `2026-08-11T08:20:00${AMMAN_OFFSET}`,
        reasonCodeId: reasonCodeId('RC-06'),
        escalatedAt: null,
      }
    },
  }
}

/**
 * A handful of ESCALATED items (MAJOR finding, fixed): the escalation mechanism 0302 argues
 * for needs at least one real row demonstrating it, not only a status value nobody has ever
 * written. `escalated_at` is derived FROM `due_at` (`ESCALATION_DELAY_HOURS` later), never a
 * fresh literal — see the module header's "TIME, ONE MORE TIME" paragraph.
 */
function makeExtraEscalated(
  pools: Pools,
): Partial<Record<QueueKind, (kindIndex: number, sla: ReturnType<typeof resolveQueueSla>) => ItemPlan>> {
  return {
    unpaired_punch: (kindIndex, sla) => {
      const base = unpairedPunch(pools.unpairedPunch[12]!, 12, kindIndex)
      const dueAt = addHours(base.detectedAt, sla.due_after_hours)
      return {
        ...base,
        ordinal: 13,
        status: 'escalated',
        severity: 'high',
        assignedTo: userAccountId('U-133'),
        escalatedAt: addHours(dueAt, ESCALATION_DELAY_HOURS),
      }
    },
    over_16h_person_day: (kindIndex, sla) => {
      const base = over16(kindIndex, 12)
      const dueAt = addHours(base.detectedAt, sla.due_after_hours)
      return {
        ...base,
        ordinal: 13,
        status: 'escalated',
        severity: 'critical',
        assignedTo: userAccountId('U-121'),
        escalatedAt: addHours(dueAt, ESCALATION_DELAY_HOURS),
      }
    },
    roster_mismatch: (kindIndex, sla) => {
      const base = rosterMismatch(kindIndex, 11)
      const dueAt = addHours(base.detectedAt, sla.due_after_hours)
      return {
        ...base,
        ordinal: 12,
        status: 'escalated',
        severity: 'high',
        assignedTo: userAccountId('U-104'),
        escalatedAt: addHours(dueAt, ESCALATION_DELAY_HOURS),
      }
    },
  }
}

// -------------------------------------------------------------------------- the insert

/**
 * The MERGED blob `resolveQueueSla()` expects (its own doc: "the rule's own values over its
 * template's defaults, exactly what `mergedParameters()` and the resolver hand out"), read
 * here as the rule's RAW `parameters` column rather than joining `rule_template` and calling
 * `mergedParameters()` (`api/src/kernel/rules/completeness/candidates.ts`) — minor finding (b).
 * That shortcut is safe ONLY because `rule-parameters.ts`'s `buildRuleParameters()` writes
 * every one of `queueSlaParameters`'s defaults onto the row EXPLICITLY (`schema.parse({})`,
 * never a bare `{}`), so the raw column and the merged blob are byte-for-byte the same object
 * for `queue_sla` today. If that ever stops being true — a profile override that leaves a key
 * out, a future loader that seeds `{}` and relies on the merge — this parse silently falls
 * back to `queueSlaParameters`'s OWN zod defaults rather than the template's, and the two could
 * disagree without either side failing loudly.
 */
async function systemQueueSlaRule(): Promise<{ id: string; parameters: QueueSlaParameters }> {
  // INV-15 keeps the superseded v1 frozen; this walk found the owner-forked active v3 has
  // several queue_sla rules, so use the resolver's scope/priority/id winner ordering.
  const { rows } = await appPool().query<{ id: string; parameters: unknown }>(
    `SELECT r.id, r.parameters
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'
        AND r.kind = 'queue_sla' AND r.archived_at IS NULL
      ORDER BY r.scope_level DESC, r.priority DESC, r.id ASC
      LIMIT 1`,
  )
  if (rows.length !== 1) {
    throw new Error(
      `review queue seed: expected exactly one active system queue_sla rule, found ${rows.length} — ` +
        'did seedSystemRuleSet() run before loadReviewQueue()?',
    )
  }
  const row = rows[0]!
  return { id: row.id, parameters: queueSlaParameters.parse(row.parameters) }
}

type ResolvedRow = { kind: QueueKind; plan: ItemPlan; sla: ReturnType<typeof resolveQueueSla> }

/**
 * These two seed examples are backed by events that `loadAttendanceMonth()` has already
 * paired to another active contract for the same person-day. The queue rows are representative
 * examples, not detector output, so preserve the product's normal `paired` resolution in the
 * fixture rather than leaving a stale open hold on a second contract-day. Match by the seed
 * person's name and date because ids are derived per seed build.
 */
const ALREADY_PAIRED_SEED_HOLDS: ReadonlyArray<{
  kind: 'unpaired_punch' | 'orphan_out'
  nameAr: string
  entryDate: string
}> = [
  { kind: 'unpaired_punch', nameAr: 'سامي حسين الزعبي', entryDate: '2026-08-12' },
  { kind: 'orphan_out', nameAr: 'عبدالله علي العموش', entryDate: '2026-08-22' },
]

async function resolveAlreadyPairedSeedHold(kind: QueueKind, plan: ItemPlan): Promise<ItemPlan> {
  if (kind !== 'unpaired_punch' && kind !== 'orphan_out') return plan
  const evidenceName = plan.evidence.name_ar
  const entryDate = plan.evidence.entry_date
  const target = ALREADY_PAIRED_SEED_HOLDS.find(
    (candidate) => candidate.kind === kind && candidate.nameAr === evidenceName && candidate.entryDate === entryDate,
  )
  if (!target) return plan

  const eventId = plan.subjectRef.punch_event_id
  if (!eventId) throw new Error(`review queue seed: ${kind} ${target.nameAr} ${target.entryDate} has no punch_event_id`)
  const eventColumn = kind === 'unpaired_punch' ? 'in_event_id' : 'out_event_id'
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE ${eventColumn} = $1 AND entry_date = $2::date
      ORDER BY id LIMIT 2`,
    [eventId, target.entryDate],
  )
  if (rows.length !== 1) {
    throw new Error(
      `review queue seed: expected one real pair for ${kind} ${target.nameAr} ${target.entryDate}, found ${rows.length}`,
    )
  }
  return {
    ...plan,
    status: 'resolved',
    resolutionKind: 'paired',
    resolutionRef: { punch_pair_id: rows[0]!.id },
    resolutionNote: 'تمت المطابقة تلقائياً مع زوج البصمة',
    resolvedBy: 'system',
    resolvedAt: `2026-08-31T08:00:00${AMMAN_OFFSET}`,
  }
}

/**
 * Every item, ONE `INSERT … SELECT … FROM unnest(…)`, inside ONE `BEGIN`/`COMMIT` on ONE
 * client — the house pattern `p3/month.ts`'s own header argues for, replacing 160 statements
 * (159 rows, each its own implicit commit) with one (MAJOR finding, fixed). `ON CONFLICT (id)
 * DO UPDATE SET` now covers every mutable column (MAJOR finding, fixed): a re-seed without a
 * reset lands the loader's CURRENT numbers rather than freezing whatever the first run wrote
 * under the old `DO NOTHING`. `id` and `created_at` are the only columns never rewritten — and
 * `updated_at`, despite being in the SET list, effectively is not either: the statement's own
 * `WHERE … IS DISTINCT FROM …` (see its inline comment) skips the UPDATE branch entirely for a
 * row nothing actually changed about, which is the only way to stop `review_queue_item_touch`
 * (0302's own BEFORE UPDATE trigger) from stamping every row with a fresh `now()` on every
 * re-seed — the exact non-determinism "idempotent means IDENTICAL after a re-run" forbids.
 */
async function insertItems(rows: readonly ResolvedRow[], slaRuleId: string): Promise<void> {
  if (rows.length === 0) return

  const ids: string[] = []
  const kinds: string[] = []
  const severities: string[] = []
  const subjectRefs: string[] = []
  const evidences: string[] = []
  const siteIds: (string | null)[] = []
  const departmentIds: (string | null)[] = []
  const personIds: (string | null)[] = []
  const importBatchIds: (string | null)[] = []
  const periods: string[] = []
  const detectedAts: string[] = []
  const agedSinces: string[] = []
  const dueAts: string[] = []
  const escalatesToRoleIds: string[] = []
  const escalatedAts: (string | null)[] = []
  const blocksCloses: boolean[] = []
  const statuses: string[] = []
  const assignedTos: (string | null)[] = []
  const assignedAts: (string | null)[] = []
  const deferredUntils: (string | null)[] = []
  const deferReasonCodeIds: (string | null)[] = []
  const resolutionKinds: (string | null)[] = []
  const resolutionRefs: (string | null)[] = []
  const resolutionNotes: (string | null)[] = []
  const resolvedBys: (string | null)[] = []
  const resolvedAts: (string | null)[] = []
  const reasonCodeIds: (string | null)[] = []
  const createdAts: string[] = []
  const updatedAts: string[] = []

  for (const { kind, plan, sla } of rows) {
    const dueAt = addHours(plan.detectedAt, sla.due_after_hours)
    const updatedAt = plan.resolvedAt ?? plan.escalatedAt ?? (plan.deferredUntil !== null ? plan.agedSince : plan.detectedAt)

    ids.push(reviewQueueItemId(kind, plan.ordinal))
    kinds.push(kind)
    severities.push(plan.severity)
    subjectRefs.push(JSON.stringify(plan.subjectRef))
    evidences.push(JSON.stringify(plan.evidence))
    siteIds.push(plan.siteId)
    departmentIds.push(plan.departmentId)
    personIds.push(plan.personId)
    importBatchIds.push(plan.importBatchId)
    periods.push(PERIOD)
    detectedAts.push(plan.detectedAt)
    agedSinces.push(plan.agedSince)
    dueAts.push(dueAt)
    // `ROLE_ID` is exported from `access-control.ts` and takes a `RoleCode` — `escalates_to_role`
    // is a free-form string in `queueSlaParameters`'s own schema (nothing narrower is asked of
    // a rule parameter), and every value this seed's system rule set actually carries is a real
    // role code (`department_head` — see the module header's "due_at / escalates_to_role_id /
    // blocks_close" paragraph), so the cast is a fact about THIS seed's data, not the type.
    escalatesToRoleIds.push(ROLE_ID(sla.escalates_to_role as RoleCode))
    escalatedAts.push(plan.escalatedAt)
    blocksCloses.push(sla.blocks_close)
    statuses.push(plan.status)
    assignedTos.push(plan.assignedTo)
    assignedAts.push(plan.assignedTo !== null ? plan.detectedAt : null)
    deferredUntils.push(plan.deferredUntil)
    deferReasonCodeIds.push(plan.deferReasonCodeId)
    resolutionKinds.push(plan.resolutionKind)
    resolutionRefs.push(plan.resolutionRef !== null ? JSON.stringify(plan.resolutionRef) : null)
    resolutionNotes.push(plan.resolutionNote)
    resolvedBys.push(plan.resolvedBy)
    resolvedAts.push(plan.resolvedAt)
    reasonCodeIds.push(plan.reasonCodeId)
    createdAts.push(plan.detectedAt)
    updatedAts.push(updatedAt)
  }

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO review_queue_item
         (id, kind, severity, subject_ref, evidence, site_id, department_id, person_id,
          import_batch_id, period, detected_at, aged_since, due_at, escalates_to_role_id,
          escalated_at, blocks_close, queue_sla_rule_id, status, assigned_to, assigned_at,
          deferred_until, defer_reason_code_id, resolution_kind, resolution_ref,
          resolution_note, resolved_by, resolved_at, reason_code_id, created_at, updated_at)
       -- No created_by. review_queue_item is the one business table in this schema with no
       -- creator stamp (0302), and that is right rather than an omission: nobody CREATES a
       -- queue item — a detector raises it, and which detector is the kind. The columns that
       -- name a person (assigned_to, resolved_by) are the acts a person actually performed.
       SELECT r.id, r.kind, r.severity, r.subject_ref::jsonb, r.evidence::jsonb, r.site_id,
              r.department_id, r.person_id, r.import_batch_id, r.period,
              r.detected_at::timestamptz, r.aged_since::timestamptz, r.due_at::timestamptz,
              r.escalates_to_role_id, r.escalated_at::timestamptz, r.blocks_close, $30,
              r.status, r.assigned_to, r.assigned_at::timestamptz, r.deferred_until::timestamptz,
              r.defer_reason_code_id, r.resolution_kind, r.resolution_ref::jsonb,
              r.resolution_note, r.resolved_by, r.resolved_at::timestamptz, r.reason_code_id,
              r.created_at::timestamptz, r.updated_at::timestamptz
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                     $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[],
                     $13::text[], $14::text[], $15::text[], $16::bool[], $17::text[], $18::text[],
                     $19::text[], $20::text[], $21::text[], $22::text[], $23::text[], $24::text[],
                     $25::text[], $26::text[], $27::text[], $28::text[], $29::text[])
              AS r(id, kind, severity, subject_ref, evidence, site_id, department_id, person_id,
                   import_batch_id, period, detected_at, aged_since, due_at,
                   escalates_to_role_id, escalated_at, blocks_close, status, assigned_to,
                   assigned_at, deferred_until, defer_reason_code_id, resolution_kind,
                   resolution_ref, resolution_note, resolved_by, resolved_at, reason_code_id,
                   created_at, updated_at)
       ON CONFLICT (id) DO UPDATE SET
         kind                 = EXCLUDED.kind,
         severity             = EXCLUDED.severity,
         subject_ref          = EXCLUDED.subject_ref,
         evidence             = EXCLUDED.evidence,
         site_id              = EXCLUDED.site_id,
         department_id        = EXCLUDED.department_id,
         person_id            = EXCLUDED.person_id,
         import_batch_id      = EXCLUDED.import_batch_id,
         period               = EXCLUDED.period,
         detected_at          = EXCLUDED.detected_at,
         aged_since           = EXCLUDED.aged_since,
         due_at               = EXCLUDED.due_at,
         escalates_to_role_id = EXCLUDED.escalates_to_role_id,
         escalated_at         = EXCLUDED.escalated_at,
         blocks_close         = EXCLUDED.blocks_close,
         queue_sla_rule_id    = EXCLUDED.queue_sla_rule_id,
         status               = EXCLUDED.status,
         assigned_to          = EXCLUDED.assigned_to,
         assigned_at          = EXCLUDED.assigned_at,
         deferred_until       = EXCLUDED.deferred_until,
         defer_reason_code_id = EXCLUDED.defer_reason_code_id,
         resolution_kind      = EXCLUDED.resolution_kind,
         resolution_ref       = EXCLUDED.resolution_ref,
         resolution_note      = EXCLUDED.resolution_note,
         resolved_by          = EXCLUDED.resolved_by,
         resolved_at          = EXCLUDED.resolved_at,
         reason_code_id       = EXCLUDED.reason_code_id,
         updated_at           = EXCLUDED.updated_at
       -- review_queue_item_touch (0302) is a BEFORE UPDATE trigger that unconditionally sets
       -- NEW.updated_at := now(), AFTER this statement's own SET list has already run — so on
       -- every UPDATE, no matter what the updated_at assignment above says, the trigger has
       -- the last word. Without this WHERE, a re-seed of an UNCHANGED database would still
       -- fire an UPDATE on every row (an upsert with nothing genuinely different still
       -- executes the UPDATE branch) and the trigger would stamp a fresh wall-clock time on
       -- all 162 rows — the exact now()-in-a-seeded-row drift the house rule and the phase-3
       -- idempotent-seed gate exist to catch. Comparing every OTHER mutable column
       -- (deliberately excluding updated_at itself: comparing it would make an already-
       -- stomped row differ forever) turns a no-op re-seed into a true no-op — the UPDATE
       -- branch never runs, the trigger never fires, and updated_at stays exactly what the
       -- first INSERT (or the last REAL change) wrote.
       WHERE (review_queue_item.kind, review_queue_item.severity, review_queue_item.subject_ref,
              review_queue_item.evidence, review_queue_item.site_id,
              review_queue_item.department_id, review_queue_item.person_id,
              review_queue_item.import_batch_id, review_queue_item.period,
              review_queue_item.detected_at, review_queue_item.aged_since,
              review_queue_item.due_at, review_queue_item.escalates_to_role_id,
              review_queue_item.escalated_at, review_queue_item.blocks_close,
              review_queue_item.queue_sla_rule_id, review_queue_item.status,
              review_queue_item.assigned_to, review_queue_item.assigned_at,
              review_queue_item.deferred_until, review_queue_item.defer_reason_code_id,
              review_queue_item.resolution_kind, review_queue_item.resolution_ref,
              review_queue_item.resolution_note, review_queue_item.resolved_by,
              review_queue_item.resolved_at, review_queue_item.reason_code_id)
             IS DISTINCT FROM
             (EXCLUDED.kind, EXCLUDED.severity, EXCLUDED.subject_ref, EXCLUDED.evidence,
              EXCLUDED.site_id, EXCLUDED.department_id, EXCLUDED.person_id,
              EXCLUDED.import_batch_id, EXCLUDED.period, EXCLUDED.detected_at,
              EXCLUDED.aged_since, EXCLUDED.due_at, EXCLUDED.escalates_to_role_id,
              EXCLUDED.escalated_at, EXCLUDED.blocks_close, EXCLUDED.queue_sla_rule_id,
              EXCLUDED.status, EXCLUDED.assigned_to, EXCLUDED.assigned_at,
              EXCLUDED.deferred_until, EXCLUDED.defer_reason_code_id,
              EXCLUDED.resolution_kind, EXCLUDED.resolution_ref, EXCLUDED.resolution_note,
              EXCLUDED.resolved_by, EXCLUDED.resolved_at, EXCLUDED.reason_code_id)`,
      [
        ids, kinds, severities, subjectRefs, evidences, siteIds, departmentIds, personIds,
        importBatchIds, periods, detectedAts, agedSinces, dueAts, escalatesToRoleIds,
        escalatedAts, blocksCloses, statuses, assignedTos, assignedAts, deferredUntils,
        deferReasonCodeIds, resolutionKinds, resolutionRefs, resolutionNotes, resolvedBys,
        resolvedAts, reasonCodeIds, createdAts, updatedAts, slaRuleId,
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

export async function loadReviewQueue(): Promise<void> {
  const { id: slaRuleId, parameters } = await systemQueueSlaRule()
  const pools = await loadPools()
  const builders = makeBuilders(pools)
  const extraDeferred = makeExtraDeferred(pools)
  const extraResolved = makeExtraResolved(pools)
  const extraEscalated = makeExtraEscalated(pools)
  const seen = new Set<string>() // (kind, subject digest) — a defensive dup guard, see below

  const rows: ResolvedRow[] = []

  for (const [kindIndex, kind] of PHASE_3_QUEUE_KINDS.entries()) {
    const sla = resolveQueueSla(parameters, kind)
    const build = builders[kind]

    const plans: ItemPlan[] = []
    for (let i = 0; i < 10; i++) plans.push(build(kindIndex, i))
    const deferred = extraDeferred[kind]?.(kindIndex)
    if (deferred) plans.push(deferred)
    const resolved = extraResolved[kind]?.(kindIndex)
    if (resolved) plans.push(resolved)
    const escalated = extraEscalated[kind]?.(kindIndex, sla)
    if (escalated) plans.push(escalated)

    for (const seedPlan of plans) {
      const plan = await resolveAlreadyPairedSeedHold(kind, seedPlan)
      // `subject_key` is `md5(subject_ref::text)` and the partial UNIQUE is per (kind,
      // subject_key) for every status but `resolved` — this loader checks the same thing
      // ahead of the INSERT so a formula collision fails LOUDLY, at seed time, rather than
      // silently seeding fewer items under `ON CONFLICT DO UPDATE`.
      if (plan.status !== 'resolved') {
        const digest = `${kind}::${JSON.stringify(plan.subjectRef, Object.keys(plan.subjectRef).sort())}`
        if (seen.has(digest)) {
          throw new Error(`review queue seed: duplicate open subject for ${kind} — ${digest}`)
        }
        seen.add(digest)
      }
      // `admissibleResolutionKinds` (contracts/attendance/queue.ts) is the same table PD-116
      // checks the 422 against — this loader asserts against it too rather than trusting the
      // literal above to have stayed correct.
      const admissible = RESOLUTION_KINDS_BY_QUEUE_KIND[kind] as readonly ResolutionKind[]
      if (plan.resolutionKind && !admissible.includes(plan.resolutionKind)) {
        throw new Error(`review queue seed: "${plan.resolutionKind}" is not admissible for ${kind}`)
      }
      rows.push({ kind, plan, sla })
    }
  }

  await insertItems(rows, slaRuleId)
}
