import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO T-7 queue resolution requires the guarded working DB and ports 3560/4733.')
}
const runDir = config.runDir
const expectedOpen = Number(process.env.AMCO_EXPECTED_T7_OPEN ?? '91')
const outputFile = process.env.AMCO_T7_OUTPUT_FILE ?? 'roster-mismatch-resolutions.json'
const beforeEvidenceKey = process.env.AMCO_T7_BEFORE_EVIDENCE_KEY ?? 'stage2-t7-queue-overview-before-roster-acknowledgement'
const afterEvidenceKey = process.env.AMCO_T7_AFTER_EVIDENCE_KEY ?? 'stage2-t7-queue-overview-after-roster-acknowledgement'
if (!Number.isInteger(expectedOpen) || expectedOpen < 1 || !/^[A-Za-z0-9-]+\.json$/.test(outputFile)
  || !/^[A-Za-z0-9-]+$/.test(beforeEvidenceKey) || !/^[A-Za-z0-9-]+$/.test(afterEvidenceKey)) {
  throw new Error('AMCO T-7 resolution override values are invalid.')
}
const people = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string }>
const aliasByPerson = new Map(people.map((person) => [person.personId, person.alias]))
const siteId = readonlyQuery("SELECT id FROM site WHERE code='AMCO-HK-SITE'", { name: 'amco-t7-resolution-site-id', config }).result.trim()
if (!siteId) throw new Error('AMCO T-7 queue resolution cannot find the site.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const attempted: Array<Record<string, unknown>> = []
let beforeQueueSummary: Array<{ kind: string; openCount: number }> = []
try {
  const page = await loginAs(context, 'U-140', config)
  const beforeOverview = await t7.readQueueOverview(page, { siteId }, { config, evidence: 'shot', evidenceKey: beforeEvidenceKey })
  beforeQueueSummary = beforeOverview.kinds.map((value) => {
    const row = value as Record<string, unknown>
    return { kind: String(row.kind ?? row.code ?? ''), openCount: Number(row.open_count ?? row.count ?? row.total ?? 0) }
  })
  const queue = await t7.listQueueByKind(page, { kind: 'roster_mismatch', siteCode: 'AMCO-HK-SITE', siteName: 'AMCO H.K. Housekeeping' }, { config })
  const open = queue.rows.filter((row) => row.status === 'open')
  if (open.length !== expectedOpen) throw new Error(`Expected ${expectedOpen} AMCO roster-mismatch items, found ${open.length}.`)
  for (const row of open) {
    const detail = await t7.openDeepLinkedItem(page, { id: row.id }, { config })
    if (detail.kind !== 'roster_mismatch' || detail.status !== 'open'
      || !(detail.admissible_resolutions ?? []).includes('acknowledged')) {
      throw new Error(`T-7 does not permit expected-data acknowledgement for ${row.id}: kind=${detail.kind} status=${detail.status}.`)
    }
    const decision = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
    if (decision.status < 200 || decision.status >= 300) throw new Error(`T-7 acknowledgement returned HTTP ${decision.status} for ${row.id}.`)
    attempted.push({
      id: row.id,
      alias: row.person_id ? aliasByPerson.get(row.person_id) ?? null : null,
      kind: detail.kind,
      subjectRef: detail.subject_ref,
      evidence: detail.evidence,
      resolution: 'acknowledged',
      responseStatus: decision.status,
    })
  }
  await t7.readQueueOverview(page, { siteId }, { config, evidence: 'shot', evidenceKey: afterEvidenceKey })
} finally {
  await closeContext(context)
  await browser.close()
}

const idList = attempted.map((item) => `'${String(item.id)}'`).join(',')
const readback = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id', q.id, 'status', q.status, 'resolution_kind', q.resolution_kind,
    'resolved_by', ua.login, 'subject_ref', q.subject_ref, 'evidence', q.evidence
  ) ORDER BY q.id), '[]'::json)
  FROM review_queue_item q
  LEFT JOIN user_account ua ON ua.id=q.resolved_by
  WHERE q.id IN (${idList})
`, { name: 'amco-t7-roster-mismatch-resolution-readback', config }).result.trim()) as Array<Record<string, unknown>>
if (readback.length !== attempted.length || readback.some((row) => row.status !== 'resolved'
  || row.resolution_kind !== 'acknowledged' || row.resolved_by !== 'U-140')) {
  throw new Error(`T-7 SQL read-back did not confirm all owning-role decisions: ${JSON.stringify({ attempted: attempted.length, readback: readback.length })}`)
}
const remaining = Number(readonlyQuery(`
  SELECT count(*) FROM review_queue_item
  WHERE site_id='${siteId}' AND kind='roster_mismatch' AND status='open'
`, { name: 'amco-t7-roster-mismatch-open-after-readback', config }).result.trim())
if (remaining !== 0) throw new Error(`T-7 left ${remaining} AMCO roster-mismatch items open after the decisions.`)

const summaries = new Map<string, number>()
for (const row of readback) {
  const key = `${String(row.evidence && (row.evidence as Record<string, unknown>).actual_seconds)}→${String(row.evidence && (row.evidence as Record<string, unknown>).roster_seconds)}`
  summaries.set(key, (summaries.get(key) ?? 0) + 1)
}
const output = {
  actor: 'U-140 project_manager',
  queueOverviewBefore: beforeQueueSummary,
  initialOpenCount: attempted.length,
  resolution: 'acknowledged',
  resolutionOperations: attempted.length,
  classification: 'expected_from_synthetic_source_gap; underlying absence/coverage meaning uncertain',
  classificationReason: 'The workbook supplies hours only on written attendance days; blank cells do not define absences, hire/termination status, or roster coverage. These open rows appeared after the accepted Friday work was included in July actuals, while the comparator still uses the fixed 26×8 h roster and ±24 h tolerance. Synthetic punches have no noise. Acknowledgement records review without changing attendance or payroll quantities.',
  evidencePatternCounts: Object.fromEntries(summaries),
  readbackCount: readback.length,
  remainingOpenCount: remaining,
  items: readback.map((row) => ({
    ...row,
    alias: attempted.find((item) => item.id === row.id)?.alias ?? null,
    classification: 'expected_from_synthetic_source_gap; underlying absence/coverage meaning uncertain',
    classificationReason: 'Sparse workbook hours do not say whether unrecorded roster time is absence, leave, non-work, or omitted schedule; imported punch events are paired and noise-free.',
  })),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data', outputFile), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ initialOpenCount: output.initialOpenCount, resolutionOperations: output.resolutionOperations, evidencePatternCounts: output.evidencePatternCounts, readbackCount: output.readbackCount, remainingOpenCount: output.remainingOpenCount })}\n`)
