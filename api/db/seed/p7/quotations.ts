import { CLIENTS, EMPLOYEES, JOB_TITLES, SITES } from '@tajwal/seed-data'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  clientId,
  commercialContractId,
  decimal,
  gradeId,
  jobTitleId,
  personId,
  priceListItemId,
  priceListId,
  userAccountId,
} from '../p1/keys.js'
import { seedId } from '../ids.js'

const COMMERCIAL_OWNER = userAccountId('U-140')
const PREPARED_AT = '2026-08-19T09:00:00.000Z'
const SENT_AT = '2026-08-20T09:00:00.000Z'
const ACCEPTED_AT = '2026-08-21T09:00:00.000Z'

type QuotedLaborLine = {
  billingTitleId: string
  gradeId: string
  personId: string | null
  unitRate: string
  note: string
}

function lineForSourceSite(siteId: string, personSpecific: boolean): QuotedLaborLine {
  const employee = EMPLOYEES.find((candidate) =>
    candidate.contracts.some((contract) => {
      if (contract.siteId !== siteId || contract.status !== 'نشط') return false
      const title = JOB_TITLES.find((row) => row.code === contract.jobCode)
      return Boolean(title?.isBillingTitle)
    }),
  )
  const contract = employee?.contracts.find((candidate) => {
    if (candidate.siteId !== siteId || candidate.status !== 'نشط') return false
    return JOB_TITLES.find((row) => row.code === candidate.jobCode)?.isBillingTitle === true
  })
  const title = contract ? JOB_TITLES.find((row) => row.code === contract.jobCode) : undefined
  if (!employee || !contract || !title) throw new Error(`seed quotation: no active billable contract at ${siteId}`)
  return {
    billingTitleId: jobTitleId(title.code),
    gradeId: gradeId(title.code, title.grade),
    personId: personSpecific ? personId(employee.jobNo) : null,
    unitRate: decimal(contract.billRate),
    note: personSpecific ? 'سعر خاص لشخص ضمن عرض مقبول' : 'سعر عمل ضمن العرض',
  }
}

async function insertQuoteLine(tx: { query: (text: string, values?: unknown[]) => Promise<unknown> }, input: {
  id: string
  quotationId: string
  sortOrder: number
  line: QuotedLaborLine
}): Promise<void> {
  await tx.query(
    `INSERT INTO quotation_line
       (id, legal_entity_id, quotation_id, sort_order, kind, billing_title_id,
        grade_id, person_id, hour_class, uom, unit_rate, non_labor_item_ref,
        valid_range, note)
     VALUES ($1, default_legal_entity_id(), $2, $3, 'labor', $4, $5, $6,
             'regular', 'hour', $7::numeric, NULL, NULL, $8)
     ON CONFLICT (id) DO NOTHING`,
    [
      input.id,
      input.quotationId,
      input.sortOrder,
      input.line.billingTitleId,
      input.line.gradeId,
      input.line.personId,
      input.line.unitRate,
      input.line.note,
    ],
  )
}

export async function seedDraftAndSentQuotations(): Promise<void> {
  const monthlySite = SITES.find((site) => site.profile === 'شهري ثابت')
  const dailySite = SITES.find((site) => site.profile === 'يوميات' && site.client === 'CL-03')
  const monthlyClient = monthlySite ? CLIENTS.find((client) => client.id === monthlySite.client) : undefined
  const dailyClient = dailySite ? CLIENTS.find((client) => client.id === dailySite.client) : undefined
  if (!monthlySite || !monthlyClient || !dailySite || !dailyClient) {
    throw new Error('seed quotation: the monthly and daily-wage source sites must be present')
  }

  const definitions = [
    {
      key: 'draft',
      client: monthlyClient,
      status: 'draft',
      number: null,
      validFrom: '2026-08-01',
      validTo: '2026-08-31',
      preparedAt: PREPARED_AT,
      approvedBy: null,
      sentAt: null,
      line: lineForSourceSite(monthlySite.id, false),
    },
    {
      key: 'sent',
      client: dailyClient,
      status: 'sent',
      number: 'QUO-2026-9901',
      validFrom: '2026-09-01',
      validTo: dailyClient.to,
      preparedAt: PREPARED_AT,
      approvedBy: COMMERCIAL_OWNER,
      sentAt: SENT_AT,
      line: lineForSourceSite(dailySite.id, false),
    },
  ] as const

  for (const quote of definitions) {
    const quotationId = seedId('quotation', `p7:${quote.key}`)
    const contractId = commercialContractId(quote.client.contractNo)
    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO quotation
           (id, legal_entity_id, client_id, number, status, title_ar,
            valid_from, valid_to, currency, tax_rate, prepared_by, prepared_at,
            approved_by, sent_at, commercial_contract_id, notes)
         VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5,
                 $6::date, $7::date, 'JOD', 0.1600, $8, $9::timestamptz,
                 $10, $11::timestamptz, $12, $13)
         ON CONFLICT (id) DO NOTHING`,
        [
          quotationId,
          clientId(quote.client.id),
          quote.number,
          quote.status,
          quote.key === 'draft' ? 'عرض سعر — مسودة' : 'عرض سعر — مرسل للمراجعة',
          quote.validFrom,
          quote.validTo,
          COMMERCIAL_OWNER,
          quote.preparedAt,
          quote.approvedBy,
          quote.sentAt,
          contractId,
          'سجل تجريبي لمسار إعداد العرض وإرساله.',
        ],
      )
      await insertQuoteLine(tx, {
        id: seedId('quotation_line', `p7:${quote.key}:labor`),
        quotationId,
        sortOrder: 1,
        line: quote.line,
      })
    })
  }
}

export async function seedAcceptedQuotation(): Promise<void> {
  const acceptedClient = CLIENTS.find((client) => client.id === 'CL-07')
  const acceptedSite = acceptedClient ? SITES.find((site) => site.client === acceptedClient.id) : undefined
  if (!acceptedClient || !acceptedSite) throw new Error('seed quotation: accepted-offer client is missing')

  const employee = EMPLOYEES.find((candidate) =>
    candidate.contracts.some((contract) => {
      if (contract.siteId !== acceptedSite.id || contract.status !== 'نشط') return false
      return JOB_TITLES.find((row) => row.code === contract.jobCode)?.isBillingTitle === true
    }),
  )
  const contract = employee?.contracts.find((candidate) => {
    if (candidate.siteId !== acceptedSite.id || candidate.status !== 'نشط') return false
    return JOB_TITLES.find((row) => row.code === candidate.jobCode)?.isBillingTitle === true
  })
  const title = contract ? JOB_TITLES.find((row) => row.code === contract.jobCode) : undefined
  if (!employee || !contract || !title) throw new Error('seed quotation: accepted person line has no seeded worker')

  const quotationId = seedId('quotation', 'p7:accepted-person')
  const contractId = commercialContractId(acceptedClient.contractNo)
  const sourceListId = priceListId('PL-CL-07')
  const acceptedListId = seedId('price_list', 'p7:accepted-person')
  const acceptedFrom = '2026-06-01'
  const quoteLine: QuotedLaborLine = {
    billingTitleId: jobTitleId(title.code),
    gradeId: gradeId(title.code, title.grade),
    personId: personId(employee.jobNo),
    unitRate: decimal(contract.billRate),
    note: 'سعر خاص لشخص ضمن عرض مقبول',
  }

  await withTransaction(async (tx) => {
    const { rows: existingList } = await tx.query<{ id: string }>(
      'SELECT id FROM price_list WHERE id = $1',
      [acceptedListId],
    )
    if (existingList.length === 0) {
      const { rows: sourceRows } = await tx.query<{ id: string; series_id: string; name_ar: string; valid_to: string | null }>(
        `SELECT id, series_id, name_ar, valid_to::text AS valid_to
           FROM price_list
          WHERE id = $1 AND commercial_contract_id = $2
            AND status <> 'draft' AND valid_from <= $3::date
            AND (valid_to IS NULL OR $3::date < valid_to)
          FOR UPDATE`,
        [sourceListId, contractId, acceptedFrom],
      )
      const source = sourceRows[0]
      if (!source) throw new Error('seed quotation: accepted quote has no price-list version in force on its date')

      await tx.query(
        `UPDATE price_list SET valid_to = $2::date, status = 'superseded'
          WHERE id = $1 AND valid_from < $2::date`,
        [source.id, acceptedFrom],
      )
      await tx.query(
        `INSERT INTO price_list
           (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, valid_to,
            status, cloned_from_id, created_by)
         VALUES ($1, $2, default_legal_entity_id(), $3, $4, $5::date, $6::date,
                 'active', $7, 'seed')`,
        [acceptedListId, source.series_id, contractId, source.name_ar, acceptedFrom, source.valid_to, source.id],
      )

      const { rows: sourceItems } = await tx.query<{
        id: string
        billing_title_id: string
        grade_id: string
        person_id: string | null
        hour_class: string
        unit_rate: string
        uom: string
        unconfirmed: boolean
      }>(
        `SELECT id, billing_title_id, grade_id, person_id, hour_class,
                unit_rate::text AS unit_rate, uom, unconfirmed
           FROM price_list_item WHERE price_list_id = $1 AND archived_at IS NULL
          ORDER BY id`,
        [source.id],
      )
      for (const item of sourceItems) {
        await tx.query(
          `INSERT INTO price_list_item
             (id, price_list_id, billing_title_id, grade_id, person_id,
              hour_class, unit_rate, uom, unconfirmed)
           VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            priceListItemId('PL-CL-07', `p7-clone:${item.id}`),
            acceptedListId,
            item.billing_title_id,
            item.grade_id,
            item.person_id,
            item.hour_class,
            item.unit_rate,
            item.uom,
            item.unconfirmed,
          ],
        )
      }
    }

    await tx.query(
      `INSERT INTO quotation
         (id, legal_entity_id, client_id, number, status, title_ar,
          valid_from, valid_to, currency, tax_rate, prepared_by, prepared_at,
          approved_by, sent_at, accepted_at, accepted_by, accepted_by_contact,
          accepted_evidence_key, commercial_contract_id, notes)
       VALUES ($1, default_legal_entity_id(), $2, 'QUO-2026-9902', 'accepted',
               'عرض سعر — مقبول', $3::date, $4::date, 'JOD', 0.1600,
               $5, $6::timestamptz, $5, $7::timestamptz, $8::timestamptz,
               $5, 'ممثل العميل', 'seed/p7/quotation-accepted.pdf', $9,
               'عرض موقع؛ اعتماد السعر يسري من تاريخ سريانه.')
       ON CONFLICT (id) DO NOTHING`,
      [
        quotationId,
        clientId(acceptedClient.id),
        acceptedFrom,
        acceptedClient.to,
        COMMERCIAL_OWNER,
        PREPARED_AT,
        SENT_AT,
        ACCEPTED_AT,
        contractId,
      ],
    )
    await insertQuoteLine(tx, {
      id: seedId('quotation_line', 'p7:accepted-person:labor'),
      quotationId,
      sortOrder: 1,
      line: quoteLine,
    })
    await tx.query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, person_id,
          hour_class, unit_rate, uom, unconfirmed)
       VALUES ($1, $2, $3, $4, $5, 'regular', $6::numeric, 'hour', false)
       ON CONFLICT (id) DO NOTHING`,
      [
        priceListItemId('PL-CL-07', `p7-person:${quotationId}`),
        acceptedListId,
        quoteLine.billingTitleId,
        quoteLine.gradeId,
        quoteLine.personId,
        quoteLine.unitRate,
      ],
    )
    await tx.query(
      `UPDATE commercial_contract SET price_list_id = $2, quotation_id = $3
        WHERE id = $1 AND client_id = $4`,
      [contractId, acceptedListId, quotationId, clientId(acceptedClient.id)],
    )
  })
}
