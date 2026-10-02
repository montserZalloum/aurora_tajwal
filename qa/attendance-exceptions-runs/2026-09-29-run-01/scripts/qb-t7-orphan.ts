import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import {openActor,readSql,updateCase,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-140');const progress:Record<string,unknown>={}
try{
  const list=await t7.listQueueByKind(s.page,{kind:'orphan_out',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  const row=list.rows.find(x=>x.person_name_ar?.includes('QP1-E02'))
  if(!row)throw new Error('E02 orphan absent from T-7 first page')
  const detail=await t7.openItem(s.page,{id:row.id},{config:s.config})
  progress.before={kind:detail.kind,status:detail.status,admissible:detail.admissible_resolutions,evidence:detail.evidence}
  if(!Array.isArray(detail.admissible_resolutions)||!detail.admissible_resolutions.includes('discarded'))throw new Error('E02 orphan does not offer documented discard')
  progress.decision=await t7.resolveItem(s.page,{resolution:'discarded'},{config:s.config,evidence:'shot',evidenceKey:'QB13-T7-E02-orphan-reject'})
  await s.page.reload({waitUntil:'domcontentloaded'})
  progress.sql=readSql('QB13-T7-orphan',`SELECT json_build_object('item',(SELECT row_to_json(x) FROM (SELECT r.kind,r.status,r.resolution_kind,r.resolved_at FROM review_queue_item r WHERE r.id='${row.id}') x),'dayHours',(SELECT COALESCE(sum(ar.payable_seconds),0) FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND ar.entry_date='2026-07-15'))`,s.config)
  const pass=(progress.sql as any).item?.status==='resolved'&&(progress.sql as any).dayHours===0
  writeJson('QB13-T7-orphan.json',progress)
  updateCase({caseId:'QP1-C-ORPHAN-OUT',alias:'QP1-E02',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 row 1024',expected:'Reject orphan OUT; 0 payable hours',observed:progress,difference:pass?'none':'queue or payable day differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/queues',action:'discard orphan OUT and reload',evidence:['screenshots/QB13-T7-E02-orphan-reject.png','data/QB13-T7-orphan-readonly-verification.txt']})
  console.log(JSON.stringify({pass,sql:progress.sql}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB13-T7-orphan.json',progress);throw e}finally{await s.close()}
