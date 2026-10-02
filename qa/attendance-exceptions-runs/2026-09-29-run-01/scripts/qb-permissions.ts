import {gotoScreen} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {openActor,readSql,updateCase,writeJson} from './qb-lib.ts'
const s=await openActor('U-104')
const cases=[
  {id:'QP1-PERM-T1',screen:'T-1',selector:'[data-testid="t1-edit-popover"]',method:'POST',url:'/api/attendance/manual',body:{},sql:"SELECT json_build_object('count',count(*)) FROM attendance_record WHERE source_flag='يدوي' AND entry_date='2026-07-29'",permission:'attendance.attendance_record.manage'},
  {id:'QP1-PERM-T6',screen:'T-6',selector:'[data-testid="t6-pair-existing"]',method:'POST',url:'/api/punches/pair',body:{},sql:"SELECT json_build_object('count',count(*)) FROM punch_pair WHERE pairing_method='manual_pair'",permission:'attendance.punch.manage'},
  {id:'QP1-PERM-T8',screen:'T-8',selector:'button:has-text("حفظ التعديل المسبَّب")',method:'PUT',url:'/api/attendance/00000000-0000-0000-0000-000000000000',body:{},sql:"SELECT json_build_object('count',count(*)) FROM attendance_adjustment WHERE reason_note LIKE '%QP1%'",permission:'attendance.adjustment.create'},
  {id:'QP1-PERM-T7',screen:'T-7',selector:'[data-testid="t7-confirm-resolution"]',method:'POST',url:'/api/review-queue/00000000-0000-0000-0000-000000000000/resolve',body:{},sql:"SELECT json_build_object('count',count(*)) FROM review_queue_item WHERE status='resolved'",permission:'attendance.queue.manage'},
]
const out=[] as any[]
try{
  for(let i=0;i<cases.length;i++){
    const c=cases[i]
    let ui='unverified',status=0,body:any=null,sql:any=null,error=''
    try{
      await gotoScreen(s.page,c.screen,{}, {config:s.config})
      ui=await s.page.locator(c.selector).isVisible().then(v=>v?'visible':'hidden').catch(()=>'hidden')
      await s.page.screenshot({path:`${s.config.runDir}/screenshots/QB${32+i}-${c.id}.png`,fullPage:true})
      const response=await s.page.request.fetch(`http://localhost:4873${c.url}`,{method:c.method,data:c.body,headers:{'content-type':'application/json'}})
      status=response.status();body=(await response.text()).slice(0,500)
      sql=readSql(`QB${32+i}-${c.id}`,c.sql,s.config)
    }catch(e){error=e instanceof Error?e.message:String(e)}
    const pass=status===403&&ui==='hidden'
    const item={case:c.id,ui,status,response:body,sql,error,verdict:pass?'PASS':'UNVERIFIED'}
    out.push(item)
    updateCase({caseId:c.id,alias:'U-104',sourceType:'MIXED',sourceRows:'permission matrix',expected:{control:'hidden',directStatus:403,permission:c.permission},observed:{ui,status,response:body,sql,error},difference:pass?'none':error||`status ${status}; ui ${ui}`,verdict:pass?'PASS':'UNVERIFIED',failureClass:pass?undefined:'uncertain',actor:'U-104 payroll_accountant',route:c.screen,action:'inspect control and one direct write request',evidence:[`screenshots/QB${32+i}-${c.id}.png`,`data/QB${32+i}-${c.id}-readonly-verification.txt`]})
  }
  writeJson('QB32-QB35-permissions.json',out)
  console.log(JSON.stringify(out.map(x=>({case:x.case,ui:x.ui,status:x.status,error:x.error}))))
}finally{await s.close()}
