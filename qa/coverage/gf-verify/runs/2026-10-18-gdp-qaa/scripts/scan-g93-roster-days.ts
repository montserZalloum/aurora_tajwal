import { personFor, readSql, saveData, scopeFor } from './gdpa-helpers.js'

const aliases = ['D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09', 'D10', 'D11', 'D12', 'D13', 'D14']
const result: Record<string, unknown> = {}
for (const alias of aliases) {
  const person = personFor(alias)
  const scope = scopeFor(alias)
  const raw = readSql(`g93-roster-attendance-${alias.toLowerCase()}`, `
    WITH target AS (SELECT '${alias}'::text AS alias,'${person.personId}'::text AS person_id,
                           '${scope.contractId}'::text AS contract_id),
    roster AS (
      SELECT rd.date,rd.day_kind,rd.required_seconds
        FROM target t CROSS JOIN LATERAL rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd
    )
    SELECT json_build_object('alias','${alias}','days',COALESCE(json_agg(json_build_object(
      'date',r.date::text,'kind',r.day_kind,'rosterSeconds',r.required_seconds,
      'attendanceSeconds',ar.payable_seconds,'attendanceSource',ar.source_flag,
      'leaveKinds',COALESCE((SELECT json_agg(json_build_object('kind',lt.kind,'status',lr.status)
        ORDER BY lt.kind) FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
        WHERE lr.person_id=t.person_id AND lr.status IN ('requested','approved')
          AND r.date BETWEEN lr.from_date AND lr.to_date),'[]'::json)
    ) ORDER BY r.date),'[]'::json))::text
      FROM target t CROSS JOIN roster r
      LEFT JOIN attendance_record ar ON ar.person_id=t.person_id AND ar.employment_contract_id=t.contract_id
        AND ar.entry_date=r.date AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution;
  `)
  result[alias] = JSON.parse(raw.result.trim())
}
saveData('g93-roster-day-scan', result)
process.stdout.write(`${JSON.stringify(result)}\n`)
