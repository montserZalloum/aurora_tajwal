import * as t5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t5.ts'
import {openActor,writeJson} from './qb-lib.ts'
import fs from 'node:fs'
const s=await openActor('U-140')
try{
 const prior=JSON.parse(fs.readFileSync(`${s.config.runDir}/data/QB02-QB04-t5-import-progress.json`,'utf8'))
 const result=await t5.inspectCleaningDownload(s.page,{sourceFileName:'QP1-batch-1-july.xlsx',batchId:prior.confirmed1.batchId},{config:s.config,evidence:'full',evidenceKey:'QB61-cleaning-download-product-harness'})
 writeJson('QB61-cleaning-download-diagnostic.json',result)
 console.log(JSON.stringify(result))
}finally{await s.close()}
