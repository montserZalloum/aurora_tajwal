import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p2.ts'
import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p11.ts'
import {openActor,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-104');const out:Record<string,unknown>={}
try{
 for(const month of ['2026-06','2026-07']){
  const result:Record<string,unknown>={month}
  try{result.run=await p2.runPayroll(s.page,{month,scope:'التعدين — شفت A',stage:'audit'},{config:s.config})}catch(e){result.runError={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)}}
  try{result.readiness=await p11.readReadiness(s.page,{month,scope:'التعدين — شفت A'},{config:s.config,evidence:'shot',evidenceKey:`QB28-P11-${month}-readiness`})}catch(e){result.readinessError={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)}}
  out[month]=result
  writeJson('QB28-QB29-payroll-audit.json',out)
 }
 console.log(JSON.stringify(out,null,2))
}finally{await s.close()}
