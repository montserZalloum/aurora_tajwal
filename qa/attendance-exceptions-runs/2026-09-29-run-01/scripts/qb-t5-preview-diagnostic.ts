import * as t5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t5.ts'
import { openActor, RUN, writeJson } from './qb-lib.ts'

const session = await openActor('U-140')
try {
  const preview = await t5.uploadPreview(session.page, {
    filePath: `${RUN}/data/imports/QP1-batch-1-july.xlsx`,
    deviceSerial: 'QP1-PHX-DEV-01',
  }, { config: session.config, evidence: 'shot', evidenceKey: 'QB02-T5-preview-refusal' })
  writeJson('QB02-T5-preview-diagnostic.json', preview)
  console.log(JSON.stringify(preview.summary, null, 2))
} finally {
  await session.close()
}
