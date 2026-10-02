import {openActor,writeJson} from './qb-lib.ts'
import {gotoScreen} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
const s=await openActor('U-140')
try{
  await gotoScreen(s.page,'T-6',{}, {config:s.config})
  const inputs=await s.page.locator('main input').evaluateAll(xs=>xs.map(x=>({type:x.getAttribute('type'),placeholder:x.getAttribute('placeholder')})))
  const before=await s.page.locator('main select').evaluateAll(xs=>xs.map(x=>({options:(x as HTMLSelectElement).options.length,aliases:[...(x as HTMLSelectElement).options].map(o=>o.textContent?.match(/QP1-E0[1-6]/)?.[0]).filter(Boolean)})))
  await s.page.getByPlaceholder('اسم أو رقم وظيفي…').fill('QP1-E04')
  await s.page.waitForTimeout(2000)
  const after=await s.page.locator('main select').evaluateAll(xs=>xs.map(x=>({options:(x as HTMLSelectElement).options.length,aliases:[...(x as HTMLSelectElement).options].map(o=>o.textContent?.match(/QP1-E0[1-6]/)?.[0]).filter(Boolean)})))
  writeJson('QB09-T6-picker-diagnostic.json',{inputs,before,after})
  console.log(JSON.stringify({inputs,before,after}))
}finally{await s.close()}
