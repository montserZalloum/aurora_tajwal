import {t4} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import {actor,config} from '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/scripts/lib.ts'
const s=await actor('U-140')
try {const m=await t4.readEmployeeMonth(s.page,{alias:'QP1-E04',month:'2026-07'},{config});console.log(JSON.stringify({totals:m.totals,rowKeys:Object.keys(m.rows[0] as object),row:m.rows[0]}))} finally {await s.close()}
