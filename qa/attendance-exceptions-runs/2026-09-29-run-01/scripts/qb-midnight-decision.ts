import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p2.ts'
import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p11.ts'
import { classifyFailure, openActor, readSql, updateCase, writeJson } from './qb-lib.ts'

const s=await openActor('U-140')
const progress: Record<string,unknown>={}
try {
  try { progress.readinessBefore=await p11.readReadiness(s.page,{month:'2026-06',scope:'JPMC-D01'},{config:s.config,evidence:'shot',evidenceKey:'QB07-June-readiness-undecided'}) }
  catch(e) { progress.readinessBeforeError={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)} }
  try { progress.payrollBefore=await p2.runPayroll(s.page,{month:'2026-06',scope:'JPMC-D01',stage:'audit'},{config:s.config}) }
  catch(e) { progress.payrollBeforeError={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)} }
  const list=await t7.listQueueByKind(s.page,{kind:'midnight_ph_choice'},{config:s.config})
  const row=list.rows.find(r=>r.person_name_ar?.includes('QP1-E02'))
  if (!row) throw new Error('June forward midnight item absent before decision')
  const detail=await t7.openItem(s.page,{id:row.id},{config:s.config})
  progress.before={id:detail.id,evidence:detail.evidence,status:detail.status}
  progress.decision=await t7.decideMidnightPh(s.page,{source:'basic_first',reasonCode:'RC-13'},{config:s.config,evidence:'full',evidenceKey:'QB07-midnight-basic-first'})
  await s.page.reload({waitUntil:'domcontentloaded'})
  const afterList=await t7.listQueueByKind(s.page,{kind:'midnight_ph_choice'},{config:s.config})
  progress.queueAfter=afterList.rows.filter(r=>r.person_name_ar?.includes('QP1-E02')).map(r=>({id:r.id,status:r.status}))
  const sql=readSql('QB07-midnight-after',`SELECT json_build_object(
    'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.holiday_seconds,c.midnight_split_source,c.midnight_split_applied FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND c.entry_date='2026-06-16') x),
    'item',(SELECT row_to_json(x) FROM (SELECT r.kind,r.status,r.resolution_kind,r.resolved_at,r.evidence FROM review_queue_item r WHERE r.id='${row.id}') x)
  )`,s.config)
  progress.sql=sql
  writeJson('QB07-midnight-decision.json',progress)
  const actual=(sql as any).day
  const pass=actual?.actual_seconds===46800 && actual?.holiday_seconds===22980 && actual?.basic_seconds===20220 && actual?.overtime_seconds===3600 && actual?.midnight_split_source==='basic_first' && progress.queueAfter instanceof Array && progress.queueAfter.length===0
  updateCase({caseId:'QP1-D-MIDNIGHT-PH-WORKDAY-TO-PH',alias:'QP1-E02',sourceType:'DERIVED',sourceRows:'Transaction_July_2026.xlsx/20260804 rows 1021/1020, date shifted to 16–17 June',expected:{actualSeconds:46800,holidaySeconds:22980,basicFirst:{basicSeconds:20220,overtimeSeconds:3600},queueCleared:true},observed:{before:progress.before,decision:progress.decision,day:actual,queueAfter:progress.queueAfter},difference:pass?'none':'classification or queue differs',verdict:pass?'PASS':'FAIL',failureClass:pass?undefined:'product',actor:'U-140 project_manager',route:'/attendance/queues',action:'choose basic_first with RC-13; reload',evidence:['screenshots/QB06-midnight-before-1.png','traces/QB07-midnight-basic-first.zip','data/QB07-midnight-after-readonly-verification.txt']})
  console.log(JSON.stringify({pass,actual,readinessBefore:progress.readinessBefore,payrollBefore:progress.payrollBefore,readinessBeforeError:progress.readinessBeforeError,payrollBeforeError:progress.payrollBeforeError},null,2))
} catch(e) { progress.error={failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)};writeJson('QB07-midnight-decision.json',progress);throw e }
finally { await s.close() }
