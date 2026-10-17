import path from 'node:path'
import { p2, p11, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, aliasPeople, config, nowInAmman, personIdFor, safeError, saveData, saveShot, scopeFor, traceIdentifiers,
} from './g93-helpers.js'

const ALIAS = 'N12'
const VARIANT = 'fixed-r3'

function safeBlocker(value: unknown): Record<string, unknown> {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const first = (...keys: string[]) => keys.map((key) => item[key]).find((entry) => entry !== undefined && entry !== null) ?? null
  const subject = first('subject')
  const subjectObject = subject && typeof subject === 'object' ? subject as Record<string, unknown> : {}
  const personId = [subjectObject.person_id, subjectObject.personId, item.person_id, item.personId]
    .find((entry) => typeof entry === 'string') as string | undefined
  const safeDays = Array.isArray(item.days) ? item.days.map((entry) => {
    const day = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
    const dayPersonId = [day.person_id, day.personId].find((candidate) => typeof candidate === 'string') as string | undefined
    return {
      date: day.date ?? day.entry_date ?? day.day ?? null,
      reason: day.halt_reason ?? day.reason ?? null,
      alias: aliasPeople.find((person) => person.personId === dayPersonId)?.alias ?? null,
    }
  }) : null
  return {
    keys: Object.keys(item).sort(),
    kind: first('kind', 'type', 'category'),
    haltReason: first('halt_reason'),
    code: first('code', 'reason_code', 'reasonCode'),
    status: first('status', 'state'),
    date: first('date', 'entry_date', 'from_date'),
    dayCount: first('day_count'),
    days: safeDays,
    reasonCounts: first('reason_counts'),
    reasonOwners: first('reason_owners'),
    ownerRole: first('owner_role_name_ar', 'owner_role'),
    subjectAlias: aliasPeople.find((person) => person.personId === personId)?.alias ?? null,
    subjectKind: subjectObject.type ?? subjectObject.kind ?? null,
  }
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('The fixed-build blocker probe requires the fresh guarded G-93 clone and assigned ports.')
  }
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')

  const scope = scopeFor(ALIAS)
  const browser = await launchBrowser(config)
  const payroll = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const supervisor = await createContext(browser, { config, userId: 'QA-GD3-SUPERVISOR' })
  const contexts = [payroll, supervisor]
  const traces = contexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case2-r3-blocker-role-${index + 1}.zip`))
  const identifiers = [...traceIdentifiers, personIdFor(ALIAS), scope.siteId, scope.departmentId, scope.entityId]
  const startedAt = nowInAmman()

  try {
    const payrollPage = await loginAs(payroll, 'QA-GD3-PAYROLL', config)
    const supervisorPage = await loginAs(supervisor, 'QA-GD3-SUPERVISOR', config)
    for (const [index, context] of contexts.entries()) {
      await context.tracing.startChunk({ title: index === 0 ? 'G-93 fixed-build baseline payment blocker probe' : 'G-93 fixed-build queue item inspection' })
    }

    let periodSelection: Awaited<ReturnType<typeof p2.selectPeriod>> | null = null
    let periodSelectionFailure: Record<string, unknown> | null = null
    try { periodSelection = await p2.selectPeriod(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions) }
    catch (error) { periodSelectionFailure = { ...safeError(error), message: error instanceof Error ? error.message : String(error) } }
    let payment: Awaited<ReturnType<typeof p2.startPayment>> | null = null
    let paymentFailure: Record<string, unknown> | null = null
    try {
      payment = await p2.startPayment(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    } catch (error) {
      const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
      const cause = value.cause && typeof value.cause === 'object' ? value.cause as Record<string, unknown> : {}
      paymentFailure = {
        ...safeError(error),
        message: error instanceof Error ? error.message : String(error),
        causeName: typeof cause.name === 'string' ? cause.name : null,
        causeMessage: typeof cause.message === 'string' ? cause.message : null,
        pageUrl: payrollPage.url().replace(/([?&](?:person|personId|item|id)=)[^&]+/g, '$1[redacted]'),
      }
    }
    let p2Blockers: Array<Record<string, string>> = []
    let p2BlockerFailure: Record<string, unknown> | null = null
    try { p2Blockers = await p2.readBlockers(payrollPage, {}, actionOptions) }
    catch (error) { p2BlockerFailure = { ...safeError(error), message: error instanceof Error ? error.message : String(error) } }
    const p2Shot = await saveShot(payrollPage, 'g93-case2-r3-baseline-payment-refusal')
    let readiness: Awaited<ReturnType<typeof p11.readReadiness>> | null = null
    let readinessFailure: Record<string, unknown> | null = null
    let readinessShot: string | null = null
    try {
      readiness = await p11.readReadiness(payrollPage, { month: '2026-05', scope: scope.departmentName }, actionOptions)
      readinessShot = await saveShot(payrollPage, 'g93-case2-r3-baseline-p11-readiness')
    } catch (error) { readinessFailure = { ...safeError(error), message: error instanceof Error ? error.message : String(error) } }
    let queue: Awaited<ReturnType<typeof t7.readQueueOverview>> | null = null
    let queueFailure: Record<string, unknown> | null = null
    let queueShot: string | null = null
    try {
      queue = await t7.readQueueOverview(supervisorPage, { siteId: scope.siteId }, actionOptions)
      queueShot = await saveShot(supervisorPage, 'g93-case2-r3-baseline-t7-overview')
    } catch (error) { queueFailure = { ...safeError(error), message: error instanceof Error ? error.message : String(error) } }

    const details = payment?.refused && payment.details && typeof payment.details === 'object'
      ? payment.details as Record<string, unknown> : {}
    const blockerItems = Array.isArray(details.items) ? details.items.map(safeBlocker) : []
    const output = {
      case: 'G-93-2 fixed-build baseline blocker probe',
      build: '89a1557f',
      alias: ALIAS,
      period: '2026-05',
      periodSelection: periodSelection ? { month: periodSelection.month, scope: periodSelection.scope, value: periodSelection.value } : { result: 'unavailable', error: periodSelectionFailure },
      paymentStart: payment?.refused
        ? { result: 'refused', status: payment.status, code: payment.code, messageAr: payment.message, blockerItems }
        : payment ? { result: 'started', responseKeys: Object.keys(payment.response) } : { result: 'action-failed', error: paymentFailure },
      p2VisibleBlockers: p2Blockers.map(safeBlocker),
      p2BlockerFailure,
      p11Readiness: readiness ? {
        status: readiness.status,
        approvalBlockerCount: readiness.approvalBlockers.length,
        approvalBlockers: readiness.approvalBlockers.map((item) => ({
          state: item.state, entryDate: item.entryDate, structuralReason: item.structuralReason,
          station: item.station, workerCount: item.workerCount,
        })),
        proposeEnabled: readiness.proposeEnabled,
      } : { result: 'unavailable', error: readinessFailure },
      t7Overview: queue ? {
        totalRows: queue.total_row_count,
        totals: queue.totals,
        kinds: queue.kinds.map((item) => ({ kind: item.kind, openCount: item.open_count, overdueCount: item.overdue_count })),
        rows: queue.rows.map((item) => ({ kind: item.kind, status: item.status })),
      } : { result: 'unavailable', error: queueFailure },
      screenshots: [p2Shot, readinessShot, queueShot].filter(Boolean),
      startedAt,
      finishedAt: nowInAmman(),
    }
    saveData('g93-case2-r3-blocker', output)
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.stopChunk({ path: traces[index]! }).catch(() => undefined)
      try { sanitizeTraceArchive(traces[index]!, { identifiers }) } catch { /* No trace file if login failed. */ }
    }
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 fixed-build blocker probe stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
