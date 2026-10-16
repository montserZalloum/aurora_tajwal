import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a7, p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_proration') throw new HarnessError('CONFIGURATION', 'G-84 first-year proration requires the lane-owned Maint proration clone.')
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const personFor = (alias: string) => {
  const person = people.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Maint May alias ${alias} is missing.`)
  return person
}
const firstYear = personFor('N07')
const oversized = personFor('N06')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const names = executePsql(config, `BEGIN READ ONLY; SELECT name_ar FROM person WHERE id IN (${quote(firstYear.personId)},${quote(oversized.personId)}); ROLLBACK;`, {
  applicationName: 'tajwal-e2e-private-scrub-value',
}).split('\n').map((value) => value.trim()).filter(Boolean)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const tracePath = path.join(config.runDir, 'traces', 'g84-first-year-proration.zip')
const output: Record<string, unknown> = {}
try {
  const hr = await loginAs(context, 'QA-MAINT05-HR', config)
  await context.tracing.startChunk({ title: 'G-84 first-year policy from A-7 through P-5' })

  const beforeTypes = await a7.readTypes(hr, { expectedNames: ['إجازة سنوية', 'إجازة مرضية'] }, { config })
  const policyChange = await a7.setAccrualRule(hr, {
    typeName: 'إجازة سنوية',
    accrualRule: 'annual_grant_prorated_first_year',
  }, { config })
  const afterTypes = await a7.readTypes(hr, { expectedNames: ['إجازة سنوية', 'إجازة مرضية'] }, { config })
  await hr.locator('main').screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-a7-prorated-first-year-policy.png'), animations: 'disabled' })

  const decSummary = await p5.readSummary(hr, { person: firstYear.jobNumber, asOf: '2026-12-31' }, { config })
  const decTable = hr.locator('main table').last()
  const decRows = await decTable.evaluate((node) => ({
    headers: [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()),
    rows: [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())),
  }))
  await decTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-first-year-dec31-balance.png'), animations: 'disabled' })

  const janSummary = await p5.readSummary(hr, { person: firstYear.jobNumber, asOf: '2027-01-01' }, { config })
  const janTable = hr.locator('main table').last()
  const janRows = await janTable.evaluate((node) => ({
    headers: [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()),
    rows: [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())),
  }))
  await janTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-next-year-jan1-balance.png'), animations: 'disabled' })

  const untouchedSummary = await p5.readSummary(hr, { person: firstYear.jobNumber, asOf: '2026-10-16' }, { config })
  const untouchedTable = hr.locator('main table').last()
  const untouchedRows = await untouchedTable.evaluate((node) => ({
    headers: [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()),
    rows: [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())),
  }))
  await untouchedTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-untouched-sick-type.png'), animations: 'disabled' })

  const asOf = '2026-10-16'
  const beforeCap = await p5.readSummary(hr, { person: oversized.jobNumber, asOf }, { config })
  const capTable = hr.locator('main table').last()
  const beforeCapRows = await capTable.evaluate((node) => ({
    headers: [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()),
    rows: [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())),
  }))
  await capTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-first-year-before-oversized-request.png'), animations: 'disabled' })
  const visibleRequests = await p5.readRequests(hr, { person: oversized.jobNumber, asOf }, { config }) as Array<{ leaveType: string; dateRange: string }>
  const duplicate = visibleRequests.some((row) => row.leaveType === 'إجازة سنوية' && /1\/9\/2026/.test(row.dateRange) && /20\/9\/2026/.test(row.dateRange))
  if (duplicate) throw new HarnessError('CONFIGURATION', 'The first-year cap request range already exists for the selected test alias.')
  const created = await p5.createRequest(hr, { person: oversized.jobNumber, leaveType: 'إجازة سنوية', from: '2026-09-01', to: '2026-09-20' }, { config }) as { status: number; requestId: string }
  const decision = await p5.approveRequest(hr, {
    person: oversized.jobNumber,
    requestId: created.requestId,
    asOf,
    conditionKind: '',
  }, { config }) as { status: number; requestId: string; cappedAtBalance: boolean | null; entitlementDaysTaken: string | null; unpaidDays: string | null }
  const requestRows = await p5.readRequests(hr, { person: oversized.jobNumber, asOf }, { config }) as Array<{ requestId: string; leaveType: string; dateRange: string; status: string }>
  const requestRow = requestRows.find((row) => row.requestId === created.requestId)
  const renderedRow = hr.locator(`main table tbody tr[data-row-key="${created.requestId}"]`)
  await renderedRow.screenshot({
    path: path.join(config.runDir, 'screenshots', 'g84-p5-first-year-oversized-approved.png'),
    animations: 'disabled',
    mask: [renderedRow.locator('td').last()],
  })

  const sql = readonlyQuery(`
    SELECT json_build_object(
      'policies', (SELECT json_agg(json_build_object('kind',kind,'name',name_ar,'entitlement',annual_entitlement_days::text,'rule',accrual_rule)
        ORDER BY kind) FROM leave_type WHERE kind IN ('annual','sick') AND archived_at IS NULL),
      'oversizedRequests', COALESCE((SELECT json_agg(json_build_object('days',days::text,'paidDays',entitlement_days_taken::text,
        'unpaidDays',unpaid_days::text,'status',status,'cappedAtBalance',capped_at_balance,'from',from_date::text,'to',to_date::text))
        FROM leave_request WHERE person_id=${quote(oversized.personId)} AND from_date=DATE '2026-09-01' AND to_date=DATE '2026-09-20'),'[]'::json)
    )::text
  `, { name: 'g84-first-year-proration-readback', config }).result.trim()

  await context.tracing.stopChunk({ path: tracePath })
  sanitizeTraceArchive(tracePath, { identifiers: [...names, firstYear.personId, firstYear.jobNumber, oversized.personId, oversized.jobNumber] })
  output.database = config.expectedDb
  output.actor = 'QA-MAINT05-HR'
  output.anchor = { basis: 'world contract effective_from (used as real joiner; hire_date is fixture placeholder)', date: '2026-05-01', aliasForProjection: firstYear.alias }
  output.oracle = {
    source: 'owner decision 16 Oct; docs/requirements.md:793-795 annual entitlement 14 days/year',
    formula: '14 × whole join-months through first calendar year-end / 12',
    expectedAtDec31: Number((14 * 8 / 12).toFixed(2)),
    expectedAtNextLeaveYearBoundary: 14,
    oversizedRequestDays: 20,
    expectedCap: 'the P-5 balance displayed immediately before approval',
  }
  output.policy = { before: beforeTypes, change: policyChange, after: afterTypes }
  output.balanceChecks = {
    dec31: { summary: decSummary, table: decRows },
    jan1: { summary: janSummary, table: janRows },
    untouchedSickTypeAtOct16: { summary: untouchedSummary, table: untouchedRows },
  }
  output.oversizedRequest = {
    alias: oversized.alias,
    asOf,
    before: { summary: beforeCap, table: beforeCapRows },
    created: { status: created.status, requestId: created.requestId },
    decision: { status: decision.status, cappedAtBalance: decision.cappedAtBalance, paidDays: decision.entitlementDaysTaken, unpaidDays: decision.unpaidDays, uiStatus: requestRow?.status ?? null },
  }
  output.sqlReadback = JSON.parse(sql) as Record<string, unknown>
  output.actions = ['a7.readTypes', 'a7.setAccrualRule', 'p5.readSummary', 'p5.readRequests', 'p5.createRequest', 'p5.approveRequest']
  output.evidence = {
    policy: 'screenshots/g84-a7-prorated-first-year-policy.png',
    dec31: 'screenshots/g84-p5-first-year-dec31-balance.png',
    jan1: 'screenshots/g84-p5-next-year-jan1-balance.png',
    untouchedSickType: 'screenshots/g84-p5-untouched-sick-type.png',
    beforeCap: 'screenshots/g84-p5-first-year-before-oversized-request.png',
    approved: 'screenshots/g84-p5-first-year-oversized-approved.png',
    trace: 'traces/g84-first-year-proration.zip',
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const outputPath = path.join(config.runDir, 'data', 'g84-first-year-proration.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 FIRST-YEAR PRORATION ${JSON.stringify({ database: config.expectedDb, policyChange: output.policy, decision: output.oversizedRequest })}\n`)
