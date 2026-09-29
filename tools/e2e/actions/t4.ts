import { gotoScreen, HarnessError, loadConfig, ProductError, step } from '../index.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readEmployeeMonth(page: ActionPage, input: { alias: string; month: string }, opts: ActionOptions = {}): Promise<{ alias: string; month: string; totals: Record<string, unknown>; rows: unknown[]; visibleTotals: string; raw: unknown }> {
  const run=async () => {
    await gotoScreen(page,'T-4',{}, {config:opts.config})
    const month=page.getByTestId('t4-period-month')
    const desiredYear=Number(input.month.slice(0,4))
    for (let n=0;n<12;n++) {
      const first=await month.locator('option').first().getAttribute('value')
      const currentYear=Number(first?.slice(0,4))
      if (currentYear===desiredYear) break
      await page.getByTestId(currentYear<desiredYear?'t4-period-year-next':'t4-period-year-previous').click()
    }
    await month.selectOption(input.month)
    const picker=page.getByTestId('t4-person-search')
    await picker.click()
    const search=page.getByTestId('t4-person-search-input')
    await search.fill(input.alias)
    const option=page.getByTestId('t4-person-search-option').filter({hasText:input.alias}).first()
    if (!await option.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `T-4 person ${input.alias} absent`)
    const response=page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname.endsWith('/attendance/person-month') && new URL(r.url()).searchParams.get('period')===input.month,{timeout:30000})
    await option.click()
    const r=await response
    if (r.status()!==200) throw new ProductError('API_NON_2XX',`T-4 month HTTP ${r.status()}`)
    const raw=await r.json()
    const visibleTotals=await page.getByTestId('t4-month-totals').innerText()
    return {alias:input.alias,month:input.month,totals:raw.totals??{},rows:raw.rows??[],visibleTotals,raw}
  }
  if (!opts.evidence || opts.evidence==='none') return run()
  if (!opts.evidenceKey) throw new HarnessError('CONFIGURATION','evidenceKey required')
  if (opts.evidence==='full') return step(page,{name:`T-4 ${input.alias} ${input.month}`,actor:'current',screen:'T-4',action:'read employee month',expected:'structured month buckets'},run,opts.config??loadConfig(),{evidence:'full',evidenceKey:opts.evidenceKey})
  const result=await run();await page.screenshot({path:`${(opts.config??loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`,fullPage:true});return result
}
