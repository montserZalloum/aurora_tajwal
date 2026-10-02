import { closeContext, createContext, HarnessError, launchBrowser, loadConfig, loginAs, ProductError, readonlyQuery } from '@tajwal/e2e'
import { e3, p2, p4, p10, r7, t4 } from '@tajwal/e2e/actions'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2elib_replay' || config.apiPort !== 3820 || config.appPort !== 4993) {
  throw new Error('Replay configuration must target tajwal_qa_e2elib_replay on API 3820 / app 4993.')
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payroll = await loginAs(payrollContext, 'U-104', config)
const hr = await loginAs(hrContext, 'U-133', config)
const results: Record<string, Record<string, unknown>> = {}
let c1AllowanceId = ''

const privateConfig = { ...config, runDir: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1/l2a-e2elib' }
const peopleSql = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
)
SELECT json_object_agg(alias,json_build_object('id',person.id,'job',person.master_job_number))::text
FROM people JOIN person ON person.id=people.person_id
WHERE alias IN ('A2','B2','B4','C1','C4','C7')`
const privatePeopleRead = readonlyQuery(peopleSql, { config: privateConfig, name: 'l2a-private-person-key-map' })
const people = JSON.parse(privatePeopleRead.result) as Record<string, { id: string; job: string }>
assert(people.A2?.id && people.A2?.job && people.B2?.id && people.B2?.job && people.C1?.id && people.C1?.job && people.C4?.id && people.C4?.job && people.C7?.id && people.C7?.job && people.B4?.id && people.B4?.job, 'Private business-key mapping is incomplete.')

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
function values(record: Record<string, string>): string[] { return Object.values(record) }
function findContractId(contracts: Array<Record<string, string>>, rate: string, startsOn: string): string {
  const displayDate = startsOn.split('-').reverse().join('/')
  const row = contracts.find((contract) => contract.id && values(contract).some((value) => value.replaceAll(',', '').includes(rate)) && values(contract).some((value) => value.includes(displayDate)))
  assert(row?.id, `E-3 contract read did not expose one row for rate ${rate} starting ${displayDate}.`)
  return row.id
}
function amountRows(slip: Awaited<ReturnType<typeof p4.readPayslip>>) {
  return slip.lines.map((line) => ({ text: line.text, amount: line.amount }))
}
function lineAmounts(slip: Awaited<ReturnType<typeof p4.readPayslip>>, token: string): string[] {
  return slip.lines.filter((line) => line.text.includes(token) || line.type.includes(token)).map((line) => line.amount)
}
function containsAll(actual: string[], expected: string[]): boolean { return expected.every((value) => actual.includes(value)) }
function allowanceId(result: Awaited<ReturnType<typeof e3.addAllowance>>): string {
  const body = result.json as { id?: string; allowance?: { id?: string } }
  return body.allowance?.id ?? body.id ?? ''
}
function failureClass(error: unknown): string {
  if (error instanceof HarnessError) return 'harness'
  if (error instanceof ProductError) return 'product'
  const kind = (error as { kind?: string })?.kind
  if (kind === 'SELECTOR_NOT_FOUND' || kind === 'SELECTOR_AMBIGUOUS' || kind === 'TIMEOUT' || kind === 'NAVIGATION' || kind === 'CONFIGURATION' || kind === 'AUTOMATION') return 'harness'
  if (kind === 'API_NON_2XX' || kind === 'VISIBLE_ERROR' || kind === 'UI_FEEDBACK_MISMATCH') return 'product'
  return error instanceof Error && /differs|do not|does not show|does not match|must appear|must be/i.test(error.message) ? 'product' : 'harness'
}
function fail(name: string, error: unknown) {
  const cause = (error as { cause?: unknown })?.cause
  const productError = error instanceof ProductError ? error : undefined
  const waitingFor = cause instanceof Error ? cause.message.split('\n').find((line) => line.includes('waiting for'))?.trim() : undefined
  results[name] = {
    verdict: 'FAIL',
    class: failureClass(error),
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error && error.name === 'HarnessError' ? { kind: (error as HarnessError).kind } : {}),
    ...(cause instanceof Error ? { harnessDetail: cause.message.split('\n')[0] } : {}),
    ...(waitingFor ? { harnessTarget: waitingFor } : {}),
    ...(productError?.status ? { httpStatus: productError.status } : {}),
    ...(productError?.payload ? { response: productError.payload } : {}),
  }
}
async function runStages(scope: string) {
  const stages: Array<'audit' | 'post_audit' | 'payment'> = ['audit', 'post_audit', 'payment']
  const runs: Array<{ stage: string; sequence: unknown; status: string }> = []
  for (const stage of stages) {
    const run = await p2.runPayroll(payroll, { month: '2026-08', scope, stage }, { config })
    runs.push({ stage, sequence: run.sequence, status: run.status })
    assert(run.status.includes('مكتمل'), `P-2 ${stage} did not complete.`)
  }
  return runs
}
function aliasReadSql(aliases: string[]) {
  const list = aliases.map((alias) => `'${alias}'`).join(',')
  return `WITH alias_src AS (
    SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
    FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
    JOIN department d ON d.id=ap.department_id
    WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
  ), people AS (
    SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
  ), latest AS (
    SELECT id, department_id, sequence FROM (
      SELECT r.id, ap.department_id, r.sequence, row_number() OVER(PARTITION BY ap.department_id ORDER BY r.sequence DESC) rn
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND r.status='completed'
    ) q WHERE rn=1
  ), observed AS (
    SELECT p.alias, d.code department, l.sequence, ec.pay_rate::text rate,
      ec.effective_from::text contract_from, coalesce(ec.effective_to::text,'open') contract_to,
      s.is_person_primary, s.gross::text gross, s.deductions::text deductions, s.net::text net,
      coalesce(lines.items,'[]'::json) lines,
      coalesce(allowance_windows.items,'[]'::json) allowance_windows,
      st.net::text settlement_net, st.net_payable::text settlement_payable,
      pi.amount::text instruction_amount, pi.status instruction_status, pi.channel,
      coalesce(pf.status,'no_file') file_status
    FROM people p JOIN payslip s ON s.person_id=p.person_id
    JOIN payroll_run r ON r.id=s.payroll_run_id JOIN latest l ON l.id=r.id
    JOIN accounting_period ap ON ap.id=r.accounting_period_id
    JOIN department d ON d.id=ap.department_id JOIN employment_contract ec ON ec.id=s.employment_contract_id
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('type',line_type::text,'amount',amount::text) ORDER BY sequence) items
      FROM payslip_line WHERE payslip_id=s.id
    ) lines ON true
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('amount',ca.amount::text,'scope',ca.scope,'valid_from',ca.valid_from::text,'valid_to',coalesce(ca.valid_to::text,'open'),'contract_from',aec.effective_from::text) ORDER BY ca.valid_from) items
      FROM contract_allowance ca JOIN employment_contract aec ON aec.id=ca.employment_contract_id
      WHERE aec.person_id=p.person_id
    ) allowance_windows ON true
    LEFT JOIN settlement st ON st.person_id=s.person_id AND st.period_ref='2026-08' AND st.status<>'superseded'
    LEFT JOIN LATERAL (
      SELECT amount,status,channel,payment_file_id FROM payment_instruction WHERE settlement_id=st.id LIMIT 1
    ) pi ON true
    LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
    WHERE p.alias IN (${list}) AND ap.year_month='2026-08' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
  ) SELECT coalesce(json_agg(observed ORDER BY alias,contract_from),'[]'::json)::text FROM observed`
}
async function outcome(name: string, aliases: string[]) {
  const read = readonlyQuery(aliasReadSql(aliases), { config, name: `${name}-outcome` })
  return { rows: JSON.parse(read.result) as Array<Record<string, unknown>>, evidence: read.path }
}
async function readTwoSlipPair(alias: string, prefix: string) {
  const sibling = await p4.readPayslip(payroll, { person: people[alias]!.job, month: '2026-08', slip: 'sibling' }, { config, evidence: 'shot', evidenceKey: `${prefix}-p4-sibling` })
  const primary = await p4.readPayslip(payroll, { person: people[alias]!.job, month: '2026-08', slip: 'primary' }, { config, evidence: 'shot', evidenceKey: `${prefix}-p4-primary` })
  return { sibling, primary }
}
function moneyLineAmounts(rows: Array<Record<string, unknown>>) {
  return rows.flatMap((row) => (row.lines as Array<{ type: string; amount: string }> | null) ?? []).map((line) => line.amount)
}
function contractAttendanceCount(rows: unknown[], contractId: string): number {
  const strip = rows.find((row) => (row as { employment_contract_id?: string }).employment_contract_id === contractId) as { cells?: Array<{ attendance_record_id?: string | null }> } | undefined
  return strip?.cells?.filter((cell) => cell.attendance_record_id != null).length ?? 0
}

const departments = readonlyQuery("SELECT json_object_agg(code,name_ar)::text FROM department WHERE code IN ('CEM-D02','CEM-D03','CEM-D04')", { config, name: 'setup-department-scopes' })
const departmentNames = JSON.parse(departments.result) as Record<string, string>

try {
  try {
    const runs = await runStages(departmentNames['CEM-D04']!)
    const pair = await readTwoSlipPair('A2', 'case-a2')
    const predBasic = lineAmounts(pair.sibling, 'الأجر الأساسي')
    const primaryBasic = lineAmounts(pair.primary, 'الأجر الأساسي')
    const primarySs = lineAmounts(pair.primary, 'الضمان الاجتماعي — حصة العامل')
    assert(containsAll(predBasic, ['191.1411']), 'A2 predecessor P-4 basic amount differs from 191.1411.')
    assert(containsAll(primaryBasic, ['247.9838']), 'A2 successor P-4 basic amount differs from 247.9838.')
    assert(containsAll(primarySs, ['30.8014']) && lineAmounts(pair.sibling, 'الضمان الاجتماعي — حصة العامل').length === 0, 'A2 employee SS must appear once on the primary slip.')
    assert(pair.primary.net.includes('408.3235'), 'A2 combined P-4 net differs from 408.3235.')
    const voided = await p10.voidFile(payroll, { scope: '2026-08', channel: 'cash', reason: 'تعليق صرف — موقف' }, { config, evidence: 'shot', evidenceKey: 'case-a2-p10-void-stale' })
    const p10Read = await p10.readInstructions(payroll, { scope: '2026-08', channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'case-a2-p10-instruction' })
    assert(JSON.stringify(p10Read.rows).includes('408.32'), 'A2 P-10 cash instructions do not show 408.32.')
    const sql = await outcome('case-a2', ['A2'])
    const a2rows = sql.rows.filter((row) => row.alias === 'A2')
    assert(a2rows.length === 2 && containsAll(moneyLineAmounts(a2rows), ['191.1411', '247.9838', '30.8014']), 'A2 SQL read-back does not match split basic and single SS amounts.')
    assert(a2rows.every((row) => row.settlement_net === '408.3235' && row.settlement_payable === '408.32' && row.instruction_amount === '408.32'), 'A2 SQL settlement/P-10 amounts do not match 408.3235 / 408.32.')
    results.A2 = { verdict: 'PASS', expected: { basic: ['191.1411', '247.9838'], employeeSsOnce: '30.8014', net: '408.3235', p10: '408.32' }, observed: { p4Basic: [...predBasic, ...primaryBasic], p4Ss: primarySs, p4Net: pair.primary.net, p10CashHasAmount: true, voidStatus: voided.status, sqlRows: a2rows.length }, runs, sql: sql.evidence }
  } catch (error) { fail('A2', error) }

  try {
    const before = await e3.readContracts(hr, { person: people.B2!.job, personId: people.B2!.id, asOf: '2026-08-15' }, { config })
    const oldId = findContractId(before.contracts, '390', '2016-02-01')
    await e3.amendContract(hr, { person: people.B2!.job, personId: people.B2!.id, contract: oldId, newRate: '450', effectiveFrom: '2026-08-16', memoDate: '2026-08-16', asOf: '2026-08-15', reason: 'QP-1 replay: August rate amendment' }, { config })
    const predecessorWindow = await e3.readContracts(hr, { person: people.B2!.job, personId: people.B2!.id, asOf: '2026-08-15' }, { config, evidence: 'shot', evidenceKey: 'case-b2-e3-predecessor-window' })
    const successorWindow = await e3.readContracts(hr, { person: people.B2!.job, personId: people.B2!.id, asOf: '2026-08-16' }, { config, evidence: 'shot', evidenceKey: 'case-b2-e3-successor-window' })
    assert(predecessorWindow.contracts.length === 1 && successorWindow.contracts.length === 1, 'B2 E-3 did not expose one contract at each as-of boundary.')
    const t4Read = await t4.readEmployeeMonth(payroll, { alias: people.B2!.job, month: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'case-b2-t4-split' })
    const r7Read = await r7.readMatloub(payroll, { person: people.B2!.job, month: '2026-08' }, { config })
    const expectedCounts = { predecessor: 13, successor: 12 }
    const predecessorId = findContractId(predecessorWindow.contracts, '390', '2016-02-01')
    const successorId = findContractId(successorWindow.contracts, '450', '2026-08-16')
    const byContract = { predecessor: contractAttendanceCount(t4Read.rows, predecessorId), successor: contractAttendanceCount(t4Read.rows, successorId) }
    assert(byContract.predecessor === expectedCounts.predecessor && byContract.successor === expectedCounts.successor, `B2 T-4 split differs: ${JSON.stringify(byContract)}.`)
    const required = r7Read.contracts.map((row) => Number(row.requiredHours))
    assert(required.length === 2 && required.every((hours) => hours === 104), `B2 R-7 required hours differ: ${JSON.stringify(required)}.`)
    const runs = await runStages(departmentNames['CEM-D03']!)
    const pair = await readTwoSlipPair('B2', 'case-b2')
    const predBasic = lineAmounts(pair.sibling, 'الأجر الأساسي')
    const primaryBasic = lineAmounts(pair.primary, 'الأجر الأساسي')
    const primarySs = lineAmounts(pair.primary, 'الضمان الاجتماعي — حصة العامل')
    assert(containsAll(predBasic, ['187.9233']) && containsAll(primaryBasic, ['215.0550']), 'B2 P-4 split basic amounts differ from 187.9233 / 215.0550.')
    assert(containsAll(primarySs, ['26.8608']) && lineAmounts(pair.sibling, 'الضمان الاجتماعي — حصة العامل').length === 0, 'B2 employee SS must appear once on the primary slip.')
    assert(pair.primary.net.includes('376.1175'), 'B2 combined P-4 net differs from 376.1175.')
    const b4 = await p4.readPayslip(payroll, { person: people.B4!.job, month: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'case-b2-b4-known-limit-p4' })
    assert(b4.net.includes('464.4598') && !JSON.stringify(amountRows(b4)).includes('30.0000'), 'B4 P-4 known-limit read differs from no allowance / net 464.4598.')
    const instructions = await p10.readInstructions(payroll, { scope: '2026-08', channel: 'exchange' }, { config, evidence: 'shot', evidenceKey: 'case-b2-p10-instruction' })
    assert(JSON.stringify(instructions.rows).includes('376.11'), 'B2 P-10 exchange instructions do not show 376.11.')
    const sql = await outcome('case-b2', ['B2'])
    const b2rows = sql.rows.filter((row) => row.alias === 'B2')
    assert(b2rows.length === 2 && containsAll(moneyLineAmounts(b2rows), ['187.9233', '215.0550', '26.8608']), 'B2 SQL split amounts do not match P-4.')
    assert(b2rows.every((row) => row.settlement_net === '376.1175' && row.settlement_payable === '376.11' && row.instruction_amount === '376.11'), 'B2 settlement/P-10 SQL differs from 376.1175 / 376.11.')
    results.B2 = { verdict: 'PASS', expected: { t4Split: '13 / 12', r7Required: '104 + 104', basic: ['187.9233', '215.0550'], employeeSsOnce: '26.8608', net: '376.1175', p10: '376.11' }, observed: { t4Rows: byContract, r7Required: required, p4Basic: [...predBasic, ...primaryBasic], p4Ss: primarySs, p4Net: pair.primary.net, p10ExchangeHasAmount: true, b4KnownLimit: { net: b4.net, noAllowanceLine: true } }, runs, sql: sql.evidence }
  } catch (error) { fail('B2', error) }

  try {
    const added: Record<string, string> = {}
    for (const alias of ['C7', 'C4', 'C1']) {
      const contracts = await e3.readContracts(hr, { person: people[alias]!.job, personId: people[alias]!.id, asOf: '2026-08-15' }, { config })
      const rate = alias === 'C4' ? '260' : '357.76'
      const start = alias === 'C7' ? '2015-07-01' : alias === 'C4' ? '2023-03-01' : '2022-04-01'
      const contract = findContractId(contracts.contracts, rate, start)
      const result = await e3.addAllowance(hr, { person: people[alias]!.job, personId: people[alias]!.id, contract, scope: 'personal', amount: '30', validFrom: '2026-08-01', reason: `QP-1 replay: recurring personal allowance ${alias}`, note: 'Part 1 action reuse replay' }, { config })
      added[alias] = allowanceId(result)
      assert(added[alias], `${alias} E-3 add allowance did not return its new row key.`)
      if (alias === 'C1') c1AllowanceId = added[alias]!
    }
    const runs = await runStages(departmentNames['CEM-D02']!)
    const p4Reads: Record<string, string[]> = {}
    for (const alias of ['C7', 'C4', 'C1']) {
      const slip = await p4.readPayslip(payroll, { person: people[alias]!.job, month: '2026-08', slip: 'primary' }, { config, evidence: 'shot', evidenceKey: `case-c3-${alias.toLowerCase()}-p4-allowance` })
      p4Reads[alias] = lineAmounts(slip, 'بدل شخصي')
      assert(p4Reads[alias]!.filter((amount) => amount === '30.0000').length === 1, `${alias} P-4 does not show personal allowance 30.0000 once.`)
    }
    const sql = await outcome('case-c3-allowance-setup', ['C7', 'C4', 'C1'])
    for (const alias of ['C7', 'C4', 'C1']) {
      const rows = sql.rows.filter((row) => row.alias === alias)
      assert(rows.some((row) => moneyLineAmounts([row]).includes('30.0000')), `${alias} SQL allowance line does not include 30.0000.`)
    }
    results.C3 = { verdict: 'PASS', expected: { C7: '30.0000 once', C4: '30.0000 once', C1: '30.0000 once' }, observed: p4Reads, runs, sql: sql.evidence }
  } catch (error) { fail('C3', error) }

  try {
    const before = await e3.readContracts(hr, { person: people.C7!.job, personId: people.C7!.id, asOf: '2026-08-15' }, { config })
    const oldId = findContractId(before.contracts, '357.76', '2015-07-01')
    await e3.amendContract(hr, { person: people.C7!.job, personId: people.C7!.id, contract: oldId, newRate: '357.76', effectiveFrom: '2026-08-16', memoDate: '2026-08-16', asOf: '2026-08-15', reason: 'QP-1 replay: same-rate mid-month contract boundary' }, { config })
    const predecessorWindow = await e3.readContracts(hr, { person: people.C7!.job, personId: people.C7!.id, asOf: '2026-08-15' }, { config, evidence: 'shot', evidenceKey: 'case-c7-e3-predecessor-window' })
    const successorWindow = await e3.readContracts(hr, { person: people.C7!.job, personId: people.C7!.id, asOf: '2026-08-16' }, { config, evidence: 'shot', evidenceKey: 'case-c7-e3-successor-window' })
    assert(predecessorWindow.contracts.length === 1 && successorWindow.contracts.length === 1, 'C7 E-3 did not expose one contract at each as-of boundary.')
    const runs = await runStages(departmentNames['CEM-D02']!)
    const pair = await readTwoSlipPair('C7', 'case-c7')
    const beforeAllowance = lineAmounts(pair.sibling, 'بدل شخصي')
    const afterAllowance = lineAmounts(pair.primary, 'بدل شخصي')
    assert(containsAll(beforeAllowance, ['14.5161']) && containsAll(afterAllowance, ['15.4838']), 'C7 P-4 allowance split differs from 14.5161 / 15.4838.')
    const sql = await outcome('case-c7-contract-boundary', ['C7'])
    const rows = sql.rows.filter((row) => row.alias === 'C7')
    assert(rows.some((row) => row.contract_from === '2015-07-01' && row.contract_to === '2026-08-16' && Number(row.rate) === 357.76), 'C7 SQL predecessor contract window differs from [08-01, 08-16).')
    assert(rows.some((row) => row.contract_from === '2026-08-16' && row.contract_to === 'open' && Number(row.rate) === 357.76), 'C7 SQL successor contract window differs from [08-16, open).')
    assert(containsAll(moneyLineAmounts(rows), ['14.5161', '15.4838']), 'C7 SQL allowance shares differ from P-4.')
    const c7Windows = rows.flatMap((row) => row.allowance_windows as Array<{ amount: string; valid_from: string; valid_to: string; contract_from: string }>)
    assert(c7Windows.some((row) => row.amount === '30.0000' && row.valid_from === '2026-08-01' && row.valid_to === '2026-08-16' && row.contract_from === '2015-07-01'), 'C7 SQL predecessor allowance window differs from [08-01, 08-16).')
    assert(c7Windows.some((row) => row.amount === '30.0000' && row.valid_from === '2026-08-16' && row.contract_from === '2026-08-16'), 'C7 SQL successor allowance window differs from [08-16, …).')
    results.C7 = { verdict: 'PASS', expected: { windows: '[08-01,08-16) / [08-16,open)', allowance: ['14.5161', '15.4838'] }, observed: { p4Allowance: [...beforeAllowance, ...afterAllowance], contractRows: rows.length }, runs, sql: sql.evidence }
  } catch (error) { fail('C7', error) }

  try {
    const before = await e3.readContracts(hr, { person: people.C4!.job, personId: people.C4!.id, asOf: '2026-07-31' }, { config })
    const oldId = findContractId(before.contracts, '260', '2023-03-01')
    await e3.amendContract(hr, { person: people.C4!.job, personId: people.C4!.id, contract: oldId, newRate: '260', effectiveFrom: '2026-08-01', memoDate: '2026-08-01', asOf: '2026-07-31', reason: 'QP-1 replay: start-of-month contract boundary' }, { config })
    const predecessorWindow = await e3.readContracts(hr, { person: people.C4!.job, personId: people.C4!.id, asOf: '2026-07-31' }, { config, evidence: 'shot', evidenceKey: 'case-c4-e3-predecessor-window' })
    const successorWindow = await e3.readContracts(hr, { person: people.C4!.job, personId: people.C4!.id, asOf: '2026-08-01' }, { config, evidence: 'shot', evidenceKey: 'case-c4-e3-successor-window' })
    assert(predecessorWindow.contracts.length === 1 && successorWindow.contracts.length === 1, 'C4 E-3 did not expose one contract at each as-of boundary.')
    const runs = await runStages(departmentNames['CEM-D02']!)
    const slip = await p4.readPayslip(payroll, { person: people.C4!.job, month: '2026-08', slip: 'primary' }, { config, evidence: 'shot', evidenceKey: 'case-c4-p4-successor-allowance' })
    const allowance = lineAmounts(slip, 'بدل شخصي')
    assert(containsAll(allowance, ['30.0000']) && allowance.filter((amount) => amount === '30.0000').length === 1, 'C4 P-4 does not show the successor allowance 30.0000 once.')
    const sql = await outcome('case-c4-start-contract-boundary', ['C4'])
    const rows = sql.rows.filter((row) => row.alias === 'C4')
    assert(rows.some((row) => row.contract_from === '2026-08-01' && row.contract_to === 'open' && Number(row.rate) === 260), 'C4 SQL successor contract window differs from [08-01, open).')
    assert(containsAll(moneyLineAmounts(rows), ['30.0000']), 'C4 SQL allowance line differs from P-4.')
    const c4Windows = rows.flatMap((row) => row.allowance_windows as Array<{ amount: string; valid_from: string; contract_from: string }>)
    assert(c4Windows.some((row) => row.amount === '30.0000' && row.valid_from === '2026-08-01' && row.contract_from === '2026-08-01'), 'C4 SQL allowance did not move to the successor contract on 08-01.')
    results.C4 = { verdict: 'PASS', expected: { contractBoundary: '2026-08-01', allowance: '30.0000' }, observed: { p4Allowance: allowance, p4Net: slip.net, contractRows: rows.length }, runs, sql: sql.evidence }
  } catch (error) { fail('C4', error) }

  try {
    assert(c1AllowanceId, 'C1 allowance amendment requires the allowance created in case C3.')
    await e3.amendAllowance(hr, { person: people.C1!.job, personId: people.C1!.id, contract: (await e3.readContracts(hr, { person: people.C1!.job, personId: people.C1!.id, asOf: '2026-08-15' }, { config })).contracts.find((row) => row.id)?.id ?? '', allowance: c1AllowanceId, amount: '40', effectiveFrom: '2026-08-16', memoDate: '2026-08-16', asOf: '2026-08-15', reason: 'QP-1 replay: personal allowance amount change' }, { config, evidence: 'shot', evidenceKey: 'case-c1-e3-allowance-window' })
    const runs = await runStages(departmentNames['CEM-D02']!)
    const slip = await p4.readPayslip(payroll, { person: people.C1!.job, month: '2026-08', slip: 'primary' }, { config, evidence: 'shot', evidenceKey: 'case-c1-p4-allowance-amount-split' })
    const allowance = lineAmounts(slip, 'بدل شخصي')
    assert(containsAll(allowance, ['14.5161', '20.6451']), 'C1 P-4 allowance amounts differ from 14.5161 / 20.6451.')
    const sql = await outcome('case-c1-allowance-amount-boundary', ['C1'])
    const rows = sql.rows.filter((row) => row.alias === 'C1')
    assert(containsAll(moneyLineAmounts(rows), ['14.5161', '20.6451']), 'C1 SQL allowance line amounts differ from P-4.')
    const c1Windows = rows.flatMap((row) => row.allowance_windows as Array<{ amount: string; valid_from: string; valid_to: string }>)
    assert(c1Windows.some((row) => row.amount === '30.0000' && row.valid_from === '2026-08-01' && row.valid_to === '2026-08-16'), 'C1 SQL predecessor allowance window differs from [08-01, 08-16).')
    assert(c1Windows.some((row) => row.amount === '40.0000' && row.valid_from === '2026-08-16'), 'C1 SQL successor allowance window differs from [08-16, …).')
    results.C1 = { verdict: 'PASS', expected: { allowance: ['14.5161', '20.6451'] }, observed: { p4Allowance: allowance, p4Net: slip.net, sqlRows: rows.length }, runs, sql: sql.evidence }
  } catch (error) { fail('C1', error) }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

console.log(JSON.stringify({ database: config.expectedDb, cases: results }, null, 2))
