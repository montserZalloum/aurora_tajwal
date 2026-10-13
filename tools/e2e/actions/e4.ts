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

export async function mapUnknownBadge(page:ActionPage,input:{deviceSerial:string;punchCount:number;personAlias:string;personSearchKey?:string;personDisplayKey?:string;rawBadge?:string;validFrom:string;scope?:'site'|'device'},opts:ActionOptions={}):Promise<{status:number;sightingId:string;personAlias:string;scope:'site'|'device';siteScopeDefault:boolean;deviceScopeOption:string;reprocess:unknown;visibleSuccess:string}> {
 const run=async()=>{
  const p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/identity/unresolved-badges'),{timeout:30000})
  await gotoScreen(page,'E-4',{}, {config:opts.config})
  const response=await p
  if(response.status()!==200)throw new ProductError('API_NON_2XX',`E-4 queue HTTP ${response.status()}`)
  const queue=await response.json()
  const matches=(queue.rows??[]).filter((x:any)=>x.device_serial===input.deviceSerial&&x.punch_count===input.punchCount&&x.status==='open'&&(!input.rawBadge||x.raw_badge===input.rawBadge))
  if(matches.length!==1)throw new HarnessError(matches.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',matches.length?'E-4 target sighting is ambiguous; provide its raw badge key':'E-4 target sighting absent from unresolved queue')
  const sighting=matches[0]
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
  const personSearchKey=(input.personSearchKey??input.personAlias).trim()
  const displayKey=input.personDisplayKey?.trim()
  const searchByTestId=modal.getByTestId('e4-map-person-search')
  const searchInput=await searchByTestId.count()?searchByTestId:modal.getByLabel('بحث برقم وظيفي أو اسم')
  const normalize=(value:string)=>value.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640\u200E\u200F]/g,'').replace(/\s+/g,' ').trim()
  const loadSearchRows=async(searchKey:string):Promise<Array<{name_ar?:string;master_job_number?:string|null}>>=>{
   const pending=page.waitForResponse(r=>{
    if(r.request().method()!=='GET')return false
    const url=new URL(r.url())
    return url.pathname.endsWith('/persons')&&url.searchParams.get('q')===searchKey
   },{timeout:opts.config?.timeoutMs??30_000})
   await searchInput.fill(searchKey)
   await searchInput.press('Enter')
   let response
   try{response=await pending}
   catch{throw new HarnessError('TIMEOUT','E-4 person search did not return the requested results')}
   if(response.status()!==200)throw new ProductError('API_NON_2XX',`E-4 person search HTTP ${response.status()}`)
   const body=await response.json() as {rows?:Array<{name_ar?:string;master_job_number?:string|null}>}
   return body.rows??[]
  }
  const aliasToken=(value:string)=>normalize(value).split(/[^\p{L}\p{N}]+/u).includes(normalize(input.personAlias))
  const rows=await loadSearchRows(personSearchKey)
  let matchingRows=rows.filter(person=>{
   const jobNumber=String(person.master_job_number??'').trim()
   const name=String(person.name_ar??'')
   if(displayKey)return jobNumber===displayKey
   return jobNumber===personSearchKey||normalize(name)===normalize(personSearchKey)||(normalize(personSearchKey)===normalize(input.personAlias)&&aliasToken(name))
  })
  if(!matchingRows.length&&normalize(personSearchKey)!==normalize(input.personAlias)){
   const aliasRows=await loadSearchRows(input.personAlias)
   matchingRows=aliasRows.filter(person=>{
    const jobNumber=String(person.master_job_number??'').trim()
    return displayKey?jobNumber===displayKey:jobNumber===input.personAlias||aliasToken(String(person.name_ar??''))
   })
  }
  if(matchingRows.length!==1)throw new HarnessError(matchingRows.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',matchingRows.length?'E-4 person search matched multiple exact display keys; refusing to choose':'E-4 person search returned no exact display-key match')
  const matchedJobNumber=String(matchingRows[0]?.master_job_number??'').trim()
  const candidateKey=matchedJobNumber||displayKey||personSearchKey
  if(!candidateKey)throw new HarnessError('SELECTOR_NOT_FOUND','E-4 selected result has no stable display key')
  const candidateRows=modal.getByTestId('e4-map-person-candidate-row')
  if(await candidateRows.count()===0){
   try{await candidateRows.first().waitFor({state:'visible',timeout:5_000})}catch{/* Older builds use the text fallback below. */}
  }
  const renderedRowCount=await candidateRows.count()
  let matchingCandidateIndexes:number[]=[]
  if(renderedRowCount){
   for(let index=0;index<renderedRowCount;index++){
    const candidateRow=candidateRows.nth(index)
    const rowKey=(await candidateRow.getAttribute('data-row-key'))?.trim()
    const renderedJobNumber=(await candidateRow.getByTestId('e4-map-person-candidate-job-number').innerText().catch(()=>'')).trim()
    if(rowKey===candidateKey&&renderedJobNumber===candidateKey)matchingCandidateIndexes.push(index)
   }
   if(matchingCandidateIndexes.length!==1)throw new HarnessError(matchingCandidateIndexes.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',matchingCandidateIndexes.length?'E-4 job number matched multiple rendered candidates; refusing to choose':'E-4 job number did not match a rendered candidate')
   await candidateRows.nth(matchingCandidateIndexes[0]!).click()
  }else{
   const modalExactText=modal.getByText(candidateKey,{exact:true})
   const pageExactText=page.getByText(candidateKey,{exact:true})
   try{await pageExactText.waitFor({state:'visible',timeout:5_000})}catch{throw new HarnessError('SELECTOR_NOT_FOUND','E-4 unique job number was not rendered in the candidate list')}
   if(await modalExactText.count()!==1||await pageExactText.count()!==1)throw new HarnessError('SELECTOR_NOT_FOUND','E-4 unique job number was not rendered in the candidate list')
   const fallbackCandidate=pageExactText.locator('xpath=ancestor::label[1]')
   if(!await fallbackCandidate.isVisible())throw new HarnessError('SELECTOR_NOT_FOUND','E-4 candidate row is not visible')
   await fallbackCandidate.click()
  }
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
