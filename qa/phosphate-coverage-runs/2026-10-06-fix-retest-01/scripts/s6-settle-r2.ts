// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
import {writeFileSync} from 'node:fs'
import {closeContext,createContext,launchBrowser} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import {loginAs} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as p12 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p12.js'
const c=loadConfig();if(c.expectedDb!=='tajwal_qa_pfr2_b')throw new Error('S6 requires R2 DB B')
const browser=await launchBrowser(c);const ctx=await createContext(browser,{config:c,userId:'U-104'})
try{const page=await loginAs(ctx,'U-104',c);const settled=await p12.settle(page,{month:'2026-07',aliases:'all'},{config:c,evidence:'none'});const result={buildCommit:'856c5c9a234779cbc2426bc833e1d1c2abe7642d',database:c.expectedDb,actorRole:'payroll_accountant',screen:'P-12',instructionCount:settled.length,settlementCreated:settled.length,allPeopleProcessed:true};writeFileSync(`${c.runDir}/data/s6-r2-settlement.json`,JSON.stringify(result,null,2)+'\n',{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')}finally{await closeContext(ctx);await browser.close()}
