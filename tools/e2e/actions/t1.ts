import {clickAndWaitForApi,pressAndWaitForApi,gotoScreen,HarnessError,loadConfig,ProductError,step} from '../index.js'
import { withEvidence } from './_ui.js'
import type { Locator } from 'playwright-core'
import type {ActionOptions,ActionPage} from './types.js'

export type T2WorkerReference =
  | { worker: string; personId?: never; alias?: never }
  | { personId: string; worker?: never; alias?: never }
  | { alias: string; worker?: never; personId?: never }

/** Normalize the Arabic name/job number text that T-2 renders before matching a business key. */
export function normalizeT2WorkerText(value: string): string {
  return value.normalize('NFKC')
    .replace(/[\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleLowerCase()
}

/** Resolve T-2's stable row test id by person id or the displayed name/job number. */
export async function matchingT2WorkerRows(page: ActionPage, reference: T2WorkerReference): Promise<Locator[]> {
  const rows = page.getByTestId('t2-row')
  const count = await rows.count()
  const matches: Locator[] = []
  const personId = reference.personId
  const workerText = reference.worker ?? reference.alias
  if (!personId && !workerText) throw new HarnessError('CONFIGURATION', 'T-2 worker lookup needs a name/job number or person id.')
  for (let index = 0; index < count; index += 1) {
    const row = rows.nth(index)
    if (personId) {
      const rowPersonId = normalizeT2WorkerText(await row.getAttribute('data-person-id') ?? '')
      if (rowPersonId === normalizeT2WorkerText(personId)) matches.push(row)
      continue
    }
    const text = normalizeT2WorkerText(await row.innerText())
    if (workerText && text.includes(normalizeT2WorkerText(workerText))) matches.push(row)
  }
  return matches
}

export async function openPersonDay(page:ActionPage,input:{alias:string;date:string;siteName:string;departmentName:string;contractId?:string},opts:ActionOptions={}):Promise<{contractId:string;cellText:string;recordId:string|null;gridCell:unknown}> {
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
  const group=(grid.groups??[]).find((x:any)=>x.name_ar?.includes(input.alias)||String(x.job_no??'')===input.alias)
  const groupRows=group?.rows??[]
  const rows=input.contractId?groupRows.filter((candidate:any)=>candidate.employment_contract_id===input.contractId):groupRows
  if(!input.contractId&&groupRows.length>1)throw new HarnessError('SELECTOR_AMBIGUOUS',`T-1 has ${groupRows.length} contract rows for ${input.alias} ${input.date}; pass the effective employment contract ID.`)
  const row=rows.length===1?rows[0]:undefined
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

function assertEditableDayCell(gridCell: unknown): void {
  const locked = gridCell && typeof gridCell === 'object' && 'locked' in gridCell
    ? (gridCell as { locked?: unknown }).locked
    : undefined
  if (typeof locked !== 'boolean') {
    throw new HarnessError('CONFIGURATION', 'T-1 did not return the selected day-cell lock state.')
  }
  if (locked) {
    throw new HarnessError('CONFIGURATION', 'T-1 target day is locked; no attendance mutation was submitted.')
  }
}

/** Retry T-1's visible manual classification request for the currently selected department and month. */
export async function retryClassification(page:ActionPage,input:{scopeRef:string;period:string},opts:ActionOptions={}):Promise<{status:number;request:Record<string,unknown>}> {
  const run=async()=>{
    const button=page.getByTestId('t1-classification-action')
      .or(page.getByRole('button',{name:'إعادة المحاولة يدوياً',exact:true})).first()
    await button.waitFor({state:'visible',timeout:opts.config?.timeoutMs??30000})
    const response=await clickAndWaitForApi<Record<string,unknown>>(button,{
      page,
      method:'POST',
      urlPattern:/\/api\/classification\/requests(?:\?|$)/,
      timeoutMs:opts.config?.timeoutMs??30000,
    })
    const request=response.json
    if(request.scope_kind!=='department'||request.scope_ref!==input.scopeRef||request.period!==input.period||typeof request.id!=='string'){
      throw new HarnessError('CONFIGURATION',`T-1 manual classification request did not match ${input.scopeRef} ${input.period}: ${JSON.stringify(request)}`)
    }
    return{status:response.status,request}
  }
  return withEvidence(page,opts,{name:'Retry manual classification',screen:'T-1',expected:`department classification request queued for ${input.period}`},run)
}

type ManualClockSegment = { clockIn: string; clockOut: string; endsNextDay?: boolean }
type ManualDayInput = {
  alias: string; date: string; siteName: string; departmentName: string; contractId?: string
  clockIn?: string; clockOut?: string; segments?: readonly ManualClockSegment[]
  reasonCode: string; note: string
}

function manualSegments(input: ManualDayInput): readonly ManualClockSegment[] {
  const segments = input.segments ?? (input.clockIn && input.clockOut
    ? [{ clockIn: input.clockIn, clockOut: input.clockOut }]
    : [])
  if (!segments.length) throw new HarnessError('CONFIGURATION', 'T-1 manual entry requires IN and OUT clocks for every segment.')
  return segments
}

async function fillSegmentEditor(page: ActionPage, input: ManualDayInput): Promise<void> {
  const editor = page.getByTestId('t1-edit-popover')
  const segments = manualSegments(input)
  const add = editor.getByTestId('t1-segment-add')
  let rows = editor.getByTestId('t1-segment-row')
  while (await rows.count() < segments.length) {
    await add.click()
    rows = editor.getByTestId('t1-segment-row')
  }
  while (await rows.count() > segments.length) {
    await rows.last().getByTestId('t1-segment-remove').click()
    rows = editor.getByTestId('t1-segment-row')
  }
  for (const [index, segment] of segments.entries()) {
    const row = rows.nth(index)
    await row.getByTestId('t1-segment-in').fill(segment.clockIn)
    await row.getByTestId('t1-segment-out').fill(segment.clockOut)
    const nextDay = row.getByTestId('t1-segment-next-day')
    if (segment.endsNextDay && !(await nextDay.isChecked())) await nextDay.check()
    if (!segment.endsNextDay && await nextDay.isChecked()) await nextDay.uncheck()
  }
  const reason = editor.getByTestId('t1-edit-reason')
  const value = await reason.locator('option').evaluateAll((xs, code) =>
    xs.find((option) => option.textContent?.includes(code as string))?.getAttribute('value') ?? null,
    input.reasonCode,
  )
  if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `T-1 reason ${input.reasonCode} absent`)
  await reason.selectOption(value)
  await editor.getByTestId('t1-edit-note').fill(input.note)
}

async function saveT1Segments(page: ActionPage, recordId: string | null) {
  return pressAndWaitForApi(page.getByTestId('t1-edit-popover').getByTestId('t1-segment-out').last(), 'Enter', {
    page,
    method: recordId ? 'PUT' : 'POST',
    urlPattern: recordId ? new RegExp(`/api/attendance/${recordId}/segments(?:\\?|$)`) : /\/api\/attendance\/manual(?:\?|$)/,
    timeoutMs: 30_000,
  })
}

export async function createManualEntry(page:ActionPage,input:ManualDayInput,opts:ActionOptions={}):Promise<{status:number;json:unknown;cellText:string}> {
  const run=async()=>{
    const opened=await openPersonDay(page,input,opts)
    assertEditableDayCell(opened.gridCell)
    if(opened.recordId)throw new HarnessError('CONFIGURATION','Manual create target already has a record')
    const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${opened.contractId}"][data-col-key="${input.date}"]`))
    await cell.dblclick()
    await page.getByTestId('t1-edit-popover').waitFor({state:'visible'})
    await fillSegmentEditor(page,input)
    const editor=page.getByTestId('t1-edit-popover')
    const submittedSegments=await editor.getByTestId('t1-segment-row').evaluateAll(rows=>rows.map(row=>({
      clockIn:(row.querySelector('[data-testid="t1-segment-in"]') as HTMLInputElement|null)?.value??'',
      clockOut:(row.querySelector('[data-testid="t1-segment-out"]') as HTMLInputElement|null)?.value??'',
      endsNextDay:(row.querySelector('[data-testid="t1-segment-next-day"]') as HTMLInputElement|null)?.checked??false,
    })))
    const reasonSelected=Boolean(await editor.getByTestId('t1-edit-reason').inputValue())
    const notePresent=(await editor.getByTestId('t1-edit-note').inputValue()).trim().length>0
    const writeRequests:string[]=[]
    const trackWrite=(request:{method():string;url():string})=>{
      const method=request.method().toUpperCase()
      if(method==='POST'||method==='PUT')writeRequests.push(`${method} ${new URL(request.url()).pathname}`)
    }
    page.on('request',trackWrite)
    let result:Awaited<ReturnType<typeof saveT1Segments>>
    try{result=await saveT1Segments(page,null)}catch(cause){
      const timedOut=cause instanceof HarnessError?cause.kind==='TIMEOUT':cause instanceof Error&&cause.name==='TimeoutError'
      if(!timedOut)throw cause
      const editorVisible=await editor.isVisible().catch(()=>false)
      const uiMessage=editorVisible?(await editor.getByTestId('t1-edit-error').innerText().catch(()=>'')).trim():''
      throw new HarnessError('TIMEOUT',`T-1 segment save received no matching API response; editorVisible=${editorVisible}; submittedSegments=${JSON.stringify(submittedSegments)}; reasonSelected=${reasonSelected}; notePresent=${notePresent}; writeRequests=${JSON.stringify(writeRequests)}; uiMessage=${uiMessage||'(none)'}`,{cause})
    }finally{page.off('request',trackWrite)}
    await page.getByTestId('t1-edit-popover').waitFor({state:'hidden'})
    return{status:result.status,json:result.json,cellText:(await cell.innerText()).trim()}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-1 manual entry',actor:'current',screen:'T-1',action:'create clock segment(s)',expected:'one segment-backed attendance record'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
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

export async function correctManualEntry(page:ActionPage,input:ManualDayInput,opts:ActionOptions={}):Promise<{status:number;json:unknown;cellText:string}> {
  const run=async()=>{
    const opened=await openPersonDay(page,input,opts)
    if(!opened.recordId)throw new HarnessError('CONFIGURATION','T-1 correction requires an existing day record')
    const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${opened.contractId}"][data-col-key="${input.date}"]`))
    await cell.dblclick()
    const editor=page.getByTestId('t1-edit-popover')
    await editor.waitFor({state:'visible'})
    await fillSegmentEditor(page,input)
    const result=await saveT1Segments(page,opened.recordId)
    await editor.waitFor({state:'hidden'})
    return{status:result.status,json:result.json,cellText:(await cell.innerText()).trim()}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-1 manual correction',actor:'current',screen:'T-1',action:'replace clock segment(s)',expected:'updated record with reason'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const result=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return result
}

/** Adjust payable hours on a typed T-1 day without changing its clock segments. */
export async function adjustHours(page:ActionPage,input:{
  alias:string;date:string;siteName:string;departmentName:string;contractId?:string
  hours:string;kind:'discretion'|'approved_reduction';reasonText:string;note:string
  /** Refuse unless the day's clock segments came from the fingerprint device (G-93 device-origin correction). */
  requireDeviceEvidence?:boolean
},opts:ActionOptions={}):Promise<{status:number;json:unknown;cellText:string;deviceEvidenceReadOnly:boolean}> {
  return withEvidence(page,opts,{name:'Adjust T-1 payable hours',screen:'T-1',expected:`the selected day reflects ${input.hours} payable hours with an audit reason`},async()=>{
    const numericHours=Number(input.hours)
    if(!Number.isFinite(numericHours)||numericHours<0||numericHours>24)throw new HarnessError('CONFIGURATION','T-1 adjusted hours must be a number from 0 through 24.')
    if(!input.reasonText.trim()||!input.note.trim())throw new HarnessError('CONFIGURATION','T-1 hours adjustment requires a visible reason and an audit note.')
    const opened=await openPersonDay(page,input,opts)
    if(!opened.recordId)throw new HarnessError('CONFIGURATION','T-1 hours adjustment requires an existing attendance record.')
    assertEditableDayCell(opened.gridCell)
    const cell=page.getByTestId('t1-cell').and(page.locator(`[data-row-key="${opened.contractId}"][data-col-key="${input.date}"]`))
    await cell.dblclick()
    const editor=page.getByTestId('t1-edit-popover')
    await editor.waitFor({state:'visible'})
    const deviceGuidance=editor.getByTestId('t1-segment-read-only')
      .or(editor.getByText('فترات اليوم سجّلها جهاز البصمة',{exact:false})).first()
    const deviceEvidenceReadOnly=await deviceGuidance.isVisible().catch(()=>false)
    if(input.requireDeviceEvidence&&!deviceEvidenceReadOnly)throw new HarnessError('CONFIGURATION','The configured T-1 adjustment target is not a device-origin day.')
    const hours=editor.getByTestId('t1-edit-hours').or(editor.getByLabel('تعديل الساعات فقط')).first()
    if(!await hours.isVisible().catch(()=>false))throw new HarnessError('SELECTOR_NOT_FOUND','T-1 hours-only adjustment is not offered for this day.')
    await hours.fill(input.hours)
    const kind=editor.getByTestId('t1-edit-kind')
    await kind.waitFor({state:'visible'})
    await kind.selectOption(input.kind)
    const reason=editor.getByTestId('t1-edit-reason')
    const reasonValue=await reason.locator('option').evaluateAll((options,text)=>options.find(option=>option.textContent?.trim()===text||option.textContent?.includes(text as string))?.getAttribute('value')??null,input.reasonText)
    if(!reasonValue)throw new HarnessError('SELECTOR_NOT_FOUND',`T-1 reason ${input.reasonText} is absent.`)
    await reason.selectOption(reasonValue)
    await editor.getByTestId('t1-edit-note').fill(input.note)
    const result=await pressAndWaitForApi<Record<string,unknown>>(editor.getByTestId('t1-edit-note'),'Enter',{
      page,method:'POST',urlPattern:new RegExp(`/api/attendance/${opened.recordId}/adjustments(?:\\?|$)`),
      timeoutMs:opts.config?.timeoutMs??30_000,
    })
    if(result.status<200||result.status>=300)throw new ProductError('API_NON_2XX',`T-1 hours adjustment HTTP ${result.status}`)
    await editor.waitFor({state:'hidden'})
    const after=await openPersonDay(page,input,opts)
    return{status:result.status,json:result.json,cellText:after.cellText,deviceEvidenceReadOnly}
  })
}

async function selectDailySheetDepartment(page:ActionPage,name:string):Promise<void>{
  const select=page.getByTestId('t2-department')
  await select.waitFor({state:'visible'})
  await page.waitForFunction(name=>[...document.querySelectorAll('[data-testid="t2-department"] option')]
    .some(option=>option.textContent?.trim()===name||option.textContent?.includes(name)),name)
  const options=await select.locator('option').evaluateAll(nodes=>nodes.map(node=>({
    value:node.getAttribute('value')??'',text:(node.textContent??'').replace(/\s+/g,' ').trim(),
  })))
  const byExact=options.filter(option=>option.text===name)
  const matches=byExact.length?byExact:options.filter(option=>option.text.includes(name))
  if(matches.length!==1)throw new HarnessError(matches.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND',`T-2 department ${name} matched ${matches.length} options.`)
  if(!matches[0]?.value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-2 department ${name} has no selectable value.`)
  await select.selectOption(matches[0].value)
}

/** T-2 is the only shipped positive out-of-roster control; exposed here for T-1/T-4 day workflows in QP-1. */
export async function acceptOutOfRosterViaDailySheet(page:ActionPage,input:T2WorkerReference & {date:string;siteName:string;departmentName:string;/** Legacy caller hint; the current T-2 picker exposes names only. */ departmentCode?:string;contractId?:string},opts:ActionOptions={}):Promise<{status:number;json:unknown;acceptedVisible:boolean;contractId:string}> {
  const run=async()=>{
    await gotoScreen(page,'T-2',{}, {config:opts.config})
    await page.getByTestId('t2-date').fill(input.date)
    for(const [id,name] of [['t2-site',input.siteName]] as const){
      const select=page.getByTestId(id)
      await page.waitForFunction(({id,name})=>[...document.querySelectorAll(`[data-testid="${id}"] option`)].some(o=>o.textContent?.includes(name)),{id,name})
      const value=await select.locator('option').evaluateAll((xs,text)=>xs.find(x=>x.textContent?.includes(text as string))?.getAttribute('value')??null,name)
      if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-2 scope ${name} absent`)
      await select.selectOption(value)
    }
    await selectDailySheetDepartment(page,input.departmentName)
    // T-2 refreshes its worker grid asynchronously after the scope filters change.
    // Wait for the rendered rows before matching a name, job number or person id.
    await page.getByTestId('t2-row').first().waitFor({state:'visible',timeout:10000})
    const matches=await matchingT2WorkerRows(page,input)
    if(!matches.length)throw new HarnessError('SELECTOR_NOT_FOUND','T-2 does not show a row matching the requested worker and date.')
    const eligible:Array<{row:Locator;contractId:string;button:Locator}>=[]
    let matchingActionCount=0
    for(const candidate of matches){
      const rowKey=await candidate.getAttribute('data-row-key')??''
      const contractId=rowKey.split(':').at(-1)??''
      if(input.contractId&&contractId!==input.contractId)continue
      const control=candidate.getByTestId('t2-accept-out-of-roster')
      if(!await control.count())continue
      matchingActionCount+=1
      const disabled=await control.isDisabled()
      if(!disabled)eligible.push({row:candidate,contractId,button:control})
    }
    if(eligible.length!==1){
      const kind=eligible.length?'SELECTOR_AMBIGUOUS':'SELECTOR_NOT_FOUND'
      throw new HarnessError(kind,`Expected one enabled T-2 out-of-roster action for the requested worker and date; matchingActions=${matchingActionCount}; enabled=${eligible.length}.`)
    }
    const {row,contractId,button}=eligible[0]!
    // scrollIntoViewIfNeeded scrolls the nearest overflow container (the T-2 grid body).
    await row.scrollIntoViewIfNeeded()
    await button.scrollIntoViewIfNeeded()
    const urlPattern=/\/api\/attendance\/[^/]+\/accept-out-of-roster$/
    let result: {status:number;json:unknown}
    try {
      result=await clickAndWaitForApi(button,{page,method:'POST',urlPattern})
    } catch (cause) {
      // If the zero-height grid lets the Card header/body/footer intercept a pointer, preserve
      // normal browser interaction: keyboard activation is still a real button click. The
      // collapsed grid is recorded separately as a product UX issue; never force-click or
      // dispatch a synthetic DOM event to hide it from the run.
      if (!(cause instanceof HarnessError) || cause.kind!=='TIMEOUT' || !cause.message.includes('Could not click')) throw cause
      const responsePromise=page.waitForResponse(response=>response.request().method().toUpperCase()==='POST'&&urlPattern.test(response.url()),{timeout:opts.config?.timeoutMs??30000})
      void responsePromise.catch(()=>undefined)
      try {
        await button.focus({timeout:opts.config?.timeoutMs??15000})
        await button.press('Enter',{timeout:opts.config?.timeoutMs??15000})
      } catch (keyboardCause) {
        throw new HarnessError('SELECTOR_NOT_FOUND','The T-2 action remained unreachable by pointer and keyboard.',{cause:keyboardCause})
      }
      let response
      try { response=await responsePromise }
      catch (responseCause) { throw new HarnessError('TIMEOUT','Keyboard activation received no out-of-roster API response.',{cause:responseCause}) }
      let json: unknown=null
      try { json=await response.json() } catch { /* status is still available */ }
      if(response.status()<200||response.status()>=300)throw new ProductError('API_NON_2XX',`The POST request returned HTTP ${response.status()}.`,{status:response.status(),payload:json})
      result={status:response.status(),json}
    }
    const acceptedBadge=row.getByText('مقبول',{exact:true})
    await acceptedBadge.waitFor({state:'visible',timeout:8000}).catch(()=>undefined)
    return{status:result.status,json:result.json,acceptedVisible:await acceptedBadge.isVisible().catch(()=>false),contractId}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-2 accept out of roster',actor:'current',screen:'T-2',action:'accept captured out-of-roster work',expected:'payable classification after positive decision'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
