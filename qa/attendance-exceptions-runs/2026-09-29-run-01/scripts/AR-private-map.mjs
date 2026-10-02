import { privateReadonly } from './AR-lib.mjs'

const aliases = ['A2', 'B2', 'C7', 'C4', 'C1', 'B4']
const aliasSql = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
)
SELECT p.alias, pe.master_job_number, p.person_id, ec.id contract_id, d.id department_id,
       d.code department_code, ec.is_primary, d.site_id, si.client_id
FROM people p JOIN person pe ON pe.id=p.person_id
LEFT JOIN employment_contract ec ON ec.person_id=p.person_id
LEFT JOIN department d ON d.id=ec.department_id
LEFT JOIN site si ON si.id=d.site_id
WHERE p.alias IN ('A2','B2','C7','C4','C1','B4')
ORDER BY p.alias, ec.effective_from`

const instructionsSql = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
)
SELECT p.alias, pi.id instruction_id, pi.channel
FROM people p JOIN settlement st ON st.person_id=p.person_id AND st.period_ref='2026-08' AND st.status<>'superseded'
JOIN payment_instruction pi ON pi.settlement_id=st.id
WHERE p.alias IN ('A2','B2','C7','C4','C1','B4')
ORDER BY p.alias`

export function loadPrivateMap() {
  const peopleRows = privateReadonly(aliasSql).trim().split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
  const instructionRows = privateReadonly(instructionsSql).trim().split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
  const people = new Map()
  for (const [alias, jn, personId, contractId, departmentId, departmentCode, isPrimary, siteId, clientId] of peopleRows) {
    const row = people.get(alias) ?? { alias, jn, personId, contracts: [], departments: new Map(), isPrimaryContractIds: [] }
    if (jn) row.jn = jn
    if (personId) row.personId = personId
    if (contractId && departmentId) {
      row.contracts.push({ contractId, departmentId, departmentCode, siteId, clientId })
      if (isPrimary === 't') row.isPrimaryContractIds.push(contractId)
      if (!row.departments.has(departmentCode)) row.departments.set(departmentCode, departmentId)
    }
    people.set(alias, row)
  }
  const instructionToAlias = new Map(instructionRows.map(([alias, instructionId, channel]) => [instructionId, { alias, channel }]))
  return { people, instructionToAlias }
}
