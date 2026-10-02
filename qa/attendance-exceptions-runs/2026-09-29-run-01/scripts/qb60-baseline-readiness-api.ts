import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p11.ts'
import {openActor,readSql,writeJson} from './qb-lib.ts'
const s=await openActor('U-104','baseline')
const seen:any[]=[]
try{
  s.page.on('response',r=>{const u=new URL(r.url());if(u.pathname.includes('/payroll/periods'))seen.push({url:u.pathname+u.search,status:r.status()})})
  const july=await p11.readReadiness(s.page,{month:'2026-07',scope:'التعدين — شفت A'},{config:s.config})
  const julyUrl=seen.find(x=>/\/payroll\/periods\/[A-Z0-9]{20,}\/close-blockers/.test(x.url))?.url
  const period=readSql('QB60-baseline-June-period',`SELECT json_build_object('id',id,'status',status,'month',year_month) FROM accounting_period WHERE department_id='89972f9bac0ea523cfb6ab9d47' AND year_month='2026-06'`,s.config) as any
  let juneApi:any=null
  if(julyUrl&&period?.id){
    const target=julyUrl.replace(/\/payroll\/periods\/[A-Z0-9]{20,}\//,`/payroll/periods/${period.id}/`)
    const r=await s.page.request.get(`http://localhost:4874${target}`)
    const body=await r.json().catch(()=>({})) as any
    const kinds:Record<string,number>={}
    for(const item of body.items??[])kinds[item.kind]=(kinds[item.kind]??0)+1
    juneApi={url:target,status:r.status(),kindCounts:kinds,total:(body.items??[]).length,
      midnightChoiceCount:(body.items??[]).filter((x:any)=>x.kind==='midnight_ph_choice').length}
  }
  const result={july,seen,junePeriod:period,juneApi,uiJuneUnavailable:true}
  writeJson('QB60-baseline-readiness-API-evidence.json',result)
  console.log(JSON.stringify({july,seen,juneApi}))
}finally{await s.close()}
