import {gotoScreen} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-104','baseline')
try{
 await gotoScreen(s.page,'P-11',{}, {config:s.config})
 await s.page.waitForLoadState('networkidle')
 const controls=await s.page.locator('main input, main select, main button').evaluateAll(xs=>xs.map(x=>({tag:x.tagName,testid:x.getAttribute('data-testid'),text:(x.textContent??'').trim().slice(0,100),type:x.getAttribute('type'),value:(x as HTMLInputElement).value})))
 writeJson('QB58-baseline-P11-controls.json',controls)
 console.log(JSON.stringify(controls))
}finally{await s.close()}
