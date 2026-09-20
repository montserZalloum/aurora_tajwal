import { describe, expect, it } from 'vitest'
import * as contracts from '../src/index.js'

const labelMapValues: Record<string, readonly string[]> = {
  RESOLUTION_REASON_LABEL_AR: contracts.RESOLUTION_REASONS,
  OT_POLICY_MODE_LABEL_AR: contracts.OT_POLICY_MODES,
  OT_COVERAGE_REASON_LABEL_AR: contracts.OT_COVERAGE_REASONS,
  TRAVEL_MATRIX_SOURCE_LABEL_AR: contracts.TRAVEL_MATRIX_SOURCES,
  SYNC_RESULT_LABEL_AR: contracts.SYNC_RESULTS,
  ROSTER_DAY_KIND_LABEL_AR: contracts.ROSTER_DAY_KINDS,
  MIDNIGHT_SPLIT_SOURCE_LABEL_AR: contracts.MIDNIGHT_SPLIT_SOURCES,
  CONCURRENCY_CHECK_KIND_LABEL_AR: contracts.CONCURRENCY_CHECK_KINDS,
  CLASSIFICATION_RUN_TRIGGER_KIND_LABEL_AR: contracts.CLASSIFICATION_RUN_TRIGGER_KINDS,
  CLASSIFICATION_RUN_SCOPE_KIND_LABEL_AR: contracts.CLASSIFICATION_RUN_SCOPE_KINDS,
  CLASSIFICATION_RUN_STATUS_LABEL_AR: contracts.CLASSIFICATION_RUN_STATUSES,
  ONBOARDING_STATUS_LABEL_AR: contracts.ONBOARDING_STATUSES,
  MOBILIZATION_BATCH_STATUS_LABEL_AR: contracts.MOBILIZATION_BATCH_STATUSES,
  PAYSLIP_LINE_SOURCE_STATUS_LABEL_AR: contracts.PAYSLIP_LINE_SOURCE_STATUSES,
  PAYSLIP_HOUR_CLASS_LABEL_AR: contracts.PAYSLIP_HOUR_CLASSES,
  PERSON_MONTH_DEDUCTION_TYPE_LABEL_AR: contracts.PERSON_MONTH_DEDUCTION_TYPES,
  DEDUCTION_STATUS_LABEL_AR: contracts.DEDUCTION_STATUSES,
  REST_PRORATION_KIND_LABEL_AR: contracts.REST_PRORATION_KINDS,
  PAY_CYCLE_STATUS_LABEL_AR: contracts.PAY_CYCLE_STATUSES,
  PARTICIPATION_ROUTING_LABEL_AR: contracts.PARTICIPATION_ROUTINGS,
  LEAVE_BALANCE_SOURCE_LABEL_AR: contracts.LEAVE_BALANCE_SOURCES,
  ADVANCE_RECOVERY_STATUS_LABEL_AR: contracts.ADVANCE_RECOVERY_STATUSES,
  ADVANCE_RECOVERY_STAGE_LABEL_AR: contracts.ADVANCE_RECOVERY_STAGES,
  SS_COVERAGE_BASIS_LABEL_AR: contracts.SS_COVERAGE_BASES,
  PAYMENT_CHANNEL_LABEL_AR: contracts.PAYMENT_CHANNELS,
  PAYMENT_INSTRUCTION_STATUS_LABEL_AR: contracts.PAYMENT_INSTRUCTION_STATUSES,
  PAYMENT_FILE_STATUS_LABEL_AR: contracts.PAYMENT_FILE_STATUSES,
  SUSPENSE_SOURCE_LABEL_AR: contracts.SUSPENSE_SOURCES,
  TRANSFER_KIND_LABEL_AR: contracts.TRANSFER_KINDS,
  TRANSFER_STATUS_LABEL_AR: contracts.TRANSFER_STATUSES,
  WALLET_PROVIDER_LABEL_AR: contracts.WALLET_PROVIDERS,
  NEGATIVE_NET_POLICY_LABEL_AR: contracts.NEGATIVE_NET_POLICIES,
  TRANSITION_DAY_RULE_LABEL_AR: contracts.TRANSITION_DAY_RULES,
  FLIP_SCOPE_KIND_LABEL_AR: contracts.FLIP_SCOPE_KINDS,
  FLIP_REOPEN_SOURCE_LABEL_AR: contracts.FLIP_REOPEN_SOURCES,
  BOUNDARY_ROLE_LABEL_AR: contracts.BOUNDARY_ROLES,
  SPECIAL_PERIOD_SCOPE_KIND_LABEL_AR: contracts.SPECIAL_PERIOD_SCOPE_KINDS,
  ADJUST_KIND_LABEL_AR: contracts.ADJUST_KINDS,
  STATION_GATE_LABEL_AR: contracts.STATION_GATES,
  APPROVAL_SUBJECT_KIND_LABEL_AR: contracts.APPROVAL_SUBJECT_KINDS,
  APPROVAL_DECISION_LABEL_AR: contracts.APPROVAL_DECISIONS,
  OFFBOARDED_SIDE_LABEL_AR: contracts.OFFBOARDED_SIDES,
  EOS_WAGE_BASE_LABEL_AR: contracts.EOS_WAGE_BASES,
}

const exportedLabelMaps = Object.fromEntries(
  Object.entries(contracts).filter(([name, value]) => name.endsWith('_LABEL_AR') && typeof value === 'object' && value !== null),
) as Record<string, Record<string, string>>

describe('Arabic contract label maps', () => {
  it('keeps the exported map inventory paired with a closed vocabulary', () => {
    expect(Object.keys(exportedLabelMaps).toSorted()).toEqual(Object.keys(labelMapValues).toSorted())
  })

  it.each(Object.entries(labelMapValues))('%s is exhaustive and Arabic', (name, values) => {
    const labels = exportedLabelMaps[name]
    expect(labels).toBeDefined()
    expect(Object.keys(labels ?? {}).toSorted()).toEqual([...values].toSorted())
    for (const value of Object.values(labels ?? {})) {
      expect(value.trim()).not.toBe('')
      expect(value).toMatch(/[\u0600-\u06ff]/u)
    }
  })
})
