import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 current queue review requires the guarded DB and ports 3650/4823.')
}
const rowsRaw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('id',q.id,'kind',q.kind,'status',q.status,'period',q.period,
    'alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'entryDate',q.subject_ref->>'entry_date',
    'subjectRef',q.subject_ref,'evidence',q.evidence) ORDER BY q.kind,q.id),'[]'::json)::text
  FROM review_queue_item q
  LEFT JOIN person p ON p.id=coalesce(q.subject_ref->>'person_id',q.evidence->>'person_id')
  WHERE q.status='open'
`, { name: 'stage3-shut0405-current-open-queue-readback', config })
const rows = JSON.parse(rowsRaw.result.trim()) as Array<{ id: string; kind: string; status: string; period: string | null; alias: string | null; entryDate: string | null; subjectRef: Record<string, unknown>; evidence: Record<string, unknown> }>
if (rows.length !== 6 || rows.some(row => row.status !== 'open')) {
  throw new HarnessError('DATABASE', `SHUT0405 expected the six currently open non-OT queue items; found ${rows.length}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
const reviewed: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  for (const [index, row] of rows.entries()) {
    const detail = await t7.openDeepLinkedItem(page, { id: row.id }, index < 2
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage3-t7-open-s325-over24' : 'stage3-t7-open-advance-reconciliation-gap' }
      : { config }) as Record<string, any>
    const controls = await t7.readResolutionControls(page, {}, { config })
    reviewed.push({ id: row.id, databaseKind: row.kind, databaseAlias: row.alias, databaseDate: row.entryDate,
      uiKind: detail.kind ?? null, uiStatus: detail.status ?? null, uiSubject: detail.subject ?? detail.subject_ref ?? null,
      evidence: detail.evidence ?? row.evidence, admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
      resolutionControls: controls, renderedText: detail.renderedText ?? null })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR', readOnly: true, openCount: rows.length,
  databaseReadback: rows, reviewed, sqlEvidence: rowsRaw.path }
const outputPath = path.join(config.runDir, 'data/stage3-current-open-queue-review.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, actor: report.actor, openCount: report.openCount,
  reviewed: reviewed.map(row => ({ id: row.id, kind: row.databaseKind, alias: row.databaseAlias, date: row.databaseDate, resolutions: row.admissibleResolutions, controls: row.resolutionControls })) }) + '\n')
if (reviewed.length !== rows.length || reviewed.some(row => row.uiKind !== row.databaseKind || row.uiStatus !== 'open')) {
  throw new HarnessError('DATABASE', 'SHUT0405 T-7 current-open queue readback differs from the verified DB rows.')
}
