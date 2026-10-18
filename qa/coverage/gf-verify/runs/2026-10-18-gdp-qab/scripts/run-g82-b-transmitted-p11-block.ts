import { createHash } from 'node:crypto'
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import path from 'node:path'
import * as p11 from '../../../../../../tools/e2e/actions/p11.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext,createContext,launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase,loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
type Person={alias:string;jobNumber:string;personId:string;nameAr:string;employeeNumber?:string}
const config=loadConfig();assertGuardedDatabase(config)
if(!['tajwal_qa_gdpb_transmitted','tajwal_qa_gdpb_transmitted_trace'].includes(config.expectedDb??''))throw new HarnessError('CONFIGURATION','Requires transmitted clone.')
const runDir=config.runDir,month='2026-05',scope=(JSON.parse(readFileSync(path.join(config.worktree,'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'),'utf8')) as {departmentId:string}).departmentId
const people=JSON.parse(readFileSync(path.join(config.worktree,'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'),'utf8')) as Person[]
const redactions=people.flatMap(p=>[p.nameAr,p.jobNumber,p.personId,p.employeeNumber??'']).filter(x=>x.length>=4)
function q(v:string){return `'${v.replaceAll("'","''")}'`}
function clean(value:any):any{if(typeof value==='string'){for(const redaction of redactions)value=value.split(redaction).join('[alias]');return value}if(Array.isArray(value))return value.map(clean);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v)]));return value}
async function mask(page:import('playwright-core').Page){await page.addStyleTag({content:'[data-testid="p11-row"],[data-testid="p11-transmitted-difference-row"],main input{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}'}).catch(()=>undefined);for(const v of redactions){const found=page.getByText(v,{exact:true});for(let i=0;i<await found.count();i++)await found.nth(i).evaluate(e=>{const n=e as HTMLElement;n.style.color='transparent';n.style.backgroundColor='#111827';n.style.textShadow='none'}).catch(()=>undefined)}}
const browser=await launchBrowser(config),payrollCtx=await createContext(browser,{config,userId:'QA-GOLD05-PAYROLL'}),hrCtx=await createContext(browser,{config,userId:'QA-GOLD05-HR'}),traceDir=path.join(runDir,'traces'),payrollTrace=path.join(traceDir,'g82-b-transmitted-p11-close-block-payroll.zip'),hrTrace=path.join(traceDir,'g82-b-transmitted-p11-close-block-hr.zip')
mkdirSync(traceDir,{recursive:true,mode:0o700});await payrollCtx.tracing.startChunk({title:'G-82 P-11 close proposal block after transmitted acknowledgement'});await hrCtx.tracing.startChunk({title:'G-82 P-11 independent approver view'})
try{
 const payroll=await loginAs(payrollCtx,'QA-GOLD05-PAYROLL',config),hr=await loginAs(hrCtx,'QA-GOLD05-HR',config)
 const readiness=await p11.readReadiness(payroll,{month,scope},{config})
 await mask(payroll);const screenshot=path.join(runDir,'screenshots','g82-b-transmitted-p11-after-ack-block.png');await payroll.screenshot({path:screenshot,fullPage:true,animations:'disabled'})
 const hash=createHash('md5').update(people.find(p=>p.alias==='D05')!.jobNumber).digest('hex')
 const period=readonlyQuery(`SELECT id FROM accounting_period WHERE department_id=${q(scope)} AND year_month=${q(month)} LIMIT 1`,{name:'g82-b-transmitted-period-id-close-check',config}).result.trim()
 const response=await payroll.request.post(`${config.apiUrl}/api/payroll/periods/${encodeURIComponent(period)}/propose-close`,{data:{reason_code_id:null,note:null},timeout:config.timeoutMs})
 const payload=await response.json().catch(()=>({})) as Record<string,unknown>,error=(payload.error&&typeof payload.error==='object'?payload.error:payload) as Record<string,unknown>,details=(error.details&&typeof error.details==='object'?error.details:{}) as Record<string,unknown>
 const personSql=readonlyQuery(`SELECT d.status,d.signed_delta::numeric(18,4)::text,(d.acknowledged_by IS NOT NULL)::text FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(hash)} AND trim(d.period_ref)=${q(month)} ORDER BY d.created_at DESC LIMIT 1`,{name:'g82-b-transmitted-close-readback',config}).result.split('\t')
 const result=clean({periodStatus:readiness.status,workflow:readiness.workflow,paymentRun:readiness.paymentRun,proposeEnabled:readiness.proposeEnabled,approveEnabled:readiness.approveEnabled,transmittedDifferenceCount:readiness.transmittedDifferences.length,transmittedDifferenceSummary:readiness.transmittedDifferenceSummary,proposalRefused:{status:response.status(),code:error.code??null,reason:details.reason??error.reason??null,messageAr:error.messageAr??error.message_ar??null},difference:{status:personSql[0],signedDelta:personSql[1],acknowledged:personSql[2]==='true'},approverUser:'QA-GOLD05-HR'})
 const dataPath=path.join(runDir,'data','g82-b-transmitted.json'),data=JSON.parse(readFileSync(dataPath,'utf8')) as Record<string,any>
 data.difference.closeAfterAcknowledgement=result
 data.difference.p10GenerationRefusal=JSON.parse(readFileSync(path.join(runDir,'data','g82-b-transmitted-p10.json'),'utf8'))
 if(response.status()<400) data.result={class:'product',reason:'close proposal accepted despite P-10 blocked'}
 else data.result={class:'product',reason:'acknowledgement completed but P-10 refuses successor generation with payroll_transmitted_difference_already_disbursed; close remains blocked',expectedDelta:data.allowance.independentSignedDelta,actualDelta:data.successor.netDelta}
 writeFileSync(dataPath,JSON.stringify(data,null,2)+'\n',{mode:0o600})
 process.stdout.write(JSON.stringify(result)+'\n')
 await hr.close().catch(()=>undefined)
}finally{for(const [context,target] of [[payrollCtx,payrollTrace],[hrCtx,hrTrace]] as const){try{await context.tracing.stopChunk({path:target});sanitizeTraceArchive(target,{identifiers:redactions})}catch{}}await closeContext(hrCtx);await closeContext(payrollCtx);await browser.close()}
