import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t6.ts'
import {openActor,readSql,writeJson} from './qb-lib.ts'
import fs from 'node:fs'
const s=await openActor('U-140')
const events=JSON.parse(fs.readFileSync(`${s.config.runDir}/data/QB51-unpaired-search.json`,'utf8')) as any[]
const picked=(row:number)=>events.find(x=>x.alias==='QP1-E06'&&x.batch==='QP1-batch-1-july.xlsx'&&x.source_row_no===row)
const input={inEventId:picked(30)?.event_id,outEventId:picked(28)?.event_id,reasonCode:'RC-04',note:'QP1 operator repair of real residual overnight punches'}
if(!input.inEventId||!input.outEventId)throw new Error('candidate rows missing')
const out:any={sourceRows:[378,376],expected:{durationSeconds:46560,combinedDeviceSeconds:93120,roundedDaySeconds:92700,basicSeconds:43200,overtimeSeconds:49500}}
try{
  for(const date of ['2026-07-17','2026-07-18']){
    const read=await t6.readPunchesForPersonDay(s.page,{alias:'QP1-E06',date},{config:s.config})
    out[date]={availableIn:read.availableIn.includes(input.inEventId),availableOut:read.availableOut.includes(input.outEventId)}
    try{
      out[date].attempt=await t6.repairPair(s.page,input,{config:s.config,evidence:'shot',evidenceKey:`QB54-T6-E06-${date}-result`})
      out.selectedDate=date
      break
    }catch(e){out[date].error=e instanceof Error?e.message:String(e)}
  }
  out.sql=readSql('QB54-T6-E06',`SELECT json_build_object(
    'pairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND pp.entry_date='2026-07-17'),
    'manualPairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND pp.entry_date='2026-07-17' AND pp.pairing_method='manual'),
    'classification',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND c.entry_date='2026-07-17') x)
  )`,s.config)
  writeJson('QB54-T6-E06-attempt.json',out)
  console.log(JSON.stringify(out))
}finally{await s.close()}
