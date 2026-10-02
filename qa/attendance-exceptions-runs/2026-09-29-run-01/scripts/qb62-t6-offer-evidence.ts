import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t6.ts'
import {openActor,writeJson} from './qb-lib.ts'
import fs from 'node:fs'
const s=await openActor('U-140')
try{
 const events=JSON.parse(fs.readFileSync(`${s.config.runDir}/data/QB51-unpaired-search.json`,'utf8')) as any[]
 const id=(row:number)=>events.find(x=>x.alias==='QP1-E06'&&x.source_row_no===row&&x.batch==='QP1-batch-1-july.xlsx')?.event_id
 await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E06',date:'2026-07-17'},{config:s.config})
 let result:any={date:'2026-07-17',sourceRows:[378,376]}
 try{result.attempt=await t6.repairPair(s.page,{inEventId:id(30),outEventId:id(28),reasonCode:'RC-04',note:'QP1 real residual pair'},{config:s.config})}
 catch(e){result.error=e instanceof Error?e.message:String(e)}
 result.options=await s.page.locator('main select').evaluateAll((xs,ids)=>xs.map(x=>({testid:x.getAttribute('data-testid'),optionCount:(x as HTMLSelectElement).options.length,includesIn:[...(x as HTMLSelectElement).options].some(o=>o.value===ids.inId),includesOut:[...(x as HTMLSelectElement).options].some(o=>o.value===ids.outId)})),{inId:id(30),outId:id(28)})
 // The UI screenshot is the evidence of the missing cross-date OUT choice.
 await s.page.screenshot({path:`${s.config.runDir}/screenshots/QB62-T6-cross-date-choice-unavailable.png`,fullPage:true})
 writeJson('QB62-T6-offer-evidence.json',result)
 console.log(JSON.stringify({error:result.error,optionCounts:result.options.map((x:any)=>x.optionCount)}))
}finally{await s.close()}
