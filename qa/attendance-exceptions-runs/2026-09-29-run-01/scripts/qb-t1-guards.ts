import * as t1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t1.ts'
import {openActor,readSql,updateCase,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
const contract='01M3PRECHFRB5XCEZH3A6XCKGP'
const base={contract_id:contract,in_at:'06:00',out_at:'18:00',reason_code_id:'33c72d3b562fbb7db72f65edd7',note:'QP1 guard probe'}
const checks=[
  {id:'QP1-C-T1-DUPLICATE',date:'2026-07-29',expected:409,body:{...base,entry_date:'2026-07-29'},source:'existing QP1-E02 manual day'},
  {id:'QP1-C-T1-PRECONTRACT',date:'2025-12-31',expected:422,body:{...base,entry_date:'2025-12-31'},source:'synthetic precontract date'},
]
const out=[] as any[]
try{
  const ui=await t1.openPersonDay(s.page,{alias:'QP1-E02',date:'2026-07-29',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config:s.config})
  for(let i=0;i<checks.length;i++){
    const c=checks[i]
    const r=await s.page.request.post('http://localhost:4873/api/attendance/manual',{data:c.body})
    const result={case:c.id,status:r.status(),response:(await r.text()).slice(0,600),uiRecordId:ui.recordId}
    out.push(result)
    await s.page.screenshot({path:`${s.config.runDir}/screenshots/QB${36+i}-${c.id}.png`,fullPage:true})
    const sql=readSql(`QB${36+i}-${c.id}`,`SELECT json_build_object('count',count(*),'payable_seconds',max(payable_seconds)) FROM attendance_record WHERE employment_contract_id='${contract}' AND entry_date='2026-07-29'`,s.config)
    const pass=r.status()===c.expected&&ui.recordId!==null&&(sql as any).count===1
    updateCase({caseId:c.id,alias:'QP1-E02',sourceType:'REAL',sourceRows:c.source,expected:{status:c.expected,recordCount:1},observed:{...result,sql},difference:pass?'none':`status ${r.status()} vs ${c.expected}`,verdict:pass?'PASS':'UNVERIFIED',failureClass:pass?undefined:'uncertain',actor:'U-140 project_manager',route:'T-1 and labelled direct API probe',action:'try invalid manual create without altering day',evidence:[`screenshots/QB${36+i}-${c.id}.png`,`data/QB${36+i}-${c.id}-readonly-verification.txt`]})
  }
  writeJson('QB36-QB38-T1-guards.json',out)
  console.log(JSON.stringify(out.map(x=>({case:x.case,status:x.status}))))
}finally{await s.close()}
