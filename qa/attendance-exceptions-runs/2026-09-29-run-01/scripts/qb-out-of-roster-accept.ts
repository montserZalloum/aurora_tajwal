import * as t1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t1.ts'
import{openActor,readSql,updateCase,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-140');const results=[]
const cases=[
 {id:'QP1-D-MIDNIGHT-PH-REST',alias:'QP1-E01',date:'2026-06-17',source:'rows 799/798 re-dated to June 17–18',type:'DERIVED' as const,expected:47700},
 {id:'QP1-D-MIDNIGHT-PH-PH-TO-WORKDAY',alias:'QP1-E02',date:'2026-06-17',source:'rows 1019/1018 re-dated to June 17–18',type:'DERIVED' as const,expected:45900},
 ...['2026-07-13','2026-07-14','2026-07-27','2026-07-28'].map((date,i)=>({id:`QP1-C-REST-ACCEPT-${i+1}`,alias:'QP1-E03',date,source:`Transaction_July_2026.xlsx/20260804 E03 ${date}`,type:'REAL' as const,expected:[44100,44100,44100,42600][i]})),
]
try{
 for(let i=0;i<cases.length;i++){
  const c=cases[i]
  const result:Record<string,unknown>={caseId:c.id,alias:c.alias,date:c.date}
  try{
   result.accept=await t1.acceptOutOfRosterViaDailySheet(s.page,{alias:c.alias,date:c.date,siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config:s.config,evidence:'shot',evidenceKey:`QB${20+i}-T2-${c.alias}-${c.date}-accepted`})
   await s.page.reload({waitUntil:'domcontentloaded'})
   result.sql=readSql(`QB${20+i}-accept-${c.alias}-${c.date}`,`SELECT json_build_object('record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.out_of_roster,ar.out_of_roster_accepted_at FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%${c.alias}%' AND ar.entry_date='${c.date}') x),'classification',(SELECT row_to_json(x) FROM (SELECT dc.actual_seconds,dc.basic_seconds,dc.overtime_seconds,dc.rest_day_seconds,dc.holiday_seconds,dc.ph_allowance_seconds FROM day_classification dc JOIN person p ON p.id=dc.person_id WHERE p.name_ar LIKE '%${c.alias}%' AND dc.entry_date='${c.date}') x))`,s.config)
   const rec=(result.sql as any).record;const cls=(result.sql as any).classification
   const pass=rec?.out_of_roster_accepted_at!==null&&rec?.payable_seconds>0&&cls?.actual_seconds===rec?.payable_seconds
   result.pass=pass
   updateCase({caseId:c.id,alias:c.alias,sourceType:c.type,sourceRows:c.source,expected:{accepted:true,payablePositive:true,oracleRoundedSeconds:c.expected},observed:{accept:result.accept,record:rec,classification:cls},difference:pass?'positive acceptance and auto-reclassification; exact buckets judged separately': 'acceptance or classification did not persist',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/daily-sheet',action:'positive out-of-roster acceptance, reload',evidence:[`screenshots/QB${20+i}-T2-${c.alias}-${c.date}-accepted.png`,`data/QB${20+i}-accept-${c.alias}-${c.date}-readonly-verification.txt`]})
  }catch(e){result.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};results.push(result);writeJson('QB20-QB25-out-of-roster-accept.json',results);throw e}
  results.push(result)
 }
 writeJson('QB20-QB25-out-of-roster-accept.json',results)
 console.log(JSON.stringify(results.map(x=>({caseId:x.caseId,pass:x.pass,record:(x.sql as any)?.record,classification:(x.sql as any)?.classification})),null,2))
}finally{await s.close()}
