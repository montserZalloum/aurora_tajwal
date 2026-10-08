// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
import {writeFileSync} from 'node:fs'
import {closeContext,createContext,launchBrowser} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import {loginAs} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as p10 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p10.js'
const c=loadConfig();if(c.expectedDb!=='tajwal_qa_pfr2_b')throw new Error('S6 requires R2 DB B')
const browser=await launchBrowser(c);const ctx=await createContext(browser,{config:c,userId:'U-104'})
try{const page=await loginAs(ctx,'U-104',c);const counts:any={};for(const channel of ['bank','cash','wallet','exchange'] as const){try{const read=await p10.readInstructions(page,{scope:'2026-07',channel},{config:c,evidence:'none'});counts[channel]=read.rows.length}catch(e){counts[channel]={error:(e as any)?.kind??(e as any)?.name??'unknown'}}};const selected=(['bank','cash','wallet','exchange'] as const).find(channel=>typeof counts[channel]==='number'&&counts[channel]>0);let generated:any=null;let error:any=null;if(selected){try{generated=await p10.generateFile(page,{scope:'2026-07',channel:selected},{config:c,evidence:'none'})}catch(e){error={kind:(e as any)?.kind??(e as any)?.name??'unknown',status:(e as any)?.status??null,code:(e as any)?.payload?.code??null}}}
const result={buildCommit:'856c5c9a234779cbc2426bc833e1d1c2abe7642d',database:c.expectedDb,actorRole:'payroll_accountant',screen:'P-10',scope:'2026-07',countsByChannel:counts,channel:selected??null,instructionRows:selected?counts[selected]:0,generated:!!generated,httpStatus:generated?.status??null,error};writeFileSync(`${c.runDir}/data/s6-r2-p10-file.json`,JSON.stringify(result,null,2)+'\n',{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(ctx);await browser.close()}
