import { writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E oracle refuses a non-R04c database.')

const sourceSql = `SELECT json_build_object(
  'database', current_database(),
  'commercialContract', (
    SELECT json_build_object('id', cc.id, 'code', cc.code, 'clientCode', cl.code,
      'validFrom', cc.valid_from, 'validTo', cc.valid_to, 'priceListId', cc.price_list_id)
    FROM commercial_contract cc JOIN client cl ON cl.id = cc.client_id
    WHERE cc.code = 'CNT-2025-204' AND cl.code = 'CL-02' AND cc.valid_from = DATE '2026-07-01'
  ),
  'workPackage', (
    SELECT json_build_object('id', wp.id, 'name', wp.name, 'validFrom', wp.valid_from,
      'validTo', wp.valid_to, 'commercialContractId', wp.commercial_contract_id)
    FROM work_package wp WHERE wp.name = 'QA Phosphate July Work Package R04E' LIMIT 1
  ),
  'priceListCells', (
    SELECT COALESCE(json_agg(json_build_object('id', pli.id, 'title', jt.code,
      'grade', g.code, 'personId', pli.person_id, 'hourClass', pli.hour_class,
      'uom', pli.uom, 'rate', pli.unit_rate::text) ORDER BY jt.code, g.code, pli.hour_class), '[]'::json)
    FROM price_list pl
    JOIN price_list_item pli ON pli.price_list_id = pl.id AND pli.archived_at IS NULL
    JOIN job_title jt ON jt.id = pli.billing_title_id
    LEFT JOIN grade g ON g.id = pli.grade_id
    WHERE pl.code = 'QA-PHX-R04E-PL-01' AND pl.status = 'active'
  ),
  'rows', (
    SELECT COALESCE(json_agg(json_build_object(
      'employee', p.master_job_number, 'alias', p.name_ar, 'recordId', ar.id,
      'date', to_char(ar.entry_date, 'YYYY-MM-DD'), 'contractId', ec.id,
      'contractFrom', to_char(ec.effective_from, 'YYYY-MM-DD'),
      'contractTo', to_char(ec.effective_to, 'YYYY-MM-DD'),
      'recordWorkPackageId', ar.work_package_id, 'contractWorkPackageId', ec.work_package_id,
      'effectiveWorkPackageId', COALESCE(ar.work_package_id, ec.work_package_id),
      'workPackageName', wp.name, 'commercialContractId', wp.commercial_contract_id,
      'priceListId', cc.price_list_id, 'jobTitle', jt.code,
      'isBillingTitle', jt.is_billing_title,
      'resolvedBillingTitle', CASE WHEN ec.billing_title_id IS NOT NULL THEN bjt.code
        WHEN jt.is_billing_title THEN jt.code ELSE NULL END,
      'grade', g.code, 'payableSeconds', ar.payable_seconds,
      'approved', ai.state = 'completed' AND ai.approved_fingerprint IS NOT NULL,
      'approvalState', ai.state,
      'effectiveSegmentSeconds', (
        SELECT COALESCE(sum(pp.duration_seconds), 0)::int FROM punch_pair pp
        WHERE pp.person_id = ar.person_id AND pp.employment_contract_id = ar.employment_contract_id
          AND pp.entry_date = ar.entry_date AND pp.superseded_by_pair_id IS NULL
          AND pp.held_by_item_id IS NULL
      ),
      'segments', (
        SELECT COALESCE(json_agg(json_build_object(
          'inAt', to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI'),
          'outAt', to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI'),
          'seconds', pp.duration_seconds, 'origin', pp.origin) ORDER BY pp.in_at), '[]'::json)
        FROM punch_pair pp
        WHERE pp.person_id = ar.person_id AND pp.employment_contract_id = ar.employment_contract_id
          AND pp.entry_date = ar.entry_date AND pp.superseded_by_pair_id IS NULL
          AND pp.held_by_item_id IS NULL
      ),
      'dayClassification', CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object(
        'id', dc.id, 'actualSeconds', dc.actual_seconds, 'classificationSource', dc.classification_source,
        'rosterDayKind', dc.roster_day_kind, 'rosterSeconds', dc.roster_seconds,
        'basicSeconds', dc.basic_seconds, 'authorisedOvertimeSeconds', dc.authorised_overtime_seconds,
        'unauthorisedOvertimeSeconds', dc.unauthorised_overtime_seconds,
        'restDaySeconds', dc.rest_day_seconds, 'holidaySeconds', dc.holiday_seconds) END,
      'billingRoster', CASE WHEN br.source IS NULL OR br.source = 'none' THEN NULL
        ELSE json_build_object('source', br.source, 'dayKind', br.day_kind,
          'rosterSeconds', br.roster_seconds, 'requiredSeconds', br.required_seconds) END
    ) ORDER BY p.master_job_number, ar.entry_date), '[]'::json)
    FROM attendance_record ar
    JOIN person p ON p.id = ar.person_id
    JOIN site s ON s.id = ar.site_id
    JOIN employment_contract ec ON ec.id = ar.employment_contract_id
    JOIN job_title jt ON jt.id = ec.job_title_id
    LEFT JOIN job_title bjt ON bjt.id = ec.billing_title_id
    LEFT JOIN grade g ON g.id = ec.grade_id
    LEFT JOIN work_package wp ON wp.id = COALESCE(ar.work_package_id, ec.work_package_id)
    LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
    LEFT JOIN day_classification dc
      ON dc.attendance_record_id = ar.id AND dc.employment_contract_id = ec.id
    LEFT JOIN daily_sheet ds
      ON ds.site_id = ar.site_id AND ds.department_id = ar.department_id AND ds.sheet_date = ar.entry_date
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state = 'completed'
    LEFT JOIN LATERAL (
      SELECT d.source, d.day_kind, d.roster_seconds, d.required_seconds
      FROM rostering_day(ARRAY[ec.id]::text[], ar.entry_date, ar.entry_date, 'billing') d LIMIT 1
    ) br ON true
    WHERE s.code = 'QA-PHX-R04-S1' AND p.master_job_number IN ('88161', '88162', '88163', '88164')
      AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
  ),
  'recognizedPublicHolidays', (
    SELECT COALESCE(json_agg(json_build_object('date', to_char(h.date, 'YYYY-MM-DD'),
      'nameAr', h.name_ar, 'confirmed', h.confirmed_at IS NOT NULL,
      'recognized', chr.recognised, 'billingTreatment', chr.billing_treatment) ORDER BY h.date), '[]'::json)
    FROM holiday h JOIN holiday_calendar hc ON hc.id = h.calendar_id
    JOIN commercial_contract cc ON cc.code = 'CNT-2025-204' AND cc.valid_from = DATE '2026-07-01'
    LEFT JOIN client_holiday_recognition chr
      ON chr.holiday_id = h.id AND chr.commercial_contract_id = cc.id
    WHERE hc.year = 2026 AND hc.legal_entity_id = cc.legal_entity_id
      AND h.date >= DATE '2026-07-01' AND h.date < DATE '2026-08-01' AND h.archived_at IS NULL
  )
)::text`

const raw = readonlyQuery(sourceSql, { name: 'r04e-billing-oracle-source', config }).result.trim()
if (!raw) throw new Error('R04E independent billing oracle source returned no rows.')
const source = JSON.parse(raw) as {
  database: string
  commercialContract: { id: string; code: string; clientCode: string; priceListId: string } | null
  workPackage: { id: string; name: string; commercialContractId: string } | null
  priceListCells: Array<{ id: string; title: string; grade: string | null; personId: string | null; hourClass: string; uom: string; rate: string }>
  rows: Array<{
    employee: string; alias: string; recordId: string; date: string; contractId: string
    recordWorkPackageId: string | null; contractWorkPackageId: string | null; effectiveWorkPackageId: string | null
    workPackageName: string | null; commercialContractId: string | null; priceListId: string | null
    resolvedBillingTitle: string | null; grade: string | null; approved: boolean; approvalState: string | null
    payableSeconds: number; effectiveSegmentSeconds: number
    segments: Array<{ inAt: string; outAt: string; seconds: number; origin: string }>
    dayClassification: null | {
      id: string; actualSeconds: number; classificationSource: string; rosterDayKind: string
      rosterSeconds: number | null; basicSeconds: number; authorisedOvertimeSeconds: number
      unauthorisedOvertimeSeconds: number; restDaySeconds: number; holidaySeconds: number
    }
    billingRoster: null | { source: string; dayKind: string; rosterSeconds: number | null; requiredSeconds: number | null }
  }>
  recognizedPublicHolidays: Array<Record<string, unknown>>
}
if (source.database !== config.expectedDb) throw new Error('Oracle source database does not match the r04e guard.')
if (!source.commercialContract || !source.workPackage) throw new Error('Phosphate contract/package chain is incomplete.')
if (source.workPackage.commercialContractId !== source.commercialContract.id) throw new Error('The selected July work package is not linked to the Phosphate commercial contract.')

const round = (value: number, digits = 6) => Number(value.toFixed(digits))
function truncatedAmount4(seconds: number, rateText: string): { text: string; value: number } {
  const trimmed = rateText.trim()
  const negative = trimmed.startsWith('-')
  const unsigned = negative ? trimmed.slice(1) : trimmed
  const [whole = '0', fraction = ''] = unsigned.split('.')
  const rateScaled4 = BigInt(whole || '0') * 10000n + BigInt(fraction.padEnd(4, '0').slice(0, 4) || '0')
  let amountScaled4 = BigInt(seconds) * rateScaled4 / 3600n
  if (negative) amountScaled4 = -amountScaled4
  const sign = amountScaled4 < 0n ? '-' : ''
  const absolute = amountScaled4 < 0n ? -amountScaled4 : amountScaled4
  const text = `${sign}${absolute / 10000n}.${String(absolute % 10000n).padStart(4, '0')}`
  return { text, value: Number(text) }
}
type ExpectedLine = Record<string, unknown> & {
  employee: string; alias: string; recordId: string; date: string; hourClass: string
  payableSeconds: number; expectedQuantitySeconds: number; expectedQuantityHours: number
  expectedUnitRate: number | null; expectedAmount: number | null; expectedAmountExact: string | null; expectedStatus: string
  inBillingScope: boolean
}
const expectedLines: ExpectedLine[] = []
const groupMap = new Map<string, {
  employee: string; alias: string; hourClass: string; payableSeconds: number
  rate: number | null; expectedAmount: number | null; inBillingScope: boolean
  recordCount: number; statuses: Record<string, number>
}>()

for (const row of source.rows) {
  const classification = row.dayClassification
  if (!row.approved || row.approvalState !== 'completed' || !classification) {
    throw new Error(`Unapproved or unclassified record ${row.employee}/${row.date}.`)
  }
  if (classification.actualSeconds !== row.payableSeconds) {
    throw new Error(`R3 payable seconds differ from day classification for ${row.employee}/${row.date}: ${row.payableSeconds} vs ${classification.actualSeconds}.`)
  }

  // PRD-INV-21 + PRD §5.3.8: unauthorized overtime stays visible to billing,
  // but only covered hours may carry a premium; map unauthorized seconds to regular rate.
  let regular = classification.basicSeconds + classification.unauthorisedOvertimeSeconds
  let overtime = classification.authorisedOvertimeSeconds
  let overtimeHoliday = classification.holidaySeconds + classification.restDaySeconds
  const billingRosterSeconds = row.billingRoster?.source !== undefined && row.billingRoster.source !== 'none'
    ? row.billingRoster.rosterSeconds : null

  const rosterResplit = classification.classificationSource === 'roster_comparison'
    && classification.rosterDayKind === 'work'
    && classification.holidaySeconds === 0
    && classification.restDaySeconds === 0
    && billingRosterSeconds !== null
    && classification.rosterSeconds !== billingRosterSeconds
  if (rosterResplit) {
    const totalWorkedSeconds = classification.basicSeconds
      + classification.authorisedOvertimeSeconds + classification.unauthorisedOvertimeSeconds
    regular = Math.min(totalWorkedSeconds, billingRosterSeconds!)
    const overtimeTotal = Math.max(0, totalWorkedSeconds - billingRosterSeconds!)
    overtime = Math.min(classification.authorisedOvertimeSeconds, overtimeTotal)
    regular = totalWorkedSeconds - overtime
    overtimeHoliday = 0
  }

  const classSum = regular + overtime + overtimeHoliday
  if (classSum !== classification.actualSeconds) {
    throw new Error(`Class partition ${classSum} does not equal payable ${classification.actualSeconds} for ${row.employee}/${row.date}.`)
  }

  const inBillingScope = row.effectiveWorkPackageId === source.workPackage.id
    && row.commercialContractId === source.commercialContract.id
  // PD-677 resolution: exact-grade first, then the all-grades cell; ungraded contracts use all-grades.
  // Unauthorized overtime maps to the regular-rate class under PRD-INV-21 / PRD §5.3.8.
  const classes = [
    { hourClass: 'regular', seconds: regular, sourceSeconds: { basicAndUnauthorisedAtRegular: regular }, held: false },
    { hourClass: 'overtime', seconds: overtime, sourceSeconds: { authorisedPremium: overtime }, held: false },
    { hourClass: 'overtime_holiday', seconds: overtimeHoliday, sourceSeconds: { holidayAndRest: overtimeHoliday }, held: false },
  ].filter((bucket) => bucket.seconds > 0)

  for (const bucket of classes) {
    const candidates = source.priceListCells.filter((candidate) =>
      candidate.title === row.resolvedBillingTitle
      && candidate.hourClass === bucket.hourClass
      && candidate.uom === 'hour'
      && candidate.personId === null
    )
    const cell = candidates.find((candidate) => candidate.grade === row.grade)
      ?? candidates.find((candidate) => candidate.grade === null)
      ?? null
    const rate = cell ? Number(cell.rate) : null
    const amountExact = cell ? truncatedAmount4(bucket.seconds, cell.rate) : null
    const amount = amountExact?.value ?? null
    const missingRateReason = cell ? null : `no exact A-4 cell for title=${row.resolvedBillingTitle}, grade=${row.grade}, hour_class=${bucket.hourClass}, uom=hour, person_id=NULL`
    const status = cell ? 'priced' : 'held_no_rate'
    const line: ExpectedLine = {
      employee: row.employee, alias: row.alias, date: row.date, recordId: row.recordId,
      contractId: row.contractId, workPackageId: row.effectiveWorkPackageId,
      approved: row.approved, payableSeconds: row.payableSeconds,
      effectiveSegmentSeconds: row.effectiveSegmentSeconds,
      payableMinusSegmentsSeconds: row.payableSeconds - row.effectiveSegmentSeconds,
      classificationActualSeconds: classification.actualSeconds,
      classificationSource: classification.classificationSource,
      rosterDayKind: classification.rosterDayKind,
      rosterResplit, hourClass: bucket.hourClass, sourceSeconds: bucket.sourceSeconds,
      expectedQuantitySeconds: bucket.seconds,
      expectedQuantityHours: round(bucket.seconds / 3600),
      applicableA4Cell: cell, expectedUnitRate: rate, expectedAmount: amount, expectedAmountExact: amountExact?.text ?? null,
      expectedStatus: status, missingRateReason, inBillingScope,
    }
    expectedLines.push(line)
    if (!inBillingScope) continue
    const key = `${row.employee}:${bucket.hourClass}`
    const group = groupMap.get(key) ?? {
      employee: row.employee, alias: row.alias, hourClass: bucket.hourClass, payableSeconds: 0,
      rate, expectedAmount: 0, inBillingScope: true, recordCount: 0, statuses: {},
    }
    group.payableSeconds += bucket.seconds
    group.recordCount += 1
    if (rate === null) group.expectedAmount = null
    else if (group.expectedAmount !== null) group.expectedAmount += amount ?? 0
    if (group.rate !== rate) group.rate = null
    group.statuses[status] = (group.statuses[status] ?? 0) + 1
    groupMap.set(key, group)
  }
}

const totals = [...groupMap.values()].map((group) => ({
  ...group,
  payableHours: round(group.payableSeconds / 3600),
  expectedAmount: group.expectedAmount === null ? null : Number(group.expectedAmount.toFixed(4)),
})).sort((a, b) => a.employee.localeCompare(b.employee) || a.hourClass.localeCompare(b.hourClass))
const packagedRecords = source.rows.filter((row) =>
  row.effectiveWorkPackageId === source.workPackage!.id && row.commercialContractId === source.commercialContract!.id
)
const packagedPayableSeconds = packagedRecords.reduce((sum, row) => sum + row.payableSeconds, 0)
const sourceClassSeconds = expectedLines.filter((line) => line.inBillingScope).reduce((sum, line) => sum + line.expectedQuantitySeconds, 0)
if (sourceClassSeconds !== packagedPayableSeconds) {
  throw new Error(`Packaged class seconds ${sourceClassSeconds} do not sum to payable seconds ${packagedPayableSeconds}.`)
}

const result = {
  database: source.database,
  createdBeforeBillingRunRead: true,
  oracleBasis: 'PD-673 R3 payable seconds: attendance_record.payable_seconds matched to day_classification.actual_seconds after rounding, grace, and approved adjustments; class allocation uses persisted day classification plus the R-28 billing-roster split.',
  rules: {
    quantity: 'group payable classification seconds per attendance record/hour class; hours = seconds / 3600',
    amount: 'per line: truncate toward zero to 4 dp of (quantity seconds / 3600) × matched A-4 rate (api/src/money/billing/amounts.ts lineAmount); group totals sum the already-truncated lines',
    priceCellKey: ['billing title', 'exact grade, else all-grades', 'hour class', 'person_id=NULL', 'uom=hour'],
    noRate: 'No exact-grade or all-grades cell yields held/no_rate and null unit_rate/amount.',
    overtime: 'Authorized overtime alone receives the overtime premium. Unauthorized overtime remains billable at the regular rate, even after T-7 accepts it as unauthorized.',
    rounding: 'Payable seconds already reflect R3 rounding → grace → adjustments; raw segment seconds are provenance only.',
  },
  setup: { commercialContract: source.commercialContract, workPackage: source.workPackage, priceListCells: source.priceListCells },
  sourceRecordCount: source.rows.length,
  packagedRecordCount: packagedRecords.length,
  packagedPayableSeconds,
  packagedPayableHours: round(packagedPayableSeconds / 3600),
  expectedPackagedAttendanceLineCount: expectedLines.filter((line) => line.inBillingScope).length,
  expectedPackagedAttendanceLinesByRecordAndHourClass: expectedLines.filter((line) => line.inBillingScope),
  expectedPackagedTotalsByEmployeeAndHourClass: totals,
  recordsWithoutJulyWorkPackage: source.rows.filter((row) =>
    row.effectiveWorkPackageId !== source.workPackage!.id
  ).map((row) => ({
    employee: row.employee, alias: row.alias, date: row.date, recordId: row.recordId,
    contractId: row.contractId, payableSeconds: row.payableSeconds,
    effectiveWorkPackageId: row.effectiveWorkPackageId,
  })),
  recognizedPublicHolidays: source.recognizedPublicHolidays,
  holidayLineOracle: source.recognizedPublicHolidays.length
    ? 'Legal-entity calendar has July rows; inspect recognition and classification before asserting unworked allowance lines.'
    : 'No July 2026 holiday rows exist in this legal-entity calendar; no unworked-public-holiday line is expected.',
  sourceRecords: source.rows.map((row) => ({
    employee: row.employee, alias: row.alias, date: row.date, recordId: row.recordId,
    contractId: row.contractId, approved: row.approved, approvalState: row.approvalState,
    effectiveWorkPackageId: row.effectiveWorkPackageId, workPackageName: row.workPackageName,
    resolvedBillingTitle: row.resolvedBillingTitle, grade: row.grade,
    payableSeconds: row.payableSeconds, effectiveSegmentSeconds: row.effectiveSegmentSeconds,
    dayClassification: row.dayClassification, billingRoster: row.billingRoster,
  })),
}
const jsonPath = `${config.runDir}/data/r04e-billing-oracle.json`
const mdPath = `${config.runDir}/data/r04e-billing-oracle.md`
await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
const markdown = [
  '# Independent R04E B-1 payable-seconds oracle',
  '',
  '- Written before reading any billing run or billing line in r04e.',
  `- Database: ${result.database}; source attendance records: ${source.rows.length}; packaged records: ${packagedRecords.length}.`,
  `- Packaged payable: ${packagedPayableSeconds} seconds (${(packagedPayableSeconds / 3600).toFixed(4)} hours); class-allocation sum matches.`,
  `- PD-677 A-4 cells read: ${source.priceListCells.map((cell) => `${cell.title}/${cell.grade ?? 'NULL'}/${cell.hourClass}/${cell.uom} @ ${cell.rate}`).join('; ') || 'none'}.`,
  '- Contract grade resolves to NULL; PD-677 all-grades cells price the cohort.',
  '',
  '| Employee | Hour class | Approved payable hours | A-4 rate | Expected amount | Expected status |',
  '|---|---|---:|---:|---:|---|',
  ...totals.map((group) => `| ${group.alias} (${group.employee}) | ${group.hourClass} | ${group.payableHours.toFixed(4)} | ${group.rate === null ? 'no matching cell' : group.rate.toFixed(4)} | ${group.expectedAmount === null ? 'null (no_rate)' : group.expectedAmount.toFixed(4)} | ${Object.entries(group.statuses).map(([status, count]) => `${status} × ${count}`).join(', ')} |`),
  '',
  `- Records without the July package: ${result.recordsWithoutJulyWorkPackage.length}; the predecessor slice is excluded from packaged billing (${result.recordsWithoutJulyWorkPackage.map((row) => `${row.employee} ${row.date}`).join(', ') || 'none'}).`,
  `- July public-holiday calendar rows: ${source.recognizedPublicHolidays.length}; ${result.holidayLineOracle}`,
  '- Oracle quantities come from persisted payable/day-classification seconds, with raw effective punch-pair seconds retained only for audit comparison.',
  '- This script did not query billing_run or billing_line.',
].join('\n') + '\n'
await writeFile(mdPath, markdown, { mode: 0o600 })
process.stdout.write(JSON.stringify({
  database: result.database, sourceRecords: source.rows.length, packagedRecords: packagedRecords.length,
  packagedPayableSeconds, packagedPayableHours: result.packagedPayableHours,
  expectedLineCount: result.expectedPackagedAttendanceLineCount, totals,
  noPackageRecords: result.recordsWithoutJulyWorkPackage,
  publicHolidays: source.recognizedPublicHolidays.length, oracleFiles: [jsonPath, mdPath],
  actualBillingRowsRead: false,
}) + '\n')

