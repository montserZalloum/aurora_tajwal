import { clickAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step } from '../index.js'
import type {ActionOptions,ActionPage} from './types.js'
import path from 'node:path'

async function onForm(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string},opts:ActionOptions){
  await gotoScreen(page,'T-8',{}, {config:opts.config})
  const scope=page.locator('select').filter({has:page.locator('option').filter({hasText:input.siteName})}).first()
  const site=await scope.locator('option').evaluateAll((xs,name)=>xs.find(x=>x.textContent?.includes(name as string))?.getAttribute('value')??null,input.siteName)
  if(!site)throw new HarnessError('SELECTOR_NOT_FOUND',`T-8 site ${input.siteName} absent`)
  await scope.selectOption(site)
  const dept=page.locator('select').filter({has:page.locator('option').filter({hasText:input.departmentName})}).first()
  await dept.waitFor({state:'visible'})
  const department=await dept.locator('option').evaluateAll((xs,name)=>xs.find(x=>x.textContent?.includes(name as string))?.getAttribute('value')??null,input.departmentName)
  if(!department)throw new HarnessError('SELECTOR_NOT_FOUND',`T-8 department ${input.departmentName} absent`)
  await dept.selectOption(department)
  const picker=page.locator('[data-month-picker]').first()
  const month=picker.locator('select').first()
  const year=Number(input.date.slice(0,4))
  for(let n=0;n<12;n++){
    const first=await month.locator('option').first().getAttribute('value');const current=Number(first?.slice(0,4))
    if(current===year)break
    await picker.getByRole('button',{name:current<year?'السنة التالية':'السنة السابقة'}).click()
  }
  await month.selectOption(input.date.slice(0,7))
  const employee=page.locator('main select').first()
  await page.waitForFunction(alias=>[...(document.querySelector('main select') as HTMLSelectElement)?.options??[]].some(o=>o.textContent?.includes(alias)),input.alias)
  const contract=await employee.locator('option').evaluateAll((xs,alias)=>xs.find(x=>x.textContent?.includes(alias as string))?.getAttribute('value')??null,input.alias)
  if(!contract)throw new HarnessError('SELECTOR_NOT_FOUND',`T-8 employee ${input.alias} absent`)
  await employee.selectOption(contract)
  const day=page.locator('main select').nth(1)
  const detailResponse=page.waitForResponse(response=>response.request().method()==='GET'&&/\/api\/attendance\/[^/]+$/.test(new URL(response.url()).pathname),{timeout:30000})
  await day.selectOption(String(Number(input.date.slice(-2))))
  const response=await detailResponse
  if(!response.ok())throw new ProductError('API_NON_2XX',`T-8 persisted history HTTP ${response.status()}`)
  const heading=page.getByText('سجل التعديلات',{exact:true})
  await heading.waitFor({state:'visible'})
  const history=heading.locator('xpath=ancestor::*[.//table][1]').locator('table tbody')
  const empty=page.getByText('لا تعديلات موثّقة لهذا السجل.',{exact:true})
  await Promise.race([history.waitFor({state:'visible'}),empty.waitFor({state:'visible'})])
}

export async function createAdjustment(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string;toHours:string;reasonText:string;note:string;kind?:'discretion'|'correction'},opts:ActionOptions={}):Promise<{status:number;json:unknown;visibleAudit:string}> {
  const run=async()=>{
    await onForm(page,input,opts)
    await page.locator('main input[type=number]').first().fill(input.toHours)
    const reason=page.getByTestId('t8-reason')
    const value=await reason.locator('option').evaluateAll((xs,text)=>xs.find(x=>x.textContent?.includes(text as string))?.getAttribute('value')??null,input.reasonText)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-8 reason ${input.reasonText} absent`)
    await reason.selectOption(value)
    const kindSelect=page.getByTestId('t8-kind')
    if(!(await kindSelect.count()))throw new HarnessError('SELECTOR_NOT_FOUND','T-8 adjustment kind selector is missing')
    const requestedKind=input.kind??'discretion'
    await kindSelect.selectOption(requestedKind)
    const selectedKind=await kindSelect.inputValue()
    if(selectedKind!==requestedKind)throw new HarnessError('CONFIGURATION',`T-8 selected kind ${selectedKind}; expected ${requestedKind}`)
    await page.getByTestId('t8-note').fill(input.note)
    const result=await clickAndWaitForApi(page.getByRole('button',{name:'حفظ التعديل المسبَّب'}),{page,method:'PUT',urlPattern:/\/api\/attendance\/[^/]+$/})
    const visibleAudit=await page.getByText('سجل التعديلات',{exact:true}).locator('xpath=ancestor::*[.//table][1]').locator('table tbody tr').evaluateAll(rows=>rows.map(row=>{
      const cells=[...row.querySelectorAll('td')].map(c=>c.textContent?.trim().replace(/\s+/g,' ')??'')
      return [cells[0],cells[1],cells[2],cells[3],cells[4]?'[actor recorded]':'',cells[5],cells[6]].filter(Boolean).join(' | ')
    }).join('\n')).catch(()=>'')
    const json=JSON.parse(JSON.stringify(result.json),(key,value)=>key==='actor_name_ar'||key==='actor_name_en'?'[owning actor]':value)
    return{status:result.status,json,visibleAudit}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-8 adjustment',actor:'current',screen:'T-8',action:'create adjustment',expected:'saved adjustment and audit'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const v=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return v
}

export async function probeCeilingRefusal(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string;toHours:string;reasonText:string;note:string},opts:ActionOptions={}):Promise<{status:number;message:string}> {
  const run=async()=>{
    await onForm(page,input,opts)
    await page.locator('main input[type=number]').first().fill(input.toHours)
    const reason=page.getByTestId('t8-reason')
    const value=await reason.locator('option').evaluateAll((xs,text)=>xs.find(x=>x.textContent?.includes(text as string))?.getAttribute('value')??null,input.reasonText)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-8 reason absent`)
    await reason.selectOption(value);const kindSelect=page.getByTestId('t8-kind');if(await kindSelect.count())await kindSelect.selectOption('discretion');else await page.locator('main select').filter({has:page.locator('option[value="correction"]')}).selectOption('discretion');await page.getByTestId('t8-note').fill(input.note)
    const p=page.waitForResponse(r=>r.request().method()==='PUT'&&/\/api\/attendance\/[^/]+$/.test(new URL(r.url()).pathname),{timeout:30000})
    await page.getByRole('button',{name:'حفظ التعديل المسبَّب'}).click();const r=await p
    const message=await page.getByTestId('t8-error').innerText().catch(()=>'')
    return{status:r.status(),message}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

export async function readAdjustments(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string},opts:ActionOptions={}):Promise<{alias:string;date:string;rows:string[];limitationText:string}> {
  const run=async()=>{
    await onForm(page,input,opts)
    const empty=page.getByText('لا تعديلات موثّقة لهذا السجل.',{exact:true})
    if(await empty.isVisible().catch(()=>false))return{alias:input.alias,date:input.date,rows:[] as string[],limitationText:''}
    const table=page.getByText('سجل التعديلات',{exact:true}).locator('xpath=ancestor::*[.//table][1]').locator('table')
    const rows=await table.locator('tbody tr').evaluateAll(els=>els.map(row=>{
      const cells=[...row.querySelectorAll('td')].map(c=>c.textContent?.trim().replace(/\s+/g,' ')??'')
      return [cells[0],cells[1],cells[2],cells[3],cells[4]?'[actor recorded]':'',cells[5],cells[6]].filter(Boolean).join(' | ')
    }))
    const limitationText=await page.getByText('السجل الكامل يظهر بعد إنشاء واجهة GET').innerText().catch(()=>'')
    return{alias:input.alias,date:input.date,rows,limitationText}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  const value=opts.evidence==='full'
    ? await step(page,{name:'T-8 persisted adjustment history',actor:'U-140',screen:'T-8',action:'read adjustment history',expected:'Persisted adjustment row shows hours, effective date, actor, reason and time.'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
    : await run()
  if(opts.evidence==='shot'){
    const table=page.getByText('سجل التعديلات',{exact:true}).locator('xpath=ancestor::*[.//table][1]').locator('table')
    await table.evaluate(element=>element.querySelectorAll('tbody tr').forEach(row=>{const cell=row.querySelectorAll('td')[4];if(cell)cell.textContent='[actor recorded]'}))
    await table.screenshot({path:path.join((opts.config??loadConfig()).runDir,'screenshots',`${opts.evidenceKey}.png`),animations:'disabled'})
  }
  return value
}
