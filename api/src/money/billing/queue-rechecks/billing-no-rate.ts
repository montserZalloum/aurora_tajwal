import type { QueueRecheck } from '../../../operations/attendance/index.js'

/**
 * `billing_no_rate` re-check. The run raises one item per line it HOLDS for a missing rate
 * (`hold_reason = 'no_rate'`, `subject_ref.billing_line_id`); a held line is never priced in
 * place (0703: `unit_rate IS NULL` ⇔ `no_rate`), so the line stops being held only by being
 * voided (a re-run's retire-and-replace, R-2's title override, a credit-note void) or by never
 * having been held. The run's own `resolveBillingNoRateItems` acknowledges the item on the
 * paths it voids; this catches the rest.
 *
 * Cleared: the named line exists and is `void`, or its `hold_reason` is no longer `no_rate`.
 * Kept open: the line is still held for `no_rate` — even when a rate now exists, that line is
 * unpriced until a re-run replaces it — or the line cannot be found.
 */
export const billingNoRateRecheck: QueueRecheck = async (items, tx) => {
  const lineIds = [...new Set(items.flatMap((item) => {
    const id = item.subject_ref.billing_line_id
    return typeof id === 'string' && id.length > 0 ? [id] : []
  }))]
  if (lineIds.length === 0) return []
  const { rows } = await tx.query<{ id: string; legal_entity_id: string; status: string; hold_reason: string | null }>(
    `SELECT id, legal_entity_id, status, hold_reason FROM billing_line WHERE id = ANY($1::text[])`,
    [lineIds],
  )
  const lines = new Map(rows.map((row) => [row.id, row]))
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const line = lines.get(String(item.subject_ref.billing_line_id))
    if (!line || line.legal_entity_id !== item.legal_entity_id) continue
    if (line.status === 'void') {
      cleared.push({
        id: item.id,
        note: `أُغلق تلقائياً — سطر الفوترة ${line.id} المعلّق لغياب السعر أُلغي (الحالة: void)`,
      })
    } else if (line.hold_reason !== 'no_rate') {
      cleared.push({
        id: item.id,
        note: `أُغلق تلقائياً — سطر الفوترة ${line.id} لم يعد معلّقاً لغياب السعر (الحالة: ${line.status})`,
      })
    }
  }
  return cleared
}
