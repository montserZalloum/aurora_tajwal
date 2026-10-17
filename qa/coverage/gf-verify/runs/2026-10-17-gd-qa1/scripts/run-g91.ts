import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string }
type PersonResult = {
  alias: string
  status: string
  basic: string[]
  leave: string[]
  compensationLines: number
  employeeSs: string[]
  incomeTax: string[]
  payslipNet: string
  settlement: { net: string | null; status: string; instructionCreated: boolean } | null
}

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdv1_gold05_202605_retest') {
  throw new HarnessError('CONFIGURATION', 'G-91 requires the guarded Golden May lane 1 clone.')
}

const runDir = config.runDir
const month = '2026-05'
const payrollActor = 'QA-GOLD05-PAYROLL'
const peopleFile = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peopleFile, 'utf8')) as Person[]
const aliases = ['D01', 'D02', 'D03', 'D04']
const targets = aliases.map((alias) => {
  const person = people.find((candidate) => candidate.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `G-91 alias ${alias} is missing from its source map.`)
  return person
})
const scopeFile = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json')
const scope = (JSON.parse(readFileSync(scopeFile, 'utf8')) as { departmentId?: string }).departmentId
if (!scope) throw new HarnessError('CONFIGURATION', 'G-91 Golden May payroll scope is missing from its source run map.')

const expected = {
  D01: { basic: '483.8709', leave: ['16.1291'], grossEntitlement: '500.0000', employeeSs: '37.5000' },
  D02: { basic: '812.9032', leave: ['27.0968'], grossEntitlement: '840.0000', employeeSs: '63.0000' },
  D03: { basic: '898.0645', leave: ['30.9677', '30.9678'], grossEntitlement: '960.0000', employeeSs: '72.0000' },
  D04: { basic: '430.0000', leave: [], grossEntitlement: '430.0000', employeeSs: '32.2500' },
} as const

mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })

function errorSummary(error: unknown) {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

async function maskIdentity(page: import('playwright-core').Page, person: Person): Promise<void> {
  await page.addStyleTag({ content: `
    [data-testid*="person"] {
      color: transparent !important; -webkit-text-fill-color: transparent !important;
      background: #111827 !important; text-shadow: none !important;
      filter: blur(14px) !important;
    }
    [data-testid*="person"] * {
      color: transparent !important; -webkit-text-fill-color: transparent !important;
      text-shadow: none !important; filter: blur(14px) !important;
    }
    [data-testid="p12-slip-row"] > td:first-child {
      color: transparent !important; background: #111827 !important; text-shadow: none !important;
    }
  ` }).catch(() => undefined)
  for (const value of [person.nameAr, person.jobNumber]) {
    const matching = page.getByText(value, { exact: true })
    for (let index = 0; index < await matching.count(); index += 1) {
      await matching.nth(index).evaluate((element) => {
        const node = element as HTMLElement
        node.style.color = 'transparent'
        node.style.backgroundColor = '#111827'
        node.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
}

function lineAmounts(lines: Array<{ type: string; amount: string }>, pattern: RegExp) {
  return lines.filter((line) => pattern.test(line.type)).map((line) => line.amount).sort()
}

function moneyUnits4(amounts: readonly string[]): bigint {
  return amounts.reduce((sum, amount) => {
    const normalized = amount.replaceAll(',', '').trim()
    const negative = normalized.startsWith('-')
    const [whole = '0', fraction = ''] = normalized.replace(/^-/, '').split('.')
    const units = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4))
    return sum + (negative ? -units : units)
  }, 0n)
}

function formatUnits4(units: bigint): string {
  const sign = units < 0n ? '-' : ''
  const absolute = units < 0n ? -units : units
  return `${sign}${absolute / 10_000n}.${String(absolute % 10_000n).padStart(4, '0')}`
}

function netUnits4(lines: Array<{ lineType: string; amount: string }>): bigint {
  const subtract = new Set(['ss_employee', 'income_tax', 'advance_repayment', 'penalty'])
  const nonCashDisplay = new Set(['ss_employer_display', 'eos_accrual'])
  return lines.reduce((sum, line) => {
    if (nonCashDisplay.has(line.lineType)) return sum
    const amount = moneyUnits4([line.amount])
    return sum + (subtract.has(line.lineType) ? -amount : amount)
  }, 0n)
}

function truncate2(units4: bigint): string {
  const negative = units4 < 0n
  const absolute = negative ? -units4 : units4
  const cents = absolute / 100n
  return `${negative ? '-' : ''}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

let runId: string | null = null
let runSequence: number | null = null
let runStatus = 'not started'
let actionError: ReturnType<typeof errorSummary> | null = null
const browserPeople: PersonResult[] = []

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollActor })
try {
  const page = await loginAs(context, payrollActor, config)
  try {
    await step(page, {
      name: 'G-91 Golden May monthly entitlement and settlement',
      actor: 'Golden May payroll accountant',
      screen: 'P-2 → P-4 → P-12',
      action: 'Recompute the Golden May payment run, inspect the three paid-leave cases and the no-leave control, then freeze and settle them.',
      expected: 'Basic plus paid leave equals each monthly entitlement at 4 dp; leave and version detail remain visible, no compensation line is added, and P-12 truncates each written-rule net once to cents.',
      observed: (result) => result ? `${result.people.length} aliases read; payment sequence ${result.sequence}; P-12 settlements ${result.settled}.` : 'No browser result.',
    }, async () => {
      const run = await p2.runPayroll(page, { month, scope, stage: 'payment' }, { config })
      runId = run.id
      runSequence = run.sequence
      runStatus = run.status.replace(/\s+/g, ' ').trim()
      if (!/مكتمل/.test(run.status) || run.halts.length) {
        throw new ProductError('VISIBLE_ERROR', 'The Golden May payment run did not complete without blockers.')
      }
      await page.screenshot({ path: path.join(runDir, 'screenshots', 'g91-p2-payment-run.png'), animations: 'disabled', fullPage: true })
      await p2.freezeRun(page, { runId: run.id, sequence: run.sequence, reason: 'G-91 QA settlement verification.' }, { config })

      for (const person of targets) {
        const slip = await p4.readPayslip(page, { person: person.jobNumber, month }, { config })
        const result: PersonResult = {
          alias: person.alias,
          status: slip.status,
          basic: lineAmounts(slip.lines, /الأجر الأساسي/),
          leave: lineAmounts(slip.lines, /أجر إجازة/),
          compensationLines: slip.lines.filter((line) => /تعويض|compensation/i.test(line.type)).length,
          employeeSs: lineAmounts(slip.lines, /الضمان الاجتماعي\s*—\s*حصة العامل/),
          incomeTax: lineAmounts(slip.lines, /ضريبة الدخل/),
          payslipNet: slip.net.match(/(-?[\d,]+\.\d{4})\s*$/)?.[1]?.replaceAll(',', '') ?? '',
          settlement: null,
        }
        await maskIdentity(page, person)
        await page.screenshot({
          path: path.join(runDir, 'screenshots', `g91-p4-${person.alias.toLowerCase()}.png`), animations: 'disabled', fullPage: true,
          mask: [page.locator('[data-testid*="person"]'), page.locator('main input'), page.locator('main select'), page.getByText(person.nameAr, { exact: true }), page.getByText(person.jobNumber, { exact: true })],
          maskColor: '#111827',
        })

        const settled = await p12.settlePerson(page, { person: person.jobNumber, month }, { config })
        result.settlement = {
          net: settled.assembly.net,
          status: settled.settlement.settlementStatus,
          instructionCreated: settled.settlement.paymentInstructionCreated,
        }
        await maskIdentity(page, person)
        await page.screenshot({
          path: path.join(runDir, 'screenshots', `g91-p12-${person.alias.toLowerCase()}.png`), animations: 'disabled', fullPage: true,
          mask: [page.locator('[data-testid*="person"]'), page.locator('main input'), page.locator('main select'), page.locator('[data-testid="p12-slip-row"] > td:first-child'), page.getByText(person.nameAr, { exact: true }), page.getByText(person.jobNumber, { exact: true })],
          maskColor: '#111827',
        })
        browserPeople.push(result)
      }
      return { sequence: run.sequence, people: browserPeople, settled: browserPeople.length }
    }, config, { evidence: 'full', evidenceKey: 'g91-golden-may-money-path' })
  } catch (error) {
    actionError = errorSummary(error)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const targetValues = targets.map((person) => `('${person.alias}','${person.jobNumber.replaceAll("'", "''")}')`).join(',')
const runFilter = runId ? `r.id = '${runId.replaceAll("'", "''")}'` : `ap.department_id = '${scope.replaceAll("'", "''")}' AND ap.year_month = '${month}'`
const sql = `
  WITH target_people(alias, job_number) AS (VALUES ${targetValues}),
  selected_run AS (
    SELECT r.id, r.sequence, r.status, r.version_kind
      FROM payroll_run r JOIN accounting_period ap ON ap.id = r.accounting_period_id
     WHERE ${runFilter}
     ORDER BY r.sequence DESC LIMIT 1
  ), person_lines AS (
    SELECT tp.alias, pl.line_type::text AS line_type, pl.amount::numeric(18,4)::text AS amount, pl.payable
      FROM selected_run sr JOIN payslip ps ON ps.payroll_run_id = sr.id
      JOIN person p ON p.id = ps.person_id JOIN target_people tp ON tp.job_number = p.master_job_number
      JOIN payslip_line pl ON pl.payslip_id = ps.id
  ), settlement_rows AS (
    SELECT tp.alias, s.status, s.net::text AS net, s.net_payable::text AS net_payable
      FROM target_people tp JOIN person p ON p.master_job_number = tp.job_number
      LEFT JOIN settlement s ON s.person_id = p.id AND s.period_ref = '${month}'
  )
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT json_build_object('sequence', sequence, 'status', status, 'version', version_kind) FROM selected_run),
    'people', COALESCE((SELECT json_agg(json_build_object(
      'alias', tp.alias,
      'lines', COALESCE((SELECT json_agg(json_build_object('lineType', pl.line_type, 'amount', pl.amount, 'payable', pl.payable) ORDER BY pl.line_type, pl.amount)
                          FROM person_lines pl WHERE pl.alias = tp.alias), '[]'::json),
      'settlement', (SELECT json_build_object('status', sr.status, 'net', sr.net, 'netPayable', sr.net_payable)
                       FROM settlement_rows sr WHERE sr.alias = tp.alias)
    ) ORDER BY tp.alias) FROM target_people tp), '[]'::json)
  )::text
`
const readback = readonlyQuery(sql, { name: 'g91-golden-may-payslip-and-settlement-readback', config })
const persisted = JSON.parse(readback.result.trim()) as {
  database: string
  run: { sequence: number; status: string; version: string } | null
  people: Array<{ alias: string; lines: Array<{ lineType: string; amount: string; payable: boolean }>; settlement: { status: string; net: string; netPayable: string } | null }>
}

const actualVsExpected = aliases.map((alias) => {
  const expectedRow = expected[alias as keyof typeof expected]
  const browserRow = browserPeople.find((person) => person.alias === alias)
  const dbRow = persisted.people.find((person) => person.alias === alias)
  const basic = dbRow?.lines.find((line) => line.lineType === 'basic')?.amount ?? null
  const leave = dbRow?.lines.filter((line) => line.lineType === 'leave_pay').map((line) => line.amount) ?? []
  const compensationLines = dbRow?.lines.filter((line) => /compensation/i.test(line.lineType)).length ?? null
  const ss = dbRow?.lines.find((line) => line.lineType === 'ss_employee')?.amount ?? null
  const grossEntitlement = basic && leave.length ? formatUnits4(moneyUnits4([basic, ...leave])) : basic
  const expectedNetUnits = netUnits4(dbRow?.lines ?? [])
  const expectedNet4 = formatUnits4(expectedNetUnits)
  const expectedPayable = truncate2(expectedNetUnits)
  return {
    alias,
    expected: { basic: expectedRow.basic, leave: expectedRow.leave, grossEntitlement: expectedRow.grossEntitlement, employeeSs: expectedRow.employeeSs, settlementNet: `TRUNC(${expectedNet4}, 2) = ${expectedPayable}`, compensationLines: 0 },
    actual: {
      browser: browserRow ? { basic: browserRow.basic, leave: browserRow.leave, payslipNet: browserRow.payslipNet, settlement: browserRow.settlement } : null,
      database: { basic, leave, grossEntitlement, employeeSs: ss, settlementNet: dbRow?.settlement?.netPayable ?? null, compensationLines },
      browserStatus: browserRow?.status ?? null,
      settlementStatus: browserRow?.settlement?.status ?? dbRow?.settlement?.status ?? null,
    },
    matches: basic === expectedRow.basic
      && JSON.stringify(leave) === JSON.stringify(expectedRow.leave)
      && browserRow?.basic.includes(expectedRow.basic)
      && JSON.stringify(browserRow?.leave) === JSON.stringify(expectedRow.leave)
      && browserRow?.payslipNet === expectedNet4
      && browserRow?.settlement?.net === expectedNet4
      && browserRow?.settlement?.status === 'settled'
      && browserRow.settlement.instructionCreated
      && grossEntitlement === expectedRow.grossEntitlement
      && compensationLines === 0
      && ss === expectedRow.employeeSs
      && dbRow?.settlement?.net === expectedNet4
      && dbRow?.settlement?.netPayable === expectedPayable,
  }
})

const output = {
  gap: 'G-91',
  database: config.expectedDb,
  actors: { p2p4p12: 'Golden May payroll accountant' },
  month,
  run: { attempted: runId !== null, sequence: runSequence, status: runStatus, persisted: persisted.run },
  independentOracle: {
    source: ['PRD-INV-5', 'PRD-INV-6', 'BR-10b', 'PD-364', 'PD-747', 'Golden May Delta 1 control'],
    monthlyEntitlements: { D01: '500.0000', D02: '840.0000', D03: '960.0000', D04: '430.0000' },
    settlement: 'P-12 payable is independently checked as TRUNC(sum of payable four-decimal P-4 lines, 2) under PRD-INV-6; employee SS and other payable lines remain in the ledger.',
    note: 'The 500/840/960 figures are gross monthly entitlements, not net settlement amounts. The D01 expected net is 462.5000 from 500.0000 less 37.5000 employee SS, then 462.50 after truncation.',
  },
  browser: browserPeople,
  actualVsExpected,
  sqlEvidence: path.relative(runDir, readback.path).split(path.sep).join('/'),
  actionError,
  verdict: actionError ? 'BLOCKED' : actualVsExpected.every((row) => row.matches) ? 'VERIFIED' : 'FAILED',
  classification: actionError ? actionError.class : actualVsExpected.every((row) => row.matches) ? null : 'product',
}
writeFileSync(path.join(runDir, 'data', 'g91-golden-may.json'), `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })

const tracePath = path.join(runDir, 'traces', 'g91-golden-may-money-path.zip')
const identifiers = targets.flatMap((person) => [person.nameAr, person.jobNumber, person.personId])
if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, { identifiers })
process.stdout.write(JSON.stringify({ gap: 'G-91', runSequence, runStatus, caseCount: actualVsExpected.length, verifiedRows: actualVsExpected.filter((row) => row.matches).length, actionError, verdict: output.verdict }) + '\n')
