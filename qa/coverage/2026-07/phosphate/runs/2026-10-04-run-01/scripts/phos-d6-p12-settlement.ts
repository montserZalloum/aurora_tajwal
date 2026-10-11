import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-12 settlement refuses a non-Phosphate QA database.')
const attempt = JSON.parse(readFileSync(`${runDir}/data/payroll-rerun-attempt.json`, 'utf8')) as { runId: string; outcome: string }
const payslips = JSON.parse(readFileSync(`${runDir}/system/payslips.json`, 'utf8')) as { aliasesRead: string[]; version: string }
if (attempt.outcome !== 'started' || payslips.version !== attempt.runId || payslips.aliasesRead.length !== 11) throw new Error('P-12 requires the complete v4 P-4 readback for all 11 aliases.')
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0])); employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].map do |c|
  source=employees.find{|x|x['row']==c['salary_row']||x['dowam_sheet_row']==c['salary_row']}
  raise 'missing source row' unless source
  {alias:c['alias'], person:source['name']}
end)`
const people = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; person: string }>
if (people.length !== 11 || new Set(people.map((row) => row.alias)).size !== 11) throw new Error('P-12 cohort alias map is incomplete.')

function findValue(root: unknown, keys: string[]): string | null {
  if (!root || typeof root !== 'object') return null
  const object = root as Record<string, unknown>
  for (const key of keys) {
    const value = object[key]
    if (typeof value === 'string' || typeof value === 'number') return String(value)
  }
  for (const value of Object.values(object)) {
    const found = findValue(value, keys)
    if (found !== null) return found
  }
  return null
}

const rows: Array<Record<string, unknown>> = []
const save = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p12-settlements.json`, `${JSON.stringify({ period: '2026-07', run_id: attempt.runId, action: 'P-12 shared settle action; payroll U-104', rows }, null, 2)}\n`, { mode: 0o600 })
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  for (const employee of people) {
    try {
      const results = await p12.settle(page, { month: '2026-07', aliases: [employee.person] }, { config, evidence: 'none' })
      const result = results[0]
      const settlement = result?.settlement
      const instruction = result?.instruction
      rows.push({
        alias: employee.alias,
        status: result?.instruction ? 'settled' : 'partial',
        settlement_status: findValue(settlement, ['status']) ?? 'unreported',
        net_payable: findValue(settlement, ['net_payable', 'netPayable']),
        instruction_status: findValue(instruction, ['status']) ?? (instruction ? 'created' : 'missing'),
        instruction_amount: findValue(instruction, ['amount']),
      })
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error && typeof (error as { kind?: unknown }).kind === 'string'
        ? String((error as { kind: string }).kind)
        : error instanceof Error ? error.name : 'UnknownError'
      const status = error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number'
        ? Number((error as { status: number }).status)
        : undefined
      const payload = error && typeof error === 'object' && 'payload' in error ? (error as { payload?: unknown }).payload : null
      rows.push({
        alias: employee.alias,
        status: 'blocked',
        reason: `${kind}${status ? `_http_${status}` : ''}`,
        error_code: findValue(payload, ['code']) ?? 'unreported',
        message_ar: findValue(payload, ['messageAr', 'message_ar']),
      })
    }
    save()
    process.stdout.write(`${employee.alias} P-12=${rows[rows.length - 1]?.status}\n`)
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
