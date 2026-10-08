import { readFile, writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('B-1 comparison refuses a non-R04e database.')
const oraclePath = `${config.runDir}/data/r04e-billing-oracle.json`
const runPath = `${config.runDir}/data/r04e-billing-run-after-approval.json`
const oracle = JSON.parse(await readFile(oraclePath, 'utf8')) as Record<string, any>
const runEvidence = JSON.parse(await readFile(runPath, 'utf8')) as Record<string, any>
if (oracle.database !== config.expectedDb || oracle.createdBeforeBillingRunRead !== true) throw new Error('The independent payable-seconds oracle was not written before run readback.')
const runId = runEvidence.billing?.response?.run_id
if (typeof runId !== 'string' || !/^[A-Z0-9]+$/.test(runId)) throw new Error('The B-1 run ID is invalid or absent.')

const actualSql = `SELECT json_build_object(
  'database', current_database(),
  'run', (SELECT json_build_object('id',br.id,'status',br.status,'scopeKind',br.scope_kind,
    'scopeRef',br.scope_ref,'period',br.period,'counts',br.counts)
    FROM billing_run br WHERE br.id='${runId}'),
  'runTotals', (SELECT json_build_object(
    'lineCount',count(*)::int,
    'attendanceLineCount',count(*) FILTER (WHERE bl.source_kind='attendance')::int,
    'otherSourceCounts',COALESCE((SELECT json_object_agg(source_kind,line_count) FROM (
      SELECT source_kind,count(*)::int AS line_count FROM billing_line WHERE run_id='${runId}' AND source_kind<>'attendance' GROUP BY source_kind
    ) other), '{}'::json),
    'heldLineCount',count(*) FILTER (WHERE bl.status='held')::int,
    'noRateLineCount',count(*) FILTER (WHERE bl.hold_reason='no_rate')::int,
    'quantitySeconds',COALESCE(sum(bl.quantity_seconds),0)::int,
    'amountTotal',sum(bl.amount)::numeric(18,2)::text,
    'billableLineCount',count(*) FILTER (WHERE bl.billable)::int
  ) FROM billing_line bl WHERE bl.run_id='${runId}'),
  'byHourClass', (SELECT COALESCE(json_agg(json_build_object('hourClass',hour_class,'sourceKind',source_kind,
    'lineCount',line_count,'quantitySeconds',quantity_seconds,'amountTotal',amount_total,
    'heldCount',held_count,'noRateCount',no_rate_count) ORDER BY source_kind,hour_class),'[]'::json)
    FROM (SELECT bl.hour_class,bl.source_kind,count(*)::int AS line_count,
      COALESCE(sum(bl.quantity_seconds),0)::int AS quantity_seconds,
      sum(bl.amount)::numeric(18,2)::text AS amount_total,
      count(*) FILTER (WHERE bl.status='held')::int AS held_count,
      count(*) FILTER (WHERE bl.hold_reason='no_rate')::int AS no_rate_count
      FROM billing_line bl WHERE bl.run_id='${runId}' GROUP BY bl.hour_class,bl.source_kind) grouped),
  'lines', (SELECT COALESCE(json_agg(json_build_object('id',bl.id,'sourceKind',bl.source_kind,
    'employee',p.master_job_number,'alias',p.name_ar,'recordId',bl.attendance_record_id,
    'date',to_char(bl.entry_date,'YYYY-MM-DD'),'hourClass',bl.hour_class,
    'quantitySeconds',bl.quantity_seconds,'quantity',bl.quantity::text,'uom',bl.uom,
    'unitRate',bl.unit_rate::text,'amount',bl.amount::text,'exactAmount',bl.exact_amount::text,
    'status',bl.status,'holdReason',bl.hold_reason,'billable',bl.billable,
    'workPackageId',bl.work_package_id,'priceListItemId',bl.price_list_item_id)
    ORDER BY p.master_job_number,bl.entry_date,bl.hour_class,bl.id),'[]'::json)
    FROM billing_line bl JOIN person p ON p.id=bl.person_id WHERE bl.run_id='${runId}')
)::text`
const actualRaw = readonlyQuery(actualSql, { name: 'r04e-billing-actual-lines-readback', config }).result.trim()
if (!actualRaw) throw new Error('Actual B-1 readback was empty.')
const actual = JSON.parse(actualRaw) as {
  database: string; run: Record<string, unknown> | null; runTotals: Record<string, any>
  byHourClass: Array<Record<string, any>>; lines: Array<Record<string, any>>
}
if (actual.database !== config.expectedDb || !actual.run) throw new Error('Actual billing readback targets the wrong DB or lacks a run.')

const expectedLines = oracle.expectedPackagedAttendanceLinesByRecordAndHourClass as Array<Record<string, any>>
const expectedPriceListItemIds = [...new Set(expectedLines
  .map((line) => (line.applicableA4Cell as Record<string, any> | null)?.id ?? null)
  .filter((id): id is string => typeof id === 'string'))].sort()
const actualAttendanceLines = actual.lines.filter((line) => line.sourceKind === 'attendance')
const lineKey = (line: Record<string, any>) => `${line.recordId}:${line.hourClass}`
const actualByKey = new Map<string, Record<string, any>>()
const duplicateKeys: string[] = []
for (const line of actualAttendanceLines) {
  const key = lineKey(line)
  if (actualByKey.has(key)) duplicateKeys.push(key)
  else actualByKey.set(key, line)
}
const expectedKeys = new Set(expectedLines.map(lineKey))
const comparisons = expectedLines.map((expected) => {
  const found = actualByKey.get(lineKey(expected))
  const actualRate = found?.unitRate == null ? null : Number(found.unitRate)
  const actualAmount = found?.amount == null ? null : Number(found.amount)
  const rateMatches = expected.expectedUnitRate === null ? actualRate === null : actualRate === expected.expectedUnitRate
  const amountMatches = expected.expectedAmount === null ? actualAmount === null : actualAmount === expected.expectedAmount
  const expectedNoRate = expected.expectedUnitRate === null
  const statusMatches = found ? expectedNoRate
    ? found.status === 'held' && found.holdReason === 'no_rate'
    : found.status === 'draft' && found.holdReason === null
    : false
  return {
    employee: expected.employee, alias: expected.alias, date: expected.date,
    recordId: expected.recordId, hourClass: expected.hourClass,
    expectedQuantitySeconds: expected.expectedQuantitySeconds,
    actualQuantitySeconds: found?.quantitySeconds ?? null,
    quantityMatches: found?.quantitySeconds === expected.expectedQuantitySeconds,
    expectedRate: expected.expectedUnitRate, actualRate, rateMatches,
    expectedAmount: expected.expectedAmount, actualAmount, amountMatches,
    expectedPriceListItemId: (expected.applicableA4Cell as Record<string, any> | null)?.id ?? null,
    actualPriceListItemId: found?.priceListItemId ?? null,
    priceListItemIdMatches: found?.priceListItemId === ((expected.applicableA4Cell as Record<string, any> | null)?.id ?? null),
    expectedStatus: expected.expectedStatus,
    actualStatus: found ? (found.holdReason ? `${found.status}/${found.holdReason}` : found.status) : 'missing',
    statusMatches, actualLineId: found?.id ?? null,
  }
})
const extraActualLines = actualAttendanceLines.filter((line) => !expectedKeys.has(lineKey(line)))
const extraLineComparisons = extraActualLines.map((line) => {
  const expectedRegular = expectedLines.find((expected) => expected.recordId === line.recordId && expected.hourClass === 'regular')
  return {
    employee: line.employee, alias: line.alias, date: line.date, recordId: line.recordId,
    actualHourClass: line.hourClass, actualQuantitySeconds: line.quantitySeconds,
    actualRate: line.unitRate, actualAmount: line.amount,
    actualPriceListItemId: line.priceListItemId, actualStatus: line.status,
    actualHoldReason: line.holdReason, actualBillable: line.billable,
    expectedTreatment: expectedRegular ? 'include in this record’s regular line' : 'no expected line',
    expectedRate: expectedRegular?.expectedUnitRate ?? null,
    expectedPriceListItemId: (expectedRegular?.applicableA4Cell as Record<string, any> | null)?.id ?? null,
  }
})
const amountToScaled4 = (value: string | number | null | undefined) => {
  if (value == null) return 0n
  const text = String(value)
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const [whole = '0', fraction = ''] = unsigned.split('.')
  const scaled = BigInt(whole || '0') * 10000n + BigInt(fraction.padEnd(4, '0').slice(0, 4) || '0')
  return negative ? -scaled : scaled
}
const scaled4Text = (amount: bigint) => {
  const sign = amount < 0n ? '-' : ''
  const abs = amount < 0n ? -amount : amount
  return `${sign}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`
}
const expectedBillableAmountScaled4 = expectedLines.reduce((sum, line) => sum + amountToScaled4(line.expectedAmountExact), 0n)
const actualBillableLines = actualAttendanceLines.filter((line) => line.billable === true)
const actualHeldLines = actualAttendanceLines.filter((line) => line.status === 'held')
const actualBillableAmountScaled4 = actualBillableLines.reduce((sum, line) => sum + amountToScaled4(line.amount), 0n)
const actualHeldAmountScaled4 = actualHeldLines.reduce((sum, line) => sum + amountToScaled4(line.amount), 0n)

const groupMap = new Map<string, {
  employee: string; alias: string; hourClass: string; expectedSeconds: number; actualSeconds: number
  expectedRate: number | null; actualRate: number | null; expectedAmount: number | null; actualAmount: number | null
  expectedLines: number; actualLines: number; quantityMatches: boolean; rateMatches: boolean; amountMatches: boolean
  expectedPriceListItemId: string | null; actualPriceListItemId: string | null; priceListItemIdMatches: boolean
  actualStatuses: Record<string, number>
}>()
for (const expected of expectedLines) {
  const key = `${expected.employee}:${expected.hourClass}`
  const found = actualByKey.get(lineKey(expected))
  const expectedRate = expected.expectedUnitRate === null ? null : Number(expected.expectedUnitRate)
  const expectedAmount = expected.expectedAmount === null ? null : Number(expected.expectedAmount)
  const foundRate = found?.unitRate == null ? null : Number(found.unitRate)
  const foundAmount = found?.amount == null ? null : Number(found.amount)
  const group = groupMap.get(key) ?? {
    employee: expected.employee, alias: expected.alias, hourClass: expected.hourClass,
    expectedSeconds: 0, actualSeconds: 0, expectedRate, actualRate: foundRate,
    expectedAmount: 0, actualAmount: 0, expectedLines: 0, actualLines: 0,
    quantityMatches: true, rateMatches: true, amountMatches: true,
    expectedPriceListItemId: (expected.applicableA4Cell as Record<string, any> | null)?.id ?? null,
    actualPriceListItemId: found?.priceListItemId ?? null, priceListItemIdMatches: true, actualStatuses: {},
  }
  group.expectedSeconds += expected.expectedQuantitySeconds
  group.actualSeconds += found?.quantitySeconds ?? 0
  group.expectedLines += 1
  if (found) group.actualLines += 1
  group.quantityMatches &&= found?.quantitySeconds === expected.expectedQuantitySeconds
  group.rateMatches &&= expectedRate === foundRate
  group.amountMatches &&= expectedAmount === foundAmount
  const expectedPriceListItemId = (expected.applicableA4Cell as Record<string, any> | null)?.id ?? null
  group.priceListItemIdMatches &&= found?.priceListItemId === expectedPriceListItemId
  if (group.expectedPriceListItemId !== expectedPriceListItemId) group.expectedPriceListItemId = null
  if (group.actualPriceListItemId !== (found?.priceListItemId ?? null)) group.actualPriceListItemId = null
  if (expectedRate === null) group.expectedRate = null
  else if (group.expectedRate !== expectedRate) group.expectedRate = null
  if (foundRate === null) group.actualRate = null
  else if (group.actualRate !== foundRate) group.actualRate = null
  if (expectedAmount === null) group.expectedAmount = null
  else if (group.expectedAmount !== null) group.expectedAmount += expectedAmount
  if (foundAmount === null) group.actualAmount = null
  else if (group.actualAmount !== null) group.actualAmount += foundAmount
  if (found) {
    const status = found.holdReason ? `${found.status}/${found.holdReason}` : found.status
    group.actualStatuses[status] = (group.actualStatuses[status] ?? 0) + 1
  }
  groupMap.set(key, group)
}
const totals = [...groupMap.values()].map((group) => ({
  ...group,
  expectedHours: Number((group.expectedSeconds / 3600).toFixed(4)),
  actualHours: Number((group.actualSeconds / 3600).toFixed(4)),
  deltaSeconds: group.actualSeconds - group.expectedSeconds,
})).sort((a,b) => a.employee.localeCompare(b.employee) || a.hourClass.localeCompare(b.hourClass))
const quantityMismatchCount = comparisons.filter((line) => !line.quantityMatches).length
const rateMismatchCount = comparisons.filter((line) => !line.rateMatches).length
const amountMismatchCount = comparisons.filter((line) => !line.amountMatches).length
const priceListItemIdMismatchCount = comparisons.filter((line) => !line.priceListItemIdMatches).length
const statusMismatchCount = comparisons.filter((line) => !line.statusMatches).length
const totalActualAttendanceSeconds = actualAttendanceLines.reduce((sum, line) => sum + Number(line.quantitySeconds ?? 0), 0)
const quantitySumMatches = totalActualAttendanceSeconds === oracle.packagedPayableSeconds
const result = {
  database: actual.database, runId, run: actual.run, runTotals: actual.runTotals,
  actualByHourClass: actual.byHourClass,
  oraclePath, oracleWasWrittenBeforeRunRead: oracle.createdBeforeBillingRunRead,
  expectedAttendanceLineCount: expectedLines.length, actualAttendanceLineCount: actualAttendanceLines.length,
  missingLineCount: comparisons.filter((line) => line.actualStatus === 'missing').length,
  extraAttendanceLineCount: extraActualLines.length, duplicateActualLineKeys: duplicateKeys,
  quantityMismatchCount, rateMismatchCount, amountMismatchCount, priceListItemIdMismatchCount, statusMismatchCount,
  expectedPackagedPayableSeconds: oracle.packagedPayableSeconds,
  actualAttendanceQuantitySeconds: totalActualAttendanceSeconds,
  packagedQuantitySumMatches: quantitySumMatches,
  expectedBillableAmount: scaled4Text(expectedBillableAmountScaled4),
  actualBillableLineCount: actualBillableLines.length,
  actualBillableAmount: scaled4Text(actualBillableAmountScaled4),
  actualHeldLineCount: actualHeldLines.length,
  actualHeldAmount: scaled4Text(actualHeldAmountScaled4),
  billableAmountDelta: scaled4Text(actualBillableAmountScaled4 - expectedBillableAmountScaled4),
  totalsByEmployeeHourClass: totals,
  lineComparisons: comparisons, extraLineComparisons, extraActualLines, actualLines: actual.lines,
  pricedAmountOutcome: actual.runTotals.amountTotal === null ? 'no amount: all billing lines are held/no_rate' : actual.runTotals.amountTotal,
}
const jsonPath = `${config.runDir}/data/r04e-billing-actual-comparison.json`
const mdPath = `${config.runDir}/data/r04e-billing-actual-comparison.md`
await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
const markdown = [
  '# R04E B-1 actual versus payable-seconds oracle', '',
  `- Database/run: ${result.database}/${runId}; status ${(actual.run as any).status}.`,
  `- Oracle source: ${result.oraclePath}; created before billing read: ${result.oracleWasWrittenBeforeRunRead}.`,
  `- Attendance lines expected/actual: ${expectedLines.length}/${actualAttendanceLines.length}; missing ${result.missingLineCount}; extra ${result.extraAttendanceLineCount}; duplicate keys ${duplicateKeys.length}.`,
  `- Record/class quantity mismatches: ${quantityMismatchCount}; rate mismatches: ${rateMismatchCount}; amount mismatches: ${amountMismatchCount}; price_list_item_id mismatches: ${priceListItemIdMismatchCount}; status mismatches: ${statusMismatchCount}.`,
  `- Packaged payable sum / actual attendance quantity sum: ${oracle.packagedPayableSeconds}/${totalActualAttendanceSeconds} seconds; match: ${quantitySumMatches}.`,
  `- Expected billable line amount: ${scaled4Text(expectedBillableAmountScaled4)} JOD; actual billable line amount: ${scaled4Text(actualBillableAmountScaled4)} JOD across ${actualBillableLines.length} lines; delta: ${scaled4Text(actualBillableAmountScaled4 - expectedBillableAmountScaled4)} JOD.`,
  `- Actual held lines: ${actualHeldLines.length}, held amount ${scaled4Text(actualHeldAmountScaled4)} JOD; these amounts are excluded from the billable sum.`,
  `- Run totals: ${JSON.stringify(actual.runTotals)}.`,
  `- Oracle all-grades price_list_item_id values: ${expectedPriceListItemIds.join(', ')}.`,
  '',
  '| Employee | Hour class | Oracle hours | Actual hours | Δ seconds | Oracle rate | Actual rate | Oracle amount | Actual amount | Actual status |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---|',
  ...totals.map((group) => `| ${group.alias} (${group.employee}) | ${group.hourClass} | ${group.expectedHours.toFixed(4)} | ${group.actualHours.toFixed(4)} | ${group.deltaSeconds} | ${group.expectedRate === null ? 'no matching cell' : group.expectedRate.toFixed(4)} | ${group.actualRate === null ? 'null' : group.actualRate.toFixed(4)} | ${group.expectedAmount === null ? 'null' : group.expectedAmount.toFixed(4)} | ${group.actualAmount === null ? 'null' : group.actualAmount.toFixed(4)} | ${Object.entries(group.actualStatuses).map(([status,count]) => `${status} × ${count}`).join(', ') || 'missing'} |`),
  '',
  '| Employee / date | Hour class | Oracle qty (s) | Actual qty (s) | Oracle rate | Actual rate | Oracle amount | Actual amount | Oracle / actual price_list_item_id | Expected / actual status |',
  '|---|---|---:|---:|---:|---:|---:|---:|---|---|',
  ...comparisons.map((line) => `| ${line.alias} (${line.employee}) / ${line.date} | ${line.hourClass} | ${line.expectedQuantitySeconds} | ${line.actualQuantitySeconds ?? 'missing'} | ${line.expectedRate === null ? 'null' : Number(line.expectedRate).toFixed(4)} | ${line.actualRate === null ? 'null' : Number(line.actualRate).toFixed(4)} | ${line.expectedAmount === null ? 'null' : Number(line.expectedAmount).toFixed(4)} | ${line.actualAmount === null ? 'null' : Number(line.actualAmount).toFixed(4)} | ${line.expectedPriceListItemId ?? 'null'} / ${line.actualPriceListItemId ?? 'null'} | ${line.expectedStatus} / ${line.actualStatus} |`),
  '',
  '## Unexpected actual overtime lines',
  '',
  '| Employee / date | Record ID | Actual qty (s) | Actual rate | Actual amount | Actual price_list_item_id | Status / hold | Billable | Expected treatment | Expected regular cell ID |',
  '|---|---|---:|---:|---:|---|---|---|---|---|',
  ...extraLineComparisons.map((line) => `| ${line.alias} (${line.employee}) / ${line.date} | ${line.recordId} | ${line.actualQuantitySeconds} | ${Number(line.actualRate).toFixed(4)} | ${Number(line.actualAmount).toFixed(4)} | ${line.actualPriceListItemId} | ${line.actualStatus} / ${line.actualHoldReason} | ${line.actualBillable} | ${line.expectedTreatment} at ${Number(line.expectedRate).toFixed(4)} JOD/h | ${line.expectedPriceListItemId} |`),
  '',
  'Expected amounts apply PRD-INV-21 and §5.3.8: all overtime remains billable; only authorised overtime receives the premium. Each record/class amount is truncated to four decimals under PD-17. The per-line JSON and table also compare the A-4 all-grades price_list_item_id and status; the run totals are compared with the sum of line amounts.',
  '',
  'The JSON records all per-record quantity, rate, amount, expected/actual price_list_item_id and status comparisons, plus run totals and any unexpected lines.',
].join('\n') + '\n'
await writeFile(mdPath, markdown, { mode: 0o600 })
process.stdout.write(JSON.stringify({
  database: result.database, runId, expectedAttendanceLineCount: result.expectedAttendanceLineCount,
  actualAttendanceLineCount: result.actualAttendanceLineCount, missingLineCount: result.missingLineCount,
  extraAttendanceLineCount: result.extraAttendanceLineCount, duplicateActualLineKeys: duplicateKeys.length,
  quantityMismatchCount, rateMismatchCount, amountMismatchCount, priceListItemIdMismatchCount, statusMismatchCount,
  expectedPackagedPayableSeconds: oracle.packagedPayableSeconds,
  actualAttendanceQuantitySeconds: totalActualAttendanceSeconds, packagedQuantitySumMatches: quantitySumMatches,
  expectedBillableAmount: scaled4Text(expectedBillableAmountScaled4),
  actualBillableLineCount: actualBillableLines.length,
  actualBillableAmount: scaled4Text(actualBillableAmountScaled4),
  actualHeldLineCount: actualHeldLines.length,
  actualHeldAmount: scaled4Text(actualHeldAmountScaled4),
  billableAmountDelta: scaled4Text(actualBillableAmountScaled4 - expectedBillableAmountScaled4),
  runTotals: actual.runTotals, totals, comparisonFiles: [jsonPath, mdPath],
}) + '\n')
