import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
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
if (config.expectedDb !== 'tajwal_qa_gfvc_proration') throw new HarnessError('CONFIGURATION', 'G-84 annual cap control requires the lane-owned fresh Maint proration clone.')
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((row) => row.alias === 'N05')
if (!person) throw new HarnessError('CONFIGURATION', 'Fresh annual control alias N04 is missing.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const name = executePsql(config, `BEGIN READ ONLY; SELECT name_ar FROM person WHERE id=${quote(person.personId)}; ROLLBACK;`, {
  applicationName: 'tajwal-e2e-private-scrub-value',
}).trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
let output: Record<string, unknown>
const tracePath = path.join(config.runDir, 'traces', 'g84-annual-cap-control-clean.zip')
try {
  const hr = await loginAs(context, 'QA-MAINT05-HR', config)
  const asOf = '2026-10-16'
  const before = await p5.readSummary(hr, { person: person.jobNumber, asOf }, { config })
  const balanceTable = hr.locator('main table').last()
  const beforeBalanceRows = await balanceTable.evaluate((node) => {
    const headers = [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
    const rows = [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')]
      .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()))
    return { headers, rows }
  })
  await balanceTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-legacy-before-cap.png'), animations: 'disabled' })

  const visibleBefore = await p5.readRequests(hr, { person: person.jobNumber, asOf }, { config }) as Array<{ leaveType: string; dateRange: string }>
  const start = '2026-10-01'
  const end = '2026-10-10'
  const duplicate = visibleBefore.some((row) => row.leaveType === 'إجازة سنوية' && /1\/10\/2026/.test(row.dateRange) && /10\/10\/2026/.test(row.dateRange))
  if (duplicate) throw new HarnessError('CONFIGURATION', 'The fresh annual cap control already has the requested October date range.')

  await context.tracing.startChunk({ title: 'G-84 annual cap control through P-5' })
  const created = await p5.createRequest(hr, { person: person.jobNumber, leaveType: 'إجازة سنوية', from: start, to: end }, { config }) as {
    status: number; requestId: string
  }
  const decision = await p5.approveRequest(hr, {
    person: person.jobNumber, requestId: created.requestId, asOf, conditionKind: '',
  }, { config }) as {
    status: number; cappedAtBalance: boolean | null; entitlementDaysTaken: string | null; unpaidDays: string | null
  }
  const requests = await p5.readRequests(hr, { person: person.jobNumber, asOf }, { config }) as Array<{
    requestId: string; leaveType: string; dateRange: string; status: string
  }>
  const row = requests.find((item) => item.requestId === created.requestId)
  if (!row || row.status !== 'approved') throw new HarnessError('AUTOMATION', 'P-5 did not read back the annual control as approved.')
  const safeRow = hr.locator(`main table tbody tr[data-row-key="${created.requestId}"]`)
  await safeRow.screenshot({
    path: path.join(config.runDir, 'screenshots', 'g84-p5-legacy-request-capped.png'),
    animations: 'disabled',
    mask: [safeRow.locator('td').last()],
  })

  const after = await p5.readSummary(hr, { person: person.jobNumber, asOf }, { config })
  const afterBalanceTable = hr.locator('main table').last()
  const afterBalanceRows = await afterBalanceTable.evaluate((node) => {
    const headers = [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
    const rows = [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')]
      .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()))
    return { headers, rows }
  })
  await afterBalanceTable.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-p5-legacy-after-cap.png'), animations: 'disabled' })
  await context.tracing.stopChunk({ path: tracePath })
  sanitizeTraceArchive(tracePath, { identifiers: [person.personId, person.jobNumber, name] })

  const sql = readonlyQuery(`
    WITH selected(person_id) AS (VALUES (${quote(person.personId)}::text))
    SELECT json_build_object(
      'requests',COALESCE((SELECT json_agg(json_build_object('days',lr.days::text,
        'paidDays',lr.entitlement_days_taken::text,'unpaidDays',lr.unpaid_days::text,
        'status',lr.status,'cappedAtBalance',lr.capped_at_balance,
        'from',lr.from_date::text,'to',lr.to_date::text)
        ORDER BY lr.requested_at) FROM leave_request lr JOIN selected s ON s.person_id=lr.person_id
        JOIN leave_type lt ON lt.id=lr.leave_type_id
        WHERE lt.kind='annual' AND lr.from_date=DATE '2026-10-01' AND lr.to_date=DATE '2026-10-10'),'[]'::json),
      'policy', (SELECT json_build_object('annualEntitlementDays',annual_entitlement_days::text,'accrualRule',accrual_rule)
        FROM leave_type WHERE kind='annual' AND archived_at IS NULL ORDER BY created_at LIMIT 1)
    )::text
  `, { name: 'g84-annual-cap-control-readback', config }).result.trim()
  const entitledAtAsOf = 14 * 5 / 12
  output = {
    database: config.expectedDb,
    alias: person.alias,
    actor: 'QA-MAINT05-HR',
    period: '2026-10',
    actions: ['p5.readSummary', 'p5.readRequests', 'p5.createRequest', 'p5.approveRequest'],
    writtenRuleOracle: {
      source: 'legacy monthly_pro_rata: annual entitlement / 12 × completed months before the current month',
      sourceDocument: 'owner decision 16 Oct preserves monthly_pro_rata; requirements annual entitlement 14 days/year',
      contractAnchor: '2026-05-01',
      asOf,
      wholeMonths: 5,
      expectedAvailableBeforeRequest: Number(entitledAtAsOf.toFixed(2)),
      requestedDays: 10,
      expectedApprovedDays: Number(entitledAtAsOf.toFixed(2)),
    },
    before: { summary: before, balances: beforeBalanceRows },
    decision: { status: decision.status, cappedAtBalance: decision.cappedAtBalance, paidDays: decision.entitlementDaysTaken, unpaidDays: decision.unpaidDays, uiStatus: row.status },
    after: { summary: after, balances: afterBalanceRows },
    sqlReadback: JSON.parse(sql) as Record<string, unknown>,
    evidence: { before: 'screenshots/g84-p5-legacy-before-cap.png', decision: 'screenshots/g84-p5-legacy-request-capped.png', after: 'screenshots/g84-p5-legacy-after-cap.png', trace: 'traces/g84-annual-cap-control-clean.zip' },
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const outputPath = path.join(config.runDir, 'data', 'g84-annual-cap-control-clean.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 ANNUAL CONTROL ${JSON.stringify({ database: config.expectedDb, alias: person.alias, decision: output.decision, output: path.basename(outputPath) })}\n`)
