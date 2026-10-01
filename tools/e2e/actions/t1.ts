import {clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step} from '../index.js'
import type {ActionOptions,ActionPage} from './types.js'

export async function openPersonDay(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string},opts:ActionOptions={}):Promise<{contractId:string;cellText:string;recordId:string|null;gridCell:unknown}> {
  await gotoScreen(page,'T-1',{}, {config:opts.config})
  const site=page.getByTestId('t1-site')
  await page.waitForFunction(name=>[...document.querySelectorAll('[data-testid="t1-site"] option')].some(x=>x.textContent?.includes(name)),input.siteName)
  const siteValue=await site.locator('option').evaluateAll((xs,name)=>xs.find(x=>x.textContent?.includes(name as string))?.getAttribute('value')??null,input.siteName)
  if(!siteValue)throw new HarnessError('SELECTOR_NOT_FOUND','T-1 site absent')
  await site.selectOption(siteValue)
  const department=page.getByTestId('t1-department')
  await page.waitForFunction(name=>[...document.querySelectorAll('[data-testid="t1-department"] option')].some(x=>x.textContent?.includes(name)),input.departmentName)
  const deptValue=await department.locator('option').evaluateAll((xs,name)=>xs.find(x=>x.textContent?.includes(name as string))?.getAttribute('value')??null,input.departmentName)
  if(!deptValue)throw new HarnessError('SELECTOR_NOT_FOUND','T-1 department absent')
  await department.selectOption(deptValue)
  const month=page.getByTestId('t1-period-month')
  const targetYear=Number(input.date.slice(0,4))
  for(let i=0;i<12;i++){
    const first=await month.locator('option').first().getAttribute('value');const year=Number(first?.slice(0,4))
    if(year===targetYear)break
    await page.getByTestId(year<targetYear?'t1-period-year-next':'t1-period-year-previous').click()
  }
  const p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/attendance/grid')&&new URL(r.url()).searchParams.get('period')===input.date.slice(0,7)&&new URL(r.url()).searchParams.get('department')===deptValue,{timeout:30000})
  await month.selectOption(input.date.slice(0,7));const r=await p
  if(r.status()!==200)throw new ProductError('API_NON_2XX',`T-1 grid HTTP ${r.status()}`)
  const grid=await r.json()
  const group=(grid.groups??[]).find((x:any)=>x.name_ar?.includes(input.alias))
  const row=group?.rows?.[0]
  if(!row)throw new HarnessError('SELECTOR_NOT_FOUND',`T-1 contract for ${input.alias} absent`)
  const contractId=row.employment_contract_id as string
  const scroller=page.locator('main div.overflow-auto.relative').first()
  const target=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${contractId}"][data-col-key="${input.date}"]`))
  for(let i=0;i<24&&!(await target.count());i++){
    await scroller.evaluate(el=>{el.scrollTop=Math.min(el.scrollTop+el.clientHeight,el.scrollHeight)})
    await page.waitForTimeout(80)
  }
  if(!await target.count())throw new HarnessError('SELECTOR_NOT_FOUND',`T-1 day cell for ${input.alias} ${input.date} absent`)
  await target.scrollIntoViewIfNeeded()
  const cell=row.cells[Number(input.date.slice(-2))-1]
  return{contractId,cellText:(await target.innerText()).trim(),recordId:cell?.record_id??null,gridCell:cell}
}

export async function createManualEntry(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string;clockIn:string;clockOut:string;reasonCode:string;note:string},opts:ActionOptions={}):Promise<{status:number;json:unknown;cellText:string}> {
  const run=async()=>{
    const opened=await openPersonDay(page,input,opts)
    if(opened.recordId)throw new HarnessError('CONFIGURATION','Manual create target already has a record')
    const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${opened.contractId}"][data-col-key="${input.date}"]`))
    await cell.dblclick()
    const editor=page.getByTestId('t1-edit-popover')
    await editor.getByTestId('t1-edit-mode').getByRole('button',{name:'من–إلى'}).click()
    await editor.getByTestId('t1-edit-clock-in').fill(input.clockIn)
    await editor.getByTestId('t1-edit-clock-out').fill(input.clockOut)
    const reason=editor.getByTestId('t1-edit-reason')
    const value=await reason.locator('option').evaluateAll((xs,code)=>xs.find(x=>x.textContent?.includes(code as string))?.getAttribute('value')??null,input.reasonCode)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-1 reason ${input.reasonCode} absent`)
    await reason.selectOption(value);await editor.getByTestId('t1-edit-note').fill(input.note)
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/attendance/manual'),{timeout:30000}).then(r=>({type:'response' as const,response:r})).catch(()=>null)
    // The fixed editor may extend below the viewport on a virtualized row;
    // Enter on its clock field is the documented T-1 save shortcut.
    await editor.getByTestId('t1-edit-clock-out').press('Enter')
    const validation=editor.locator('.text-red-600').first().waitFor({state:'visible',timeout:3000}).then(()=>({type:'validation' as const})).catch(()=>null)
    const first=await Promise.race([response,validation])
    if(first?.type==='validation')throw new ProductError('VISIBLE_ERROR',await editor.locator('.text-red-600').first().innerText())
    const outcome=first?.type==='response'?first:await response
    if(!outcome)throw new HarnessError('TIMEOUT','T-1 save produced neither API response nor visible validation')
    const r=outcome.response
    if(r.status()<200||r.status()>=300)throw new ProductError('API_NON_2XX',`T-1 manual HTTP ${r.status()}`)
    const json=await r.json()
    await page.getByTestId('t1-edit-popover').waitFor({state:'hidden'})
    return{status:r.status(),json,cellText:(await cell.innerText()).trim()}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-1 manual entry',actor:'current',screen:'T-1',action:'create clock interval',expected:'one 12-hour record'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

export async function readDayDetail(page:ActionPage,input:{contractId:string;date:string},opts:ActionOptions={}):Promise<{text:string;whyText:string}> {
  const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${input.contractId}"][data-col-key="${input.date}"]`))
  await cell.click()
  const panel=page.getByTestId('t1-day-detail')
  await panel.waitFor({state:'visible'})
  const text=await panel.innerText()
  const whyText=await panel.getByTestId('t1-day-detail-why').innerText().catch(()=>'')
  if(opts.evidence==='shot'&&opts.evidenceKey)await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true})
  return{text,whyText}
}

export async function correctManualEntry(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string;clockIn:string;clockOut:string;reasonCode:string;note:string},opts:ActionOptions={}):Promise<{status:number;json:unknown;cellText:string}> {
  const run=async()=>{
    const opened=await openPersonDay(page,input,opts)
    if(!opened.recordId)throw new HarnessError('CONFIGURATION','T-1 correction requires an existing day record')
    const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${opened.contractId}"][data-col-key="${input.date}"]`))
    await cell.dblclick()
    const editor=page.getByTestId('t1-edit-popover')
    await editor.getByTestId('t1-edit-mode').getByRole('button',{name:'من–إلى'}).click()
    await editor.getByTestId('t1-edit-clock-in').fill(input.clockIn)
    await editor.getByTestId('t1-edit-clock-out').fill(input.clockOut)
    const reason=editor.getByTestId('t1-edit-reason')
    const value=await reason.locator('option').evaluateAll((xs,code)=>xs.find(x=>x.textContent?.includes(code as string))?.getAttribute('value')??null,input.reasonCode)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-1 reason ${input.reasonCode} absent`)
    await reason.selectOption(value)
    await editor.getByTestId('t1-edit-note').fill(input.note)
    const p=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(`/attendance/${opened.recordId}`),{timeout:30000})
    await editor.getByTestId('t1-edit-clock-out').press('Enter')
    const response=await p
    if(response.status()<200||response.status()>=300){
      const body=await response.json().catch(()=>null)
      const error=body?.error??body
      throw new ProductError('API_NON_2XX',`T-1 correction HTTP ${response.status()}: ${error?.code??'unknown'} ${error?.message_en??error?.messageEn??error?.message??''}`)
    }
    await editor.waitFor({state:'hidden'})
    return{status:response.status(),json:await response.json(),cellText:(await cell.innerText()).trim()}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-1 manual correction',actor:'current',screen:'T-1',action:'correct clock interval',expected:'updated record with reason'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const result=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return result
}

/** T-2 is the only shipped positive out-of-roster control; exposed here for T-1/T-4 day workflows in QP-1. */
export async function acceptOutOfRosterViaDailySheet(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string},opts:ActionOptions={}):Promise<{status:number;json:unknown;acceptedVisible:boolean}> {
  const run=async()=>{
    await gotoScreen(page,'T-2',{}, {config:opts.config})
    await page.getByTestId('t2-date').fill(input.date)
    for(const [id,name] of [['t2-site',input.siteName],['t2-department',input.departmentName]] as const){
      const select=page.getByTestId(id)
      await page.waitForFunction(({id,name})=>[...document.querySelectorAll(`[data-testid="${id}"] option`)].some(o=>o.textContent?.includes(name)),{id,name})
      const value=await select.locator('option').evaluateAll((xs,text)=>xs.find(x=>x.textContent?.includes(text as string))?.getAttribute('value')??null,name)
      if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-2 scope ${name} absent`)
      await select.selectOption(value)
    }
    const row=page.locator('main table tbody tr').filter({hasText:input.alias}).first()
    await row.waitFor({state:'visible'})
    const button=row.getByTestId('t2-accept-out-of-roster')
    if(!await button.count())throw new HarnessError('SELECTOR_NOT_FOUND',`T-2 acceptance control absent for ${input.alias} ${input.date}`)
    const result=await clickAndWaitForApi(button,{page,method:'POST',urlPattern:/\/api\/attendance\/[^/]+\/accept-out-of-roster$/})
    const acceptedBadge=row.getByText('مقبول',{exact:true})
    await acceptedBadge.waitFor({state:'visible',timeout:8000}).catch(()=>undefined)
    return{status:result.status,json:result.json,acceptedVisible:await acceptedBadge.isVisible().catch(()=>false)}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-2 accept out of roster',actor:'current',screen:'T-2',action:'accept captured out-of-roster work',expected:'payable classification after positive decision'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
