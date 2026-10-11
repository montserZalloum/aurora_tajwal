import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e2, e3, e7, r5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Phosphate person setup refuses a non-phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
rows=cohort['employees'].map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  raise "missing source row #{c['salary_row']}" unless source
  { alias:c['alias'], salary_row:c['salary_row'], name_ar:source['name'], job_title:source['job_AT'],
    contract_type:source['work_system_AU'], salary:c['salary'], pattern:c['pattern'],
    fingerprint:source['fingerprint'], channel:source['channel'], cell_exceptions:source['cell_exceptions'] || [] }
end
puts JSON.generate(rows)`
type Employee = {
  alias: string; salary_row: number; name_ar: string; job_title: string; contract_type: string
  salary: string; pattern: string; fingerprint?: unknown; channel?: string; cell_exceptions: string[]
}
const employees = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Employee[]
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const projectContext = await createContext(browser, { config, userId: 'U-140' })
const records: Array<{ alias: string; steps: Record<string, { status: string; httpStatus?: number; errorKind?: string; note?: string }> }> = []

function resultStatus(result: unknown): number | undefined {
  if (!result || typeof result !== 'object') return undefined
  const value = (result as { status?: unknown }).status
  return typeof value === 'number' ? value : undefined
}

function safeError(error: unknown): { errorKind: string; httpStatus?: number } {
  let value: unknown = error
  for (let depth = 0; depth < 5 && value instanceof Error; depth += 1) {
    const kind = 'kind' in value && typeof (value as { kind?: unknown }).kind === 'string'
      ? String((value as { kind: string }).kind)
      : value.name
    const status = 'status' in value && typeof (value as { status?: unknown }).status === 'number'
      ? Number((value as { status: number }).status)
      : undefined
    if (kind !== 'Error') return { errorKind: kind, ...(status ? { httpStatus: status } : {}) }
    value = value.cause
  }
  return { errorKind: error instanceof Error ? error.name : 'UnknownError' }
}

function recordStep(record: (typeof records)[number], step: string, result: unknown) {
  const status = resultStatus(result)
  const hasIdentity = Boolean(result && typeof result === 'object' && 'id' in result)
  record.steps[step] = { status: status !== undefined ? status >= 200 && status < 300 ? 'done' : 'refused' : hasIdentity ? 'done' : 'refused', ...(status !== undefined ? { httpStatus: status } : {}) }
}

async function attempt(record: (typeof records)[number], step: string, action: () => Promise<unknown>) {
  try {
    const result = await action()
    recordStep(record, step, result)
    return result
  } catch (error) {
    record.steps[step] = { status: 'blocked', ...safeError(error) }
    return undefined
  }
}

try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const project = await loginAs(projectContext, 'U-140', config)
  for (const employee of employees) {
    const record = { alias: employee.alias, steps: {} as Record<string, { status: string; httpStatus?: number; errorKind?: string; note?: string }> }
    records.push(record)
    let draftId: string | undefined
    let personId: string | undefined
    let jobNumber: string | undefined
    let contractId: string | undefined

    const draft = await attempt(record, 'E-7 createDraft', () => e7.createDraft(hr, {
      alias: employee.alias, nameAr: employee.name_ar, site: 'الفوسفات — الشيدية', hireDate: '2026-07-01',
    }, { config })) as { id?: string } | undefined
    draftId = draft?.id
    if (draftId) {
      await attempt(record, 'E-7 submit', () => e7.submit(hr, { draftId, alias: employee.alias, nameAr: employee.name_ar }, { config }))
      const approved = await attempt(record, 'E-7 approve', () => e7.approve(hr, { draftId }, { config })) as { json?: unknown } | undefined
      const body = approved?.json && typeof approved.json === 'object' ? approved.json as Record<string, unknown> : {}
      personId = typeof body.personId === 'string' ? body.personId : undefined
      jobNumber = typeof body.masterJobNumber === 'string' ? body.masterJobNumber : undefined
    }

    if (personId && jobNumber) {
      const created = await attempt(record, 'E-3 contract', () => e3.createContract(hr, {
        person: jobNumber!, personId, site: 'الفوسفات — الشيدية', department: 'الفوسفات',
        jobTitle: employee.job_title, attendanceType: employee.contract_type, payRate: employee.salary,
        effectiveFrom: '2026-07-01', isPrimary: true,
      }, { config })) as { json?: unknown } | undefined
      const contractBody = created?.json && typeof created.json === 'object' ? created.json as Record<string, unknown> : {}
      const contract = contractBody.contract && typeof contractBody.contract === 'object' ? contractBody.contract as Record<string, unknown> : {}
      contractId = typeof contract.id === 'string' ? contract.id : undefined

      await attempt(record, 'E-2 social security', () => e2.setSsEnrolment(hr, {
        person: jobNumber!, personId, enrolled: true, enrolledFrom: '2026-07-01', registeredWage: employee.salary,
        reason: 'تهيئة تغطية حالات تموز 2026 وفق قيمة الراتب المسجلة في المصدر.',
      }, { config }))

      if (employee.channel === 'cash') {
        await attempt(record, 'E-2 cash channel', () => e2.setDisbursement(hr, {
          person: jobNumber!, personId, channel: 'cash', validFrom: '2026-07-01',
        }, { config }))
      } else {
        record.steps['E-2 source bank channel'] = { status: 'deferred', note: 'Source identifies a bank but gives no IBAN; no bank channel or IBAN was invented.' }
      }

      const allowance = employee.cell_exceptions
        .map((item) => item.match(/بدلات شخصية BB=(\d+(?:\.\d+)?)/)?.[1])
        .find((value): value is string => Boolean(value))
      if (allowance && contractId) {
        await attempt(record, 'E-3 personal allowance', () => e3.addAllowance(hr, {
          person: jobNumber!, personId: personId!, contract: contractId!, scope: 'personal', amount: allowance,
          validFrom: '2026-07-01', reason: 'بدل شخصي BB مثبت في كشف تموز 2026.',
        }, { config }))
      }

      if (contractId) {
        await attempt(record, 'R-5 pattern assignment', () => r5.assign(project, {
          person: jobNumber!, validFrom: '2026-07-01', contract: contractId!, pattern: `${employee.pattern}-2026-07`,
        }, { config }))
      } else record.steps['R-5 pattern assignment'] = { status: 'blocked', errorKind: 'ContractMissing' }
    } else {
      record.steps['E-3 contract'] = { status: 'blocked', errorKind: 'OnboardingApprovalMissing' }
      record.steps['E-2 social security'] = { status: 'blocked', errorKind: 'OnboardingApprovalMissing' }
      record.steps['E-2 source bank channel'] = { status: employee.channel === 'cash' ? 'blocked' : 'deferred', note: 'No approved person record.' }
      record.steps['R-5 pattern assignment'] = { status: 'blocked', errorKind: 'OnboardingApprovalMissing' }
    }
    process.stdout.write(`PERSON ${employee.alias} ${JSON.stringify(record.steps)}\n`)
  }
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/person-setup.json`, `${JSON.stringify({ database: config.expectedDb, actors: { hr: 'U-133', projectManager: 'U-140' }, hireDateConvention: '2026-07-01', records }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PHOS PERSON SETUP ${records.length} aliases processed\n`)
} finally {
  await closeContext(hrContext)
  await closeContext(projectContext)
  await browser.close()
}
