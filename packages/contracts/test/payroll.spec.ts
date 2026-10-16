import { describe, expect, it } from 'vitest'
import {
  ADVANCE_CHANNELS,
  ADVANCE_RECOVERY_OUTCOMES,
  ADVANCE_RECOVERY_STAGES,
  ADVANCE_RECOVERY_STATUSES,
  ADVANCE_STATUSES,
  ACCOUNTING_PERIOD_STATUSES,
  DEDUCTION_STATUSES,
  DIFF_REASONS,
  LEAVE_ACCRUAL_RULES,
  LEAVE_ACCRUAL_WINDOWS,
  LEAVE_BALANCE_SOURCES,
  LEAVE_REQUEST_STATUSES,
  NEGATIVE_NET_POLICIES,
  PARTICIPATION_ROUTINGS,
  PAYMENT_CHANNEL_LABEL_AR,
  PAYMENT_CHANNELS,
  PAYMENT_FILE_STATUSES,
  PAYMENT_INSTRUCTION_STATUSES,
  PAYROLL_QUEUE_KINDS,
  PAYROLL_RUN_STATUSES,
  PAYROLL_VERSION_KINDS,
  PAYSLIP_HALT_REASONS,
  PAYSLIP_HOUR_CLASSES,
  PAYSLIP_LINE_TYPES,
  PAYSLIP_STATUSES,
  PAY_CYCLE_END_MODES,
  PAY_CYCLE_KINDS,
  PAY_CYCLE_STATUSES,
  PERSON_MONTH_DEDUCTION_TYPES,
  REST_PRORATION_KINDS,
  SETTLEMENT_STATUSES,
  SS_COVERAGE_BASES,
  SS_POT_WARNINGS,
  SUSPENSE_SOURCES,
  TRANSFER_KINDS,
  TRANSFER_STATUSES,
  WALLET_PROVIDERS,
} from '../src/payroll/enums.js'
import { channelDataSchemas, validateChannelData } from '../src/payroll/channels.js'
import { exactMoneyString, netPayableString, payslipLineRowSchema } from '../src/payroll/rows.js'
import { putPaymentChannelDataSchema } from '../src/payroll/payments.js'

/**
 * Phase 5, P5-T02 — the payroll contracts (spec §1, §1.7, §2.16).
 *
 * Every closed vocabulary is non-empty and has no duplicate (a repeated value in a CHECK
 * list is a migration that will surprise somebody); the per-channel validators refuse the
 * I4/I6 shapes the corpus pays for; money is a string, and `net_payable` is 2 dp while
 * `exact_amount` keeps 20 (INV-5, PRD-INV-6).
 */

/** Every closed vocabulary of the payroll DDL. */
const ENUMS: Array<[string, readonly string[]]> = [
  ['PAYSLIP_LINE_TYPES', PAYSLIP_LINE_TYPES],
  ['PAYSLIP_HOUR_CLASSES', PAYSLIP_HOUR_CLASSES],
  ['PAYSLIP_STATUSES', PAYSLIP_STATUSES],
  ['PAYSLIP_HALT_REASONS', PAYSLIP_HALT_REASONS],
  ['PERSON_MONTH_DEDUCTION_TYPES', PERSON_MONTH_DEDUCTION_TYPES],
  ['DEDUCTION_STATUSES', DEDUCTION_STATUSES],
  ['REST_PRORATION_KINDS', REST_PRORATION_KINDS],
  ['PAYROLL_RUN_STATUSES', PAYROLL_RUN_STATUSES],
  ['PAYROLL_VERSION_KINDS', PAYROLL_VERSION_KINDS],
  ['ACCOUNTING_PERIOD_STATUSES', ACCOUNTING_PERIOD_STATUSES],
  ['PAY_CYCLE_KINDS', PAY_CYCLE_KINDS],
  ['PAY_CYCLE_END_MODES', PAY_CYCLE_END_MODES],
  ['PAY_CYCLE_STATUSES', PAY_CYCLE_STATUSES],
  ['PARTICIPATION_ROUTINGS', PARTICIPATION_ROUTINGS],
  ['LEAVE_REQUEST_STATUSES', LEAVE_REQUEST_STATUSES],
  ['LEAVE_BALANCE_SOURCES', LEAVE_BALANCE_SOURCES],
  ['LEAVE_ACCRUAL_WINDOWS', LEAVE_ACCRUAL_WINDOWS],
  ['LEAVE_ACCRUAL_RULES', LEAVE_ACCRUAL_RULES],
  ['ADVANCE_STATUSES', ADVANCE_STATUSES],
  ['ADVANCE_RECOVERY_STATUSES', ADVANCE_RECOVERY_STATUSES],
  ['ADVANCE_RECOVERY_STAGES', ADVANCE_RECOVERY_STAGES],
  ['ADVANCE_RECOVERY_OUTCOMES', ADVANCE_RECOVERY_OUTCOMES],
  ['ADVANCE_CHANNELS', ADVANCE_CHANNELS],
  ['SS_COVERAGE_BASES', SS_COVERAGE_BASES],
  ['SS_POT_WARNINGS', SS_POT_WARNINGS],
  ['SETTLEMENT_STATUSES', SETTLEMENT_STATUSES],
  ['PAYMENT_CHANNELS', PAYMENT_CHANNELS],
  ['PAYMENT_INSTRUCTION_STATUSES', PAYMENT_INSTRUCTION_STATUSES],
  ['PAYMENT_FILE_STATUSES', PAYMENT_FILE_STATUSES],
  ['SUSPENSE_SOURCES', SUSPENSE_SOURCES],
  ['TRANSFER_KINDS', TRANSFER_KINDS],
  ['TRANSFER_STATUSES', TRANSFER_STATUSES],
  ['DIFF_REASONS', DIFF_REASONS],
  ['PAYROLL_QUEUE_KINDS', PAYROLL_QUEUE_KINDS],
  ['WALLET_PROVIDERS', WALLET_PROVIDERS],
  ['NEGATIVE_NET_POLICIES', NEGATIVE_NET_POLICIES],
]

describe('phase 5 · every payroll enum is non-empty and unique', () => {
  it.each(ENUMS)('%s', (_name, values) => {
    expect(values.length).toBeGreaterThan(0)
    expect(new Set(values).size).toBe(values.length)
  })

  it('the 22 line types of spec §1.2 plus the three negative-net lines of PD-578', () => {
    expect(PAYSLIP_LINE_TYPES).toHaveLength(25)
    expect(PAYSLIP_LINE_TYPES).toEqual(expect.arrayContaining(['negative_net_carry', 'employer_absorbed', 'carried_negative_net']))
    expect(PAYSLIP_LINE_TYPES).toContain('settlement_component')
    expect(PAYSLIP_LINE_TYPES).not.toContain('settlement')
  })

  it('the DIFF_REASONS vocabulary is the closed six of spec §2.17', () => {
    expect([...DIFF_REASONS].toSorted()).toEqual([
      'input_change',
      'override',
      'reopened_day',
      'rule_set_change',
      'settlement_component',
      'transfer',
    ])
  })

  it('PD-357: channels are ASCII with an Arabic label map; statuses keep the Arabic values', () => {
    expect([...PAYMENT_CHANNELS]).toEqual(['bank', 'cash', 'exchange_house', 'wallet'])
    expect(PAYMENT_CHANNEL_LABEL_AR.bank).toBe('حوالة بنكية')
    expect(PAYMENT_CHANNEL_LABEL_AR.exchange_house).toBe('شركة صرافة (علاونة)')
    expect(PAYMENT_INSTRUCTION_STATUSES).toContain('incomplete')
    expect(PAYMENT_INSTRUCTION_STATUSES).toContain('موقف')
  })
})

describe('phase 5 · per-channel validation (spec §1.7, §2.16; I4/I6)', () => {
  it('bank happy path and the Arabic-status-in-IBAN refusal', () => {
    expect(
      validateChannelData('bank', {
        bank_id: 'BANK-1',
        iban: 'JO94CBJO0010000000000131000302',
        swift: 'CBJOJOAX',
        account_name: 'Waleed',
      }),
    ).toEqual({ ok: true })
    const refused = validateChannelData('bank', {
      bank_id: 'BANK-1',
      iban: 'موقف',
      account_name: 'Waleed',
    })
    expect(refused.ok).toBe(false)
  })

  it('wallet without a phone is incomplete and names the missing field', () => {
    expect(validateChannelData('wallet', { provider: 'orange_money' })).toEqual({
      ok: false,
      missing: ['phone'],
    })
    expect(validateChannelData('wallet', { provider: 'zain_cash', phone: '0790000000' })).toEqual({
      ok: true,
    })
  })

  it('exchange_house without recipient_reference is incomplete (I6)', () => {
    expect(validateChannelData('exchange_house', { exchange_house: 'علاونة' })).toEqual({
      ok: false,
      missing: ['recipient_reference'],
    })
  })

  it('cash requires voucher_no, cashier_id and signature_key', () => {
    expect(validateChannelData('cash', { voucher_no: 'V-1' })).toEqual({
      ok: false,
      missing: ['cashier_id', 'signature_key'],
    })
  })

  it('the channel-data PUT body refuses an incomplete shape', () => {
    const parsed = putPaymentChannelDataSchema.safeParse({
      channel: 'exchange_house',
      channel_data: { exchange_house: 'علاونة' },
    })
    expect(parsed.success).toBe(false)
  })

  it('every channel has a schema', () => {
    for (const channel of PAYMENT_CHANNELS) {
      expect(channelDataSchemas[channel]).toBeDefined()
    }
  })
})

describe('phase 5 · money strings (INV-5, PRD-INV-6)', () => {
  it('netPayableString refuses 3 dp and accepts exactly 2', () => {
    expect(netPayableString.safeParse('1234.50').success).toBe(true)
    expect(netPayableString.safeParse('-40.00').success).toBe(true)
    expect(netPayableString.safeParse('1234.500').success).toBe(false)
    expect(netPayableString.safeParse('1234.5').success).toBe(false)
    expect(netPayableString.safeParse(1234.5).success).toBe(false)
  })

  it('exactMoneyString accepts 20 dp and refuses a JS number', () => {
    expect(exactMoneyString.safeParse('576.92307692307692307692').success).toBe(true)
    expect(exactMoneyString.safeParse(576.923).success).toBe(false)
  })

  it('a payslip line refuses a numeric amount and an unknown key', () => {
    const base = {
      id: 'PL-1',
      legal_entity_id: 'LE-1',
      payslip_id: 'PS-1',
      line_type: 'basic',
      leave_type_id: null,
      hour_class: null,
      quantity_seconds: null,
      quantity: '1.0000',
      unit_rate: null,
      exact_amount: '576.92307692307692307692',
      amount: '576.9230',
      rule_id: null,
      rule_set_id: null,
      rule_set_version: null,
      trace_id: null,
      is_override: false,
      override_id: null,
      override_reason_code_id: null,
      override_actor_id: null,
      settlement_category_id: null,
      transfer_id: null,
      attendance_record_id: null,
      payable: true,
      source_status: null,
      unpaid_days: '0.00',
      description_ar: null,
      leave_request_id: null,
      sequence: 1,
    }
    expect(payslipLineRowSchema.safeParse(base).success).toBe(true)
    expect(payslipLineRowSchema.safeParse({ ...base, amount: 576.923 }).success).toBe(false)
    expect(payslipLineRowSchema.safeParse({ ...base, unknown: 1 }).success).toBe(false)
  })
})
