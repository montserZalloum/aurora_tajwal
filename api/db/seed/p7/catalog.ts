import { CLIENTS, NON_LABOR } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import {
  commercialContractId,
  decimal,
  gradeId,
  jobTitleId,
  nonLaborKindId,
  priceListId,
  priceListItemId,
} from '../p1/keys.js'
import { seedId } from '../ids.js'

const NON_LABOR_KIND_CODE: Record<string, string> = {
  مواد: 'MATERIAL',
  'عدد وأدوات': 'TOOLS',
  آليات: 'EQUIPMENT',
  سقالات: 'SCAFFOLDING',
  حراريات: 'REFRACTORY',
}

export async function seedNonLaborCatalogue(): Promise<void> {
  const pool = appPool()
  for (const [nameAr, code] of Object.entries(NON_LABOR_KIND_CODE)) {
    await pool.query(
      `INSERT INTO non_labor_kind (id, code, name_ar)
       VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [nonLaborKindId(code), code, nameAr],
    )
  }

  const clientBySourceId = new Map(CLIENTS.map((client) => [client.id, client]))
  for (const item of NON_LABOR) {
    const client = clientBySourceId.get(item.clientId)
    const kindCode = NON_LABOR_KIND_CODE[item.kind]
    if (!client) throw new Error(`seed-data NON_LABOR: unknown client ${item.clientId}`)
    if (!kindCode) throw new Error(`seed-data NON_LABOR: unmapped kind ${item.kind}`)
    const itemId = seedId('non_labor_item', `${item.clientId}:${item.code}`)
    const existingItem = await pool.query<{ series_id: string }>(
      'SELECT series_id FROM non_labor_item WHERE id = $1',
      [itemId],
    )
    // Migrations may have assigned a series id from the old catalogue key. Reuse the
    // existing version's series rather than creating a second, unreferenced seed series.
    const seriesId = existingItem.rows[0]?.series_id ?? `nlis_${itemId}`

    await pool.query(
      `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
       VALUES ($1, default_legal_entity_id(), $2)
       ON CONFLICT (id) DO NOTHING`,
      [seriesId, commercialContractId(client.contractNo)],
    )

    await pool.query(
      `INSERT INTO non_labor_item
         (id, legal_entity_id, commercial_contract_id, series_id, kind_id,
          description_ar, description_en, uom, unit_rate, cost_rate,
          valid_from, valid_to, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, NULL, $6,
               $7::numeric, NULL, $8::date, $9::date, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [
        itemId,
        commercialContractId(client.contractNo),
        seriesId,
        nonLaborKindId(kindCode),
        item.name,
        item.unit,
        decimal(item.contractPrice),
        client.from,
        client.to,
      ],
    )
  }
}

export async function seedInvoiceTemplates(): Promise<void> {
  const pool = appPool()
  const layout = {
    sections: [
      { key: 'labor', title_ar: 'العمالة' },
      { key: 'non_labor', title_ar: 'مواد وخدمات' },
    ],
    columns: ['description', 'quantity', 'uom', 'unit_rate', 'amount'],
    grouping: 'by_title_and_class',
    header_fields: ['contract_code', 'period'],
    footer_text: null,
    language: 'ar',
    number_format: '#,##0.000',
  }

  for (const client of CLIENTS) {
    const id = seedId('invoice_template', client.id)
    const existingTemplate = await pool.query<{ series_id: string }>(
      'SELECT series_id FROM invoice_template WHERE id = $1',
      [id],
    )
    // Reuse the backfilled identity on a database that already contains this seeded row.
    const seriesId = existingTemplate.rows[0]?.series_id ?? `its_${id}`
    const contractId = commercialContractId(client.contractNo)
    await pool.query(
      `INSERT INTO invoice_template_series (id, legal_entity_id, commercial_contract_id)
       VALUES ($1, default_legal_entity_id(), $2)
       ON CONFLICT (id) DO NOTHING`,
      [seriesId, contractId],
    )
    await pool.query(
      `INSERT INTO invoice_template
         (id, legal_entity_id, series_id, name_ar, commercial_contract_id,
          layout, valid_from, valid_to, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::jsonb,
               $6::date, $7::date, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [id, seriesId, client.invoiceTemplate, contractId, JSON.stringify(layout), client.from, client.to],
    )
    await pool.query(
      `UPDATE commercial_contract SET invoice_template_id = $2
        WHERE id = $1 AND invoice_template_id IS NULL`,
      [contractId, id],
    )
  }
}

export async function seedContractBillingTerms(): Promise<void> {
  await appPool().query(
    `UPDATE commercial_contract cc
        SET bills_rest_pay = EXISTS (
              SELECT 1 FROM site s
              JOIN employment_contract ec ON ec.site_id = s.id
               WHERE s.client_id = cc.client_id
                 AND ec.status = 'active'
                 AND ec.attendance_type = 'شهري'
            ),
            billing_invoice_basis = 'computed',
            tax_rate = 0.1600,
            currency = 'JOD',
            billing_terms_unconfirmed = true
      WHERE cc.legal_entity_id = default_legal_entity_id()`,
  )
}

export async function seedSvUnconfirmedRate(): Promise<void> {
  const pool = appPool()
  const svTitleId = jobTitleId('JT-SV')
  const svGradeId = gradeId('JT-SV', 'D')
  await pool.query(
    `INSERT INTO job_title (id, legal_entity_id, code, name_ar, is_billing_title, created_by)
     VALUES ($1, default_legal_entity_id(), 'JT-SV', 'عامل خدمة', true, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [svTitleId],
  )
  await pool.query(
    `INSERT INTO grade (id, job_title_id, code, name_ar, sort_order)
     VALUES ($1, $2, 'D', 'D', 1) ON CONFLICT (id) DO NOTHING`,
    [svGradeId, svTitleId],
  )

  await pool.query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
     VALUES ($1, $2, $3, $4, 'regular', 3.0000, 'hour', true)
     ON CONFLICT (id) DO NOTHING`,
    [
      priceListItemId('PL-CL-06', 'JT-SV:D:regular'),
      priceListId('PL-CL-06'),
      svTitleId,
      svGradeId,
    ],
  )
}
