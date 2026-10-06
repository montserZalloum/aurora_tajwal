import{clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step}from'../index.js'
import type{ActionOptions,ActionPage}from'./types.js'

export async function mapUnknownBadge(page:ActionPage,input:{deviceSerial:string;punchCount:number;personAlias:string;validFrom:string;scope?:'site'|'device'},opts:ActionOptions={}):Promise<{status:number;sightingId:string;personAlias:string;scope:'site'|'device';reprocess:unknown;visibleSuccess:string}> {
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
  const scope=input.scope??'site'
  if(scope==='device')await modal.getByTestId('e4-map-scope-device').check()
  await modal.getByLabel('بحث برقم وظيفي أو اسم').fill(input.personAlias)
  await modal.getByLabel('بحث برقم وظيفي أو اسم').press('Enter')
  const candidate=modal.locator('label').filter({hasText:input.personAlias}).first()
  await candidate.waitFor({state:'visible'})
  await candidate.click()
  await modal.getByLabel('سريان من').fill(input.validFrom)
  const result=await clickAndWaitForApi(modal.getByRole('button',{name:'تأكيد الإسناد'}),{page,method:'POST',urlPattern:new RegExp(`/identity/unresolved-badges/${sighting.id}/map$`)})
  const json=result.json as any
  const visibleSuccess=await page.locator('main').getByText(/رُبطت البطاقة|نُسبت/).first().innerText().catch(()=>'')
  return{status:result.status,sightingId:sighting.id,personAlias:input.personAlias,scope,reprocess:json.reprocess??json.sighting?.reprocess??null,visibleSuccess:visibleSuccess.replace(/\d{5,}/g,'[badge]')}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'E-4 map unknown badge',actor:'current',screen:'E-4',action:'map to person and auto-reprocess',expected:'quarantined punches reattributed'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
