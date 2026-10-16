import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_g61'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-61 preflight requires the guarded Cementra Other July clone on lane B ports.')
}
const sourceRun = path.join(config.worktree, 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01')
const world = JSON.parse(readFileSync(path.join(sourceRun, 'system/world-wc.json'), 'utf8')) as {
  contracts: Array<{ alias: string; contractRole: string; id: string; sourceContractId: string; effectiveFrom: string }>
}
const successor = world.contracts.find(row => row.alias === 'C01' && row.contractRole === 'primary')
if (!successor?.sourceContractId) throw new HarnessError('CONFIGURATION', 'C01 primary predecessor is absent from the original CEMO July fixture.')
const contractId = successor.sourceContractId

const raw = readonlyQuery(`SELECT json_build_object(
  'database',current_database(),
  'target',(SELECT json_build_object('itemId',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
    'jobNumber',p.master_job_number,'contractId',ec.id,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'itemCreatedAt',qi.created_at::text,
    'actualSeconds',coalesce((qi.evidence->>'actual_seconds')::bigint,0),
    'rosterSeconds',coalesce((qi.evidence->>'roster_seconds')::bigint,0),
    'attendanceRowsInPeriod',(SELECT count(*)::int FROM attendance_record ar WHERE ar.employment_contract_id=ec.id
      AND ar.entry_date>=DATE '2026-09-01' AND ar.entry_date<DATE '2026-10-01'))
    FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    JOIN person p ON p.id=ec.person_id
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='open'
      AND ec.id='${contractId}' ORDER BY qi.created_at LIMIT 1),
  'orphanOpenCount',(SELECT count(*)::int FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='open'
      AND ec.effective_to<DATE '2026-09-01'
      AND NOT EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.employment_contract_id=ec.id
        AND ar.entry_date>=DATE '2026-09-01' AND ar.entry_date<DATE '2026-10-01')),
  'liveSuccessorCount',(SELECT count(*)::int FROM review_queue_item qi
    JOIN employment_contract ec ON ec.id=qi.subject_ref->>'employment_contract_id'
    WHERE qi.kind='roster_mismatch' AND qi.period='2026-09' AND qi.status='open'
      AND ec.effective_to IS NULL)
)::text`, { name: 'g61-cemo-july-orphan-preflight', config })
const preflight = JSON.parse(raw.result.trim()) as Record<string, any>
if (preflight.database !== database || preflight.target?.status !== 'open' || preflight.target?.kind !== 'roster_mismatch'
  || preflight.target?.period !== '2026-09' || preflight.target?.effectiveTo !== '2026-07-02'
  || preflight.target?.attendanceRowsInPeriod !== 0 || preflight.orphanOpenCount < 1 || preflight.liveSuccessorCount < 1) {
  throw new HarnessError('DATABASE', `G-61 preflight did not find an open, now-orphaned September predecessor with the valid successor control: ${JSON.stringify(preflight)}.`)
}

const report = {
  database,
  gap: 'G-61',
  source: 'Cementra Other July WC predecessor snapshot; open item was created before the 2026-07-02 contract end.',
  target: { alias: 'C01:P predecessor', ...preflight.target },
  expected: { outcome: 'boot sweep closes the orphaned September item as condition_cleared', orphanOpenCount: preflight.orphanOpenCount, liveSuccessorCount: preflight.liveSuccessorCount },
  preflightSql: raw.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g61-cemo-july-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-61 preflight ${JSON.stringify({ database, target: { alias: 'C01:P predecessor', ...preflight.target }, orphanOpenCount: preflight.orphanOpenCount, liveSuccessorCount: preflight.liveSuccessorCount })}\n`)
