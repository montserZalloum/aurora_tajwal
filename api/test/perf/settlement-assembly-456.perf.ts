import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import type { Tx } from '../../src/platform/db/tx.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { createSettlementService } from '../../src/money/disbursement/index.js'
import { ownerPool } from '../setup.js'
import { seedPayrollPerfCycle, type PayrollPerfCycleCohort } from './seed-payroll.js'
import { allowedPermissions } from '../authz/matrix.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { seedDailySheetFixture } from '../fixtures/p3/index.js'
import { seedChainFixture } from '../fixtures/p6/chains.js'
import { seedUser } from '../fixtures/p0/index.js'
import { registerApprovalFixtureHooks } from '../fixtures/approval/complete-sheets.js'
import { createDailySheetService } from '../../src/surfaces/sync/index.js'
import { createApprovalService, type ActorContext } from '../../src/surfaces/workflow/index.js'
import { today } from '../../src/platform/time.js'
import type { ScopeContext } from '../../src/kernel/iam/index.js'
import {
  capturePayrollClassificationRefreshPairs,
  markPayrollClassificationRefreshPairsConsumed,
} from '../../src/operations/classification/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'

/**
 * P5-T28 — `gate.md` §4's settlement-assembly budget: «Settlement assembly | the 456-row
 * cycle, two halves | < 10 s (plan budget)».
 *
 * The dataset is the shared `seed-payroll.ts` free-date cycle: 456 participants, one
 * contract each, a 15 Apr – 16 May 2026 window (PD-399's TWO calendar-month halves), with
 * attendance in both halves and the department classified for each month. The run is the
 * route's `start()` path; the measurement is the ASSEMBLY — 456 `assemble` calls, each
 * gathering one person's two half-slips into one settlement. `settle` runs afterwards
 * (timed separately) to prove the assembled entities are payable, but it is not the budget.
 *
 * CORRECTNESS BEFORE THE CLOCK. The run's slip count, the settlement count, the distinct
 * person count and the two-halves shape are asserted before the assembly time is trusted.
 *
 * MEASURED (2026-09-17, solo lane, local PostgreSQL on `localhost:5433`,
 * `TEST_DATABASE_URL=…/tajwal_test_p5t28`): **1,231 ms** for 456 `assemble` calls against
 * the 10,000 ms budget; the cycle run produced 912 slips (two halves × 456) and 1,824
 * lines, 0 halted; `settle` (not the budget) took 2,035 ms for the same 456 settlements.
 * `console.log` re-prints the figures on every run.
 */

const HEADCOUNT = 456
const ASSEMBLY_BUDGET_MS = 10_000
const START_COMPLETION_BUDGET_MS = 45_000
const startProbe = vi.hoisted(() => ({
  enabled: false,
  pid: null as number | null,
  stages: {} as Record<string, number[]>,
}))

function recordStage(name: string, started: number): void {
  if (!startProbe.enabled) return
  const samples = startProbe.stages[name] ?? []
  samples.push(performance.now() - started)
  startProbe.stages[name] = samples
}

vi.mock('../../src/operations/classification/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/operations/classification/index.js')>()
  return {
    ...actual,
    createClassificationRunnerPort: (...args: Parameters<typeof actual.createClassificationRunnerPort>) => {
      const runner = actual.createClassificationRunnerPort(...args)
      return {
        ...runner,
        runInTransaction: async (...runArgs: Parameters<typeof runner.runInTransaction>) => {
          const started = performance.now()
          try {
            return await runner.runInTransaction(...runArgs)
          } finally {
            recordStage('classification run', started)
          }
        },
      }
    },
    reconcileClassificationCoverage: async (...args: Parameters<typeof actual.reconcileClassificationCoverage>) => {
      const started = performance.now()
      try {
        return await actual.reconcileClassificationCoverage(...args)
      } finally {
        recordStage('coverage reconcile', started)
      }
    },
    readClassificationCoverage: async (...args: Parameters<typeof actual.readClassificationCoverage>) => {
      const started = performance.now()
      try {
        return await actual.readClassificationCoverage(...args)
      } finally {
        recordStage('coverage read', started)
      }
    },
    readClassificationCoverageGaps: async (...args: Parameters<typeof actual.readClassificationCoverageGaps>) => {
      const started = performance.now()
      try {
        return await actual.readClassificationCoverageGaps(...args)
      } finally {
        recordStage('coverage gaps', started)
      }
    },
  }
})

vi.mock('../../src/money/payroll/run/inputs.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/money/payroll/run/inputs.js')>()
  return {
    ...actual,
    readPayrollInputs: async (...args: Parameters<typeof actual.readPayrollInputs>) => {
      const started = performance.now()
      try {
        return await actual.readPayrollInputs(...args)
      } finally {
        recordStage('payroll inputs', started)
      }
    },
  }
})

vi.mock('../../src/money/payroll/close/support.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/money/payroll/close/support.js')>()
  return {
    ...actual,
    unapprovedDaysBlockerForCycle: async (...args: Parameters<typeof actual.unapprovedDaysBlockerForCycle>) => {
      const started = performance.now()
      try {
        return await actual.unapprovedDaysBlockerForCycle(...args)
      } finally {
        recordStage('approval blocker', started)
      }
    },
  }
})

vi.mock('../../src/operations/attendance/facts/unassessed-day-gaps.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/operations/attendance/facts/unassessed-day-gaps.js')>()
  return {
    ...actual,
    readUnassessedDayGaps: async (...args: Parameters<typeof actual.readUnassessedDayGaps>) => {
      const started = performance.now()
      try {
        return await actual.readUnassessedDayGaps(...args)
      } finally {
        recordStage('day gaps', started)
      }
    },
  }
})

vi.mock('../../src/operations/attendance/facts/day-facts.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/operations/attendance/facts/day-facts.js')>()
  return {
    ...actual,
    attendanceDayFacts: async (...args: Parameters<typeof actual.attendanceDayFacts>) => {
      const started = performance.now()
      try {
        return await actual.attendanceDayFacts(...args)
      } finally {
        recordStage('attendance day facts', started)
      }
    },
    attendanceDayFactsForUnassessedDayGaps: async (
      ...args: Parameters<typeof actual.attendanceDayFactsForUnassessedDayGaps>
    ) => {
      const started = performance.now()
      try {
        return await actual.attendanceDayFactsForUnassessedDayGaps(...args)
      } finally {
        recordStage('unassessed day facts', started)
      }
    },
  }
})

vi.mock('../../src/money/payroll/run/snapshot.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/money/payroll/run/snapshot.js')>()
  return {
    ...actual,
    writePayrollInputSnapshot: async (...args: Parameters<typeof actual.writePayrollInputSnapshot>) => {
      const started = performance.now()
      try {
        return await actual.writePayrollInputSnapshot(...args)
      } finally {
        recordStage('input snapshot', started)
      }
    },
  }
})

vi.mock('../../src/money/payroll/run/compute.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/money/payroll/run/compute.js')>()
  return {
    ...actual,
    computeRun: async (...args: Parameters<typeof actual.computeRun>) => {
      const started = performance.now()
      try {
        return await actual.computeRun(...args)
      } finally {
        recordStage('payroll compute', started)
      }
    },
  }
})

// Capture only this perf spec's payroll transaction so a red budget proof can stop its own
// work promptly on base. The successful path is unchanged; the lane DB is isolated.
vi.mock('../../src/platform/db/tx.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/platform/db/tx.js')>()
  return {
    ...actual,
    withTransaction: async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
      if (!startProbe.enabled) return actual.withTransaction(fn)
      return actual.withTransaction(async (tx) => {
        const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        startProbe.pid = Number(rows[0]?.pid ?? 0) || null
        return fn(tx)
      })
    },
  }
})

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-t28-assembly-456',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-t28-assembly-456',
}

async function prepareCycleApprovalDays(cohort: PayrollPerfCycleCohort): Promise<number> {
  // The department runs in seedPayrollPerfCycle already classified these exact contracts
  // after roster assignment. Consume only their captured classification generations so the
  // readiness gate sees that result without starting a second request per contract.
  await withTransaction(async () => {
    const refreshPairs = await capturePayrollClassificationRefreshPairs(
      cohort.contractIds,
      ['2026-04', '2026-05'],
    )
    await markPayrollClassificationRefreshPairsConsumed(refreshPairs)
  })
  registerApprovalFixtureHooks()
  const org = await seedOrgFixture()
  const chain = await seedChainFixture({
    n: 960_456,
    scopeKind: 'client',
    scopeRef: org.clientId,
    clientApprovalEnabled: false,
    validFrom: '2026-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
    ],
  })
  const signerPermissions = allowedPermissions('site_supervisor')
  const approverPermissions = allowedPermissions('department_head')
  const signer = await seedUser({
    login: 'settlement-perf-supervisor',
    realm: 'staff',
    roles: [{ code: 'site_supervisor', permissions: signerPermissions }],
    scopes: [
      { kind: 'legal_entity', ref: cohort.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: cohort.siteId },
      { kind: 'department', ref: cohort.departmentIds[0]! },
    ],
  })
  const approver = await seedUser({
    login: 'settlement-perf-approver',
    realm: 'staff',
    roles: [{ code: 'department_head', permissions: approverPermissions }],
    scopes: [
      { kind: 'legal_entity', ref: cohort.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: cohort.siteId },
      { kind: 'department', ref: cohort.departmentIds[0]! },
    ],
  })
  const scope: ScopeContext = {
    principal: {
      userAccountId: signer.id,
      realm: 'staff',
      roles: ['site_supervisor'],
      permissions: signerPermissions,
      legalEntityId: cohort.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: cohort.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: cohort.siteId },
      { kind: 'department', ref: cohort.departmentIds[0]! },
    ],
    asOf: today(),
  }
  const signContext: WriteContext = {
    actorId: signer.id,
    actorRole: 'site_supervisor',
    realm: 'staff',
    requestId: 'settlement-perf-sign',
    legalEntityId: cohort.legalEntityId,
  }
  const approvalActor: ActorContext = {
    actorId: approver.id,
    actingForUserId: null,
    delegationId: null,
    realm: 'staff',
    legalEntityId: cohort.legalEntityId,
  }
  const { rows: days } = await ownerPool().query<{ sheet_date: string }>(
    `SELECT DISTINCT entry_date::text AS sheet_date FROM attendance_record
      WHERE legal_entity_id = $1 AND department_id = $2
        AND entry_date BETWEEN '2026-04-15'::date AND '2026-05-16'::date
        AND NOT voided_by_reattribution
      ORDER BY sheet_date`,
    [cohort.legalEntityId, cohort.departmentIds[0]],
  )
  if (days.length === 0) throw new Error('settlement perf fixture has no attended cycle days')

  const sheets = createDailySheetService()
  const approvals = createApprovalService()
  const finalStationId = chain.stations[1]!.id
  for (const { sheet_date: sheetDate } of days) {
    const sheet = await seedDailySheetFixture({
      departmentId: cohort.departmentIds[0]!,
      siteId: cohort.siteId,
      sheetDate,
    })
    const { rows: priorApprovals } = await ownerPool().query<{ state: string }>(
      `SELECT state FROM approval_instance
        WHERE daily_sheet_id = $1
        ORDER BY cycle DESC LIMIT 1`,
      [sheet.id],
    )
    if (priorApprovals[0]?.state === 'completed') continue
    if (sheet.status !== 'open') {
      throw new Error(`settlement perf fixture has a signed day without a completed approval: ${sheetDate}`)
    }
    await sheets.sign(
      sheet.id,
      { signed_by: signer.id, note: null, route: [finalStationId] },
      { ...signContext, requestId: `settlement-perf-sign-${sheetDate}` },
      scope,
    )
    await approvals.act(finalStationId, {
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
      note: null,
    }, approvalActor)
  }

  const { rows: completed } = await ownerPool().query<{ count: number }>(
    `SELECT count(*)::int AS count FROM approval_instance
      WHERE legal_entity_id = $1 AND state = 'completed'
        AND daily_sheet_id IN (
          SELECT id FROM daily_sheet
           WHERE department_id = $2
             AND sheet_date BETWEEN '2026-04-15'::date AND '2026-05-16'::date
        )`,
    [cohort.legalEntityId, cohort.departmentIds[0]],
  )
  if (completed[0]?.count !== days.length) {
    throw new Error(`settlement perf fixture completed ${completed[0]?.count ?? 0}/${days.length} cycle sheets`)
  }
  return days.length
}

async function startPaymentRun(
  payroll: ReturnType<typeof createPayrollRunService>,
  payCycleId: string,
  iteration: number,
): Promise<{ runId: string; elapsedMs: number }> {
  startProbe.pid = null
  startProbe.stages = {}
  startProbe.enabled = true
  const started = performance.now()
  let timeoutHandle: NodeJS.Timeout | undefined
  const startPromise = payroll.start(
    { pay_cycle_id: payCycleId, version_kind: 'payment' },
    { ...CTX, requestId: `p5-t28-assembly-456-${iteration}` },
  ).then(
    (value) => ({ kind: 'completed' as const, value }),
    (error: unknown) => ({ kind: 'failed' as const, error }),
  )
  const budgetExpired = new Promise<{ kind: 'budget' }>((resolve) => {
    timeoutHandle = setTimeout(async () => {
      if (startProbe.pid !== null) {
        const { rows } = await ownerPool().query<{ cancelled: boolean }>(
          'SELECT pg_cancel_backend($1) AS cancelled',
          [startProbe.pid],
        ).catch(() => ({ rows: [] as Array<{ cancelled: boolean }> }))
        if (!rows[0]?.cancelled) {
          await ownerPool().query('SELECT pg_terminate_backend($1)', [startProbe.pid]).catch(() => {})
        }
      }
      resolve({ kind: 'budget' })
    }, START_COMPLETION_BUDGET_MS)
  })
  const outcome = await Promise.race([startPromise, budgetExpired])
  if (timeoutHandle) clearTimeout(timeoutHandle)
  startProbe.enabled = false
  const elapsedMs = performance.now() - started
  if (outcome.kind === 'budget') {
    await startPromise
    console.log(`payroll.start run ${iteration}: ${elapsedMs.toFixed(0)} ms (exceeded ${START_COMPLETION_BUDGET_MS} ms completion budget)`)
    console.log(`payroll.start stage profile ${iteration}: ${JSON.stringify(startProbe.stages)}`)
    expect(elapsedMs, 'payroll.start completion budget').toBeLessThan(START_COMPLETION_BUDGET_MS)
    throw new Error('unreachable after payroll.start completion budget assertion')
  }
  if (outcome.kind === 'failed') throw outcome.error
  console.log(`payroll.start stage profile ${iteration}: ${JSON.stringify(startProbe.stages)}`)
  expect(elapsedMs, 'payroll.start completion budget').toBeLessThan(START_COMPLETION_BUDGET_MS)
  return { runId: outcome.value.run_id, elapsedMs }
}

describe(`phase-5 gate §4 · settlement assembly, ${HEADCOUNT}-row cycle (< ${ASSEMBLY_BUDGET_MS / 1000} s)`, () => {
  let cohort: PayrollPerfCycleCohort

  beforeAll(async () => {
    cohort = await seedPayrollPerfCycle({ headcount: HEADCOUNT, prefix: 'P5SET' })
    // Payment starts enforce PD-681…685 for every attendance day in the cycle. Sign and
    // approve those dates through production services before timing the payroll transaction.
    const completedDays = await prepareCycleApprovalDays(cohort)
    console.log(`settlement perf fixture: ${completedDays} approved department-days`)
  }, 900_000)

  it(`starts three ${HEADCOUNT}-contract payment runs within budget and assembles settlements`, async () => {
    const payroll = createPayrollRunService()
    const startMeasurements: number[] = []
    const runIds: string[] = []
    for (const iteration of [1, 2, 3]) {
      const measured = await startPaymentRun(payroll, cohort.cycleId, iteration)
      startMeasurements.push(measured.elapsedMs)
      runIds.push(measured.runId)
      await payroll.freeze(measured.runId, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    }
    const sortedStartMeasurements = [...startMeasurements].sort((left, right) => left - right)
    const payrollStartMedianMs = sortedStartMeasurements[1]!
    console.log(
      `payroll.start: ${startMeasurements.map((value) => value.toFixed(0)).join(', ')} ms; ` +
        `median=${payrollStartMedianMs.toFixed(0)} ms for ${HEADCOUNT} contracts`,
    )
    const run_id = runIds.at(-1)!
    const { rows: slipRows } = await ownerPool().query<{ slips: string; lines: string; halted: string }>(
      `SELECT
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1)::text AS slips,
         (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
           WHERE p.payroll_run_id = $1)::text AS lines,
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND status = 'halted')::text AS halted`,
      [run_id],
    )
    const slips = slipRows[0]!
    console.log(
      `cycle run: ${slips.slips} slips (two halves × ${HEADCOUNT}), ${slips.lines} lines, ` +
        `${slips.halted} halted`,
    )
    // One slip per contract per HALF (PD-399), so a two-half cycle is exactly 2 × 456.
    expect(Number(slips.slips), 'one slip per contract-half').toBe(HEADCOUNT * 2)
    expect(Number(slips.halted), 'no half-slip halted').toBe(0)

    const settlementService = createSettlementService()
    const settlementIds: string[] = []

    const started = performance.now()
    for (const personId of cohort.personIds) {
      const assembled = await settlementService.assemble(
        { pay_cycle_id: cohort.cycleId, person_id: personId },
        CTX,
      )
      settlementIds.push(assembled.settlement.id)
    }
    const assemblyMs = performance.now() - started

    console.log(
      `settlement assembly: ${assemblyMs.toFixed(0)} ms for ${HEADCOUNT} settlements ` +
        `(cycle ${cohort.cycleId})`,
    )

    // SHAPE FIRST: 456 settlements, one per participant, every one of them live.
    expect(settlementIds).toHaveLength(HEADCOUNT)
    expect(new Set(settlementIds).size, 'one settlement per person, no twins').toBe(HEADCOUNT)

    const { rows: settlementRows } = await ownerPool().query<{
      n: string
      two_slips: string
      cycles: string
    }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE array_length(payslip_ids, 1) = 2)::text AS two_slips,
              count(*) FILTER (WHERE pay_cycle_id = $1)::text AS cycles
         FROM settlement WHERE id = ANY($2::text[])`,
      [cohort.cycleId, settlementIds],
    )
    const settlements = settlementRows[0]!
    expect(Number(settlements.n)).toBe(HEADCOUNT)
    expect(Number(settlements.cycles), 'every settlement names the cycle').toBe(HEADCOUNT)
    expect(
      Number(settlements.two_slips),
      'each settlement gathers the person’s two calendar-month halves (PD-399)',
    ).toBe(HEADCOUNT)

    // Now settle them — this is not the budget, but an assembled settlement that cannot be
    // settled would make the assembly number a number about the wrong entity.
    const settleStarted = performance.now()
    for (const settlementId of settlementIds) {
      await settlementService.settle(settlementId, CTX)
    }
    const settleMs = performance.now() - settleStarted
    console.log(`settlement settle: ${settleMs.toFixed(0)} ms for ${HEADCOUNT} settlements`)

    const { rows: instructionRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payment_instruction
        WHERE settlement_id = ANY($1::text[])`,
      [settlementIds],
    )
    expect(Number(instructionRows[0]?.n ?? '0'), 'one payment instruction per settlement').toBe(
      HEADCOUNT,
    )

    expect(assemblyMs).toBeLessThan(ASSEMBLY_BUDGET_MS)
  }, 600_000)
})
