import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-4 read-back refuses a non-Phosphate QA database.')

const attempt = JSON.parse(readFileSync(path.join(runDir, 'data/payroll-attempt.json'), 'utf8')) as {
  period: string; status: string; runId: string | null; classificationOverrideApplied: boolean
}
if (attempt.period !== '2026-07' || !/مكتمل/.test(attempt.status) || !attempt.runId || !attempt.classificationOverrideApplied) {
  throw new Error('P-4 read-back needs the completed July payment run with the recorded classification override.')
}

const cohortPath = path.join(runDir, 'calc/ui-cohort.json')
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
rows=cohort['employees'].map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  raise 'missing cohort workbook row' unless source
  { alias:c['alias'], picker_name:source['name'] }
end
puts JSON.generate(rows)`
const cohort = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; picker_name: string }>
if (cohort.length !== 11 || new Set(cohort.map((row) => row.alias)).size !== 11) throw new Error('P-4 read-back expected 11 distinct cohort aliases.')

function amount4(value: string): string {
  let text = value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[−–]/g, '-')
    .replace(/[٬,\s]/g, '')
    .replace(/٫/g, '.')
    .replace(/[^0-9.-]/g, '')
  const negative = text.startsWith('-')
  text = text.replace(/-/g, '')
  const [wholeText = '0', fractionText = ''] = text.split('.')
  if (!/^\d+$/.test(wholeText) || !/^\d*$/.test(fractionText)) throw new Error('P-4 amount is not numeric.')
  const firstFour = fractionText.slice(0, 4).padEnd(4, '0')
  let scaled = BigInt(wholeText) * 10_000n + BigInt(firstFour || '0')
  if (fractionText.length > 4 && Number(fractionText[4]) >= 5) scaled += 1n
  const sign = negative && scaled !== 0n ? '-' : ''
  return `${sign}${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`
}

const comparisonNotes: Record<string, string> = {}
for (const alias of ['E20', 'E25', 'E39']) {
  comparisonNotes[alias] = 'WORKAROUND/input carry-through: approved leave request snapshot is 0.00% (C10 annual for E20; C11 annual for E25; C12 sick and C26 annual for E39). A-7 annual/sick tiers were corrected after approval; P-5 exposes no cancel/reverse action for approved requests, so payroll reflects the stored 0% snapshots.'
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const lines: Array<{ alias: string; line_kind: string; amount: string; run_id: string; version: string; comparison_note?: string }> = []
const reads: Array<{ alias: string; status: 'read' | 'blocked' | 'empty'; line_count: number; version?: string; reason?: string }> = []
try {
  const page = await loginAs(context, 'U-104', config)
  for (const employee of cohort) {
    try {
      const result = await p4.readPayslip(page, { person: employee.picker_name, month: '2026-07' }, { config, evidence: 'none' })
      const version = result.version
      if (version !== attempt.runId) {
        reads.push({ alias: employee.alias, status: 'blocked', line_count: 0, reason: 'current_payslip_version_did_not_match_completed_payment_run' })
        continue
      }
      const safeLines = result.lines.map((line) => ({
        alias: employee.alias,
        line_kind: line.type,
        amount: amount4(line.amount),
        run_id: attempt.runId!,
        version,
        ...(comparisonNotes[employee.alias] ? { comparison_note: comparisonNotes[employee.alias] } : {}),
      }))
      if (!safeLines.length) reads.push({ alias: employee.alias, status: 'empty', line_count: 0, version })
      else reads.push({ alias: employee.alias, status: 'read', line_count: safeLines.length, version })
      lines.push(...safeLines)
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error && typeof (error as { kind?: unknown }).kind === 'string'
        ? String((error as { kind: string }).kind)
        : error instanceof Error ? error.name : 'UnknownError'
      const status = error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number'
        ? Number((error as { status: number }).status)
        : undefined
      reads.push({ alias: employee.alias, status: 'blocked', line_count: 0, reason: `${kind}${status ? `_http_${status}` : ''}` })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const result = {
  period: '2026-07',
  source: 'P-4 UI readPayslip action; payroll_accountant U-104',
  run_id: attempt.runId,
  aliasesRead: reads.filter((row) => row.status === 'read').map((row) => row.alias),
  reads,
  comparisonNotesByAlias: comparisonNotes,
  lines,
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ run_id: result.run_id, aliases_read: result.aliasesRead.length, line_count: result.lines.length, blocked: reads.filter((row) => row.status !== 'read').map(({ alias, status, reason }) => ({ alias, status, reason })) })}\n`)
