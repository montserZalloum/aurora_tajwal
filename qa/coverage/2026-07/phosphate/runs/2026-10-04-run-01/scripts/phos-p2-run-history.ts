import { mkdirSync,writeFileSync } from 'node:fs'
import { closeContext,createContext,launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config=loadConfig()
if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('P-2 run history refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config),context=await createContext(browser,{config,userId:'U-104'})
try{
 const page=await loginAs(context,'U-104',config)
 await p2.selectPeriod(page,{month:'2026-07',scope:'الفوسفات'},{config})
 const raw=await p2.readRuns(page,{}, {config})
 const count=Array.isArray(raw)?raw.length:0
 const safeRows=Array.isArray(raw)?raw.map((row:any)=>Object.fromEntries(Object.entries(row).filter(([key])=>!/(id|name|person|employee|actor|user|رقم|اسم|منفذ)/i.test(key)))):[]
 const result={screen:'P-2 shared selectPeriod/readRuns; no payroll mutation',period:'2026-07',scopeCode:'PHOSPHATE',actorRole:'payroll_accountant',runRows:count,columns:count?Object.keys(raw[0]):[],safeRows}
 mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700})
 writeFileSync(`${runDir}/data/p2-run-history.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(context);await browser.close()}
