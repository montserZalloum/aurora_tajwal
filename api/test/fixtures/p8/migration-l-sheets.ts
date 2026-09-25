/**
 * Generates the ten small synthetic Group L workbooks used by the P8 paste gates.
 * Source: spec.md §2.9 and gate.md §2's Group L row; requirements.md:609–618;
 * P8-RULINGS.md R-15/A-15. All rows and names come from deterministic seed data or
 * synthetic values; no customer workbook is present. Owed by P8-T06, with L10's
 * control-total provenance behavior owned by P8-T05.
 */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import type { OpeningBalancePasteRequest } from '@tajwal/contracts'
import { EMPLOYEES } from '@tajwal/seed-data'

export const MIGRATION_L_CASE_IDS = [
  'l01', 'l02', 'l03', 'l04', 'l05', 'l06', 'l07', 'l08', 'l09', 'l10',
] as const
export type MigrationLCaseId = (typeof MIGRATION_L_CASE_IDS)[number] | 'e09-advance'

type SheetCase = {
  id: MigrationLCaseId
  file: string
  title: string
  rows: (string | Date)[][]
  request: OpeningBalancePasteRequest
  expected: {
    computedTotals: Record<string, string>
    sheetTotals: Record<string, string>
    errorCell?: string
    nativeDateCells?: string[]
  }
}

const employeeA = EMPLOYEES[0]
const employeeB = EMPLOYEES[1]
if (!employeeA || !employeeB) throw new Error('seed-data must provide two synthetic employees for Group L')

const CASES: readonly SheetCase[] = [
  {
    id: 'l01',
    file: 'l01-headers-lie.xlsx',
    title: 'L1 · رؤوس أعمدة مضللة',
    rows: [
      ['رقم الوظيفة', 'ساعات الاجازة الرسمية'],
      [employeeA.jobNo, '8.00'],
    ],
    request: { kind: 'leave_balance', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'days', unit: 'days' } }, rows: [] },
    expected: { computedTotals: { days: '8.00' }, sheetTotals: {} },
  },
  {
    id: 'l02',
    file: 'l02-filtered-totals.xlsx',
    title: 'L2 · مجموع ورقة مخفي',
    rows: [
      ['رقم الوظيفة', 'المبلغ المحتجز'],
      [employeeA.jobNo, '10.00'],
      [employeeB.jobNo, '20.00'],
      ['المجموع الظاهر في الورقة', '42368.42'],
    ],
    request: { kind: 'withheld_unvouchered', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'amount', unit: 'JOD' } }, rows: [] },
    expected: { computedTotals: { amount: '30.00' }, sheetTotals: { amount: '42368.42' } },
  },
  {
    id: 'l03',
    file: 'l03-shifted-person-rows.xlsx',
    title: 'L3 · حقول شخص من صفين',
    rows: [
      ['رقم الوظيفة', 'اسم الموظف', 'المبلغ'],
      [employeeB.jobNo, employeeA.name, '100.00'],
    ],
    request: { kind: 'withheld_unvouchered', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'person_name', unit: 'text' }, C: { field: 'amount', unit: 'JOD' } }, rows: [] },
    expected: { computedTotals: { amount: '100.00' }, sheetTotals: {} },
  },
  {
    id: 'l04',
    file: 'l04-stale-source-block.xlsx',
    title: 'L4 · مصدر أقدم من القطع',
    rows: [
      ['رقم الوظيفة', 'المبلغ', 'رقم القسيمة', 'الأقساط الكلية', 'المرحّل قبل القطع', 'تاريخ القسيمة', 'تاريخ ورقة الضبط'],
      [employeeA.jobNo, '1000.0000', 'SYN-L04-VOUCHER', '3', '1', '2026-08-01', '2026-08-01'],
    ],
    request: { kind: 'advance_plan', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'amount', unit: 'JOD' }, C: { field: 'voucher_no', unit: 'text' }, D: { field: 'installments_total', unit: 'count' }, E: { field: 'installments_posted', unit: 'count' }, F: { field: 'voucher_date', unit: 'date' }, G: { field: 'control_sheet_date', unit: 'date' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {}, errorCell: 'G2' },
  },
  {
    id: 'l05',
    file: 'l05-off-by-one-dates.xlsx',
    title: 'L5 · تاريخ اليوم 31',
    rows: [
      ['رقم الوظيفة', '2026-05-01', 'تاريخ الأساس'],
      [employeeA.jobNo, new Date('2026-05-31T00:00:00.000Z'), new Date('2026-05-31T00:00:00.000Z')],
    ],
    request: { kind: 'hire_date', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'hire_date', unit: 'date' }, C: { field: 'as_of_date', unit: 'date' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {}, nativeDateCells: ['B2', 'C2'] },
  },
  {
    id: 'l06',
    file: 'l06-missing-source-ref.xlsx',
    title: 'L6 · صف يدوي بلا مصدر',
    rows: [
      ['رقم الوظيفة', 'المبلغ', 'مرجع المصدر'],
      [employeeA.jobNo, '25.00', ''],
    ],
    request: { kind: 'withheld_unvouchered', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'amount', unit: 'JOD' }, C: { field: 'source_ref', unit: 'text' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {}, errorCell: 'C2' },
  },
  {
    id: 'l07',
    file: 'l07-personal-rate-as-balance.xlsx',
    title: 'L7 · سعر شخصي ليس رصيداً',
    rows: [
      ['رقم الوظيفة', 'نوع البند', 'القيمة المحسوبة', 'القيمة المطبقة'],
      [employeeA.jobNo, 'سعر جمعة شخصي', '40.0000', '45.0000'],
    ],
    request: { kind: 'withheld_unvouchered', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'note', unit: 'text' }, C: { field: 'computed_value', unit: 'JOD' }, D: { field: 'applied_value', unit: 'JOD' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {} },
  },
  {
    id: 'l08',
    file: 'l08-parser-tolerance.xlsx',
    title: 'L8 · تواريخ وخلايا معطوبة',
    rows: [
      ['رقم الوظيفة', 'التاريخ', 'العملة', 'نوع العمل', 'الفئة'],
      [employeeA.jobNo, '19-4--2026', '\u00a0JOD', 'التعبئه+الشافطة', employeeA.name],
    ],
    request: { kind: 'hire_date', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'hire_date', unit: 'date' }, C: { field: 'currency', unit: 'text' }, D: { field: 'work_type', unit: 'text' }, E: { field: 'person_name', unit: 'text' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {}, errorCell: 'B2' },
  },
  {
    id: 'l09',
    file: 'l09-unit-ambiguity.xlsx',
    title: 'L9 · وحدة القيمة صريحة',
    rows: [
      ['رقم الوظيفة', 'القيمة'],
      [employeeA.jobNo, '24'],
    ],
    request: { kind: 'advance_plan', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'amount', unit: 'hours' } }, rows: [] },
    expected: { computedTotals: { amount: '24.0000' }, sheetTotals: {} },
  },
  {
    id: 'l10',
    file: 'l10-unexplained-anchors.xlsx',
    title: 'L10 · ضبط بلا مصدر',
    rows: [
      ['المفتاح', 'قيمة الضبط', ' supplied_by ', 'مستند المصدر'],
      ['advances_outstanding_total', '2850.0000', '', ''],
    ],
    request: { kind: 'advance_plan', mapping: { A: { field: 'key', unit: 'text' }, B: { field: 'control_value', unit: 'money' }, C: { field: 'supplied_by', unit: 'text' }, D: { field: 'source_document_key', unit: 'text' } }, rows: [] },
    expected: { computedTotals: {}, sheetTotals: {} },
  },
  {
    id: 'e09-advance',
    file: 'e09-advance-sheet.xlsx',
    title: 'E-9 · كشف سلف اصطناعي',
    rows: [
      ['رقم الوظيفة', 'الإجمالي', 'القسيمة', 'المُرحّل', 'المجدول', 'الوحدة', 'تاريخ القسيمة', 'اسم الموظف'],
      [employeeA.jobNo, '1000.0000', 'SYN-E09-1000', '1', '2', 'JOD', '2026-08-01', employeeA.name],
      [employeeB.jobNo, '200.0000', 'SYN-E09-0200', '0', '2', 'JOD', '19-4--2026', employeeA.name],
      ['إجمالي الورقة', '1150.0000', '', '', '', 'JOD', '', ''],
    ],
    request: { kind: 'advance_plan', mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'amount', unit: 'JOD' }, C: { field: 'voucher_no', unit: 'text' }, D: { field: 'installments_posted', unit: 'count' }, E: { field: 'installments_scheduled', unit: 'count' }, F: { field: 'amount_unit', unit: 'text' }, G: { field: 'voucher_date', unit: 'date' }, H: { field: 'person_name', unit: 'text' } }, rows: [] },
    expected: { computedTotals: { amount: '1200.0000' }, sheetTotals: { amount: '1150.0000' }, errorCell: 'G3' },
  },
]

function outputDirectory(): string {
  return join(dirname(fileURLToPath(import.meta.url)), 'migration-l-sheets')
}

/** Writes deterministic `.xlsx` fixtures; safe to run repeatedly. */
export async function writeMigrationLSheets(directory = outputDirectory()): Promise<string[]> {
  await mkdir(directory, { recursive: true })
  const written: string[] = []
  for (const sheetCase of CASES) {
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'Tajwal synthetic P8 test fixtures'
    workbook.subject = 'Synthetic Group L regression input; not customer data.'
    const worksheet = workbook.addWorksheet(sheetCase.title)
    for (const row of sheetCase.rows) worksheet.addRow(row)
    const path = join(directory, sheetCase.file)
    await workbook.xlsx.writeFile(path)
    written.push(path)
  }
  return written
}

/** Reads a generated workbook back through ExcelJS as the paste parser's cell matrix. */
export async function readMigrationLSheet(id: MigrationLCaseId): Promise<{
  request: OpeningBalancePasteRequest
  expected: SheetCase['expected']
    rows: string[][]
    dateCells: string[]
}> {
  const sheetCase = CASES.find((candidate) => candidate.id === id)
  if (!sheetCase) throw new Error(`unknown synthetic Group L case ${id}`)
  const path = join(outputDirectory(), sheetCase.file)
  // Regenerate from this source on every read so an old generated workbook cannot
  // silently replace a typed date cell with the pre-amendment text fixture.
  await writeMigrationLSheets()
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch {
    await writeMigrationLSheets()
    bytes = await readFile(path)
  }
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0])
  const worksheet = workbook.worksheets[0]
  if (!worksheet) throw new Error(`${path} contains no worksheet`)
  const rows: string[][] = []
  const dateCells: string[] = []
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = []
    for (let column = 1; column <= row.cellCount; column += 1) {
      const value = row.getCell(column).value
      if (value === null || value === undefined) values.push('')
      else if (value instanceof Date) {
        dateCells.push(`${String.fromCharCode(64 + column)}${row.number}`)
        values.push(value.toISOString().slice(0, 10))
      }
      else if (typeof value === 'object' && 'text' in value) values.push(String(value.text))
      else values.push(String(value))
    }
    rows.push(values)
  })
  return { request: { ...sheetCase.request, rows }, expected: sheetCase.expected, rows, dateCells }
}

// `tsx test/fixtures/p8/migration-l-sheets.ts` writes the checked-in synthetic sheets.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await writeMigrationLSheets()
}
