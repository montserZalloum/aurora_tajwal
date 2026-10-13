import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if(config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION','Payroll observation requires the isolated B2 database.')
const convention = JSON.parse(readFileSync(path.join(config.runDir,'data/scopeux-a10-whole-july.json'),'utf8'))
if(convention.database !== config.expectedDb || convention.status !== 'PASS' || convention.effectiveFrom !== '2026-07-01') throw new HarnessError('CONFIGURATION','Whole-July written-matrix gate is not satisfied.')
const originalScopeRows = executePsql(config, `BEGIN READ ONLY;
SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
WHERE d.name_ar='الفوسفات' AND s.name_ar='الفوسفات — الشيدية'
AND c.name_ar='شركة مناجم الفوسفات الأردنية'; ROLLBACK;`).trim().split('\n').filter(Boolean)
if(originalScopeRows.length !== 1) throw new HarnessError('CONFIGURATION','Original Phosphate department did not resolve uniquely.')
const originalScope = originalScopeRows[0]!
const browser=await launchBrowser(config)
const context=await createContext(browser,{config,userId:'QA-B2-PAYROLL'})
const report:Record<string,unknown>={database:config.expectedDb,actor:'QA-B2-PAYROLL',classification:'observation',matrixConvention:'monthly 1.50 / shifts 1.25 / daily 1.00 effective July1',originalClientInputsChanged:false,startedAt:new Date().toISOString()}
try {
 const page=await loginAs(context,'QA-B2-PAYROLL',config)
 await p2.selectPeriod(page,{month:'2026-07',scope:originalScope},{config})
 report.beforeRunCount=(await p2.readRuns(page,{}, {config})).length
 const start=performance.now()
 try {
  const run=await p2.runPayroll(page,{month:'2026-07',scope:originalScope,stage:'audit'},{config,evidence:'shot',evidenceKey:'gx-b2-g29-payroll-audit-outcome'})
  report.action={accepted:true,wallMs:Math.round((performance.now()-start)*100)/100,sequence:run.sequence,status:run.status,runKeyHash:createHash('sha256').update(run.id).digest('hex').slice(0,16),blockerCount:run.halts.length,blockerFieldNames:[...new Set(run.halts.flatMap(row=>Object.keys(row)))]}
 } catch(error) {
  const errorCode=error instanceof ProductError && error.payload && typeof error.payload==='object' && 'code' in error.payload?String(error.payload.code):null
  report.action={accepted:false,wallMs:Math.round((performance.now()-start)*100)/100,class:errorCode && ['BlockingItems','ClassificationIncomplete'].includes(errorCode)?'environment-setup':error instanceof ProductError?'product':error instanceof HarnessError?'harness':'uncertain',kind:error instanceof ProductError || error instanceof HarnessError?error.kind:'unknown',httpStatus:error instanceof ProductError?error.status:null,code:errorCode}
 }
 writeFileSync(path.join(config.runDir,'data/gx-b2-payroll-observation.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
 const netQuery=readFileSync(path.join(config.runDir,'scripts/gx-b2-system-net-readback.sql'),'utf8').replace(/^BEGIN READ ONLY;\s*/, '').replace(/\s*ROLLBACK;\s*$/, '')
 const raw=readonlyQuery(netQuery,{config,name:'gx-b2-system-net-readback'}).result
 report.sqlReadback=JSON.parse(raw.split('\n').find(line=>line.trim().startsWith('{'))??'null')
 report.finishedAt=new Date().toISOString()
 writeFileSync(path.join(config.runDir,'data/gx-b2-payroll-observation.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
} finally {
 await closeContext(context);await browser.close()
 try {unlinkSync(authStatePath('QA-B2-PAYROLL',config))} catch {}
}
