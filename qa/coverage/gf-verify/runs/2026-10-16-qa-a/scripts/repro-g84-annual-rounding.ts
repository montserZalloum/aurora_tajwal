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
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_world2') throw new HarnessError('CONFIGURATION', 'G-84 annual follow-up requires the guarded Maint world2 clone.')
const alias = 'N21'
const actor = 'QA-MAINT05-HR'
const leaveType = 'إجازة سنوية'
const registered = JSON.parse(readFileSync(path.join(config.worktree,
  'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = registered.find((person) => person.alias === alias)
if (!target?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 annual target alias is missing from the Maint setup manifest.')

const before = await readonlyQuery(`
  WITH target AS (
    SELECT p.id AS person_id, le.id AS legal_entity_id
    FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE
  ), annual_type AS (
    SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
    WHERE lt.kind='annual' AND lt.name_ar='${leaveType}' AND lt.archived_at IS NULL
  )
  SELECT json_build_object('database',current_database(),'alias','${alias}',
    'annualRequests',(SELECT COALESCE(json_agg(json_build_object('from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status)
      ORDER BY lr.from_date),'[]'::json) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id)
  )::text
`, { name: 'g84-annual-followup-preflight', config })
const beforeState = JSON.parse(before.result.trim()) as { annualRequests: Array<{ from: string; to: string; status: string }> }
const pending = beforeState.annualRequests.filter((request) => request.status === 'requested' && request.from === '2026-11-10' && request.to === '2026-11-12')
if (pending.length !== 1) throw new HarnessError('DATABASE_GUARD', 'Expected one pending annual-only follow-up request for the guarded alias.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let actual: { kind: string; status?: number; code?: string; messageAr?: string } = { kind: 'not-attempted' }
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
    const result = await step(page, {
      name: 'G-84 annual remainder approval boundary', actor, screen: 'P-5',
      action: 'Retry approval of the pending annual-only follow-up request after the first oversized request was capped to the displayed projection.',
      expected: 'The projected entitlement remains consistent after request-only movement; a follow-up request must be handled as a controlled decision and must not fail on the leave_request_days_check database constraint.',
    }, async () => p5.approveRequest(page, { person: target.jobNumber, leaveType, status: 'requested', asOf: '2026-11-30' }, { config }), config,
    { evidence: 'full', evidenceKey: 'g84-annual-rounding-followup' })
    actual = { kind: 'approved', status: result.status }
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      actual = {
        kind: error.kind,
        status: error.status,
        ...(typeof payload.error === 'string' ? { code: payload.error } : {}),
        ...(typeof payload.message_ar === 'string' ? { messageAr: payload.message_ar } : {}),
      }
    } else {
      actual = { kind: error instanceof HarnessError ? `harness:${error.kind}` : 'unclassified' }
    }
  }

  await page.addStyleTag({ content: [
    '[data-testid="person-picker"] > div:first-child{visibility:hidden!important}',
    'main table:first-of-type tbody td:first-child{visibility:hidden!important}',
    '.fixed.inset-0.z-50 > div > div:nth-child(2) > div:first-child{visibility:hidden!important}',
  ].join('\n') })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-annual-rounding-followup-after.png'), animations: 'disabled', fullPage: true, timeout: 15_000 })

  const selectedPersonText = await page.locator('[data-testid="person-picker"] > div:first-child span').textContent().catch(() => null)
  const selectedPersonName = selectedPersonText?.split(' — ')[0]?.trim()
  const tracePath = path.join(config.runDir, 'traces', 'g84-annual-rounding-followup.zip')
  if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, { identifiers: [target.jobNumber, ...(selectedPersonName ? [selectedPersonName] : [])] })

  const after = await readonlyQuery(`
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
        ORDER BY lr.from_date),'[]'::json) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id),
      'annualRequestMovement',(SELECT COALESCE(json_agg(json_build_object('source',lb.source,'taken',lb.taken::text,'available',lb.available::text)
        ORDER BY lb.created_at),'[]'::json) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id)
    )::text
  `, { name: 'g84-annual-followup-readback', config })
  const outDir = path.join(config.runDir, 'data')
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(outDir, 'g84-annual-rounding-followup.json'), `${JSON.stringify({ gap: 'G-84 annual part', database: config.expectedDb, alias,
    firstRequest: { daysApproved: '5.83', status: 'approved', cappedAtBalance: true }, expected: 'A follow-up annual decision must not return an unhandled database constraint failure.',
    actual, readback: JSON.parse(after.result.trim()), sqlEvidence: path.relative(config.runDir, after.path).split(path.sep).join('/') }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ alias, result: actual.kind, status: actual.status ?? null, pendingAnnualRequests: JSON.parse(after.result.trim()).annualRequests.filter((request: { status: string }) => request.status === 'requested').length })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
