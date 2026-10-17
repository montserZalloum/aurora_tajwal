import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'
const config=loadConfig();assertGuardedDatabase(config)
const browser=await launchBrowser(config);const context=await createContext(browser,{config,userId:'QA-SHUT0405-PAYROLL'});try{const page=await loginAs(context,'QA-SHUT0405-PAYROLL',config);const before=await p4.readPayslip(page,{person:'90001',month:'2026-05'},{config});const target='01M54M3B4EA0AANX57TJ6B497Y';const requests:string[]=[];page.on('request',r=>{if(r.url().includes('/payslip'))requests.push(`${r.method()} ${r.url()}`)});const select=page.getByTestId('p4-version');const selected=await select.selectOption(target);await page.waitForTimeout(2000);console.log(JSON.stringify({beforeVersion:before.version,options:before.versionOptions,selected,after:await select.inputValue().catch(()=>null),requests}))}finally{await closeContext(context);await browser.close()}
