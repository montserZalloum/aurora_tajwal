import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as p10 from '../../../../../../tools/e2e/actions/p10.js'
import * as p11 from '../../../../../../tools/e2e/actions/p11.js'
import * as p12 from '../../../../../../tools/e2e/actions/p12.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string; employeeNumber?: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpb_transmitted', 'tajwal_qa_gdpb_transmitted_trace', 'tajwal_qa_gdpb_d1_transmitted', 'tajwal_qa_gdpb_d1_transmitted10', 'tajwal_qa_gdpb_d1_transmittedfull'].includes(config.expectedDb ?? '')) throw new HarnessError('CONFIGURATION', 'G-82 transmitted recovery needs the transmitted clone.')
const runDir = config.runDir
const month = '2026-05'
const scope = (JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId: string }).departmentId
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Person[]
const person = people.find(row => row.alias === 'D05')!
const redactions = people.flatMap(row => [row.nameAr, row.jobNumber, row.personId, row.employeeNumber ?? '']).filter(Boolean)
const payrollLogin = 'QA-GOLD05-PAYROLL'
const hrLogin = 'QA-GOLD05-HR'
const note = 'G-82 QA: reviewed signed May net difference after the personal allowance change; carry to a later G-19 period.'
const recordPath = path.join(runDir, 'data', 'g82-b-transmitted.json')
const data = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, any>
const signedDelta = String(data.difference?.row?.signedDelta ?? '')
const differenceId = String(data.difference?.row?.id ?? '')
if (!/^-?\d+\.\d{4}$/.test(signedDelta) || !differenceId) throw new HarnessError('CONFIGURATION', 'The open difference record is missing its safe signed delta or key.')
function q(v: string) { return `'${v.replaceAll("'", "''")}'` }
function sqlRead() {
  const hash = createHash('md5').update(person.jobNumber).digest('hex')
  const sql = `WITH target AS (SELECT d.* FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(hash)} AND trim(d.period_ref)=${q(month)} ORDER BY d.created_at DESC LIMIT 1)
SELECT json_build_object('status',d.status,'signedDelta',d.signed_delta::numeric(18,4)::text,'notePresent',length(trim(COALESCE(d.note,'')))>=3,'reasonPresent',d.reason_code_id IS NOT NULL,'acknowledgedByPresent',d.acknowledged_by IS NOT NULL,'oldFileHash',f.sha256,'oldFileStatus',f.status,'oldFileTotal',f.total::numeric(18,2)::text,'events',(SELECT COALESCE(json_agg(json_build_object('action',de.action,'actorPresent',de.actor_id IS NOT NULL,'reasonPresent',de.reason_code_id IS NOT NULL,'notePresent',length(trim(COALESCE(de.note,'')))>=3) ORDER BY de.created_at),'[]'::json) FROM payroll_transmitted_difference_event de WHERE de.transmitted_difference_id=d.id))::text FROM target d JOIN payment_file f ON f.id=d.transmitted_file_id`
  const evidence = readonlyQuery(sql, { name: 'g82-b-transmitted-recovery-readback', config })
  return { result: JSON.parse(evidence.result), evidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}
function eligibleUntransmittedAliases() {
  const values = people.map(row => `(${q(row.alias)},${q(createHash('md5').update(row.jobNumber).digest('hex'))})`).join(',')
  const evidence = readonlyQuery(`WITH target(alias,person_hash) AS (VALUES ${values}), latest AS (SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=${q(scope)} AND ap.year_month=${q(month)} AND r.version_kind='payment' ORDER BY r.sequence DESC LIMIT 1) SELECT target.alias FROM target JOIN person p ON md5(p.master_job_number)=target.person_hash JOIN payslip ps ON ps.person_id=p.id WHERE ps.payroll_run_id=(SELECT id FROM latest) AND ps.status='computed' AND ps.net>0 AND target.alias<>'D05' ORDER BY target.alias`,{name:'g82-b-transmitted-recovery-eligible-aliases',config})
  const aliases = evidence.result.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^D\d{2}$/.test(x))
  return { aliases, evidence:path.relative(runDir,evidence.path).split(path.sep).join('/') }
}
function auditRead() {
  const hash=createHash('md5').update(person.jobNumber).digest('hex')
  const sql=`WITH target_person AS (SELECT p.id,ec.id AS contract_id FROM person p JOIN employment_contract ec ON ec.person_id=p.id WHERE md5(p.master_job_number)=${q(hash)} ORDER BY ec.effective_from DESC LIMIT 1), writes AS (SELECT ae.action,ae.actor_role,ae.actor_id IS NOT NULL AS actor_present,ae.reason IS NOT NULL AND length(trim(ae.reason))>=3 AS reason_present,ae.before->>'amount' AS before_amount,ae.after->>'amount' AS after_amount FROM audit_event ae JOIN target_person tp ON ae.entity_id=tp.contract_id WHERE ae.entity_type='employment_contract' AND ae.at>=now()-interval '8 hours' AND (ae.after ? 'amount' OR ae.before ? 'amount')), inputs AS (SELECT e.operation,e.actor_id IS NOT NULL AS actor_present,e.source_table,e.period_ref FROM payroll_run_input_change_event e JOIN payroll_run r ON r.id=e.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month=${q(month)} AND e.recorded_at>=now()-interval '8 hours'), ack AS (SELECT de.action,de.actor_id IS NOT NULL AS actor_present,de.reason_code_id IS NOT NULL AS reason_present,de.note IS NOT NULL AND length(trim(de.note))>=3 AS note_present FROM payroll_transmitted_difference_event de JOIN payroll_transmitted_difference d ON d.id=de.transmitted_difference_id JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(hash)} AND trim(d.period_ref)=${q(month)}) SELECT json_build_object('allowanceWrites',(SELECT COALESCE(json_agg(json_build_object('action',action,'actorRole',actor_role,'actorPresent',actor_present,'reasonPresent',reason_present,'beforeAmount',before_amount,'afterAmount',after_amount) ORDER BY action),'[]'::json) FROM writes),'inputChangeEvents',(SELECT COALESCE(json_agg(json_build_object('operation',operation,'actorPresent',actor_present,'sourceTable',source_table,'period',period_ref) ORDER BY operation),'[]'::json) FROM inputs),'acknowledgementEvents',(SELECT COALESCE(json_agg(json_build_object('action',action,'actorPresent',actor_present,'reasonPresent',reason_present,'notePresent',note_present) ORDER BY action),'[]'::json) FROM ack))::text`
  const evidence=readonlyQuery(sql,{name:'g82-b-transmitted-audit-readback',config})
  return {result:JSON.parse(evidence.result),evidence:path.relative(runDir,evidence.path).split(path.sep).join('/')}
}
async function mask(page: import('playwright-core').Page) {
  await page.addStyleTag({ content: '[data-testid*="person"],[data-testid="p10-row"],[data-testid="p12-slip-row"],[data-testid="p11-transmitted-difference-row"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}' }).catch(() => undefined)
  for (const value of redactions.filter(x => x.length >= 4)) {
    const nodes = page.getByText(value, { exact: true })
    for (let i=0;i<await nodes.count();i++) await nodes.nth(i).evaluate(el=>{const n=el as HTMLElement;n.style.color='transparent';n.style.backgroundColor='#111827';n.style.textShadow='none'}).catch(()=>undefined)
  }
}
async function shot(page: import('playwright-core').Page, name: string) {
  await mask(page); const target=path.join(runDir,'screenshots',name); mkdirSync(path.dirname(target),{recursive:true,mode:0o700}); await page.screenshot({path:target,fullPage:true,animations:'disabled'})
}
function summarize(error: unknown) { return error instanceof ProductError ? { class:'product',status:error.status??null,code:error.code,message:error.message.replace(/\s+/g,' ').slice(0,200) } : error instanceof HarnessError ? { class:'harness',kind:error.kind,message:error.message.replace(/\s+/g,' ').slice(0,200) } : { class:'uncertain',kind:error instanceof Error ? error.name:'unknown',message:error instanceof Error ? error.message.replace(/\s+/g,' ').slice(0,200) : String(error).slice(0,200) } }
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser,{config,userId:payrollLogin})
const hrContext = await createContext(browser,{config,userId:hrLogin})
const traceDir = path.join(runDir,'traces')
const payrollTrace = path.join(traceDir,'g82-b-transmitted-acknowledgement-recovery-payroll.zip')
const hrTrace = path.join(traceDir,'g82-b-transmitted-acknowledgement-recovery-hr.zip')
mkdirSync(traceDir,{recursive:true,mode:0o700})
await payrollContext.tracing.startChunk({title:'G-82 transmitted difference acknowledgement and recovery payroll path'})
await hrContext.tracing.startChunk({title:'G-82 transmitted difference permission and recovery HR path'})
let result: Record<string,unknown> = {}
let failure: unknown
try {
  const payroll = await loginAs(payrollContext,payrollLogin,config)
  const hr = await loginAs(hrContext,hrLogin,config)
  await mask(payroll); await mask(hr)
  const beforeAck = sqlRead()
  const readiness = await p11.readReadiness(payroll,{month,scope},{config})
  let closeRefusalStatus: number | null = null
  const reasonQuery = readonlyQuery(`SELECT id,name_ar FROM reason_code WHERE domain='payroll' AND name_ar='إقرار فارق وعاء الضمان' AND retired_at IS NULL LIMIT 1`,{name:'g82-b-transmitted-ack-reason',config})
  const [reasonCodeId,reasonLabel] = reasonQuery.result.trim().split('\t')
  if (!reasonCodeId || !reasonLabel) throw new HarnessError('DATABASE_GUARD','P-11 settlement acknowledgement reason was not present.')
  const unauthorized = await hr.request.post(`${config.apiUrl}/api/payroll/transmitted-differences/${encodeURIComponent(differenceId)}/acknowledge`,{data:{reason_code_id:reasonCodeId,note:note},timeout:config.timeoutMs})
  if (unauthorized.status()!==403) throw new ProductError('UI_FEEDBACK_MISMATCH','A user without payroll.settlement.settle was not denied acknowledgement.',{status:unauthorized.status(),payload:await unauthorized.text()})
  if (beforeAck.result.status==='open') {
    const openRow=readiness.transmittedDifferences.find(row=>String((row as Record<string,unknown>).id??'')===differenceId)
    if(!openRow||!String((openRow as Record<string,unknown>).text??'').includes(signedDelta)) throw new HarnessError('AUTOMATION','P-11 did not display the open signed difference for alias B.')
    await shot(payroll,'g82-b-transmitted-open-difference.png')
    const periodIdResult=readonlyQuery(`SELECT id FROM accounting_period WHERE department_id=${q(scope)} AND year_month=${q(month)} LIMIT 1`,{name:'g82-b-transmitted-close-period',config})
    const periodId=periodIdResult.result.trim()
    const closeRefusal=await payroll.request.post(`${config.apiUrl}/api/payroll/periods/${encodeURIComponent(periodId)}/propose-close`,{data:{reason_code_id:null,note:null},timeout:config.timeoutMs})
    closeRefusalStatus=closeRefusal.status()
    if(closeRefusalStatus<400) throw new ProductError('UI_FEEDBACK_MISMATCH','P-11 accepted a close proposal while the transmitted difference remained open.')
    const ack=await p11.acknowledgeTransmittedDifference(payroll,{month,scope,person:person.jobNumber,differencePeriod:month,signedDelta,reason:reasonLabel,note,differenceId},{config})
    if(!ack.acknowledged) throw new HarnessError('AUTOMATION','Payroll acknowledgement did not return success.')
    await shot(payroll,'g82-b-transmitted-acknowledged.png')
  } else if(beforeAck.result.status!=='acknowledged') {
    throw new HarnessError('DATABASE_GUARD',`Transmitted difference has unexpected status ${String(beforeAck.result.status)}.`)
  }
  const p12Difference = await p12.readTransmittedDifferenceRefusal(payroll,{person:person.jobNumber,month},{config})
  const p12Ready = await p12.readRunReadiness(payroll,{person:person.jobNumber,month},{config})
  if (p12Ready.outdatedFrozen) throw new ProductError('UI_FEEDBACK_MISMATCH','P-12 still reports the successor run outdated after recovery.')
  const eligible=eligibleUntransmittedAliases()
  const settlePeople=people.filter(row=>eligible.aliases.includes(row.alias))
  const otherSettlements=settlePeople.length ? await p12.settle(payroll,{month,aliases:settlePeople.map(row=>row.jobNumber)},{config}) : []
  const p10Channel = {scope:month,channel:'cash' as const}
  const rows = await p10.readInstructions(payroll,p10Channel,{config})
  let filled=0
  for(const row of settlePeople){
    if(!rows.rows.some(item=>JSON.stringify(item).includes(row.jobNumber))) continue
    try { await p10.fillChannelData(payroll,{...p10Channel,instruction:row.jobNumber,fields:{voucher_no:`SYNTHETIC-G82B-RECOVERY-${row.alias}`,cashier_id:'QA-G82B-CASHIER',signature_key:`SYNTHETIC-G82B-ONLY-RECOVERY-${row.alias}`}},{config}); filled++ }
    catch(error){ if(!(error instanceof HarnessError)||error.kind!=='SELECTOR_NOT_FOUND') throw error }
  }
  const file = await p10.generateFile(payroll,p10Channel,{config})
  const body = file.json as Record<string,unknown>
  if(Number(body.instruction_count??0)<1) throw new HarnessError('DATABASE_GUARD','P-10 did not generate instructions for the newly settled aliases.')
  const transmitted = await p10.transmit(payroll,p10Channel,{config})
  const p11Ready = await p11.readReadiness(payroll,{month,scope},{config})
  if (!p11Ready.proposeEnabled) throw new ProductError('UI_FEEDBACK_MISMATCH','P-11 did not enable close proposal after acknowledgement and successor settlement.')
  await p11.propose(payroll,{month,scope},{config})
  await p11.approve(hr,{month,scope},{config})
  const closed = await p11.readReadiness(hr,{month,scope},{config})
  if (!/^(?:مغلق|مقفل|مغلقة|مقفلة)$/.test(closed.status)) throw new HarnessError('AUTOMATION','P-11 did not close the period with the independent approver.')
  await shot(hr,'g82-b-transmitted-closed.png')
  const sql = sqlRead()
  if (sql.result.status!=='acknowledged'||!sql.result.notePresent||!sql.result.reasonPresent||!sql.result.acknowledgedByPresent||sql.result.oldFileHash!==data.initial.oldTransfer.sha256||sql.result.oldFileStatus!=='transmitted') throw new ProductError('UI_FEEDBACK_MISMATCH','Acknowledgement audit or original transmitted file changed unexpectedly.',{payload:sql.result})
  const audit=auditRead()
  result = { openDifferenceDisplayed:beforeAck.result.status==='open'||Boolean(data.evidence?.screenshots?.includes('screenshots/g82-b-transmitted-open-difference.png')),closeProposalRefusedStatus:closeRefusalStatus,unauthorizedAcknowledgementStatus:unauthorized.status(),acknowledgement:{status:'acknowledged',reasonLabel,notePresent:true},p12:{blockedBNotRepaid:Boolean(p12Difference.visible),otherEligiblePeopleSettled:otherSettlements.length,eligibleAliases:eligible.aliases,eligibilityEvidence:eligible.evidence,readiness:p12Ready.readinessText},p10:{generatedStatus:file.status,instructionCount:body.instruction_count??null,total:body.total??null,filledChannelRows:filled,transmitStatus:transmitted.status},closeStatus:closed.status,oldFileUnchanged:true,sql:sql.result,audit:audit.result,auditEvidence:audit.evidence,sqlEvidence:sql.evidence }
} catch(error) { failure=error }
finally {
  for (const [context,target] of [[payrollContext,payrollTrace],[hrContext,hrTrace]] as const) {
    try { await context.tracing.stopChunk({path:target}); sanitizeTraceArchive(target,{identifiers:redactions}) } catch {}
  }
  await closeContext(hrContext);await closeContext(payrollContext);await browser.close()
}
const sql = failure ? null : sqlRead()
const audit = failure ? null : auditRead()
data.difference = { ...data.difference, ...result, final: sql?.result ?? data.difference.row, outstandingForG19:sql?.result.status==='acknowledged' }
data.evidence = { ...data.evidence, traces: [...new Set([data.evidence?.trace, payrollTrace, hrTrace].filter(Boolean).map(value => typeof value === 'string' && value.includes(runDir) ? path.relative(runDir,value).split(path.sep).join('/') : value))] }
data.audit = failure ? data.audit : audit?.result
data.result = failure ? summarize(failure) : { class:'product',reason:'successor allowance-only delta mismatch; recovery acknowledgement and close path completed',expectedDelta:data.allowance.independentSignedDelta,actualDelta:data.successor.netDelta }
if(sql) data.sqlEvidence = sql.evidence
writeFileSync(recordPath,`${JSON.stringify(data,null,2)}\n`,{mode:0o600})
process.stdout.write(`${JSON.stringify({case:'transmitted-recovery',passed:!failure,failure:failure?summarize(failure):null,result})}\n`)
