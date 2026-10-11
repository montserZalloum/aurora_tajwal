import{clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,step}from'../index.js'
import type{ActionOptions,ActionPage}from'./types.js'

async function selectText(page:ActionPage,testId:string,text:string){
 const select=page.getByTestId(testId)
 await page.waitForFunction(({testId,text})=>[...document.querySelectorAll(`[data-testid="${testId}"] option`)].some(o=>o.textContent?.includes(text)),{testId,text})
 const value=await select.locator('option').evaluateAll((xs,key)=>xs.find(x=>x.textContent?.includes(key as string))?.getAttribute('value')??null,text)
 if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`${testId} ${text} absent`)
 await select.selectOption(value)
 return value
}

/** Match A-17's department by its catalogue code when that code is visible. Exact
 * name is the fallback for older UI builds whose options contain labels only; a
 * substring is used only when it identifies one option, so `Housekeeping` cannot
 * silently select `Expact Housekeeping`.
 */
async function selectDepartment(page:ActionPage,input:{name:string;code?:string}){
 const select=page.getByTestId('a17-target-department')
 await select.waitFor({state:'visible'})
 const options=await select.locator('option').evaluateAll(nodes=>nodes.map(node=>({
  value:node.getAttribute('value')??'', text:(node.textContent??'').replace(/\s+/g,' ').trim(),
 })))
 const byCode=input.code?options.filter(option=>option.text.includes(input.code!)):[]
 const byExact=options.filter(option=>option.text===input.name)
 const byName=options.filter(option=>option.text.includes(input.name))
 const matches=byCode.length?byCode:byExact.length?byExact:byName
 if(matches.length!==1)throw new HarnessError(matches.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',`A-17 department ${input.name}${input.code?` (${input.code})`:''} matched ${matches.length} options.`)
 const value=matches[0]?.value
 if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`A-17 department ${input.name} has no selectable value.`)
 await select.selectOption(value)
 return value
}

export async function createPersonDayAuthorization(page:ActionPage,input:{siteName:string;departmentName:string;personAlias:string;date:string;hoursCeiling:string;reasonText:string;requesterId:string;note:string;attachmentPath:string},opts:ActionOptions={}):Promise<{status:number;id:string;scopeKind:string;fromDate:string;toDate:string;hoursCeiling:string;requestedBy:string;authorisedBy:string}> {
 const run=async()=>{
  await gotoScreen(page,'A-17',{}, {config:opts.config})
  await page.getByTestId('a17-create-authorization').click()
  const modal=page.getByTestId('dialog-create-authorization')
  await modal.getByTestId('a17-target-mode').getByRole('button',{name:'شخص-يوم'}).click()
  await selectText(page,'a17-target-site',input.siteName)
  await selectText(page,'a17-target-department',input.departmentName)
  await selectText(page,'a17-target-person',input.personAlias)
  await modal.getByTestId('a17-valid-from').fill(input.date)
  await modal.getByTestId('a17-hour-ceiling').fill(input.hoursCeiling)
  await selectText(page,'a17-reason',input.reasonText)
  await modal.getByTestId('a17-requester').selectOption(input.requesterId)
  await modal.getByTestId('a17-note').fill(input.note)
  await modal.getByTestId('a17-attachment').setInputFiles(input.attachmentPath)
  const result=await clickAndWaitForApi(modal.getByTestId('a17-submit'),{page,method:'POST',urlPattern:'/api/overtime-authorizations',timeoutMs:60000})
  const body=result.json as any;const created=body.authorization??body.item??body
  return{status:result.status,id:String(created.id??''),scopeKind:String(created.scope_kind??''),fromDate:String(created.from_date??''),toDate:String(created.to_date??''),hoursCeiling:String(created.hours_ceiling??''),requestedBy:String(created.requested_by??''),authorisedBy:String(created.authorised_by??'')}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'A-17 person-day authorization',actor:'current',screen:'A-17',action:'create with distinct requester',expected:'authorized OT coverage'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

/** Create one signed-source authorization over a department and date range through A-17. */
export async function createDepartmentPeriodAuthorization(page:ActionPage,input:{siteName:string;departmentName:string;departmentCode?:string;fromDate:string;toDate:string;hoursCeiling:string;reasonText:string;requesterId:string;note:string;attachmentPath:string},opts:ActionOptions={}):Promise<{status:number;id:string;scopeKind:string;fromDate:string;toDate:string;hoursCeiling:string;requestedBy:string;authorisedBy:string}> {
 const run=async()=>{
  await gotoScreen(page,'A-17',{}, {config:opts.config})
  await page.getByTestId('a17-create-authorization').click()
  const modal=page.getByTestId('dialog-create-authorization')
  await modal.getByTestId('a17-target-mode').getByRole('button',{name:'قسم',exact:true}).click()
  await selectText(page,'a17-target-site',input.siteName)
  await selectDepartment(page,{name:input.departmentName,code:input.departmentCode})
  await modal.getByTestId('a17-valid-from').fill(input.fromDate)
  await modal.getByTestId('a17-valid-to').fill(input.toDate)
  await modal.getByTestId('a17-hour-ceiling').fill(input.hoursCeiling)
  await selectText(page,'a17-reason',input.reasonText)
  await modal.getByTestId('a17-requester').selectOption(input.requesterId)
  await modal.getByTestId('a17-note').fill(input.note)
  await modal.getByTestId('a17-attachment').setInputFiles(input.attachmentPath)
  const result=await clickAndWaitForApi(modal.getByTestId('a17-submit'),{page,method:'POST',urlPattern:'/api/overtime-authorizations',timeoutMs:60000})
  const body=result.json as any;const created=body.authorization??body.item??body
  return{status:result.status,id:String(created.id??''),scopeKind:String(created.scope_kind??''),fromDate:String(created.from_date??''),toDate:String(created.to_date??''),hoursCeiling:String(created.hours_ceiling??''),requestedBy:String(created.requested_by??''),authorisedBy:String(created.authorised_by??'')}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'A-17 department-period authorization',actor:'current',screen:'A-17',action:'create with distinct requester',expected:'department OT is authorized for the selected date range'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
