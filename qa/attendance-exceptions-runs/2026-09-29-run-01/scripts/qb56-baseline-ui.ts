import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p2.ts'
import * as p4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p4.ts'
import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p11.ts'
import {openActor,writeJson,classifyFailure} from './qb-lib.ts'
const s=await openActor('U-104','baseline')
const out:any={scope:'التعدين — شفت A',stage:'after_import_before_decisions'}
const sanitized=(run:any)=>({id:run.id,status:run.status,haltCount:run.halts?.length,haltReasons:[...new Set((run.halts??[]).map((x:any)=>x.reason))]})
try{
  try{out.juneAudit=sanitized(await p2.runPayroll(s.page,{month:'2026-06',scope:out.scope,stage:'audit'},{config:s.config}))}
  catch(e){out.juneAuditError={class:classifyFailure(e),message:e instanceof Error?e.message:String(e)}}
  writeJson('QB56-baseline-progress.json',out)
  try{out.juneReadiness=await p11.readReadiness(s.page,{month:'2026-06',scope:out.scope},{config:s.config,evidence:'shot',evidenceKey:'QB56-June-undecided-readiness'})}
  catch(e){out.juneReadinessError={class:classifyFailure(e),message:e instanceof Error?e.message:String(e)};await s.page.screenshot({path:`${s.config.runDir}/screenshots/QB56-June-undecided-readiness-unavailable.png`,fullPage:true})}
  writeJson('QB56-baseline-progress.json',out)
  try{out.julyAudit=sanitized(await p2.runPayroll(s.page,{month:'2026-07',scope:out.scope,stage:'audit'},{config:s.config}))}
  catch(e){out.julyAuditError={class:classifyFailure(e),message:e instanceof Error?e.message:String(e)}}
  writeJson('QB56-baseline-progress.json',out)
  out.julySlips={}
  for(const alias of ['QP1-E01','QP1-E02','QP1-E03','QP1-E04']){
    try{out.julySlips[alias]=await p4.readPayslip(s.page,{person:alias,month:'2026-07'},{config:s.config,evidence:'shot',evidenceKey:`QB56-baseline-P4-${alias}`})}
    catch(e){out.julySlips[alias]={error:{class:classifyFailure(e),message:e instanceof Error?e.message:String(e)}}}
    writeJson('QB56-baseline-progress.json',out)
  }
  writeJson('QB56-baseline-ui.json',out)
  console.log(JSON.stringify({juneAudit:out.juneAudit,juneReadiness:out.juneReadiness,juneReadinessError:out.juneReadinessError,julyAudit:out.julyAudit,julySlipStatus:Object.fromEntries(Object.entries(out.julySlips).map(([k,v]:any)=>[k,v.error??v.status]))}))
}finally{await s.close()}
