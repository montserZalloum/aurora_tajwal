import fs from'node:fs'
import * as t1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t1.ts'
import {openActor,readSql,updateCase,writeJson,RUN}from'./qb-lib.ts'
const s=await openActor('U-140')
try{
  const saved=JSON.parse(fs.readFileSync(`${RUN}/data/QB12-T1-E02.json`,'utf8')).saved
  const after=await t1.openPersonDay(s.page,{alias:'QP1-E02',date:'2026-07-29',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config:s.config})
  const sql=readSql('QB12-T1-E02-final',`SELECT json_build_object('record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.source_flag,ar.manual_in_at,ar.manual_out_at,ar.payable_seconds,ar.version FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND ar.entry_date='2026-07-29') x),'classification',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND c.entry_date='2026-07-29') x))`,s.config) as any
  const pass=saved.status===201&&after.cellText==='12'&&sql.record?.payable_seconds===43200&&sql.classification?.basic_seconds===43200
  writeJson('QB12-T1-E02-final.json',{savedStatus:saved.status,after,sql,pass})
  updateCase({caseId:'QP1-C-T1-MANUAL',alias:'QP1-E02',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 E02 rows 1002–1042; no July 29 punch',expected:{clock:'06:00–18:00',hours:12,basicHours:12},observed:{savedStatus:saved.status,after,sql},difference:pass?'none':'manual record or classification differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/monthly-grid',action:'create missed-punch correction RC-11; reload',evidence:['screenshots/QB12-T1-E02-result.png','data/QB12-T1-E02-final-readonly-verification.txt']})
  console.log(JSON.stringify({pass,sql}))
}finally{await s.close()}
