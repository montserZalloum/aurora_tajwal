import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync,readFileSync } from 'node:fs'
import path from 'node:path'
import {closeContext,createContext,launchBrowser,loadConfig,loginAs,readonlyQuery} from '../../../../../../../tools/e2e/index.ts'
import {p2,p3,p4,p7} from '../../../../../../../tools/e2e/actions/index.ts'
const config=loadConfig(); assert.equal(config.expectedDb,'tajwal_qa_gx_b3m')
const out=path.join(config.runDir,'data');mkdirSync(out,{recursive:true})
const org=JSON.parse(readFileSync(path.resolve(config.worktree,'qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b1/data/qa-org.json'),'utf8'))
const rows=(name:string)=>JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('alias',regexp_replace(p.name_ar,'^موظف اختبار ',''),'runId',pr.id,'sequence',pr.sequence,'kind',pr.version_kind,'slipId',ps.id,'status',ps.status,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'adjustments',COALESCE((SELECT json_agg(json_build_object('id',pl.adjustment_id,'status',pl.adjustment_status,'amount',pl.amount::text)) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.adjustment_id IS NOT NULL),'[]'::json)) ORDER BY p.name_ar),'[]'::json)::text FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE pr.id=(SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${org.departmentId}' AND ap.year_month='2026-07' AND r.status IN ('completed','frozen') ORDER BY CASE r.version_kind WHEN 'payment' THEN 3 WHEN 'post_audit' THEN 2 ELSE 1 END DESC,r.sequence DESC,r.id DESC LIMIT 1)`,{name,config}).result)
const report:any={period:'2026-07',actor:'QA-GX-QB1-PAYROLL',checker:'QA-GX-QB1-HR',ordering:'kind priority, per-kind sequence, run ID',recomputeOrder:'Unfrozen carry check precedes final freeze under PD-721 frozen-payment boundary.'};const save=()=>writeFileSync(path.join(out,'money-fixes.json'),JSON.stringify(report,null,2)+'\n')
const browser=await launchBrowser(config); const maker=await createContext(browser,{config,userId:report.actor});const checker=await createContext(browser,{config,userId:report.checker})
try{
 const page=await loginAs(maker,report.actor,config);const cp=await loginAs(checker,report.checker,config)
 report.baseline=rows('b3-f01-baseline'); const e25=report.baseline.find((x:any)=>x.alias==='E25');assert.equal(e25.sequence,6);assert.equal(e25.net,'563.8428');
 report.p4Before=await p4.readPayslip(page,{person:'E25',month:'2026-07'},{config});assert.equal(report.p4Before.version,e25.runId)
 const capture=(req:any)=>{if(req.method()==='POST'&&new URL(req.url()).pathname==='/api/settlement-components')report.p7FormRequest=req.postDataJSON()};page.on('request',capture)
 report.create=await p7.addComponent(page,{personSearch:'موظف اختبار E25',categoryLabel:'استقطاع آخر',sign:-1,amount:'1.2300',targetPeriod:'2026-07',reason:'DERIVED QA B3 canonical slip one-off deduction'},{config,evidence:'full',evidenceKey:'b3-f01-create'});page.off('request',capture);save()
 assert.equal(report.create.status,201);assert.equal(report.p7FormRequest.payslip_id,e25.slipId)
 report.pending=rows('b3-f01-pending');assert.equal(report.pending.find((x:any)=>x.alias==='E25').net,e25.net)
 report.approve=await p7.approveAdjustment(cp,{id:report.create.id,reason:'DERIVED QA B3 independent approval'},{config,evidence:'shot',evidenceKey:'b3-f01-approve'});save()
 report.approved=rows('b3-f01-approved');const approved=report.approved.find((x:any)=>x.alias==='E25');assert.equal(approved.net,'562.6128');assert.equal(approved.adjustments.filter((x:any)=>x.id===report.create.id).length,1);assert.equal(approved.adjustments.find((x:any)=>x.id===report.create.id).amount,'-1.2300')
 report.p4Approved=await p4.readPayslip(page,{person:'E25',month:'2026-07'},{config,evidence:'shot',evidenceKey:'b3-f01-p4-approved'});assert.equal(report.p4Approved.version,e25.runId);save()
 report.recompute=await p2.runPayroll(page,{month:'2026-07',scope:org.departmentId,stage:'payment'},{config,evidence:'shot',evidenceKey:'b3-f01-recompute'});save()
 report.carried=rows('b3-f01-carried'); const carried=report.carried.find((x:any)=>x.alias==='E25');assert.equal(carried.sequence,7);assert.equal(carried.net,'562.6128');assert.equal(carried.adjustments.filter((x:any)=>x.amount==='-1.2300'&&x.status==='approved').length,1)
 report.diff=await p3.readComparison(page,{before:{kind:'payment',sequence:6,runId:e25.runId},after:{kind:'payment',sequence:7,runId:carried.runId}},{config,evidence:'shot',evidenceKey:'b3-f01-p3-zero-delta'});assert.equal(report.diff.totalRowCount,0);assert.equal(Number(report.diff.totals.delta),0);save()
 report.p2=await p2.readExistingRunSummary(page,{month:'2026-07',scope:org.departmentId,versionKind:'payment',sequence:7,returnedRunId:carried.runId},{config,evidence:'full',evidenceKey:'b3-f02-p2-summary'});save()
 assert.equal(report.p2.visibleRows,11);assert.equal(report.p2.undefinedDisplayFields.length,0)
 const number=(s:string)=>Number(s.replaceAll(',',''))
 report.moneyChecks=report.carried.map((sql:any)=>{const api=report.p2.payslipApi.rows.find((x:any)=>x.alias===sql.alias);const ui=report.p2.rows.find((x:any)=>x.alias===sql.alias);return {alias:sql.alias,checks:Object.fromEntries(['gross','deductions','net'].map(key=>[key,api?.[key]===sql[key]&&number(ui?.[key]??'NaN')===number(sql[key])]))}})
 assert.ok(report.moneyChecks.every((x:any)=>Object.values(x.checks).every(Boolean)))
 report.footerChecks=Object.fromEntries(['gross','deductions','net'].map(key=>[key,number(report.p2.visibleTotals[key])===number(report.p2.payslipApi.totals[key])&&Math.abs(report.carried.reduce((sum:number,row:any)=>sum+number(row[key]),0)-number(report.p2.payslipApi.totals[key]))<0.00001]));assert.ok(Object.values(report.footerChecks).every(Boolean))
 report.p4All=[];for(const sql of report.carried){const read=await p4.readPayslip(page,{person:sql.alias,month:'2026-07'},{config});report.p4All.push({alias:sql.alias,version:read.version,net:read.net,lines:read.lines});assert.equal(read.version,carried.runId)}
 report.F01='PASS';report.F02='PASS';save()
}catch(error:any){report.error={name:error.name,kind:error.kind,status:error.status,message:error.message};save();throw error}finally{await closeContext(maker,{config});await closeContext(checker,{config});await browser.close();save()}
console.log(JSON.stringify({F01:report.F01,F02:report.F02,run:report.recompute.id,rows:report.p2.visibleRows,footerChecks:report.footerChecks}))
