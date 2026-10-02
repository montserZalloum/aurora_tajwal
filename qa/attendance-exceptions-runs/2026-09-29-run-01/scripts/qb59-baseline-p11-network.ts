import {gotoScreen} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {openActor,writeJson} from './qb-lib.ts'
const s=await openActor('U-104','baseline')
const requests:any[]=[]
try{
 s.page.on('response',r=>{const u=new URL(r.url());if(u.pathname.includes('/payroll/periods'))requests.push({method:r.request().method(),url:u.pathname+u.search,status:r.status()})})
 await gotoScreen(s.page,'P-11',{}, {config:s.config})
 await s.page.waitForLoadState('networkidle')
 const page=s.page.url()
 const next=s.page.getByTestId('p11-periods-pager-next')
 if(await next.isEnabled()){await next.click();await s.page.waitForLoadState('networkidle')}
 const result={page,requests,periodsShown:await s.page.getByTestId('p11-period').locator('option').allTextContents()}
 writeJson('QB59-baseline-P11-network.json',result)
 console.log(JSON.stringify(result))
}finally{await s.close()}
