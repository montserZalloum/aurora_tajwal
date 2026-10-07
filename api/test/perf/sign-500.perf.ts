import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ulid } from 'ulid'
import { allowedPermissions } from '../authz/matrix.js'
import { seedPayrollPerfMonth } from './seed-payroll.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { seedDailySheetFixture } from '../fixtures/p3/index.js'
import { seedChainFixture } from '../fixtures/p6/chains.js'
import { registerApprovalFixtureHooks } from '../fixtures/approval/complete-sheets.js'
import { seedUser } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'
import { today } from '../../src/platform/time.js'
import type { ScopeContext } from '../../src/kernel/iam/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import type { Tx } from '../../src/platform/db/tx.js'
import { createDailySheetService, dailySheetSignedHooks } from '../../src/surfaces/sync/index.js'
import { computeDailySheetReadiness } from '../../src/operations/attendance/daily-sheet-readiness.js'

const HEADCOUNT = 500
const SIGN_BUDGET_MS = 7_000
const PERIOD = '2026-05'
const PENDING_DATES = ['2026-05-04', '2026-05-06', '2026-05-12'] as const
const READY_DATES = ['2026-05-05', '2026-05-07', '2026-05-11'] as const

const profile = vi.hoisted(() => ({
  enabled: false,
  drainMs: 0,
  readinessMs: [] as number[],
  signedHookMs: 0,
  commitMs: 0,
}))

vi.mock('../../src/operations/attendance/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/operations/attendance/index.js')>()
  return {
    ...actual,
    assertDailySheetReady: async (...args: Parameters<typeof actual.assertDailySheetReady>) => {
      const started = performance.now()
      const result = await actual.assertDailySheetReady(...args)
      if (profile.enabled) profile.readinessMs.push(performance.now() - started)
      return result
    },
  }
})

vi.mock('../../src/operations/classification/request-drain.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/operations/classification/request-drain.js')>()
  return {
    ...actual,
    drainClassificationRequestsForDailySheet: async (
      ...args: Parameters<typeof actual.drainClassificationRequestsForDailySheet>
    ) => {
      const started = performance.now()
      const result = await actual.drainClassificationRequestsForDailySheet(...args)
      if (profile.enabled) profile.drainMs += performance.now() - started
      return result
    },
  }
})

vi.mock('../../src/platform/db/tx.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/platform/db/tx.js')>()
  return {
    ...actual,
    inTransaction: async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
      if (!profile.enabled) return actual.inTransaction(fn)
      let callbackFinishedAt = 0
      const result = await actual.inTransaction(async (tx) => {
        const value = await fn(tx)
        callbackFinishedAt = performance.now()
        return value
      })
      if (callbackFinishedAt > 0) profile.commitMs = performance.now() - callbackFinishedAt
      return result
    },
  }
})

type Cohort = Awaited<ReturnType<typeof seedPayrollPerfMonth>>

describe(`phase-5 performance · ${HEADCOUNT}-contract daily-sheet sign (< ${SIGN_BUDGET_MS / 1000} s)`, () => {
  let cohort: Cohort
  let pendingSheetIds: string[]
  let readySheetIds: string[]
  let unrelatedRequestId: string
  let signer: { id: string; roleIds: string[] }
  let context: WriteContext
  let scope: ScopeContext
  let route: string[]

  beforeAll(async () => {
    cohort = await seedPayrollPerfMonth({ headcount: HEADCOUNT, period: PERIOD, prefix: 'S500PERF' })
    const org = await seedOrgFixture()

    pendingSheetIds = []
    readySheetIds = []
    for (const sheetDate of PENDING_DATES) {
      const sheet = await seedDailySheetFixture({
        departmentId: cohort.departmentIds[0]!,
        siteId: cohort.siteId,
        sheetDate,
      })
      pendingSheetIds.push(sheet.id)
    }
    for (const sheetDate of READY_DATES) {
      const sheet = await seedDailySheetFixture({
        departmentId: cohort.departmentIds[0]!,
        siteId: cohort.siteId,
        sheetDate,
      })
      readySheetIds.push(sheet.id)
    }

    const chain = await seedChainFixture({
      n: 950_500,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'hr', roleCode: 'hr' },
      ],
    })
    route = [chain.stations[1]!.id]

    const permissions = allowedPermissions('site_supervisor')
    signer = await seedUser({
      login: 'sign-500-perf-supervisor',
      realm: 'staff',
      roles: [{ code: 'site_supervisor', permissions }],
      scopes: [
        { kind: 'legal_entity', ref: cohort.legalEntityId },
        { kind: 'site', ref: cohort.siteId },
        { kind: 'department', ref: cohort.departmentIds[0]! },
      ],
    })
    context = {
      actorId: signer.id,
      actorRole: 'site_supervisor',
      realm: 'staff',
      requestId: 'sign-500-perf',
      legalEntityId: cohort.legalEntityId,
    }
    scope = {
      principal: {
        userAccountId: signer.id,
        realm: 'staff',
        roles: ['site_supervisor'],
        permissions,
        legalEntityId: cohort.legalEntityId,
      },
      scopes: [
        { kind: 'legal_entity', ref: cohort.legalEntityId },
        { kind: 'site', ref: cohort.siteId },
        { kind: 'department', ref: cohort.departmentIds[0]! },
      ],
      asOf: today(),
    }

    unrelatedRequestId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
          source_ref, source_refs)
       VALUES ($1, $2, 'department', $3, $4, 'manual', ARRAY['manual']::text[], $5, ARRAY[$5]::text[])`,
      [unrelatedRequestId, cohort.legalEntityId, org.closedDepartmentId, PERIOD, `sign-500-unrelated-${unrelatedRequestId}`],
    )
    const { rows: unrelatedAttendance } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM attendance_record
        WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = ANY($3::date[])
          AND NOT voided_by_reattribution`,
      [cohort.legalEntityId, org.closedDepartmentId, [...PENDING_DATES, ...READY_DATES]],
    )
    expect(unrelatedAttendance[0]?.count).toBe(0)

    registerApprovalFixtureHooks()
    const originalRun = dailySheetSignedHooks.run.bind(dailySheetSignedHooks)
    dailySheetSignedHooks.run = async (event) => {
      const started = performance.now()
      const result = await originalRun(event)
      if (profile.enabled) profile.signedHookMs = performance.now() - started
      return result
    }
  }, 900_000)

  it('measures three pending and three no-matching-request department-day signs', async () => {
    const service = createDailySheetService()
    const results: Array<{
      label: string
      totalMs: number
      drainMs: number
      readiness1Ms: number
      readinessCalls: number
      hookMs: number
      commitMs: number
    }> = []
    const matchingStatuses: string[] = []
    const unrelatedStatuses: string[] = []

    const signAndMeasure = async (label: string, sheetId: string): Promise<void> => {
      profile.drainMs = 0
      profile.readinessMs = []
      profile.signedHookMs = 0
      profile.commitMs = 0
      profile.enabled = true
      const started = performance.now()
      try {
        const signed = await service.sign(
          sheetId,
          { signed_by: null, note: null, route },
          { ...context, requestId: `sign-500-${label}` },
          scope,
        )
        expect(signed.status).toBe('supervisor_signed')
      } finally {
        profile.enabled = false
      }
      const totalMs = performance.now() - started
      console.log(
        `sign 500 (${label}): total=${totalMs.toFixed(0)} ms, ` +
          `drain=${profile.drainMs.toFixed(0)} ms, readiness#1=${profile.readinessMs[0]?.toFixed(0) ?? 'missing'} ms, ` +
          `readiness#2=${profile.readinessMs[1]?.toFixed(0) ?? 'reused'}, hook=${profile.signedHookMs.toFixed(0)} ms, ` +
          `commit=${profile.commitMs.toFixed(0)} ms`,
      )
      results.push({
        label,
        totalMs,
        drainMs: profile.drainMs,
        readiness1Ms: profile.readinessMs[0]!,
        readinessCalls: profile.readinessMs.length,
        hookMs: profile.signedHookMs,
        commitMs: profile.commitMs,
      })
    }

    for (let index = 0; index < PENDING_DATES.length; index += 1) {
      const sheetDate = PENDING_DATES[index]!
      const { rowCount } = await ownerPool().query(
        `UPDATE day_classification dc
            SET classifier_version = 0,
                rule_set_version = rule_set_version - 1,
                input_hash = 'legacy-pre-version-hash'
           FROM attendance_record ar
          WHERE ar.id = dc.attendance_record_id
            AND ar.employment_contract_id = ANY($1::text[])
            AND ar.entry_date = $2::date
            AND NOT ar.voided_by_reattribution`,
        [cohort.contractIds, sheetDate],
      )
      expect(rowCount).toBe(HEADCOUNT)

      const stale = await computeDailySheetReadiness(ownerPool(), {
        legalEntityId: cohort.legalEntityId,
        departmentId: cohort.departmentIds[0]!,
        siteId: cohort.siteId,
        date: sheetDate,
      })
      expect(stale.ready).toBe(false)
      expect(stale.blockers).toHaveLength(HEADCOUNT)
      expect(new Set(stale.blockers.map((blocker) => blocker.kind))).toEqual(
        new Set(['classification_stale']),
      )

      const matchingRequestId = ulid()
      await ownerPool().query(
        `INSERT INTO classification_request
           (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
            source_ref, source_refs)
         VALUES ($1, $2, 'department', $3, $4, 'manual', ARRAY['manual']::text[], $5, ARRAY[$5]::text[])`,
        [matchingRequestId, cohort.legalEntityId, cohort.departmentIds[0], PERIOD, `sign-500-${matchingRequestId}`],
      )
      await signAndMeasure(`pending request ${index + 1}`, pendingSheetIds[index]!)
      await signAndMeasure(`no matching request ${index + 1} (unrelated queue remains)`, readySheetIds[index]!)

      const { rows: matchingStatus } = await ownerPool().query<{ status: string }>(
        'SELECT status FROM classification_request WHERE id = $1',
        [matchingRequestId],
      )
      matchingStatuses.push(matchingStatus[0]?.status ?? 'missing')
      const { rows: unrelatedStatus } = await ownerPool().query<{ status: string }>(
        'SELECT status FROM classification_request WHERE id = $1',
        [unrelatedRequestId],
      )
      unrelatedStatuses.push(unrelatedStatus[0]?.status ?? 'missing')
    }

    const pendingResults = results.filter((result) => result.label.startsWith('pending request'))
    const unqueuedResults = results.filter((result) => result.label.startsWith('no matching request'))
    expect(pendingResults).toHaveLength(3)
    expect(unqueuedResults).toHaveLength(3)
    const median = (values: number[]): number => [...values].sort((left, right) => left - right)[1]!
    const medians: Array<{ label: string; totalMs: number }> = []
    for (const [label, measured] of [
      ['pending request', pendingResults],
      ['no matching request', unqueuedResults],
    ] as const) {
      const metrics = {
        totalMs: median(measured.map((result) => result.totalMs)),
        drainMs: median(measured.map((result) => result.drainMs)),
        readiness1Ms: median(measured.map((result) => result.readiness1Ms)),
        hookMs: median(measured.map((result) => result.hookMs)),
        commitMs: median(measured.map((result) => result.commitMs)),
      }
      console.log(`sign 500 median (${label}): ${JSON.stringify(metrics)}`)
      medians.push({ label, totalMs: metrics.totalMs })
    }
    for (const measured of medians) {
      expect(measured.totalMs, `${measured.label} median sign budget`).toBeLessThan(SIGN_BUDGET_MS)
    }
    expect(results.every((result) => result.totalMs < SIGN_BUDGET_MS), 'each sign meets its budget').toBe(true)
    expect(results.every((result) => result.readinessCalls === 1), 'the hook reuses readiness#1').toBe(true)
    expect(results.every((result) => result.hookMs > 0), 'each sign runs the signed hook').toBe(true)
    expect(results.every((result) => result.commitMs >= 0), 'each sign records commit time').toBe(true)
    expect(matchingStatuses).toEqual(['complete', 'complete', 'complete'])
    expect(unrelatedStatuses).toEqual(['pending', 'pending', 'pending'])
  }, 600_000)
})
