import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t6.ts'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try {
  const d=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E06',date:'2026-07-18'},{config:s.config})
  const r={alias:d.alias,date:d.date,rows:(d.rows as any[]).map(x=>({id:x.id,sourceRow:x.source_row_no,state:x.punch_state,cleaning:x.cleaning_state,time:x.punched_at})),pairs:(d.pairs as any[]).map(x=>({in:x.in_event_id,out:x.out_event_id,duration:x.duration_seconds,method:x.pairing_method})),availableIn:d.availableIn,availableOut:d.availableOut}
  writeJson('QB53-T6-candidate.json',r)
  console.log(JSON.stringify({rows:r.rows.length,pairs:r.pairs.length,availableIn:r.availableIn.length,availableOut:r.availableOut.length,offer30:r.availableIn.some(id=>r.rows.find(x=>x.id===id)?.sourceRow===30),offer28:r.availableOut.some(id=>r.rows.find(x=>x.id===id)?.sourceRow===28)}))
} finally { await s.close() }
