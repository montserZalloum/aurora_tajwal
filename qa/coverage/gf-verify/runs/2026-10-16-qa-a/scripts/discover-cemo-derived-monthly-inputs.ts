import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'Derived monthly case discovery requires the guarded CEMO July clone.')
const peoplePath = path.join(config.runDir, '..', '..', '..', '..', '..', 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = people.find(person => person.alias === 'C02')
if (!target) throw new HarnessError('CONFIGURATION', 'Alias C02 is missing from the approved CEMO alias map.')
const query = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(), 'alias', 'C02',
    'contracts', COALESCE(json_agg(json_build_object(
      'site', site.name_ar, 'department', department.name_ar, 'jobTitle', title.name_ar,
      'attendanceType', ec.attendance_type, 'rateKind', ec.pay_rate_kind,
      'rate', ec.pay_rate::text, 'effectiveFrom', ec.effective_from::text,
      'effectiveTo', ec.effective_to::text, 'primary', ec.is_primary
    ) ORDER BY ec.effective_from, title.name_ar), '[]'::json)
  )::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  JOIN site ON site.id=ec.site_id JOIN department ON department.id=ec.department_id
  JOIN job_title title ON title.id=ec.job_title_id
  WHERE p.master_job_number='${target.jobNumber.replaceAll("'", "''")}'
`, { name: 'g60-cemo-derived-monthly-inputs', config })
const data = JSON.parse(query.result.trim()) as Record<string, unknown>
const titlesQuery = readonlyQuery(`
  SELECT COALESCE(json_agg(name_ar ORDER BY name_ar), '[]'::json)::text
    FROM job_title
   WHERE legal_entity_id=(SELECT ec.legal_entity_id FROM employment_contract ec
     JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='${target.jobNumber.replaceAll("'", "''")}' LIMIT 1)
     AND archived_at IS NULL
`, { name: 'g60-cemo-derived-monthly-job-title-options', config })
data.jobTitleOptions = JSON.parse(titlesQuery.result.trim())
const destination = path.join(config.runDir, 'data', 'g60-cemo-derived-monthly-inputs.json')
writeFileSync(destination, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(data)}\n`)
