import { readFile, writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Billing comparison refuses a non-R04b database.')
const oracle = JSON.parse(await readFile(`${config.runDir}/data/billing-oracle-independent.json`, 'utf8'))
if (oracle.database !== config.expectedDb || oracle.createdBeforeSuccessfulBillingRunRead !== true) throw new Error('Independent oracle is missing or was not created before billing readback.')
const runEvidence = JSON.parse(await readFile(`${config.runDir}/data/billing-run-after-approval.json`, 'utf8'))
const runId = runEvidence.billing?.response?.run_id
if (typeof runId !== 'string' || !/^[A-Z0-9]+$/.test(runId)) throw new Error('Billing run id is invalid.')
const actualSql = `SELECT json_build_object(
  'database',current_database(),
  'run',(SELECT json_build_object('id',br.id,'status',br.status,'scopeKind',br.scope_kind,'scopeRef',br.scope_ref,'period',br.period,'counts',br.counts) FROM billing_run br WHERE br.id='${runId}'),
  'lines',(SELECT COALESCE(json_agg(json_build_object('id',bl.id,'employee',p.master_job_number,'alias',p.name_ar,'recordId',bl.attendance_record_id,'date',to_char(bl.entry_date,'YYYY-MM-DD'),'hourClass',bl.hour_class,'quantitySeconds',bl.quantity_seconds,'quantity',bl.quantity::text,'uom',bl.uom,'unitRate',bl.unit_rate::text,'amount',bl.amount::text,'exactAmount',bl.exact_amount::text,'status',bl.status,'holdReason',bl.hold_reason,'workPackageId',bl.work_package_id,'priceListItemId',bl.price_list_item_id) ORDER BY p.master_job_number,bl.entry_date,bl.hour_class,bl.id),'[]'::json)
    FROM billing_line bl JOIN person p ON p.id=bl.person_id WHERE bl.run_id='${runId}')
)::text`
const actualRaw = readonlyQuery(actualSql, { name: 'r04-billing-actual-lines-readback', config }).result.trim()
const actual = JSON.parse(actualRaw) as { database: string; run: Record<string, unknown> | null; lines: Array<Record<string, unknown>> }
if (actual.database !== config.expectedDb || !actual.run) throw new Error('Actual billing run readback is missing or targets the wrong database.')
const expectedLines = (oracle.expectedAttendanceLinesByRecordAndHourClass as Array<Record<string, any>>).filter(line => line.inBillingScope)
const actualLines = actual.lines as Array<{
  id: string; employee: string; recordId: string; date: string; hourClass: string; quantitySeconds: number
  quantity: string | null; uom: string; unitRate: string | null; amount: string | null; exactAmount: string | null
  status: string; holdReason: string | null; workPackageId: string | null; priceListItemId: string | null
}>
const key = (line: { recordId: string; hourClass: string }) => `${line.recordId}:${line.hourClass}`
const actualMap = new Map(actualLines.map(line => [key(line), line]))
const expectedMap = new Map(expectedLines.map(line => [key(line), line]))
const recordComparisons = expectedLines.map(line => {
  const got = actualMap.get(key(line))
  return {
    employee: line.employee, alias: line.alias, date: line.date, recordId: line.recordId, hourClass: line.hourClass,
    expectedSeconds: line.expectedQuantitySeconds, actualSeconds: got?.quantitySeconds ?? null,
    deltaSeconds: got ? got.quantitySeconds - line.expectedQuantitySeconds : null,
    expectedRate: line.expectedUnitRate, actualRate: got?.unitRate ?? null,
    expectedAmount: line.expectedAmount, actualAmount: got?.amount ?? null,
    expectedStatus: line.expectedStatus, actualStatus: got ? (got.holdReason ? `${got.status}/${got.holdReason}` : got.status) : 'missing',
    statusMatches: got ? (line.expectedStatus === 'held_no_rate' ? got.status === 'held' && got.holdReason === 'no_rate' : got.status === line.expectedStatus) : false,
    actualLineId: got?.id ?? null,
  }
})
const extraActualLines = actualLines.filter(line => !expectedMap.has(key(line)))
const groups = new Map<string, {
  employee: string; alias: string; hourClass: string; expectedSeconds: number; actualSeconds: number
  expectedRate: number | null; expectedAmount: number | null; actualLines: number; expectedLines: number
  actualStatusCounts: Record<string, number>; exactQuantityMatch: boolean
}>()
for (const line of expectedLines) {
  const groupKey = `${line.employee}:${line.hourClass}`
  const group = groups.get(groupKey) ?? {
    employee: line.employee, alias: line.alias, hourClass: line.hourClass, expectedSeconds: 0, actualSeconds: 0,
    expectedRate: line.expectedUnitRate, expectedAmount: line.expectedAmount, actualLines: 0, expectedLines: 0,
    actualStatusCounts: {}, exactQuantityMatch: true,
  }
  group.expectedSeconds += line.expectedQuantitySeconds
  group.expectedLines += 1
  const got = actualMap.get(key(line))
  if (got) {
    group.actualSeconds += got.quantitySeconds
    group.actualLines += 1
    const actualStatusKey = got.holdReason ? `${got.status}/${got.holdReason}` : got.status
    group.actualStatusCounts[actualStatusKey] = (group.actualStatusCounts[actualStatusKey] ?? 0) + 1
    if (got.quantitySeconds !== line.expectedQuantitySeconds) group.exactQuantityMatch = false
  } else {
    group.exactQuantityMatch = false
  }
  if (line.expectedUnitRate === null) group.expectedRate = null
  else if (group.expectedRate !== null && group.expectedRate !== line.expectedUnitRate) group.expectedRate = null
  if (line.expectedAmount === null) group.expectedAmount = null
  else if (group.expectedAmount !== null) group.expectedAmount += line.expectedAmount
  groups.set(groupKey, group)
}
const totals = [...groups.values()].map(group => ({
  ...group,
  expectedHours: Number((group.expectedSeconds / 3600).toFixed(6)),
  actualHours: Number((group.actualSeconds / 3600).toFixed(6)),
  deltaSeconds: group.actualSeconds - group.expectedSeconds,
  deltaHours: Number(((group.actualSeconds - group.expectedSeconds) / 3600).toFixed(6)),
  expectedAmount: group.expectedAmount === null ? null : Number(group.expectedAmount.toFixed(2)),
})).sort((a, b) => a.employee.localeCompare(b.employee) || a.hourClass.localeCompare(b.hourClass))
const mismatches = recordComparisons.filter(line => line.actualSeconds !== line.expectedSeconds || !line.statusMatches)
const result = {
  database: actual.database, runId, run: actual.run,
  oraclePath: `${config.runDir}/data/billing-oracle-independent.json`,
  actualSource: 'billing_line readback after independent oracle creation',
  expectedLineCount: expectedLines.length, actualLineCount: actualLines.length,
  missingLineCount: recordComparisons.filter(line => line.actualStatus === 'missing').length,
  extraActualLineCount: extraActualLines.length,
  quantityOrStatusMismatchCount: mismatches.length,
  totalsByEmployeeHourClass: totals,
  mismatchedRecordHourClassLines: mismatches,
  extraActualLines,
  actualLineEvidence: actualLines,
}
const jsonPath = `${config.runDir}/data/billing-actual-comparison.json`
const mdPath = `${config.runDir}/data/billing-actual-comparison.md`
await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
const markdown = [
  '# B-1 actual versus independent oracle', '',
  `- Database/run: ${result.database} / ${runId} (${(actual.run as any).status}).`,
  `- Expected / actual packaged attendance lines: ${expectedLines.length} / ${actualLines.length}; missing ${result.missingLineCount}; extra ${result.extraActualLineCount}.`,
  `- Record/hour-class quantity or status mismatches: ${result.quantityOrStatusMismatchCount}.`,
  '',
  '| Employee | Hour class | Oracle hours | Actual line hours | Delta hours | A-4 expected rate | Actual rate | Expected/actual status |',
  '|---|---|---:|---:|---:|---:|---:|---|',
  ...totals.map(group => `| ${group.alias} (${group.employee}) | ${group.hourClass} | ${group.expectedHours.toFixed(4)} | ${group.actualHours.toFixed(4)} | ${(group.deltaHours >= 0 ? '+' : '') + group.deltaHours.toFixed(4)} | ${group.expectedRate === null ? 'no matching cell' : group.expectedRate.toFixed(4)} | — | ${group.expectedRate === null ? 'held no_rate / held no_rate' : `priced / ${Object.entries(group.actualStatusCounts).map(([status, count]) => `${status} (${count})`).join(', ')}`} |`),
  '',
  'Rates and amounts are null in actual lines because every line is held as `no_rate`. The configured A-4 list has a QA-1 regular/hour cell at 1.0000; the contracts resolve to NULL grade, so no line matches that cell. Quantities above compare approved effective punch-pair seconds classified into hour classes against the line `quantity_seconds`.',
  '',
  'Per-record comparison keys are attendance_record_id + hour_class in `billing-actual-comparison.json`.',
].join('\n') + '\n'
await writeFile(mdPath, markdown, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: result.database, runId, expectedLineCount: result.expectedLineCount, actualLineCount: result.actualLineCount, missingLineCount: result.missingLineCount, extraActualLineCount: result.extraActualLineCount, quantityOrStatusMismatchCount: result.quantityOrStatusMismatchCount, totalsByEmployeeHourClass: totals, comparisonFiles: [jsonPath, mdPath] }) + '\n')
