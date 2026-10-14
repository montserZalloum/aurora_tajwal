import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type QueueRead = { listsByKind: Record<string, Array<Record<string, any>>> }
type PairRead = { probes: Array<{ alias: string; entryDate: string; attendance: { id: string } | null }> }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 queue-detail read requires the guarded main DB and ports 3600/4773.')
}
const queueRead = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-t7-two-person-queues-cem05.json'), 'utf8')) as QueueRead
const pairRead = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-import-2p-cem05.json'), 'utf8')) as PairRead
const sampleAttendanceId = pairRead.probes.find(row => row.alias === 'M04' && row.entryDate === '2026-05-04')?.attendance?.id
if (!sampleAttendanceId) throw new HarnessError('CONFIGURATION', 'The M04 16-hour attendance probe is absent.')
const allRows = Object.values(queueRead.listsByKind).flat()
const selected = allRows.filter(row => row.kind === 'over_20h_span' && row.person_name_ar === 'موظف سمنترا M01')
  .concat(allRows.filter(row => row.kind === 'unauthorised_overtime'
    && (row.evidence as Record<string, unknown> | undefined)?.attendance_record_id === sampleAttendanceId))
if (selected.length !== 5) throw new HarnessError('CONFIGURATION', `Expected four M01 24-hour items and one M04 16-hour OT item; found ${selected.length}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const details: Array<{ id: string; kind: string; subject?: string; details: unknown; controls: string[] }> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const row of selected) {
    const detail = await t7.openDeepLinkedItem(page, { id: String(row.id) }, { config })
    const controls = await t7.readResolutionControls(page, {}, { config })
    details.push({ id: String(row.id), kind: String(row.kind), subject: String(row.subject ?? ''), details: detail, controls })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-7 detail reader',
  note: 'Read-only detail inspection after the 2-person import; no queue item was acknowledged or resolved.',
  details,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-t7-two-person-details-cem05.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, items: details.map(({ id, kind, subject, controls, details }) => ({ id, kind, subject, controls, text: (details as { renderedText?: string }).renderedText })) })}\n`)
