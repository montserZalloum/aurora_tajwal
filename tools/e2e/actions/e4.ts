import{clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step}from'../index.js'
import type{ActionOptions,ActionPage}from'./types.js'

/** Inspect E-4's real scope controls from an open sighting without assigning it. */
export async function inspectMappingScope(page:ActionPage,_input:object={},opts:ActionOptions={}):Promise<{openSightingCount:number;siteScopeDefault:boolean;deviceScopeOption:string;deviceScopeExplicit:boolean}> {
 const run=async()=>{
  const pending=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/identity/unresolved-badges'),{timeout:opts.config?.timeoutMs??30_000})
   .then(async response=>({status:response.status(),queue:await response.json()}))
  await gotoScreen(page,'E-4',{}, {config:opts.config})
  const {status,queue}=await pending
  if(status!==200)throw new ProductError('API_NON_2XX',`E-4 queue HTTP ${status}`)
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

/** Map one open sighting. Prefer the unique employee job number; if only a name is
 * supplied, the action refuses ambiguous matches instead of selecting the first row. */
export async function mapUnknownBadge(page:ActionPage,input:{deviceSerial:string;rawBadge:string;punchCount:number;personAlias:string;personJobNumber?:string;validFrom:string;scope?:'site'|'device'},opts:ActionOptions={}):Promise<{status:number;sightingId:string;rawBadge:string;personAlias:string;personJobNumber:string|null;scope:'site'|'device';siteScopeDefault:boolean;deviceScopeOption:string;reprocess:unknown;visibleSuccess:string}> {
 const run=async()=>{
  const p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/identity/unresolved-badges'),{timeout:30000})
   .then(async response=>({status:response.status(),queue:await response.json()}))
  await gotoScreen(page,'E-4',{badge:input.rawBadge,device:input.deviceSerial}, {config:opts.config})
  const {status,queue}=await p
  if(status!==200)throw new ProductError('API_NON_2XX',`E-4 queue HTTP ${status}`)
  const sightings=(queue.rows??[]).filter((x:any)=>x.device_serial===input.deviceSerial&&x.raw_badge===input.rawBadge&&x.punch_count===input.punchCount&&x.status==='open')
  if(sightings.length!==1)throw new HarnessError(sightings.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',`E-4 expected one open sighting for ${input.rawBadge} at ${input.punchCount} punches; found ${sightings.length}.`)
  const sighting=sightings[0]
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
  const employeeSearch = input.personJobNumber ?? input.personAlias
  await modal.getByLabel('بحث برقم وظيفي أو اسم').fill(employeeSearch)
  await modal.getByLabel('بحث برقم وظيفي أو اسم').press('Enter')
  let candidate
  if (input.personJobNumber) {
   const exactJobNumber = modal.getByText(input.personJobNumber,{exact:true})
   try { await exactJobNumber.first().waitFor({state:'visible',timeout:opts.config?.timeoutMs??15_000}) }
   catch(cause) { throw new HarnessError('SELECTOR_NOT_FOUND',`E-4 did not render a candidate for job number ${input.personJobNumber}.`,{cause}) }
   const matchCount = await exactJobNumber.count()
   if(matchCount!==1)throw new HarnessError(matchCount?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',`E-4 expected one exact job-number result for ${input.personJobNumber}; found ${matchCount}.`)
   candidate = exactJobNumber.locator('xpath=ancestor::label[1]')
  } else {
   const matches=modal.locator('label').filter({hasText:input.personAlias})
   const matchCount=await matches.count()
   if(matchCount!==1)throw new HarnessError(matchCount?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',`E-4 name search for ${input.personAlias} returned ${matchCount} candidate rows; supply the employee job number.`)
   candidate=matches.first()
  }
  await candidate.waitFor({state:'visible'})
  await candidate.click()
  const selected = candidate.locator('input[name="e4-candidate"]')
  if(!await selected.isChecked())throw new ProductError('UI_FEEDBACK_MISMATCH','E-4 did not select the requested employee result.')
  await modal.getByLabel('سريان من').fill(input.validFrom)
  const result=await clickAndWaitForApi(modal.getByRole('button',{name:'تأكيد الإسناد'}),{page,method:'POST',urlPattern:new RegExp(`/identity/unresolved-badges/${sighting.id}/map$`)})
  const json=result.json as any
  const visibleSuccess=await page.locator('main').getByText(/رُبطت البطاقة|نُسبت/).first().innerText().catch(()=>'')
  return{status:result.status,sightingId:sighting.id,rawBadge:input.rawBadge,personAlias:input.personAlias,personJobNumber:input.personJobNumber??null,scope,siteScopeDefault:true,deviceScopeOption,reprocess:json.reprocess??json.sighting?.reprocess??null,visibleSuccess:visibleSuccess.replace(/\d{5,}/g,'[badge]')}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'E-4 map unknown badge',actor:'current',screen:'E-4',action:'map to person and auto-reprocess',expected:'quarantined punches reattributed'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
