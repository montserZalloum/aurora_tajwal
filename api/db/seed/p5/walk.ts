import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import {
  createAdvanceReconciliationService,
  createAdvanceRecoveryService,
  createAdvanceService,
  createEosService,
  createLeaveRequestService,
  createPayCycleService,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import {
  createPaymentInstructionService,
  createSettlementService,
} from '../../../src/money/disbursement/index.js'
import { ownerPool } from '../owner-pool.js'
import { SHIFT_TYPES } from '@tajwal/seed-data'
import { ensureReservedReasons } from '../../../src/kernel/audit/reserved-reasons.js'
import { payrollQueueSlaFor } from '../../../src/money/payroll/queue-sla.js'
import { departmentId as seedDepartmentId, employmentContractId, personId, siteId as seedSiteId, workPackageId } from '../p1/keys.js'
import { shiftTypeId as seedShiftTypeId } from '../p2/keys.js'
import { loadChains } from '../p6/chains.js'
import {
  approveDepartmentMonthForPayroll,
  restoreLegacyP5OvertimeWitnessApproval,
} from '../p7/walk.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  REFRESH_CONSUMERS,
  markRefreshConsumed,
  outstandingRefreshPairs,
} from '../../../src/operations/rostering/index.js'
import { leaveTypeId, payrollReasonCodeId } from './keys.js'
import {
  WALK_REFERENCE_DEPARTMENT_ID,
  WALK_SECOND_ENTITY_ID,
  WALK_SHUTDOWN_CYCLE_END,
  WALK_SHUTDOWN_CYCLE_START,
  WALK_SHUTDOWN_DEPARTMENT_ID,
  WALK_SHUTDOWN_HEADCOUNT,
  WALK_SHUTDOWN_WORK_PACKAGE,
  WALK_TWO_CONTRACT_JOB_NO,
  WALK_VOUCHER,
  shutdownAssignmentId,
  shutdownAttendanceId,
  shutdownPunchPairId,
  shutdownContractId,
  shutdownPatternId,
  shutdownPersonId,
  walkAccountingPeriodId,
  walkId,
  walkPayslipId,
  walkPayslipLineId,
  walkRunId,
} from './keys.js'

/**
 * P5-T30a — the phase-5 DEV SEED for `gate.md` §3's manual walk.
 *
 * `pnpm db:seed` must leave the running app with every object the twelve manual checks
 * name. This module is that load. It runs LAST inside `seedPhase5()`, after the phase-5
 * reference tables (leave types, SS bounds, tax brackets, reason codes) and after
 * phase 3's generated August month, and it is idempotent under a second `pnpm db:seed`
 * exactly like every other seed module: deterministic ids for every row it inserts and a
 * natural-key detection query before it drives a service whose id it cannot choose.
 *
 * ## The item → object → id table (the walk's own map)
 *
 * | §3 item | object | id / natural key | how the walk finds it on screen |
 * |---|---|---|---|
 * | 1 | accounting periods, five departments × Jun/Jul/Aug | `walkAccountingPeriodId(<CODE>,<YYYY-MM>)` | P-1's matrix; `CEM-D01` is the late alert (target day 1, open) |
 * | 2 | shutdown cohort (456) | `shutdownPersonId(i)` / `shutdownContractId(i)` | site SHD → «الشت داون — البوابة» (`SHD-WALK`) |
 * | 2 | shutdown free-date cycle | `(free_date, 2026-04-15 → 2026-05-16)` | P-2/P-12 cycle list |
 * | 2 | negative-net subject | `shutdownPersonId(0)` + voucher `WALK-ADV-NEG-NET` | the shutdown cohort's first person |
 * | 2 | second legal entity (empty brackets) | `WALK_SECOND_ENTITY_ID` (`TAJWAL-WALK-2`) | a person on an entity with zero brackets (run unreachable — see the defect below) |
 * | 3 · 7 | CEM-D03 payment run | `walkAccountingPeriodId('CEM-D03','2026-08')` | P-4: إبراهيم علي السعودي (80228), primary CEM-D03 |
 * | 4 | 20-day sick request | person 80000, 2026-09-03→22 | P-5 / A-7 leave requests |
 * | 5 | GAS-D02 payment run (sibling only) | `walkAccountingPeriodId('GAS-D02','2026-08')` | P-8: محمد عوض الزعبي (80728) reservation; pot warning on 80228 |
 * | 6 | advance window | scope `2026-08` | P-6 request window |
 * | 6 | approved-undisbursed advance | person 80228, status `approved` | P-6 |
 * | 6 | reconciliation gap 6,470 | run `walkRunId('recon')` + vouchers `WALK-ADV-REC-A/B` | P-6 reconciliation card (rows 3,000 + 3,470) |
 * | 6 | absent holder recovery | voucher `WALK-ADV-RECOVERY` | P-6 recovery |
 * | 8 | held instruction + suspense | person 80228 period 2026-08 | P-10 held list |
 * | 9 | unauthorised_overtime queue item | `walkId('queue_item','unauthorised_overtime')` | T-7 / P-11 blocking list |
 * | 10 | EOS subject 2023-06-01 / 600 | `walkId('person','eos-subject')` | E-10 |
 * | 11 | closed period with a slip | `walkAccountingPeriodId('TAD-D03','2026-08')` | override on a TAD-D03 slip → `PeriodClosed` |
 *
 * ## What is driven through a SERVICE, and what is written directly
 *
 * The run, the cycle, the advance and the leave request go through their services
 * (`createPayrollRunService`, `createPayCycleService`, `createAdvanceService`,
 * `createLeaveRequestService`); the classification a run reads is produced by the real
 * phase-4 runner. Everything else — accounting periods, the cohort's persons/contracts/
 * grids/attendance, the second entity, the reconciliation-gap slips, the queue item, the
 * EOS subject — is an INPUT the services read, and is written directly here.
 *
 * ## Reported defect
 *
 * One §3 item cannot be reached as written. A single `payroll_run` carries ONE
 * `legal_entity_id` (`compute.ts:1062`) and `loadContracts` filters
 * `ec.legal_entity_id = run.legal_entity_id` (`inputs.ts:372`), so a person on a SECOND
 * legal entity cannot appear in the default-entity shutdown run's halted list. Worse, a
 * run FOR the second entity is refused outright: `resolveRuleSnapshot` (`service.ts:130`)
 * raises `NoRuleResolves`, because the seeded system rule set's rules target
 * `legal_entity eq 'TAJWAL'` (see `rule.targeting`). So `tax_brackets_missing` is
 * UNREACHABLE until a second-entity rule set is seeded; the second entity and its empty
 * bracket set ARE seeded (`WALK_SECOND_ENTITY_ID`), and that is the reachable subject.
 */

const PERIOD = '2026-08'
const PREV_MONTHS = ['2026-06', '2026-07'] as const
const AMMAN = '+03:00'
const HOUR = 3600

const WALK_CTX = {
  actorId: 'p5-walk',
  actorRole: 'system',
  realm: 'staff' as const,
  requestId: 'p5-walk',
}

// ------------------------------------------------------------------ small helpers

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

function daysInMonth(period: string): number {
  const [year, month] = period.split('-').map(Number)
  return new Date(Date.UTC(year ?? 2026, month ?? 1, 0)).getUTCDate()
}

function dateOf(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, '0')}`
}

type DaySpec = { date: string; day_kind: string; seconds: number; shift_type_id: string | null }

function weekdayMonth(period: string, hours: number, restWeekdays: readonly number[], shiftId: string | null): DaySpec[] {
  const rest = new Set(restWeekdays)
  return Array.from({ length: daysInMonth(period) }, (_, index) => {
    const date = dateOf(period, index + 1)
    if (rest.has(isoWeekday(date))) return { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
    return { date, day_kind: 'work', seconds: hours * HOUR, shift_type_id: shiftId }
  })
}

async function all<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await ownerPool().query<T>(sql, params)
  return rows
}

async function one<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await all<T>(sql, params))[0]
}

async function defaultEntityId(): Promise<string> {
  const row = await one<{ id: string }>(`SELECT default_legal_entity_id() AS id`)
  if (!row) throw new Error('walk: no default legal entity')
  return row.id
}

async function scopeCtx(asOf: string, legalEntityId: string) {
  return {
    principal: {
      userAccountId: 'p5-walk',
      realm: 'staff' as const,
      roles: ['payroll_accountant'],
      permissions: [] as string[],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity' as const, ref: legalEntityId }],
    asOf,
  }
}

async function staffActors(): Promise<[string, string]> {
  const rows = await all<{ id: string }>(`SELECT id FROM user_account WHERE realm = 'staff' ORDER BY id LIMIT 2`)
  const first = rows[0]?.id
  const second = rows[1]?.id
  if (!first || !second) throw new Error('walk: fewer than two seeded staff user_accounts')
  return [first, second]
}

/** Resolve a seeded department by its preserved seed-local key, never a dropped DB label. */
async function departmentIdBySeedKey(siteCode: string, key: string): Promise<string> {
  const row = await one<{ id: string }>(
    `SELECT id FROM department WHERE id = $1`,
    [seedDepartmentId(siteCode, key)],
  )
  if (!row) throw new Error(`walk: no department ${siteCode}/${key} — did phase 1 run?`)
  return row.id
}

async function jobTitleId(): Promise<string> {
  const row = await one<{ id: string }>(`SELECT id FROM job_title ORDER BY id LIMIT 1`)
  if (!row) throw new Error('walk: no job_title — did phase 1 run?')
  return row.id
}

// ========================================================================= item 1

const PERIOD_DEPARTMENTS: ReadonlyArray<{ site: string; code: string; state: 'open' | 'proposed' | 'closed'; target: number }> = [
  { site: 'CEM', code: 'CEM-D01', state: 'open', target: 1 }, // the late alert (target day 1, no close)
  { site: 'CEM', code: 'CEM-D02', state: 'proposed', target: 5 }, // «proposed»
  { site: 'CEM', code: 'CEM-D03', state: 'open', target: 5 }, // «open» + item 3's primary run
  { site: 'GAS', code: 'GAS-D02', state: 'open', target: 5 }, // item 3 sibling + item 5 reservation
  { site: 'TAD', code: 'TAD-D03', state: 'open', target: 5 }, // «closed» AFTER its run (item 11)
]

async function loadAccountingPeriods(): Promise<void> {
  const [proposer, approver] = await staffActors()
  for (const department of PERIOD_DEPARTMENTS) {
    const departmentId = await departmentIdBySeedKey(department.site, department.code)
    for (const month of [...PREV_MONTHS, PERIOD]) {
      const state = month === PERIOD ? department.state : 'open'
      const id = walkAccountingPeriodId(department.code, month)
      if (state === 'closed') {
        await ownerPool().query(
          `INSERT INTO accounting_period
             (id, department_id, year_month, status, proposed_by, approved_by, target_day_of_month,
              proposed_at, approved_at, closed_at, reopened_count)
           VALUES ($1, $2, $3, 'closed', $4, $5, $6,
                   '2026-08-28T10:00:00${AMMAN}'::timestamptz,
                   '2026-08-29T10:00:00${AMMAN}'::timestamptz,
                   '2026-08-29T10:00:00${AMMAN}'::timestamptz, 0)
           ON CONFLICT (id) DO NOTHING`,
          [id, departmentId, month, proposer, approver, department.target],
        )
      } else if (state === 'proposed') {
        await ownerPool().query(
          `INSERT INTO accounting_period
             (id, department_id, year_month, status, proposed_by, target_day_of_month, proposed_at)
           VALUES ($1, $2, $3, 'proposed', $4, $5, '2026-08-28T10:00:00${AMMAN}'::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [id, departmentId, month, proposer, department.target],
        )
      } else {
        await ownerPool().query(
          `INSERT INTO accounting_period (id, department_id, year_month, status, target_day_of_month)
           VALUES ($1, $2, $3, 'open', $4)
           ON CONFLICT (id) DO NOTHING`,
          [id, departmentId, month, department.target],
        )
      }
    }
  }
}

// ========================================================================= item 2

async function ensureWalkDepartment(id: string, legalEntityId: string | null, siteKey: string, nameAr: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     SELECT $1, COALESCE($2, default_legal_entity_id()), s.id, $1, $3, '2026-01-01'::date, 'seed'
       FROM site s WHERE s.id = $4
     ON CONFLICT (id) DO NOTHING`,
    [id, legalEntityId, nameAr, seedSiteId(siteKey)],
  )
}

async function shiftTypeId(): Promise<string> {
  const seedType = SHIFT_TYPES.find((shift) => shift.code === 'SH-D10')
  if (!seedType) throw new Error('walk: SH-D10 seed identity is missing')
  const id = seedShiftTypeId(seedType.code, seedType.siteId)
  const row = await one<{ id: string }>('SELECT id FROM shift_type WHERE id = $1', [id])
  if (!row) throw new Error('walk: no SH-D10 shift type — did phase 2 run?')
  return row.id
}

async function ensureShutdownPattern(departmentId: string, shiftId: string): Promise<string> {
  const id = shutdownPatternId()
  await ownerPool().query(
    `INSERT INTO roster_pattern
       (id, scope_site_id, scope_department_id, code, name_ar, period_kind, period_start, period_end, created_by)
     SELECT $1, s.id, $2, 'SHD-WALK-GRID', 'شبكة الشت داون', 'monthly_slice', '2026-04-01'::date, '2026-05-31'::date, 'seed'
       FROM site s WHERE s.id = '${seedSiteId('SHD')}'
     ON CONFLICT (id) DO NOTHING`,
    [id, departmentId],
  )
  const days: DaySpec[] = [...weekdayMonth('2026-04', 8, [5], shiftId), ...weekdayMonth('2026-05', 8, [5], shiftId)]
  await ownerPool().query(
    `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id)
     SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id
       FROM jsonb_to_recordset($2::jsonb) AS d(date text, day_kind text, seconds int, shift_type_id text)
     ON CONFLICT (roster_pattern_id, date) DO UPDATE
        SET day_kind = EXCLUDED.day_kind, seconds = EXCLUDED.seconds, shift_type_id = EXCLUDED.shift_type_id`,
    [id, JSON.stringify(days)],
  )
  return id
}

async function ensureShutdownCohort(departmentId: string, patternId: string): Promise<void> {
  const titleId = await jobTitleId()
  const personIds: string[] = []
  const contractIds: string[] = []
  const assignmentIds: string[] = []
  const jobNumbers: string[] = []
  const rates: string[] = []
  for (let i = 0; i < WALK_SHUTDOWN_HEADCOUNT; i += 1) {
    personIds.push(shutdownPersonId(i))
    contractIds.push(shutdownContractId(i))
    assignmentIds.push(shutdownAssignmentId(i))
    jobNumbers.push(String(940000 + i))
    rates.push((12 + (i % 8) * 0.5).toFixed(4))
  }

  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, status, hire_date, ss_enrolled, ss_registered_wage, created_by)
     SELECT p.id, default_legal_entity_id(), p.job_no, 'عامل الشت داون ' || p.job_no, 'active', '2025-01-01'::date,
            true, p.rate::numeric, 'seed'
       FROM unnest($1::text[], $2::text[], $3::text[]) AS p(id, job_no, rate)
     ON CONFLICT (id) DO NOTHING`,
    [personIds, jobNumbers, rates],
  )

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     SELECT c.id, default_legal_entity_id(), c.person_id, s.id, $2, $3, 'يوميات',
            '2026-01-01'::date, 'daily', c.rate::numeric, true, 'active', 'seed'
       FROM unnest($1::text[], $4::text[], $5::text[]) AS c(id, person_id, rate)
       JOIN site s ON s.id = '${seedSiteId('SHD')}'
     ON CONFLICT (id) DO NOTHING`,
    [contractIds, departmentId, titleId, personIds, rates],
  )

  await ownerPool().query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id, valid_from, valid_to, reason, created_by)
     SELECT a.id, a.person_id, a.contract_id, $3, $4, '2026-01-01'::date, NULL, 'walk', 'seed'
       FROM unnest($1::text[], $2::text[], $5::text[]) AS a(id, person_id, contract_id)
     ON CONFLICT (id) DO NOTHING`,
    [assignmentIds, personIds, departmentId, patternId, contractIds],
  )

  const windowDays = (period: string, from: string, to: string): string[] =>
    weekdayMonth(period, 8, [5], null)
      .filter((day) => day.day_kind === 'work' && day.date >= from && day.date <= to)
      .map((day) => day.date)
  const normalDays = [...windowDays('2026-04', '2026-04-15', '2026-04-30'), ...windowDays('2026-05', '2026-05-01', '2026-05-16')]
  const specialDays = ['2026-04-15', '2026-04-16']

  const ids: string[] = []
  const personRefs: string[] = []
  const contractRefs: string[] = []
  const entryDates: string[] = []
  const captured: string[] = []
  // PD-673 R1: the DEVICE segment behind each of these rows. `source_flag` is 'آلي' and the
  // hours came off a badge, so the machine's pairing — not a supervisor's — is what stands
  // behind them; `device_seconds` in the INSERT below is this pair's own length, R3's Σ.
  // Without them the 12k rows are hours with no evidence, and
  // `attendance_record_has_effective_segment` (1150:342-375) refuses every one of them at
  // COMMIT once WS-F's cut-over date is set.
  const pairIds: string[] = []
  const inAts: string[] = []
  const outAts: string[] = []
  for (let i = 0; i < WALK_SHUTDOWN_HEADCOUNT; i += 1) {
    for (const entryDate of i === 0 ? specialDays : normalDays) {
      ids.push(shutdownAttendanceId(contractIds[i]!, entryDate))
      personRefs.push(personIds[i]!)
      contractRefs.push(contractIds[i]!)
      entryDates.push(entryDate)
      captured.push(`${entryDate}T20:00:00${AMMAN}`)
      // A 08:00 → 16:00 badge day, the same fixed window the test fixtures derive. Idempotent
      // by construction: the id is derived from (contract, date), so a re-seed finds it.
      pairIds.push(shutdownPunchPairId(contractIds[i]!, entryDate))
      inAts.push(`${entryDate}T08:00:00${AMMAN}`)
      outAts.push(`${entryDate}T16:00:00${AMMAN}`)
    }
  }
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
          person_id, employment_contract_id, created_by)
       SELECT p.id, p.in_at::timestamptz, p.out_at::timestamptz, p.entry_date::date, $7::int,
              'state_machine', 'device', 'machine', p.person_id, p.contract_id, 'seed'
         FROM unnest($1::text[], $2::text[], $3::text[], $4::date[], $5::timestamptz[], $6::timestamptz[])
              AS p(id, person_id, contract_id, entry_date, in_at, out_at)
       ON CONFLICT (id) DO NOTHING`,
      [pairIds, personRefs, contractRefs, entryDates, inAts, outAts, 8 * HOUR],
    )
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date, captured_at,
          device_seconds, payable_seconds, source_flag, created_by)
       SELECT r.id, r.person_id, r.contract_id, s.id, $6, r.entry_date::date, r.captured_at::timestamptz,
              $7::int, $7::int, 'آلي', 'seed'
         FROM unnest($1::text[], $2::text[], $3::text[], $4::date[], $5::timestamptz[])
              AS r(id, person_id, contract_id, entry_date, captured_at)
         JOIN site s ON s.id = '${seedSiteId('SHD')}'
       ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
      [ids, personRefs, contractRefs, entryDates, captured, departmentId, 8 * HOUR],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  // The negative-net subject's pot exceeds any realistic gross for two days.
  await ownerPool().query(`UPDATE person SET ss_registered_wage = 3500.0000 WHERE id = $1`, [shutdownPersonId(0)])
}

async function ensureClassification(departmentId: string, period: string): Promise<void> {
  const shutdownContracts = new Set(
    Array.from({ length: WALK_SHUTDOWN_HEADCOUNT }, (_, i) => shutdownContractId(i)),
  )
  // The shutdown cohort is bulk-seeded through owner SQL, which correctly dirties the
  // roster refresh queue. This department-month classifier is the seed's real, domain
  // classification pass for those records; remember the exact queue generations it covers
  // so a later unrelated T-2 acceptance does not drain and re-run all 900+ contract-months.
  const coveredRefreshPairs = await withTransaction(async (tx) =>
    (await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.classification)).filter(
      (pair) => shutdownContracts.has(pair.employment_contract_id) && pair.period === period,
    ),
  )
  const existing = await one<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM day_classification dc
       JOIN employment_contract ec ON ec.id = dc.employment_contract_id
      WHERE ec.department_id = $1
        AND dc.entry_date >= $2::date AND dc.entry_date < ($2::date + interval '1 month')`,
    [departmentId, `${period}-01`],
  )
  if (Number(existing?.n ?? '0') > 0 && coveredRefreshPairs.length === 0) return
  await createClassificationRunner().run({ scope: 'department', ref: departmentId, period }, WALK_CTX)
  if (coveredRefreshPairs.length > 0) {
    await withTransaction((tx) =>
      markRefreshConsumed(tx, REFRESH_CONSUMERS.classification, coveredRefreshPairs),
    )
  }
}

async function ensureShutdownCycle(contractIds: readonly string[], personIds: readonly string[]): Promise<string> {
  const existing = await one<{ id: string }>(
    `SELECT pc.id FROM pay_cycle pc
       JOIN pay_cycle_participation pcp ON pcp.pay_cycle_id = pc.id
      WHERE pcp.employment_contract_id = $1 LIMIT 1`,
    [contractIds[0]],
  )
  if (existing) return existing.id
  const service = createPayCycleService()
  const created = await service.create(
    {
      kind: 'free_date',
      period_start: WALK_SHUTDOWN_CYCLE_START,
      period_end: WALK_SHUTDOWN_CYCLE_END,
      end_mode: 'planned_editable',
      pay_model_rule_id: null,
      advance_batch_id: null,
      declared_standard_day_hours: null,
      work_package_ids: [workPackageId(WALK_SHUTDOWN_WORK_PACKAGE)],
    },
    WALK_CTX,
  )
  for (let i = 0; i < WALK_SHUTDOWN_HEADCOUNT; i += 1) {
    await service.addParticipant(
      created.cycle.id,
      {
        employment_contract_id: contractIds[i]!,
        person_id: personIds[i]!,
        work_package_id: workPackageId(WALK_SHUTDOWN_WORK_PACKAGE),
        routing: 'direct',
        personal_daily_rate: (13 + (i % 5) * 0.75).toFixed(4),
        rate_source_document_key: null,
      },
      WALK_CTX,
    )
  }
  return created.cycle.id
}

async function ensureSecondEntity(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default, status)
     VALUES ($1, 'TAJWAL-WALK-2', 'تجوال — كيان ثانٍ', 'Tajwal Walk 2', false, 'active')
     ON CONFLICT (id) DO NOTHING`,
    [WALK_SECOND_ENTITY_ID],
  )
  await ensureReservedReasons(ownerPool(), WALK_SECOND_ENTITY_ID)
  // ONLY a person (no department, contract or run). The empty bracket set is the
  // reachable subject; a `tax_brackets_missing` run is NOT reachable because
  // `resolveRuleSnapshot` (run/service.ts:130) refuses a run for this entity with
  // `NoRuleResolves` — the seeded system rule set's rules target
  // `legal_entity eq 'TAJWAL'` (see `rule.targeting`), so a SECOND entity resolves no
  // `pay_model`. Reported in the task's output. Keeping the subject to a bare person
  // also keeps it out of phase 2's `loadContracts()` and the harness's tenancy sweep.
  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, status, hire_date, ss_enrolled, ss_registered_wage, created_by)
     VALUES ($1, $2, '950000', 'عامل الكيان الثاني', 'active', '2025-01-01'::date, true, 600.0000, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [walkId('second_person', '0'), WALK_SECOND_ENTITY_ID],
  )
}

// =================================================================== items 3/5/7/11

const RUN_DEPARTMENTS: ReadonlyArray<{ site: string; code: string; close: boolean }> = [
  { site: 'CEM', code: 'CEM-D03', close: false }, // item 3 primary + item 7 department A
  { site: 'GAS', code: 'GAS-D02', close: false }, // item 3 sibling + item 5 reservation (80728)
  { site: 'TAD', code: 'TAD-D03', close: true }, // item 11 closed period with a slip
]

function isApprovalBasisMismatch(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const details = (error as { details?: unknown }).details
  if (typeof details !== 'object' || details === null) return false
  const items = (details as { items?: unknown }).items
  if (!Array.isArray(items)) return false
  return items.some((candidate: unknown) => {
    if (typeof candidate !== 'object' || candidate === null) return false
    const item = candidate as { kind?: unknown; reason_counts?: unknown }
    if (item.kind !== 'unapproved_days' || typeof item.reason_counts !== 'object' || item.reason_counts === null) {
      return false
    }
    return Number((item.reason_counts as { changed_since_run_start?: unknown }).changed_since_run_start ?? 0) > 0
  })
}

async function startFreshPaymentRun(periodId: string): Promise<{ runId: string; status: string | undefined }> {
  // Run start enforces the accounting-period lifecycle; only a required new computation
  // reopens a closed walk period. Approval restoration and freezing do not.
  await ownerPool().query(
    `UPDATE accounting_period SET status = 'open', approved_by = NULL, approved_at = NULL, closed_at = NULL
      WHERE id = $1 AND status <> 'open'`,
    [periodId],
  )
  const started = await createPayrollRunService().start(
    { accounting_period_id: periodId, version_kind: 'payment' },
    WALK_CTX,
  )
  const status = (await one<{ status: string }>('SELECT status FROM payroll_run WHERE id = $1', [started.run_id]))?.status
  return { runId: started.run_id, status }
}

async function reopenClosedPeriodForApprovalRebuild(
  departmentId: string,
  periodId: string,
  period: string,
): Promise<void> {
  const { rows: periodRows } = await ownerPool().query<{ status: string; legal_entity_id: string }>(
    'SELECT status, legal_entity_id FROM accounting_period WHERE id = $1',
    [periodId],
  )
  const row = periodRows[0]
  if (row?.status !== 'closed') return

  const approvals = await readAttendanceDayApprovals(ownerPool(), {
    legalEntityId: row.legal_entity_id,
    fromDate: `${period}-01`,
    toDate: `${period}-${String(daysInMonth(period)).padStart(2, '0')}`,
    departmentId,
  })
  if (approvals.every((approval) => approval.approved)) return

  // A P6 reset can remove the approval instances for this period. Workflow transitions
  // respect closed periods, so reopen only when the predicate proves the engine must rebuild
  // approval evidence; ordinary reseeds retain the closed TAD witness.
  await ownerPool().query(
    `UPDATE accounting_period SET status = 'open', approved_by = NULL, approved_at = NULL, closed_at = NULL
      WHERE id = $1 AND status = 'closed'`,
    [periodId],
  )
}

async function loadDepartmentRuns(): Promise<void> {
  await loadChains()
  for (const department of RUN_DEPARTMENTS) {
    const departmentId = await departmentIdBySeedKey(department.site, department.code)
    const periodId = walkAccountingPeriodId(department.code, PERIOD)
    await reopenClosedPeriodForApprovalRebuild(departmentId, periodId, PERIOD)
    // approveDepartmentMonthForPayroll classifies after seeding any explicit legacy
    // close witness, so this is the first month-wide classifier pass for the department.
    await approveDepartmentMonthForPayroll(departmentId, PERIOD)
    const existing = await one<{ id: string; status: string }>(
      `SELECT id, status FROM payroll_run
        WHERE accounting_period_id = $1 AND version_kind = 'payment'
        ORDER BY sequence DESC LIMIT 1`,
      [periodId],
    )
    let runId = existing?.id
    let runStatus = existing?.status
    if (!existing || runStatus === 'halted' || runStatus === 'failed') {
      const started = await startFreshPaymentRun(periodId)
      runId = started.runId
      runStatus = started.status
    }
    // PD-656 permits settlement only from a frozen payment version. The seed's payable
    // months therefore exercise the same gate as close: after the engine has approved
    // each sheet, freeze the completed payment run before settlement fixtures consume it.
    if (runId && runStatus === 'completed') {
      try {
        await createPayrollRunService().freeze(runId, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, WALK_CTX)
      } catch (error) {
        // Runs made before 1124, or runs whose approvals were rebuilt after P6's reset,
        // have no matching start basis. They remain immutable evidence; a new run captures
        // today's legitimate engine approvals before this dev walk can pay it.
        if (!isApprovalBasisMismatch(error)) throw error
        const replacement = await startFreshPaymentRun(periodId)
        runId = replacement.runId
        runStatus = replacement.status
        if (runId && runStatus === 'completed') {
          await createPayrollRunService().freeze(runId, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, WALK_CTX)
        }
      }
    }
  }
  // item 11: TAD-D03's period is CLOSED so an override apply on its slip is `PeriodClosed`.
  const [proposer, approver] = await staffActors()
  await ownerPool().query(
    `UPDATE accounting_period
        SET status = 'closed', proposed_by = COALESCE(proposed_by, $2),
            approved_by = $3, proposed_at = COALESCE(proposed_at, now()), approved_at = now(), closed_at = now()
      WHERE id = $1
        AND (status <> 'closed' OR proposed_by IS NULL OR approved_by IS DISTINCT FROM $3
          OR proposed_at IS NULL OR approved_at IS NULL OR closed_at IS NULL)`,
    [walkAccountingPeriodId('TAD-D03', PERIOD), proposer, approver],
  )
}

/** P6 resets attendance for its QA baseline; the full seed restores P5's payable months after that reset. */
export async function restorePayrollApprovalState(): Promise<void> {
  await loadChains()
  for (const department of RUN_DEPARTMENTS) {
    const departmentId = await departmentIdBySeedKey(department.site, department.code)
    // P6 resets approval instances. Rebuild their evidence through the engine without
    // reopening TAD unless the reset actually removed its approvals; no new run starts here.
    await reopenClosedPeriodForApprovalRebuild(
      departmentId,
      walkAccountingPeriodId(department.code, PERIOD),
      PERIOD,
    )
    await approveDepartmentMonthForPayroll(departmentId, PERIOD)
  }
  // The full dev seed keeps the same closed TAD witness after P6 has reset the
  // approval engine and the payroll months have been restored through it.
  const [proposer, approver] = await staffActors()
  await ownerPool().query(
    `UPDATE accounting_period
        SET status = 'closed', proposed_by = COALESCE(proposed_by, $2),
            approved_by = $3, proposed_at = COALESCE(proposed_at, now()), approved_at = now(), closed_at = now()
      WHERE id = $1
        AND (status <> 'closed' OR proposed_by IS NULL OR approved_by IS DISTINCT FROM $3
          OR proposed_at IS NULL OR approved_at IS NULL OR closed_at IS NULL)`,
    [walkAccountingPeriodId('TAD-D03', PERIOD), proposer, approver],
  )
}

// ========================================================================= item 4

async function loadSickRequest(): Promise<void> {
  const sick = leaveTypeId('SICK')
  const person = personId('80000')
  const existing = await one<{ id: string }>(
    `SELECT id FROM leave_request WHERE person_id = $1 AND leave_type_id = $2 AND from_date = '2026-09-03' LIMIT 1`,
    [person, sick],
  )
  if (existing) return
  const service = createLeaveRequestService()
  const created = await service.create(
    {
      person_id: person,
      employment_contract_id: employmentContractId('CNT-80000-1'),
      leave_type_id: sick,
      // The P3 demo month seeds August attendance for this subject. Keep the walk's 20-day
      // sick case separate from those worked dates so the owner-approved conflict rule does
      // not turn the demonstration fixture into an unresolved payroll blocker.
      from_date: '2026-09-03',
      to_date: '2026-09-22',
      days: '20.00' as never,
      document_key: null,
    },
    WALK_CTX,
  )
  await service.decide(
    created.request.id,
    { note: 'بوابة المراجعة — بدون إثبات دخول مستشفى', document_key: null, condition_kind: null },
    WALK_CTX,
    'approve',
  )
}

// ========================================================================= item 6

async function ensureAdvanceWindow(): Promise<void> {
  const existing = await one<{ id: string }>(`SELECT id FROM advance_request_window WHERE scope_ref = $1 LIMIT 1`, [PERIOD])
  if (existing) return
  await createAdvanceService().openWindow(
    { scope_ref: PERIOD, opens_at: `2026-08-01T00:00:00${AMMAN}`, closes_at: `2026-08-31T23:59:59${AMMAN}` },
    WALK_CTX,
  )
}

async function advanceByVoucher(voucher: string): Promise<string | undefined> {
  return (await one<{ id: string }>(`SELECT id FROM advance WHERE voucher_no = $1 LIMIT 1`, [voucher]))?.id
}

async function ensureDisbursedAdvance(holder: string, amount: string, voucher: string, installmentDue: string): Promise<string> {
  const existing = await advanceByVoucher(voucher)
  if (existing) return existing
  const service = createAdvanceService()
  const created = await service.request(
    { person_id: holder, requested_amount: amount as never, pay_cycle_id: null, request_window_id: null, statement_ref: null },
    WALK_CTX,
  )
  await service.review(created.advance.id, { approved_amount: amount as never, note: null }, WALK_CTX)
  await service.approve(created.advance.id, { note: null }, WALK_CTX)
  await service.voucher(created.advance.id, { voucher_no: voucher, statement_ref: null }, WALK_CTX)
  await service.disburse(
    created.advance.id,
    {
      channel: 'bank',
      disbursed_at: `2026-08-05T10:00:00${AMMAN}`,
      installments: [{ sequence: 1, due_period: installmentDue, amount }],
    } as never,
    WALK_CTX,
  )
  return created.advance.id
}

async function ensureApprovedUndisbursed(): Promise<void> {
  const existing = await one<{ id: string }>(
    `SELECT id FROM advance WHERE person_id = $1 AND status = 'approved' LIMIT 1`,
    [personId(WALK_TWO_CONTRACT_JOB_NO)],
  )
  if (existing) return
  const service = createAdvanceService()
  const created = await service.request(
    { person_id: personId(WALK_TWO_CONTRACT_JOB_NO), requested_amount: '200.0000' as never, pay_cycle_id: null, request_window_id: null, statement_ref: null },
    WALK_CTX,
  )
  await service.review(created.advance.id, { approved_amount: '180.0000' as never, note: null }, WALK_CTX)
  await service.approve(created.advance.id, { note: 'جاهزة للصرف — لم تُصرف بعد' }, WALK_CTX)
}

/**
 * The 6,470 gap's rows (requirements.md:565, H3): vouchered 12,000 + 7,280 against
 * withheld 15,000 + 10,750, so `(15,000−12,000) + (10,750−7,280) = 3,000 + 3,470`.
 *
 * The withheld side is seeded directly: no run can withhold 15,000 from a 600-gross slip
 * without a negative net, and the reconciliation service is the CONSUMER of
 * `payslip_line` here, not the writer of it.
 */
const RECON_ROWS = [
  { key: 'a', personJobNo: '80562', contractNo: 'CNT-80562-1', gross: '600.0000', withheld: '15000.0000', net: '-14400.0000' },
  { key: 'b', personJobNo: '80728', contractNo: 'CNT-80728-1', gross: '500.0000', withheld: '10750.0000', net: '-10250.0000' },
] as const

async function ensureReconciliationGap(): Promise<void> {
  const run = walkRunId('recon')
  const ruleSet = await one<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set WHERE kind = 'system' AND status = 'active' LIMIT 1`,
  )
  if (!ruleSet) throw new Error('walk: no active system rule set')
  const [actor] = await staffActors()
  const periodId = walkAccountingPeriodId('CEM-WALK', PERIOD)
  await ownerPool().query(
    `INSERT INTO accounting_period (id, department_id, year_month, status, target_day_of_month)
     VALUES ($1, $2, $3, 'open', 5)
     ON CONFLICT (id) DO NOTHING`,
    [periodId, WALK_REFERENCE_DEPARTMENT_ID, PERIOD],
  )
  await ownerPool().query(
    `INSERT INTO payroll_run
       (id, accounting_period_id, version_kind, sequence, status, rule_snapshot_id, rule_set_version,
        frozen, computed_by, computed_at)
     VALUES ($1, $2, 'payment', 1, 'completed', $3, $4, false, $5, '2026-08-31T12:00:00${AMMAN}'::timestamptz)
     ON CONFLICT (id) DO NOTHING`,
    [run, periodId, ruleSet.id, ruleSet.version, actor],
  )
  for (const row of RECON_ROWS) {
    await ownerPool().query(
      `INSERT INTO payslip
         (id, payroll_run_id, person_id, employment_contract_id, is_person_primary, gross, deductions,
          net, status, period_ref)
       VALUES ($1, $2, $3, $4, true, $5::numeric, $6::numeric, $7::numeric, 'computed', $8)
       ON CONFLICT (id) DO NOTHING`,
      [walkPayslipId(`recon:${row.key}`), run, personId(row.personJobNo), employmentContractId(row.contractNo), row.gross, row.withheld, row.net, PERIOD],
    )
    await ownerPool().query(
      `INSERT INTO payslip_line
         (id, payslip_id, line_type, quantity, exact_amount, amount, sequence)
       VALUES ($1, $2, 'advance_repayment', 1.00, $3::numeric, trunc($3::numeric, 4), 1)
       ON CONFLICT (payslip_id, sequence) DO NOTHING`,
      [walkPayslipLineId(`recon:${row.key}:1`), walkPayslipId(`recon:${row.key}`), row.withheld],
    )
  }
  await ensureDisbursedAdvance(personId('80562'), '12000.0000', WALK_VOUCHER.reconciliationA, PERIOD)
  await ensureDisbursedAdvance(personId('80728'), '7280.0000', WALK_VOUCHER.reconciliationB, PERIOD)
  await createAdvanceReconciliationService().reconcile(await scopeCtx(PERIOD, await defaultEntityId()), PERIOD, { raiseQueueItems: true })
}

async function ensureRecovery(): Promise<void> {
  const advanceId = await ensureDisbursedAdvance(personId('80000'), '900.0000', WALK_VOUCHER.recoveryAbsent, '2026-09')
  const existing = await one<{ id: string }>(
    `SELECT id FROM advance_recovery WHERE advance_id = $1 AND stage <> 'closed' LIMIT 1`,
    [advanceId],
  )
  if (existing) return
  await createAdvanceRecoveryService().open(
    advanceId,
    { last_known_contact: null, note: 'عامل غائب — لا بيانات اتصال' },
    WALK_CTX,
  )
}

// ========================================================================= item 8

async function ensureHeldInstruction(): Promise<void> {
  const person = personId(WALK_TWO_CONTRACT_JOB_NO)
  const existingSettlement = await one<{ id: string; status: string }>(
    `SELECT id, status FROM settlement WHERE person_id = $1 AND period_ref = $2 LIMIT 1`,
    [person, PERIOD],
  )
  let settlementId = existingSettlement?.id
  if (!settlementId) {
    settlementId = (
      await createSettlementService().assemble({ period: PERIOD, person_id: person }, WALK_CTX)
    ).settlement.id
  }
  const settlement = await one<{ status: string }>(`SELECT status FROM settlement WHERE id = $1`, [settlementId])
  if (settlement?.status === 'assembled') {
    await createSettlementService().settle(settlementId, WALK_CTX)
  }
  const instruction = await one<{ id: string; status: string; channel: string }>(
    `SELECT id, status, channel FROM payment_instruction WHERE settlement_id = $1 LIMIT 1`,
    [settlementId],
  )
  if (!instruction || instruction.status === 'موقف') return
  const service = createPaymentInstructionService()
  if (instruction.status === 'incomplete') {
    // The person's disbursement profile is `cash` with no voucher, so settle left the
    // instruction `incomplete`. Fill the channel before holding it — the same order the
    // P-10 screen takes, and `payment_instruction_held_is_complete` needs a normal row.
    const [cashier] = await staffActors()
    await service.setChannelData(
      instruction.id,
      {
        channel: 'cash',
        channel_data: { voucher_no: 'WALK-CASH-1', cashier_id: cashier, signature_key: 'walk' },
      },
      WALK_CTX,
    )
  }
  await service.hold(
    instruction.id,
    { reason_code_id: payrollReasonCodeId('RC-P01') },
    WALK_CTX,
  )
}

// ========================================================================= item 9

async function loadOvertimeQueueItem(): Promise<void> {
  const departmentId = await departmentIdBySeedKey('GAS', 'GAS-D02')
  // The SLA the item carries is the entity's `queue_sla` rule's answer for the kind (PD-122,
  // P5-FIX-19 / PD-426) — the phase-3 gate `seed-idempotent` refuses a seeded item with a
  // literal null rule id.
  const { rows: entity } = await ownerPool().query<{ id: string }>(`SELECT id FROM legal_entity ORDER BY id LIMIT 1`)
  const sla = await payrollQueueSlaFor(ownerPool(), entity[0]?.id ?? '', 'unauthorised_overtime', true)
  // This row is a pre-gate close-defense witness, not a newly detected queue item.
  // Preserve the historical blocking value even when today's active SLA resolves false.
  const legacyBlocksClose = true
  await ownerPool().query(
    `INSERT INTO review_queue_item
       (id, kind, severity, subject_ref, evidence, site_id, department_id, person_id, period,
        detected_at, aged_since, blocks_close, status, due_at, escalates_to_role_id, queue_sla_rule_id)
     SELECT $1, 'unauthorised_overtime', 'high', $2::jsonb, $3::jsonb,
            s.id, $4, $5, $6::char(7),
            '2026-08-20T09:00:00${AMMAN}'::timestamptz, '2026-08-20T09:00:00${AMMAN}'::timestamptz,
            $7, 'open',
            CASE WHEN $8::int IS NULL THEN NULL ELSE '2026-08-20T09:00:00${AMMAN}'::timestamptz + make_interval(hours => $8::int) END,
            $9, $10
       FROM site s WHERE s.id = '${seedSiteId('GAS')}'
     ON CONFLICT (id) DO UPDATE
       SET legal_entity_id = EXCLUDED.legal_entity_id,
           kind = EXCLUDED.kind,
           severity = EXCLUDED.severity,
           subject_ref = EXCLUDED.subject_ref,
           evidence = EXCLUDED.evidence,
           site_id = EXCLUDED.site_id,
           department_id = EXCLUDED.department_id,
           person_id = EXCLUDED.person_id,
           period = EXCLUDED.period,
           detected_at = EXCLUDED.detected_at,
           aged_since = EXCLUDED.aged_since,
           blocks_close = EXCLUDED.blocks_close,
           status = 'open',
           due_at = EXCLUDED.due_at,
           escalates_to_role_id = EXCLUDED.escalates_to_role_id,
           escalated_at = NULL,
           queue_sla_rule_id = EXCLUDED.queue_sla_rule_id,
           assigned_to = NULL,
           assigned_at = NULL,
           deferred_until = NULL,
           defer_reason_code_id = NULL,
           resolution_kind = NULL,
           resolution_ref = NULL,
           resolution_note = NULL,
           resolved_by = NULL,
           resolved_at = NULL,
           reason_code_id = NULL,
           updated_at = now()`,
    [
      walkId('queue_item', 'unauthorised_overtime'),
      JSON.stringify({ employment_contract_id: employmentContractId('CNT-80228-2'), entry_date: '2026-08-18' }),
      JSON.stringify({ reason: 'ساعات إضافية غير مصرّحة — تتطلب قراراً' }),
      departmentId,
      personId('80228'),
      PERIOD,
      legacyBlocksClose,
      sla.dueAfterHours,
      sla.escalatesToRoleId,
      sla.queueSlaRuleId,
    ],
  )
}

// ======================================================================== item 10

async function loadEosSubject(): Promise<void> {
  const person = walkId('person', 'eos-subject')
  const contract = walkId('contract', 'eos-subject')
  await ownerPool().query(
    // NOT ss-enrolled (PD-372/PD-395): the whole span accrues at the shipped share.
    // `eos-from-hire-date.spec.ts`'s subject is unenrolled, which is what makes the hand
    // figure 1157 / 3.167693 / 1900.6160 reachable.
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, status, hire_date, ss_enrolled, ss_registered_wage, created_by)
     SELECT $1, default_legal_entity_id(), '960000', 'مستحق نهاية الخدمة', 'active', '2023-06-01'::date, false, NULL, 'seed'
     ON CONFLICT (id) DO NOTHING`,
    [person],
  )
  await ownerPool().query(`UPDATE person SET ss_enrolled = false, ss_enrolled_from = NULL WHERE id = $1`, [person])
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     SELECT $1, default_legal_entity_id(), $2, s.id, $3, $4, 'شهري', '2023-06-01'::date, 'monthly', 600.0000, true, 'active', 'seed'
       FROM site s WHERE s.id = '${seedSiteId('CEM')}'
     ON CONFLICT (id) DO NOTHING`,
    [contract, person, WALK_REFERENCE_DEPARTMENT_ID, await jobTitleId()],
  )
  await createEosService().accrual(await scopeCtx(PERIOD, await defaultEntityId()), person, { as_of: '2026-08-01' })
}

// ========================================================================== driver

export async function loadWalk(): Promise<void> {
  await loadAccountingPeriods()

  await ensureWalkDepartment(WALK_SHUTDOWN_DEPARTMENT_ID, null, 'SHD', 'الشت داون — البوابة')
  await ensureWalkDepartment(WALK_REFERENCE_DEPARTMENT_ID, null, 'CEM', 'بوابة المراجعة')
  const patternId = await ensureShutdownPattern(WALK_SHUTDOWN_DEPARTMENT_ID, await shiftTypeId())
  await ensureShutdownCohort(WALK_SHUTDOWN_DEPARTMENT_ID, patternId)
  await ensureClassification(WALK_SHUTDOWN_DEPARTMENT_ID, '2026-04')
  await ensureClassification(WALK_SHUTDOWN_DEPARTMENT_ID, '2026-05')
  const contractIds = Array.from({ length: WALK_SHUTDOWN_HEADCOUNT }, (_, i) => shutdownContractId(i))
  const personIds = Array.from({ length: WALK_SHUTDOWN_HEADCOUNT }, (_, i) => shutdownPersonId(i))
  await ensureShutdownCycle(contractIds, personIds)
  await ensureDisbursedAdvance(personIds[0]!, '2500.0000', WALK_VOUCHER.negativeNet, '2026-04')
  await ensureSecondEntity()

  await loadDepartmentRuns()
  await loadSickRequest()
  await ensureAdvanceWindow()
  await ensureApprovedUndisbursed()
  await ensureReconciliationGap()
  await ensureRecovery()
  await ensureHeldInstruction()
  await loadOvertimeQueueItem()
  await loadEosSubject()
}

/** The full seed calls this after P7's normal workflow, creating the legacy close witness. */
export async function restoreLegacyOvertimeCloseWitness(): Promise<void> {
  await loadOvertimeQueueItem()
  await restoreLegacyP5OvertimeWitnessApproval()
}
