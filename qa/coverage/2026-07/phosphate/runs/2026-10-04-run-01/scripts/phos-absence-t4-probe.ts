import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`
const inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const searchByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const gaps=[['E05','2026-07-22'],['E12','2026-07-03'],['E18','2026-07-02'],['E18','2026-07-12'],['E18','2026-07-29'],['E25','2026-07-15'],['E25','2026-07-27'],['E25','2026-07-31'],['E37','2026-07-31'],['E39','2026-07-31']] as const
const config=loadConfig(); if(config.expectedDb!=='tajwal_qa_phosphate') throw new Error('T-4 absence probe refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config); const context=await createContext(browser,{config,userId:'U-140'}); const days:Array<Record<string,unknown>>=[]
try { const page=await loginAs(context,'U-140',config); for(const alias of [...new Set(gaps.map(x=>x[0]))]) { const r=await t4.readEmployeeMonth(page,{alias:searchByAlias[alias]!,month:'2026-07'},{config}); const raw=r.raw as {rows?:Array<Record<string,unknown>>}; for(const [a,date] of gaps.filter(x=>x[0]===alias)) { const matches=(raw.rows??[]).flatMap(row=>Array.isArray(row.cells)?(row.cells as Array<Record<string,unknown>>).filter(cell=>cell.date===date).map(cell=>({alias:a,date,...Object.fromEntries(['day_kind','hours','payable_seconds'].filter(k=>k in cell).map(k=>[k,cell[k]])),attendance:(()=>{const f=cell.attendance as Record<string,unknown>|undefined;return f?{status:f.status,absence_rule_id:f.absence_rule_id,pending_reasons:f.pending_reasons,lateness_not_assessed:f.lateness_not_assessed}:null})(),keys:Object.keys(cell).filter(k=>!/(id|name|person|contract)/i.test(k)).sort()})):[]); days.push(...matches) } }
const result={screen:'T-4 readEmployeeMonth shared action; targeted P-2 unassessed dates, identifiers removed',days}; mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/absence-policy-t4-probe.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n') }
finally { await closeContext(context); await browser.close() }
