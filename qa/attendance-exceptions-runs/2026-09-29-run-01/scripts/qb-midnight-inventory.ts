import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t7.ts'
import { openActor, writeJson } from './qb-lib.ts'

const session = await openActor('U-140')
try {
  const list = await t7.listQueueByKind(session.page, { kind: 'midnight_ph_choice' }, { config: session.config })
  const targets = list.rows.filter(r => /QP1-E0[12]/.test(r.person_name_ar ?? ''))
  const items = []
  for (const row of targets) {
    const detail = await t7.openItem(session.page, { id: row.id }, { config: session.config, evidence: 'shot', evidenceKey: `QB06-midnight-before-${items.length+1}` })
    items.push({ alias: (detail.person_name_ar ?? '').match(/QP1-E0[12]/)?.[0], id: detail.id,
      kind: detail.kind, status: detail.status, subject_ref: detail.subject_ref,
      evidence: detail.evidence, candidates: detail.candidates,
      admissible_resolutions: detail.admissible_resolutions,
      distribution: detail.distribution,
      visibleText: (await session.page.getByTestId('t7-midnight-ph-choice').allInnerTexts()).join('\n') })
  }
  writeJson('QB06-midnight-inventory.json', { total: list.rows.length, targets: items })
  console.log(JSON.stringify({ total: list.rows.length, targets: items.map(x => ({ alias:x.alias, id:x.id, subject_ref:x.subject_ref, evidence:x.evidence, candidates:x.candidates, distribution:x.distribution, visibleText:x.visibleText })) },null,2))
} finally { await session.close() }
