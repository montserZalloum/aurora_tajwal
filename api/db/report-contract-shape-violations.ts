/**
 * Which employment contracts already in the table break the two rules the client
 * settled in the call of 21 Sep 2026 — reported, never corrected.
 *
 *   `pay_rate_kind` must follow `attendance_type` for the three the client ruled
 *   (شهري ⇒ monthly, يوميات ⇒ daily, شفتات ⇒ monthly — E2E-006). مقطوع is unruled and excluded.
 *
 *   `overtime_eligible` must be false on a مقطوع contract.
 *
 * The rules are enforced on WRITES (`contractShapeIssues`, applied by
 * `createContractSchema` and by `ContractService.create` / `amend`). They are NOT a
 * `CHECK` constraint and there is no back-fill migration, because both columns are read
 * downstream: `overtime_eligible` by phase-3 classification and phase-5 payroll,
 * `pay_rate_kind` by the payroll run's wage base and by end of service. Changing either
 * on a row that has already been paid re-prices a month that is closed. So this answers
 * the question that comes first — HOW MANY, WHICH, and HOW MANY HAVE BEEN PAID — and
 * the decision stays with the client.
 *
 *   pnpm -C api report:contract-shape
 *   pnpm -C api report:contract-shape -- --csv > violators.csv
 *
 * Read-only: it opens no transaction and issues nothing but SELECTs. It connects as the
 * OWNER for the same reason the migration CLI does — the app role's grants are not the
 * subject here, and a report that fails on a permission tells the operator nothing.
 */

import pg from 'pg'
import { loadEnv } from '../src/platform/env.js'
import { dbConfig } from '../src/platform/db/config.js'

/** NUMERIC and DATE stay strings, for the reasons `platform/db/pool.ts` gives. */
pg.types.setTypeParser(1700, (value) => value)
pg.types.setTypeParser(1082, (value) => value)

type Violator = {
  id: string
  person_id: string
  name_ar: string
  master_job_number: string | null
  site_name_ar: string
  attendance_type: string
  pay_rate_kind: string
  pay_rate: string
  overtime_eligible: boolean
  effective_from: string
  effective_to: string | null
  status: string
  payslip_count: string
  classified_days: string
}

const SELECT = `
  SELECT ec.id,
         ec.person_id,
         p.name_ar,
         p.master_job_number,
         s.name_ar AS site_name_ar,
         ec.attendance_type,
         ec.pay_rate_kind,
         ec.pay_rate::text AS pay_rate,
         ec.overtime_eligible,
         ec.effective_from::text AS effective_from,
         ec.effective_to::text AS effective_to,
         ec.status,
         %PAYSLIPS% AS payslip_count,
         %DAYS% AS classified_days
    FROM employment_contract ec
    JOIN person p ON p.id = ec.person_id
    JOIN site s ON s.id = ec.site_id
   WHERE %WHERE%
   ORDER BY ec.effective_from, ec.id`

/**
 * The rule as SQL. Written out rather than imported from `@tajwal/contracts` on
 * purpose: this script has to be runnable against a database whose deployed code is
 * OLDER than the rule it is measuring, which is the only situation in which its answer
 * is interesting.
 */
const RATE_KIND_WHERE = `
  ec.attendance_type IN ('شهري', 'يوميات', 'شفتات')
  AND ec.pay_rate_kind <> CASE ec.attendance_type
        WHEN 'شهري'   THEN 'monthly'
        WHEN 'يوميات' THEN 'daily'
        ELSE 'monthly'
      END`

const OVERTIME_WHERE = `ec.attendance_type = 'مقطوع' AND ec.overtime_eligible = true`

/**
 * `payslip` and `person_day_classification` arrive with phases 5 and 4. On a database
 * that has not reached them the sub-selects are a syntax error rather than an empty
 * count, so the query is DEGRADED and the report says which columns went blind.
 */
async function tableExists(pool: pg.Pool, name: string): Promise<boolean> {
  const { rows } = await pool.query<{ exists: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS exists',
    [name],
  )
  return rows[0]?.exists ?? false
}

async function violatorsOf(pool: pg.Pool, where: string, downstream: boolean): Promise<Violator[]> {
  const select = SELECT
    .replace(
      '%PAYSLIPS%',
      downstream
        ? '(SELECT count(*) FROM payslip ps WHERE ps.employment_contract_id = ec.id)'
        : `'0'`,
    )
    .replace(
      '%DAYS%',
      downstream
        ? `(SELECT count(*) FROM person_day_classification c
             WHERE ec.id = ANY(c.contributing_contract_ids))`
        : `'0'`,
    )
    .replace('%WHERE%', where)
  const { rows } = await pool.query<Violator>(select)
  return rows
}

function cellsOf(row: Violator): string[] {
  return [
    row.id,
    row.master_job_number ?? '—',
    row.name_ar,
    row.site_name_ar,
    row.attendance_type,
    row.pay_rate_kind,
    row.pay_rate,
    row.overtime_eligible ? 'yes' : 'no',
    row.effective_from,
    row.effective_to ?? 'open',
    row.status,
    row.payslip_count,
    row.classified_days,
  ]
}

const HEADER = [
  'contract', 'job no', 'name', 'site', 'type', 'unit', 'rate',
  'OT', 'from', 'to', 'status', 'payslips', 'days',
]

function table(rows: Violator[]): string {
  if (rows.length === 0) return '  (none)\n'
  const body = rows.map(cellsOf)
  const widths = HEADER.map((cell, column) =>
    Math.max(cell.length, ...body.map((line) => (line[column] ?? '').length)),
  )
  const line = (cells: string[]): string =>
    '  ' + cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  ')
  return (
    [line(HEADER), line(widths.map((width) => '-'.repeat(width))), ...body.map(line)].join('\n') +
    '\n'
  )
}

function csv(rows: Violator[], rule: string): string {
  return rows
    .map((row) =>
      [rule, row.person_id, ...cellsOf(row)]
        .map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join(','),
    )
    .join('\n')
}

/** The number that decides whether a back-fill is cheap or is a re-pricing. */
function paidCount(rows: Violator[]): number {
  return rows.filter((row) => Number(row.payslip_count) > 0).length
}

async function main(): Promise<void> {
  loadEnv()
  const asCsv = process.argv.includes('--csv')
  const pool = new pg.Pool({ connectionString: dbConfig().ownerUrl, max: 2 })
  try {
    const downstream =
      (await tableExists(pool, 'payslip')) &&
      (await tableExists(pool, 'person_day_classification'))
    const rateKind = await violatorsOf(pool, RATE_KIND_WHERE, downstream)
    const overtime = await violatorsOf(pool, OVERTIME_WHERE, downstream)

    if (asCsv) {
      process.stdout.write(`rule,person_id,${HEADER.join(',')}\n`)
      const parts = [csv(rateKind, 'pay_rate_kind'), csv(overtime, 'overtime_eligible')]
      const body = parts.filter((part) => part.length > 0).join('\n')
      if (body.length > 0) process.stdout.write(`${body}\n`)
      return
    }

    process.stdout.write('\nCONTRACT SHAPE VIOLATIONS (client ruling, 21 Sep 2026)\n')
    if (!downstream) {
      process.stdout.write(
        '\n  note: payslip / person_day_classification are not in this database, so the\n' +
          '        «payslips» and «days» columns read 0 and say nothing about cost.\n',
      )
    }

    process.stdout.write(
      `\n1. the rate unit does not follow the attendance type — ${rateKind.length} row(s), ` +
        `${paidCount(rateKind)} already on a payslip\n` +
        '   شهري ⇒ monthly · يوميات ⇒ daily · شفتات ⇒ monthly. مقطوع is unruled and excluded.\n\n',
    )
    process.stdout.write(table(rateKind))

    process.stdout.write(
      `\n2. a مقطوع contract marked eligible for overtime — ${overtime.length} row(s), ` +
        `${paidCount(overtime)} already on a payslip\n\n`,
    )
    process.stdout.write(table(overtime))

    const total = rateKind.length + overtime.length
    const paid = paidCount(rateKind) + paidCount(overtime)
    process.stdout.write(
      `\n${total} violating row(s) in all; ${paid} of them have been paid at least once.\n` +
        'Nothing here has been changed. A row that carries a payslip cannot be corrected in\n' +
        'place without re-pricing the month it was paid in; the safe correction for a LIVE\n' +
        'one is a dated amendment through E-3, which the new rule already forces into line.\n\n',
    )
  } finally {
    await pool.end()
  }
}

await main()
