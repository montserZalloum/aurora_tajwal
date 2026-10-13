import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC long-span queue handling requires the guarded working DB and 3580/4753 stack.')
}
const expectedAliases = new Set(['J12', 'J13', 'J16', 'J19', 'J23', 'J24'])
const resolutionRef = 'CONVENTION: synthetic workbook-derived 22-hour shift; punches/README.md specifies entry_date 2026-07-11 and end 2026-07-12 04:00 Asia/Amman; retain July 11 attribution. Synthetic QA evidence, not independent client/device proof.'
const initialRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',rq.id,'alias',substring(p.name_ar from 'J[0-9]{2}'),
    'status',rq.status,'resolutionKind',rq.resolution_kind,'evidence',rq.evidence)
    ORDER BY p.name_ar),'[]'::json)::text
    FROM review_queue_item rq JOIN person p ON p.id=rq.person_id
   WHERE rq.kind='over_20h_span' AND rq.period='2026-07'
     AND rq.evidence->>'entry_date'='2026-07-11'
     AND p.name_ar ~ 'J(12|13|16|19|23|24)$'
`, { name: 'stage1-jpmc-t7-july11-span-preflight', config })
const initialRows = JSON.parse(initialRaw.result.trim()) as Array<{ id: string; alias: string; status: string; resolutionKind: string | null; evidence: Record<string, unknown> }>
if (initialRows.length !== 6 || new Set(initialRows.map((row) => row.alias)).size !== 6
  || initialRows.some((row) => !expectedAliases.has(row.alias)
    || row.evidence.entry_date !== '2026-07-11'
    || Number(row.evidence.duration_seconds) !== 79200
    || !['open', 'resolved'].includes(row.status)
    || (row.status === 'resolved' && row.resolutionKind !== 'acknowledged'))) {
  throw new HarnessError('DATABASE', `JPMC July 11 long-span preflight did not match the six expected synthetic items: ${initialRaw.result}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
const outcomes: Array<Record<string, unknown>> = []
try {
  for (const row of initialRows.filter((item) => item.status === 'resolved')) {
    outcomes.push({ alias: row.alias, id: row.id, entryDate: row.evidence.entry_date, durationSeconds: row.evidence.duration_seconds, actor: 'U-112 / department head', status: 'already_resolved_acknowledged', resolutionRefPersisted: false })
  }
  const page = await loginAs(context, 'U-112', config)
  const queue = await t7.listQueueByKind(page, { kind: 'over_20h_span' }, { config })
  const openRows = queue.rows.filter((row) => row.status === 'open')
  const parsedAliases = openRows.map((row) => String(row.person_name_ar ?? row.subject ?? '').match(/J\d{2}/)?.[0] ?? '')
  const preflightOpenIds = new Set(initialRows.filter((row) => row.status === 'open').map((row) => row.id))
  if (openRows.length !== preflightOpenIds.size || new Set(parsedAliases).size !== openRows.length
    || openRows.some((row, index) => !preflightOpenIds.has(row.id) || !expectedAliases.has(parsedAliases[index]!))) {
    throw new HarnessError('DATABASE', `JPMC T-7 open span list did not match the six-item SQL preflight: ${JSON.stringify({ openCount: openRows.length, preflightOpenCount: preflightOpenIds.size, aliases: parsedAliases })}.`)
  }
  for (const [index, row] of openRows.entries()) {
    const alias = parsedAliases[index]!
    const evidence = row.evidence ?? {}
    if (evidence.entry_date !== '2026-07-11' || Number(evidence.duration_seconds) !== 79200) {
      throw new HarnessError('DATABASE', `JPMC T-7 ${alias} is not the source-defined 22-hour July 11 span: ${JSON.stringify({ evidence })}.`)
    }
    const detail = await t7.openItem(page, { id: row.id }, { config })
    const controls = await t7.readResolutionControls(page, {}, { config })
    if (!controls.some((label) => label.includes('إقرار')) || !(detail as { admissible_resolutions?: string[] }).admissible_resolutions?.includes('acknowledged')) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 does not offer the source-preserving acknowledgement route for ${alias}; controls=${JSON.stringify(controls)}.`)
    }
    const result = await t7.resolveItem(page, { resolution: 'acknowledged' }, {
      config,
      evidence: index === 0 ? 'shot' : 'none',
      evidenceKey: index === 0 ? 'stage1-t7-jpmc-july11-span-acknowledged' : undefined,
    })
    if (result.status < 200 || result.status >= 300) {
      throw new ProductError('API_NON_2XX', `T-7 JPMC ${alias} acknowledgement returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    const readbackRaw = readonlyQuery(`
      SELECT json_build_object('id',id,'kind',kind,'status',status,'resolution_kind',resolution_kind,
        'resolution_ref',resolution_ref,'evidence',evidence)::text
        FROM review_queue_item WHERE id='${row.id.replace(/'/g, "''")}'
    `, { name: `stage1-jpmc-t7-july11-span-ack-${alias}`, config }).result.trim()
    const readback = readbackRaw ? JSON.parse(readbackRaw) as Record<string, unknown> : null
    if (!readback || readback.status !== 'resolved' || readback.resolution_kind !== 'acknowledged') {
      throw new HarnessError('DATABASE', `T-7 JPMC ${alias} queue SQL readback mismatch: ${JSON.stringify(readback)}.`)
    }
    outcomes.push({ alias, id: row.id, entryDate: evidence.entry_date, durationSeconds: evidence.duration_seconds, actor: 'U-112 / department head', status: result.status, resolutionRefPersisted: false, readback })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = {
  database: config.expectedDb,
  actor: 'U-112/department head; A-19 escalation role',
  decision: 'Acknowledged only the six REF-defined synthetic July 11 22-hour spans. No punch segments or entry dates were changed. The UI acknowledgement resolved immediately and did not expose a resolution-reference field.',
  resolutionNote: resolutionRef,
  expectedCount: 6,
  resolvedCount: outcomes.length,
  outcomes,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t7-jpmc-july11-span-acknowledgements.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS T-7 JPMC July 11 over-20-hour acknowledgements ${JSON.stringify({ database: report.database, expected: report.expectedCount, resolved: report.resolvedCount, actor: report.actor })}\n`)
if (outcomes.length !== 6) throw new HarnessError('DATABASE', `JPMC T-7 expected six acknowledged long-span items; got ${outcomes.length}.`)
