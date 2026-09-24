import {
  DOMAIN_ERROR_CODES,
  DomainError,
  billingSheetListResponseSchema,
  type BillingSheetListQuery,
  type BillingSheetListResponse,
} from '@tajwal/contracts'
import { project, scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'

type PersonDbRow = { person_id: string; person_name_ar: string | null }
type CellDbRow = {
  person_id: string
  entry_date: string
  hour_class: 'regular' | 'overtime' | 'overtime_holiday'
  quantity_seconds: number
  held: boolean
}
type TotalsDbRow = {
  regular_seconds: number | string
  overtime_seconds: number | string
  overtime_holiday_seconds: number | string
  computed_seconds: number | string
  signed_seconds: number | string
  difference_seconds: number | string
}
type SignedDbRow = { signed_seconds: number | string }

const HOUR_CLASSES = ['regular', 'overtime', 'overtime_holiday'] as const
const SIGNED_SHEET_STATUSES = ['supervisor_signed', 'client_signed', 'locked'] as const

function seconds(value: number | string): number {
  const exact = BigInt(value)
  const maxSafeSeconds = BigInt(Number.MAX_SAFE_INTEGER)
  if (exact > maxSafeSeconds || exact < -maxSafeSeconds) {
    throw new Error('billing sheet: seconds total exceeds the safe integer range')
  }
  return Number(exact)
}

function sheetNotFound(contractId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: 'العقد التجاري غير موجود',
    messageEn: 'commercial contract not found',
    details: { contract_id: contractId },
  })
}

/** Read original attendance lines and full-population totals for B-5 (R-40). */
export async function readBillingSheet(
  ctx: ScopeContext,
  query: BillingSheetListQuery,
): Promise<BillingSheetListResponse> {
  const contract = scoped(
    {
      text: 'SELECT cc.id FROM commercial_contract cc WHERE cc.id = $1',
      values: [query.contract],
    },
    ctx,
    { legal_entity: 'cc.legal_entity_id' },
  )
  const contractResult = await appPool().query<{ id: string }>(contract.text, contract.values)
  if (!contractResult.rows[0]) throw sheetNotFound(query.contract)

  const lineFilters = `bl.commercial_contract_id = $1
                       AND bl.period_of_work = $2
                       AND bl.source_kind = 'attendance'
                       AND bl.status <> 'void'
                       AND bl.adjusts_billing_line_id IS NULL
                       AND bl.hour_class = ANY($3::text[])
                       AND bl.quantity_seconds IS NOT NULL`
  const lineValues = [query.contract, query.period, [...HOUR_CLASSES]]

  const people = scoped(
    {
      text: `SELECT DISTINCT bl.person_id, p.name_ar AS person_name_ar
               FROM billing_line bl
               JOIN person p
                 ON p.id = bl.person_id
                AND p.legal_entity_id = bl.legal_entity_id
              WHERE ${lineFilters}`,
      values: lineValues,
    },
    ctx,
    { legal_entity: 'bl.legal_entity_id' },
  )
  const [countResult, pageResult] = await Promise.all([
    appPool().query<{ total_row_count: number }>(
      `SELECT COUNT(*)::int AS total_row_count FROM (${people.text}) all_people`,
      people.values,
    ),
    appPool().query<PersonDbRow>(
      `SELECT page_people.person_id, page_people.person_name_ar
         FROM (${people.text}) page_people
        ORDER BY page_people.person_name_ar NULLS LAST, page_people.person_id
        LIMIT $${people.values.length + 1} OFFSET $${people.values.length + 2}`,
      [
        ...people.values,
        query.limit ?? 25,
        ((query.page ?? 1) - 1) * (query.limit ?? 25),
      ],
    ),
  ])
  const pageRows = pageResult.rows
  const personIds = pageRows.map((row) => row.person_id)

  const pageCells = personIds.length === 0
    ? null
    : scoped(
        {
          text: `SELECT cell_rows.person_id, cell_rows.entry_date, cell_rows.hour_class,
                        cell_rows.quantity_seconds, cell_rows.held
                   FROM (
                     SELECT bl.legal_entity_id, bl.person_id,
                            to_char(bl.entry_date, 'YYYY-MM-DD') AS entry_date,
                            bl.hour_class,
                            SUM(bl.quantity_seconds)::int AS quantity_seconds,
                            BOOL_OR(bl.status = 'held') AS held
                       FROM billing_line bl
                      WHERE ${lineFilters}
                        AND bl.person_id = ANY($4::text[])
                      GROUP BY bl.legal_entity_id, bl.person_id, bl.entry_date, bl.hour_class
                   ) cell_rows
                  WHERE TRUE`,
          values: [...lineValues, personIds],
        },
        ctx,
        { legal_entity: 'cell_rows.legal_entity_id' },
      )
  const cells: CellDbRow[] = pageCells === null
    ? []
    : (await appPool().query<CellDbRow>(
        `SELECT page_cells.person_id, page_cells.entry_date, page_cells.hour_class,
                page_cells.quantity_seconds, page_cells.held
           FROM (${pageCells.text}) page_cells
          ORDER BY page_cells.person_id, page_cells.entry_date, page_cells.hour_class`,
        pageCells.values,
      )).rows

  const allLines = scoped(
    {
      text: `SELECT bl.attendance_record_id, bl.quantity_seconds, bl.hour_class
               FROM billing_line bl
              WHERE ${lineFilters}`,
      values: lineValues,
    },
    ctx,
    { legal_entity: 'bl.legal_entity_id' },
  )
  const signedRecords = scoped(
    {
      text: `SELECT DISTINCT ar.id, ar.payable_seconds
               FROM attendance_record ar
               JOIN daily_sheet ds
                 ON ds.legal_entity_id = ar.legal_entity_id
                AND ds.site_id = ar.site_id
                AND ds.department_id = ar.department_id
                AND ds.sheet_date = ar.entry_date
              WHERE ds.status = ANY($3::text[])
                AND EXISTS (
                  SELECT 1
                    FROM billing_line bl
                   WHERE bl.legal_entity_id = ar.legal_entity_id
                     AND bl.attendance_record_id = ar.id
                     AND bl.commercial_contract_id = $1
                     AND bl.period_of_work = $2
                     AND bl.source_kind = 'attendance'
                     AND bl.status <> 'void'
                     AND bl.adjusts_billing_line_id IS NULL
                     AND bl.hour_class = ANY($4::text[])
                     AND bl.quantity_seconds IS NOT NULL
                )`,
      values: [query.contract, query.period, [...SIGNED_SHEET_STATUSES], [...HOUR_CLASSES]],
    },
    ctx,
    { legal_entity: 'ar.legal_entity_id' },
  )
  const [totalsResult, signedResult] = await Promise.all([
    appPool().query<Omit<TotalsDbRow, 'signed_seconds' | 'difference_seconds'>>(
      `SELECT COALESCE(SUM(quantity_seconds) FILTER (WHERE hour_class = 'regular'), 0)::bigint AS regular_seconds,
              COALESCE(SUM(quantity_seconds) FILTER (WHERE hour_class = 'overtime'), 0)::bigint AS overtime_seconds,
              COALESCE(SUM(quantity_seconds) FILTER (WHERE hour_class = 'overtime_holiday'), 0)::bigint AS overtime_holiday_seconds,
              COALESCE(SUM(quantity_seconds), 0)::bigint AS computed_seconds
         FROM (${allLines.text}) originals`,
      allLines.values,
    ),
    appPool().query<SignedDbRow>(
      `SELECT COALESCE(SUM(signed_records.payable_seconds), 0)::bigint AS signed_seconds
         FROM (${signedRecords.text}) signed_records`,
      signedRecords.values,
    ),
  ])

  const cellsByPerson = new Map<string, CellDbRow[]>()
  for (const cell of cells) {
    const current = cellsByPerson.get(cell.person_id) ?? []
    current.push(cell)
    cellsByPerson.set(cell.person_id, current)
  }

  const row = totalsResult.rows[0]
  const signed = signedResult.rows[0]
  if (!row || !signed) throw new Error('billing sheet: aggregate query returned no totals row')
  const computedSeconds = seconds(row.computed_seconds)
  const signedSeconds = seconds(signed.signed_seconds)
  return billingSheetListResponseSchema.parse({
    rows: pageRows.map((person) => {
      const projection = project('person', { id: person.person_id, name_ar: person.person_name_ar }, ctx)
      return {
        person_id: person.person_id,
        person_name_ar: typeof projection.name_ar === 'string' ? projection.name_ar : null,
        cells: (cellsByPerson.get(person.person_id) ?? []).map((cell) => ({
          entry_date: cell.entry_date,
          hour_class: cell.hour_class,
          quantity_seconds: cell.quantity_seconds,
          held: cell.held,
        })),
      }
    }),
    total_row_count: countResult.rows[0]?.total_row_count ?? 0,
    totals: {
      by_hour_class: {
        regular: seconds(row.regular_seconds),
        overtime: seconds(row.overtime_seconds),
        overtime_holiday: seconds(row.overtime_holiday_seconds),
      },
      computed_seconds: computedSeconds,
      signed_seconds: signedSeconds,
      difference_seconds: signedSeconds - computedSeconds,
    },
  })
}
