import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import{openActor,readSql,updateCase,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-140');const progress:Record<string,unknown>={}
const itemId='01M3Q296F0MGSMTZEZ3SH2K3JX'
try{
  let q=await t7.listQueueByKind(s.page,{kind:'unpaired_punch',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  if(!q.rows.some(r=>r.id===itemId))throw new Error('E06 row368 item absent in T-7')
  const detail=await t7.openItem(s.page,{id:itemId},{config:s.config})
  progress.before={kind:detail.kind,status:detail.status,escalates_to_role_name_ar:detail.escalates_to_role_name_ar,due_at:detail.due_at,overdue:detail.overdue}
  progress.deferred=await t7.deferItem(s.page,{reasonCode:'RC-13',until:'2026-10-02T12:00',note:'QP1 ambiguous extra IN; no source-supported pairing'},{config:s.config,evidence:'shot',evidenceKey:'QB15-T7-E06-deferred'})
  q=await t7.listQueueByKind(s.page,{kind:'unpaired_punch',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  await t7.openItem(s.page,{id:itemId},{config:s.config})
  progress.escalated=await t7.escalateItem(s.page,{},{config:s.config,evidence:'shot',evidenceKey:'QB16-T7-E06-escalated'})
  await s.page.reload({waitUntil:'domcontentloaded'})
  progress.sql=readSql('QB16-E06-defer-escalate',`SELECT json_build_object('item',(SELECT row_to_json(x) FROM (SELECT r.kind,r.status,r.deferred_until,r.escalated_at,r.escalates_to_role_id,r.due_at,r.blocks_close FROM review_queue_item r WHERE r.id='${itemId}') x),'pair',(SELECT count(*) FROM punch_pair pp JOIN punch_event pe ON pe.id=pp.in_event_id JOIN import_batch b ON b.id=pe.import_batch_id WHERE b.source_file_name='QP1-batch-1-july.xlsx' AND pe.source_row_no=20))`,s.config)
  const item=(progress.sql as any).item
  const pass=item?.status==='deferred'&&item?.escalated_at!==null&&(progress.sql as any).pair===0
  writeJson('QB15-QB16-E06-defer-escalate.json',progress)
  updateCase({caseId:'QP1-C-UNPAIRED-AMBIGUOUS-PAIR',alias:'QP1-E06',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 rows 369/368/367; target extra IN row368',expected:'Oldest IN row369 pairs OUT row367; row368 remains unpaired; defer then escalate with no invented pair',observed:progress,difference:pass?'none':'queue disposition or pair differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/queues',action:'defer RC-13 then escalate unpaired row368; reload',evidence:['screenshots/QB15-T7-E06-deferred.png','screenshots/QB16-T7-E06-escalated.png','data/QB16-E06-defer-escalate-readonly-verification.txt']})
  console.log(JSON.stringify({pass,before:progress.before,item,pair:(progress.sql as any).pair}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB15-QB16-E06-defer-escalate.json',progress);throw e}finally{await s.close()}
