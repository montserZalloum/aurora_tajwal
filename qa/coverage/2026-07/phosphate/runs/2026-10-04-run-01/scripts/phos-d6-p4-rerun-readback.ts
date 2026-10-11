import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-4 rerun read-back refuses a non-Phosphate QA database.')

const attempt = JSON.parse(readFileSync(path.join(runDir, 'data/payroll-rerun-attempt.json'), 'utf8')) as {
  outcome: string; status: string; runId?: string; classificationOverrideApplied?: boolean
}
if (attempt.outcome !== 'started' || !/مكتمل/.test(attempt.status) || !attempt.runId || !attempt.classificationOverrideApplied) {
  throw new Error('P-4 rerun read-back needs the completed July payment run with the recorded classification override.')
}

const cohortPath = path.join(runDir, 'calc/ui-cohort.json')
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0])); employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].map do |c|
  source=employees.find{|x|x['row']==c['salary_row']||x['dowam_sheet_row']==c['salary_row']}
  raise 'missing cohort workbook row' unless source
  { alias:c['alias'], picker_name:source['name'] }
end)`
const cohort = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; picker_name: string }>
if (cohort.length !== 11 || new Set(cohort.map((row) => row.alias)).size !== 11) throw new Error('P-4 rerun read-back expected 11 distinct cohort aliases.')

function normalized(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[−–]/g, '-')
    .replace(/[٬,\s]/g, '')
    .replace(/٫/g, '.')
}

function amount4(value: string): string {
  const text = normalized(value).replace(/[^0-9.-]/g, '')
  const negative = text.startsWith('-')
  const unsigned = text.replace(/-/g, '')
  const [wholeText = '0', fractionText = ''] = unsigned.split('.')
  if (!/^\d+$/.test(wholeText) || !/^\d*$/.test(fractionText)) throw new Error('P-4 amount is not numeric.')
  const firstFour = fractionText.slice(0, 4).padEnd(4, '0')
  let scaled = BigInt(wholeText) * 10_000n + BigInt(firstFour || '0')
  if (fractionText.length > 4 && Number(fractionText[4]) >= 5) scaled += 1n
  return `${negative && scaled !== 0n ? '-' : ''}${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`
}

function scaled(value: string): bigint {
  const fixed = amount4(value)
  const negative = fixed.startsWith('-')
  const unsigned = fixed.replace('-', '')
  const [whole = '0', fraction = '0000'] = unsigned.split('.')
  const result = BigInt(whole) * 10_000n + BigInt(fraction)
  return negative ? -result : result
}

function fixed(value: bigint): string {
  const negative = value < 0n
  const unsigned = negative ? -value : value
  return `${negative && unsigned !== 0n ? '-' : ''}${unsigned / 10_000n}.${String(unsigned % 10_000n).padStart(4, '0')}`
}

function lineKind(label: string): string {
  if (label.startsWith('الأجر الأساسي')) return 'basic'
  if (label.startsWith('العمل الإضافي')) return 'overtime'
  if (label.startsWith('استحقاق يوم الراحة')) return 'rest_day_entitlement'
  if (label.startsWith('بدل العطلة الرسمية')) return 'public_holiday'
  if (label.startsWith('بدل شخصي')) return 'personal_allowance'
  if (label.startsWith('بدل إجازة') || label.startsWith('أجر إجازة')) return 'leave_pay'
  if (label.startsWith('الضمان الاجتماعي — حصة العامل')) return 'ss_employee'
  if (label.startsWith('الضمان الاجتماعي — حصة صاحب العمل')) return 'ss_employer'
  if (label.startsWith('ضريبة الدخل')) return 'income_tax'
  if (label.startsWith('قسط سلفة')) return 'advance_recovery'
  if (/^(استقطاع|خصم|حسم)/.test(label)) return 'other_deduction'
  return 'other_earning'
}

function quantitySeconds(text: string): number | null {
  if (!text.includes('ثانية')) return null
  const match = text.match(/عدد:\s*([\d٠-٩۰-۹٬,.٫]+)/)
  if (!match) return null
  const value = Number(normalized(match[1]!))
  return Number.isSafeInteger(value) ? value : null
}

const comparisonNotes: Record<string, string> = {
  E18: 'P-2 proceeded with the PD-542 classification override for July 2, 12 and 29; these three unassessed days retain the system result and are marked for Phase D comparison.',
  E20: 'C10 annual leave was approved with a 0.00% tier snapshot before A-7 correction; P-5 offers no cancellation or reversal, so the stored snapshot remains in this payslip.',
  E25: 'C11 annual leave was approved with a 0.00% tier snapshot before A-7 correction; P-5 offers no cancellation or reversal, so the stored snapshot remains in this payslip.',
  E39: 'C12 sick leave and C26 annual leave were approved with 0.00% tier snapshots before A-7 correction; P-5 offers no cancellation or reversal, so both stored snapshots remain in this payslip.',
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const issues: Array<Record<string, unknown>> = []
const employees: Array<Record<string, unknown>> = []
const lines: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-104', config)
  for (const employee of cohort) {
    try {
      const tabRead = await p4.openPayslip(page, { person: employee.picker_name, month: '2026-07' }, { config, evidence: 'none' })
      const contractTabCount = tabRead.tabs.filter((tab) => !tab.includes('السلب المجمّع للشخص')).length
      const primary = await p4.readPayslip(page, { person: employee.picker_name, month: '2026-07', slip: 'primary' }, { config, evidence: 'none' })
      const sibling = contractTabCount > 1
        ? await p4.readPayslip(page, { person: employee.picker_name, month: '2026-07', slip: 'sibling' }, { config, evidence: 'none' })
        : null
      if (primary.version !== attempt.runId || (sibling && sibling.version !== attempt.runId)) {
        issues.push({ alias: employee.alias, status: 'blocked', reason: 'current_payslip_version_did_not_match_rerun' })
        continue
      }
      const slipReads = [{ contract_slip: 'primary', result: primary }, ...(sibling ? [{ contract_slip: 'sibling', result: sibling }] : [])]
      if (contractTabCount !== slipReads.length) {
        issues.push({ alias: employee.alias, status: 'partial', reason: 'p4_shared_reader_covers_only_one_sibling_tab', visible_contract_tabs: contractTabCount })
      }
      const employeeLines = slipReads.flatMap(({ contract_slip, result }) => result.lines.map((line) => {
        const label = line.type.trim()
        const kind = lineKind(label)
        const amount = amount4(line.amount)
        const item = {
          alias: employee.alias,
          contract_slip,
          line_kind: kind,
          line_label: label,
          quantity_seconds: quantitySeconds(line.text),
          amount,
          run_id: attempt.runId!,
          version: result.version,
          ...(comparisonNotes[employee.alias] ? { comparison_note: comparisonNotes[employee.alias] } : {}),
        }
        if (kind === 'other_earning') issues.push({ alias: employee.alias, status: 'unmapped_line_kind', label })
        return item
      }))
      const grossKinds = new Set(['basic', 'overtime', 'rest_day_entitlement', 'public_holiday', 'personal_allowance', 'leave_pay', 'other_earning'])
      const deductionKinds = new Set(['ss_employee', 'income_tax', 'advance_recovery', 'other_deduction'])
      const gross = employeeLines.filter((line) => grossKinds.has(String(line.line_kind))).reduce((sum, line) => sum + scaled(String(line.amount)), 0n)
      const deductions = employeeLines.filter((line) => deductionKinds.has(String(line.line_kind))).reduce((sum, line) => sum + (scaled(String(line.amount)) < 0n ? -scaled(String(line.amount)) : scaled(String(line.amount))), 0n)
      let net: string
      try { net = amount4(primary.net) }
      catch { net = fixed(gross - deductions) }
      const aliasResult = {
        alias: employee.alias,
        run_id: attempt.runId,
        version: primary.version,
        contract_slips_read: slipReads.length,
        visible_contract_tabs: contractTabCount,
        gross: fixed(gross),
        deductions: fixed(deductions),
        net,
        line_count: employeeLines.length,
        ...(comparisonNotes[employee.alias] ? { comparison_note: comparisonNotes[employee.alias] } : {}),
        lines: employeeLines,
      }
      employees.push(aliasResult)
      lines.push(...employeeLines)
      issues.push({ alias: employee.alias, status: employeeLines.length ? 'read' : 'empty', line_count: employeeLines.length })
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error && typeof (error as { kind?: unknown }).kind === 'string'
        ? String((error as { kind: string }).kind)
        : error instanceof Error ? error.name : 'UnknownError'
      const status = error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number'
        ? Number((error as { status: number }).status)
        : undefined
      issues.push({ alias: employee.alias, status: 'blocked', reason: `${kind}${status ? `_http_${status}` : ''}` })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const result = {
  period: '2026-07',
  source: 'P-4 UI openPayslip/readPayslip actions; primary and visible sibling contract tabs; payroll_accountant U-104; line kinds normalized from rendered labels',
  run_id: attempt.runId,
  version: employees[0]?.version ?? null,
  aliasesRead: employees.map((employee) => employee.alias),
  issues,
  comparisonNotesByAlias: comparisonNotes,
  employees,
  lines,
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
const lineKinds: Record<string, number> = {}
for (const line of lines) lineKinds[String(line.line_kind)] = (lineKinds[String(line.line_kind)] ?? 0) + 1
process.stdout.write(`${JSON.stringify({ run_id: result.run_id, aliases_read: result.aliasesRead.length, line_count: lines.length, line_kinds: lineKinds, issue_count: issues.filter((issue) => issue.status !== 'read').length, aliases_missing_ss_employee: employees.filter((employee) => !(employee.lines as Array<Record<string, unknown>>).some((line) => line.line_kind === 'ss_employee')).map((employee) => employee.alias) })}\n`)
