import { z } from 'zod'
import { id } from '../common.js'
import { WALLET_PROVIDERS, type PaymentChannel } from './enums.js'

/**
 * The per-channel `channel_data` schemas (spec §1.7 PLAN, §2.16; PD-357).
 *
 * Channel and status are SEPARATE columns, and what a channel needs to be payable is
 * per-channel: a bank row needs an account, a wallet row needs a provider and a phone,
 * an exchange-house row needs the house and the recipient reference (I6 — 141,220 JOD
 * went out with no coordinates), a cash row needs a voucher number, a cashier and a
 * signature key. The service that decides `incomplete` vs `normal` (I4, §2.16) calls
 * `validateChannelData`; the database stores the JSONB and does not know the shape.
 *
 * The IBAN regex is the ISO 13616 shape (`JO` + 2 check digits + 4 bank + 22 = 30 for
 * Jordan); a wallet phone is `07` + 8 digits, the Jordanian mobile shape.
 */

/**
 * `^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$` — the IBAN shape (spec §1.7). Kept module-local: the
 * phase-1 onboarding module already exports an `ibanString` from the same root barrel.
 */
const ibanString = z
  .string()
  .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/, 'an IBAN, e.g. "JO94CBJO0010000000000131000302"')

/** A SWIFT/BIC: 8 or 11 characters. Optional on a bank row. */
const swiftString = z.string().regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/, 'a SWIFT/BIC of 8 or 11 characters')

/** `07` + 8 digits (spec §1.7 wallet). Module-local for `ibanString`'s reason. */
const walletPhone = z.string().regex(/^07\d{8}$/, 'a Jordanian mobile number as 07xxxxxxxx')

/** `bank ⇒ { bank_id, iban, swift, account_name }` (spec §1.7). */
export const bankChannelDataSchema = z.strictObject({
  bank_id: id,
  iban: ibanString,
  swift: swiftString.nullish(),
  account_name: z.string().min(1),
})
export type BankChannelData = z.infer<typeof bankChannelDataSchema>

/** `wallet ⇒ { provider, phone }` (spec §1.7). */
export const walletChannelDataSchema = z.strictObject({
  provider: z.enum(WALLET_PROVIDERS),
  phone: walletPhone,
})
export type WalletChannelData = z.infer<typeof walletChannelDataSchema>

/** `exchange_house ⇒ { exchange_house, recipient_reference }` (spec §1.7). */
export const exchangeHouseChannelDataSchema = z.strictObject({
  exchange_house: z.string().min(1),
  recipient_reference: z.string().min(1),
})
export type ExchangeHouseChannelData = z.infer<typeof exchangeHouseChannelDataSchema>

/** `cash ⇒ { voucher_no, cashier_id, signature_key }` (spec §1.7). */
export const cashChannelDataSchema = z.strictObject({
  voucher_no: z.string().min(1),
  cashier_id: id,
  signature_key: z.string().min(1),
})
export type CashChannelData = z.infer<typeof cashChannelDataSchema>

/** One schema per channel, in `PAYMENT_CHANNELS` order. */
export const channelDataSchemas: Record<PaymentChannel, z.ZodObject> = {
  bank: bankChannelDataSchema,
  wallet: walletChannelDataSchema,
  exchange_house: exchangeHouseChannelDataSchema,
  cash: cashChannelDataSchema,
}

/** The fields a channel must carry before its instruction can be `normal` (spec §2.16). */
export const REQUIRED_CHANNEL_FIELDS: Record<PaymentChannel, readonly string[]> = {
  bank: ['bank_id', 'iban', 'account_name'],
  wallet: ['provider', 'phone'],
  exchange_house: ['exchange_house', 'recipient_reference'],
  cash: ['voucher_no', 'cashier_id', 'signature_key'],
}

export type ChannelDataValidation =
  | { ok: true }
  | { ok: false; missing: string[] }

/**
 * Validate one instruction's `channel_data` against its channel (spec §2.16, I4/I6).
 *
 * Returns `{ok:true}` when the row satisfies its channel schema; otherwise `{ok:false,
 * missing}` where `missing` names every required field that is absent or empty, so the
 * service can list the instruction as `incomplete` and say precisely what is missing.
 */
export function validateChannelData(channel: PaymentChannel, data: unknown): ChannelDataValidation {
  const schema = channelDataSchemas[channel]
  const parsed = schema.safeParse(data)
  if (parsed.success) return { ok: true }
  const record =
    typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  const missing = REQUIRED_CHANNEL_FIELDS[channel].filter((field) => {
    const value = record[field]
    return value === undefined || value === null || value === ''
  })
  return { ok: false, missing }
}
