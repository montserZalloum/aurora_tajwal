import { t5, t6, t1, t4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

type Shape = {name:string; inDate:string;inTime:string;outDate:string;outTime:string;first:string;second:string;expectedSeconds:number}
const shapes: Shape[] = [
  {name:'shape1',inDate:'2026-06-20',inTime:'17:32',outDate:'2026-06-21',outTime:'06:30',first:'B1-shape1-IN-only.xlsx',second:'B1-shape1-OUT-only.xlsx',expectedSeconds:46680},
  {name:'shape2',inDate:'2026-06-22',inTime:'17:38',outDate:'2026-06-23',outTime:'06:31',first:'B1-shape2-OUT-only.xlsx',second:'B1-shape2-IN-only.xlsx',expectedSeconds:46380},
]
const output: Record<string,unknown> = {realInventory:'Only E06 residual double-punch items; no safe real candidate',shapes:[]}
const manager = await actor('U-140')
let repaired: Shape | null = null
try {
  for(const shape of shapes) {
    const item: Record<string,unknown>={name:shape.name,importOrder:[shape.first,shape.second],expectedSeconds:shape.expectedSeconds}
    ;(output.shapes as unknown[]).push(item)
    for(const file of [shape.first,shape.second]) {
      const preview=await t5.uploadPreview(manager.page,{filePath:`${config.runDir}/data/${file}`,deviceSerial:'QP1-PHX-DEV-01'},{config})
      if(preview.summary.rows!==1 || preview.summary.valid!==1) throw new Error(`${file} did not preview as one valid punch: ${JSON.stringify(preview.summary)}`)
      const confirm=await t5.confirmImport(manager.page,{config,evidence:'shot',evidenceKey:`B1-${file.replace('.xlsx','')}`})
      const cleaning=await t5.readCleaningReport(manager.page,{sourceFileName:file,batchId:confirm.batchId??undefined},{config})
      item[file]={preview:{httpStatus:preview.httpStatus,valid:preview.summary.valid},confirm:{status:confirm.batchStatus,inserted:confirm.insertedCount},cleaning:{status:cleaning.status,totals:cleaning.totals}}
      save('B1-progress',output)
    }
    item.beforeRepair=read(`RT2-b1-${shape.name}-before`, `SELECT json_build_object(
      'events',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (
        SELECT pe.id,pe.punched_at,pe.punch_state,pe.cleaning_state FROM punch_event pe JOIN person p ON p.id=pe.person_id
        WHERE p.name_ar LIKE '%QP1-E01%' AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '${shape.inDate}' AND DATE '${shape.outDate}'
      ) x),
      'pairs',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (
        SELECT pp.id,pp.entry_date,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id
        FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND pp.entry_date=DATE '${shape.inDate}'
      ) x),
      'items',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (
        SELECT q.kind,q.status,q.subject_ref FROM review_queue_item q JOIN person p ON p.id=q.person_id
        WHERE p.name_ar LIKE '%QP1-E01%' AND q.kind IN ('unpaired_punch','orphan_out','stray_in') AND q.period='2026-06'
      ) x)
    )`)
    save('B1-progress',output)
    const state=item.beforeRepair as {pairs:Array<unknown>}
    if(state.pairs.length){item.outcome='automatic pairing formed; no manual repair needed for this shape';continue}
    const inView=await t6.readPunchesForPersonDay(manager.page,{alias:'QP1-E01',date:shape.inDate},{config})
    const outView=await t6.readPunchesForPersonDay(manager.page,{alias:'QP1-E01',date:shape.outDate},{config})
    item.inView={rows:inView.rows.length,availableIn:inView.availableIn.length}
    item.outView={rows:outView.rows.length,availableOut:outView.availableOut.length}
    save('B1-progress',output)
    item.repair=await t6.repairPair(manager.page,{alias:'QP1-E01',in:{date:shape.inDate,time:shape.inTime},out:{date:shape.outDate,time:shape.outTime},reasonCode:'RC-04',note:'QP1-R2 derived overnight repair: join two real source punches'},{config,evidence:'full',evidenceKey:`B1-T6-${shape.name}-repair`})
    repaired=shape
    output.repairedShape=shape.name
    save('B1-progress',output)
    break
  }
  if(repaired) {
    const shape=repaired
    output.after=read('RT2-b1-repair-outcome', `SELECT json_build_object(
      'pair',(SELECT row_to_json(x) FROM (SELECT pp.id,pp.entry_date,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.reason_code_id,pp.superseded_by_pair_id FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND pp.entry_date=DATE '${shape.inDate}' ORDER BY pp.created_at DESC LIMIT 1) x),
      'eventUse',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (
        SELECT pe.punched_at,pe.punch_state,
          (SELECT count(*) FROM punch_pair pp WHERE pp.superseded_by_pair_id IS NULL AND (pp.in_event_id=pe.id OR pp.out_event_id=pe.id)) effective_pair_count
        FROM punch_event pe JOIN person p ON p.id=pe.person_id
        WHERE p.name_ar LIKE '%QP1-E01%' AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '${shape.inDate}' AND DATE '${shape.outDate}'
      ) x),
      'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.punch_pair_id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '${shape.inDate}') x),
      'items',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (
        SELECT q.kind,q.status FROM review_queue_item q JOIN person p ON p.id=q.person_id
        WHERE p.name_ar LIKE '%QP1-E01%' AND q.kind IN ('unpaired_punch','orphan_out','stray_in') AND q.period='2026-06'
        AND q.subject_ref->>'punch_event_id' IN (SELECT pe.id FROM punch_event pe JOIN person p ON p.id=pe.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '${shape.inDate}' AND DATE '${shape.outDate}')
      ) x)
    )`)
    const before=await t6.readPunchesForPersonDay(manager.page,{alias:'QP1-E01',date:shape.outDate},{config})
    output.guard={availableOutCount:before.availableOut.length,pairedOutNotOffered:!before.availableOut.includes((output.after as any).pair.out_event_id)}
    const opened=await t1.openPersonDay(manager.page,{alias:'QP1-E01',date:shape.inDate,siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
    output.t1={recordId:opened.recordId,cellText:opened.cellText,gridCell:opened.gridCell}
    const month=await t4.readEmployeeMonth(manager.page,{alias:'QP1-E01',month:'2026-06'},{config,evidence:'shot',evidenceKey:'B1-T4-repaired-day'})
    output.t4={visibleTotals:month.visibleTotals,day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date===shape.inDate)}
  }
  save('B1-repair',output)
  console.log(JSON.stringify({repairedShape:output.repairedShape,shapes:(output.shapes as any[]).map(x=>({name:x.name,outcome:x.outcome,beforeRepair:x.beforeRepair?.pairs?.length})),after:output.after,guard:output.guard}))
} catch(error) {output.error=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('B1-progress',output);throw error}
finally {await manager.close()}
