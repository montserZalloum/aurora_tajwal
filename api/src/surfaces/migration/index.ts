// Opening-balance migration and standing-override migration seams. Phase 8.
import type {
  AdvanceListResponse,
  ApplyOpeningBalancePasteRequest,
  CloseOpeningBalanceBatchRequest,
  CreateOpeningBalanceBatchRequest,
  ExplainControlTotalRequest,
  MigrationControlTotalRow,
  OpeningBalanceBatchRow,
  OpeningBalanceBatchesResponse,
  OpeningBalanceBatchDetailResponse,
  OpeningBalancePasteDiffResponse,
  OpeningBalancePasteRequest,
  OpeningBalancePlanCreate,
  OpeningBalancePlanRow,
  OpeningBalanceReconciliationResponse,
  SupplyControlTotalsRequest,
  VoidOpeningBalanceBatchRequest,
  VerifyOpeningBalancePlanRequest,
  VoidOpeningBalancePlanRequest,
  StandingOverrideMigrationRow,
  StandingOverrideMigrationResponse,
  ApproveStandingOverrideMigrationResponse,
  PostOpeningBalanceBatchResponse,
  ApplyOpeningBalancePasteResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { MigrationWriteContext } from './support.js'
import {
  createBatchService,
  createControlTotalService,
  createExplanationService,
  createPlanService,
  createPostingService,
  createReconciliationService,
  createVerificationService,
} from './opening-balance.service.js'
import { createFinancialAccountService } from './financial-account.service.js'
import { createPasteDiffService } from './paste/diff.js'
import { createStandingOverrideMigrationService as createOverrideMigrationService } from './overrides.service.js'

export interface OpeningBalanceBatchService {
  list(ctx: ScopeContext): Promise<OpeningBalanceBatchesResponse>
  get(id: string, ctx: ScopeContext): Promise<OpeningBalanceBatchDetailResponse>
  open(input: CreateOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
  close(id: string, input: CloseOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
  void(id: string, input: VoidOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
}
export function createOpeningBalanceBatchService(): OpeningBalanceBatchService {
  return createBatchService()
}

export interface OpeningBalancePlanService {
  list(batchId: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow[]>
  get(id: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow>
  validate(batchId: string, input: OpeningBalancePlanCreate, ctx: WriteContext): Promise<void>
  create(batchId: string, input: OpeningBalancePlanCreate, ctx: WriteContext): Promise<OpeningBalancePlanRow>
  update(id: string, input: OpeningBalancePlanCreate, ctx: WriteContext): Promise<OpeningBalancePlanRow>
  void(id: string, input: VoidOpeningBalancePlanRequest, ctx: WriteContext): Promise<OpeningBalancePlanRow>
}
export function createOpeningBalancePlanService(): OpeningBalancePlanService {
  return createPlanService()
}

export interface OpeningBalanceVerificationService {
  verify(id: string, input: VerifyOpeningBalancePlanRequest, ctx: WriteContext): Promise<OpeningBalancePlanRow>
}
export function createOpeningBalanceVerificationService(): OpeningBalanceVerificationService {
  return createVerificationService()
}

export interface MigrationControlTotalService {
  list(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]>
  supply(batchId: string, input: SupplyControlTotalsRequest, ctx: WriteContext): Promise<MigrationControlTotalRow[]>
  /** `GET …/reconciliation` (W3-13): control rows + required keys + the server's own counts. */
  reconciliation(batchId: string, ctx: ScopeContext): Promise<OpeningBalanceReconciliationResponse>
}
export function createMigrationControlTotalService(): MigrationControlTotalService {
  return createControlTotalService()
}

export interface OpeningBalanceReconciliationService {
  reconcile(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]>
}
export function createOpeningBalanceReconciliationService(): OpeningBalanceReconciliationService {
  return createReconciliationService()
}

export interface OpeningBalanceExplanationService {
  explain(batchId: string, key: string, input: ExplainControlTotalRequest, ctx: WriteContext): Promise<MigrationControlTotalRow>
}
export function createOpeningBalanceExplanationService(): OpeningBalanceExplanationService {
  return createExplanationService()
}

export interface OpeningBalancePostingService {
  post(batchId: string, ctx: WriteContext): Promise<PostOpeningBalanceBatchResponse>
}
export function createOpeningBalancePostingService(): OpeningBalancePostingService {
  return createPostingService()
}

export interface OpeningBalancePasteService {
  diff(batchId: string, input: OpeningBalancePasteRequest, ctx: WriteContext): Promise<OpeningBalancePasteDiffResponse>
  apply(diffId: string, input: ApplyOpeningBalancePasteRequest, ctx: WriteContext, expectedBatchId?: string): Promise<ApplyOpeningBalancePasteResponse>
}
export function createOpeningBalancePasteService(): OpeningBalancePasteService {
  return createPasteDiffService(createOpeningBalancePlanService())
}

export interface StandingOverrideMigrationService {
  migrate(rows: StandingOverrideMigrationRow[], ctx: MigrationWriteContext): Promise<StandingOverrideMigrationResponse>
  approve(migrationId: string, ctx: MigrationWriteContext, reason: string): Promise<ApproveStandingOverrideMigrationResponse>
}
export function createStandingOverrideMigrationService(): StandingOverrideMigrationService {
  return createOverrideMigrationService()
}

export interface FinancialAccountMigrationState {
  person_id: string
  advances: {
    rows: Array<AdvanceListResponse['rows'][number] & {
      closed_at: string | null
      installment_count: number
      posted_installment_count: number
      outstanding_balance: string
    }>
    total_row_count: number
    totals: { approved_amount: string; outstanding_balance: string }
  }
  suspense: { balance: string; opened_at: string | null; reason_name_ar: string | null; held: boolean }
}
/** Adds migrated balances to the existing person financial-account response (A-9). */
export interface FinancialAccountMigrationService {
  read(personId: string, ctx: ScopeContext): Promise<FinancialAccountMigrationState>
}
export function createFinancialAccountMigrationService(): FinancialAccountMigrationService {
  return createFinancialAccountService()
}
