import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-1 advance readback requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string }>; cycle: { id: string }
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq1-run.json'), 'utf8')) as {
  database: string; runCount: number; runs: Array<{ id: string; sequence: number; status: string; payCycleId: string }>
  bothHalvesPriced: boolean; haltedPayslips: unknown[]; stopReason: string | null
}
const run1 = seq1.runs[0]
if (seq1.database !== config.expectedDb || seq1.runCount !== 1 || run1?.sequence !== 1 || run1.status !== 'completed'
  || run1.payCycleId !== world.cycle.id || !seq1.bothHalvesPriced || seq1.haltedPayslips.length || seq1.stopReason) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 advance recovery readback requires the completed sequence-1 free-date cycle run.')
}
const personIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
const runId = run1.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'rows',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'advanceId',a.id,
      'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,'advanceStatus',a.status,
      'recoveryStatus',a.recovery_status,'sequence',ai.sequence,'duePeriod',btrim(ai.due_period::text),'amount',ai.amount::text,
      'postedPayslipLineId',ai.posted_payslip_line_id,'lineType',pl.line_type,'lineAmount',pl.amount::text,'lineExactAmount',pl.exact_amount::text,
      'payslipId',ps.id,'payslipPeriod',trim(ps.period_ref),'payslipStatus',ps.status,'haltReason',ps.halt_reason,
      'runId',pr.id,'runSequence',pr.sequence,'runStatus',pr.status)
      ORDER BY p.master_job_number,ai.sequence,a.id) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
      JOIN person p ON p.id=a.person_id LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
      LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
      WHERE p.id IN (${personIds}) AND ai.due_period='2026-05'),'[]'::json),
    'cycleRunId','${runId}')::text
`, { name: 'stage2-shut0405-seq1-advance-recovery-readback', config })
type AdvanceRow = { personId: string; jobNumber: string; advanceId: string; requestedAmount: string; approvedAmount: string | null
  advanceStatus: string; recoveryStatus: string; sequence: number; duePeriod: string; amount: string; postedPayslipLineId: string | null
  lineType: string | null; lineAmount: string | null; lineExactAmount: string | null; payslipId: string | null; payslipPeriod: string | null
  payslipStatus: string | null; haltReason: string | null; runId: string | null; runSequence: number | null; runStatus: string | null }
const readback = JSON.parse(raw.result.trim()) as { database: string; cycleRunId: string; rows: AdvanceRow[] }
const aliasById = new Map(world.people.map(person => [person.personId, person.alias]))
const rows = readback.rows.map(row => ({ ...row, alias: aliasById.get(row.personId) ?? 'unmapped' }))
const posted = rows.filter(row => row.postedPayslipLineId !== null)
const unposted = rows.filter(row => row.postedPayslipLineId === null)
const byDestination = [...rows.reduce((map, row) => {
  const key = row.postedPayslipLineId ? `${row.payslipPeriod ?? 'unknown'} / seq${row.runSequence ?? '?'}` : 'unposted'
  const prior = map.get(key) ?? { destination: key, count: 0, amountCents: 0 }
  prior.count += 1
  prior.amountCents += Math.round(Number(row.amount) * 100)
  map.set(key, prior)
  return map
}, new Map<string, { destination: string; count: number; amountCents: number }>()).values()].map(row => ({ ...row, amount: (row.amountCents / 100).toFixed(2) }))
const report = { database: config.expectedDb, cycleRunId: run1.id, source: 'P-6 May 2026 single-installment recovery status after cycle audit sequence 1.',
  totalInstallments: rows.length, totalAmount: rows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100,
  postedCount: posted.length, postedAmount: (posted.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100).toFixed(2),
  unpostedCount: unposted.length, unpostedAmount: (unposted.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100).toFixed(2),
  destinations: byDestination, posted: posted.map(row => ({ alias: row.alias, amount: row.amount, lineType: row.lineType,
    period: row.payslipPeriod, sequence: row.runSequence, runId: row.runId, payslipStatus: row.payslipStatus })),
  unposted: unposted.map(row => ({ alias: row.alias, amount: row.amount, advanceStatus: row.advanceStatus, recoveryStatus: row.recoveryStatus,
    postedPayslipLineId: row.postedPayslipLineId })), sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-advance-recovery-seq1.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totalInstallments: report.totalInstallments, totalAmount: report.totalAmount,
  postedCount: report.postedCount, postedAmount: report.postedAmount, unpostedCount: report.unpostedCount,
  unpostedAmount: report.unpostedAmount, destinations: report.destinations, unposted: report.unposted, sqlEvidence: report.sqlEvidence })}\n`)
if (readback.database !== config.expectedDb || readback.cycleRunId !== run1.id || rows.length !== 30) {
  throw new HarnessError('DATABASE', `SHUT0405 advance installment readback mismatch: ${JSON.stringify({ database: readback.database, count: rows.length })}.`)
}
