/**
 * P-10 «الصرف وتعليمات الدفع» — the façade the page imports (phase-5 spec §5 «P-10»,
 * §6.5: *"channel tabs from instructions; per-channel required-field validation from
 * the contracts' schemas; held list with suspense; hold/release with the same-actor
 * error surfaced; payment file generate/export/transmit/recall."*)
 *
 * T22 already landed every route P-10 needs in `./disbursement.ts` against
 * `api/src/money/disbursement/disbursement.controller.ts`:
 *   `usePaymentInstructions` · `useHeldPayments` · `useHoldPayment` ·
 *   `useReleasePayment` · `usePutPaymentChannelData` · `useGeneratePaymentFile` ·
 *   `usePaymentFileExport` · `useTransmitPaymentFile` · `useRecallPaymentFile`.
 *
 * NOTHING new was needed here: this module re-exports them (plus the contracts'
 * payload types) so P-10 imports one surface, and re-exports the contracts' own
 * `validateChannelData` / `PAYMENT_CHANNELS` / `PAYMENT_CHANNEL_LABEL_AR` /
 * `WALLET_PROVIDERS` so the page's pre-call refusal runs the SAME predicate the
 * server runs (`channels.ts:91`, PD-365: present-but-invalid is `incomplete`).
 * The per-channel REQUIRED fields are the contracts' (`REQUIRED_CHANNEL_FIELDS`);
 * none is redeclared in `app/`.
 *
 * Money stays the string the API sent (INV-5); every list answer declares its
 * `total_row_count` (PD-94); a foreign/missing id is the same 404 (PD-191).
 */

export {
  useGeneratePaymentFile,
  useHeldPayments,
  useHoldPayment,
  usePaymentFileExport,
  usePaymentInstructions,
  usePaymentScopes,
  usePutPaymentChannelData,
  useRecallPaymentFile,
  useReleasePayment,
  useTransmitPaymentFile,
  useVoidPaymentFile,
} from './disbursement'

export type {
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  HeldPaymentRow,
  HeldPaymentsQuery,
  HeldPaymentsResponse,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentFileRow,
  PaymentInstructionRow,
  PaymentScopesResponse,
  PaymentsQuery,
  PaymentsResponse,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  VoidPaymentFileInput,
} from './disbursement'

export {
  PAYMENT_CHANNEL_LABEL_AR,
  PAYMENT_CHANNELS,
  REQUIRED_CHANNEL_FIELDS,
  WALLET_PROVIDERS,
  validateChannelData,
} from '@tajwal/contracts'

export type {
  ChannelDataValidation,
  PaymentChannel,
  WalletProvider,
} from '@tajwal/contracts'
