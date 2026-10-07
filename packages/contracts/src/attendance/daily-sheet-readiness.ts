import { z } from 'zod'
import { dateString, id } from '../common.js'

export const dailySheetReadinessQuerySchema = z.strictObject({
  department_id: id,
  date: dateString,
})
export type DailySheetReadinessQuery = z.infer<typeof dailySheetReadinessQuerySchema>

export const dailySheetReadinessBlockerKind = z.enum([
  'out_of_roster_not_accepted',
  'manual_attendance_missing',
  'unpaired_punch',
  'orphan_out',
  'punch_state_breach',
  'attribution_ambiguous',
  'over_20h_span',
  'over_24h_person_day',
  'segment_conflict',
  'cross_contract_overlap',
  'geographic_implausibility',
  'sync_conflict',
  'stale_reference_disagreement',
  'midnight_ph_choice',
  'unauthorised_overtime',
  'classification_missing',
  'classification_stale',
  'classification_failed',
  'classification_in_progress',
])

export const dailySheetReadinessBlockerSchema = z.strictObject({
  kind: dailySheetReadinessBlockerKind,
  employee: z.strictObject({
    /** Person identifier for routing. The UI renders the name/number and never this value. */
    id,
    employment_contract_id: id.nullable(),
    display_name: z.string().min(1),
    employee_number: z.string().nullable(),
  }),
  day: dateString,
  description: z.string().min(1),
  resolution: z.strictObject({
    label: z.string().min(1),
    href: z.string().startsWith('/'),
  }).nullable(),
  review_queue_item_id: id.nullable(),
})
export type DailySheetReadinessBlocker = z.infer<typeof dailySheetReadinessBlockerSchema>

export const dailySheetReadinessResponseSchema = z.strictObject({
  department_id: id,
  date: dateString,
  ready: z.boolean(),
  blockers: z.array(dailySheetReadinessBlockerSchema),
  checked_at: z.string().datetime({ offset: true }),
})
export type DailySheetReadinessResponse = z.infer<typeof dailySheetReadinessResponseSchema>
