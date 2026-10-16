import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_world3') throw new HarnessError('CONFIGURATION', 'G-84 annual remainder requires the guarded Maint world3 clone.')
const alias = 'N22'
const actor = 'QA-MAINT05-HR'
const leaveType = 'إجازة سنوية'
const asOf = '2026-10-16'
const annualEntitlement = 14
const firstDays = 2
const secondDays = 5
const registered = JSON.parse(readFileSync(path.join(config.worktree,
  'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = registered.find((person) => person.alias === alias)
if (!target?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 annual target alias is missing from the Maint setup manifest.')

const baseline = await readonlyQuery(`
  WITH target AS (
    SELECT p.id AS person_id, le.id AS legal_entity_id
    FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE
  ), annual_type AS (
    SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
    WHERE lt.kind='annual' AND lt.name_ar='${leaveType}' AND lt.archived_at IS NULL
  )
  SELECT json_build_object('database',current_database(),'alias','${alias}',
    'annualLedgerRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id),
    'annualOpeningOrAccrualRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id WHERE lb.source IN ('opening','accrual')),
    'annualRequestRows',(SELECT count(*) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id)
  )::text
`, { name: 'g84-annual-remainder-baseline', config })
const baselineState = JSON.parse(baseline.result.trim()) as { annualLedgerRows: number; annualOpeningOrAccrualRows: number; annualRequestRows: number }
if (baselineState.annualLedgerRows !== 0 || baselineState.annualOpeningOrAccrualRows !== 0 || baselineState.annualRequestRows !== 0) {
  throw new HarnessError('DATABASE_GUARD', 'G-84 N22 annual fixture must start with no annual ledger or request rows.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let observed: Record<string, unknown> = {}
let actualError: { kind: string; status?: number; code?: string; messageAr?: string } | null = null
try {
  const page = await loginAs(context, actor, config)
  await page.addInitScript((css) => {
    const install = () => {
      if (!document.head || document.getElementById('qa-evidence-redaction')) return
      const style = document.createElement('style')
      style.id = 'qa-evidence-redaction'
      style.textContent = css
      document.head.appendChild(style)
    }
    install()
    new MutationObserver(install).observe(document.documentElement, { childList: true, subtree: true })
  }, [
    '[data-testid="person-picker"] > div:first-child{visibility:hidden!important}',
    'main table:first-of-type tbody td:first-child{visibility:hidden!important}',
    '.fixed.inset-0.z-50 > div > div:nth-child(2) > div:first-child{visibility:hidden!important}',
  ].join('\n'))
  try {
    await step(page, {
      name: 'G-84 annual request-only remainder', actor, screen: 'P-5',
      action: 'Read the annual-only projection, approve a partial annual request, then submit an oversized annual request and approve only the remaining balance.',
      expected: 'With no annual opening/accrual row, the balance list projects 14 × completed contract-year months / 12; after a two-day annual request it keeps projecting and caps the next five-day request to the remainder.',
      observed: (_result, error) => error instanceof ProductError ? `Product response (${error.kind}, HTTP ${error.status ?? 'unknown'}).` : error ? 'Step did not complete.' : 'Annual projected remainder was consumed across both requests.',
    }, async () => {
      const initial = await p5.readSummary(page, { person: target.jobNumber, asOf, leaveType }, { config })
      const firstBalance = initial.balances[0]
      if (initial.balanceRows !== 1 || !firstBalance || Number(firstBalance.opening) !== 0) {
        throw new HarnessError('DATABASE_GUARD', 'G-84 annual-only balance did not expose one no-opening row.')
      }
      const [day, month, year] = firstBalance.contractYearAnchor.split('/').map(Number)
      const anchor = new Date(Date.UTC(year!, month! - 1, day!))
      const asOfDate = new Date(`${asOf}T00:00:00Z`)
      let completedMonths = (asOfDate.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + asOfDate.getUTCMonth() - anchor.getUTCMonth()
      if (asOfDate.getUTCDate() < anchor.getUTCDate()) completedMonths -= 1
      const exactProjection = annualEntitlement * completedMonths / 12
      const displayedProjection = Math.trunc(exactProjection * 100) / 100
      const initialAvailable = Number(firstBalance.available.replace(/[^0-9.-]/g, ''))
      observed = { alias, anchor: firstBalance.contractYearAnchor, completedMonths, exactProjection, displayedProjection, initialAvailable }
      if (completedMonths < 1 || Math.abs(initialAvailable - displayedProjection) > 0.01) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-5 annual balance did not match the independently computed 14-day monthly projection.')
      }

      const first = await p5.createRequest(page, { person: target.jobNumber, leaveType, from: '2026-10-12', to: '2026-10-13' }, { config })
      const firstApproval = await p5.approveRequest(page, { person: target.jobNumber, requestId: first.requestId, asOf }, { config })
      const afterFirst = await p5.readSummary(page, { person: target.jobNumber, asOf, leaveType }, { config })
      const afterFirstBalance = afterFirst.balances[0]
      const remainingAfterFirst = afterFirstBalance ? Number(afterFirstBalance.available.replace(/[^0-9.-]/g, '')) : NaN
      observed = { ...observed, first: { requestedDays: firstDays, status: firstApproval.status, cappedAtBalance: firstApproval.cappedAtBalance,
        taken: afterFirstBalance?.taken, remaining: afterFirstBalance?.available, expectedRemaining: (displayedProjection - firstDays).toFixed(2) } }
      if (firstApproval.status < 200 || firstApproval.status >= 300 || firstApproval.cappedAtBalance !== false
        || !afterFirstBalance || Math.abs(remainingAfterFirst - (displayedProjection - firstDays)) > 0.01) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'The first annual request did not leave the independently expected projected remainder.')
      }

      const second = await p5.createRequest(page, { person: target.jobNumber, leaveType, from: '2026-10-14', to: '2026-10-18' }, { config })
      const secondApproval = await p5.approveRequest(page, { person: target.jobNumber, requestId: second.requestId, asOf }, { config })
      const final = await p5.readSummary(page, { person: target.jobNumber, asOf, leaveType }, { config })
      const finalBalance = final.balances[0]
      const secondTaken = finalBalance ? Number(finalBalance.taken.replace(/[^0-9.-]/g, '')) - firstDays : NaN
      const finalAvailable = finalBalance ? Number(finalBalance.available.replace(/[^0-9.-]/g, '')) : NaN
      observed = { ...observed, second: { requestedDays: secondDays, status: secondApproval.status, cappedAtBalance: secondApproval.cappedAtBalance,
        appliedDays: secondTaken.toFixed(2), expectedRemainder: remainingAfterFirst.toFixed(2), finalAvailable: finalBalance?.available } }
      if (secondApproval.status < 200 || secondApproval.status >= 300 || secondApproval.cappedAtBalance !== true
        || Math.abs(secondTaken - remainingAfterFirst) > 0.01 || Math.abs(finalAvailable) > 0.01) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'The second annual request did not cap to and consume the remaining projected entitlement.')
      }
      return observed
    }, config, { evidence: 'full', evidenceKey: 'g84-annual-remainder-sequence' })
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      actualError = { kind: error.kind, ...(error.status !== undefined ? { status: error.status } : {}),
        ...(typeof payload.error === 'string' ? { code: payload.error } : {}),
        ...(typeof payload.message_ar === 'string' ? { messageAr: payload.message_ar } : {}) }
    } else actualError = { kind: error instanceof HarnessError ? `harness:${error.kind}` : 'unclassified' }
  }

  await page.addStyleTag({ content: [
    '[data-testid="person-picker"] > div:first-child{visibility:hidden!important}',
    'main table:first-of-type tbody td:first-child{visibility:hidden!important}',
    '.fixed.inset-0.z-50 > div > div:nth-child(2) > div:first-child{visibility:hidden!important}',
  ].join('\n') })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-annual-remainder-sequence-after.png'), animations: 'disabled', fullPage: true, timeout: 15_000 })

  const selectedPersonText = await page.locator('[data-testid="person-picker"] > div:first-child span').textContent().catch(() => null)
  const selectedPersonName = selectedPersonText?.split(' — ')[0]?.trim()
  const tracePath = path.join(config.runDir, 'traces', 'g84-annual-remainder-sequence.zip')
  if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, { identifiers: [target.jobNumber, ...(selectedPersonName ? [selectedPersonName] : [])] })

  const readback = await readonlyQuery(`
    WITH target AS (
      SELECT p.id AS person_id, le.id AS legal_entity_id
      FROM person p CROSS JOIN legal_entity le
      WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE
    ), annual_type AS (
      SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
      WHERE lt.kind='annual' AND lt.name_ar='${leaveType}' AND lt.archived_at IS NULL
    )
    SELECT json_build_object('database',current_database(),'alias','${alias}',
      'annualRequests',(SELECT COALESCE(json_agg(json_build_object('from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status,'cappedAtBalance',lr.capped_at_balance)
        ORDER BY lr.from_date),'[]'::json) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id
        WHERE lr.from_date BETWEEN DATE '2026-10-12' AND DATE '2026-10-18'),
      'annualRequestMovement',(SELECT COALESCE(json_agg(json_build_object('source',lb.source,'opening',lb.opening_days::text,'accrued',lb.accrued::text,'taken',lb.taken::text,'available',lb.available::text)
        ORDER BY lb.created_at),'[]'::json) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id)
    )::text
  `, { name: 'g84-annual-remainder-readback', config })
  const output = { gap: 'G-84 annual part', database: config.expectedDb, alias, baseline: baselineState,
    oracle: { annualEntitlementDays: annualEntitlement, asOf, firstRequestDays: firstDays, secondRequestDays: secondDays },
    observed, actualError, readback: JSON.parse(readback.result.trim()), sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/') }
  const outDir = path.join(config.runDir, 'data')
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(outDir, 'g84-annual-remainder-sequence.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ alias, initial: observed.initialAvailable ?? null, first: (observed.first as Record<string, unknown> | undefined)?.remaining ?? null,
    secondCapped: (observed.second as Record<string, unknown> | undefined)?.cappedAtBalance ?? null, result: actualError?.kind ?? 'PASS' })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
