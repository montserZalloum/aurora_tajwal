import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { e2, e3, r5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Phosphate contract recovery refuses a non-phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
rows=cohort['employees'].select { |c| ['E18','E39'].include?(c['alias']) }.map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  { alias:c['alias'], name_ar:source['name'], job_title:source['job_AT'], contract_type:source['work_system_AU'], salary:c['salary'], pattern:c['pattern'] }
end
puts JSON.generate(rows)`
type Employee = { alias: string; name_ar: string; job_title: string; contract_type: string; salary: string; pattern: string }
const employees = JSON.parse(execFileSync('ruby', ['-e', ruby, `${runDir}/calc/ui-cohort.json`, '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'], { encoding: 'utf8' })) as Employee[]
const result = JSON.parse(readFileSync(`${runDir}/data/person-setup.json`, 'utf8')) as { records: Array<{ alias: string; steps: Record<string, { status: string; httpStatus?: number; errorKind?: string; note?: string }> }> }
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const projectContext = await createContext(browser, { config, userId: 'U-140' })

function safeError(error: unknown, personName: string) {
  let value: unknown = error
  for (let depth = 0; depth < 5 && value instanceof Error; depth += 1) {
    const kind = 'kind' in value && typeof (value as { kind?: unknown }).kind === 'string' ? String((value as { kind: string }).kind) : value.name
    if (kind !== 'Error') {
      const note = value.message.replaceAll(personName, '[PERSON]').replace(/\b[A-Z0-9-]{12,}\b/g, '[ID]').replace(/\s+/g, ' ').slice(0, 180)
      return { errorKind: kind, note }
    }
    value = value.cause
  }
  return { errorKind: error instanceof Error ? error.name : 'UnknownError', note: 'No selector details available.' }
}

try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const project = await loginAs(projectContext, 'U-140', config)
  for (const employee of employees) {
    const record = result.records.find((row) => row.alias === employee.alias)
    if (!record) continue
    let personId: string | undefined
    let jobNumber: string | undefined
    try {
      const safeName = employee.name_ar.replaceAll("'", "''")
      // Read the approved UI-created row only to supply the optional route key accepted
      // by the business action. Keep both values in memory; neither is written to the run.
      const rows = executePsql(config, `BEGIN READ ONLY;
        SELECT p.id || E'\\t' || COALESCE(p.master_job_number, '')
          FROM person p
         WHERE p.name_ar = '${safeName}' AND p.status <> 'draft'
         ORDER BY p.created_at ASC
         LIMIT 2;
        ROLLBACK;`, { applicationName: 'phos-contract-route-key' }).split(/\r?\n/).filter(Boolean)
      if (rows.length !== 1) throw new Error('Expected one approved UI-created person for this alias.')
      const [id, number] = rows[0]!.split('\t')
      if (!id || !number) throw new Error('Approved person has no UI route key.')
      personId = id
      jobNumber = number
      record.steps['E-3 route lookup'] = { status: 'done' }
    } catch {
      record.steps['E-3 route lookup'] = { status: 'blocked', errorKind: 'ApprovedPersonLookup' }
      record.steps['E-3 contract'] = { status: 'blocked', errorKind: 'ApprovedPersonLookup' }
      record.steps['E-2 social security'] = { status: 'blocked', errorKind: 'ApprovedPersonLookup' }
      record.steps['R-5 pattern assignment'] = { status: 'blocked', errorKind: 'ApprovedPersonLookup' }
      process.stdout.write(`RECOVERY ${employee.alias} ${JSON.stringify(record.steps)}\n`)
      continue
    }
    try {
      const contract = await e3.createContract(hr, {
        person: jobNumber!, personId, site: 'الفوسفات — الشيدية', department: 'الفوسفات', jobTitle: employee.job_title,
        attendanceType: employee.contract_type, payRate: employee.salary, effectiveFrom: '2026-07-01', isPrimary: true,
      }, { config })
      record.steps['E-3 contract'] = { status: contract.status >= 200 && contract.status < 300 ? 'done' : 'refused', httpStatus: contract.status }
      const body = contract.json && typeof contract.json === 'object' ? contract.json as Record<string, unknown> : {}
      const contractRow = body.contract && typeof body.contract === 'object' ? body.contract as Record<string, unknown> : {}
      const contractId = typeof contractRow.id === 'string' ? contractRow.id : undefined
      if (!contractId) throw new Error('E-3 response did not contain a contract key for the next UI action.')
      try {
        const readback = await e3.readContracts(hr, { person: employee.name_ar }, { config })
        record.steps['E-3 register readback'] = { status: readback.contracts.length ? 'done' : 'refused', note: `visibleContractRows=${readback.contracts.length}` }
      } catch (error) {
        record.steps['E-3 register readback'] = { status: 'blocked', ...safeError(error, employee.name_ar) }
      }
      try {
        const ss = await e2.setSsEnrolment(hr, {
          person: jobNumber!, personId, enrolled: true, enrolledFrom: '2026-07-01', registeredWage: employee.salary,
          reason: 'تهيئة تغطية حالات تموز 2026 وفق قيمة الراتب المسجلة في المصدر.',
        }, { config })
        record.steps['E-2 social security'] = { status: ss.status >= 200 && ss.status < 300 ? 'done' : 'refused', httpStatus: ss.status }
      } catch (error) { record.steps['E-2 social security'] = { status: 'blocked', ...safeError(error, employee.name_ar) } }
      try {
        const assignment = await r5.assign(project, { person: jobNumber!, contract: contractId, validFrom: '2026-07-01', pattern: `${employee.pattern}-2026-07` }, { config })
        record.steps['R-5 pattern assignment'] = { status: assignment.status >= 200 && assignment.status < 300 ? 'done' : 'refused', httpStatus: assignment.status }
      } catch (error) { record.steps['R-5 pattern assignment'] = { status: 'blocked', ...safeError(error, employee.name_ar) } }
    } catch (error) {
      record.steps['E-3 contract'] = { status: 'blocked', ...safeError(error, employee.name_ar) }
      record.steps['E-2 social security'] = { status: 'blocked', errorKind: 'ContractRetryRequired' }
      record.steps['R-5 pattern assignment'] = { status: 'blocked', errorKind: 'ContractMissing' }
      process.stdout.write(`RECOVERY ${employee.alias} ${JSON.stringify(record.steps)}\n`)
      continue
    }
    process.stdout.write(`RECOVERY ${employee.alias} ${JSON.stringify(record.steps)}\n`)
  }
  writeFileSync(`${runDir}/data/person-setup.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(hrContext)
  await closeContext(projectContext)
  await browser.close()
}
