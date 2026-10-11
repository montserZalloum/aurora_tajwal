import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/t7.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config=loadConfig()
if(config.expectedDb!=='tajwal_qa_phosphate') throw new Error('T-7 probe refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config)
const context=await createContext(browser,{config,userId:'U-140'})
try{
 const page=await loginAs(context,'U-140',config)
 const result=await t7.listQueueByKind(page,{kind:'unpaired_punch',siteCode:'PH-001',siteName:'الفوسفات — الشيدية'},{config})
 const rows=result.rows as Array<Record<string,unknown>>
 const statusCounts:Record<string,number>={}
 for(const row of rows){const s=String(row.status??row.state??'unknown');statusCounts[s]=(statusCounts[s]??0)+1}
 const kinds=(result.kinds as Array<Record<string,unknown>>).map(x=>({kind:String(x.kind??x.code??'unknown'),count:Number(x.count??x.open_count??x.total??0)}))
 const safe={screen:'T-7',siteCode:'PH-001',selectedKind:'unpaired_punch',rows:rows.length,statusCounts,kinds}
 mkdirSync(`${runDir}/data`,{recursive:true})
 writeFileSync(`${runDir}/data/review-queue-inventory.json`,`${JSON.stringify(safe,null,2)}\n`,{mode:0o600})
 process.stdout.write(JSON.stringify({rows:rows.length,statusCounts,kinds})+'\n')
}finally{await closeContext(context);await browser.close()}
