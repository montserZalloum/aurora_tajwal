import * as t1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t1.ts'
import {openActor,readSql,updateCase,writeJson,classifyFailure} from './qb-lib.ts'
const s=await openActor('U-140')
const progress:Record<string,unknown>={}
const input={alias:'QP1-E02',date:'2026-07-29',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A',clockIn:'06:00',clockOut:'18:00',reasonCode:'RC-11',note:'QP1 synthetic missing device punch correction'}
try{
  progress.before=await t1.openPersonDay(s.page,input,{config:s.config})
  progress.saved=await t1.createManualEntry(s.page,input,{config:s.config,evidence:'shot',evidenceKey:'QB12-T1-E02-result'})
  await s.page.reload({waitUntil:'domcontentloaded'})
  progress.after=await t1.openPersonDay(s.page,input,{config:s.config})
  progress.sql=readSql('QB12-T1-E02',`SELECT json_build_object('record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.source_flag,ar.manual_seconds,ar.payable_seconds,ar.version FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND ar.entry_date='2026-07-29') x),'classification',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND c.entry_date='2026-07-29') x))`,s.config)
  writeJson('QB12-T1-E02.json',progress)
  const actual=(progress.sql as any).record
  const pass=actual?.payable_seconds===43200&&(progress.after as any).recordId!==null
  updateCase({caseId:'QP1-C-T1-MANUAL',alias:'QP1-E02',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 E02 section rows 1002–1042; no July 29 punch',expected:{clock:'06:00–18:00',hours:12,basicHours:12},observed:{saved:progress.saved,record:actual,classification:(progress.sql as any).classification,uiAfter:progress.after},difference:pass?'none':'manual day differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/monthly-grid',action:'create missed-punch correction with RC-11 and reload',evidence:['screenshots/QB12-T1-E02-result.png','data/QB12-T1-E02-readonly-verification.txt']})
  console.log(JSON.stringify({pass,actual,classification:(progress.sql as any).classification}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB12-T1-E02.json',progress);throw e}finally{await s.close()}
