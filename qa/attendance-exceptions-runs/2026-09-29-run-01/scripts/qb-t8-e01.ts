import * as t8 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t8.ts'
import {openActor,readSql,updateCase,writeJson,classifyFailure} from './qb-lib.ts'
const s=await openActor('U-140')
const progress:Record<string,unknown>={}
const base={alias:'QP1-E01',date:'2026-07-08',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A',reasonText:'تصحيح إداري',note:'QP1 synthetic attendance discretion after source review'}
try{
  progress.saved=await t8.createAdjustment(s.page,{...base,toHours:'13.5',kind:'discretion'},{config:s.config,evidence:'shot',evidenceKey:'QB10-T8-E01-result'})
  await s.page.reload({waitUntil:'domcontentloaded'})
  progress.after=readSql('QB10-T8-E01-after',`SELECT json_build_object('record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.version FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date='2026-07-08') x),'classification',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date='2026-07-08') x))`,s.config)
  progress.cap=await t8.probeCeilingRefusal(s.page,{...base,toHours:'13.75'},{config:s.config,evidence:'shot',evidenceKey:'QB11-T8-E01-cap-refusal'})
  progress.capRead=readSql('QB11-T8-E01-cap',`SELECT json_build_object('payable',(SELECT ar.payable_seconds FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date='2026-07-08'),'version',(SELECT ar.version FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date='2026-07-08'))`,s.config)
  writeJson('QB10-QB11-T8-E01.json',progress)
  const day=(progress.after as any).record
  const pass=day?.payable_seconds===48600
  updateCase({caseId:'QP1-C-T8-DISCRETION',alias:'QP1-E01',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 E01 July 8',expected:{payableSeconds:48600,adjustmentHours:'1.0000',reason:'RC-13',effectiveDate:'2026-07-08'},observed:{saved:progress.saved,day,classification:(progress.after as any).classification},difference:pass?'none':'adjustment day differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/adjustments',action:'save +1 hour discretion, reload',evidence:['screenshots/QB10-T8-E01-result.png','data/QB10-T8-E01-after-readonly-verification.txt']})
  const cap=(progress.cap as any).status===422&&(progress.capRead as any).payable===48600
  updateCase({caseId:'QP1-C-T8-CAP',alias:'QP1-E01',sourceType:'REAL',sourceRows:'same July 8 device day',expected:'422 and retained 13.5 h',observed:{cap:progress.cap,readback:progress.capRead},difference:cap?'none':'cap refusal or persisted value differs',verdict:cap?'PASS':'FAIL',failureClass:cap?undefined:'product',actor:'U-140 project_manager',route:'/attendance/adjustments',action:'attempt +1.25 h discretion',evidence:['screenshots/QB11-T8-E01-cap-refusal.png','data/QB11-T8-E01-cap-readonly-verification.txt']})
  console.log(JSON.stringify({pass,cap,day,capResponse:progress.cap}))
}catch(e){progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB10-QB11-T8-E01.json',progress);throw e}finally{await s.close()}
