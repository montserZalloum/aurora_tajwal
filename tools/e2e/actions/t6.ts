import { clickAndWaitForApi, gotoScreen, HarnessError, loadConfig, ProductError, step } from '../index.js'
import type { ActionOptions,ActionPage } from './types.js'

export async function readPunchesForPersonDay(page:ActionPage,input:{alias:string;date:string},opts:ActionOptions={}):Promise<{alias:string;date:string;rows:unknown[];pairs:unknown[];totals:Record<string,unknown>;availableIn:string[];availableOut:string[]}> {
  const run=async()=>{
    await gotoScreen(page,'T-6',{}, {config:opts.config})
    await page.getByPlaceholder('اسم أو رقم وظيفي…').fill(input.alias)
    const person=page.locator('select').filter({has:page.locator('option').filter({hasText:input.alias})}).first()
    await page.waitForFunction(alias=>[...document.querySelectorAll('select option')].some(o=>o.textContent?.includes(alias)),input.alias)
    const option=await person.locator('option').evaluateAll((xs,alias)=>xs.find(x=>x.textContent?.includes(alias as string))?.getAttribute('value')??null,input.alias)
    if(!option)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 person ${input.alias} absent`)
    const date=page.locator('input[type=date]').first()
    await person.selectOption(option)
    const p=page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname.endsWith('/punches') && new URL(r.url()).searchParams.get('date')===input.date,{timeout:30000})
    await date.fill(input.date)
    const r=await p
    if(r.status()!==200)throw new ProductError('API_NON_2XX',`T-6 punches HTTP ${r.status()}`)
    const body=await r.json();const rows=body.rows??[];const pairs=body.pairs??[]
    const used=new Set(pairs.flatMap((x:any)=>[x.in_event_id,x.out_event_id]).filter(Boolean))
    const availableIn=rows.filter((x:any)=>x.cleaning_state==='kept'&&x.punch_state==='check_in'&&!used.has(x.id)).map((x:any)=>x.id)
    const availableOut=rows.filter((x:any)=>x.cleaning_state==='kept'&&x.punch_state==='check_out'&&!used.has(x.id)).map((x:any)=>x.id)
    return{alias:input.alias,date:input.date,rows,pairs,totals:body.totals??{},availableIn,availableOut}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:`T-6 ${input.alias} ${input.date}`,actor:'current',screen:'T-6',action:'read punches',expected:'raw and pair rows'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

export async function repairPair(page:ActionPage,input:{inEventId:string;outEventId:string;reasonCode:string;note:string},opts:ActionOptions={}):Promise<{status:number;json:unknown}> {
  const run=async()=>{
    await page.getByTestId('t6-pair-existing').click()
    const selects=page.locator('main select')
    const inSelect=selects.filter({has:page.locator(`option[value="${input.inEventId}"]`)}).first()
    const outSelect=selects.filter({has:page.locator(`option[value="${input.outEventId}"]`)}).first()
    if(!await inSelect.count()||!await outSelect.count())throw new HarnessError('SELECTOR_NOT_FOUND','T-6 selected pair events are not offered')
    await inSelect.selectOption(input.inEventId);await outSelect.selectOption(input.outEventId)
    const reason=page.getByTestId('t6-reason')
    const value=await reason.locator('option').evaluateAll((xs,code)=>xs.find(x=>x.textContent?.includes(code as string))?.getAttribute('value')??null,input.reasonCode)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 reason ${input.reasonCode} absent`)
    await reason.selectOption(value);await page.getByTestId('t6-note').fill(input.note)
    const result=await clickAndWaitForApi(page.getByTestId('t6-submit'),{page,method:'POST',urlPattern:'/api/punches/pair'})
    return{status:result.status,json:result.json}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-6 pair repair',actor:'current',screen:'T-6',action:'repair pair',expected:'one manual pair with reason'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
