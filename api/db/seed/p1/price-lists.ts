import { CLIENTS, HOUR_CLASSES, JOB_TITLES, PRICE_LISTS, PRICE_ROWS } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import {
  SEED_ACTOR,
  commercialContractId,
  decimal,
  gradeId,
  jobTitleId,
  priceListId,
  priceListItemId,
} from './keys.js'

/**
 * Step 3 of the phase-1 seed: `price_list` and the A-4 matrix
 * (billing title × grade × hour class → rate), from `PRICE_LISTS` and `PRICE_ROWS`.
 *
 * Two mismatches between the prototype's data and this schema are resolved here, both
 * deliberately and both narrowing rather than inventing:
 *
 *   **The hour-class vocabularies are not the same vocabulary.** `HOUR_CLASSES` is the
 *   prototype's PAY palette — seven multipliers, including «إضافي ليلي» (night
 *   overtime) and «جمعة» (Friday) — while `price_list_item.hour_class` is the closed
 *   BILLING set of six (0102), which has neither. Night overtime is a multiplier on
 *   overtime and Friday is priced as rest pay, so mapping either onto its neighbour
 *   would write two rows into one cell and the second would lose to the first at
 *   random. They are skipped, and the mapping below says so per class rather than
 *   silently dropping them in a `?? continue`.
 *
 *   **A price row is only ever a BILLING title.** `PRICE_ROWS` is generated over every
 *   `JOB_TITLES` entry, two of which are `isBillingTitle: false` — أمين مستودع and
 *   محاسب موقع, roles the client is not invoiced for. `price_list_item.billing_title_id`
 *   is exactly «what the client is billed for» (FR-BIL-1), so those two are not priced.
 *
 * `PRICE_ROWS` prices ONE list, `PL-CL-01`. The other six lists are seeded empty and
 * that is the corpus's own shape: Cementra is the client whose rate card the forensic
 * work reconstructed. An empty list is not a defect the seed should paper over — phase
 * 7 reports an unpriced bucket as a billing gap rather than pricing it at zero, and
 * seeding invented rates would hide exactly that behaviour behind plausible numbers.
 */

/** `HOUR_CLASSES[].label` → `price_list_item.hour_class`; `null` = no billing cell. */
const HOUR_CLASS: Record<string, string | null> = {
  'أساسي': 'regular',
  'إضافي عادي': 'overtime',
  'إضافي ليلي': null,
  'يوم راحة': 'rest_pay',
  'جمعة': null,
  'عطلة رسمية': 'holiday_unworked',
  'إضافي على عطلة': 'overtime_holiday',
}

/** `price_list.status`; the prototype states «سارية» for every one of them. */
const PRICE_LIST_STATUS: Record<string, string> = {
  'سارية': 'active',
}

export async function loadPriceLists(): Promise<void> {
  const pool = appPool()
  const contractOf = new Map(CLIENTS.map((client) => [client.id, client.contractNo]))
  const titleByName = new Map(JOB_TITLES.map((title) => [title.name, title]))
  const labels = new Set(HOUR_CLASSES.map((hourClass) => hourClass.label))

  for (const list of PRICE_LISTS) {
    const contractNo = contractOf.get(list.clientId)
    if (!contractNo) throw new Error(`seed-data PRICE_LISTS: ${list.id} names no known client`)
    const status = PRICE_LIST_STATUS[list.status]
    if (!status) throw new Error(`seed-data PRICE_LISTS: unmapped status ${list.status}`)

    await pool.query(
      `INSERT INTO price_list
         (id, legal_entity_id, commercial_contract_id, code, name_ar, valid_from, valid_to, status,
          created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::date, $6::date, $7, $8)
       ON CONFLICT DO NOTHING`,
      [
        priceListId(list.id),
        commercialContractId(contractNo),
        list.id,
        list.name,
        list.from,
        list.to,
        status,
        SEED_ACTOR,
      ],
    )

    // The contract points at its list (0102 added the FK once price_list existed).
    // Guarded on NULL so a later, cloned list is never overwritten by a re-seed.
    await pool.query(
      'UPDATE commercial_contract SET price_list_id = $2 WHERE id = $1 AND price_list_id IS NULL',
      [commercialContractId(contractNo), priceListId(list.id)],
    )
  }

  for (const row of PRICE_ROWS) {
    if (!labels.has(row.hourClass)) {
      throw new Error(`seed-data PRICE_ROWS: unknown hour class ${row.hourClass}`)
    }
    const hourClass = HOUR_CLASS[row.hourClass]
    if (hourClass === null || hourClass === undefined) continue

    const title = titleByName.get(row.title)
    if (!title) throw new Error(`seed-data PRICE_ROWS: unknown job title ${row.title}`)
    if (!title.isBillingTitle) continue

    await pool.query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')
       ON CONFLICT DO NOTHING`,
      [
        priceListItemId(row.listId, `${title.code}:${row.grade}:${hourClass}`),
        priceListId(row.listId),
        jobTitleId(title.code),
        gradeId(title.code, row.grade),
        hourClass,
        decimal(row.rate),
      ],
    )
  }
}
