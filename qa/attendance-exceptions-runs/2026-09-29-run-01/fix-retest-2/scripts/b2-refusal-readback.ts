import { t1,t4,t6,p2,p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor,config,read,save } from './lib.ts'
const out:Record<string,unknown>={correctError:'T-1 from-to 06:30→00:30 returned 409 AttendanceOverlap; no correction accepted'}
out.sql=read('RT2-b2-refusal',`SELECT json_build_object(
  'pairs',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at),'[]'::json) FROM (
    SELECT pp.id,pp.entry_date,pp.in_at,pp.out_at,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id,pp.created_at
    FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25'
  ) x),
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.version,ar.device_seconds,ar.payable_seconds,ar.punch_pair_id,ar.manual_in_at,ar.manual_out_at,ar.source_flag FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ar.entry_date=DATE '2026-07-25') x),
  'day',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25') x),
  'punches',(SELECT count(*) FROM punch_event pe WHERE pe.id IN ('01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF')),
  'cohortLinkedAutoRecords',(SELECT json_build_object('withPairId',count(*) FILTER (WHERE ar.punch_pair_id IS NOT NULL),'withoutPairId',count(*) FILTER (WHERE ar.punch_pair_id IS NULL)) FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E0%' AND ar.source_flag='آلي' AND ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31')
)`)
const manager=await actor('U-140')
try{
  const punches=await t6.readPunchesForPersonDay(manager.page,{alias:'QP1-E04',date:'2026-07-25'},{config,evidence:'shot',evidenceKey:'B2-T6-after-refusal'})
  out.t6={rows:punches.rows.length,pairs:punches.pairs.length,inPresent:punches.rows.some((x:any)=>x.id==='01M3Q2961MMD66D24ZYCWT0A0Z'),outPresent:punches.rows.some((x:any)=>x.id==='01M3Q2961MEFN0TT2868F9S7SF')}
  const day=await t1.openPersonDay(manager.page,{alias:'QP1-E04',date:'2026-07-25',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
  out.t1={cellText:day.cellText,gridCell:day.gridCell}
  const month=await t4.readEmployeeMonth(manager.page,{alias:'QP1-E04',month:'2026-07'},{config,evidence:'shot',evidenceKey:'B2-T4-after-refusal'})
  out.t4={day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date==='2026-07-25')}
}finally{await manager.close()}
const payroll=await actor('U-104')
try{
  const run=await p2.runPayroll(payroll.page,{month:'2026-07',scope:'التعدين — شفت A',stage:'audit'},{config,evidence:'shot',evidenceKey:'B2-P2-after-refusal'})
  out.run={id:run.id,status:run.status,haltCount:run.halts?.length}
  const slip=await p4.readPayslip(payroll.page,{person:'QP1-E04',month:'2026-07'},{config,evidence:'shot',evidenceKey:'B2-P4-after-refusal'})
  out.slip={status:slip.status,lines:slip.lines.filter(x=>/إضافي|الأساسي|الراحة|العطلة/.test(x.type)).map(x=>({type:x.type,quantity:x.quantity,amount:x.amount}))}
  out.paySql=read('RT2-b2-pay-refusal',`SELECT json_build_object(
    'run',(SELECT row_to_json(x) FROM (SELECT r.sequence,r.status,r.version_kind FROM payroll_run r WHERE r.id='${run.id}') x),
    'slipCount',(SELECT count(*) FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ps.payroll_run_id='${run.id}'),
    'dayCount',(SELECT count(*) FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25')
  )`)
}catch(error){out.payError=error instanceof Error?`${error.name}: ${error.message}`:String(error)}
finally{await payroll.close()}
save('B2-refusal-readback',out)
console.log(JSON.stringify(out))
