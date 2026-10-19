// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read-only owning-role preflight. Raw employee keys stay in memory; saved output is alias-only.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.ts'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.ts'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.ts'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/sql.ts'
import { a7, e3, r5 } from '@tajwal/e2e/actions'

const buildCommit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
const employee = JSON.parse(readonlyQuery(
  `SELECT json_build_object('id', p.id, 'job', p.master_job_number)
   FROM person p WHERE EXISTS (
     SELECT 1 FROM punch_event pe WHERE pe.person_id = p.id AND pe.raw_badge = 'PHO-E20'
   ) ORDER BY p.id LIMIT 1`,
  { name: 'e20-ui-key-private', config },
).result) as { id: string; job: string }

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const contractRead = await e3.readContracts(page, {
    person: employee.job, personId: employee.id, asOf: '2026-07-01',
  }, { config })
  const assignments = await r5.readAssignments(page, { person: employee.job }, { config })
  const leaveTypes = await a7.readTypes(page, {}, { config })
  const annualType = leaveTypes.types.find(row => Object.values(row).some(value => value.includes('إجازة سنوية')))
  if (!annualType) throw new Error('A-7 did not show an annual leave type.')
  const annualTypeCode = Object.entries(annualType).find(([key, value]) =>
    /code|الكود/i.test(key) || /^[A-Z][A-Z0-9_-]*$/.test(value),
  )?.[1]
  if (!annualTypeCode) throw new Error('A-7 annual leave type row had no business code.')
  const annualTierRead = await a7.readTypeTiers(page, { typeCode: annualTypeCode }, { config })
  const normalizeDigits = (value: string) => value.replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
  const extractDate = (value: string): string | null => {
    const text = normalizeDigits(value)
    const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/)
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
    const dmy = text.match(/\b(\d{2})[/.](\d{2})[/.](20\d{2})\b/)
    return dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : null
  }
  const compactContract = (row: Record<string, string>) => {
    const cells = Object.entries(row)
    const attendanceType = cells.map(([, value]) => value).find(value => value.includes('شفتات')) ?? null
    const rateCell = cells.find(([key]) => /pay.?rate|(^|\W)rate($|\W)|ريت أجر/i.test(key))?.[1] ?? ''
    const rateMatch = normalizeDigits(rateCell).replaceAll(',', '').match(/\d+(?:\.\d+)?/)
    const rangeCell = cells.find(([key]) => /range|فترة السريان/i.test(key))?.[1] ?? ''
    const dates = [...rangeCell.matchAll(/\d{2}[/.]\d{2}[/.]20\d{2}|20\d{2}-\d{2}-\d{2}/g)]
      .map(match => extractDate(match[0]!)).filter((date): date is string => Boolean(date))
    return {
      attendanceType,
      payRate: rateMatch?.[0] ?? null,
      effectiveFrom: dates[0] ?? null,
      effectiveTo: dates[1] ?? null,
      ongoing: rangeCell.includes('مستمر'),
    }
  }
  const compactContracts = contractRead.contracts.map(compactContract)
  const expectedContractPresent = compactContracts.some(row =>
    row.attendanceType === 'شفتات' && Number(row.payRate) === 780.1 && row.effectiveFrom === '2026-07-01',
  )
  const personRows = assignments
  const assignmentText = personRows.flatMap(row => row.segments.map(segment => normalizeDigits(segment.label))).join(' ')
  const assignmentDates = [...assignmentText.matchAll(/\d{2}[/.]\d{2}[/.]20\d{2}|20\d{2}-\d{2}-\d{2}/g)]
    .map(match => extractDate(match[0]!)).filter((date): date is string => Boolean(date))
  const expectedAssignmentPresent = personRows.length === 1
    && /\bA1\b/.test(assignmentText)
    && (assignmentDates.includes('2026-07-01') || /01[/.]07[/.]2026/.test(assignmentText))
  const annualScheduleComplete = annualTierRead.tiers.length === 1
    && annualTierRead.tiers[0]?.fromDay === 1
    && annualTierRead.tiers[0]?.toDay === null
    && Number(annualTierRead.tiers[0]?.percentage) === 100
    && annualTierRead.tiers[0]?.conditionKind === 'none'
  const result = {
    build_commit: buildCommit,
    alias: 'E20',
    actor: 'U-133/HR',
    read_only: true,
    as_of: '2026-07-01',
    contract_count: compactContracts.length,
    contracts: compactContracts,
    expected_contract_present: expectedContractPresent,
    assignment_person_row_count: personRows.length,
    assignment_pattern_a1_present: /\bA1\b/.test(assignmentText),
    assignment_effective_dates: [...new Set(assignmentDates)].sort(),
    expected_assignment_present: expectedAssignmentPresent,
    annual_leave_type_code: annualTypeCode,
    annual_leave_tiers: annualTierRead.tiers,
    annual_schedule_complete: annualScheduleComplete,
  }
  const evidenceDirectory = process.env.E20_EVIDENCE_DIR
  if (!evidenceDirectory) throw new Error('Set E20_EVIDENCE_DIR to the E20 run data directory.')
  const output = path.join(evidenceDirectory, 'e20-ui-preflight.json')
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (!expectedContractPresent || !expectedAssignmentPresent) {
    throw new Error('E20 contract or roster assignment differs from the workbook expectation; stopped before any change.')
  }
} finally {
  await closeContext(context)
  await browser.close()
}
