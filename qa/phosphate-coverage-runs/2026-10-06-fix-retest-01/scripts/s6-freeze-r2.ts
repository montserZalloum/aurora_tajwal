// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
import { writeFileSync } from 'node:fs'
import { closeContext,createContext,launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p2.js'
import * as p12 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p12.js'
const c=loadConfig();if(c.expectedDb!=='tajwal_qa_pfr2_b')throw new Error('S6 requires R2 DB B')
const browser=await launchBrowser(c);const ctx=await createContext(browser,{config:c,userId:'U-104'})
try{const page=await loginAs(ctx,'U-104',c);await p2.selectPeriod(page,{month:'2026-07',scope:'الفوسفات'},{config:c});const runs=await p2.readRuns(page,{}, {config:c,evidence:'none'});const latest=runs.map((r:any)=>({sequence:Number(r.sequence),status:String(r.status??'')})).filter((r:any)=>Number.isSafeInteger(r.sequence)).sort((a:any,b:any)=>b.sequence-a.sequence)[0];if(!latest)throw new Error('No latest run visible in P-2');const frozen=await p2.freezeRun(page,{sequence:latest.sequence,reason:'R2 QA retest freeze: verify the fixed approval basis before July close.'},{config:c});const ready=await p12.readRunReadiness(page,{person:'E18',month:'2026-07'},{config:c,evidence:'none'}).catch(()=>null);const result={buildCommit:'856c5c9a234779cbc2426bc833e1d1c2abe7642d',database:c.expectedDb,actorRole:'payroll_accountant',scenario:'S6 P-2 freeze',sequence:latest.sequence,freezeStatus:frozen.status,reasonEntered:true,responseStatus:(frozen.response as any)?.status??null,p12AfterFreeze:ready?{readinessVisible:ready.readinessVisible,assembleEnabled:ready.assembleEnabled,settleEnabled:ready.settleEnabled}:null}
writeFileSync(`${c.runDir}/data/s6-r2-freeze.json`,JSON.stringify(result,null,2)+'\n',{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(ctx);await browser.close()}
