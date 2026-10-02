import {gotoScreen} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-104','baseline')
const pages:any[]=[]
try {
  await gotoScreen(s.page,'P-11',{}, {config:s.config})
  const select=s.page.getByTestId('p11-period')
  for(let n=0;n<45;n++){
    await s.page.waitForLoadState('networkidle')
    const options=await select.locator('option').evaluateAll(xs=>xs.map(x=>({value:(x as HTMLOptionElement).value,text:(x.textContent??'').trim()})))
    pages.push({page:n+1,options:options.filter(x=>x.value.includes('2026-06')||x.value.includes('2026-07'))})
    const next=s.page.getByTestId('p11-periods-pager-next')
    if(!await next.count()||await next.isDisabled())break
    const first=options[0]?.value
    await next.click()
    await s.page.waitForFunction(previous=>(document.querySelector('[data-testid="p11-period"] option') as HTMLOptionElement|null)?.value!==previous,first)
  }
  writeJson('QB55-baseline-P11-period-inventory.json',pages)
  console.log(JSON.stringify(pages.filter(x=>x.options.length)))
}finally{await s.close()}
