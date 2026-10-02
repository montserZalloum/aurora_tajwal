import * as t8 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t8.ts'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
const result=await t8.readAdjustments(s.page,{alias:'QP1-E01',date:'2026-07-08',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config:s.config})
writeJson('QB44-T8-audit-read.json',result)
console.log(JSON.stringify({count:result.rows.length,rows:result.rows}))
}finally{await s.close()}
