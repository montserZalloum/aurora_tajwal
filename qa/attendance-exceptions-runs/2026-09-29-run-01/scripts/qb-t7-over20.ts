import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import{openActor,readSql,updateCase,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-140');const progress:Record<string,unknown>={}
const id='01M3Q29EVPK4GTQM6FJMRTMNR5'
try{
  let q=await t7.listQueueByKind(s.page,{kind:'over_20h_span',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  if(!q.rows.some(x=>x.id===id))throw new Error('E06 derived >20 h item absent')
  const detail=await t7.openItem(s.page,{id},{config:s.config})
  progress.before={kind:detail.kind,status:detail.status,evidence:detail.evidence,escalates_to_role_name_ar:detail.escalates_to_role_name_ar,due_at:detail.due_at}
  progress.deferred=await t7.deferItem(s.page,{reasonCode:'RC-13',until:'2026-10-03T12:00',note:'QP1 derived date-only >20h span requires supervisor review'},{config:s.config,evidence:'shot',evidenceKey:'QB17-T7-over20-deferred'})
  q=await t7.listQueueByKind(s.page,{kind:'over_20h_span',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  await t7.openItem(s.page,{id},{config:s.config})
  progress.escalated=await t7.escalateItem(s.page,{},{config:s.config,evidence:'shot',evidenceKey:'QB18-T7-over20-escalated'})
  progress.sql=readSql('QB18-over20',`SELECT json_build_object('item',(SELECT row_to_json(x) FROM (SELECT r.kind,r.status,r.deferred_until,r.escalated_at,r.blocks_close FROM review_queue_item r WHERE r.id='${id}') x),'day',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND c.entry_date='2026-06-15') x))`,s.config)
  const pass=(progress.sql as any).item?.status==='escalated'&&(progress.sql as any).item?.deferred_until!==null
  writeJson('QB17-QB18-over20.json',progress)
  updateCase({caseId:'QP1-C-OVER20H-DATE-ONLY',alias:'QP1-E06',sourceType:'DERIVED',sourceRows:'Transaction_July_2026.xlsx/20260804 rows 356/354 re-dated to June 15–16',expected:'>20 h item, defer and escalate, no acceptance decision',observed:progress,difference:pass?'none':'queue disposition differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/queues',action:'defer RC-13 then escalate >20h item',evidence:['screenshots/QB17-T7-over20-deferred.png','screenshots/QB18-T7-over20-escalated.png','data/QB18-over20-readonly-verification.txt']})
  console.log(JSON.stringify({pass,item:(progress.sql as any).item,day:(progress.sql as any).day}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB17-QB18-over20.json',progress);throw e}finally{await s.close()}
