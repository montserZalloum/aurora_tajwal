import{clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step}from'../index.js'
import type{ActionOptions,ActionPage}from'./types.js'

/** Inspect E-4's real scope controls from an open sighting without assigning it. */
export async function inspectMappingScope(page:ActionPage,_input:object={},opts:ActionOptions={}):Promise<{openSightingCount:number;siteScopeDefault:boolean;deviceScopeOption:string;deviceScopeExplicit:boolean}> {
 const run=async()=>{
  const pending=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/identity/unresolved-badges'),{timeout:opts.config?.timeoutMs??30_000})
  await gotoScreen(page,'E-4',{}, {config:opts.config})
  const response=await pending
  if(response.status()!==200)throw new ProductError('API_NON_2XX',`E-4 queue HTTP ${response.status()}`)
  const queue=await response.json()
  const open=(queue.rows??[]).filter((row:any)=>row.status==='open')
  if(!open.length)throw new HarnessError('CONFIGURATION','E-4 scope inspection needs one open badge sighting.')
  const row=page.locator(`[data-row-key="${open[0].id}"]`)
  await row.getByRole('button',{name:'إسناد إلى موظف'}).click()
  const modal=page.locator('.fixed.inset-0.z-50').filter({hasText:'إسناد البطاقة'}).first()
  const site=modal.getByTestId('e4-map-scope-site')
  const device=modal.getByTestId('e4-map-scope-device')
  await modal.waitFor({state:'visible'})
  if(!await site.isChecked())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 site-wide scope is not the default.')
  if(!await device.isVisible())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 device-specific scope option is not visible.')
  const deviceScopeOption=(await device.locator('xpath=..').innerText()).replace(/\s+/g,' ').trim()
  return{openSightingCount:open.length,siteScopeDefault:true,deviceScopeOption,deviceScopeExplicit:/هذا الجهاز فقط/.test(deviceScopeOption)&&/استثناء/.test(deviceScopeOption)}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','E-4 scope inspection evidence key is required.')
 if(opts.evidence==='full')return step(page,{name:'E-4 inspect mapping scope',actor:'current',screen:'E-4',action:'inspect site and device scope options',expected:'site-wide is default and device-only is an explicit exception'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

export async function mapUnknownBadge(page:ActionPage,input:{deviceSerial:string;punchCount:number;personAlias:string;validFrom:string;scope?:'site'|'device'},opts:ActionOptions={}):Promise<{status:number;sightingId:string;personAlias:string;scope:'site'|'device';siteScopeDefault:boolean;deviceScopeOption:string;reprocess:unknown;visibleSuccess:string}> {
 const run=async()=>{
  const p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/identity/unresolved-badges'),{timeout:30000})
  await gotoScreen(page,'E-4',{}, {config:opts.config})
  const response=await p
  if(response.status()!==200)throw new ProductError('API_NON_2XX',`E-4 queue HTTP ${response.status()}`)
  const queue=await response.json()
  const sighting=(queue.rows??[]).find((x:any)=>x.device_serial===input.deviceSerial&&x.punch_count===input.punchCount&&x.status==='open')
  if(!sighting)throw new HarnessError('SELECTOR_NOT_FOUND','E-4 target sighting absent from unresolved queue')
  const row=page.locator(`[data-row-key="${sighting.id}"]`)
  await row.getByRole('button',{name:'إسناد إلى موظف'}).click()
  const modal=page.locator('.fixed.inset-0.z-50').filter({hasText:'إسناد البطاقة'}).first()
  const siteScope=modal.getByTestId('e4-map-scope-site')
  if(!await siteScope.isChecked())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 did not default the mapping to site-wide')
  const deviceScope=modal.getByTestId('e4-map-scope-device')
  if(!await deviceScope.isVisible())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 did not expose an explicit device-specific mapping option')
  const deviceScopeOption=(await deviceScope.locator('xpath=..').innerText()).replace(/\s+/g,' ').trim()
  const scope=input.scope??'site'
  if(scope==='device'){
   await deviceScope.check()
   if(!await deviceScope.isChecked())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 did not select the explicit device-specific scope')
  }
  await modal.getByLabel('بحث برقم وظيفي أو اسم').fill(input.personAlias)
  await modal.getByLabel('بحث برقم وظيفي أو اسم').press('Enter')
  const candidate=modal.locator('label').filter({hasText:input.personAlias}).first()
  await candidate.waitFor({state:'visible'})
  await candidate.click()
  await modal.getByLabel('سريان من').fill(input.validFrom)
  const result=await clickAndWaitForApi(modal.getByRole('button',{name:'تأكيد الإسناد'}),{page,method:'POST',urlPattern:new RegExp(`/identity/unresolved-badges/${sighting.id}/map$`)})
  const json=result.json as any
  const visibleSuccess=await page.locator('main').getByText(/رُبطت البطاقة|نُسبت/).first().innerText().catch(()=>'')
  return{status:result.status,sightingId:sighting.id,personAlias:input.personAlias,scope,siteScopeDefault:true,deviceScopeOption,reprocess:json.reprocess??json.sighting?.reprocess??null,visibleSuccess:visibleSuccess.replace(/\d{5,}/g,'[badge]')}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'E-4 map unknown badge',actor:'current',screen:'E-4',action:'map to person and auto-reprocess',expected:'quarantined punches reattributed'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
