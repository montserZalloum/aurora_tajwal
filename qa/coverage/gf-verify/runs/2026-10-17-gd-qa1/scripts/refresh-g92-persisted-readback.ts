import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Variant = 'control' | 'same-day2' | 'same-mid' | 'rate-change'
const config = loadConfig()
assertGuardedDatabase(config)
const variant = process.env.GDV1_G92_VARIANT as Variant | undefined
const cases: Record<Variant, { database: string; rateChange: boolean }> = {
  control: { database: 'tajwal_qa_gdv1_phos_g92_control', rateChange: false },
  'same-day2': { database: 'tajwal_qa_gdv1_phos_g92_same', rateChange: false },
  'same-mid': { database: 'tajwal_qa_gdv1_phos_g92_mid', rateChange: false },
  'rate-change': { database: 'tajwal_qa_gdv1_phos_g92_rate', rateChange: true },
}
if (!variant || !(variant in cases) || config.expectedDb !== cases[variant].database) {
  throw new HarnessError('CONFIGURATION', 'G-92 final SQL read-back requires the matching imported-snapshot clone.')
}
const testCase = cases[variant]
const predicate = testCase.rateChange
  ? "ec.pay_rate=600 AND ec.effective_from=DATE '2026-07-02'"
  : "ec.pay_rate=990.2 AND ec.effective_from<=DATE '2026-07-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')"
function format4(values: readonly string[]) {
  const units = values.reduce((sum, value) => {
    const raw = value.replaceAll(',', '').trim()
    const [whole = '0', fraction = ''] = raw.split('.')
    return sum + BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4))
  }, 0n)
  return `${units / 10_000n}.${String(units % 10_000n).padStart(4, '0')}`
}

const readbackSql = `WITH target_person AS (
  SELECT DISTINCT p.id, d.id AS department_id
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id
    JOIN department d ON d.id=ec.department_id
   WHERE ${predicate} AND ec.attendance_type='شهري' AND d.name_ar='الفوسفات'
), latest_run AS (
  SELECT r.id, r.sequence, r.status
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    JOIN target_person tp ON tp.department_id=ap.department_id
   WHERE ap.year_month='2026-07' AND r.version_kind='audit'
   ORDER BY r.sequence DESC LIMIT 1
), target_slips AS (
  SELECT ps.id, ps.employment_contract_id FROM latest_run lr
    JOIN payslip ps ON ps.payroll_run_id=lr.id JOIN target_person tp ON tp.id=ps.person_id
), accepted AS (
  SELECT pp.entry_date, count(*)::int AS accepted_count
    FROM punch_pair pp
    JOIN user_account accepter ON accepter.id=pp.accepted_by AND accepter.login='U-121'
    JOIN employment_contract ec ON ec.id=pp.employment_contract_id
    JOIN target_person tp ON tp.department_id=ec.department_id
   WHERE pp.entry_date IN (DATE '2026-07-15', DATE '2026-07-22', DATE '2026-07-27', DATE '2026-07-31')
     AND pp.origin='roster_suggestion_accepted'
   GROUP BY pp.entry_date
), classification_rows AS (
  SELECT count(DISTINCT ar.id)::int AS records,
         count(DISTINCT dc.attendance_record_id)::int AS classified
    FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    JOIN target_person tp ON tp.department_id=ec.department_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
   WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
), halt_reason_counts AS (
  SELECT elem->>'reason' AS reason, count(*)::int AS occurrences
    FROM latest_run lr JOIN payroll_run r ON r.id=lr.id
    CROSS JOIN LATERAL jsonb_array_elements(r.halt_reasons) AS item(elem)
   GROUP BY elem->>'reason'
)
SELECT json_build_object(
  'database', current_database(),
  'run', (SELECT json_build_object('sequence',sequence,'status',status) FROM latest_run),
  'haltReasons', COALESCE((SELECT json_agg(json_build_object('reason',reason,'count',occurrences) ORDER BY reason) FROM halt_reason_counts), '[]'::json),
  'contracts', COALESCE((SELECT json_agg(json_build_object('rate',ec.pay_rate::numeric(18,4)::text,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text) ORDER BY ec.effective_from)
    FROM target_slips ts JOIN employment_contract ec ON ec.id=ts.employment_contract_id), '[]'::json),
  'lines', COALESCE((SELECT json_agg(json_build_object('lineType',pl.line_type::text,'amount',pl.amount::numeric(18,4)::text,'exactAmount',pl.exact_amount::numeric(40,20)::text,'payable',pl.payable,'rate',ec.pay_rate::numeric(18,4)::text,'effectiveFrom',ec.effective_from::text) ORDER BY ec.effective_from,pl.sequence)
    FROM target_slips ts JOIN payslip_line pl ON pl.payslip_id=ts.id JOIN employment_contract ec ON ec.id=ts.employment_contract_id), '[]'::json),
  'acceptedSuggestionsByDate', COALESCE((SELECT json_agg(json_build_object('date',entry_date::text,'accepted',accepted_count) ORDER BY entry_date) FROM accepted), '[]'::json),
  'classificationCoverage', (SELECT json_build_object('records',records,'classified',classified,'unclassified',records-classified) FROM classification_rows)
)::text`

const readback = readonlyQuery(readbackSql, { name: `g92-${variant}-final-sql-readback`, config })
const persisted = JSON.parse(readback.result.trim()) as {
  database: string
  run: { sequence: number; status: string } | null
  haltReasons: Array<{ reason: string; count: number }>
  contracts: Array<{ rate: string; effectiveFrom: string; effectiveTo: string | null }>
  lines: Array<{ lineType: string; amount: string; exactAmount: string; payable: boolean; rate: string; effectiveFrom: string }>
  acceptedSuggestionsByDate: Array<{ date: string; accepted: number }>
  classificationCoverage: { records: number; classified: number; unclassified: number }
}
const totalHalts = persisted.haltReasons.reduce((sum, row) => sum + row.count, 0)
const knownUnrelatedReasons = persisted.haltReasons.length > 0
  && persisted.haltReasons.every((row) => ['tax_brackets_empty', 'ss_pot_missing'].includes(row.reason))
const outputPath = path.join(config.runDir, 'data', `g92-${variant}-completed.json`)
const output = JSON.parse(readFileSync(outputPath, 'utf8')) as Record<string, any>
output.evidence.sql = path.relative(config.runDir, readback.path).split(path.sep).join('/')
output.run.haltReasonCounts = persisted.haltReasons
output.run.haltBlockerCount = totalHalts
output.run.haltClass = knownUnrelatedReasons ? 'environment' : persisted.haltReasons.length ? 'uncertain' : null
output.run.persisted = persisted.run
output.p4.sqlBasic = persisted.lines.filter((line) => line.lineType === 'basic').map((line) => line.amount)
output.p4.sqlTotal = format4(output.p4.sqlBasic)
output.p4.contracts = persisted.contracts
output.p4.visibleVersions = new Set(persisted.contracts.map((contract) => `${contract.rate}@${contract.effectiveFrom}`)).size
output.p4.matched = output.p4.sqlTotal === output.p4.expected.total && output.p4.visibleVersions === output.p4.expected.versions
output.t2.sqlCountsByDate = persisted.acceptedSuggestionsByDate
output.classification.sql = persisted.classificationCoverage
output.note = knownUnrelatedReasons
  ? `P-2 halted with ${totalHalts} unrelated items: ${persisted.haltReasons.map((row) => `${row.count} ${row.reason}`).join('; ')}. Classification: environment. P-4 and SQL basic-line evidence were collected.`
  : output.note
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`${JSON.stringify({ case: variant, run: persisted.run, haltReasons: persisted.haltReasons, t2Counts: persisted.acceptedSuggestionsByDate, classificationCoverage: persisted.classificationCoverage, basicLines: persisted.lines.filter((line) => line.lineType === 'basic').map((line) => line.amount), sql: output.evidence.sql })}\n`)
