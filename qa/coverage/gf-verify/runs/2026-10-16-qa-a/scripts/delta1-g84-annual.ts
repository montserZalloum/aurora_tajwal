import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gfva_d1_g84_maint05', 'tajwal_qa_gfva_d1_g84_retry1', 'tajwal_qa_gfva_d1_g84_retry2', 'tajwal_qa_gfva_d1_g84_retry3'].includes(config.expectedDb)) throw new HarnessError('CONFIGURATION', 'G-84 Delta 1 requires a guarded fresh Maint clone.')
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; nameAr?: string }>
const n21 = people.find(row => row.alias === 'N21')
const n22 = people.find(row => row.alias === 'N22')
if (!n21?.jobNumber || !n22?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 registered alias map is incomplete.')
const leaveType = 'إجازة سنوية'
const actors = { hr: 'QA-MAINT05-HR' }
const privateIdentifiers = [n21.jobNumber, n22.jobNumber, n21.nameAr, n22.nameAr].filter((x): x is string => Boolean(x))
const annualSql = (jobNumber: string, alias: string) => `
  WITH target AS (
    SELECT p.id AS person_id,le.id AS legal_entity_id FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE
  ), annual_type AS (
    SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
    WHERE lt.kind='annual' AND lt.name_ar='${leaveType}' AND lt.archived_at IS NULL
  )
  SELECT json_build_object('database',current_database(),'alias','${alias}',
    'requests',(SELECT COALESCE(json_agg(json_build_object('from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status,
      'cappedAtBalance',lr.capped_at_balance) ORDER BY lr.from_date),'[]'::json)
      FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id),
    'annualMovements',(SELECT COALESCE(json_agg(json_build_object('source',lb.source,'accrued',lb.accrued::text,'taken',lb.taken::text,'available',lb.available::text)
      ORDER BY lb.created_at),'[]'::json) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id)
  )::text
`
const baseline = JSON.parse(readonlyQuery(`
  WITH target AS (SELECT p.id AS person_id,le.id AS legal_entity_id FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${n21.jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE),
  annual_type AS (SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id WHERE lt.kind='annual' AND lt.name_ar='${leaveType}' AND lt.archived_at IS NULL)
  SELECT json_build_object('annualLedgerRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id),
    'annualRequests',(SELECT count(*) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id))::text
`, { name: 'delta1-g84-n21-baseline', config }).result.trim()) as { annualLedgerRows: number; annualRequests: number }
if (baseline.annualLedgerRows || baseline.annualRequests) throw new HarnessError('DATABASE_GUARD', 'N21 must start with no annual opening/accrual balance or annual requests.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actors.hr })
const traceNames = ['delta1-g84-n21-sequence', 'delta1-g84-n22-control']
const requestIds: string[] = []
let n21Evidence: Record<string, unknown> = {}
let n22Evidence: Record<string, unknown> = {}
try {
  const page = await loginAs(context, actors.hr, config)
  await page.addInitScript((css) => {
    const install = () => { if (!document.head || document.getElementById('qa-evidence-redaction')) return
      const style = document.createElement('style'); style.id = 'qa-evidence-redaction'; style.textContent = css; document.head.appendChild(style) }
    install(); new MutationObserver(install).observe(document.documentElement, { childList: true, subtree: true })
  }, '[data-testid="person-picker"] > div:first-child{visibility:hidden!important}\nmain table:first-of-type tbody td:first-child{visibility:hidden!important}\n.fixed.inset-0.z-50 > div > div:nth-child(2) > div:first-child{visibility:hidden!important}')

  await step(page, {
    name: 'Delta 1 G-84 N21 annual exhausted boundary', actor: actors.hr, screen: 'P-5',
    action: 'Read projected annual balance, approve an oversized request to the shown balance, then attempt a second annual request against the exhausted balance.',
    expected: 'The first request is capped to 14 × 5/12 = 5.83 days. The next decision returns HTTP 409 with the Arabic exhausted-balance message, leaves the request requested, and does not expose a server error.',
  }, async () => {
    const initial = await p5.readSummary(page, { person: n21.jobNumber, asOf: '2026-10-16', leaveType }, { config })
    const shown = initial.balances[0]
    if (initial.balanceRows !== 1 || !shown || Number(shown.opening) !== 0 || Math.abs(Number(shown.available.replace(/[^0-9.-]/g, '')) - 5.83) > 0.01) {
      throw new HarnessError('DATABASE_GUARD', 'N21 annual-only balance did not show the independent 14 × 5/12 projection.')
    }
    const first = await p5.createRequest(page, { person: n21.jobNumber, leaveType, from: '2026-10-20', to: '2026-10-27' }, { config })
    requestIds.push(first.requestId)
    const firstDecision = await p5.approveRequest(page, { person: n21.jobNumber, requestId: first.requestId, leaveType, asOf: '2026-10-31' }, { config })
    const afterFirst = await p5.readSummary(page, { person: n21.jobNumber, asOf: '2026-10-31', leaveType }, { config })
    const firstBalance = afterFirst.balances[0]
    if (!firstDecision.cappedAtBalance || !firstBalance || Math.abs(Number(firstBalance.taken.replace(/[^0-9.-]/g, '')) - 5.83) > 0.01) {
      throw new HarnessError('UI_FEEDBACK_MISMATCH', 'N21 first oversized annual request was not capped to the displayed balance.')
    }
    const second = await p5.createRequest(page, { person: n21.jobNumber, leaveType, from: '2026-11-10', to: '2026-11-12' }, { config })
    requestIds.push(second.requestId)
    const beforeSecondDecision = await p5.readSummary(page, { person: n21.jobNumber, asOf: '2026-11-30', leaveType }, { config })
    const beforeSecondBalance = beforeSecondDecision.balances[0]
    let refusal: Record<string, unknown> = { status: null, code: null, messageAr: null }
    try {
      const decision = await p5.approveRequest(page, { person: n21.jobNumber, requestId: second.requestId, leaveType, asOf: '2026-11-30' }, { config })
      refusal = { unexpectedlyApproved: true, status: decision.status, cappedAtBalance: decision.cappedAtBalance }
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
      const field = Array.isArray(details.fields) ? details.fields[0] as Record<string, unknown> | undefined : undefined
      const messageAr = String(payload.message_ar ?? field?.message_ar ?? '')
      refusal = { status: error.status ?? null, code: payload.code ?? payload.error ?? field?.code ?? null, messageAr }
    }
    const afterRefusal = await p5.readSummary(page, { person: n21.jobNumber, asOf: '2026-11-30', leaveType }, { config })
    const finalBalance = afterRefusal.balances[0]
    const balanceUnchanged = beforeSecondDecision.balanceRows === afterRefusal.balanceRows && beforeSecondBalance !== undefined && finalBalance !== undefined
      && beforeSecondBalance.accrued === finalBalance.accrued && beforeSecondBalance.taken === finalBalance.taken
      && beforeSecondBalance.available === finalBalance.available
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g84-n21-after-refusal.png'), animations: 'disabled', fullPage: true })
    n21Evidence = { alias: 'N21', expectedProjection: '14 × 5/12 = 5.8333 days; displayed 5.83', initialRows: initial.balanceRows,
      initialAvailable: shown.available, firstRequest: { status: firstDecision.status, requestedDays: 8, cappedAtBalance: firstDecision.cappedAtBalance,
        appliedDays: firstBalance.taken, remaining: firstBalance.available }, secondRequest: { requestedDays: 3, refusal, staysRequestedExpected: true },
      balanceBeforeAndAfterRefusal: { rowsBefore: beforeSecondDecision.balanceRows, rowsAfter: afterRefusal.balanceRows,
        before: beforeSecondBalance ? { accrued: beforeSecondBalance.accrued, taken: beforeSecondBalance.taken, available: beforeSecondBalance.available } : null,
        after: finalBalance ? { accrued: finalBalance.accrued, taken: finalBalance.taken, available: finalBalance.available } : null,
        unchanged: balanceUnchanged },
      noServerError: (refusal.status as number | null) !== 500 }
    return { alias: 'N21', firstCapped: firstDecision.cappedAtBalance, secondHttpStatus: refusal.status, secondArabicRefusal: refusal.messageAr,
      annualBalanceRows: afterRefusal.balanceRows, remainingAvailable: finalBalance?.available }
  }, config, { evidence: 'full', evidenceKey: traceNames[0] })

  await step(page, {
    name: 'Delta 1 G-84 N22 annual remainder control', actor: actors.hr, screen: 'P-5',
    action: 'Use N22 annual-only projected balance for a partial request followed by an oversized request.',
    expected: 'The first request leaves a positive remainder; the next request is capped to that remainder and the annual balance list returns to zero.',
  }, async () => {
    const initial = await p5.readSummary(page, { person: n22.jobNumber, asOf: '2026-10-16', leaveType }, { config })
    const shown = initial.balances[0]
    if (initial.balanceRows !== 1 || !shown || Number(shown.opening) !== 0) throw new HarnessError('DATABASE_GUARD', 'N22 control lacks its annual-only projected balance.')
    const first = await p5.createRequest(page, { person: n22.jobNumber, leaveType, from: '2026-10-12', to: '2026-10-13' }, { config })
    requestIds.push(first.requestId)
    const firstDecision = await p5.approveRequest(page, { person: n22.jobNumber, requestId: first.requestId, leaveType, asOf: '2026-10-16' }, { config })
    const middle = await p5.readSummary(page, { person: n22.jobNumber, asOf: '2026-10-16', leaveType }, { config })
    const firstBalance = middle.balances[0]
    const remainder = firstBalance ? Number(firstBalance.available.replace(/[^0-9.-]/g, '')) : NaN
    const second = await p5.createRequest(page, { person: n22.jobNumber, leaveType, from: '2026-10-14', to: '2026-10-18' }, { config })
    requestIds.push(second.requestId)
    const secondDecision = await p5.approveRequest(page, { person: n22.jobNumber, requestId: second.requestId, leaveType, asOf: '2026-10-16' }, { config })
    const final = await p5.readSummary(page, { person: n22.jobNumber, asOf: '2026-10-16', leaveType }, { config })
    const finalBalance = final.balances[0]
    if (firstDecision.cappedAtBalance !== false || !Number.isFinite(remainder) || remainder <= 0 || secondDecision.cappedAtBalance !== true
      || !finalBalance || Math.abs(Number(finalBalance.available.replace(/[^0-9.-]/g, ''))) > 0.01) {
      throw new HarnessError('UI_FEEDBACK_MISMATCH', 'N22 control did not preserve and consume its projected remainder.')
    }
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g84-n22-control.png'), animations: 'disabled', fullPage: true })
    n22Evidence = { alias: 'N22', initialAvailable: shown.available, firstRequest: { status: firstDecision.status, cappedAtBalance: firstDecision.cappedAtBalance,
        remaining: firstBalance?.available }, secondRequest: { status: secondDecision.status, cappedAtBalance: secondDecision.cappedAtBalance,
        requestedDays: 5, appliedDays: finalBalance.taken, finalAvailable: finalBalance.available }, balanceRows: final.balanceRows }
    return { alias: 'N22', firstCapped: firstDecision.cappedAtBalance, secondCapped: secondDecision.cappedAtBalance,
      remainingBeforeSecond: firstBalance?.available, finalAvailable: finalBalance.available, annualRows: final.balanceRows }
  }, config, { evidence: 'full', evidenceKey: traceNames[1] })
} finally {
  await closeContext(context)
  await browser.close()
}

for (const stem of traceNames) {
  const tracePath = path.join(config.runDir, 'traces', `${stem}.zip`)
  sanitizeTraceArchive(tracePath, { identifiers: [...privateIdentifiers, ...requestIds] })
}
const n21Sql = readonlyQuery(annualSql(n21.jobNumber, 'N21'), { name: 'delta1-g84-n21-final-annual-only-readback', config })
const n22Sql = readonlyQuery(annualSql(n22.jobNumber, 'N22'), { name: 'delta1-g84-n22-final-annual-only-readback', config })
const n21Readback = JSON.parse(n21Sql.result.trim()) as Record<string, any>
const n22Readback = JSON.parse(n22Sql.result.trim()) as Record<string, any>
const n21Second = n21Readback.requests.find((row: Record<string, string>) => row.from === '2026-11-10' && row.to === '2026-11-12')
const n21Pass = Boolean((n21Evidence.firstRequest as Record<string, unknown> | undefined)?.cappedAtBalance === true
  && (n21Evidence.secondRequest as Record<string, any> | undefined)?.refusal?.status === 409
  && String((n21Evidence.secondRequest as Record<string, any> | undefined)?.refusal?.messageAr ?? '').includes('رصيد هذا النوع مستنفد')
  && n21Second?.status === 'requested' && (n21Evidence.balanceBeforeAndAfterRefusal as Record<string, unknown> | undefined)?.unchanged === true)
const n22Pass = Boolean((n22Evidence.firstRequest as Record<string, unknown> | undefined)?.cappedAtBalance === false
  && (n22Evidence.secondRequest as Record<string, unknown> | undefined)?.cappedAtBalance === true)
const finalPass = n21Pass && n22Pass
const n21Out = { gap: 'G-84 annual part', verdict: finalPass ? 'PASS' : 'FAILED · product', classification: finalPass ? null : 'product', database: config.expectedDb, case: 'N21 fractional annual residual refusal plus N22 remainder control',
  n21: n21Evidence, n21Readback, n21SqlEvidence: path.relative(config.runDir, n21Sql.path).split(path.sep).join('/'),
  n22: n22Evidence, n22Readback, n22SqlEvidence: path.relative(config.runDir, n22Sql.path).split(path.sep).join('/'),
  expectedArabicRefusal: 'رصيد هذا النوع مستنفد', noSickBehaviorRead: true }
const output = path.join(config.runDir, 'data/delta1-g84-annual.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(n21Out, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: 'G-84', n21: { firstCapped: n21Evidence.firstRequest && (n21Evidence.firstRequest as any).cappedAtBalance,
  refusal: n21Evidence.secondRequest && (n21Evidence.secondRequest as any).refusal, secondStatus: n21Second?.status },
  n22: { first: n22Evidence.firstRequest && (n22Evidence.firstRequest as any).cappedAtBalance,
    second: n22Evidence.secondRequest && (n22Evidence.secondRequest as any).cappedAtBalance }, verdict: n21Out.verdict })}\n`)
if (!finalPass) process.exitCode = 1
