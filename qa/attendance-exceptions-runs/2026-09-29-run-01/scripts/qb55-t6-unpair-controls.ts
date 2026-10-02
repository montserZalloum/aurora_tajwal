import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t6.ts'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
  const read=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E04',date:'2026-07-22'},{config:s.config})
  const controls=await s.page.locator('main button').evaluateAll(xs=>xs.map(x=>({text:(x.textContent??'').trim(),testid:x.getAttribute('data-testid'),disabled:(x as HTMLButtonElement).disabled})).filter(x=>x.text||x.testid))
  const result={pairs:(read.pairs as any[]).map(x=>({method:x.pairing_method,in:x.in_event_id,out:x.out_event_id})),controls}
  writeJson('QB55-T6-unpair-controls.json',result)
  console.log(JSON.stringify(result))
}finally{await s.close()}
