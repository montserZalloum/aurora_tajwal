import { readFileSync,writeFileSync,mkdirSync } from 'node:fs'
import path from 'node:path'
import * as p10 from '../../../../../../tools/e2e/actions/p10.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext,createContext,launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase,loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError,ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
type Person={alias:string;jobNumber:string;nameAr:string;personId:string;employeeNumber?:string}
const config=loadConfig();assertGuardedDatabase(config)
if(!['tajwal_qa_gdpb_transmitted','tajwal_qa_gdpb_transmitted_trace'].includes(config.expectedDb??''))throw new HarnessError('CONFIGURATION','Requires transmitted clone.')
const runDir=config.runDir,month='2026-05',scope=(JSON.parse(readFileSync(path.join(config.worktree,'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'),'utf8')) as {departmentId:string}).departmentId
const people=JSON.parse(readFileSync(path.join(config.worktree,'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'),'utf8')) as Person[]
async function maskIdentity(page:import('playwright-core').Page){await page.addStyleTag({content:'[data-testid="p10-row"],main input{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}'}).catch(()=>undefined);for(const value of people.flatMap(p=>[p.nameAr,p.jobNumber,p.personId,p.employeeNumber??'']).filter(x=>x.length>=4)){const nodes=page.getByText(value,{exact:true});for(let i=0;i<await nodes.count();i++)await nodes.nth(i).evaluate(el=>{const n=el as HTMLElement;n.style.color='transparent';n.style.backgroundColor='#111827';n.style.textShadow='none'}).catch(()=>undefined)}}
const browser=await launchBrowser(config),ctx=await createContext(browser,{config,userId:'QA-GOLD05-PAYROLL'});const tracePath=path.join(runDir,'traces','g82-b-transmitted-p10-stale-refusal.zip');mkdirSync(path.dirname(tracePath),{recursive:true,mode:0o700});await ctx.tracing.startChunk({title:'G-82 P-10 stale transmitted difference refusal'});let result:Record<string,unknown>={};let failure:unknown;let phase='login';let currentPage:import('playwright-core').Page|null=null
try{
 const page=await loginAs(ctx,'QA-GOLD05-PAYROLL',config);currentPage=page
 phase='read-refusal'
 const blocked=await p10.readTransmittedDifferenceRefusal(page,{scope:month,channel:'cash'},{config})
 phase='read-instructions'
 const rows=await p10.readInstructions(page,{scope:month,channel:'cash'},{config})
 const matches=people.filter(p=>p.alias!=='D05'&&rows.rows.some(row=>JSON.stringify(row).includes(p.jobNumber)))
 result={differenceRefusal:{generatedVisible:blocked.generatedVisible,transmittedVisible:blocked.transmittedVisible,remedyVisible:blocked.remedyVisible},visibleInstructionCount:rows.rows.length,matchedAliases:matches.map(p=>p.alias)}
 const filled:string[]=[];const fillErrors:Array<Record<string,unknown>>=[]
 for(const person of matches){phase=`fill-${person.alias}`;try{await p10.fillChannelData(page,{scope:month,channel:'cash',instruction:person.jobNumber,fields:{voucher_no:`SYNTHETIC-G82B-RECOVERY-${person.alias}`,cashier_id:'QA-G82B-CASHIER',signature_key:`SYNTHETIC-G82B-ONLY-RECOVERY-${person.alias}`}},{config});filled.push(person.alias)}catch(error){fillErrors.push({alias:person.alias,kind:error instanceof HarnessError?error.kind:'product',status:error instanceof ProductError?error.status:null});if(error instanceof ProductError)throw error}}
 let generated:Record<string,unknown>|null=null,transmitted:Record<string,unknown>|null=null
 try{phase='generate';const g=await p10.generateFile(page,{scope:month,channel:'cash'},{config});generated={status:g.status,json:g.json};phase='transmit';const t=await p10.transmit(page,{scope:month,channel:'cash'},{config});transmitted={status:t.status,json:t.json}}catch(error){throw error}
 const sql=readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('status',status,'count',instruction_count,'total',total::numeric(18,2)::text,'hash',sha256) ORDER BY generated_at),'[]'::json)::text FROM payment_file WHERE scope_ref='2026-05'`,{name:'g82-b-transmitted-p10-readback',config})
 result={differenceRefusal:{generatedVisible:blocked.generatedVisible,transmittedVisible:blocked.transmittedVisible,remedyVisible:blocked.remedyVisible},visibleInstructionCount:rows.rows.length,eligibleAliasCount:matches.length,filledAliases:filled,fillErrors,generated,transmitted,paymentFiles:JSON.parse(sql.result)}
 const dataPath=path.join(runDir,'data','g82-b-transmitted-p10.json');mkdirSync(path.dirname(dataPath),{recursive:true,mode:0o700});writeFileSync(dataPath,JSON.stringify(result,null,2)+'\n',{mode:0o600})
}catch(error){failure=error;if(error instanceof ProductError&&error.status===409&&currentPage){await maskIdentity(currentPage);const screenshot=path.join(runDir,'screenshots','g82-b-transmitted-p10-generation-refused.png');mkdirSync(path.dirname(screenshot),{recursive:true,mode:0o700});await currentPage.screenshot({path:screenshot,fullPage:true,animations:'disabled'}).catch(()=>undefined)}}
finally{try{await ctx.tracing.stopChunk({path:tracePath});sanitizeTraceArchive(tracePath,{identifiers:people.flatMap(p=>[p.nameAr,p.jobNumber,p.personId,p.employeeNumber??''])})}catch{}await closeContext(ctx);await browser.close()}
const payload=failure instanceof ProductError&&failure.payload&&typeof failure.payload==='object'?failure.payload as Record<string,unknown>:{}
const details=payload.details&&typeof payload.details==='object'?payload.details as Record<string,unknown>:{}
const safeFailure=failure instanceof ProductError?{class:'product',status:failure.status,code:payload.code??null,reason:details.reason??payload.reason??null,message:failure.message.replace(/\s+/g,' ').slice(0,200)}:failure instanceof HarnessError?{class:'harness',kind:failure.kind,message:failure.message.replace(/\s+/g,' ').slice(0,200)}:failure?{class:'uncertain',kind:failure instanceof Error?failure.name:'unknown'}:null
const dataPath=path.join(runDir,'data','g82-b-transmitted-p10.json');mkdirSync(path.dirname(dataPath),{recursive:true,mode:0o700});writeFileSync(dataPath,JSON.stringify({phase,result,failure:safeFailure},null,2)+'\n',{mode:0o600})
process.stdout.write(JSON.stringify({phase,result,failure:safeFailure,trace:'traces/g82-b-transmitted-p10-stale-refusal.zip'})+'\n')
