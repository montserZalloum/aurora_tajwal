import { z, type ZodType } from 'zod'
import { id, moneyString } from './common.js'

const count = z.int().min(0)

const workPackageByClientTotalsSchema = z.strictObject({
  count,
  budget_total: moneyString,
  consumed_total: moneyString,
})

export const workPackageListTotalsSchema = z.strictObject({
  budget_total: moneyString,
  consumed_total: moneyString,
  remaining_total: moneyString,
  by_client: z.record(id, workPackageByClientTotalsSchema),
})
export type WorkPackageListTotals = z.infer<typeof workPackageListTotalsSchema>

export const departmentListTotalsSchema = z.strictObject({ outside_base_contract_count: count })
export type DepartmentListTotals = z.infer<typeof departmentListTotalsSchema>

export const priceListItemListTotalsSchema = z.strictObject({ inversion_count: count })
export type PriceListItemListTotals = z.infer<typeof priceListItemListTotalsSchema>

export const lookupListTotalsSchema = z.strictObject({
  archived_count: count,
  unreferenced_count: count,
})
export type LookupListTotals = z.infer<typeof lookupListTotalsSchema>

export const holidayListTotalsSchema = z.strictObject({
  active_count: count,
  warning_pair_count: count,
  affected_pattern_count: count,
})
export type HolidayListTotals = z.infer<typeof holidayListTotalsSchema>

export const ruleSetListTotalsSchema = z.strictObject({ pending_count: count })
export type RuleSetListTotals = z.infer<typeof ruleSetListTotalsSchema>

export const siteProfileListTotalsSchema = z.strictObject({
  original_count: count,
  cloned_count: count,
})
export type SiteProfileListTotals = z.infer<typeof siteProfileListTotalsSchema>

export const userListTotalsSchema = z.strictObject({
  active_count: count,
  suspended_count: count,
  external_count: count,
})
export type UserListTotals = z.infer<typeof userListTotalsSchema>

export const tagListTotalsSchema = z.strictObject({
  contract_tag_count: count,
  person_tag_count: count,
})
export type TagListTotals = z.infer<typeof tagListTotalsSchema>

export const delegationListTotalsSchema = z.strictObject({ open_count: count })
export type DelegationListTotals = z.infer<typeof delegationListTotalsSchema>

export const externalUserListTotalsSchema = z.strictObject({
  active_count: count,
  suspended_count: count,
  invited_count: count,
  due_soon_count: count,
})
export type ExternalUserListTotals = z.infer<typeof externalUserListTotalsSchema>

export const reviewQueueListTotalsSchema = z.strictObject({
  open: count,
  overdue: count,
  deferred: count,
  escalated: count,
  blocks_close: count,
  unassigned: count,
})
export type ReviewQueueListTotals = z.infer<typeof reviewQueueListTotalsSchema>

const deviceHealthBySiteTotalsSchema = z.strictObject({ total: count, breaching: count })

export const deviceHealthListTotalsSchema = z.strictObject({
  breaching: count,
  never_succeeded: count,
  awaiting_credentials: count,
  not_polled: count,
  open_alerts: count,
  punches_last_24h: count,
  breaching_count: count,
  by_site: z.record(id, deviceHealthBySiteTotalsSchema),
})
export type DeviceHealthListTotals = z.infer<typeof deviceHealthListTotalsSchema>

export const personContractListTotalsSchema = z.strictObject({ active_count: count })
export type PersonContractListTotals = z.infer<typeof personContractListTotalsSchema>

export const personIdentifierListTotalsSchema = z.strictObject({ live_count: count })
export type PersonIdentifierListTotals = z.infer<typeof personIdentifierListTotalsSchema>

export const installmentListTotalsSchema = z.strictObject({ posted_count: count })
export type InstallmentListTotals = z.infer<typeof installmentListTotalsSchema>

export const payrollPeriodListTotalsSchema = z.strictObject({
  closed_count: count,
  proposed_count: count,
  open_count: count,
  late_count: count,
})
export type PayrollPeriodListTotals = z.infer<typeof payrollPeriodListTotalsSchema>

export const leaveRequestListTotalsSchema = z.strictObject({
  requested_count: count,
  approved_count: count,
  rejected_count: count,
  capped_count: count,
})
export type LeaveRequestListTotals = z.infer<typeof leaveRequestListTotalsSchema>

export const settlementComponentListTotalsSchema = z.strictObject({
  positive_count: count,
  negative_count: count,
})
export type SettlementComponentListTotals = z.infer<typeof settlementComponentListTotalsSchema>

export const ssAssessmentListTotalsSchema = z.strictObject({
  assessed_count: count,
  warning_count: count,
  covered_count: count,
  unenrolled_count: count,
  overridden_count: count,
})
export type SsAssessmentListTotals = z.infer<typeof ssAssessmentListTotalsSchema>

const paymentChannelTotalsSchema = z.strictObject({ count, amount_total: moneyString })

export const paymentListTotalsSchema = z.strictObject({
  amount_total: moneyString,
  by_channel: z.record(id, paymentChannelTotalsSchema),
  /** E2E-R02-015: normal AND unfiled, over the WHOLE filtered scope+channel — never the
   *  page — so P-10 can disable "تصدير ملف الدفع" when this is 0 rather than generate an
   *  empty file. */
  eligible_count: count,
})
export type PaymentListTotals = z.infer<typeof paymentListTotalsSchema>

export const notificationListTotalsSchema = z.strictObject({ unread_count: count })
export type NotificationListTotals = z.infer<typeof notificationListTotalsSchema>

export const patternListTotalsSchema = z.strictObject({
  generated_count: count,
  personal_count: count,
  period_seconds_total: count,
})
export type PatternListTotals = z.infer<typeof patternListTotalsSchema>

export const assignmentListTotalsSchema = z.strictObject({
  distinct_person_count: count,
  /**
   * Every pattern code in the set with `pattern_code` itself NOT applied — R-5's pattern
   * filter offers the whole set's codes, not the one it has already narrowed to.
   */
  pattern_options: z.array(z.strictObject({ code: z.string(), name_ar: z.string().nullable() })),
})
export type AssignmentListTotals = z.infer<typeof assignmentListTotalsSchema>

export const specialPeriodListTotalsSchema = z.strictObject({
  unconfirmed_count: count,
  override_count: count,
})
export type SpecialPeriodListTotals = z.infer<typeof specialPeriodListTotalsSchema>

export const transitionDayListTotalsSchema = z.strictObject({
  affected_people_count: count,
  flip_count: count,
})
export type TransitionDayListTotals = z.infer<typeof transitionDayListTotalsSchema>

export const internalTransferListTotalsSchema = z.strictObject({
  by_status: z.record(id, count),
  by_kind: z.record(id, count),
})
export type InternalTransferListTotals = z.infer<typeof internalTransferListTotalsSchema>

export const advanceListTotalsSchema = z.strictObject({
  by_status: z.record(id, count),
  outstanding_total: moneyString,
})
export type AdvanceListTotals = z.infer<typeof advanceListTotalsSchema>

export const payslipListTotalsSchema = z.strictObject({
  gross: moneyString,
  deductions: moneyString,
  net: moneyString,
})
export type PayslipListTotals = z.infer<typeof payslipListTotalsSchema>

/** The one envelope every pageable list returns (CONVENTIONS §4, INV-9). */
export function ListResponseSchema<Row extends ZodType, Totals extends ZodType>(
  rowSchema: Row,
  totalsSchema: Totals,
) {
  return z.strictObject({
    rows: z.array(rowSchema),
    total_row_count: count,
    totals: totalsSchema,
  })
}
