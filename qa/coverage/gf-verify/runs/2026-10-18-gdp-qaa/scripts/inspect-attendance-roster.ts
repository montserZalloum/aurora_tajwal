import { personFor, sqlReadback } from './gdp-helpers.js'

const dates: Record<string, [string, string]> = {
  D01: ['2026-05-01', '2026-05-31'],
  D02: ['2026-05-01', '2026-05-31'],
  D03: ['2026-05-01', '2026-05-31'],
  D04: ['2026-05-01', '2026-05-31'],
}
const result: Record<string, unknown> = {}
for (const [alias, [from, to]] of Object.entries(dates)) {
  const person = personFor(alias)
  const query = `
    WITH target AS (
      SELECT p.id AS person_id,ec.id AS contract_id
        FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
       WHERE p.id='${person.personId}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
    ), roster AS (
      SELECT rd.date,rd.required_seconds
        FROM target t CROSS JOIN LATERAL rostering_day(ARRAY[t.contract_id]::text[],DATE '${from}',DATE '${to}','payroll') rd
    )
    SELECT json_build_object('alias','${alias}','days',COALESCE((
      SELECT json_agg(json_build_object('date',r.date::text,'requiredSeconds',r.required_seconds,
                  'payableSeconds',COALESCE(ar.payable_seconds,0),'deviceSeconds',COALESCE(ar.device_seconds,0),
                  'source',ar.source_flag) ORDER BY r.date)
        FROM roster r LEFT JOIN target t ON true
        LEFT JOIN attendance_record ar ON ar.person_id=t.person_id AND ar.employment_contract_id=t.contract_id
             AND ar.entry_date=r.date AND ar.voided_by_reattribution IS NULL
    ),'[]'::json))::text
  `
  result[alias] = sqlReadback(`fixture-${alias}-attendance-roster`, query).result
  const rows = sqlReadback(`fixture-${alias}-all-records`, `
    WITH target AS (
      SELECT p.id AS person_id,ec.id AS contract_id
        FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
       WHERE p.id='${person.personId}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
    )
    SELECT json_build_object('alias','${alias}',
      'contracts',(SELECT json_agg(json_build_object('active',ec.status='active','primary',ec.is_primary,
                    'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
                    'siteMatchesSelected',ec.site_id=(SELECT site_id FROM employment_contract WHERE id=t.contract_id),
                    'departmentMatchesSelected',ec.department_id=(SELECT department_id FROM employment_contract WHERE id=t.contract_id))
                ORDER BY ec.is_primary DESC,ec.effective_from DESC)
                 FROM employment_contract ec JOIN target t ON t.person_id=ec.person_id),
      'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'selectedContract',ar.employment_contract_id=t.contract_id,
                    'positivePayable',ar.payable_seconds>0,'payableSeconds',ar.payable_seconds,'deviceSeconds',ar.device_seconds,
                    'voidedByReattribution',ar.voided_by_reattribution IS NOT NULL,'source',ar.source_flag) ORDER BY ar.entry_date)
                    FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
                   WHERE ar.entry_date BETWEEN DATE '${from}' AND DATE '${to}'))::text
  `).result
  result[`${alias}-contract-and-record-scope`] = rows
}
process.stdout.write(`${JSON.stringify(result)}\n`)
