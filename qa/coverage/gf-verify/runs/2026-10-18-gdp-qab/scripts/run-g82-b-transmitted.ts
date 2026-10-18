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
type Run = { id: string; sequence: number; status: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpb_transmitted', 'tajwal_qa_gdpb_transmitted_trace', 'tajwal_qa_gdpb_d1_transmitted', 'tajwal_qa_gdpb_d1_transmitted10', 'tajwal_qa_gdpb_d1_transmittedfull'].includes(config.expectedDb ?? '')) throw new HarnessError('CONFIGURATION', 'G-82 transmitted case requires its isolated transmitted clone.')
const runDir = config.runDir
const month = '2026-05'
const scope = (JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId: string }).departmentId
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((row) => row.alias === 'D05')
if (!person || !scope) throw new HarnessError('CONFIGURATION', 'Golden May scope or alias B is missing.')
const payrollLogin = 'QA-GOLD05-PAYROLL'
const hrLogin = 'QA-GOLD05-HR'
const redactions = people.flatMap((row) => [row.nameAr, row.jobNumber, row.personId, row.employeeNumber ?? '']).filter(Boolean)
const syntheticCashier = 'QA-G82B-CASHIER'
const runMarker = 'SYNTHETIC-G82B-TRANSMITTED'
const acknowledgementNote = 'G-82 QA: reviewed signed May difference against the amended personal allowance; recorded for later G-19 linkage.'
let oldRun: Run | null = null
let newRun: Run | null = null
let operation: 'amend' | 'create' | null = null
let allowanceAmount = ''
let allowanceDelta = ''
let oldNet = ''
let newNet = ''
let expectedDelta = ''
let actualDelta = ''
let oldTransfer: Record<string, unknown> | null = null
let difference: Record<string, unknown> | null = null
let openReadiness: Record<string, unknown> | null = null
let acknowledgement: Record<string, unknown> | null = null
let unauthorizedAckStatus: number | null = null
let p12Readiness: Record<string, unknown> | null = null
let p12DifferenceRefusal: Record<string, unknown> | null = null
let initialP10File: Record<string, unknown> | null = null
let recoveredP10File: Record<string, unknown> | null = null
let closeStatus = ''
let sqlEvidence = ''
let stepError: unknown
function q(value: string) { return `'${value.replaceAll("'", "''")}'` }
function cents4(value: string): bigint {
  const text = value.replaceAll(',', '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).match(/-?\d+(?:\.\d+)?/)?.[0]
  if (!text) throw new HarnessError('AUTOMATION', 'Could not parse a four-decimal amount.')
  const negative = text.startsWith('-'); const parts = text.replace(/^-/, '').split('.')
  const result = BigInt(parts[0]) * 10000n + BigInt((parts[1] ?? '').padEnd(4, '0').slice(0, 4))
  return negative ? -result : result
}
function fmt4(n: bigint) { const sign = n < 0 ? '-' : ''; const v = n < 0 ? -n : n; return `${sign}${v / 10000n}.${String(v % 10000n).padStart(4, '0')}` }
function clean<T>(value: T): T {
  if (typeof value === 'string') {
    let result = value
    for (const item of redactions) if (item.length >= 4) result = result.split(item).join('[alias B]')
    return result as T
  }
  if (Array.isArray(value)) return value.map(clean) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, clean(v)])) as T
  return value
}
async function mask(page: import('playwright-core').Page) {
  await page.addStyleTag({ content: '[data-testid*="person"],[data-testid="p10-row"],[data-testid="p12-slip-row"],[data-testid="p11-transmitted-difference-row"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}[data-testid*="person"] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;filter:blur(12px)!important}' }).catch(() => undefined)
  for (const value of redactions.filter(x => x.length >= 4)) {
    const nodes = page.getByText(value, { exact: true })
    for (let i = 0; i < await nodes.count(); i++) await nodes.nth(i).evaluate(el => { const n = el as HTMLElement; n.style.color = 'transparent'; n.style.backgroundColor = '#111827'; n.style.textShadow = 'none' }).catch(() => undefined)
  }
}
async function screenshot(page: import('playwright-core').Page, name: string) {
  await mask(page)
  const target = path.join(runDir, 'screenshots', name)
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  await page.screenshot({ path: target, fullPage: true, animations: 'disabled' })
  return path.relative(runDir, target).split(path.sep).join('/')
}
function apiError(error: unknown) {
  if (error instanceof ProductError) return { class: 'product', status: error.status ?? null, code: error.code, message: error.message.replace(/\s+/g, ' ').slice(0, 200) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind, message: error.message.replace(/\s+/g, ' ').slice(0, 200) }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}
function periodId(): string {
  const evidence = readonlyQuery(`SELECT id FROM accounting_period WHERE department_id=${q(scope)} AND year_month=${q(month)} LIMIT 1`, { name: 'g82-b-transmitted-period-id', config })
  sqlEvidence = path.relative(runDir, evidence.path).split(path.sep).join('/')
  return evidence.result.trim()
}
function readDifference(): Record<string, unknown> {
  const hash = createHash('md5').update(person!.jobNumber).digest('hex')
  const sql = `WITH target AS (SELECT d.* FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(hash)} AND trim(d.period_ref)=${q(month)} ORDER BY d.created_at DESC LIMIT 1)
SELECT COALESCE((SELECT json_build_object('signedDelta',d.signed_delta::numeric(18,4)::text,'oldNet',d.old_net::numeric(18,4)::text,'newNet',d.new_net::numeric(18,4)::text,'status',d.status,'acknowledgedByPresent',d.acknowledged_by IS NOT NULL,'notePresent',length(trim(COALESCE(d.note,'')))>=3,'reasonPresent',d.reason_code_id IS NOT NULL,'id',d.id,'oldFileStatus',f.status,'oldFileHash',f.sha256,'oldFileTotal',f.total::numeric(18,2)::text) FROM target d JOIN payment_file f ON f.id=d.transmitted_file_id),'{}'::json)::text`
  const evidence = readonlyQuery(sql, { name: 'g82-b-transmitted-difference-readback', config })
  sqlEvidence = path.relative(runDir, evidence.path).split(path.sep).join('/')
  return JSON.parse(evidence.result)
}
function readOldFile(): Record<string, unknown> {
  const evidence = readonlyQuery(`SELECT COALESCE(json_build_object('status',status,'sha256',sha256,'total',total::numeric(18,2)::text,'instructionCount',instruction_count),'{}'::json)::text FROM payment_file WHERE scope_ref=${q(month)} AND status='transmitted' ORDER BY generated_at DESC LIMIT 1`, { name: 'g82-b-transmitted-original-file-readback', config })
  sqlEvidence = path.relative(runDir, evidence.path).split(path.sep).join('/')
  return JSON.parse(evidence.result || '{}')
}
function readAudit(): Record<string, unknown> {
  const hash = createHash('md5').update(person!.jobNumber).digest('hex')
  const sql = `WITH target_person AS (SELECT p.id,ec.id AS contract_id FROM person p JOIN employment_contract ec ON ec.person_id=p.id WHERE md5(p.master_job_number)=${q(hash)} ORDER BY ec.effective_from DESC LIMIT 1), events AS (
SELECT ae.action,ae.actor_role,ae.actor_id IS NOT NULL AS actor_present,ae.reason IS NOT NULL AND length(trim(ae.reason))>=3 AS reason_present,ae.reason_code_id IS NOT NULL AS reason_code_present,ae.before,ae.after
FROM audit_event ae JOIN target_person tp ON ae.entity_id=tp.contract_id WHERE ae.entity_type='employment_contract' AND ae.at>=now()-interval '8 hours' AND (ae.after ? 'amount' OR ae.before ? 'amount')),
input_events AS (SELECT e.operation,e.actor_id IS NOT NULL AS actor_present,e.source_table,e.period_ref FROM payroll_run_input_change_event e JOIN payroll_run r ON r.id=e.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month=${q(month)} AND e.recorded_at>=now()-interval '8 hours'),
ack AS (SELECT d.status,d.acknowledged_by IS NOT NULL AS actor_present,d.reason_code_id IS NOT NULL AS reason_present,length(trim(COALESCE(d.note,'')))>=3 AS note_present FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(hash)} AND trim(d.period_ref)=${q(month)} ORDER BY d.created_at DESC LIMIT 1)
SELECT json_build_object('allowanceWrites',(SELECT COALESCE(json_agg(json_build_object('action',action,'actorRole',actor_role,'actorPresent',actor_present,'reasonPresent',reason_present,'beforeAmount',before->>'amount','afterAmount',after->>'amount') ORDER BY action),'[]'::json) FROM events),'inputChangeEvents',(SELECT COALESCE(json_agg(json_build_object('operation',operation,'actorPresent',actor_present,'sourceTable',source_table,'period',period_ref) ORDER BY operation),'[]'::json) FROM input_events),'acknowledgement',(SELECT row_to_json(ack) FROM ack))::text`
  const evidence = readonlyQuery(sql, { name: 'g82-b-transmitted-audit-readback', config })
  sqlEvidence = path.relative(runDir, evidence.path).split(path.sep).join('/')
  return JSON.parse(evidence.result)
}
function eligibleUntransmittedAliases() {
  const values = people.map(row => `(${q(row.alias)},${q(createHash('md5').update(row.jobNumber).digest('hex'))})`).join(',')
  const evidence = readonlyQuery(`WITH target(alias,person_hash) AS (VALUES ${values}), latest AS (SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=${q(scope)} AND ap.year_month=${q(month)} AND r.version_kind='payment' ORDER BY r.sequence DESC LIMIT 1) SELECT target.alias FROM target JOIN person p ON md5(p.master_job_number)=target.person_hash JOIN payslip ps ON ps.person_id=p.id WHERE ps.payroll_run_id=(SELECT id FROM latest) AND ps.status='computed' AND ps.net>0 AND target.alias<>'D05' ORDER BY target.alias`, { name: 'g82-b-transmitted-recovery-eligible-aliases', config })
  const aliases = evidence.result.split(/\r?\n/).map(row => row.trim()).filter(row => /^D\d{2}$/.test(row))
  return { aliases, evidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
const hrContext = await createContext(browser, { config, userId: hrLogin })
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  const hr = await loginAs(hrContext, hrLogin, config)
  await mask(payroll); await mask(hr)
  await step(payroll, {
    name: 'G-82 already-transmitted allowance change preserves money and records an acknowledged difference',
    actor: 'HR writes E-3; payroll settles, transmits and acknowledges; HR independently approves close.',
    screen: 'E-3 → P-2 → P-12 → P-10 → P-11 → P-7',
    action: 'Transmit alias B’s frozen May settlement, change the personal allowance, recompute and freeze, verify the signed difference and permission gate, acknowledge with reason and note, complete recovery, and close with a second user.',
    expected: 'The old transfer remains unchanged; the signed delta equals the independent allowance change; close is blocked until payroll acknowledgement; the difference remains available to G-19.',
    observed: () => `Expected signed difference ${expectedDelta || '—'}; observed ${difference?.signedDelta ?? '—'}; P-11 ${closeStatus || 'open'}.`,
  }, async () => {
    const contracts = await e3.readContracts(hr, { person: person!.jobNumber, asOf: '2026-05-01' }, { config })
    if (contracts.contracts.length !== 1) throw new HarnessError('DATABASE_GUARD', 'Alias B does not have one active Golden May contract.')
    const contract = contracts.contracts[0]!.id
    const allowances = await e3.readAllowances(hr, { person: person!.jobNumber, contract, asOf: '2026-05-01' }, { config })
    const personal = allowances.allowances.find(row => /شخصي|personal/i.test(row.scope) && !/ملغى|void/i.test(row.validity))
    const start = await p2.runPayroll(payroll, { month, scope, stage: 'payment' }, { config })
    oldRun = { id: start.id, sequence: start.sequence, status: start.status.replace(/\s+/g, ' ').trim() }
    if (!/مكتمل/.test(start.status)) throw new HarnessError('DATABASE_GUARD', 'Baseline May payment run did not complete cleanly.')
    const baseline = await p4.readPayslip(payroll, { person: person!.jobNumber, month, version: oldRun.id }, { config })
    oldNet = baseline.net.replace(/,/g, '').match(/-?\d+\.\d{2,4}/g)?.at(-1) ?? ''
    if (!oldNet) throw new HarnessError('AUTOMATION', 'P-4 baseline net was not parseable.')
    const freeze = await p2.freezeRun(payroll, { runId: oldRun.id, sequence: oldRun.sequence, month, scope, reason: 'G-82 QA: freeze alias B May payment before the allowance edit.' }, { config })
    if (freeze.status !== 'frozen') throw new HarnessError('AUTOMATION', 'P-2 did not freeze the baseline run.')
    await screenshot(payroll, 'g82-b-transmitted-frozen.png')
    await p12.settlePerson(payroll, { person: person!.jobNumber, month }, { config })
    const channel = { scope: month, channel: 'cash' as const }
    const instructions = await p10.readInstructions(payroll, channel, { config })
    if (instructions.rows.some(row => JSON.stringify(row).includes(person!.jobNumber))) {
      await p10.fillChannelData(payroll, { ...channel, instruction: person!.jobNumber, fields: { voucher_no: `SYNTHETIC-G82B-OLD-${person!.alias}`, cashier_id: syntheticCashier, signature_key: `SYNTHETIC-G82B-ONLY-OLD-${person!.alias}` } }, { config })
    }
    const file = await p10.generateFile(payroll, channel, { config })
    const fileBody = file.json as Record<string, unknown>
    initialP10File = { status: file.status, count: fileBody.instruction_count ?? null, total: fileBody.total ?? null }
    const transmit = await p10.transmit(payroll, channel, { config })
    if (transmit.status < 200 || transmit.status >= 300) throw new HarnessError('AUTOMATION', 'P-10 did not transmit the initial B settlement.')
    oldTransfer = readOldFile()
    await screenshot(payroll, 'g82-b-transmitted-old-transfer.png')

    if (personal) {
      const oldAmount = cents4(personal.amount)
      const newAmount = oldAmount + 105263n
      allowanceAmount = fmt4(newAmount); allowanceDelta = '10.0000'; operation = 'amend'
      await e3.amendAllowance(hr, { person: person!.jobNumber, contract, allowance: personal.id, amount: allowanceAmount, effectiveFrom: '2026-05-01', reason: 'G-82 QA: amend B personal allowance after May transfer; signed difference oracle +10.0000.', asOf: '2026-05-01' }, { config })
    } else {
      allowanceAmount = '10.5263'; allowanceDelta = '10.0000'; operation = 'create'
      await e3.addAllowance(hr, { person: person!.jobNumber, contract, scope: 'personal', amount: allowanceAmount, validFrom: '2026-05-01', validTo: '2026-06-01', reason: 'G-82 QA: recurring B personal allowance added after May transfer; 5% configured tax leaves +10.0000 net.', note: 'G-82 lane B transmitted-difference recovery; BR-11 personal allowance is not prorated; seeded May tax bracket is 5%.' }, { config })
    }
    expectedDelta = allowanceDelta
    await screenshot(hr, 'g82-b-transmitted-e3-change.png')
    const successor = await p2.runPayroll(payroll, { month, scope, stage: 'payment' }, { config })
    newRun = { id: successor.id, sequence: successor.sequence, status: successor.status.replace(/\s+/g, ' ').trim() }
    if (newRun.sequence <= oldRun.sequence) throw new HarnessError('AUTOMATION', 'P-2 did not create a successor sequence after the post-freeze allowance edit.')
    const updated = await p4.readPayslip(payroll, { person: person!.jobNumber, month, version: newRun.id }, { config })
    newNet = updated.net.replace(/,/g, '').match(/-?\d+\.\d{2,4}/g)?.at(-1) ?? ''
    actualDelta = fmt4(cents4(newNet) - cents4(oldNet))
    const freezeNew = await p2.freezeRun(payroll, { runId: newRun.id, sequence: newRun.sequence, month, scope, reason: 'G-82 QA: freeze successor after transmitted allowance change.' }, { config })
    if (freezeNew.status !== 'frozen') throw new HarnessError('AUTOMATION', 'P-2 did not freeze the successor run.')
    await screenshot(payroll, 'g82-b-transmitted-successor-frozen.png')
    difference = readDifference()
    if (!difference.signedDelta || difference.signedDelta !== expectedDelta) throw new ProductError('UI_FEEDBACK_MISMATCH', 'Signed transmitted difference differs from the independent allowance delta.', { payload: { expectedDelta, actualNetDelta: actualDelta, difference } })
    if (actualDelta !== expectedDelta) throw new ProductError('UI_FEEDBACK_MISMATCH', 'Successor payslip net delta differs from the independent personal-allowance oracle.', { payload: { expectedDelta, actualDelta } })
    const readiness = await p11.readReadiness(payroll, { month, scope }, { config })
    openReadiness = clean({ status: readiness.status, transmittedDifferenceCount: readiness.transmittedDifferences.length, transmittedDifferenceSummary: readiness.transmittedDifferenceSummary, proposeEnabled: readiness.proposeEnabled, paymentRun: readiness.paymentRun, workflow: readiness.workflow })
    await screenshot(payroll, 'g82-b-transmitted-open-difference.png')
    const period = periodId()
    const refused = await payroll.request.post(`${config.apiUrl}/api/payroll/periods/${encodeURIComponent(period)}/propose-close`, { data: { reason_code_id: null, note: null }, timeout: config.timeoutMs })
    if (refused.status() < 400) throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-11 allowed close proposal while the transmitted difference was open.')
    const openRow = readonlyQuery(`SELECT id FROM payroll_transmitted_difference WHERE id=${q(String(difference.id))}`, { name: 'g82-b-transmitted-difference-id', config })
    const ackId = openRow.result.trim()
    const unauthorized = await hr.request.post(`${config.apiUrl}/api/payroll/transmitted-differences/${encodeURIComponent(ackId)}/acknowledge`, { data: { reason_code_id: null, note: acknowledgementNote }, timeout: config.timeoutMs })
    unauthorizedAckStatus = unauthorized.status()
    if (unauthorizedAckStatus !== 403) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The non-settlement user was not denied transmitted-difference acknowledgement.', { status: unauthorizedAckStatus, payload: await unauthorized.text() })
    const dialogOpener = payroll.getByTestId(`p11-acknowledge-difference-${ackId}`)
    if (await dialogOpener.count()) {
      await dialogOpener.click()
      const dialog = payroll.getByTestId('p11-acknowledge-difference-dialog')
      await dialog.waitFor({ state: 'visible' })
      const options = await dialog.getByTestId('p11-acknowledge-difference-reason').locator('option').evaluateAll(items => items.map(option => ({ value: (option as HTMLOptionElement).value, label: (option.textContent ?? '').trim() })))
      const selectedReason = options.find(item => item.value && /تغيّر|تغير|بيانات|مراجعة/.test(item.label)) ?? options.find(item => item.value)
      if (!selectedReason) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-11 did not offer an acknowledgement reason.')
      await dialog.getByRole('button', { name: /إلغاء|رجوع/ }).click().catch(() => payroll.keyboard.press('Escape'))
      const reason = selectedReason.label
      const ack = await p11.acknowledgeTransmittedDifference(payroll, { month, scope, person: person!.jobNumber, differencePeriod: month, signedDelta: expectedDelta, reason, note: acknowledgementNote, differenceId: String((difference as Record<string, unknown>).id ?? '') }, { config })
      acknowledgement = { status: ack.status, acknowledged: ack.acknowledged, reason: clean(reason), notePresent: acknowledgementNote.length >= 3 }
    } else {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'P-11 did not expose the open transmitted-difference acknowledgement control.')
    }
    p12Readiness = await p12.readRunReadiness(payroll, { person: person!.jobNumber, month }, { config })
    if (p12Readiness.outdatedFrozen) throw new HarnessError('AUTOMATION', 'P-12 still reports the successor run outdated after recovery.')
    p12DifferenceRefusal = await p12.readTransmittedDifferenceRefusal(payroll, { person: person!.jobNumber, month }, { config })
    if (!p12DifferenceRefusal.visible || !p12DifferenceRefusal.remedyVisible) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-12 did not keep the already-transmitted person blocked with the difference remedy after acknowledgement.')
    }
    const eligible = eligibleUntransmittedAliases()
    const settlePeople = people.filter(row => eligible.aliases.includes(row.alias))
    if (!settlePeople.length) throw new HarnessError('DATABASE', 'No other eligible people remained for successor settlement.')
    const otherSettlements = await p12.settle(payroll, { month, aliases: settlePeople.map(row => row.jobNumber) }, { config })
    if (otherSettlements.length !== settlePeople.length) throw new HarnessError('AUTOMATION', 'P-12 did not settle every other eligible person.')
    const readyChannel = { scope: month, channel: 'cash' as const }
    const rows = await p10.readInstructions(payroll, readyChannel, { config })
    let filledChannelRows = 0
    for (const row of settlePeople) {
      if (!rows.rows.some(item => JSON.stringify(item).includes(row.jobNumber))) continue
      try {
        await p10.fillChannelData(payroll, { ...readyChannel, instruction: row.jobNumber, fields: { voucher_no: `SYNTHETIC-G82B-RECOVERY-${row.alias}`, cashier_id: syntheticCashier, signature_key: `SYNTHETIC-G82B-ONLY-RECOVERY-${row.alias}` } }, { config })
        filledChannelRows += 1
      } catch (error) {
        if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_NOT_FOUND') throw error
      }
    }
    const recovered = await p10.generateFile(payroll, readyChannel, { config })
    const recoveredBody = recovered.json as Record<string, unknown>
    recoveredP10File = { status: recovered.status, count: recoveredBody.instruction_count ?? null, total: recoveredBody.total ?? null, filledChannelRows, p12OtherSettlements: otherSettlements.length, eligibleAliases: eligible.aliases, eligibilityEvidence: eligible.evidence }
    const recoveredTransmit = await p10.transmit(payroll, readyChannel, { config })
    if (recoveredTransmit.status < 200 || recoveredTransmit.status >= 300) throw new HarnessError('AUTOMATION', 'P-10 did not transmit the successor settlement after acknowledgement.')
    const ready = await p11.readReadiness(payroll, { month, scope }, { config })
    if (!ready.proposeEnabled) throw new HarnessError('AUTOMATION', 'P-11 did not become ready after the acknowledged difference and successor settlement.')
    const proposal = await p11.propose(payroll, { month, scope }, { config })
    if (proposal.status < 200 || proposal.status >= 300) throw new HarnessError('AUTOMATION', 'P-11 did not accept the close proposal after acknowledgement.')
    const approval = await p11.approve(hr, { month, scope }, { config })
    if (approval.status < 200 || approval.status >= 300) throw new HarnessError('AUTOMATION', 'A different user could not approve the P-11 proposal.')
    const closed = await p11.readReadiness(hr, { month, scope }, { config })
    closeStatus = closed.status
    if (!/^(?:مغلق|مقفل|مغلقة|مقفلة)$/.test(closeStatus)) throw new HarnessError('AUTOMATION', 'P-11 did not show May closed after second-user approval.')
    await screenshot(hr, 'g82-b-transmitted-closed.png')
    const final = readDifference()
    if (final.status !== 'acknowledged' || final.oldFileHash !== (oldTransfer as Record<string, unknown>).oldFileHash || !final.notePresent || !final.reasonPresent) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The acknowledgement or transmitted original file did not remain intact.', { payload: { final, oldTransfer } })
    difference = clean(final)
    const audit = readAudit()
    return { operation, oldNet, newNet, allowanceAmount, expectedDelta, actualDelta, signedDelta: final.signedDelta, unauthorizedAckStatus, acknowledgement, p12DifferenceRefusal, p12OtherSettlements: otherSettlements.length, closeStatus, oldTransferUnchanged: true, audit: clean(audit) }
  }, config, { evidence: 'full', evidenceKey: 'g82-b-transmitted-post-freeze-money-path' })
} catch (error) {
  stepError = error
} finally {
  await closeContext(hrContext); await closeContext(payrollContext); await browser.close()
}
let audit: Record<string, unknown> | null = null
if (oldRun && newRun) { try { audit = readAudit() } catch (error) { audit = { readbackError: apiError(error) } } }
const data = clean({
  case: 'already-transmitted allowance change', database: config.expectedDb, alias: 'B', month,
  initial: { oldSequence: oldRun?.sequence ?? null, oldRunStatus: oldRun?.status ?? null, p10File: initialP10File, oldTransfer },
  allowance: { operation, amountAfter: allowanceAmount, independentSignedDelta: expectedDelta, oracle: 'BR-11 personal allowance, no proration', proration: 'none' },
  successor: { sequence: newRun?.sequence ?? null, status: newRun?.status ?? null, baselineNet: oldNet, successorNet: newNet, netDelta: actualDelta, frozen: Boolean(newRun) },
  difference: { row: difference, openReadiness, unauthorizedAcknowledgementStatus: unauthorizedAckStatus, acknowledgement, p12Readiness, p12DifferenceRefusal, recoveredP10File, closeStatus, outstandingForG19: (difference as Record<string, unknown> | null)?.status === 'acknowledged' },
  audit, sqlEvidence,
  evidence: { trace: 'traces/g82-b-transmitted-post-freeze-money-path.zip', screenshots: ['screenshots/g82-b-transmitted-frozen.png','screenshots/g82-b-transmitted-old-transfer.png','screenshots/g82-b-transmitted-e3-change.png','screenshots/g82-b-transmitted-successor-frozen.png','screenshots/g82-b-transmitted-open-difference.png','screenshots/g82-b-transmitted-recovery.png','screenshots/g82-b-transmitted-closed.png'] },
  result: stepError === undefined ? 'PASS' : apiError(stepError),
})
const dataPath = path.join(runDir, 'data', 'g82-b-transmitted.json')
mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
const tracePath = path.join(runDir, 'traces', 'g82-b-transmitted-post-freeze-money-path.zip')
if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, { identifiers: redactions })
writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ case: 'transmitted', passed: stepError === undefined, data: path.relative(runDir, dataPath), failure: stepError === undefined ? null : apiError(stepError) })}\n`)
