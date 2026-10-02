import { t6, t1, t2, t4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

const shape={inDate:'2026-06-20',inTime:'17:32',outDate:'2026-06-21',outTime:'06:30',durationSeconds:46680}
const out:Record<string,unknown>={shape,source:'Transaction_July_2026.xlsx/20260804 rows 795 IN and 794 OUT; dates only shifted'}
const manager=await actor('U-140')
try {
  out.repair=await t6.repairPair(manager.page,{alias:'QP1-E01',in:{date:shape.inDate,time:shape.inTime},out:{date:shape.outDate,time:shape.outTime},reasonCode:'RC-13',reasonName:'تصحيح إداري',note:'QP1-R2 DERIVED: join actual overnight IN and next-day OUT'},{config,evidence:'full',evidenceKey:'B1-T6-manual-overnight-repair'})
  save('B1-complete-progress',out)
} catch(error){out.error=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('B1-complete-progress',out);throw error}
finally{await manager.close()}
out.afterRepair=read('RT2-b1-after-repair',`SELECT json_build_object(
  'pair',(SELECT row_to_json(x) FROM (SELECT pp.id,pp.entry_date,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.reason_code_id,pp.superseded_by_pair_id FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND pp.entry_date=DATE '2026-06-20' ORDER BY pp.created_at DESC LIMIT 1) x),
  'eventUse',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (
    SELECT pe.punched_at,pe.punch_state,
      (SELECT count(*) FROM punch_pair pp WHERE pp.superseded_by_pair_id IS NULL AND (pp.in_event_id=pe.id OR pp.out_event_id=pe.id)) effective_pair_count
    FROM punch_event pe JOIN person p ON p.id=pe.person_id WHERE p.name_ar LIKE '%QP1-E01%'
    AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-06-20' AND DATE '2026-06-21'
  ) x),
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.out_of_roster,ar.out_of_roster_accepted_at,ar.punch_pair_id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-20') x),
  'items',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (
    SELECT q.kind,q.status FROM review_queue_item q JOIN person p ON p.id=q.person_id
    WHERE p.name_ar LIKE '%QP1-E01%' AND q.kind IN ('unpaired_punch','orphan_out','stray_in') AND q.period='2026-06'
    AND q.subject_ref->>'punch_event_id' IN (SELECT pe.id FROM punch_event pe JOIN person p ON p.id=pe.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-06-20' AND DATE '2026-06-21')
  ) x)
)`)
save('B1-complete-progress',out)
const record=(out.afterRepair as any).record
if(record?.out_of_roster && !record?.out_of_roster_accepted_at){
  const admin=await actor('U-152')
  try{out.accept=await t2.acceptOutOfRosterViaDailySheet(admin.page,{alias:'QP1-E01',date:shape.inDate,siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config,evidence:'shot',evidenceKey:'B1-T2-accept-repaired-day'})}
  finally{await admin.close()}
}
const verify=await actor('U-140')
try{
  const outDay=await t6.readPunchesForPersonDay(verify.page,{alias:'QP1-E01',date:shape.outDate},{config,evidence:'shot',evidenceKey:'B1-T6-paired-OUT-guard'})
  out.guard={availableOut:outDay.availableOut.length,pairedOutNotOffered:!outDay.availableOut.includes((out.afterRepair as any).pair.out_event_id)}
  try{
    await t6.repairPair(verify.page,{alias:'QP1-E01',in:{date:shape.inDate,time:shape.inTime},out:{date:shape.outDate,time:shape.outTime},reasonCode:'RC-13',reasonName:'تصحيح إداري',note:'Guard probe only'},{config})
    out.guardAttempt='unexpectedly accepted'
  }catch(error){out.guardAttempt=error instanceof Error?`${error.name}: ${error.message}`:String(error)}
  const opened=await t1.openPersonDay(verify.page,{alias:'QP1-E01',date:shape.inDate,siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
  out.t1={recordId:opened.recordId,cellText:opened.cellText,gridCell:opened.gridCell}
  const month=await t4.readEmployeeMonth(verify.page,{alias:'QP1-E01',month:'2026-06'},{config,evidence:'shot',evidenceKey:'B1-T4-repaired-day'})
  out.t4={visibleTotals:month.visibleTotals,day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date===shape.inDate)}
}finally{await verify.close()}
out.final=read('RT2-b1-final',`SELECT json_build_object(
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.out_of_roster_accepted_at,ar.punch_pair_id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-20') x),
  'day',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-20') x)
)`)
save('B1-complete',out)
console.log(JSON.stringify({repair:out.repair,afterRepair:out.afterRepair,guard:out.guard,guardAttempt:out.guardAttempt,final:out.final,t1:out.t1,t4:out.t4}))
