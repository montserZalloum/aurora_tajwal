import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t6.ts'
import {openActor,readSql,updateCase,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
  const day=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E04',date:'2026-07-22'},{config:s.config})
  const observed={rows:(day.rows as any[]).map(x=>({sourceRow:x.source_row_no,cleaning:x.cleaning_state,state:x.punch_state,paired:day.pairs.some((p:any)=>p.in_event_id===x.id||p.out_event_id===x.id)})),pairs:(day.pairs as any[]).map(x=>({method:x.pairing_method,duration:x.duration_seconds})),availableIn:day.availableIn.length,availableOut:day.availableOut.length}
  const sql=readSql('QB09-T6-E04',`SELECT json_build_object('pairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date='2026-07-22'),'roster_window',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date='2026-07-22' AND pp.pairing_method='roster_window'),'hours',(SELECT payable_seconds FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ar.entry_date='2026-07-22' LIMIT 1))`,s.config)
  writeJson('QB09-T6-E04.json',{observed,sql})
  const rescued=(sql as any).pairs===1&&(sql as any).roster_window===1&&(sql as any).hours===43200
  updateCase({caseId:'QP1-C-T6-PAIR',alias:'QP1-E04',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 rows 1684/1682',expected:'Automated roster-window rescue may pair the IN with formerly noisy OUT under spec §2.6; if already paired, no manual repair is admissible',observed:{...observed,sql},difference:rescued?'automatic roster-window pairing already completed; manual repair has no selectable OUT':'day or pair differs',verdict:rescued?'BLOCKED':'FAIL',failureClass:rescued?'environment':'uncertain',actor:'U-140 project_manager',route:'/attendance/punches',action:'read July 22 punches; do not synthesize a repair if OUT is already paired',evidence:['data/QB09-T6-E04.json','data/QB09-T6-E04-readonly-verification.txt']})
  console.log(JSON.stringify({observed,sql}))
}finally{await s.close()}
