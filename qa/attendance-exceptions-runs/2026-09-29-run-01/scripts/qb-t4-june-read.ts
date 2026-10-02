import * as t4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t4.ts'
import { openActor, writeJson } from './qb-lib.ts'
const s=await openActor('U-140')
try {
  const results=[]
  for (const alias of ['QP1-E01','QP1-E02']) {
    const read=await t4.readEmployeeMonth(s.page,{alias,month:'2026-06'},{config:s.config})
    results.push({alias,totals:read.totals,days:(read.rows as any[]).map(r=>({contract:r.contract_id??r.employment_contract_id,cells:(r.cells??[]).filter((x:any)=>[15,16,17,18].includes(x.day??x.date?.slice?.(-2))).map((x:any)=>x)})),visibleTotals:read.visibleTotals})
  }
  writeJson('QB08-T4-June-read.json',results)
  console.log(JSON.stringify(results,null,2))
} finally {await s.close()}
