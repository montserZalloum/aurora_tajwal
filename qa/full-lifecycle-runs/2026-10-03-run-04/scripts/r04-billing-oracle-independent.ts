import { writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Billing oracle refuses a non-R04b database.')

const sourceSql = `SELECT json_build_object(
  'database',current_database(),
  'commercialContract',(SELECT json_build_object('id',cc.id,'code',cc.code,'clientCode',cl.code,'validFrom',cc.valid_from,'validTo',cc.valid_to,'priceListId',cc.price_list_id)
    FROM commercial_contract cc JOIN client cl ON cl.id=cc.client_id WHERE cc.code='CNT-2025-204' AND cl.code='CL-02' AND cc.valid_from=DATE '2026-07-01'),
  'workPackage',(SELECT json_build_object('id',wp.id,'name',wp.name,'validFrom',wp.valid_from,'validTo',wp.valid_to,'commercialContractId',wp.commercial_contract_id)
    FROM work_package wp WHERE wp.name='QA Phosphate July Work Package R04B' LIMIT 1),
  'priceListCells',(SELECT COALESCE(json_agg(json_build_object('id',pli.id,'title',jt.code,'grade',g.code,'personId',pli.person_id,'hourClass',pli.hour_class,'uom',pli.uom,'rate',pli.unit_rate::text) ORDER BY jt.code,g.code,pli.hour_class),'[]'::json)
    FROM price_list pl JOIN price_list_item pli ON pli.price_list_id=pl.id AND pli.archived_at IS NULL
    JOIN job_title jt ON jt.id=pli.billing_title_id JOIN grade g ON g.id=pli.grade_id
    WHERE pl.code='QA-PHX-R04-PL-01' AND pl.status='active'),
  'rows',(SELECT COALESCE(json_agg(json_build_object(
      'employee',p.master_job_number,'alias',p.name_ar,'recordId',ar.id,'date',to_char(ar.entry_date,'YYYY-MM-DD'),
      'contractId',ec.id,'contractFrom',to_char(ec.effective_from,'YYYY-MM-DD'),'contractTo',to_char(ec.effective_to,'YYYY-MM-DD'),
      'recordWorkPackageId',ar.work_package_id,'contractWorkPackageId',ec.work_package_id,'effectiveWorkPackageId',COALESCE(ar.work_package_id,ec.work_package_id),
      'workPackageName',wp.name,'commercialContractId',wp.commercial_contract_id,'priceListId',cc.price_list_id,
      'jobTitle',jt.code,'isBillingTitle',jt.is_billing_title,
      'resolvedBillingTitle',CASE WHEN ec.billing_title_id IS NOT NULL THEN bjt.code WHEN jt.is_billing_title THEN jt.code ELSE NULL END,
      'grade',g.code,
      'approved',ai.state='completed' AND ai.approved_fingerprint IS NOT NULL,
      'approvalState',ai.state,
      'effectiveSegmentSeconds',(SELECT COALESCE(sum(pp.duration_seconds),0)::int FROM punch_pair pp
        WHERE pp.person_id=ar.person_id AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
          AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL),
      'segments',(SELECT COALESCE(json_agg(json_build_object('inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'seconds',pp.duration_seconds,'origin',pp.origin) ORDER BY pp.in_at),'[]'::json)
        FROM punch_pair pp WHERE pp.person_id=ar.person_id AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
          AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL),
      'dayClassification',CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object('id',dc.id,'actualSeconds',dc.actual_seconds,
        'classificationSource',dc.classification_source,'rosterDayKind',dc.roster_day_kind,'rosterSeconds',dc.roster_seconds,
        'basicSeconds',dc.basic_seconds,'authorisedOvertimeSeconds',dc.authorised_overtime_seconds,
        'unauthorisedOvertimeSeconds',dc.unauthorised_overtime_seconds,'restDaySeconds',dc.rest_day_seconds,'holidaySeconds',dc.holiday_seconds) END,
      'billingRoster',CASE WHEN br.source IS NULL OR br.source='none' THEN NULL ELSE json_build_object('source',br.source,'dayKind',br.day_kind,'rosterSeconds',br.roster_seconds,'requiredSeconds',br.required_seconds) END
    ) ORDER BY p.master_job_number,ar.entry_date),'[]'::json)
    FROM attendance_record ar
    JOIN person p ON p.id=ar.person_id
    JOIN site s ON s.id=ar.site_id
    JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    JOIN job_title jt ON jt.id=ec.job_title_id
    LEFT JOIN job_title bjt ON bjt.id=ec.billing_title_id
    LEFT JOIN grade g ON g.id=ec.grade_id
    LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id,ec.work_package_id)
    LEFT JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id AND dc.employment_contract_id=ec.id
    LEFT JOIN daily_sheet ds ON ds.site_id=ar.site_id AND ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state='completed'
    LEFT JOIN LATERAL (SELECT d.source,d.day_kind,d.roster_seconds,d.required_seconds
      FROM rostering_day(ARRAY[ec.id]::text[],ar.entry_date,ar.entry_date,'billing') d LIMIT 1) br ON true
    WHERE s.code='QA-PHX-R04-S1' AND p.master_job_number IN ('88161','88162','88163','88164')
      AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'),
  'recognizedPublicHolidays',(SELECT COALESCE(json_agg(json_build_object('date',to_char(h.date,'YYYY-MM-DD'),'nameAr',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL,'recognized',chr.recognised,'billingTreatment',chr.billing_treatment) ORDER BY h.date),'[]'::json)
    FROM holiday h JOIN holiday_calendar hc ON hc.id=h.calendar_id
    JOIN commercial_contract cc ON cc.code='CNT-2025-204' AND cc.valid_from=DATE '2026-07-01'
    LEFT JOIN client_holiday_recognition chr ON chr.holiday_id=h.id AND chr.commercial_contract_id=cc.id
    WHERE hc.year=2026 AND hc.legal_entity_id=cc.legal_entity_id AND h.date>=DATE '2026-07-01' AND h.date<DATE '2026-08-01' AND h.archived_at IS NULL)
)::text`

const raw = readonlyQuery(sourceSql, { name: 'r04-independent-billing-oracle-source', config }).result.trim()
if (!raw) throw new Error('Independent billing oracle source returned no rows.')
const source = JSON.parse(raw) as {
  database: string
  commercialContract: Record<string, unknown> | null
  workPackage: Record<string, unknown> | null
  priceListCells: Array<{ id: string; title: string; grade: string; personId: string | null; hourClass: string; uom: string; rate: string }>
  rows: Array<{
    employee: string; alias: string; recordId: string; date: string; contractId: string
    recordWorkPackageId: string | null; contractWorkPackageId: string | null; effectiveWorkPackageId: string | null
    workPackageName: string | null; commercialContractId: string | null; priceListId: string | null
    resolvedBillingTitle: string | null; grade: string | null; approved: boolean; approvalState: string | null
    effectiveSegmentSeconds: number
    segments: Array<{ inAt: string; outAt: string; seconds: number; origin: string }>
    dayClassification: null | { id: string; actualSeconds: number; classificationSource: string; rosterDayKind: string; rosterSeconds: number | null; basicSeconds: number; authorisedOvertimeSeconds: number; unauthorisedOvertimeSeconds: number; restDaySeconds: number; holidaySeconds: number }
    billingRoster: null | { source: string; dayKind: string; rosterSeconds: number; requiredSeconds: number }
  }>
  recognizedPublicHolidays: Array<Record<string, unknown>>
}
if (source.database !== config.expectedDb || !source.commercialContract || !source.workPackage || source.rows.length === 0) {
  throw new Error(`Independent billing oracle source has an incomplete R04b setup: ${raw}`)
}

const round = (value: number, digits = 6) => Number(value.toFixed(digits))
const dailyLines: Array<Record<string, unknown>> = []
const groupMap = new Map<string, { employee: string; alias: string; hourClass: string; approvedSegmentSeconds: number; rateCell: Record<string, unknown> | null; rate: number | null; amount: number | null; inScope: boolean; missingRateReason: string | null; recordCount: number }>()
for (const row of source.rows) {
  const classification = row.dayClassification
  if (!row.approved || !classification) throw new Error(`Unapproved or unclassified source record ${row.employee}/${row.date}.`)
  const classificationDeltaSeconds = classification.actualSeconds - row.effectiveSegmentSeconds
  const billingRosterSeconds = row.billingRoster?.source && row.billingRoster.source !== 'none' ? row.billingRoster.rosterSeconds : null
  let buckets: { regular: number; overtime: number; overtimeHoliday: number; heldOvertime: number }
  if (classification.rosterDayKind === 'rest') {
    buckets = { regular: 0, overtime: 0, overtimeHoliday: row.effectiveSegmentSeconds, heldOvertime: 0 }
  } else if (classification.rosterDayKind === 'public_holiday') {
    buckets = { regular: 0, overtime: 0, overtimeHoliday: row.effectiveSegmentSeconds, heldOvertime: 0 }
  } else if (classification.rosterDayKind === 'work'
    && classification.holidaySeconds === 0
    && classification.restDaySeconds === 0) {
    // Normalize the class split to raw effective segments.  When a billing-face roster
    // differs, R-28 uses that threshold; otherwise the dated payroll classification's
    // basic band is the independent regular/OT boundary.  The source classification's
    // authorization split is preserved, capped to the raw effective overtime seconds.
    const regularBoundary = billingRosterSeconds !== null && classification.rosterSeconds !== billingRosterSeconds
      ? billingRosterSeconds
      : classification.rosterSeconds ?? classification.basicSeconds
    const regular = Math.min(row.effectiveSegmentSeconds, regularBoundary)
    const overtimeTotal = row.effectiveSegmentSeconds - regular
    const heldOvertime = Math.min(classification.unauthorisedOvertimeSeconds, overtimeTotal)
    buckets = { regular, overtime: overtimeTotal - heldOvertime, overtimeHoliday: 0, heldOvertime }
  } else {
    const existing = {
      regular: classification.basicSeconds,
      overtime: classification.authorisedOvertimeSeconds,
      overtimeHoliday: classification.holidaySeconds + classification.restDaySeconds,
      heldOvertime: classification.unauthorisedOvertimeSeconds,
    }
    const delta = row.effectiveSegmentSeconds - classification.actualSeconds
    if (delta >= 0) existing.regular += delta
    else {
      let remaining = -delta
      const reduce = (key: keyof typeof existing) => {
        const amount = Math.min(existing[key], remaining)
        existing[key] -= amount
        remaining -= amount
      }
      reduce('regular'); reduce('overtime'); reduce('heldOvertime'); reduce('overtimeHoliday')
      if (remaining) throw new Error(`Could not reconcile segment/classification totals for ${row.employee}/${row.date}.`)
    }
    buckets = existing
  }
  const recordBuckets = [
    { hourClass: 'regular', seconds: buckets.regular },
    { hourClass: 'overtime', seconds: buckets.overtime + buckets.heldOvertime },
    { hourClass: 'overtime_holiday', seconds: buckets.overtimeHoliday },
  ].filter(bucket => bucket.seconds > 0)
  const inScope = row.effectiveWorkPackageId === (source.workPackage as { id?: string }).id
    && row.commercialContractId === (source.commercialContract as { id?: string }).id
  for (const bucket of recordBuckets) {
    const cell = source.priceListCells.find(candidate => candidate.title === row.resolvedBillingTitle
      && candidate.grade === row.grade && candidate.hourClass === bucket.hourClass
      && candidate.uom === 'hour' && candidate.personId === null) ?? null
    const rate = cell ? Number(cell.rate) : null
    const amount = rate === null ? null : round((bucket.seconds / 3600) * rate, 2)
    const missingRateReason = cell ? null : row.grade === null
      ? `employment-contract grade is NULL; A-4 cells require ${source.priceListCells.find(candidate => candidate.title === row.resolvedBillingTitle && candidate.hourClass === bucket.hourClass)?.grade ?? 'a matching grade'}`
      : `no A-4 cell for ${row.resolvedBillingTitle}/${row.grade}/${bucket.hourClass}/hour`
    dailyLines.push({
      employee: row.employee, alias: row.alias, recordId: row.recordId, date: row.date,
      contractId: row.contractId, workPackageId: row.effectiveWorkPackageId, approved: row.approved,
      effectiveSegmentSeconds: row.effectiveSegmentSeconds, classificationActualSeconds: classification.actualSeconds,
      classificationVsSegmentDeltaSeconds: classificationDeltaSeconds, hourClass: bucket.hourClass,
      expectedQuantitySeconds: bucket.seconds, expectedQuantityHours: round(bucket.seconds / 3600),
      applicableA4Cell: cell, expectedUnitRate: rate, expectedAmount: amount,
      expectedStatus: cell ? 'priced' : 'held_no_rate', missingRateReason, inBillingScope: inScope,
    })
    const key = `${row.employee}:${bucket.hourClass}:${inScope ? 'in_scope' : 'no_package'}`
    const existing = groupMap.get(key) ?? {
      employee: row.employee, alias: row.alias, hourClass: bucket.hourClass,
      approvedSegmentSeconds: 0, rateCell: cell, rate, amount: 0, inScope,
      missingRateReason, recordCount: 0,
    }
    existing.approvedSegmentSeconds += bucket.seconds
    existing.recordCount += 1
    existing.rateCell = existing.rateCell ?? cell
    existing.rate = existing.rate ?? rate
    existing.missingRateReason = existing.missingRateReason ?? missingRateReason
    if (amount !== null) existing.amount = Number(existing.amount ?? 0) + amount
    else existing.amount = null
    groupMap.set(key, existing)
  }
}

const employeeHourClassTotals = [...groupMap.values()].map(group => ({
  ...group,
  approvedSegmentHours: round(group.approvedSegmentSeconds / 3600),
  expectedAmount: group.amount === null ? null : round(group.amount, 2),
})).sort((a, b) => a.employee.localeCompare(b.employee) || a.hourClass.localeCompare(b.hourClass) || Number(b.inScope) - Number(a.inScope))
const noPackageTotals = employeeHourClassTotals.filter(group => !group.inScope)
const result = {
  database: source.database,
  createdBeforeSuccessfulBillingRunRead: true,
  oracleBasis: 'approved effective punch_pair segment durations; day_classification regular/authorized/held/holiday/rest partition; independent R-28 billing-roster split when a dated billing roster differs; active A-4 price-list cells only',
  rules: {
    quantity: 'effective approved segment seconds grouped by employee and hour class; hours = seconds / 3600',
    amount: 'quantity hours × applicable active A-4 hour cell rate; no amount when the cell key does not match',
    priceCellKey: ['billing title', 'grade', 'hour class', 'person_id=NULL', 'uom=hour'],
    noRate: 'held no_rate is expected when no A-4 cell matches the resolved title/grade/hour-class key',
    segmentRounding: 'class quantities are normalized to effective-segment seconds; payable/day-classification rounding deltas are recorded separately and do not change the approved segment quantity',
  },
  setup: { commercialContract: source.commercialContract, workPackage: source.workPackage, priceListCells: source.priceListCells },
  sourceRecordCount: source.rows.length,
  classificationVsSegmentDifferences: source.rows.filter(row => row.dayClassification && row.dayClassification.actualSeconds !== row.effectiveSegmentSeconds).map(row => ({ employee: row.employee, date: row.date, recordId: row.recordId, effectiveSegmentSeconds: row.effectiveSegmentSeconds, dayClassificationActualSeconds: row.dayClassification?.actualSeconds, deltaSeconds: (row.dayClassification?.actualSeconds ?? 0) - row.effectiveSegmentSeconds })),
  approvedSourceRecords: source.rows.map(row => ({
    employee: row.employee, alias: row.alias, date: row.date, recordId: row.recordId, contractId: row.contractId,
    approved: row.approved, approvalState: row.approvalState,
    effectiveWorkPackageId: row.effectiveWorkPackageId, workPackageName: row.workPackageName,
    resolvedBillingTitle: row.resolvedBillingTitle, grade: row.grade,
    effectiveSegmentSeconds: row.effectiveSegmentSeconds, segments: row.segments,
    dayClassification: row.dayClassification, billingRoster: row.billingRoster,
  })),
  expectedAttendanceLinesByRecordAndHourClass: dailyLines,
  expectedAttendanceTotalsByEmployeeAndHourClass: employeeHourClassTotals,
  recordsWithoutJulyWorkPackage: source.rows.filter(row => row.effectiveWorkPackageId !== (source.workPackage as { id?: string }).id).map(row => ({ employee: row.employee, date: row.date, recordId: row.recordId, contractId: row.contractId, effectiveWorkPackageId: row.effectiveWorkPackageId, effectiveSegmentSeconds: row.effectiveSegmentSeconds })),
  recognizedPublicHolidays: source.recognizedPublicHolidays,
  holidayLineOracle: source.recognizedPublicHolidays.length ? 'Inspect recognized/confirmed July dates and the resolved day-state before expected unworked-holiday lines; no successful B-1 run has been read.' : 'No July 2026 holiday rows exist in the configured legal-entity calendar; no unworked-public-holiday line is expected.',
}
const jsonPath = `${config.runDir}/data/billing-oracle-independent.json`
const mdPath = `${config.runDir}/data/billing-oracle-independent.md`
await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
const markdown = [
  '# Independent B-1 billing oracle (written before successful run read)',
  '',
  `- Database: ${result.database}`,
  `- Source records: ${result.sourceRecordCount}, all approved and segment seconds checked against day classification.` ,
  `- A-4 cell(s): ${source.priceListCells.map(cell => `${cell.title} / ${cell.grade} / ${cell.hourClass} / ${cell.uom} @ ${cell.rate}`).join('; ') || 'none'}.`,
  '- Price match uses the documented full key: title + grade + hour class + person + unit.',
  '',
  '| Employee | Hour class | Approved effective hours | Matching A-4 rate | Expected amount/status | Scope |',
  '|---|---|---:|---:|---|---|',
  ...employeeHourClassTotals.map(group => `| ${group.alias} (${group.employee}) | ${group.hourClass} | ${group.approvedSegmentHours.toFixed(4)} | ${group.rate === null ? 'no matching cell' : group.rate.toFixed(4)} | ${group.expectedAmount === null ? `held no_rate — ${group.missingRateReason}` : group.expectedAmount.toFixed(2)} | ${group.inScope ? 'July package' : 'no July package'} |`),
  '',
  `- Records without the July work package: ${result.recordsWithoutJulyWorkPackage.length}.`,
  `- Public holidays: ${source.recognizedPublicHolidays.length}.`,
  `- Holiday expectation: ${result.holidayLineOracle}`,
  '',
  'This file was generated from attendance segments, completed approval fingerprints, day classifications, dated billing rosters, and A-4 price-list cells only. It did not query billing_run or billing_line.',
].join('\n') + '\n'
await writeFile(mdPath, markdown, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: result.database, sourceRecordCount: result.sourceRecordCount, employeeHourClassTotals, recordsWithoutJulyWorkPackage: result.recordsWithoutJulyWorkPackage.length, recognizedPublicHolidays: source.recognizedPublicHolidays.length, oracleFiles: [jsonPath, mdPath], actualBillingRowsRead: false }) + '\n')
