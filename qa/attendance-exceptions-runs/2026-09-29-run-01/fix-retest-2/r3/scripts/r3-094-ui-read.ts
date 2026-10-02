import {t1,t4,p4} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import {actor,config,save} from '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/scripts/lib.ts'
const out:any={case:'R3-094',readOnlyUiRecheck:true}
const manager=await actor('U-140')
try {
 const day=await t1.openPersonDay(manager.page,{alias:'QP1-E04',date:'2026-07-25',siteName:'الفوسفات — الشيدية',departmentName:'التعدين — شفت A'},{config})
 out.t1={cellText:day.cellText,gridCell:day.gridCell}
 const month=await t4.readEmployeeMonth(manager.page,{alias:'QP1-E04',month:'2026-07'},{config})
 out.t4={visibleTotals:month.visibleTotals,day:(month.rows[0] as {cells?:Array<{date:string}>})?.cells?.find(cell=>cell.date==='2026-07-25')}
} finally {await manager.close()}
const payroll=await actor('U-104')
try {const after=await p4.readPayslip(payroll.page,{person:'QP1-E04',month:'2026-07'},{config});out.p4After={version:after.version,status:after.status,lines:after.lines.filter(x=>/إضافي|الأساسي|الراحة|العطلة/.test(x.type)).map(x=>({type:x.type,quantity:x.quantity,amount:x.amount,text:x.text}))}} finally {await payroll.close()}
save('R3-094-ui-recheck',out);console.log(JSON.stringify(out))
