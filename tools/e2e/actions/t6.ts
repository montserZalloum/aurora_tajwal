import { clickAndWaitForApi, gotoScreen, HarnessError, loadConfig, ProductError, step } from '../index.js'
import type { ActionOptions,ActionPage } from './types.js'
import { withEvidence } from './_ui.js'

/** Complete one reviewed, unpaired source event through the audited T-6 form. */
export async function completeMissingPunch(page: ActionPage, input: {
    alias: string;
    date: string;
    side: 'complete-in' | 'complete-out';
    existingPunchTime: string;
    missingTime: string;
    reasonName: string;
    note: string;
}, opts: ActionOptions = {}) {
    return withEvidence(page, opts, { name: 'completeMissingPunch', screen: 'T-6', expected: 'One missing clock is completed with the supplied evidence and reason.' }, async () => {
        const read = await readPunchesForPersonDay(page, { alias: input.alias, date: input.date, repairMode: input.side }, { config: opts.config });
        const state = input.side === 'complete-out' ? 'check_in' : 'check_out';
        const available = input.side === 'complete-out' ? read.availableIn : read.availableOut;
        const rows = read.rows as Array<{
            id: string;
            punched_at: string;
            punch_state: string;
        }>;
        const matches = rows.filter(row => row.punch_state === state && available.includes(row.id) && new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(row.punched_at)) === input.existingPunchTime);
        if (matches.length !== 1)
            throw new HarnessError('SELECTOR_NOT_FOUND', `T-6 needs one available ${state} at ${input.existingPunchTime}; found ${matches.length}.`);
        const select = page.getByTestId(input.side === 'complete-out' ? 't6-in-punch' : 't6-out-punch').or(page.getByLabel(input.side === 'complete-out' ? 'بصمة الدخول' : 'بصمة الخروج', { exact: true })).first();
        await select.selectOption(matches[0]!.id);
        await page.getByTestId('t6-typed-time').or(page.getByLabel(input.side === 'complete-out' ? 'وقت الخروج' : 'وقت الدخول', { exact: true })).first().fill(input.missingTime);
        const reason = page.getByTestId('t6-reason').or(page.getByLabel('السبب', { exact: true })).first();
        const value = await reason.locator('option').evaluateAll((options, name) => options.find(option => (option.textContent ?? '').includes(name as string))?.getAttribute('value') ?? null, input.reasonName);
        if (!value)
            throw new HarnessError('SELECTOR_NOT_FOUND', `T-6 reason ${input.reasonName} is absent.`);
        await reason.selectOption(value);
        await page.getByTestId('t6-note').or(page.getByLabel('ملاحظة', { exact: true })).first().fill(input.note);
        return clickAndWaitForApi(page.getByTestId('t6-submit').or(page.getByRole('button', { name: 'حفظ الإصلاح', exact: true })).first(), { page, method: 'POST', urlPattern: '/api/punches/pair' });
    });
}

export async function readPunchesForPersonDay(page:ActionPage,input:{alias:string;date:string;repairMode?:'existing'|'complete-out'|'complete-in'},opts:ActionOptions={}):Promise<{alias:string;date:string;rows:unknown[];pairs:unknown[];totals:Record<string,unknown>;availableIn:string[];availableOut:string[];repairModes:string[];repairMode:string;formFields:string[];pairRowButtons:string[];unpairReplaceControls:string[]}> {
  const run=async()=>{
    await gotoScreen(page,'T-6',{}, {config:opts.config})
    await page.getByTestId('t6-search').or(page.getByPlaceholder('اسم أو رقم وظيفي…')).first().fill(input.alias)
    const person=page.getByTestId('t6-person').or(page.locator('select').filter({has:page.locator('option').filter({hasText:input.alias})})).first()
    await page.waitForFunction(alias=>[...document.querySelectorAll('select option')].some(o=>o.textContent?.includes(alias)),input.alias)
    const option=await person.locator('option').evaluateAll((xs,alias)=>xs.find(x=>x.textContent?.includes(alias as string))?.getAttribute('value')??null,input.alias)
    if(!option)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 person ${input.alias} absent`)
    const date=page.getByTestId('t6-date').or(page.locator('input[type=date]')).first()
    await person.selectOption(option)
    const punchesFor=(day:string)=>page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname.endsWith('/punches') && new URL(r.url()).searchParams.get('date')===day,{timeout:30000})
    const [year,month,day]=input.date.split('-').map(Number)
    const alternate=new Date(Date.UTC(year!,month!-1,day!+1)).toISOString().slice(0,10)
    const alternateResponse=punchesFor(alternate)
    await date.fill(alternate)
    await alternateResponse
    const p=punchesFor(input.date)
    await date.fill(input.date)
    const r=await p
    if(r.status()!==200)throw new ProductError('API_NON_2XX',`T-6 punches HTTP ${r.status()}`)
    const body=await r.json();const rows=body.rows??[];const pairs=body.pairs??[]
    const availableIn=rows.filter((x:any)=>x.cleaning_state==='kept'&&x.punch_state==='check_in'&&!x.paired).map((x:any)=>x.id)
    const availableOut=rows.filter((x:any)=>x.cleaning_state==='kept'&&x.punch_state==='check_out'&&!x.paired).map((x:any)=>x.id)
    const modes=[
      ['existing','t6-pair-existing','اقتران بصمتين موجودتين'],
      ['complete-out','t6-complete-out','إكمال الخروج المفقود'],
      ['complete-in','t6-complete-in','إكمال الدخول المفقود'],
    ] as const
    const repairModes=[]
    for(const [,testId,label] of modes)if(await page.getByTestId(testId).isVisible().catch(()=>false))repairModes.push(label)
    const selectedMode=input.repairMode??'existing'
    if(input.repairMode){
      const testId=modes.find(x=>x[0]===input.repairMode)![1]
      await page.getByTestId(testId).click()
      await page.waitForFunction(id=>document.querySelector(`[data-testid="${id}"]`)?.getAttribute('class')?.includes('bg-blue-600')===true,testId,{timeout:5000})
    }
    const formFields=await page.locator('main').locator('input,select').evaluateAll(els=>els.filter(el=>(el as HTMLElement).offsetParent!==null).map(el=>{
      const parent=el.closest('label')??el.parentElement
      return(parent?.textContent??'').trim().replace(/\s+/g,' ').slice(0,100)
    }).filter(Boolean))
    const pairRowButtons=await page.getByTestId('t6-pair-row').first().locator('button').allInnerTexts().catch(()=>[])
    const unpairReplaceControls=pairRowButtons.filter(text=>/فك|استبدال|إلغاء/.test(text))
    return{alias:input.alias,date:input.date,rows,pairs,totals:body.totals??{},availableIn,availableOut,repairModes,repairMode:selectedMode,formFields,pairRowButtons,unpairReplaceControls}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:`T-6 ${input.alias} ${input.date}`,actor:'current',screen:'T-6',action:'read punches',expected:'raw and pair rows'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

/** Inspect the visible T-6 repair dropdowns without submitting a pair. */
export async function readPairOffers(page:ActionPage,input:{alias:string;date:string;selectOutTime?:string},opts:ActionOptions={}):Promise<{alias:string;date:string;inEventIds:string[];outEventIds:string[];selectedOutEventId:string|null}> {
  const run=async()=>{
    await readPunchesForPersonDay(page,input,{config:opts.config})
    await page.getByTestId('t6-pair-existing').click()
    const values=async(id:string)=>page.getByTestId(id).locator('option').evaluateAll(xs=>xs.map(x=>x.getAttribute('value')??'').filter(Boolean))
    const inEventIds=await values('t6-in-punch')
    const outEventIds=await values('t6-out-punch')
    let selectedOutEventId:string|null=null
    if(input.selectOutTime){
      const options=page.getByTestId('t6-out-punch').locator('option').filter({hasText:input.selectOutTime})
      if(await options.count()!==1)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 offered OUT ${input.selectOutTime}: expected one option`)
      selectedOutEventId=await options.first().getAttribute('value')
      if(selectedOutEventId)await page.getByTestId('t6-out-punch').selectOption(selectedOutEventId)
    }
    return{alias:input.alias,date:input.date,inEventIds,outEventIds,selectedOutEventId}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:`T-6 pair offers ${input.alias} ${input.date}`,actor:'current',screen:'T-6',action:'inspect repair candidates',expected:'paired punches absent'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

type PunchKey={date:string;time:string}
type RepairReason={reasonCode:string;reasonName?:string;note:string}
type RepairPairInput=({inEventId:string;outEventId:string}|{alias:string;in:PunchKey;out:PunchKey})&RepairReason

export async function repairPair(page:ActionPage,input:RepairPairInput,opts:ActionOptions={}):Promise<{status:number;json:unknown}> {
  const run=async()=>{
    let inEventId:string
    let outEventId:string
    if('alias' in input){
      const outDay=await readPunchesForPersonDay(page,{alias:input.alias,date:input.out.date})
      const inDay=await readPunchesForPersonDay(page,{alias:input.alias,date:input.in.date})
      const find=(rows:unknown[],key:PunchKey,state:string)=>{
        const matches=(rows as Array<{id:string;punched_at:string;punch_state:string;cleaning_state:string}>).filter(p=>p.punch_state===state&&p.cleaning_state==='kept'&&new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Amman',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(p.punched_at))===key.time)
        if(matches.length!==1)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 ${state} ${key.date} ${key.time}: expected one available punch, found ${matches.length}`)
        return matches[0]!.id
      }
      inEventId=find(inDay.rows,input.in,'check_in')
      outEventId=find(outDay.rows,input.out,'check_out')
      if(!inDay.availableIn.includes(inEventId)||!outDay.availableOut.includes(outEventId))throw new ProductError('API_NON_2XX','T-6 selected punch is already paired')
    }else{
      inEventId=input.inEventId
      outEventId=input.outEventId
    }
    await page.getByTestId('t6-pair-existing').click()
    const selects=page.locator('main select')
    const inSelect=page.getByTestId('t6-in-punch').or(selects.filter({has:page.locator(`option[value="${inEventId}"]`)})).first()
    const outSelect=page.getByTestId('t6-out-punch').or(selects.filter({has:page.locator(`option[value="${outEventId}"]`)})).first()
    if(!await inSelect.count()||!await outSelect.count())throw new HarnessError('SELECTOR_NOT_FOUND','T-6 selected pair events are not offered')
    await inSelect.selectOption(inEventId)
    await outSelect.locator(`option[value="${outEventId}"]`).waitFor({state:'attached'})
    await outSelect.selectOption(outEventId)
    const reason=page.getByTestId('t6-reason')
    const reasonLabel=input.reasonName??input.reasonCode
    const value=await reason.locator('option').evaluateAll((xs,label)=>xs.find(x=>x.textContent?.includes(label as string))?.getAttribute('value')??null,reasonLabel)
    if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 reason ${reasonLabel} absent`)
    await reason.selectOption(value);await page.getByTestId('t6-note').fill(input.note)
    const result=await clickAndWaitForApi(page.getByTestId('t6-submit'),{page,method:'POST',urlPattern:'/api/punches/pair'})
    return{status:result.status,json:result.json}
  }
  if(!opts.evidence||opts.evidence==='none')return run()
  if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
  if(opts.evidence==='full')return step(page,{name:'T-6 pair repair',actor:'current',screen:'T-6',action:'repair pair',expected:'one manual pair with reason'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

/** Replace one visible automatic pair with the T-6 audited clock correction form. */
export async function replaceExistingPair(page:ActionPage,input:{alias:string;date:string;pairId:string;inClock:string;outClock:string;endsNextDay?:boolean;reasonName:string;note:string},opts:ActionOptions={}):Promise<{status:number;json:unknown}> {
 const run=async()=>{
  const read=await readPunchesForPersonDay(page,{alias:input.alias,date:input.date},{config:opts.config})
  const pairs=read.pairs as Array<{id?:string;version?:number|string}>
  const pair=pairs.find(value=>value.id===input.pairId)
  if(!pair)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 pair was not present for ${input.alias} ${input.date}.`)
  const toggle=page.getByTestId(`t6-replace-for-${input.pairId}`)
  await toggle.click()
  await page.getByTestId('t6-replace-in').fill(input.inClock)
  await page.getByTestId('t6-replace-out').fill(input.outClock)
  const endsNextDay=page.getByTestId('t6-replace-ends-next-day').locator('input[type="checkbox"]')
  if(input.endsNextDay&&!(await endsNextDay.isChecked()))await endsNextDay.check()
  if(!input.endsNextDay&&await endsNextDay.isChecked())await endsNextDay.uncheck()
  const reason=page.getByTestId('t6-replace-reason')
  const value=await reason.locator('option').evaluateAll((options,name)=>options.find(option=>(option.textContent??'').includes(name as string))?.getAttribute('value')??null,input.reasonName)
  if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 replacement reason ${input.reasonName} is absent.`)
  await reason.selectOption(value)
  await page.getByTestId('t6-replace-note').fill(input.note)
  const result=await clickAndWaitForApi(page.getByTestId('t6-replace-submit'),{page,method:'POST',urlPattern:new RegExp(`/api/punches/pairs/${input.pairId}/replace$`)})
  return{status:result.status,json:result.json}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','evidenceKey required')
 if(opts.evidence==='full')return step(page,{name:'T-6 replace existing pair',actor:'current',screen:'T-6',action:'replace automatic pair with reason',expected:'audited pair replacement accepted'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}

export type SegmentConflictChoice = 'adopt_device' | 'keep_approved' | 'edited'

/** Resolve one open PD-673 segment conflict through T-6's audited conflict panel. */
export async function resolveOpenSegmentConflict(page:ActionPage,input:{
 alias:string;date:string;resolution:SegmentConflictChoice;reasonText:string;note:string
 clockIn?:string;clockOut?:string;endsNextDay?:boolean
},opts:ActionOptions={}):Promise<{status:number;json:unknown;deviceEvidence:string;approvedEvidence:string;confirmation:string}> {
 const run=async()=>{
  await readPunchesForPersonDay(page,{alias:input.alias,date:input.date},{config:opts.config})
  const panel=page.getByTestId('t6-conflict-panel')
  await panel.waitFor({state:'visible',timeout:opts.config?.timeoutMs??30_000})
  const deviceEvidence=(await panel.getByTestId('t6-conflict-device-segment').innerText()).replace(/\s+/g,' ').trim()
  const approvedEvidence=(await panel.getByTestId('t6-conflict-approved-segment').innerText()).replace(/\s+/g,' ').trim()
  const choice=page.getByTestId(`t6-conflict-choice-${input.resolution}`)
  if(input.resolution!=='adopt_device')await choice.click()
  if(await choice.getAttribute('aria-pressed')!=='true')throw new ProductError('UI_FEEDBACK_MISMATCH',`T-6 did not select ${input.resolution}.`)
  if(input.resolution==='edited'){
   if(!input.clockIn||!input.clockOut)throw new HarnessError('CONFIGURATION','Edited T-6 conflict resolution requires both IN and OUT clocks.')
   await panel.getByTestId('t6-conflict-edited-in').fill(input.clockIn)
   await panel.getByTestId('t6-conflict-edited-out').fill(input.clockOut)
   const next=panel.getByTestId('t6-conflict-edited-ends-next-day').locator('input[type="checkbox"]')
   if(input.endsNextDay&&!(await next.isChecked()))await next.check()
   if(!input.endsNextDay&&await next.isChecked())await next.uncheck()
  }
  const reason=panel.getByTestId('t6-conflict-reason')
  const value=await reason.locator('option').evaluateAll((options,text)=>options.find(option=>option.textContent?.includes(text as string))?.getAttribute('value')??null,input.reasonText)
  if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-6 conflict reason ${input.reasonText} is absent.`)
  await reason.selectOption(value)
  await panel.getByTestId('t6-conflict-note').fill(input.note)
  const result=await clickAndWaitForApi<Record<string,unknown>>(panel.getByTestId('t6-conflict-submit'),{
   page,method:'POST',urlPattern:/\/api\/punches\/conflicts\/[^/]+\/resolve$/,
   timeoutMs:opts.config?.timeoutMs??30_000,
  })
  const confirmation=await page.getByText(/^تم حسم التعارض/).first().innerText().catch(()=>'')
  return{status:result.status,json:result.json,deviceEvidence,approvedEvidence,confirmation:confirmation.replace(/\s+/g,' ').trim()}
 }
 if(!opts.evidence||opts.evidence==='none')return run()
 if(!opts.evidenceKey)throw new HarnessError('CONFIGURATION','T-6 conflict evidence key is required.')
 if(opts.evidence==='full')return step(page,{name:'T-6 resolve segment conflict',actor:'current',screen:'T-6',action:`resolve segment conflict: ${input.resolution}`,expected:'the device/approved overlap is resolved and recorded'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
 const value=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return value
}
