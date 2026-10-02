import * as t5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t5.ts'
import {openActor,writeJson,updateCase} from './qb-lib.ts'
const s=await openActor('U-140')
try {
  const result=await t5.downloadCleaningReport(s.page,{sourceFileName:'QP1-batch-1-july.xlsx',batchId:'01M3Q2961FF4Y21DYPT6ZW1Y7G'},{config:s.config,evidence:'full',evidenceKey:'QB08-cleaning-download-repro'})
  writeJson('QB08-cleaning-download-repro.json',result)
  updateCase({caseId:'QP1-T5-CLEANING-DOWNLOAD',alias:'QP1-E01..E06',sourceType:'REAL',sourceRows:'Transaction_July_2026.xlsx/20260804 cohort rows 355–1708',expected:'Visible download action yields a cleaning report file',observed:result,difference:result.downloaded?'none':'Button offered; no browser download event or saved file',verdict:result.downloaded?'PASS':'FAIL',failureClass:result.downloaded?undefined:'product',actor:'U-140 project_manager',route:'/attendance/import',action:'click cleaning-report download and wait for browser file',evidence:['traces/QB08-cleaning-download-repro.zip','screenshots/QB08-cleaning-download-repro-after.png','data/QB08-cleaning-download-repro.json']})
  console.log(JSON.stringify(result))
} finally {await s.close()}
