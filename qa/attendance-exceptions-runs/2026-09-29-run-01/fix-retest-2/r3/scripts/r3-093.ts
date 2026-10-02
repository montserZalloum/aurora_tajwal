import { readFileSync } from 'node:fs'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor,config,read,save } from '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/scripts/lib.ts'
const prior=JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/data/B1-complete.json','utf8'))
const b1=prior.afterRepair.pair
const unresolved=JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/data/preflight.json','utf8')).unresolved
const control=unresolved.find((x:any)=>x.alias==='QP1-E06'&&x.kind==='unpaired_punch')?.subject_ref?.punch_event_id
if(!control) throw new Error('No known T-7 unpaired-punch control in the QP-1 snapshot')
const s=await actor('U-140')
try {
 const repairedDay=await t6.readPairOffers(s.page,{alias:'QP1-E01',date:'2026-06-21'},{config,evidence:'shot',evidenceKey:'R3-093-B1-repaired-out-date'})
 const b1Result={date:'2026-06-21',pairedOutId:b1.out_event_id,offered:repairedDay.outEventIds.includes(b1.out_event_id),offeredOutCount:repairedDay.outEventIds.length}
 let july:any=null
 for(let n=1;n<=31&&!july;n++) {
  const date=`2026-07-${String(n).padStart(2,'0')}`
  const view=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E01',date},{config})
  const pair=(view.pairs as any[]).find(p=>p.pairing_method==='state_machine'&&p.entry_date===date&&p.out_at&&new Date(p.out_at).toLocaleDateString('en-CA',{timeZone:'Asia/Amman'})!==date)
  if(pair) july=pair
 }
 if(!july) throw new Error('No E01 state-machine overnight pair found in the July T-6 views')
 const outDate=new Date(july.out_at).toLocaleDateString('en-CA',{timeZone:'Asia/Amman'})
 const outTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Amman',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(july.out_at))
 const julyView=await t6.readPairOffers(s.page,{alias:'QP1-E01',date:outDate},{config,evidence:'shot',evidenceKey:'R3-093-E01-July-overnight-out-date'})
 const julyResult={entryDate:july.entry_date,outDate,outTime,pairId:july.id,pairingMethod:july.pairing_method,outEventId:july.out_event_id,offered:julyView.outEventIds.includes(july.out_event_id),selected:julyView.selectedOutEventId}
 const e04=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E04',date:'2026-07-26'},{config,evidence:'shot',evidenceKey:'R3-093-E04-superseded-punches'})
 const oldIds=['01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF']
 const e04View=await t6.readPairOffers(s.page,{alias:'QP1-E04',date:'2026-07-26'},{config})
 const e04Result={date:'2026-07-26',oldEventIds:oldIds,rows:oldIds.map(id=>(e04.rows as any[]).find(row=>row.id===id)??null),oldOutOffered:e04View.outEventIds.includes(oldIds[1]!),allOldEventsPreserved:oldIds.every(id=>(e04.rows as any[]).some(row=>row.id===id))}
 let controlDay:any=null,controlView:any=null
 for(let n=1;n<=31&&!controlDay;n++) {
  const date=`2026-07-${String(n).padStart(2,'0')}`
  const view=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E06',date},{config})
  if((view.rows as any[]).some(row=>row.id===control)) { controlDay=view; controlView=await t6.readPairOffers(s.page,{alias:'QP1-E06',date},{config,evidence:'shot',evidenceKey:'R3-093-unpaired-control'}); break }
 }
 if(!controlDay||!controlView) throw new Error('The snapshot unpaired control was not visible in July T-6')
 const controlRow=(controlDay.rows as any[]).find(row=>row.id===control)
 const controlOffered=controlRow?.punch_state==='check_in'?controlView.inEventIds.includes(control):controlView.outEventIds.includes(control)
 const controlResult={date:controlDay.date,eventId:control,punchState:controlRow?.punch_state,cleaningState:controlRow?.cleaning_state,paired:controlRow?.paired,offered:controlOffered,submitted:false}
 const sql=read('R3-093-outcome',`SELECT json_build_object(
  'b1Pair',(SELECT row_to_json(x) FROM (SELECT id,entry_date,pairing_method,in_event_id,out_event_id,superseded_by_pair_id FROM punch_pair WHERE id='${b1.id}') x),
  'julyPair',(SELECT row_to_json(x) FROM (SELECT id,entry_date,pairing_method,in_event_id,out_event_id,superseded_by_pair_id FROM punch_pair WHERE id='${july.id}') x),
  'e04DevicePair',(SELECT row_to_json(x) FROM (SELECT id,entry_date,pairing_method,in_event_id,out_event_id,superseded_by_pair_id FROM punch_pair WHERE id='01M3Q296E4GF9GJ1ACDCHSQQHJ') x),
  'events',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (SELECT id,punched_at,punch_state,cleaning_state FROM punch_event WHERE id IN ('${b1.in_event_id}','${b1.out_event_id}','${july.in_event_id}','${july.out_event_id}','01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF','${control}')) x),
  'effectiveUse',(SELECT COALESCE(json_agg(json_build_object('event_id',event_id,'effective_pair_count',pair_count) ORDER BY event_id),'[]'::json) FROM (SELECT v.event_id,count(pp.id) FILTER (WHERE pp.superseded_by_pair_id IS NULL) pair_count FROM (VALUES ('${b1.in_event_id}'),('${b1.out_event_id}'),('${july.in_event_id}'),('${july.out_event_id}'),('01M3Q2961MMD66D24ZYCWT0A0Z'),('01M3Q2961MEFN0TT2868F9S7SF'),('${control}')) v(event_id) LEFT JOIN punch_pair pp ON pp.in_event_id=v.event_id OR pp.out_event_id=v.event_id GROUP BY v.event_id) x)
 )`)
 const result={case:'R3-093',expected:{b1RepairedOutOffered:false,e01JulyAutomaticOutOffered:false,e04SupersededPunchesOffered:false,genuinelyUnpairedControlOffered:true},b1:b1Result,julyE01:julyResult,e04:e04Result,control:controlResult,sql}
 save('R3-093-result',result); console.log(JSON.stringify(result))
} finally { await s.close() }
