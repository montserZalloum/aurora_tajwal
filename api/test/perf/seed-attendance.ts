import { createHash } from 'node:crypto'
import { gracePolicyParameters, roundingParameters } from '@tajwal/contracts'
import { seedRuleTemplates, templateId } from '../../db/seed/templates.js'
import { BIOTIME_COLUMNS } from '../../src/operations/attendance/ingestion/biotime-export.parser.js'
import { activateSeededRuleSet, seedDraftRuleSet, target } from '../fixtures/p0/index.js'
import { seedLookupsFixture } from '../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { PERF_FROM, PERF_PERIOD, seedPerfCohort } from '../fixtures/p2/perf-shutdown-456.js'
import { ensureDeviceFixture } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'

/** P3-T20 generated benchmark input; generated data is never committed. */
export type AttendancePerfDataset = {
  legalEntityId: string
  deviceId: string
  deviceSerial: string
  period: string
  contractIds: string[]
  bytes: Buffer
  filename: string
  history: Array<{ month: string; rows: number }>
  expected: {
    parsedRows: number
    physicalRows: number
    pairs: number
    markerBadge: string
    markerSourceRow: number
  }
}

/**
 * P3-T20 / PD-338: the ~80k-punch BioTime month (PERF_PERIOD, 2026-08) against a 36-month
 * punch history, composed out of the landed fixture surface rather than beside it.
 *
 * POPULATION. `seedPerfCohort()`'s canonical 456 shutdown contracts stay exactly as that
 * helper builds them (SHD-12, 12 h × 27 days); 844 further persons get employed contracts
 * on the same site/department, valid the whole month, with full-month 12 h roster cover —
 * the roster is the ceiling/suggestion, never the payment: everyone PUNCHES 08:00–16:00,
 * so `device_seconds` is 28,800 on every day, covered or not. Every one of the 1,300
 * persons carries a `person_identifier (kind = 'biotime_id', scope_site_id)` valid from the
 * first history month (PD-133: site scope, never device scope), so resolution quarantines
 * nobody.
 *
 * RULES. A two-kind system rule set — `rounding` and `grace_policy` at their shipped schema
 * defaults, targeted `legal_entity eq 'TAJWAL'` at scope level 0 — authored and activated
 * the way `grace-vs-discretion.spec.ts:205-226` does (PD-138's shape, no incumbent in a
 * perf-truncated database). Explicit and applicable, so cleaning/payable never fall back to
 * template defaults by accident (PD-275's warning about profile-targeted layers). The
 * shipped defaults are what make the duplicate collapse (duplicate_window_minutes = 3 >
 * the 1-minute gap) and leave 28,800 untouched by rounding (it is a multiple of every
 * shipped granularity).
 *
 * HISTORY. 36 consecutive months preceding PERF_PERIOD, every badge punching 08:00/16:00
 * every day on the ONE device serial the test groups by — 2,849,600 rows
 * (1,300 × 2 × 1,096 days), inside the test's 2.8–3.0M band. Rows are backdrop STATE only:
 * resolved person, kept, no pairs, no records, no cleaning actions — the upload under test
 * owns every outcome (ORCHESTRATION §2.5 A). One shell `import_batch` per month exists
 * because `punch_event.import_batch_id` is NOT NULL. `ensure_month_partitions` is called
 * with a months_back computed from the first history month, so no row lands in
 * `punch_event_default` whenever this runs.
 *
 * INCOMING FILE. Real `biotime-export.parser.ts` grammar: title line, `From … To …` window,
 * per-employee section header (`Employee: <name> [<badge>] Position: […] Department: … […]`)
 * followed by the ten-column header, then one line per punch. Every (person, day) emits
 * 08:00 Check In and 16:00 Check Out; the FIRST person of the canonical cohort additionally
 * emits a later 08:01 Check In on day 1 — the one duplicate the cleaning engine collapses
 * ("the later punch moves", cleaning.engine.ts:150). `parsedRows = 1,300 × 31 × 2 + 1 =
 * 80,601`; `pairs = 40,300`; `physicalRows` is the emitted line count, never the parser's
 * answer. `markerSourceRow` is tracked while the bytes are built, not hardcoded.
 */
export async function seedAttendancePerfDataset(): Promise<AttendancePerfDataset> {
  const EXTRA_HEADCOUNT = 844 // 456 canonical + 844 = 1,300 badges (PD-338)
  const DEVICE_SERIAL = 'T20PERF0000000001'
  const FIRST_HISTORY_MONTH = addMonths(PERF_PERIOD, -36)

  const cohort = await seedPerfCohort()

  const { rows: entities } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true',
  )
  const legalEntityId = entities[0]?.id
  if (!legalEntityId) throw new Error('seedAttendancePerfDataset: no default legal_entity')

  // The explicit, applicable rule layer (see header). Defaults are the shipped schemas'.
  await seedRuleTemplates()
  const { id: ruleSetId } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({}),
      },
      {
        kind: 'grace_policy',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('grace_policy'),
        parameters: gracePolicyParameters.parse({}),
      },
    ],
  })
  await activateSeededRuleSet(ruleSetId)

  const device = await ensureDeviceFixture(DEVICE_SERIAL, {
    siteId: cohort.siteId,
    name: 'T20 perf shutdown device',
    connection: 'export_file',
  })

  // ── the extra 844: persons, contracts (same shape seedPerfCohort uses), roster cover ──
  const lookups = await seedLookupsFixture()
  const jobTitleId = lookups.jobTitleIds[0]
  const extraPersonIds = Array.from(
    { length: EXTRA_HEADCOUNT },
    (_, i) => `PERF2PRSN${String(i).padStart(17, '0')}`,
  )
  const extraContractIds = Array.from(
    { length: EXTRA_HEADCOUNT },
    (_, i) => `PERF2EMPC${String(i).padStart(17, '0')}`,
  )
  await ownerPool().query(
    `INSERT INTO person (id, master_job_number, name_ar, status, hire_date, created_by)
     SELECT p.id, p.job_no, 'عامل شت داون ' || p.job_no, 'active', $3::date, 'perf'
       FROM unnest($1::text[], $2::text[]) AS p(id, job_no)`,
    [extraPersonIds, extraPersonIds.map((_, i) => String(800_000 + i)), PERF_FROM],
  )
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, person_id, site_id, department_id, job_title_id, attendance_type, effective_from,
        pay_rate_kind, pay_rate, created_by)
     SELECT c.id, c.person_id, $3, $4, $5, 'مقطوع', $6::date, 'daily', '14.0000', 'perf'
       FROM unnest($1::text[], $2::text[]) AS c(id, person_id)`,
    [extraContractIds, extraPersonIds, cohort.siteId, cohort.departmentId, jobTitleId, PERF_FROM],
  )
  await seedRosterCoverFixture({ contractIds: extraContractIds, period: PERF_PERIOD, hours: 12 })

  // ── badges: every person, site scope, valid from the first history month (PD-133) ──
  const personIds = [...cohort.personIds, ...extraPersonIds]
  const contractIds = [...cohort.contractIds, ...extraContractIds]
  const badges = personIds.map((_, i) => `T20B${String(i).padStart(6, '0')}`)
  await ownerPool().query(
    `INSERT INTO person_identifier
       (id, person_id, kind, value, scope_site_id, valid_from, source, created_by)
     SELECT b.id, b.person_id, 'biotime_id', b.value, $3, $4::date, 'perf', 'perf'
       FROM unnest($1::text[], $2::text[], $5::text[]) AS b(id, value, person_id)`,
    [
      badges.map((_, i) => `T20IDENT${String(i).padStart(17, '0')}`),
      badges,
      cohort.siteId,
      `${FIRST_HISTORY_MONTH}-01`,
      personIds,
    ],
  )

  // ── partitions BEFORE any history row, so nothing spills into punch_event_default ──
  const monthsBack = monthIndex(currentMonth()) - monthIndex(FIRST_HISTORY_MONTH)
  await ownerPool().query('SELECT ensure_month_partitions($1, $2, 12)', [
    'punch_event',
    monthsBack,
  ])

  // ── 36 months of history, one shell batch per month, chunked unnest inserts ──
  const history: Array<{ month: string; rows: number }> = []
  const CHUNK = 40_000
  for (let mi = 0; mi < 36; mi += 1) {
    const month = addMonths(FIRST_HISTORY_MONTH, mi)
    const days = daysIn(month)
    const batchId = `T20HISTB${String(mi).padStart(2, '0')}`
    const monthRows = personIds.length * days * 2
    await ownerPool().query(
      `INSERT INTO import_batch
         (id, source_kind, checksum, device_id, site_id, imported_by, window_start,
          window_end, status, row_count, inserted_count)
       VALUES ($1, 'biotime_export', $2, $3, $4, 'perf', $5::date, $6::date, 'completed', $7, $7)`,
      [
        batchId,
        createHash('sha256').update(`t20-history-${month}`).digest('hex'),
        device.id,
        cohort.siteId,
        `${month}-01`,
        `${month}-${String(days).padStart(2, '0')}`,
        monthRows,
      ],
    )

    const ids: string[] = []
    const badgeColumn: string[] = []
    const punchedAts: string[] = []
    const states: string[] = []
    const personColumn: string[] = []
    const entryDates: string[] = []
    const flush = async (): Promise<void> => {
      if (ids.length === 0) return
      await ownerPool().query(
        `INSERT INTO punch_event
           (id, import_batch_id, device_serial, raw_badge, punched_at, punch_state,
            person_id, resolution_status, resolution_reason, entry_date_provisional,
            cleaning_state)
         SELECT r.id, $1, $2, r.badge, r.punched_at, r.state, r.person_id, 'resolved',
                'matched_identifier', r.entry_date::date, 'kept'
           FROM unnest($3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::text[],
                       $8::date[]) AS r(id, badge, punched_at, state, person_id, entry_date)`,
        [batchId, DEVICE_SERIAL, ids.splice(0), badgeColumn.splice(0), punchedAts.splice(0),
          states.splice(0), personColumn.splice(0), entryDates.splice(0)],
      )
    }
    for (let bi = 0; bi < personIds.length; bi += 1) {
      for (let day = 1; day <= days; day += 1) {
        const date = `${month}-${String(day).padStart(2, '0')}`
        for (let half = 0; half < 2; half += 1) {
          ids.push(
            `T20H${String(mi).padStart(2, '0')}${String(bi).padStart(4, '0')}` +
              `${String(day).padStart(2, '0')}${half}`,
          )
          badgeColumn.push(badges[bi]!)
          punchedAts.push(`${date}T${half === 0 ? '08:00' : '16:00'}:00+03:00`)
          states.push(half === 0 ? 'check_in' : 'check_out')
          personColumn.push(personIds[bi]!)
          entryDates.push(date)
          if (ids.length === CHUNK) await flush()
        }
      }
    }
    await flush()
    history.push({ month, rows: monthRows })
  }

  // ── the incoming month, as a real BioTime export text ──
  const markerBadge = badges[0]!
  let markerSourceRow = -1
  const lines: string[] = [
    'Transaction',
    `From ${PERF_PERIOD}-01 00:00:00 To ${PERF_PERIOD}-31 23:59:59`,
  ]
  const columnHeader = BIOTIME_COLUMNS.join(',')
  for (let bi = 0; bi < personIds.length; bi += 1) {
    lines.push(
      `Employee: Perf Worker ${bi} [${badges[bi]}] Position: [Worker] ` +
        `Department: Shutdown [SHD]`,
    )
    lines.push(columnHeader)
    for (let day = 1; day <= 31; day += 1) {
      const date = `${PERF_PERIOD}-${String(day).padStart(2, '0')}`
      lines.push(`${date},08:00,Check In,,,,,${DEVICE_SERIAL},T20 Device,`)
      if (bi === 0 && day === 1) {
        // The one duplicate: a later same-state punch inside the 3-minute window. The
        // cleaning engine moves the LATER punch (cleaning.engine.ts:150) — this line.
        markerSourceRow = lines.length + 1
        lines.push(`${date},08:01,Check In,,,,,${DEVICE_SERIAL},T20 Device,`)
      }
      lines.push(`${date},16:00,Check Out,,,,,${DEVICE_SERIAL},T20 Device,`)
    }
  }
  if (markerSourceRow < 0) throw new Error('seedAttendancePerfDataset: marker row never emitted')

  const pairs = contractIds.length * 31
  return {
    legalEntityId,
    deviceId: device.id,
    deviceSerial: DEVICE_SERIAL,
    period: PERF_PERIOD,
    contractIds,
    bytes: Buffer.from(lines.join('\n'), 'utf8'),
    filename: `transaction-${PERF_PERIOD}.txt`,
    history,
    expected: {
      parsedRows: pairs * 2 + 1,
      physicalRows: lines.length,
      pairs,
      markerBadge,
      markerSourceRow,
    },
  }
}

/** `yyyy-MM` arithmetic, string-only — no Date, no timezone traps. */
function addMonths(period: string, delta: number): string {
  const total = monthIndex(period) + delta
  const year = Math.floor(total / 12)
  const month = (total % 12) + 1
  return `${year}-${String(month).padStart(2, '0')}`
}

function monthIndex(period: string): number {
  const [year, month] = period.split('-').map(Number)
  return year! * 12 + (month! - 1)
}

function daysIn(period: string): number {
  // The history span (2023-08…2026-07) needs the leap rule exactly once (2024-02).
  const [year, month] = period.split('-').map(Number)
  if (month === 2) return year! % 4 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(month!) ? 30 : 31
}

function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}
