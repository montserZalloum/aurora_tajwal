import { people, sqlReadback, writeData } from './gdp-helpers.js'

const summaries: Record<string, { eligibleWorkdays: string[]; clientFinalDays: number; daysWithRecords: number }> = {}
const report: Record<string, unknown> = {}
for (const person of people) {
  const query = `
    WITH target AS (
      SELECT p.id AS person_id,ec.id AS contract_id,ec.department_id
        FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
       WHERE p.id='${person.personId}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
    ), roster AS (
      SELECT rd.date,rd.required_seconds
        FROM target t CROSS JOIN LATERAL rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd
    ), days AS (
      SELECT r.date,r.required_seconds,ds.status AS daily_sheet_status,
             COALESCE(records.record_count,0) AS record_count,
             COALESCE(records.live_count,0) AS live_count,
             COALESCE(records.positive_live_count,0) AS positive_live_count
        FROM roster r JOIN target t ON true
        LEFT JOIN daily_sheet ds ON ds.department_id=t.department_id AND ds.sheet_date=r.date
        LEFT JOIN LATERAL (
          SELECT count(*) AS record_count,
                 count(*) FILTER (WHERE ar.voided_by_reattribution IS NULL) AS live_count,
                 count(*) FILTER (WHERE ar.voided_by_reattribution IS NULL AND ar.payable_seconds>0) AS positive_live_count
            FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.employment_contract_id=t.contract_id AND ar.entry_date=r.date
        ) records ON true
    )
    SELECT json_build_object('alias','${person.alias}','days',json_agg(json_build_object(
      'date',date::text,'requiredSeconds',required_seconds,'dailySheetStatus',daily_sheet_status,
      'recordCount',record_count,'liveCount',live_count,'positiveLiveCount',positive_live_count
    ) ORDER BY date))::text FROM days
  `
  const value = sqlReadback(`open-day-scan-${person.alias}`, query).result
  const parsed = JSON.parse(value) as { alias: string; days: Array<{ date: string; requiredSeconds: number; dailySheetStatus: string | null; recordCount: number; liveCount: number; positiveLiveCount: number }> }
  const eligibleWorkdays = parsed.days.filter((day) => day.requiredSeconds > 0 && day.recordCount === 0
    && day.dailySheetStatus !== 'client_final' && day.dailySheetStatus !== 'closed' && day.dailySheetStatus !== 'proposed')
  summaries[person.alias] = {
    eligibleWorkdays: eligibleWorkdays.map((day) => day.date),
    clientFinalDays: parsed.days.filter((day) => day.dailySheetStatus === 'client_final').length,
    daysWithRecords: parsed.days.filter((day) => day.recordCount > 0).length,
  }
  report[person.alias] = {
    eligibleWorkdays: eligibleWorkdays.map((day) => day.date),
    payProfile: sqlReadback(`pay-profile-${person.alias}`, `
      WITH target AS (
        SELECT p.id AS person_id,ec.id AS contract_id,ec.legal_entity_id,ec.pay_rate,ec.pay_rate_kind,ec.attendance_type
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
         WHERE p.id='${person.personId}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
      )
      SELECT json_build_object('alias','${person.alias}','payRate',(SELECT pay_rate::text FROM target),
        'payRateKind',(SELECT pay_rate_kind FROM target),'attendanceType',(SELECT attendance_type FROM target),
        'roster',(SELECT COALESCE(json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date),'[]'::json)
                    FROM target t CROSS JOIN LATERAL rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd),
        'leaveBalances',(SELECT COALESCE(json_agg(json_build_object('kind',lt.kind,'asOf',lb.as_of::text,
                          'opening',lb.opening_days::text,'accrued',lb.accrued::text,'taken',lb.taken::text,
                          'adjusted',lb.adjusted::text,'available',lb.available::text) ORDER BY lt.kind,lb.as_of),'[]'::json)
                          FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id JOIN target t ON t.person_id=lb.person_id
                         WHERE lb.as_of<=DATE '2026-05-31'),
        'requests',(SELECT COALESCE(json_agg(json_build_object('kind',lt.kind,'from',lr.from_date::text,'to',lr.to_date::text,
                          'status',lr.status) ORDER BY lr.from_date),'[]'::json)
                      FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id JOIN target t ON t.person_id=lr.person_id
                     WHERE lr.from_date<=DATE '2026-05-31' AND lr.to_date>=DATE '2026-05-01'))::text
    `).result,
    blockedDays: parsed.days.filter((day) => day.requiredSeconds > 0 && (day.dailySheetStatus === 'client_final' || day.recordCount > 0))
      .map((day) => ({ date: day.date, dailySheetStatus: day.dailySheetStatus, recordCount: day.recordCount,
        liveCount: day.liveCount, positiveLiveCount: day.positiveLiveCount })),
  }
}
writeData('golden-open-day-scan', report)
process.stdout.write(`${JSON.stringify(summaries)}\n`)
