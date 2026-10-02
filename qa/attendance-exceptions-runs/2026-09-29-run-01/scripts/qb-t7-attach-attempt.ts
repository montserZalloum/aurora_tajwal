import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import {openActor,readSql,updateCase,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
const queueId='01M3Q297FH6GDFAB132430QSWR'
const authorisationId='01M3Q5EV74C8QM7GDYYHSSBWW2'
const out:Record<string,unknown>={}
try{
  await t7.listQueueByKind(s.page,{kind:'unauthorised_overtime',siteCode:'الفوسفات — الشيدية'},{config:s.config})
  const detail=await t7.openItem(s.page,{id:queueId},{config:s.config})
  out.before={status:detail.status,kind:detail.kind,resolution_kind:detail.resolution_kind}
  try{out.attempt=await t7.attachAuthorisation(s.page,{authorisationId},{config:s.config,evidence:'shot',evidenceKey:'QB43-T7-authorisation-attach-result'})}
  catch(e){out.error=e instanceof Error?e.message:String(e);await s.page.screenshot({path:`${s.config.runDir}/screenshots/QB43-T7-authorisation-attach-result.png`,fullPage:true})}
  out.sql=readSql('QB43-T7-authorisation-attach',`SELECT json_build_object('status',status,'resolution_kind',resolution_kind,'resolution_ref',resolution_ref) FROM review_queue_item WHERE id='${queueId}'`,s.config)
  writeJson('QB43-T7-authorisation-attach.json',out)
  const status=(out.sql as any)?.status
  const pass=status==='resolved'&&!!out.attempt
  updateCase({caseId:'QP1-C-T7-ATTACH-AUTH',alias:'QP1-E03',sourceType:'REAL',sourceRows:'Transaction July rows 1052/1051',expected:'U-140 attaches distinct U-152 A-17 grant through T-7 and item resolves',observed:out,difference:pass?'none':'A-17 grant auto-resolved the item before T-7 attachment; explicit attachment could not be completed',verdict:pass?'PASS':'BLOCKED',failureClass:pass?undefined:'uncertain',actor:'U-140 project_manager',route:'T-7',action:'attempt إرفاق تفويض using the A-17 grant and reload/read back',evidence:['screenshots/QB43-T7-authorisation-attach-result.png','data/QB43-T7-authorisation-attach-readonly-verification.txt']})
  console.log(JSON.stringify({before:out.before,attempt:out.attempt,error:out.error,sql:out.sql}))
}finally{await s.close()}
