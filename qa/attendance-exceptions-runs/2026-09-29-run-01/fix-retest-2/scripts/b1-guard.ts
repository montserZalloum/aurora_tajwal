import { readFileSync } from 'node:fs'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, save } from './lib.ts'
const prior=JSON.parse(readFileSync(`${config.runDir}/data/B1-complete.json`,'utf8'))
const pair=prior.afterRepair.pair
const s=await actor('U-140')
try{
  const entry=await t6.readPairOffers(s.page,{alias:'QP1-E01',date:'2026-06-20'},{config})
  const following=await t6.readPairOffers(s.page,{alias:'QP1-E01',date:'2026-06-21',selectOutTime:'06:30'},{config,evidence:'full',evidenceKey:'B1-T6-following-day-offers-defect'})
  const output={entry:{pairedInOffered:entry.inEventIds.includes(pair.in_event_id),pairedOutOffered:entry.outEventIds.includes(pair.out_event_id)},following:{pairedOutOffered:following.outEventIds.includes(pair.out_event_id),selectedPairedOut:following.selectedOutEventId===pair.out_event_id,outCount:following.outEventIds.length}}
  save('B1-guard',output)
  console.log(JSON.stringify(output))
}finally{await s.close()}
