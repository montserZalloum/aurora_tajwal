import { DAILY_WAGE_WALK_PRICE_ROWS, HOUR_CLASSES, JOB_TITLES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { decimal, gradeId, jobTitleId, priceListId, priceListItemId } from '../p1/keys.js'

const BILLING_HOUR_CLASS: Record<string, string | null> = {
  أساسي: 'regular',
  'إضافي عادي': 'overtime',
  'إضافي ليلي': null,
  'يوم راحة': 'rest_pay',
  جمعة: null,
  'عطلة رسمية': 'holiday_unworked',
  'إضافي على عطلة': 'overtime_holiday',
}

/** Price the active daily-wage walk cells while keeping the other lists sparse (R-20). */
export async function seedDailyWageWalkPriceCells(): Promise<void> {
  const titleByName = new Map(JOB_TITLES.map((title) => [title.name, title]))
  const knownClasses = new Set(HOUR_CLASSES.map((hourClass) => hourClass.label))

  for (const row of DAILY_WAGE_WALK_PRICE_ROWS) {
    if (!knownClasses.has(row.hourClass)) {
      throw new Error(`seed-data DAILY_WAGE_WALK_PRICE_ROWS: unknown hour class ${row.hourClass}`)
    }
    const hourClass = BILLING_HOUR_CLASS[row.hourClass]
    if (hourClass === null || hourClass === undefined) continue

    const title = titleByName.get(row.title)
    if (!title) throw new Error(`seed-data DAILY_WAGE_WALK_PRICE_ROWS: unknown title ${row.title}`)
    if (!title.isBillingTitle) continue

    await appPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')
       ON CONFLICT (id) DO NOTHING`,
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
