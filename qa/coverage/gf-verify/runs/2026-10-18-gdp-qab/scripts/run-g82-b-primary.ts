import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as e3 from '../../../../../../tools/e2e/actions/e3.js'
import * as p2 from '../../../../../../tools/e2e/actions/p2.js'
import * as p4 from '../../../../../../tools/e2e/actions/p4.js'
import * as p10 from '../../../../../../tools/e2e/actions/p10.js'
import * as p11 from '../../../../../../tools/e2e/actions/p11.js'
import * as p12 from '../../../../../../tools/e2e/actions/p12.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string; employeeNumber?: string }
type PayrollRun = { id: string; sequence: number; status: string }

const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpb_notyet', 'tajwal_qa_gdpb_d1_notyet'].includes(config.expectedDb ?? '')) {
  throw new HarnessError('CONFIGURATION', 'The G-82 primary recovery case requires its isolated not-yet-settled clone.')
}

const runDir = config.runDir
const month = '2026-05'
const scopePath = path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json')
const scope = (JSON.parse(readFileSync(scopePath, 'utf8')) as { departmentId?: string }).departmentId
if (!scope) throw new HarnessError('CONFIGURATION', 'Golden May payroll department is missing from its source fixture.')
const peoplePath = path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Person[]
const personA = people.find((row) => row.alias === 'D04')
const personC = people.find((row) => row.alias !== 'D04' && row.alias !== 'D05')
if (!personA || !personC) throw new HarnessError('CONFIGURATION', 'Golden May aliases A/C are not available in the registered-person fixture.')

const hrLogin = 'QA-GOLD05-HR'
const payrollLogin = 'QA-GOLD05-PAYROLL'
const expectedAllowance = '80.0000'
const syntheticCashierId = 'QA-G82B-CASHIER'
const frozenRun: PayrollRun | null = null
let oldRun: PayrollRun | null = frozenRun
let newRun: PayrollRun | null = null
let juneRun: PayrollRun | null = null
let otherDepartmentRun: PayrollRun | null = null
let allowanceId = ''
let contractId = ''
let baselineNet = ''
let expectedNet = ''
let actualNet = ''
let expectedDelta = ''
let actualDelta = ''
let personalAllowanceLine = ''
const productFindings: Array<Record<string, unknown>> = []
let snapshotHashBefore = ''
let snapshotHashAfter = ''
let p10Channel: p10.Channel | null = null
let p10Scope = month
let p10GeneratedTotal = ''
let p10GeneratedCount = 0
let recoveredP10InstructionCount = 0
let recoveredP10Total = ''
let p10TransmitRefusal: Record<string, unknown> | null = null
let p10GenerateRefusal: Record<string, unknown> | null = null
let p12Refusal: Record<string, unknown> | null = null
let p11Refusal: Record<string, unknown> | null = null
let p11ReadyBeforeRecovery: Record<string, unknown> | null = null
let p11ReadyAfterRecovery: Record<string, unknown> | null = null
let p12ReadyBeforeRecovery: Record<string, unknown> | null = null
let p12ReadyAfterRecovery: Record<string, unknown> | null = null
let settlementCount = 0
let p12EligibleAliases: string[] = []
let p12EligibilityEvidence = ''
let fileTransmitted = false
let closeStatus = ''
let unrelatedMonthFresh = false
let unrelatedDepartmentFresh: boolean | null = null
let staleState: Record<string, unknown> | null = null
let p2OutdatedAfterChange: Record<string, unknown> | null = null
let sqlEvidence = ''
let sqlReadback: Record<string, unknown> | null = null

function amount4(value: string): bigint {
  const match = value.replaceAll(',', '').match(/-?\d+(?:\.\d+)?/)
  if (!match) throw new HarnessError('AUTOMATION', 'Could not parse a four-decimal money value from P-4.')
  const negative = match[0].startsWith('-')
  const parts = match[0].replace(/^-/, '').split('.')
  const amount = BigInt(parts[0] || '0') * 10_000n + BigInt((parts[1] || '').padEnd(4, '0').slice(0, 4))
  return negative ? -amount : amount
}

function money4(value: bigint): string {
  const negative = value < 0n
  const absolute = negative ? -value : value
  return `${negative ? '-' : ''}${absolute / 10_000n}.${String(absolute % 10_000n).padStart(4, '0')}`
}

function net4(value: string): string {
  const values = value.replaceAll(',', '').match(/-?\d+\.\d{2,4}/g)
  if (!values?.length) throw new HarnessError('AUTOMATION', 'P-4 did not render a parseable net amount.')
  return values.at(-1)!
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function errorSummary(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    return {
      class: 'product', status: error.status ?? null,
      code: String(payload.code ?? ''), reason: String(details.reason ?? payload.reason ?? ''),
      messageAr: String(payload.messageAr ?? payload.message_ar ?? '').replace(/\s+/g, ' ').slice(0, 220),
    }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind, message: error.message.replace(/\s+/g, ' ').slice(0, 220) }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

async function maskIdentity(page: import('playwright-core').Page): Promise<void> {
  await page.addStyleTag({ content: [
    '[data-g82-identity-mask]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}',
    '[data-g82-identity-mask] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;filter:blur(14px)!important}',
    '[data-testid*="person"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}',
    '[data-testid*="person"] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;filter:blur(14px)!important}',
    '[data-testid="p12-slip-row"]>td:first-child,[data-testid="p10-row"] td,[data-testid="p11-transmitted-difference-row"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}',
    '[data-testid="p2-input-change-event"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}',
    'main input{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}',
  ].join('') }).catch(() => undefined)
  await page.evaluate((identifiers) => {
    const nodes = Array.from(document.body.querySelectorAll<HTMLElement>('*'))
    for (const value of identifiers) {
      if (!value || value.length < 4) continue
      const matches = nodes.filter((element) => (element.innerText ?? '').includes(value))
      for (const element of matches) {
        const childContains = Array.from(element.children).some((child) => (child as HTMLElement).innerText?.includes(value))
        if (!childContains) element.dataset.g82IdentityMask = '1'
      }
    }
  }, people.flatMap((person) => [person.nameAr, person.jobNumber, person.personId, person.employeeNumber ?? '']))
  for (const person of people) {
    for (const value of [person.nameAr, person.jobNumber, person.personId, person.employeeNumber ?? '']) {
      if (value.length < 4) continue
      const matches = page.getByText(value, { exact: true })
      for (let index = 0; index < await matches.count(); index += 1) {
        await matches.nth(index).evaluate((element) => {
          const node = element as HTMLElement
          node.style.color = 'transparent'
          node.style.backgroundColor = '#111827'
          node.style.textShadow = 'none'
          node.style.filter = 'blur(14px)'
        }).catch(() => undefined)
      }
    }
  }
}

async function shot(page: import('playwright-core').Page, name: string): Promise<void> {
  await maskIdentity(page)
  const file = path.join(runDir, 'screenshots', name)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled', mask: [
    page.getByTestId('p10-row'), page.getByTestId('p11-transmitted-difference-row'),
    page.getByTestId('p12-slip-row').locator('td').first(), page.locator('main input'),
  ], maskColor: '#111827' })
}

function selectedMoneyHash(run: PayrollRun): { hash: string; file: string } {
  const personHash = createHash('md5').update(personA!.jobNumber).digest('hex')
  const sql = `WITH target_period AS (
  SELECT ap.id, ap.department_id FROM accounting_period ap
  JOIN employment_contract ec ON ec.department_id=ap.department_id
  JOIN person p ON p.id=ec.person_id
  WHERE ap.year_month=${quote(month)} AND md5(p.master_job_number)=${quote(personHash)}
  ORDER BY ap.id LIMIT 1
), target_run AS (
  SELECT r.id FROM payroll_run r JOIN target_period ap ON ap.id=r.accounting_period_id
  WHERE r.sequence=${run.sequence} AND r.version_kind='payment'
), money_rows AS (
  SELECT md5(ps.person_id) AS person_key, pl.line_type::text AS line_type,
         pl.exact_amount::numeric(18,4)::text AS amount, pl.payable::text AS payable,
         COALESCE(pl.quantity_seconds::text,'') AS quantity
  FROM payslip ps JOIN payslip_line pl ON pl.payslip_id=ps.id
  WHERE ps.payroll_run_id=(SELECT id FROM target_run)
)
SELECT COALESCE(md5(string_agg(concat_ws('|',person_key,line_type,amount,payable,quantity), E'\\n'
           ORDER BY person_key,line_type,amount,payable,quantity)),'') AS frozen_money_hash,
       count(*)::int AS line_count
FROM money_rows`
  const evidence = readonlyQuery(sql, { name: 'g82-primary-frozen-money-hash', config })
  const parsed = evidence.result.split(/[\t|]/)
  return { hash: parsed[0] ?? '', file: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}

function p12EligiblePeople(run: PayrollRun): { people: Person[]; file: string } {
  const targetRows = people.map((person) => `(${quote(person.alias)},${quote(createHash('md5').update(person.jobNumber).digest('hex'))})`).join(',')
  const sql = `WITH target(alias,person_hash) AS (VALUES ${targetRows})
SELECT target.alias
FROM target
JOIN person pe ON md5(pe.master_job_number)=target.person_hash
JOIN payslip ps ON ps.person_id=pe.id
WHERE ps.payroll_run_id=${quote(run.id)} AND ps.status='computed' AND ps.net > 0
ORDER BY target.alias`
  const evidence = readonlyQuery(sql, { name: 'g82-primary-p12-eligible-aliases', config })
  const aliases = evidence.result.split(/\r?\n/).map((row) => row.trim()).filter((row) => /^D\d{2}$/.test(row))
  const eligible = new Set(aliases)
  return {
    people: people.filter((person) => eligible.has(person.alias)),
    file: path.relative(runDir, evidence.path).split(path.sep).join('/'),
  }
}

function buildReadback(): { result: Record<string, unknown>; file: string } {
  const personHash = createHash('md5').update(personA!.jobNumber).digest('hex')
  const trackedRunValues = [oldRun, newRun].filter((run): run is PayrollRun => Boolean(run))
    .map((run) => `(${run.sequence},${quote(run === oldRun ? 'frozen_before_change' : 'successor')})`).join(',')
  const trackedValues = trackedRunValues || `(0,'none')`
  const sql = `WITH target_person AS (
  SELECT p.id AS person_id, ec.id AS contract_id, ec.department_id
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id
  WHERE md5(p.master_job_number)=${quote(personHash)}
  ORDER BY ec.effective_from DESC LIMIT 1
), tracked(sequence,checkpoint) AS (VALUES ${trackedValues}), target_runs AS (
  SELECT tracked.checkpoint,r.id,r.sequence,r.status,r.frozen,r.input_change_at,ap.year_month,
         ap.department_id=(SELECT department_id FROM target_person) AS target_department
  FROM tracked JOIN payroll_run r ON r.sequence=tracked.sequence
  JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE r.version_kind='payment' AND ap.year_month=${quote(month)}
), line_hashes AS (
  SELECT tr.checkpoint,md5(string_agg(concat_ws('|',md5(ps.person_id),pl.line_type::text,
         pl.exact_amount::numeric(18,4)::text,pl.payable::text,COALESCE(pl.quantity_seconds::text,'')), E'\\n'
         ORDER BY md5(ps.person_id),pl.line_type::text,pl.exact_amount::numeric(18,4)::text,pl.payable::text)) AS hash,
         count(*)::int AS line_count
  FROM target_runs tr JOIN payslip ps ON ps.payroll_run_id=tr.id
  JOIN payslip_line pl ON pl.payslip_id=ps.id GROUP BY tr.checkpoint
), allowance_audit AS (
  SELECT ae.action,ae.actor_role,ae.reason IS NOT NULL AND btrim(ae.reason)<>'' AS reason_present,
         COALESCE(ae.after->>'scope','') AS scope,COALESCE(ae.after->>'amount','') AS amount,
         COALESCE(ae.after->>'valid_from','') AS valid_from,COALESCE(ae.after->>'valid_to','') AS valid_to
  FROM audit_event ae JOIN target_person tp ON ae.entity_id=tp.contract_id
  WHERE ae.entity_type='employment_contract' AND ae.action IN ('create','update')
    AND ae.after ? 'amount' AND ae.at >= now()-interval '6 hours'
), input_events AS (
  SELECT e.source_kind,e.source_table,e.operation,e.period_ref,
         e.changed_from::text AS changed_from,e.changed_to::text AS changed_to,
         e.actor_id IS NOT NULL AS actor_present
  FROM payroll_run_input_change_event e JOIN target_runs tr ON tr.id=e.payroll_run_id
), outside_marked AS (
  SELECT count(*)::int AS n FROM payroll_run r
  LEFT JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE r.input_change_at IS NOT NULL AND r.input_change_at >= now()-interval '6 hours'
    AND (ap.year_month<>${quote(month)} OR ap.department_id<>(SELECT department_id FROM target_person))
)
SELECT json_build_object(
  'alias','A',
  'trackedRuns',(SELECT COALESCE(json_agg(json_build_object('checkpoint',checkpoint,'sequence',sequence,
    'status',status,'frozen',frozen,'inputChanged',input_change_at IS NOT NULL,'month',year_month,
    'targetDepartment',target_department) ORDER BY sequence),'[]'::json) FROM target_runs),
  'moneyHashes',(SELECT COALESCE(json_agg(json_build_object('checkpoint',checkpoint,'hash',hash,'lineCount',line_count)
    ORDER BY checkpoint),'[]'::json) FROM line_hashes),
  'allowanceAudit',(SELECT COALESCE(json_agg(json_build_object('action',action,'actorRole',actor_role,
    'reasonPresent',reason_present,'scope',scope,'amount',amount,'validFrom',valid_from,'validTo',valid_to)
    ORDER BY action),'[]'::json) FROM allowance_audit),
  'inputEvents',(SELECT COALESCE(json_agg(json_build_object('sourceKind',source_kind,'sourceTable',source_table,
    'operation',operation,'month',period_ref,'changedFrom',changed_from,'changedTo',changed_to,
    'actorPresent',actor_present) ORDER BY changed_from),'[]'::json) FROM input_events),
  'unrelatedMarkedRuns',(SELECT n FROM outside_marked),
  'juneControl',(SELECT json_build_object('present',true,'sequence',r.sequence,'status',r.status,
    'frozen',r.frozen,'inputChanged',r.input_change_at IS NOT NULL,'month',ap.year_month)
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE r.id=${quote(juneRun?.id ?? '')}),
  'p10Files',(SELECT COALESCE(json_agg(json_build_object('status',f.status,'instructionCount',f.instruction_count,
    'total',f.total::numeric(18,2)::text,'sha256',f.sha256) ORDER BY f.generated_at),'[]'::json)
    FROM payment_file f WHERE f.scope_ref=${quote(month)}),
  'periodStatus',(SELECT status FROM accounting_period WHERE department_id=(SELECT department_id FROM target_person)
    AND year_month=${quote(month)} ORDER BY id LIMIT 1)
)::text`
  const evidence = readonlyQuery(sql, { name: 'g82-primary-audit-and-lifecycle-readback', config })
  return {
    result: JSON.parse(evidence.result) as Record<string, unknown>,
    file: path.relative(runDir, evidence.path).split(path.sep).join('/'),
  }
}

async function periodIdFor(page: import('playwright-core').Page): Promise<string> {
  const response = await page.request.get(`${config.apiUrl}/api/payroll/periods?from=${month}&to=${month}&limit=100`, { timeout: config.timeoutMs })
  if (!response.ok()) throw new HarnessError('DATABASE', 'P-11 period lookup did not succeed for the selected month.')
  const body = await response.json() as { rows?: Array<Record<string, unknown>> }
  const row = body.rows?.find((item) => item.department_id === scope && item.year_month === month)
  const id = row?.accounting_period_id
  if (typeof id !== 'string') throw new HarnessError('DATABASE', 'P-11 did not expose the target accounting period id.')
  return id
}

async function firstEligibleP10Channel(page: import('playwright-core').Page): Promise<{ scope: string; channel: p10.Channel }> {
  const visible = await p10.readInstructions(page, { scope: month, channel: 'cash' }, { config })
  const generate = page.getByTestId('p10-export')
  if (visible.rows.length > 0 && await generate.count() && await generate.isEnabled()) {
    return { scope: month, channel: 'cash' }
  }
  throw new HarnessError('DATABASE_GUARD', 'The settled May cash instructions were not ready for P-10 generation.')
}

async function fillCashInstructions(page: import('playwright-core').Page, selectedPeople: Person[], marker: string): Promise<number> {
  let filled = 0
  for (const person of selectedPeople) {
    try {
      await p10.fillChannelData(page, {
        scope: month,
        channel: 'cash',
        instruction: person.jobNumber,
        fields: {
          voucher_no: `SYNTHETIC-G82B-${marker}-${person.alias}`,
          cashier_id: syntheticCashierId,
          signature_key: `SYNTHETIC-G82B-ONLY-${marker}-${person.alias}`,
        },
      }, { config })
      filled += 1
    } catch (error) {
      if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_NOT_FOUND') throw error
    }
  }
  return filled
}

async function apiResult(response: import('playwright-core').APIResponse): Promise<{ status: number; body: Record<string, unknown> }> {
  const raw = await response.json().catch(() => ({})) as Record<string, unknown>
  const nested = raw.error && typeof raw.error === 'object' ? raw.error as Record<string, unknown> : raw
  return { status: response.status(), body: nested }
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
const hrContext = await createContext(browser, { config, userId: hrLogin })
let stepError: unknown
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  const hr = await loginAs(hrContext, hrLogin, config)
  await maskIdentity(payroll)
  await maskIdentity(hr)
  await step(payroll, {
    name: 'G-82 changed input blocks an untransmitted frozen run and recovers through a successor sequence',
    actor: `${hrLogin} for E-3; ${payrollLogin} for P-2/P-12/P-10/P-11; ${hrLogin} approves close`,
    screen: 'E-3 → P-2 → P-12 → P-10 → P-11',
    action: 'Freeze May, add A’s personal allowance, verify only the frozen run is outdated and money stays immutable, exercise P-12/P-10/P-11 blocks, then recompute, settle, transmit and close with a second approver.',
    expected: 'P-2 and P-11 show the Arabic new-sequence recovery; A cannot be settled from the old run; the P-10 file operations refuse the old run; a fresh frozen sequence increases A by exactly 80.0000 under BR-11 and closes after P-12/P-10.',
    observed: () => `Old sequence ${oldRun?.sequence ?? '—'} remains unchanged; successor ${newRun?.sequence ?? '—'} closes ${month}; A net ${actualNet || '—'} versus expected ${expectedNet || '—'}.`,
  }, async () => {
    const contracts = await e3.readContracts(hr, { person: personA!.jobNumber, asOf: '2026-05-01' }, { config })
    const activeContracts = contracts.contracts.filter((row) => row.id)
    if (activeContracts.length !== 1) throw new HarnessError('DATABASE_GUARD', 'Alias A does not have exactly one active Golden May contract.')
    contractId = activeContracts[0]!.id
    const priorAllowances = await e3.readAllowances(hr, { person: personA!.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    if (priorAllowances.allowances.some((row) => row.scope.includes('شخصي') && !row.validity.includes('ملغى'))) {
      throw new HarnessError('DATABASE_GUARD', 'Alias A already has an active personal allowance in the fresh May fixture.')
    }

    const initial = await p2.runPayroll(payroll, { month, scope, stage: 'payment' }, { config })
    oldRun = { id: initial.id, sequence: initial.sequence, status: initial.status.replace(/\s+/g, ' ').trim() }
    if (!/مكتمل/.test(initial.status)) throw new HarnessError('DATABASE_GUARD', 'The baseline May payment run did not complete cleanly.')
    const baseline = await p4.readPayslip(payroll, { person: personA!.jobNumber, month, version: oldRun.id }, { config })
    baselineNet = net4(baseline.net)
    const beforeFreezeHash = selectedMoneyHash(oldRun)
    snapshotHashBefore = beforeFreezeHash.hash

    const june = await p2.runPayroll(payroll, { month: '2026-06', scope, stage: 'payment' }, { config })
    juneRun = { id: june.id, sequence: june.sequence, status: june.status.replace(/\s+/g, ' ').trim() }

    const freeze = await p2.freezeRun(payroll, {
      runId: oldRun.id, sequence: oldRun.sequence, month, scope,
      reason: 'G-82 QA: freeze Golden May baseline before changing E-3 allowance.',
    }, { config })
    if (freeze.status !== 'frozen') throw new HarnessError('AUTOMATION', 'P-2 did not freeze the original May payment run.')
    await shot(payroll, 'g82-b-primary-frozen-before-change.png')

    // Alias C remains unsettled in its own payroll row; settling C supplies a real
    // generated file so P-10 can exercise both stale-file transmission and generation.
    const controlSettlement = await p12.settle(payroll, { month, aliases: [personC!.jobNumber] }, { config })
    if (controlSettlement.length !== 1) throw new HarnessError('DATABASE_GUARD', 'The unmodified control person did not settle from the frozen run.')
    if (await fillCashInstructions(payroll, [personC], 'PRECHANGE') !== 1) {
      throw new HarnessError('DATABASE_GUARD', 'The settled control person did not have the expected incomplete cash instruction.')
    }
    p10Scope = month
    const eligible = await firstEligibleP10Channel(payroll)
    p10Scope = eligible.scope
    p10Channel = eligible.channel
    const file = await p10.generateFile(payroll, { scope: p10Scope, channel: p10Channel }, { config })
    const fileBody = file.json as { instruction_count?: number; total?: string }
    p10GeneratedCount = Number(fileBody.instruction_count ?? 0)
    p10GeneratedTotal = String(fileBody.total ?? '')
    if (file.status < 200 || file.status >= 300 || p10GeneratedCount < 1) {
      throw new HarnessError('AUTOMATION', 'P-10 did not generate the pre-change control file.')
    }

    const created = await e3.addAllowance(hr, {
      person: personA!.jobNumber, contract: contractId, scope: 'personal', amount: expectedAllowance,
      validFrom: '2026-05-01', validTo: '2026-06-01',
      reason: 'G-82 QA: recurring personal allowance created after the frozen payment run.',
      note: 'G-82 lane B post-freeze input; BR-11 personal allowance is not prorated.',
    }, { config })
    const createdBody = created as { status?: number }
    const afterAllowances = await e3.readAllowances(hr, { person: personA!.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    const matches = afterAllowances.allowances.filter((row) => row.scope.includes('شخصي') && amount4(row.amount) === amount4(expectedAllowance) && !row.validity.includes('ملغى'))
    if (matches.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 did not show exactly one new active 80.0000 personal allowance for alias A.')
    allowanceId = matches[0]!.id
    if (createdBody.status !== undefined && createdBody.status !== 201) throw new HarnessError('AUTOMATION', 'E-3 allowance creation did not return HTTP 201.')
    await shot(hr, 'g82-b-primary-e3-post-freeze-allowance.png')

    staleState = await p2.readOutdatedFrozenState(payroll, { month, scope, runId: oldRun.id }, { config })
    p2OutdatedAfterChange = {
      outdatedFrozen: staleState.outdatedFrozen,
      markerVisible: staleState.markerVisible,
      calloutVisible: staleState.calloutVisible,
      hasNewPaymentSequenceRemedy: staleState.hasNewPaymentSequenceRemedy,
    }
    const recovery = String(staleState.remedy ?? '')
    if (!staleState.outdatedFrozen || !staleState.markerVisible || !staleState.calloutVisible
      || !staleState.hasNewPaymentSequenceRemedy || !/بعد تجميد/.test(recovery)) {
      throw new HarnessError('AUTOMATION', 'P-2 did not mark the frozen sequence outdated with its Arabic recovery path.')
    }
    await shot(payroll, 'g82-b-primary-p2-outdated-frozen.png')

    const staleP4 = await p4.readPayslip(payroll, { person: personA!.jobNumber, month, version: oldRun.id }, { config })
    if (net4(staleP4.net) !== baselineNet) throw new HarnessError('AUTOMATION', 'The old frozen P-4 net changed after the E-3 write.')
    const afterHash = selectedMoneyHash(oldRun)
    snapshotHashAfter = afterHash.hash
    if (snapshotHashBefore !== snapshotHashAfter) throw new HarnessError('AUTOMATION', 'The original frozen payslip money hash changed after the E-3 write.')

    p12ReadyBeforeRecovery = await p12.readRunReadiness(payroll, { person: personA!.jobNumber, month }, { config })
    const p12RecoveryCopy = String(p12ReadyBeforeRecovery.readinessText ?? '')
    if (!p12ReadyBeforeRecovery.outdatedFrozen || !p12RecoveryCopy.includes('نسخة دفع جديدة') || !p12RecoveryCopy.includes('جمّدها')
      || p12ReadyBeforeRecovery.assembleEnabled || p12ReadyBeforeRecovery.settleEnabled) {
      throw new HarnessError('AUTOMATION', 'P-12 did not block settlement from the outdated frozen sequence.')
    }
    const assembleResponse = await payroll.request.post(`${config.apiUrl}/api/settlements`, {
      data: { person_id: personA!.personId, period: month }, timeout: config.timeoutMs,
    })
    const assemblyRefusal = await apiResult(assembleResponse)
    if (assemblyRefusal.status !== 409) throw new HarnessError('AUTOMATION', 'P-12 did not refuse assembly from the outdated frozen sequence.')
    p12Refusal = errorSummary(new ProductError('API_NON_2XX', 'P-12 refused outdated frozen settlement.', { status: assemblyRefusal.status, payload: assemblyRefusal.body }))
    await shot(payroll, 'g82-b-primary-p12-outdated-refusal.png')

    const p10TransmitError = await p10.transmit(payroll, { scope: p10Scope, channel: p10Channel }, { config }).then(() => null, (error: unknown) => error)
    if (!(p10TransmitError instanceof ProductError) || p10TransmitError.status !== 409) {
      throw new HarnessError('AUTOMATION', 'P-10 transmit did not refuse the pre-change generated file after the input change.')
    }
    p10TransmitRefusal = errorSummary(p10TransmitError)
    const p10Copy = await p10.readOutdatedFrozenRefusal(payroll, { scope: p10Scope, channel: p10Channel }, { config })
    if (!p10Copy.transmittedVisible || !p10Copy.remedyVisible) throw new HarnessError('AUTOMATION', 'P-10 transmit refusal omitted the Arabic new-sequence recovery copy.')
    await shot(payroll, 'g82-b-primary-p10-transmit-refused.png')

    const voidFileButton = payroll.getByTestId('p10-void-file')
    if (await voidFileButton.count()) {
      await voidFileButton.click()
      const voidDialog = payroll.getByTestId('dialog-p10-void-file')
      const reasonOptions = await voidDialog.getByTestId('p10-void-reason').locator('option').evaluateAll((items) => items.map((option) => ({ value: (option as HTMLOptionElement).value, label: (option.textContent ?? '').trim() })))
      const chosenReason = reasonOptions.find((option) => option.value && option.label)
      if (!chosenReason) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-10 did not offer a reason to void its untransmitted control file.')
      await voidDialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
      await p10.voidFile(payroll, { scope: p10Scope, channel: p10Channel, reason: chosenReason.label }, { config })
    } else {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'P-10 did not offer a void control for its generated, untransmitted file.')
    }
    const p10GenerateError = await p10.generateFile(payroll, { scope: p10Scope, channel: p10Channel }, { config }).then(() => null, (error: unknown) => error)
    if (!(p10GenerateError instanceof ProductError) || p10GenerateError.status !== 409) {
      throw new HarnessError('AUTOMATION', 'P-10 did not refuse generating a file from the outdated frozen run.')
    }
    p10GenerateRefusal = errorSummary(p10GenerateError)
    const generationCopy = await p10.readOutdatedFrozenRefusal(payroll, { scope: p10Scope, channel: p10Channel }, { config })
    if (!generationCopy.generatedVisible || !generationCopy.remedyVisible) throw new HarnessError('AUTOMATION', 'P-10 generation refusal omitted the Arabic recovery copy.')
    await shot(payroll, 'g82-b-primary-p10-generation-refused.png')

    p11ReadyBeforeRecovery = await p11.readReadiness(payroll, { month, scope }, { config })
    if (!String(p11ReadyBeforeRecovery.paymentRun ?? '').includes('تغيّرت بيانات الرواتب بعد التجميد')
      || p11ReadyBeforeRecovery.proposeEnabled) {
      throw new HarnessError('AUTOMATION', 'P-11 readiness did not block the outdated frozen payment run with recovery copy.')
    }
    const p11PeriodId = await periodIdFor(payroll)
    const proposeResponse = await payroll.request.post(`${config.apiUrl}/api/payroll/periods/${encodeURIComponent(p11PeriodId)}/propose-close`, {
      data: { reason_code_id: null, note: null }, timeout: config.timeoutMs,
    })
    const proposeRefusal = await apiResult(proposeResponse)
    if (proposeRefusal.status < 400) throw new HarnessError('AUTOMATION', 'P-11 accepted a close proposal while the frozen run was outdated.')
    p11Refusal = { status: proposeRefusal.status, code: String(proposeRefusal.body.code ?? ''), reason: String((proposeRefusal.body.details as Record<string, unknown> | undefined)?.reason ?? ''), messageAr: String(proposeRefusal.body.messageAr ?? proposeRefusal.body.message_ar ?? '').replace(/\s+/g, ' ').slice(0, 220) }
    await shot(payroll, 'g82-b-primary-p11-close-block.png')

    const successor = await p2.runPayroll(payroll, { month, scope, stage: 'payment' }, { config })
    newRun = { id: successor.id, sequence: successor.sequence, status: successor.status.replace(/\s+/g, ' ').trim() }
    if (!/مكتمل/.test(newRun.status) || newRun.sequence <= oldRun.sequence) throw new HarnessError('AUTOMATION', 'P-2 did not create a fresh completed successor sequence.')
    const successorSlip = await p4.readPayslip(payroll, { person: personA!.jobNumber, month, version: newRun.id }, { config })
    actualNet = net4(successorSlip.net)
    expectedNet = money4(amount4(baselineNet) + amount4(expectedAllowance))
    const personalLineTotal = successorSlip.lines.filter((line) => /شخصي|personal/i.test(`${line.type} ${line.text}`))
      .reduce((sum, line) => sum + amount4(line.amount), 0n)
    personalAllowanceLine = money4(personalLineTotal)
    expectedDelta = money4(amount4(expectedAllowance))
    actualDelta = money4(amount4(actualNet) - amount4(baselineNet))
    if (personalLineTotal !== amount4(expectedAllowance)) {
      productFindings.push({ kind: 'allowance-line-oracle', expectedAllowance, personalAllowanceLine })
    }
    if (amount4(actualNet) !== amount4(expectedNet)) {
      productFindings.push({
        kind: 'successor-net-oracle', expectedDelta, actualDelta, baselineNet, expectedNet, actualNet,
        expectedAllowanceLine: expectedAllowance, actualAllowanceLine: personalAllowanceLine,
        source: 'docs/requirements.md BR-11; docs/phases/DECISIONS.md PD-748; source line on frozen sequence 1 is payable -96.9800 and is absent from payment sequence 2',
      })
    }
    const successorFreeze = await p2.freezeRun(payroll, {
      runId: newRun.id, sequence: newRun.sequence, month, scope,
      reason: 'G-82 QA: verify corrected May amount before P-12 settlement.',
    }, { config })
    if (successorFreeze.status !== 'frozen') throw new HarnessError('AUTOMATION', 'P-2 did not freeze the fresh successor sequence.')
    await shot(payroll, 'g82-b-primary-successor-frozen.png')
    p12ReadyAfterRecovery = await p12.readRunReadiness(payroll, { person: personA!.jobNumber, month }, { config })
    if (p12ReadyAfterRecovery.outdatedFrozen || !p12ReadyAfterRecovery.assembleEnabled) {
      throw new HarnessError('AUTOMATION', 'P-12 did not enable settlement assembly for the fresh frozen sequence.')
    }
    await shot(payroll, 'g82-b-primary-p12-successor-ready.png')

    // The old control file was voided above; P-12 refreshes its untransmitted
    // control settlement to the successor, then settles the full new-period cohort.
    const eligibleForP12 = p12EligiblePeople(newRun)
    p12EligibleAliases = eligibleForP12.people.map((person) => person.alias)
    p12EligibilityEvidence = eligibleForP12.file
    if (!eligibleForP12.people.some((person) => person.alias === 'D04')) {
      throw new HarnessError('DATABASE_GUARD', 'P-12 eligibility query did not find alias A on the fresh successor sequence.')
    }
    const settledRows = await p12.settle(payroll, { month, aliases: eligibleForP12.people.map((row) => row.jobNumber) }, { config })
    settlementCount = settledRows.length
    if (settlementCount < 1) throw new HarnessError('AUTOMATION', 'P-12 did not settle any May payslips on the fresh sequence.')
    const cashRowsCompleted = await fillCashInstructions(payroll, people, 'RECOVERY')
    if (cashRowsCompleted < 1) throw new HarnessError('AUTOMATION', 'P-10 found no incomplete cash instructions to complete after successor settlement.')

    const recoveryChannel = await firstEligibleP10Channel(payroll)
    p10Scope = recoveryChannel.scope
    p10Channel = recoveryChannel.channel
    const recoveredFile = await p10.generateFile(payroll, { scope: p10Scope, channel: p10Channel }, { config })
    const recoveredBody = recoveredFile.json as { instruction_count?: number }
    recoveredP10InstructionCount = Number(recoveredBody.instruction_count ?? 0)
    recoveredP10Total = String((recoveredFile.json as { total?: string }).total ?? '')
    if (recoveredFile.status < 200 || recoveredFile.status >= 300 || recoveredP10InstructionCount < 1) {
      throw new HarnessError('AUTOMATION', 'P-10 did not generate the successor payment file.')
    }
    const transmit = await p10.transmit(payroll, { scope: p10Scope, channel: p10Channel }, { config })
    fileTransmitted = transmit.status >= 200 && transmit.status < 300
    if (!fileTransmitted) throw new HarnessError('AUTOMATION', 'P-10 did not transmit the successor payment file.')
    await shot(payroll, 'g82-b-primary-p10-successor-transmitted.png')

    const ready = await p11.readReadiness(payroll, { month, scope }, { config })
    p11ReadyAfterRecovery = ready as unknown as Record<string, unknown>
    if (ready.status !== 'مفتوح' || !ready.proposeEnabled) throw new HarnessError('AUTOMATION', 'P-11 did not enable proposal after fresh settlement and payment-file transmission.')
    const proposed = await p11.propose(payroll, { month, scope }, { config })
    if (proposed.status < 200 || proposed.status >= 300) throw new HarnessError('AUTOMATION', 'P-11 did not accept the close proposal.')
    const approved = await p11.approve(hr, { month, scope }, { config })
    if (approved.status < 200 || approved.status >= 300) throw new HarnessError('AUTOMATION', 'A different user could not approve the P-11 close proposal.')
    const closed = await p11.readReadiness(hr, { month, scope }, { config })
    closeStatus = closed.status
    if (!/^(?:مغلق|مقفل|مغلقة|مقفلة)$/.test(closeStatus)) throw new HarnessError('AUTOMATION', 'P-11 did not show the accounting period as closed after second-user approval.')
    await shot(hr, 'g82-b-primary-p11-closed.png')

    // P-2 readback after recovery confirms the original sequence remains marked
    // outdated while the new sequence is the only fresh frozen payment run.
    staleState = await p2.readOutdatedFrozenState(payroll, { month, scope, runId: oldRun.id }, { config })
    if (!staleState.outdatedFrozen) throw new HarnessError('AUTOMATION', 'The old frozen sequence disappeared after successor recovery.')
    p2OutdatedAfterChange = {
      outdatedFrozen: staleState.outdatedFrozen,
      markerVisible: staleState.markerVisible,
      calloutVisible: staleState.calloutVisible,
      hasNewPaymentSequenceRemedy: staleState.hasNewPaymentSequenceRemedy,
    }
    if (otherDepartmentRun) {
      const rows = await p2.readRuns(payroll, { month, scope: scope }, { config })
      unrelatedDepartmentFresh = !rows.some((row) => String(row['runId']) === otherDepartmentRun!.id && (row as Record<string, unknown>).input_outdated_after_freeze)
    }
    await shot(payroll, 'g82-b-primary-old-run-retained.png')

    if (productFindings.length) {
      throw new ProductError('API_NON_2XX', 'The successor net did not preserve the independently expected allowance-only delta.', {
        status: 200,
        payload: { code: 'G82_SUCCESSOR_NET_ORACLE_MISMATCH', details: { findings: productFindings } },
      })
    }
    return {
      oldSequence: oldRun.sequence, successorSequence: newRun.sequence,
      baselineNet, expectedNet, actualNet, expectedDelta, actualDelta, personalAllowanceLine,
      frozenHashPreserved: snapshotHashBefore === snapshotHashAfter,
      staleDetection: true, p12Blocked: true, p10GenerationBlocked: true, p10TransmitBlocked: true,
      settlementCount, p10Transmitted: fileTransmitted, closeStatus,
    }
  }, config, { evidence: 'full', evidenceKey: 'g82-b-primary-post-freeze-recovery' })
} catch (error) {
  stepError = error
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

try {
  if (oldRun) {
    const read = buildReadback()
    sqlReadback = read.result
    sqlEvidence = read.file
    const juneControl = (sqlReadback['juneControl'] ?? {}) as Record<string, unknown>
    unrelatedMonthFresh = juneControl.present === true && juneControl.inputChanged === false
  }
} catch (error) {
  if (stepError === undefined) stepError = error
  sqlReadback = { error: errorSummary(error) }
}

const result = {
  case: 'not-yet-settled frozen run', database: config.expectedDb, month, alias: 'A', controlAlias: 'C',
  oracle: { allowance: expectedAllowance, source: 'docs/requirements.md BR-11; personal allowances are never prorated', proration: 'none', baselineNet, expectedNet, actualNet, expectedDelta, actualDelta, personalAllowanceLine, productFindings },
  runs: { frozenSequence: oldRun?.sequence ?? null, successorSequence: newRun?.sequence ?? null, frozenHashBefore: snapshotHashBefore, frozenHashAfter: snapshotHashAfter, frozenHashPreserved: !!snapshotHashBefore && snapshotHashBefore === snapshotHashAfter },
  blockChecks: { p12: p12Refusal, p12Ready: p12ReadyBeforeRecovery, p12ReadyAfterRecovery, p10Generate: p10GenerateRefusal, p10Transmit: p10TransmitRefusal, p11Propose: p11Refusal, p11ReadyBeforeRecovery, p11ReadyAfterRecovery },
  p2OutdatedAfterChange,
  recovery: { p12EligibleAliases, p12EligibilityEvidence: p12EligibilityEvidence || null, p12Settlements: settlementCount, preChangeP10InstructionCount: p10GeneratedCount, preChangeP10Total: p10GeneratedTotal, recoveredP10InstructionCount, recoveredP10Total, p10Transmitted: fileTransmitted, closeStatus, oldRunStillOutdated: Boolean(staleState?.outdatedFrozen) },
  controls: { juneFresh: unrelatedMonthFresh, otherDepartmentRunAvailable: Boolean(otherDepartmentRun), otherDepartmentFresh: unrelatedDepartmentFresh, otherDepartmentReason: 'Golden May QA snapshot has only the target May department.' },
  sqlReadback, sqlEvidence: sqlEvidence || null,
  evidence: { trace: existsSync(path.join(runDir, 'traces', 'g82-b-primary-post-freeze-recovery.zip')) ? 'traces/g82-b-primary-post-freeze-recovery.zip' : null, screenshots: [
    'screenshots/g82-b-primary-frozen-before-change.png','screenshots/g82-b-primary-e3-post-freeze-allowance.png',
    'screenshots/g82-b-primary-p2-outdated-frozen.png','screenshots/g82-b-primary-p12-outdated-refusal.png',
    'screenshots/g82-b-primary-p10-transmit-refused.png','screenshots/g82-b-primary-p10-generation-refused.png',
    'screenshots/g82-b-primary-p11-close-block.png','screenshots/g82-b-primary-successor-frozen.png',
    'screenshots/g82-b-primary-p12-successor-ready.png','screenshots/g82-b-primary-p10-successor-transmitted.png',
    'screenshots/g82-b-primary-p11-closed.png','screenshots/g82-b-primary-old-run-retained.png',
  ] },
  result: stepError === undefined ? 'PASS' : errorSummary(stepError),
}
const dataPath = path.join(runDir, 'data', 'g82-b-primary.json')
mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
const tracePath = path.join(runDir, 'traces', 'g82-b-primary-post-freeze-recovery.zip')
if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, {
  identifiers: people.flatMap((person) => [person.nameAr, person.jobNumber, person.personId, person.employeeNumber ?? '']),
})
writeFileSync(dataPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ case: 'primary', passed: stepError === undefined && productFindings.length === 0, result: path.relative(runDir, dataPath).split(path.sep).join('/'), sqlEvidence: sqlEvidence || null, failure: stepError === undefined ? null : errorSummary(stepError) })}\n`)
