import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor,config,save } from '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/scripts/lib.ts'
const s=await actor('U-140')
try {
 const day=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E04',date:'2026-07-25'},{config,evidence:'shot',evidenceKey:'R3-093-E04-superseded-punches-entry-date'})
 const offers=await t6.readPairOffers(s.page,{alias:'QP1-E04',date:'2026-07-25'},{config})
 const ids=['01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF']
 const output={date:'2026-07-25',rows:ids.map(id=>(day.rows as any[]).find(row=>row.id===id)??null),oldOutOffered:offers.outEventIds.includes(ids[1]!),allOldEventsPreserved:ids.every(id=>(day.rows as any[]).some(row=>row.id===id)),availableOut:day.availableOut}
 save('R3-093-E04-ui',output);console.log(JSON.stringify(output))
} finally { await s.close() }
