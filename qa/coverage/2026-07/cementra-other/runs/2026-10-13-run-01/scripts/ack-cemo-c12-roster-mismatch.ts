import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO C12 queue acknowledgement requires the guarded DB and 3590/4763 stack.')
}
const baseline = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cemo-queue-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; alias: string | null; period: string; evidence?: Record<string, unknown> }>
}
const item = baseline.items.find(row => row.kind === 'roster_mismatch' && row.alias === 'C12' && row.period === '2026-07')
if (!item) throw new HarnessError('CONFIGURATION', 'C12 July roster mismatch absent from baseline queue readback.')
const id = item.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`SELECT json_build_object('id',id,'kind',kind,'period',period,'status',status,'evidence',evidence)::text FROM review_queue_item WHERE id='${id}'`, { name: 'stage2-cemo-c12-mismatch-before-ack', config }).result.trim()
const before = beforeRaw ? JSON.parse(beforeRaw) as Record<string, unknown> : null
if (!before || before.status !== 'open' || before.kind !== 'roster_mismatch') throw new HarnessError('DATABASE', `C12 exact July item is not open: ${JSON.stringify(before)}.`)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
let action: { status: number; json: unknown }
try {
  const page = await loginAs(context, 'U-112', config)
  const detail = await t7.openDeepLinkedItem(page, { id: item.id }, { config, evidence: 'shot', evidenceKey: 'stage2-t7-cemo-c12-roster-mismatch-before-ack' })
  const controls = await t7.readResolutionControls(page, {}, { config })
  if (detail.kind !== 'roster_mismatch' || !Array.isArray(detail.admissible_resolutions)
    || !detail.admissible_resolutions.includes('acknowledged') || !controls.some(label => label.includes('حل'))) {
    throw new HarnessError('SELECTOR_NOT_FOUND', `C12 T-7 detail does not offer its normal acknowledgement route: ${JSON.stringify({ detail, controls })}.`)
  }
  action = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config, evidence: 'shot', evidenceKey: 'stage2-t7-cemo-c12-roster-mismatch-acknowledged' })
  if (action.status < 200 || action.status >= 300) throw new ProductError('API_NON_2XX', `C12 T-7 acknowledgement returned HTTP ${action.status}.`, { status: action.status, payload: action.json })
} finally { await closeContext(context); await browser.close() }
const afterRaw = readonlyQuery(`
  SELECT json_build_object('id',qi.id,'kind',qi.kind,'period',qi.period,'status',qi.status,
    'resolutionKind',qi.resolution_kind,'resolutionRef',qi.resolution_ref,'resolutionNote',qi.resolution_note,
    'resolvedBy',u.login,'evidence',qi.evidence)::text
  FROM review_queue_item qi LEFT JOIN user_account u ON u.id=qi.resolved_by WHERE qi.id='${id}'
`, { name: 'stage2-cemo-c12-mismatch-after-ack', config }).result.trim()
const after = afterRaw ? JSON.parse(afterRaw) as Record<string, unknown> : null
if (!after || after.status !== 'resolved' || after.resolutionKind !== 'acknowledged' || after.resolvedBy !== 'U-112') {
  throw new HarnessError('DATABASE', `C12 queue acknowledgement readback mismatch: ${JSON.stringify(after)}.`)
}
const output = {
  database: config.expectedDb, item: item.id, kind: item.kind, alias: 'C12', period: '2026-07',
  actor: 'U-112/department head; owning T-7 resolution role', action, before, after,
  cause: 'C12 single contract (input)', classification: 'our_input',
  source: 'C12 has one E-3 contract after the source-inconsistency second-row refusal. Current attendance_record readback attributes Jul 23 4h and Jul 27 8h to C12 primary at 1.125 JOD/h; the paired Jul 27 evening segment is 16:00–00:00 and remains on that sole contract. This July month-level mismatch was acknowledged per the orchestrator instruction. T-7 has no resolution-note field, so the cause is preserved in this run record.',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cemo-c12-mismatch-resolution.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, item: output.item, status: after.status, resolutionKind: after.resolutionKind, resolvedBy: after.resolvedBy, cause: output.cause })}\n`)
