import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import{openActor,writeJson}from'./qb-lib.ts'
const s=await openActor('U-140')
try{
 const out=[]
 for(const kind of ['unpaired_punch','orphan_out','over_20h_span','over_16h_person_day','over_24h_person_day','unknown_badge','unauthorised_overtime','midnight_ph_choice']){
  const q=await t7.listQueueByKind(s.page,{kind,siteCode:'الفوسفات — الشيدية'},{config:s.config})
  out.push({kind,total:q.rows.length,targets:q.rows.filter(x=>/QP1-E0[1-6]/.test(x.person_name_ar??'')).map(x=>({id:x.id,alias:x.person_name_ar?.match(/QP1-E0[1-6]/)?.[0],status:x.status,subject_ref:x.subject_ref,evidence:x.evidence}))})
 }
 writeJson('QB14-T7-inventory.json',out)
 console.log(JSON.stringify(out.map(x=>({kind:x.kind,total:x.total,targets:x.targets.map(y=>({alias:y.alias,status:y.status,subject_ref:y.subject_ref,id:y.id}))})),null,2))
}finally{await s.close()}
