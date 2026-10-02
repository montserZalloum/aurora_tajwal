import fs from'node:fs'
import * as a17 from'/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/a17.ts'
import{openActor,readSql,updateCase,writeJson,classifyFailure,RUN}from'./qb-lib.ts'
const decided=JSON.parse(fs.readFileSync(`${RUN}/data/QB07-midnight-decision.json`,'utf8'))
const requesterId=decided.decision?.json?.decision?.decided_by
if(!requesterId)throw new Error('Cannot identify U-140 requester from prior UI decision')
const s=await openActor('U-152');const progress:Record<string,unknown>={}
try{
 progress.created=await a17.createPersonDayAuthorization(s.page,{siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A',personAlias:'QP1-E03',date:'2026-07-25',hoursCeiling:'6.25',reasonText:'إعداد اختبار QP1',requesterId,note:'QP1 synthetic QA authorization only; source rows 1052/1051; not a customer approval',attachmentPath:`${RUN}/data/fixtures/QP1-synthetic-authorisation-attachment.pdf`},{config:s.config,evidence:'shot',evidenceKey:'QB26-A17-E03-authorized'})
 await s.page.reload({waitUntil:'domcontentloaded'})
 const id=(progress.created as any).id
 progress.sql=readSql('QB26-A17-E03',`SELECT json_build_object('authorization',(SELECT row_to_json(x) FROM (SELECT a.id,a.scope_kind,a.from_date,a.to_date,a.hours_ceiling,a.requested_by,a.authorised_by FROM overtime_authorization a WHERE a.id='${id}') x),'classification',(SELECT row_to_json(x) FROM (SELECT c.overtime_seconds,c.authorised_overtime_seconds,c.unauthorised_overtime_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E03%' AND c.entry_date='2026-07-25') x),'queue',(SELECT json_agg(row_to_json(x)) FROM (SELECT r.id,r.status,r.kind FROM review_queue_item r JOIN person p ON p.id=r.person_id WHERE p.name_ar LIKE '%QP1-E03%' AND r.kind='unauthorised_overtime' AND r.subject_ref->>'entry_date'='2026-07-25') x))`,s.config)
 const x=progress.sql as any;const pass=x.authorization?.requested_by===requesterId&&x.authorization?.authorised_by!==requesterId&&x.classification?.authorised_overtime_seconds===22500
 writeJson('QB26-A17-E03.json',progress)
 updateCase({caseId:'QP1-C-A17-OT-AUTH',alias:'QP1-E03',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 rows 1052/1051 (Jul25)',expected:'6.25 h person-day OT authorized; requester U-140 distinct from authorizer U-152; premium JOD64.6902 after payroll',observed:progress,difference:pass?'authorization coverage and segregation pass; payroll premium judged later':'authorization coverage or segregation differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-152 super_admin, requester U-140',route:'/admin/ot-authorisations',action:'create authorization with synthetic PDF fixture',evidence:['screenshots/QB26-A17-E03-authorized.png','data/QB26-A17-E03-readonly-verification.txt']})
 console.log(JSON.stringify({pass,created:progress.created,sql:progress.sql}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB26-A17-E03.json',progress);throw e}finally{await s.close()}
