import type {
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  CreateSettlementInput,
  HeldPaymentsQuery,
  HeldPaymentsResponse,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentScopesResponse,
  PaymentsQuery,
  PaymentsResponse,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  SettleSettlementResponse,
  SettlementRow,
  SettlementResponse,
  VoidPaymentFileInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * money/disbursement — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1, spec §1.7,
 * §2.16; tasks.md T13).
 *
 * WHAT IT OWNS. The settlement (assembling a person's slips across contracts and across a
 * free-date cycle's monthly halves into ONE payment entity), `settle()` with INV-6's
 * SECOND and LAST truncation site, payment instructions and their per-channel
 * `channel_data`, hold/release, and the payment file (generate, export, transmit, recall)
 * with its suspense balances.
 *
 * THE DEPENDENCY LAW. `money/disbursement` imports `money/payroll` and `kernel/*` and
 * `operations/*` barrels, and NEVER the reverse: payroll never imports disbursement.
 *
 * THE SECOND TRUNCATION SITE (INV-6, BR-13, migration 0510).
 * `settlement.net_payable = truncate(net, 2)` is written ONLY by `settle()` through the
 * transaction-local `tajwal.settle_write` GUC (SQLSTATE P5002 otherwise). The plain CHECK
 * `settlement_net_payable_is_truncated_net` decides WHAT may be written, and the amount
 * trigger (`P5003`) makes a payment instruction's amount equal the settlement's
 * `net_payable` — never a typed figure. INV-13 makes a held instruction impossible to file;
 * INV-14 makes the releaser a different actor from the holder.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS: the orchestrator writes the
 * contracts and the failing tests; P5-T13 makes them green. Until it lands, its factories
 * THROW and name the task that owes them.
 */

/* ─────────────────────────────── the domain errors the routes raise (T02) */

/** Re-exported, never redefined — `PeriodClosed` / `SameActor` are in contracts' errors. */
export { PeriodClosed, SameActor, BlockingItems } from '@tajwal/contracts'

/* ───────────────────────────────────────── T13 · settlements and payments */

/** T13 — `POST /settlements` · `GET /settlements/{id}` · `POST /settlements/{id}/settle`. */
export interface SettlementService {
  /** Assembles the person's slips (halves + siblings) into ONE settlement. */
  assemble(input: CreateSettlementInput, ctx: WriteContext): Promise<SettlementResponse>
  get(ctx: ScopeContext, settlementId: string): Promise<SettlementResponse>
  /** The ONLY writer of `net_payable`, through INV-6's 2-dp truncation (`P5002` guard). */
  settle(settlementId: string, ctx: WriteContext): Promise<SettleSettlementResponse>
}

/** The `payment_instruction` row shape, re-exported for the lane's controller. */
export type PaymentInstruction = import('@tajwal/contracts').PaymentInstructionRow
export type PaymentFile = import('@tajwal/contracts').PaymentFileRow
export type SuspenseBalance = import('@tajwal/contracts').SuspenseBalanceRow

/** T13 — `POST /payments/{id}/hold`, `…/release`, `PUT /payments/{id}/channel-data`. */
export interface PaymentInstructionService {
  /** P-10's picker options: settlement periods that currently have instructions. */
  scopes(ctx: ScopeContext): Promise<PaymentScopesResponse>
  /** P5-FIX-01: `GET /payments?scope=&channel=&status=` — the instruction list (PD-94). */
  list(ctx: ScopeContext, query: PaymentsQuery): Promise<PaymentsResponse>
  /** Creates the instruction whose amount IS the settlement's `net_payable` (P5003). */
  create(settlement: SettlementRow, ctx: WriteContext): Promise<PaymentInstruction>
  /** status → موقف, a `suspense_balance` row, excluded from every file by construction. */
  hold(id: string, input: HoldPaymentInstructionInput, ctx: WriteContext): Promise<PaymentInstruction>
  /** INV-14: the releaser is a DIFFERENT actor from the holder (CHECK + service). */
  release(id: string, ctx: WriteContext): Promise<PaymentInstruction>
  /** Per-channel required fields validated by the contracts' Zod (`channels.ts`). */
  setChannelData(
    id: string,
    input: PutPaymentChannelDataInput,
    ctx: WriteContext,
  ): Promise<PaymentInstruction>
}

/** The stored bytes of a payment file, with what the browser should call them. */
export type PaymentFileDownload = {
  bytes: Uint8Array
  contentType: string
  fileName: string
}

/** T13 — `POST /payments/files`, `…/export`, `…/transmit`, `…/recall`. */
export interface PaymentFileService {
  /** Reads `payment_instruction WHERE status = 'normal'` ONLY (INV-13), for its scope month. */
  generate(input: CreatePaymentFileInput, ctx: WriteContext): Promise<CreatePaymentFileResponse>
  /** The row's storage key and recorded digest, without touching the volume. */
  export(fileId: string, ctx: ScopeContext): Promise<{
    storageKey: string
    sha256: string
    originalFilename: string | null
  }>
  /**
   * The stored bytes with the digest verified on read: a missing object or a digest that
   * disagrees with `payment_file.sha256` is a typed `PaymentFileUnavailable` (409), never a
   * silent regeneration — the bytes that were transmitted are the only bytes that download.
   */
  download(fileId: string, ctx: ScopeContext): Promise<PaymentFileDownload>
  transmit(fileId: string, ctx: WriteContext): Promise<PaymentFileResponse>
  /** Recall after transmission: mark, move to موقف with suspense, resurface as فروقات. */
  recall(fileId: string, input: RecallPaymentFileInput, ctx: WriteContext): Promise<PaymentFileResponse>
  /**
   * E2E-R02-011: cancel a `generated` (untransmitted) file, free its instructions for edit
   * and regeneration. 409 for any other status (a transmitted file is recalled, not voided).
   */
  void(fileId: string, input: VoidPaymentFileInput, ctx: WriteContext): Promise<PaymentFileResponse>
}

/** T13 — `GET /payments/held?scope=` (P-10's held list with suspense balances). */
export interface SuspenseBalanceService {
  held(ctx: ScopeContext, query: HeldPaymentsQuery): Promise<HeldPaymentsResponse>
  list(ctx: ScopeContext, personId: string): Promise<SuspenseBalance[]>
}

/* ────────────────────────────────────────────────────────────── the factories */

export * from './disbursement.factories.js'
