import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_g61'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-61 readback requires the guarded Cementra Other July clone on lane B ports.')
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/g61-cemo-july-preflight.json'), 'utf8')) as {
  target: { itemId: string; contractId: string; alias: string; period: string }
  expected: { orphanOpenCount: number; liveSuccessorCount: number }
}

await new Promise(resolve => setTimeout(resolve, 6000))
const raw = readonlyQuery(`SELECT json_build_object(
  'database',current_database(),
  'target',(SELECT json_build_object('itemId',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
    'contractId',ec.id,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolvedBy',qi.resolved_by,
    'resolvedAt',qi.resolved_at::text,'actualSeconds',coalesce((qi.evidence->>'actual_seconds')::bigint,0),
    'rosterSeconds',coalesce((qi.evidence->>'roster_seconds')::bigint,0),
    'attendanceRowsInPeriod',(SELECT count(*)::int FROM attendance_record ar WHERE ar.employment_contract_id=ec.id
      AND ar.entry_date>=DATE '2026-09-01' AND ar.entry_date<DATE '2026-10-01'))
    FROM review_queue_item qi JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.id='${preflight.target.itemId}'),
  'openOrphanCount',(SELECT count(*)::int FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='open'
      AND ec.effective_to<DATE '2026-09-01'
      AND NOT EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.employment_contract_id=ec.id
        AND ar.entry_date>=DATE '2026-09-01' AND ar.entry_date<DATE '2026-10-01')),
  'resolvedOrphanCount',(SELECT count(*)::int FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='resolved'
      AND ec.effective_to<DATE '2026-09-01'
      AND qi.resolution_kind='condition_cleared'),
  'liveSuccessorOpenCount',(SELECT count(*)::int FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='open'
      AND ec.effective_to IS NULL)
)::text`, { name: 'g61-cemo-july-boot-sweep-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
const target = readback.target
const valid = readback.database === database && target?.itemId === preflight.target.itemId
  && target.status === 'resolved' && target.resolutionKind === 'condition_cleared' && target.resolvedBy === 'system'
  && target.effectiveTo === '2026-07-02' && target.period === '2026-09' && target.attendanceRowsInPeriod === 0
  && String(target.resolutionNote ?? '').includes('حتى 2026-07-02')
  && readback.openOrphanCount === 0 && readback.resolvedOrphanCount === preflight.expected.orphanOpenCount
  && readback.liveSuccessorOpenCount === preflight.expected.liveSuccessorCount

const report = {
  database,
  gap: 'G-61',
  trigger: 'API startup boot sweep; the target is in the most recent finished month (2026-09).',
  expected: preflight.expected,
  readback,
  sql: raw.path,
  valid,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g61-cemo-july-readback.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-61 boot sweep ${JSON.stringify({ database, valid, target, openOrphanCount: readback.openOrphanCount, resolvedOrphanCount: readback.resolvedOrphanCount, liveSuccessorOpenCount: readback.liveSuccessorOpenCount })}\n`)
if (!valid) throw new HarnessError('DATABASE', `G-61 boot-sweep readback differs from the oracle: ${JSON.stringify(readback)}.`)
