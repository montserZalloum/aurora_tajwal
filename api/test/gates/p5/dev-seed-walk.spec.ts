import { describe, expect, it } from 'vitest'
import { seedAll } from '../../../db/seed/index.js'
import { ownerPool, seedOnceForFile } from '../../setup.js'
import { departmentId as seedDepartmentId } from '../../../db/seed/p1/keys.js'
import {
  WALK_SECOND_ENTITY_ID,
  WALK_SHUTDOWN_DEPARTMENT_ID,
  WALK_SHUTDOWN_HEADCOUNT,
  WALK_TWO_CONTRACT_JOB_NO,
  WALK_VOUCHER,
  shutdownPersonId,
  walkAccountingPeriodId,
  walkId,
} from '../../../db/seed/p5/keys.js'

/**
 * `gates/p5/dev-seed-walk.spec.ts` — P5-T30a's own smoke assertions.
 *
 * `pnpm db:seed` must leave the running app with every object `gate.md` §3's twelve manual
 * checks name. This spec drives the REAL seed (`seedAll`, the body `pnpm db:seed` executes)
 * and reads back ONE object per item, so a fresh seed that silently loses a scenario turns
 * this red with the item named. It follows `gates/p4/dev-seed-historical-witnesses.spec.ts`'s
 * shape (drive the seed, query `ownerPool`, no fixtures seeding the subject).
 *
 * The full item → object → id table lives in `api/db/seed/p5/walk.ts`'s header.
 */

const JOB = {
  twoContract: WALK_TWO_CONTRACT_JOB_NO, // 80228 — primary CEM-D03, sibling GAS-D02
  reservation: '80728', // primary CEM-D04 (unrun), sibling GAS-D02
  leave: '80000',
  eos: '960000',
} as const

const SHUTDOWN_DEPT = `d.id = '${WALK_SHUTDOWN_DEPARTMENT_ID}'`

describe('P5 · the dev seed carries gate.md §3 twelve-item walk', () => {
  seedOnceForFile(seedAll, 600_000)

  it('item 1 — accounting periods show open / proposed / closed and a late target day', async () => {
    const { rows } = await ownerPool().query<{ status: string; name_ar: string; target: number | null }>(
      `SELECT ap.status, d.name_ar, ap.target_day_of_month AS target
         FROM accounting_period ap JOIN department d ON d.id = ap.department_id
        WHERE ap.year_month = '2026-08'
          AND d.id = ANY ($1::text[])
        ORDER BY d.name_ar`,
      [[seedDepartmentId('CEM', 'CEM-D01'), seedDepartmentId('CEM', 'CEM-D02'), seedDepartmentId('CEM', 'CEM-D03'), seedDepartmentId('GAS', 'GAS-D02'), seedDepartmentId('TAD', 'TAD-D03')]],
    )
    const states = new Set(rows.map((row) => row.status))
    expect(states.has('open'), 'no open period').toBe(true)
    expect(states.has('proposed'), 'no proposed period').toBe(true)
    expect(states.has('closed'), 'no closed period').toBe(true)
    const late = rows.find((row) => row.name_ar === 'الإنتاج')
    expect(late?.target, 'the late department names a past target day').toBe(1)
    expect(late?.status, 'the late department is not closed (the alert locks nothing)').toBe('open')
  })

  it('item 2 — the shutdown cycle has 456 participants, two halves and personal rates', async () => {
    const { rows } = await ownerPool().query<{
      kind: string
      period_start: string
      period_end: string
      status: string
      participants: string
      rates: string
    }>(
      `SELECT pc.kind, pc.period_start::text, pc.period_end::text, pc.status,
              count(pcp.*)::text AS participants,
              count(DISTINCT pcp.personal_daily_rate)::text AS rates
         FROM pay_cycle pc
         JOIN pay_cycle_participation pcp ON pcp.pay_cycle_id = pc.id
         JOIN employment_contract ec ON ec.id = pcp.employment_contract_id
         JOIN department d ON d.id = ec.department_id
        WHERE ${SHUTDOWN_DEPT}
        GROUP BY pc.id`,
    )
    const cycle = rows[0]
    expect(cycle?.kind, 'not a free-date cycle').toBe('free_date')
    expect(cycle?.period_start, 'the first calendar-month half').toBe('2026-04-15')
    expect(cycle?.period_end, 'the second calendar-month half').toBe('2026-05-16')
    expect(cycle?.status, 'item 2 says the cycle is NOT yet run').toBe('open')
    expect(Number(cycle?.participants), 'not 456 participants').toBe(WALK_SHUTDOWN_HEADCOUNT)
    expect(Number(cycle?.rates), 'participants carry personal daily rates').toBeGreaterThan(1)

    const { rows: grid } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pattern_day pd
         JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
         JOIN department d ON d.id = rp.scope_department_id
        WHERE ${SHUTDOWN_DEPT}`,
    )
    expect(Number(grid[0]?.n), 'the shutdown cohort carries grids').toBeGreaterThan(0)
  })

  it('item 2 — the negative-net subject and the second entity are seeded', async () => {
    const { rows } = await ownerPool().query<{ pot: string; days: string; advances: string }>(
      `SELECT p.ss_registered_wage::text AS pot,
              (SELECT count(*)::text FROM attendance_record ar WHERE ar.person_id = p.id) AS days,
              (SELECT count(*)::text FROM advance a WHERE a.person_id = p.id) AS advances
         FROM person p WHERE p.id = $1`,
      [shutdownPersonId(0)],
    )
    const subject = rows[0]
    expect(subject?.pot, 'the negative-net subject has no registered pot').toBeTruthy()
    expect(Number(subject?.pot), 'the pot must outrun the pay').toBeGreaterThan(0)
    expect(Number(subject?.days), 'the subject is paid for too few days to cover the pot').toBeLessThanOrEqual(2)
    expect(Number(subject?.advances), 'the subject carries an advance').toBeGreaterThanOrEqual(1)

    const { rows: brackets } = await ownerPool().query<{ n: string; entity: string }>(
      `SELECT (SELECT count(*)::text FROM income_tax_bracket WHERE legal_entity_id = $1) AS n,
              (SELECT code FROM legal_entity WHERE id = $1) AS entity`,
      [WALK_SECOND_ENTITY_ID],
    )
    expect(brackets[0]?.entity, 'the second legal entity is not seeded').toBe('TAJWAL-WALK-2')
    expect(brackets[0]?.n, 'the second entity deliberately has an EMPTY bracket set').toBe('0')
  })

  it('item 3 — the two-contract person has a run primary slip, ss on the primary only, traced lines', async () => {
    const { rows: primary } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip ps JOIN person p ON p.id = ps.person_id
        WHERE p.master_job_number = $1 AND ps.is_person_primary`,
      [JOB.twoContract],
    )
    expect(Number(primary[0]?.n), 'no primary slip for the two-contract person').toBe(1)

    const { rows } = await ownerPool().query<{
      primary_slip: boolean
      ss: string
      traced: string
      lines: string
    }>(
      `SELECT ps.is_person_primary AS primary_slip,
              count(*) FILTER (WHERE l.line_type = 'ss_employee')::text AS ss,
              count(*) FILTER (WHERE l.trace_id IS NOT NULL)::text AS traced,
              count(*)::text AS lines
         FROM payslip ps
         JOIN person p ON p.id = ps.person_id
         LEFT JOIN payslip_line l ON l.payslip_id = ps.id
        WHERE p.master_job_number = $1
        GROUP BY ps.id, ps.is_person_primary`,
      [JOB.twoContract],
    )
    const primaryRow = rows.find((row) => row.primary_slip)
    const siblingRow = rows.find((row) => !row.primary_slip)
    expect(primaryRow, 'no primary slip row').toBeTruthy()
    expect(Number(primaryRow?.ss), 'ss_employee is not on the primary slip').toBe(1)
    expect(Number(primaryRow?.traced), 'the primary slip carries lines with no trace').toBeGreaterThan(0)
    expect(Number(primaryRow?.lines), 'the primary slip carries no lines').toBeGreaterThan(0)
    expect(Number(siblingRow?.ss ?? '0'), 'ss_employee must not be on the sibling slip').toBe(0)
  })

  it('item 4 — a 20-day sick request approved without hospitalisation evidence', async () => {
    const { rows } = await ownerPool().query<{ status: string; days: string; zero_days: string }>(
      `SELECT lr.status, lr.days::text,
              (SELECT count(*)::text FROM jsonb_array_elements(lr.tier_applied) t
                WHERE (t->>'pay_percentage')::numeric = 0) AS zero_days
         FROM leave_request lr
         JOIN person p ON p.id = lr.person_id
         JOIN leave_type lt ON lt.id = lr.leave_type_id
        WHERE p.master_job_number = $1 AND lt.code = 'SICK'`,
      [JOB.leave],
    )
    const request = rows[0]
    expect(request?.status, 'the sick request is not approved').toBe('approved')
    expect(Number(request?.days), 'the request is not 20 days').toBe(20)
    expect(Number(request?.zero_days), 'days past the unhospitalised tier are not 0 %').toBeGreaterThan(0)
  })

  it('item 5 — a pot warning and a visible reservation when the primary period has not run', async () => {
    const { rows: warnings } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ss_assessment WHERE pot_warning <> 'none'`,
    )
    expect(Number(warnings[0]?.n), 'no pot warning is seeded').toBeGreaterThan(0)

    const { rows: reserved } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM person_month_deduction pmd
         JOIN person p ON p.id = pmd.person_id
        WHERE p.master_job_number = $1 AND pmd.status = 'reserved'`,
      [JOB.reservation],
    )
    expect(Number(reserved[0]?.n), 'no reserved deduction for the unrun-primary person').toBeGreaterThan(0)

    // The primary contract's department has NO payment run; the sibling's HAS one.
    const { rows: runs } = await ownerPool().query<{ is_primary: boolean; runs: string }>(
      `SELECT ec.is_primary,
              (SELECT count(*)::text FROM payroll_run r
                 JOIN accounting_period ap ON ap.id = r.accounting_period_id
                WHERE ap.department_id = ec.department_id AND r.version_kind = 'payment') AS runs
         FROM employment_contract ec JOIN person p ON p.id = ec.person_id
        WHERE p.master_job_number = $1
        ORDER BY ec.is_primary DESC`,
      [JOB.reservation],
    )
    const primaryContract = runs.find((row) => row.is_primary)
    const siblingContract = runs.find((row) => !row.is_primary)
    expect(Number(primaryContract?.runs ?? '0'), 'the primary department must NOT have run').toBe(0)
    expect(Number(siblingContract?.runs ?? '0'), 'the sibling department MUST have run').toBeGreaterThan(0)
  })

  it('item 6 — advance window, approved-undisbursed advance, the 6,470 gap and an open recovery', async () => {
    const { rows: window } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM advance_request_window WHERE scope_ref = '2026-08'`,
    )
    expect(Number(window[0]?.n), 'no open advance window').toBeGreaterThan(0)

    const { rows: approved } = await ownerPool().query<{ n: string; voucher: string | null }>(
      `SELECT count(*)::text AS n, bool_or(voucher_no IS NOT NULL)::text AS voucher
         FROM advance a JOIN person p ON p.id = a.person_id
        WHERE p.master_job_number = $1 AND a.status = 'approved'`,
      [JOB.twoContract],
    )
    expect(Number(approved[0]?.n), 'no approved-but-undisbursed advance').toBeGreaterThan(0)
    expect(approved[0]?.voucher, 'an undisbursed advance already has a voucher').toBe('false')

    const { rows: gap } = await ownerPool().query<{ gap: string; kind: string }>(
      `SELECT r.evidence->>'gap' AS gap, r.kind
         FROM review_queue_item r
        WHERE r.kind = 'advance_reconciliation_gap'
        LIMIT 1`,
    )
    expect(gap[0]?.kind, 'no advance_reconciliation_gap queue item').toBe('advance_reconciliation_gap')
    expect(gap[0]?.gap, 'the seeded gap is not 6,470').toBe('6470.0000')

    const { rows: recovery } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM advance_recovery rec JOIN advance a ON a.id = rec.advance_id
        WHERE a.voucher_no = $1 AND rec.stage <> 'closed'`,
      [WALK_VOUCHER.recoveryAbsent],
    )
    expect(Number(recovery[0]?.n), 'no open recovery for the absent holder').toBe(1)
  })

  it('item 7 — department A\'s run carries a person with 24 h transferable', async () => {
    const { rows } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payroll_run WHERE accounting_period_id = $1 AND version_kind = 'payment' LIMIT 1`,
      [walkAccountingPeriodId('CEM-D03', '2026-08')],
    )
    expect(rows[0]?.id, 'CEM-D03 has not been run (payment)').toBeTruthy()
    const { rows: hours } = await ownerPool().query<{ seconds: string }>(
      `SELECT COALESCE(sum(l.quantity_seconds), 0)::text AS seconds
         FROM payslip_line l
         JOIN payslip ps ON ps.id = l.payslip_id
         JOIN person p ON p.id = ps.person_id
        WHERE p.master_job_number = $1 AND l.hour_class = 'basic'`,
      [JOB.twoContract],
    )
    expect(Number(hours[0]?.seconds), 'fewer than 24 h are available to transfer').toBeGreaterThanOrEqual(24 * 3600)
  })

  it('item 8 — a held instruction with a reason and a suspense balance', async () => {
    const { rows } = await ownerPool().query<{
      status: string
      held: boolean
      reason: boolean
      suspense: string | null
      suspense_amount: string | null
    }>(
      `SELECT pi.status, pi.held_by IS NOT NULL AS held, pi.held_reason_code_id IS NOT NULL AS reason,
              pi.suspense_balance_id AS suspense, sb.amount::text AS suspense_amount
         FROM payment_instruction pi
         JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
        WHERE pi.status = 'موقف'`,
    )
    expect(rows.length, 'no held (موقف) instruction with a suspense balance').toBeGreaterThan(0)
    const held = rows[0]!
    expect(held.held, 'the held instruction names no holder').toBe(true)
    expect(held.reason, 'the held instruction names no reason').toBe(true)
    expect(held.suspense, 'the held instruction has no suspense balance').toBeTruthy()
    expect(Number(held.suspense_amount), 'the suspense balance is not positive').toBeGreaterThan(0)
  })

  it('item 9 — an open unauthorised_overtime queue item blocks a close', async () => {
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE id = $1 AND kind = 'unauthorised_overtime' AND status = 'open' AND blocks_close`,
      [walkId('queue_item', 'unauthorised_overtime')],
    )
    expect(rows[0]?.id, 'the seeded unauthorised_overtime item is missing or not open').toBeTruthy()
  })

  it('item 10 — the EOS subject shows the hand-calculated 1900.6160', async () => {
    const { rows } = await ownerPool().query<{ days: number; years: string; accrued: string }>(
      `SELECT ea.service_days AS days, ea.service_years::text AS years, ea.accrued::text AS accrued
         FROM eos_accrual ea JOIN person p ON p.id = ea.person_id
        WHERE p.master_job_number = $1 AND ea.as_of = '2026-08-01'`,
      [JOB.eos],
    )
    const accrual = rows[0]
    expect(accrual?.days, '1157 days from 2023-06-01 to 2026-08-01').toBe(1157)
    expect(accrual?.years).toBe('3.167693')
    expect(accrual?.accrued, 'one month per service year at 600').toBe('1900.6160')
  })

  it('item 11 — a closed period with a slip so PeriodClosed is reachable', async () => {
    const { rows } = await ownerPool().query<{ status: string; slips: string }>(
      `SELECT ap.status,
              (SELECT count(*)::text FROM payslip ps JOIN payroll_run r ON r.id = ps.payroll_run_id
                WHERE r.accounting_period_id = ap.id) AS slips
         FROM accounting_period ap WHERE ap.id = $1`,
      [walkAccountingPeriodId('TAD-D03', '2026-08')],
    )
    expect(rows[0]?.status, 'the item-11 period is not closed').toBe('closed')
    expect(Number(rows[0]?.slips), 'the closed period has no slip').toBeGreaterThan(0)
  })
})
