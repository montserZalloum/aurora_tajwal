import { t5, t2, t7, t1, t4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

const out: Record<string,unknown> = {expected:{sourceRows:[797,796],from:'2026-06-16 17:57',to:'2026-06-17 06:31',deviceSeconds:45240,payableSeconds:45000,entryRestSeconds:21540,holidaySeconds:23460,oneOpenChoice:true}}
const filePath = `${config.runDir}/data/A2-into-PH-rest.xlsx`
const manager = await actor('U-140')
try {
  out.preview = await t5.uploadPreview(manager.page,{filePath,deviceSerial:'QP1-PHX-DEV-01'},{config})
  save('A2-import-progress',out)
  out.confirm = await t5.confirmImport(manager.page,{config,evidence:'shot',evidenceKey:'A2-T5-import-confirmed'})
  const batchId = (out.confirm as {batchId?:string}).batchId
  out.cleaning = await t5.readCleaningReport(manager.page,{sourceFileName:'A2-into-PH-rest.xlsx',batchId},{config})
  save('A2-import-progress',out)
} catch(error) { out.importError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('A2-import-progress',out);throw error }
finally { await manager.close() }
out.beforeAcceptance = read('RT2-a2-before-acceptance', `SELECT json_build_object(
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.out_of_roster,ar.out_of_roster_accepted_at,ar.status FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-16') x),
  'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.roster_day_kind,c.rest_day_seconds,c.holiday_seconds,c.midnight_split_applied FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-16') x)
)`)
save('A2-import-progress',out)
const before=out.beforeAcceptance as {record?:{out_of_roster?:boolean;out_of_roster_accepted_at?:string|null}}
if(before.record?.out_of_roster && !before.record?.out_of_roster_accepted_at) {
  const admin=await actor('U-152')
  try { out.accept=await t2.acceptOutOfRosterViaDailySheet(admin.page,{alias:'QP1-E01',date:'2026-06-16',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config,evidence:'shot',evidenceKey:'A2-T2-rest-acceptance'}) }
  catch(error) { out.acceptError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('A2-import-progress',out);throw error }
  finally {await admin.close()}
}
const review=await actor('U-140')
try {
  const queue=await t7.listQueueByKind(review.page,{kind:'midnight_ph_choice'},{config})
  out.choiceRows=queue.rows.filter(item=>item.person_name_ar?.includes('QP1-E01')).map(item=>({id:item.id,status:item.status,subject:item.subject}))
  const day=await t1.openPersonDay(review.page,{alias:'QP1-E01',date:'2026-06-16',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
  out.t1={recordId:day.recordId,cellText:day.cellText,gridCell:day.gridCell}
  const month=await t4.readEmployeeMonth(review.page,{alias:'QP1-E01',month:'2026-06'},{config,evidence:'shot',evidenceKey:'A2-T4-June'})
  out.t4={visibleTotals:month.visibleTotals,day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date==='2026-06-16')}
} catch(error) {out.readError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('A2-import-progress',out);throw error}
finally {await review.close()}
out.after=read('RT2-a2-outcome', `SELECT json_build_object(
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.out_of_roster,ar.out_of_roster_accepted_at,ar.status FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-16') x),
  'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.roster_day_kind,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds,c.midnight_split_applied,c.midnight_split_source FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-16') x),
  'items',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (SELECT q.id,q.status,q.kind FROM review_queue_item q JOIN person p ON p.id=q.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND q.kind='midnight_ph_choice' AND q.subject_ref->>'attendance_record_id'=(SELECT ar.id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-16')) x)
)`)
save('A2-import',out)
console.log(JSON.stringify({preview:out.preview,confirm:out.confirm,beforeAcceptance:out.beforeAcceptance,after:out.after,choiceRows:out.choiceRows}))
