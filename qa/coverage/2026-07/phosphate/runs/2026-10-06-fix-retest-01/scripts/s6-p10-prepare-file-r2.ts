// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
// P-10 cash channel data completion and file generation through shared actions; identifiers remain in memory.
import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {closeContext,createContext,launchBrowser} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import {loginAs} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import {executePsql} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import * as p10 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p10.js'
const c=loadConfig();if(c.expectedDb!=='tajwal_qa_pfr2_b')throw new Error('S6 requires guarded R2 DB B')
const run='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json';const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const people=JSON.parse(execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]}.to_h)",run,inventory],{encoding:'utf8'})) as Record<string,string>
const cashierId=executePsql(c,"BEGIN READ ONLY; SELECT id FROM user_account WHERE login='U-104'; ROLLBACK;",{applicationName:'qa-r2-cashier-id-read'}).split(/\r?\n/).filter(Boolean).at(-1)?.trim();if(!cashierId)throw new Error('Owning payroll cashier row is unavailable')
const browser=await launchBrowser(c);const ctx=await createContext(browser,{config:c,userId:'U-104'})
try{const page=await loginAs(ctx,'U-104',c);const before=await p10.readInstructions(page,{scope:'2026-07',channel:'cash'},{config:c,evidence:'none'});const completed:string[]=[];for(const alias of Object.keys(people)){const name=people[alias]!;if(!before.rows.some(r=>Object.values(r).some(v=>v.includes(name))))continue;const result=await p10.fillChannelData(page,{scope:'2026-07',channel:'cash',instruction:name,fields:{voucher_no:`QA-R2-2026-07-${alias}`,cashier_id:cashierId,signature_key:`QA-R2-SIGN-${alias}-2026-07`}},{config:c,evidence:'none'});if(result.status<200||result.status>=300)throw new Error(`P-10 channel data save failed for ${alias}`);completed.push(alias)}
const after=await p10.readInstructions(page,{scope:'2026-07',channel:'cash'},{config:c,evidence:'none'});let generated:any=null;let error:any=null;try{generated=await p10.generateFile(page,{scope:'2026-07',channel:'cash'},{config:c,evidence:'none'})}catch(e){error={kind:(e as any)?.kind??(e as any)?.name??'unknown',status:(e as any)?.status??null,code:(e as any)?.payload?.code??null}}
const result={buildCommit:'856c5c9a234779cbc2426bc833e1d1c2abe7642d',database:c.expectedDb,actorRole:'payroll_accountant',screen:'P-10',period:'2026-07',channel:'cash',rowsBefore:before.rows.length,syntheticChannelDataSaved:completed.length,aliasesWithData:completed,rowsAfter:after.rows.length,incompleteCount:after.rows.filter(r=>/غير مكتمل|incomplete/i.test(Object.values(r).join(' '))).length,fileGenerated:!!generated,httpStatus:generated?.status??null,error}
writeFileSync(`${c.runDir}/data/s6-r2-p10-file.json`,JSON.stringify(result,null,2)+'\n',{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(ctx);await browser.close()}
