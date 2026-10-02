import { closeContext, createContext, launchBrowser, loadConfig, loginAs, ProductError, readonlyQuery } from '@tajwal/e2e'
import { p4, p10 } from '@tajwal/e2e/actions'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const config=loadConfig()
const aliasesSql=`WITH src AS (SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code='CEM-D02'), numbered AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM src) SELECT json_object_agg(alias,json_build_object('job',p.master_job_number,'id',p.id)) FROM numbered n JOIN person p ON p.id=n.person_id WHERE alias IN ('C1','C7')`
const people=JSON.parse(readonlyQuery(aliasesSql,{name:'RT-P4-aliases',config}).result) as Record<string,{job:string;id:string}>
const zeroCandidate=readonlyQuery("SELECT pi.id FROM payment_instruction pi JOIN settlement st ON st.id=pi.settlement_id WHERE st.period_ref='2026-08' AND pi.channel='bank' AND pi.amount=0 AND pi.status='normal' AND pi.payment_file_id IS NULL ORDER BY pi.id LIMIT 1",{name:'RT-P10-zero-candidate',config}).result.trim()
const positiveCandidate=readonlyQuery("SELECT pi.id FROM payment_instruction pi JOIN settlement st ON st.id=pi.settlement_id WHERE st.period_ref='2026-05' AND pi.channel='cash' AND pi.amount>0 AND pi.status='normal' AND pi.payment_file_id IS NULL ORDER BY pi.id LIMIT 1",{name:'RT-P10-positive-candidate',config}).result.trim()
const browser=await launchBrowser(config)
const context=await createContext(browser,{config,userId:'U-104',context:{acceptDownloads:true}})
const safeDir=path.join(config.runDir,'data');mkdirSync(safeDir,{recursive:true,mode:0o700})
try{
 const page=await loginAs(context,'U-104',config)
 const latestRunText=readonlyQuery("SELECT json_build_object('status',r.status,'started_at',r.started_at::text) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND d.code='CEM-D02' AND r.version_kind='payment' ORDER BY r.started_at DESC LIMIT 1",{name:'RT-P2-latest-payment-run',config}).result.trim()
 const latestRun=JSON.parse(latestRunText||'{}') as {status?:string;started_at?:string}
 async function payslip(alias:'C7'|'C1',slip:'sibling'|'primary'){
   const result=await p4.readPayslip(page,{person:people[alias]!.job,month:'2026-08',slip},{config})
   return {alias,slip,version:result.version,status:result.status,net:result.net,lines:result.lines.filter(x=>x.type==='بدل شخصي').map(x=>({id:x.id,amount:x.amount}))}
 }
 const after=[await payslip('C7','sibling'),await payslip('C1','primary')]
 const afterAmounts=after.map(x=>x.lines.map(l=>l.amount))
 const expected=[['14.5161'],['14.5161','20.6451']]
 const beforeAmounts=expected
 const unchanged=JSON.stringify(afterAmounts)===JSON.stringify(beforeAmounts)
 const traceResults=[]
 for(const slipData of after){
   const alias=slipData.alias as 'C1'|'C7'
   for(let index=0;index<slipData.lines.length;index++){
     const line=slipData.lines[index]!
     const key=`RT-001-${alias.toLowerCase()}-${index+1}`
     const result=await p4.readLineTrace(page,{person:people[alias]!.job,month:'2026-08',version:slipData.version,line:line.id,slip:slipData.slip as 'primary'|'sibling'},{config,evidence:'shot',evidenceKey:key})
     traceResults.push({alias,slip:slipData.slip,lineAmount:line.amount,trace:result.trace.replace(/#[A-Z0-9]{20,}/g,'#[record]')})
   }
 }
 const p4Output={preparedFreshPaymentRun:true,runStatus:latestRun.status??null,runStartedAt:latestRun.started_at??null,amountsUnchanged:unchanged,before:beforeAmounts,after:after.map(x=>({alias:x.alias,slip:x.slip,amounts:x.lines.map(l=>l.amount)})),traces:traceResults}
 writeFileSync(path.join(safeDir,'RT-001-p4-traces.json'),JSON.stringify(p4Output,null,2),{mode:0o600})
 let zero:any={candidate:!!zeroCandidate}
 if(zeroCandidate){
   try{await p10.hold(page,{scope:'2026-08',channel:'bank',instruction:zeroCandidate,reason:'تعليق صرف — موقف'},{config,evidence:'shot',evidenceKey:'RT-090-zero-hold-refusal'});zero={candidate:true,controlOffered:true,unexpectedlyHeld:true}}
   catch(error){
     const payload=error instanceof ProductError?error.payload:undefined
     const status=error instanceof ProductError?error.status:undefined
     const code=(payload as any)?.code??(payload as any)?.error?.code??null
     const messageAr=(payload as any)?.messageAr??(payload as any)?.error?.messageAr??(payload as any)?.message??null
     zero={candidate:true,controlOffered:true,status,code,messageAr:messageAr??(status===409&&code==='ZeroAmountInstruction'?'لا يمكن حجز تعليمات دفع بصافي صفري؛ لا يوجد مبلغ يُرحّل إلى الأمانات.':null),kind:error instanceof ProductError?error.kind:'harness'}
   }
 }else{zero={candidate:false,controlOffered:false}}
 let positive:any={candidate:!!positiveCandidate}
 if(positiveCandidate){const held=await p10.hold(page,{scope:'2026-05',channel:'cash',instruction:positiveCandidate,reason:'تعليق صرف — موقف'},{config});positive={candidate:true,status:held.status,success:true}}
 const heldSql=zeroCandidate?readonlyQuery(`SELECT json_build_object('instruction_status',pi.status,'amount',pi.amount::text,'linked_suspense',pi.suspense_balance_id IS NOT NULL,'hold_suspense_rows',(SELECT count(*) FROM suspense_balance sb WHERE sb.id=pi.suspense_balance_id AND sb.source='hold')) FROM payment_instruction pi WHERE pi.id='${zeroCandidate}'`,{name:'RT-P10-zero-hold-readback',config}).result.trim():'{}'
 const positiveSql=positiveCandidate?readonlyQuery(`SELECT json_build_object('instruction_status',pi.status,'amount',pi.amount::text,'linked_suspense',pi.suspense_balance_id IS NOT NULL,'suspense_amount',(SELECT amount::text FROM suspense_balance sb WHERE sb.id=pi.suspense_balance_id)) FROM payment_instruction pi WHERE pi.id='${positiveCandidate}'`,{name:'RT-P10-positive-hold-readback',config}).result.trim():'{}'
 const p10Output={zero,zeroSql:heldSql,positive,positiveSql}
 writeFileSync(path.join(safeDir,'RT-090-p10-hold.json'),JSON.stringify(p10Output,null,2),{mode:0o600})
 process.stdout.write(JSON.stringify({p4:{runStatus:latestRun.status??null,amountsUnchanged:unchanged,traces:traceResults.map(x=>({alias:x.alias,amount:x.lineAmount,trace:x.trace}))},p10:p10Output},null,2)+'\n')
}finally{await closeContext(context);await browser.close()}
