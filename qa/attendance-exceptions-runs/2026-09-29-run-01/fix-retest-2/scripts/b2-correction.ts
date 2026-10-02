import { t1, t4, t6, p2, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

const out:Record<string,unknown>={
  case:'B2',alias:'QP1-E04',source:'Transaction_July_2026.xlsx/20260804; automatic overnight pair, 25→26 Jul',
  expected:{from:'2026-07-25 06:30',to:'2026-07-26 00:30',durationSeconds:64800,payableSeconds:64800,basicSeconds:43200,overtimeSeconds:21600,devicePairPreserved:true,manualReplacement:true,oneEffectiveDay:true},
}
const payroll=await actor('U-104')
try{
  const before=await p4.readPayslip(payroll.page,{person:'QP1-E04',month:'2026-07'},{config})
  out.slipBefore={version:before.version,status:before.status,lines:before.lines.filter(x=>/إضافي|الأساسي|الراحة|العطلة/.test(x.type)).map(x=>({type:x.type,quantity:x.quantity,amount:x.amount}))}
}catch(error){out.beforePayError=error instanceof Error?`${error.name}: ${error.message}`:String(error)}
finally{await payroll.close()}
save('B2-progress',out)
const manager=await actor('U-140')
try{
  const corrected=await t1.correctManualEntry(manager.page,{alias:'QP1-E04',date:'2026-07-25',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A',clockIn:'06:30',clockOut:'00:30',reasonCode:'RC-13',note:'QP1-R2 correction: overnight OUT belongs to next date'},{config,evidence:'full',evidenceKey:'B2-T1-overnight-correction'})
  out.correct={status:corrected.status,cellText:corrected.cellText}
  save('B2-progress',out)
}catch(error){out.correctError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('B2-progress',out);console.log(JSON.stringify({correctError:out.correctError}));process.exitCode=2}
finally{await manager.close()}
if(out.correct){
  out.after=read('RT2-b2-corrected-outcome',`SELECT json_build_object(
    'pairs',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at),'[]'::json) FROM (
      SELECT pp.id,pp.in_at,pp.out_at,pp.entry_date,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id,pp.created_at
      FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25'
    ) x),
    'punches',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (
      SELECT pe.id,pe.punched_at,pe.punch_state,pe.cleaning_state FROM punch_event pe JOIN person p ON p.id=pe.person_id
      WHERE p.name_ar LIKE '%QP1-E04%' AND pe.id IN ('01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF')
    ) x),
    'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.manual_in_at,ar.manual_out_at,ar.source_flag FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ar.entry_date=DATE '2026-07-25') x),
    'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25') x),
    'effectivePairCount',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25' AND pp.superseded_by_pair_id IS NULL)
  )`)
  save('B2-progress',out)
  const verify=await actor('U-140')
  try{
    const punches=await t6.readPunchesForPersonDay(verify.page,{alias:'QP1-E04',date:'2026-07-25'},{config,evidence:'shot',evidenceKey:'B2-T6-original-punches'})
    out.t6={rows:punches.rows.length,pairs:punches.pairs.length,originalInPresent:punches.rows.some((x:any)=>x.id==='01M3Q2961MMD66D24ZYCWT0A0Z'),originalOutPresent:punches.rows.some((x:any)=>x.id==='01M3Q2961MEFN0TT2868F9S7SF')}
    const opened=await t1.openPersonDay(verify.page,{alias:'QP1-E04',date:'2026-07-25',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
    out.t1={cellText:opened.cellText,gridCell:opened.gridCell}
    const month=await t4.readEmployeeMonth(verify.page,{alias:'QP1-E04',month:'2026-07'},{config,evidence:'shot',evidenceKey:'B2-T4-corrected-day'})
    out.t4={day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date==='2026-07-25')}
  }finally{await verify.close()}
  const pay=await actor('U-104')
  try{
    const run=await p2.runPayroll(pay.page,{month:'2026-07',scope:'التعدين — شفت A',stage:'audit'},{config,evidence:'shot',evidenceKey:'B2-P2-July-rerun'})
    out.run={id:run.id,status:run.status,haltCount:run.halts?.length}
    const slip=await p4.readPayslip(pay.page,{person:'QP1-E04',month:'2026-07'},{config,evidence:'shot',evidenceKey:'B2-P4-E04-reread'})
    out.slipAfter={version:slip.version,status:slip.status,lines:slip.lines.filter(x=>/إضافي|الأساسي|الراحة|العطلة/.test(x.type)).map(x=>({type:x.type,quantity:x.quantity,amount:x.amount}))}
    out.paySql=read('RT2-b2-pay-readback',`SELECT json_build_object(
      'run',(SELECT row_to_json(x) FROM (SELECT r.sequence,r.status,r.version_kind FROM payroll_run r WHERE r.id='${run.id}') x),
      'slips',(SELECT count(*) FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ps.payroll_run_id='${run.id}'),
      'lines',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.line_type),'[]'::json) FROM (
        SELECT pl.line_type,pl.hour_class,pl.quantity_seconds,pl.exact_amount FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
        WHERE p.name_ar LIKE '%QP1-E04%' AND ps.payroll_run_id='${run.id}' AND pl.line_type IN ('basic','overtime_work','unauthorised_overtime')
      ) x)
    )`)
  }catch(error){out.payError=error instanceof Error?`${error.name}: ${error.message}`:String(error)}
  finally{await pay.close()}
  save('B2-correction',out)
  console.log(JSON.stringify({correct:out.correct,after:out.after,t6:out.t6,t1:out.t1,t4:out.t4,run:out.run,slipAfter:out.slipAfter,paySql:out.paySql,payError:out.payError}))
}
