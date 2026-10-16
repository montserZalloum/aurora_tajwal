import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4, p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
type World = { scope: { department: { id: string } } }
type Approval = { status: number; entitlementDaysTaken: string | null; unpaidDays: string | null; cappedAtBalance: boolean | null; tierApplied: Array<Record<string, unknown>> }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_sickpay') {
  throw new HarnessError('CONFIGURATION', 'G-84 sick pay replay requires the lane-owned Maint computed clone.')
}
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world2.json'), 'utf8')) as World
const byAlias = (alias: string) => {
  const person = people.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Maint May alias ${alias} is missing.`)
  return person
}
const twentyPerson = byAlias('N09')
const partialPerson = byAlias('N10')
const aliases = [twentyPerson, partialPerson]
const preflightPath = path.join(config.runDir, 'data', `g84-preflight-${config.expectedDb}.json`)
const preflight = JSON.parse(readFileSync(preflightPath, 'utf8')) as {
  people: Array<{ alias: string; primaryPayRate: string | null; primaryPayRateKind: string | null }>
}
const salaryRate = Number(preflight.people.find((row) => row.alias === twentyPerson.alias)?.primaryPayRate)
if (!Number.isFinite(salaryRate) || salaryRate <= 0) throw new HarnessError('CONFIGURATION', 'G-84 monthly salary fixture is not available.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = aliases.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text)`).join(',')
const readbackSql = `
WITH people(alias,person_id) AS (VALUES ${values}),
requests AS (
  SELECT p.alias, lr.days::text AS days, lr.entitlement_days_taken::text AS entitlement_days_taken,
    lr.unpaid_days::text AS unpaid_days, lr.status,
    (SELECT count(*)::int FROM jsonb_array_elements(COALESCE(lr.tier_applied,'[]'::jsonb)) entry
      WHERE entry->>'unpaid_sick_day'='true') AS zero_percent_tail_days,
    (SELECT min(entry->>'reason_ar') FROM jsonb_array_elements(COALESCE(lr.tier_applied,'[]'::jsonb)) entry
      WHERE entry->>'unpaid_sick_day'='true') AS unpaid_reason_ar
  FROM leave_request lr JOIN people p ON p.person_id=lr.person_id
  JOIN leave_type lt ON lt.id=lr.leave_type_id
  WHERE lt.kind='sick' AND lr.from_date >= DATE '2026-05-01' AND lr.to_date <= DATE '2026-05-31'
),
balances AS (
  SELECT DISTINCT ON (p.alias) p.alias, lb.as_of::text AS as_of, lb.opening_days::text AS opening_days,
    lb.accrued::text AS accrued, lb.taken::text AS taken, lb.unpaid_days::text AS unpaid_days,
    lb.available::text AS available
  FROM leave_balance lb JOIN people p ON p.person_id=lb.person_id
  JOIN leave_type lt ON lt.id=lb.leave_type_id AND lt.kind='sick'
  WHERE lb.as_of <= DATE '2026-05-31'
  ORDER BY p.alias,lb.as_of DESC,lb.created_at DESC
)
SELECT json_build_object(
  'requests',COALESCE((SELECT json_agg(json_build_object('alias',alias,'days',days,
    'entitlementDaysTaken',entitlement_days_taken,'unpaidDays',unpaid_days,'status',status,
    'zeroPercentTailDays',zero_percent_tail_days,'unpaidReasonAr',unpaid_reason_ar) ORDER BY alias,days),'[]'::json),
  'balances',COALESCE((SELECT json_agg(json_build_object('alias',alias,'asOf',as_of,'openingDays',opening_days,
    'accrued',accrued,'taken',taken,'unpaidDays',unpaid_days,'available',available) ORDER BY alias),'[]'::json)
)::text
`

async function submitAndApprove(
  page: Awaited<ReturnType<typeof loginAs>>,
  person: Person,
  from: string,
  to: string,
  expectedDays: number,
): Promise<Approval> {
  await p5.readSummary(page, { person: person.jobNumber, asOf: '2026-05-31' }, { config })
  if (person.alias === 'N09') await page.locator('main table').last().screenshot({
    path: path.join(config.runDir, 'screenshots', 'g84-p5-no-opening-sick-balance.png'),
    animations: 'disabled',
  })
  const [year, month, day] = from.split('-')
  const [toYear, toMonth, toDay] = to.split('-')
  const startLabel = `${Number(day)}/${Number(month)}/${year}`
  const endLabel = `${Number(toDay)}/${Number(toMonth)}/${toYear}`
  const visibleBefore = await p5.readRequests(page, { person: person.jobNumber, asOf: '2026-05-31' }, { config }) as Array<{
    requestId: string; leaveType: string; dateRange: string; status: string
  }>
  const matchesRange = (range: string) => {
    const normalized = range.replaceAll('-', '/').replace(/\s+/g, '')
    const startIso = `${year}/${month}/${day}`
    const endIso = `${toYear}/${toMonth}/${toDay}`
    return (normalized.includes(startLabel) || normalized.includes(startIso))
      && (normalized.includes(endLabel) || normalized.includes(endIso))
  }
  const existing = visibleBefore.find((row) => row.leaveType === 'إجازة مرضية' && matchesRange(row.dateRange))
  let requestId = existing?.requestId
  let createStatus = 200
  if (!existing) {
    const created = await p5.createRequest(page, { person: person.jobNumber, leaveType: 'إجازة مرضية', from, to }, { config })
    if (created.status < 200 || created.status >= 300 || !created.requestId) {
      throw new HarnessError('AUTOMATION', `P-5 could not create the ${expectedDays}-day sick request for ${person.alias}.`)
    }
    requestId = created.requestId
    createStatus = created.status
  }
  const storedRaw = readonlyQuery(`SELECT days::text FROM leave_request WHERE id=${quote(requestId)}`, {
    name: `g84-sick-request-days-${person.alias}-${expectedDays}`, config,
  }).result.trim()
  const storedDays = Number(storedRaw)
  if (storedDays !== expectedDays) {
    throw new HarnessError('CONFIGURATION', `P-5 date range for ${person.alias} resolved to ${storedRaw || 'no row'} days; expected ${expectedDays}.`)
  }
  let result: Approval
  if (existing?.status === 'approved') {
    result = JSON.parse(readonlyQuery(`SELECT json_build_object('status',200,'requestId',NULL,
      'entitlementDaysTaken',entitlement_days_taken::text,'unpaidDays',unpaid_days::text,
      'cappedAtBalance',capped_at_balance,'tierApplied',tier_applied)::text
      FROM leave_request WHERE id=${quote(requestId)}`, {
      name: `g84-sick-approved-request-reuse-${person.alias}-${expectedDays}`, config,
    }).result.trim()) as Approval
  } else {
    result = await p5.approveRequest(page, {
      person: person.jobNumber,
      requestId,
      asOf: '2026-05-31',
      conditionKind: '',
    }, { config }) as Approval
  }
  if (result.status < 200 || result.status >= 300) {
    throw new HarnessError('AUTOMATION', `P-5 approval for ${person.alias} returned HTTP ${result.status}.`)
  }
  const visible = await p5.readRequests(page, { person: person.jobNumber, asOf: '2026-05-31' }, { config }) as Array<{
    requestId: string; status: string; unpaidLabel: string | null
  }>
  const row = visible.find((item) => item.requestId === requestId)
  if (!row || row.status !== 'approved') throw new HarnessError('AUTOMATION', `P-5 read-back did not show the approved ${person.alias} request.`)
  await page.locator(`main table tbody tr[data-row-key="${requestId}"]`).screenshot({
    path: path.join(config.runDir, 'screenshots', `g84-p5-${person.alias}-${expectedDays}-approved.png`),
    animations: 'disabled',
    mask: [page.locator(`[data-row-key="${requestId}"] td`).last()],
  })
  return { ...result, status: result.status || createStatus, unpaidLabel: row.unpaidLabel } as Approval
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const payrollContext = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
let output: Record<string, unknown>
try {
  const hr = await loginAs(hrContext, 'QA-MAINT05-HR', config)
  const payroll = await loginAs(payrollContext, 'QA-MAINT05-PAYROLL', config)

  const twenty = await submitAndApprove(hr, twentyPerson, '2026-05-01', '2026-05-20', 20)
  const priming = await submitAndApprove(hr, partialPerson, '2026-05-01', '2026-05-04', 4)
  const fifteen = await submitAndApprove(hr, partialPerson, '2026-05-05', '2026-05-19', 15)
  process.stdout.write(`G84 P5 DECISION READBACK ${JSON.stringify({
    twenty: { entitlementDaysTaken: twenty.entitlementDaysTaken, unpaidDays: twenty.unpaidDays, cappedAtBalance: twenty.cappedAtBalance },
    priming: { entitlementDaysTaken: priming.entitlementDaysTaken, unpaidDays: priming.unpaidDays, cappedAtBalance: priming.cappedAtBalance },
    fifteen: { entitlementDaysTaken: fifteen.entitlementDaysTaken, unpaidDays: fifteen.unpaidDays, cappedAtBalance: fifteen.cappedAtBalance },
  })}\n`)
  if (Number(twenty.entitlementDaysTaken) !== 14 || Number(twenty.unpaidDays) !== 6 || twenty.cappedAtBalance !== false) {
    throw new HarnessError('AUTOMATION', `P-5 did not retain all 20 sick days with a 14/6 paid/unpaid split: ${JSON.stringify({ entitlementDaysTaken: twenty.entitlementDaysTaken, unpaidDays: twenty.unpaidDays, cappedAtBalance: twenty.cappedAtBalance })}.`)
  }
  if (Number(priming.entitlementDaysTaken) !== 4 || Number(fifteen.entitlementDaysTaken) !== 10 || Number(fifteen.unpaidDays) !== 5) {
    throw new HarnessError('AUTOMATION', 'P-5 did not apply the 10-day remaining balance to the 15-day sick request.')
  }

  const run = await p2.runPayroll(payroll, { month: '2026-05', scope: world.scope.department.id, stage: 'audit' }, { config }) as {
    id: string; sequence: number; status: string; halts: unknown[]
  }
  await pageScreenshot(payroll, 'g84-p2-run-completed.png')
  const slips: Array<Record<string, unknown>> = []
  for (const person of aliases) {
    const slip = await p4.readPayslip(payroll, { person: person.jobNumber, month: '2026-05' }, { config }) as {
      status: string; net: string; lines: Array<{ type: string; quantity: string | null; rate: string | null; amount: string; text: string }>
    }
    const relevant = slip.lines.filter((line) => /basic|sick|مرض|إجازة/i.test(`${line.type} ${line.text}`))
      .map(({ type, quantity, rate, amount, text }) => ({ type, quantity, rate, amount, description: text }))
    slips.push({ alias: person.alias, status: slip.status, net: slip.net, lines: relevant })
    if (person.alias === 'N02') {
      const sickLine = payroll.locator('[data-testid="p4-row"]').filter({ hasText: /إجازة مرضية|مرضية/ }).first()
      if (await sickLine.count()) await sickLine.screenshot({
        path: path.join(config.runDir, 'screenshots', 'g84-p4-sick-pay-line.png'),
        animations: 'disabled',
      })
    }
  }

  const readback = JSON.parse(readonlyQuery(readbackSql, { name: 'g84-sick-pay-post-approval-readback', config }).result.trim()) as Record<string, unknown>
  const monthlyHours = 8 * 31
  const hourlyRate = salaryRate / monthlyHours
  output = {
    database: config.expectedDb,
    period: '2026-05',
    actors: ['QA-MAINT05-HR', 'QA-MAINT05-PAYROLL'],
    actions: ['p5.readSummary', 'p5.createRequest', 'p5.approveRequest', 'p5.readRequests', 'p2.runPayroll', 'p4.readPayslip'],
    scenarios: {
      'G84-20-vs-14': { alias: twentyPerson.alias, requestedDays: 20, beforeAvailable: 14, approvedDays: 20, paidDays: 14, unpaidDays: 6, uiStatus: twenty.status },
      'G84-15-vs-10': { alias: partialPerson.alias, primingApprovedDays: 4, remainingBeforeRequest: 10, requestedDays: 15, paidDays: 10, unpaidDays: 5, uiStatus: fifteen.status },
    },
    writtenRuleOracle: {
      citations: ['docs/requirements.md BR-10a/BR-10b', 'docs/requirements.md §4.6 monthly formula'],
      mayCalendarDays: 31,
      monthlySalaryJod: salaryRate,
      denominatorHours: monthlyHours,
      basicHourlyRateJod: Number(hourlyRate.toFixed(10)),
      paidSickLineExpectedJodExact: Number((14 * 8 * hourlyRate).toFixed(10)),
      sixUnpaidRosteredDaysExpectedWageNotPaidJodExact: Number((6 * 8 * hourlyRate).toFixed(10)),
      explanation: 'BR-10b prices each paid sick day at roster hours × salary/(8 × calendar days) × tier percent; days beyond the available sick entitlement are 0%. The monthly basic uses salary/(8 × calendar days) × basic/rest/holiday hours, so the 6 unpaid rostered days carry no leave-pay hours.',
    },
    p2: { status: run.status, sequence: run.sequence, haltCount: run.halts.length },
    payslips: slips,
    readback,
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

function pageScreenshot(page: Awaited<ReturnType<typeof loginAs>>, fileName: string) {
  return page.getByTestId('p2-run-status').screenshot({
    path: path.join(config.runDir, 'screenshots', fileName),
    animations: 'disabled',
  })
}

const outputPath = path.join(config.runDir, 'data', 'g84-sick-over-entitlement.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 SICK RESULT ${JSON.stringify({ database: config.expectedDb, cases: 2, p2: (output.p2 as Record<string, unknown>).status, output: path.basename(outputPath) })}\n`)
