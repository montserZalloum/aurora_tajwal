import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p2, p6 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdv2_shut' || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-94 requires the guarded qa2 Shutdown stack.')
}
const payrollActor = 'QA-SHUT0405-PAYROLL'
const readOnlyActor = 'QA-GDV2-READONLY'
const period = '2026-05'
const save = (filename: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', filename), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const countSql = `SELECT json_build_object(
  'database',current_database(),
  'review_queue_item',(SELECT count(*) FROM review_queue_item),
  'audit_event',(SELECT count(*) FROM audit_event),
  'advance',(SELECT count(*) FROM advance),
  'advance_installment',(SELECT count(*) FROM advance_installment),
  'advance_instalment_allocation_event',(SELECT count(*) FROM advance_instalment_allocation_event),
  'payroll_run',(SELECT count(*) FROM payroll_run),
  'payslip',(SELECT count(*) FROM payslip),
  'payslip_line',(SELECT count(*) FROM payslip_line)
)::text`
const snapshot = (name: string) => JSON.parse(readonlyQuery(countSql, { name, config }).result.trim()) as Record<string, number | string>
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollActor })
const readOnlyContext = await createContext(browser, { config, userId: readOnlyActor })
try {
  const payroll = await loginAs(payrollContext, payrollActor, config)
  const requests: Array<{ method: string; path: string }> = []
  const reconciliationReads: Array<{ status: number; cycle: string | null }> = []
  const consoleWarnings: string[] = []
  payroll.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) requests.push({ method: request.method(), path: `${url.pathname}${url.search}` })
  })
  payroll.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname === '/api/advances/reconciliation' && response.request().method() === 'GET') {
      reconciliationReads.push({ status: response.status(), cycle: url.searchParams.get('cycle') })
    }
  })
  payroll.on('console', message => { if (message.type() === 'warning' || message.type() === 'error') consoleWarnings.push(message.text()) })
  const before = snapshot('g94-counts-before')
  const reads = []
  reads.push(await p6.readReconciliation(payroll, { period }, { config, evidence: 'full', evidenceKey: 'g94-p6-read-1' }))
  for (let index = 2; index <= 5; index += 1) reads.push(await p6.readReconciliation(payroll, { period }, { config }))
  await payroll.reload()
  reads.push(await p6.readReconciliation(payroll, { period }, { config, evidence: 'shot', evidenceKey: 'g94-p6-refresh' }))
  await p2.readRuns(payroll, {}, { config, evidence: 'shot', evidenceKey: 'g94-p2-warning-check' })
  reads.push(await p6.readReconciliation(payroll, { period }, { config, evidence: 'shot', evidenceKey: 'g94-p6-away-back' }))
  const pageLoadRequests = [...requests]
  const afterReads = snapshot('g94-counts-after-reads')
  const readCountsUnchanged = JSON.stringify(before) === JSON.stringify(afterReads)
  const p6Payload = reads.at(-1)?.json as { unmatched_rows?: unknown[]; gap?: string; total_row_count?: number }
  const gapPresent = Number(p6Payload?.total_row_count ?? 0) > 0 && (p6Payload?.unmatched_rows?.length ?? 0) > 0
  if (!readCountsUnchanged) throw new HarnessError('DATABASE', `P-6 reads changed DB counts: before=${JSON.stringify(before)} after=${JSON.stringify(afterReads)}`)
  if (!gapPresent) throw new HarnessError('DATABASE', `Shutdown May did not contain the required reconciliation gap: ${JSON.stringify(p6Payload)}`)

  const reconcileFirst = await p6.raiseReconciliation(payroll, { period }, { config, evidence: 'full', evidenceKey: 'g94-explicit-reconcile' })
  const reconcileSecond = await p6.raiseReconciliation(payroll, { period }, { config, evidence: 'shot', evidenceKey: 'g94-explicit-reconcile-repeat' })
  const defaultPassword = process.env.SEED_DEFAULT_PASSWORD
  if (!defaultPassword) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required for the read-only actor and will not be logged.')
  process.env.SEED_DEFAULT_PASSWORD = `${defaultPassword}-GDV2-ReadOnly`
  const readOnlyPage = await loginAs(readOnlyContext, readOnlyActor, config)
  process.env.SEED_DEFAULT_PASSWORD = defaultPassword
  const readOnlyResult = await p6.readReconciliation(readOnlyPage, { period }, { config, evidence: 'shot', evidenceKey: 'g94-read-only-role' })
  const readOnlyPost = await readOnlyPage.evaluate(async (selectedPeriod) => {
    const response = await fetch(`/api/advances/reconciliation?cycle=${encodeURIComponent(selectedPeriod)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, period)
  const afterPost = JSON.parse(readonlyQuery(`SELECT json_build_object(
    'database',current_database(),
    'rows',coalesce((SELECT json_agg(json_build_object('id',id,'subject_ref',subject_ref,'status',status) ORDER BY created_at,id)
      FROM review_queue_item WHERE kind='advance_reconciliation_gap'),'[]'::json),
    'count',(SELECT count(*) FROM review_queue_item WHERE kind='advance_reconciliation_gap')
  )::text`, { name: 'g94-final-queue-readback', config }).result.trim()) as Record<string, any>
  const buttonHiddenForReadOnly = readOnlyResult.reconcileButtonVisible === false
  const firstJson = reconcileFirst.json as { unmatched_rows?: Array<{ subject_ref?: unknown; person_id?: unknown }> }
  const responseSubject = firstJson.unmatched_rows?.find(row => row.subject_ref)?.subject_ref
  const items = (afterPost.rows ?? []) as Array<{ id: string; subject_ref: unknown; status: string }>
  const matchingItems = items.filter(row => JSON.stringify(row.subject_ref).includes(period))
  const exactlyOneGapItem = matchingItems.length === 1 && Boolean(matchingItems[0]?.subject_ref)
  const forbiddenLoads = pageLoadRequests.filter(row => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(row.method)
    && row.path.startsWith('/api/') && !row.path.startsWith('/api/auth/'))
  const p2SpanOptionCount = await payroll.locator('option span').count().catch(() => -1)
  const p2SpanOptionWarning = consoleWarnings.some(message => /validateDOMNesting|<span>.*<option>|option.*span/i.test(message))
  const outcome = {
    database: config.expectedDb,
    case: 'G-94',
    actors: { payroll: payrollActor, readOnly: readOnlyActor },
    period,
    readOnly: { p6Loads: reads.length, responseStatuses: reconciliationReads, countsBefore: before, countsAfterReads: afterReads, countsUnchanged: readCountsUnchanged, gapPresent, gap: p6Payload?.gap },
    explicitPost: { statuses: [reconcileFirst.status, reconcileSecond.status], readOnlyRoleButtonHidden: buttonHiddenForReadOnly, readOnlyPostStatus: readOnlyPost.status, itemCount: afterPost.count, matchingItemCount: matchingItems.length, subjectRef: matchingItems[0]?.subject_ref ?? responseSubject ?? null, exactlyOneGapItem },
    loadMutations: forbiddenLoads,
    pageLoadRequests,
    postRequests: requests.slice(pageLoadRequests.length),
    p2: { consoleWarnings, spanInsideOptionCount: p2SpanOptionCount, spanOptionWarning: p2SpanOptionWarning },
    result: exactlyOneGapItem && buttonHiddenForReadOnly && readOnlyPost.status === 403 && forbiddenLoads.length === 0 && !p2SpanOptionWarning && p2SpanOptionCount === 0 ? 'PASS' : 'FAILED',
  }
  save('g94-browser.json', outcome)
  if (outcome.result !== 'PASS') throw new HarnessError('DATABASE', `G-94 browser/data oracle mismatch: ${JSON.stringify(outcome)}`)
  process.stdout.write(`PASS G-94 ${JSON.stringify({ loadCount: reads.length, countsUnchanged: readCountsUnchanged, readOnlyPost: readOnlyPost.status, gapItems: matchingItems.length, loadMutations: forbiddenLoads.length })}\n`)
} finally {
  await closeContext(readOnlyContext)
  await closeContext(payrollContext)
  await browser.close()
}
