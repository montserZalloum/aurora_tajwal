import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_sickpay') throw new HarnessError('CONFIGURATION', 'G-84 payslip read-back requires the lane-owned Maint computed clone.')
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const aliases = ['N09', 'N10'].map((alias) => {
  const person = people.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Maint May alias ${alias} is missing.`)
  return person
})
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = aliases.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text)`).join(',')
const sql = `
WITH people(alias,person_id) AS (VALUES ${values}),
requests AS (
  SELECT p.alias, lr.from_date, lr.to_date, lr.employment_contract_id,
    (lr.from_date + lr.entitlement_days_taken::int - 1) AS paid_through,
    lr.days::text AS days, lr.entitlement_days_taken::text AS paid_days,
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
),
latest_slips AS (
  SELECT DISTINCT ON (p.alias, s.employment_contract_id)
    p.alias, s.id AS payslip_id, s.net::text AS net, s.status AS payslip_status,
    trim(s.period_ref::text) AS period_ref, r.sequence AS run_sequence, r.status AS run_status
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id
  JOIN people p ON p.person_id=s.person_id
  WHERE trim(s.period_ref::text)='2026-05' AND r.version_kind='audit'
  ORDER BY p.alias,s.employment_contract_id,r.sequence DESC,s.id DESC
),
pay_lines AS (
  SELECT sl.alias, pl.line_type, pl.quantity::text AS quantity, pl.quantity_seconds::text AS quantity_seconds,
    pl.unit_rate::text AS unit_rate,
    pl.exact_amount::text AS exact_amount, pl.amount::text AS amount, pl.unpaid_days::text AS unpaid_days,
    pl.description_ar
  FROM latest_slips sl JOIN payslip_line pl ON pl.payslip_id=sl.payslip_id
),
request_rostered AS (
  SELECT r.alias,r.from_date,r.to_date,r.paid_through,r.days,r.paid_days,r.unpaid_days,
    r.status, d.date, COALESCE(d.roster_seconds,0)::int AS roster_seconds
  FROM requests r CROSS JOIN LATERAL rostering_day(ARRAY[r.employment_contract_id]::text[],r.from_date,r.to_date) d
),
request_roster_totals AS (
  SELECT alias,from_date,to_date,days,paid_days,unpaid_days,status,
    COALESCE(sum(roster_seconds) FILTER (WHERE date <= paid_through),0)::int AS paid_roster_seconds,
    COALESCE(sum(roster_seconds) FILTER (WHERE date > paid_through),0)::int AS unpaid_roster_seconds,
    count(*) FILTER (WHERE roster_seconds > 0 AND date <= paid_through)::int AS paid_roster_days,
    count(*) FILTER (WHERE roster_seconds > 0 AND date > paid_through)::int AS unpaid_roster_days
  FROM request_rostered GROUP BY alias,from_date,to_date,days,paid_days,unpaid_days,status
)
SELECT json_build_object(
  'requests', COALESCE((SELECT json_agg(json_build_object('alias',alias,'days',days,'paidDays',paid_days,
    'unpaidDays',unpaid_days,'status',status,'zeroPercentTailDays',zero_percent_tail_days,
    'unpaidReasonAr',unpaid_reason_ar) ORDER BY alias,days) FROM requests), '[]'::json),
  'balances', COALESCE((SELECT json_agg(json_build_object('alias',alias,'asOf',as_of,'openingDays',opening_days,
    'accrued',accrued,'taken',taken,'unpaidDays',unpaid_days,'available',available) ORDER BY alias) FROM balances), '[]'::json),
  'payslips', COALESCE((SELECT json_agg(json_build_object('alias',alias,'net',net,'status',payslip_status,
    'period',period_ref,'runSequence',run_sequence,'runStatus',run_status) ORDER BY alias) FROM latest_slips), '[]'::json),
  'payLines', COALESCE((SELECT json_agg(json_build_object('alias',alias,'lineType',line_type,'quantity',quantity,
    'quantitySeconds',quantity_seconds,'unitRate',unit_rate,'exactAmount',exact_amount,'amount',amount,'unpaidDays',unpaid_days,
    'descriptionAr',description_ar) ORDER BY alias,line_type) FROM pay_lines), '[]'::json),
  'requestRoster', COALESCE((SELECT json_agg(json_build_object('alias',alias,'from',from_date::text,'to',to_date::text,
    'requestedDays',days,'entitlementDaysPaid',paid_days,'unpaidDays',unpaid_days,'status',status,
    'paidRosterHours',paid_roster_seconds::numeric/3600,'unpaidRosterHours',unpaid_roster_seconds::numeric/3600,
    'paidRosterDays',paid_roster_days,'unpaidRosterDays',unpaid_roster_days) ORDER BY alias,from_date)
    FROM request_roster_totals), '[]'::json)
)::text
`

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
const slips: Array<Record<string, unknown>> = []
try {
  const payroll = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  for (const person of aliases) {
    const slip = await p4.readPayslip(payroll, { person: person.jobNumber, month: '2026-05' }, { config }) as {
      status: string; net: string; lines: Array<{ type: string; quantity: string | null; rate: string | null; amount: string; text: string }>
    }
    const relevant = slip.lines.filter((line) => /basic|leave|sick|مرض|إجازة/i.test(`${line.type} ${line.text}`))
      .map(({ type, quantity, rate, amount, text }) => ({ type, quantity, rate, amount, description: text }))
    slips.push({ alias: person.alias, status: slip.status, net: slip.net, lines: relevant })
    if (person.alias === 'N09') {
      const sickLine = payroll.locator('[data-testid="p4-row"]').filter({ hasText: /مرض|إجازة مرضية/ }).first()
      if (await sickLine.count()) await sickLine.screenshot({
        path: path.join(config.runDir, 'screenshots', 'g84-p4-sick-pay-line.png'),
        animations: 'disabled',
      })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readback = JSON.parse(readonlyQuery(sql, { name: 'g84-sick-pay-post-approval-readback', config }).result.trim()) as Record<string, unknown>
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data', `g84-preflight-${config.expectedDb}.json`), 'utf8')) as {
  people: Array<{ alias: string; primaryPayRate: string | null }>
}
const salaries = new Map(preflight.people.map((row) => [row.alias, Number(row.primaryPayRate)]))
const salary = salaries.get('N09')
if (!Number.isFinite(salary) || Number(salary) <= 0) throw new HarnessError('CONFIGURATION', 'The written-rule salary oracle is unavailable.')
const hourly = Number(salary) / (8 * 31)
const requestRoster = (readback.requestRoster as Array<Record<string, unknown>>).map((row) => {
  const rate = salaries.get(String(row.alias))
  if (!Number.isFinite(rate) || Number(rate) <= 0) throw new HarnessError('CONFIGURATION', 'A sick-request salary rate is unavailable for the written-rule oracle.')
  const hourlyRate = Number(rate) / (8 * 31)
  const paidHours = Number(row.paidRosterHours)
  const unpaidHours = Number(row.unpaidRosterHours)
  return {
    ...row,
    writtenRulePaidLeaveExpectedJod: Number((paidHours * hourlyRate).toFixed(10)),
    writtenRuleUnpaidRosterWageNotPaidJod: Number((unpaidHours * hourlyRate).toFixed(10)),
  }
})
const output = {
  database: config.expectedDb,
  period: '2026-05',
  actors: ['QA-MAINT05-HR', 'QA-MAINT05-PAYROLL'],
  actions: ['p5.readSummary', 'p5.createRequest', 'p5.approveRequest', 'p5.readRequests', 'p2.runPayroll', 'p4.readPayslip'],
  expectedFromWrittenRules: {
    source: 'docs/requirements.md BR-10b and §4.6',
    calendarDays: 31,
    monthlySalaryJod: salary,
    basicHourlyRateJod: Number(hourly.toFixed(10)),
    sickEntitlementDays: 14,
    pricingBasis: 'Roster hours in the calendar window at each day tier (BR-10b).',
    sixUnpaidN09RosterHours: 48,
    n09ExpectedPaidLeaveLineJodExact: Number((96 * hourly).toFixed(10)),
    n09ExpectedUnpaidRosterWageNotPaidJodExact: Number((48 * hourly).toFixed(10)),
  },
  requestRosterOracle: requestRoster,
  p4: slips,
  sqlReadback: readback,
}
const outputPath = path.join(config.runDir, 'data', 'g84-sick-pay-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 PAYSLIP READBACK ${JSON.stringify({ database: config.expectedDb, aliases: aliases.map(({ alias }) => alias), lineGroups: slips.length, output: path.basename(outputPath) })}\n`)
