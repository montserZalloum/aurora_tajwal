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
  OpeningBalancePasteDiffResponse,
  OpeningBalancePasteRequest,
  OpeningBalancePlanCreate,
  OpeningBalancePlanRow,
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
import { owedBy } from '../../operations/attendance/not-implemented.js'

export interface OpeningBalanceBatchService {
  list(ctx: ScopeContext): Promise<OpeningBalanceBatchesResponse>
  open(input: CreateOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
  close(id: string, input: CloseOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
  void(id: string, input: VoidOpeningBalanceBatchRequest, ctx: WriteContext): Promise<OpeningBalanceBatchRow>
}
export function createOpeningBalanceBatchService(): OpeningBalanceBatchService {
  return owedBy('OpeningBalanceBatchService', 'P8-T05')
}

export interface OpeningBalancePlanService {
  list(batchId: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow[]>
  get(id: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow>
  create(batchId: string, input: OpeningBalancePlanCreate, ctx: WriteContext): Promise<OpeningBalancePlanRow>
  update(id: string, input: OpeningBalancePlanCreate, ctx: WriteContext): Promise<OpeningBalancePlanRow>
  void(id: string, input: VoidOpeningBalancePlanRequest, ctx: WriteContext): Promise<OpeningBalancePlanRow>
}
export function createOpeningBalancePlanService(): OpeningBalancePlanService {
  return owedBy('OpeningBalancePlanService', 'P8-T05')
}

export interface OpeningBalanceVerificationService {
  verify(id: string, input: VerifyOpeningBalancePlanRequest, ctx: WriteContext): Promise<OpeningBalancePlanRow>
}
export function createOpeningBalanceVerificationService(): OpeningBalanceVerificationService {
  return owedBy('OpeningBalanceVerificationService', 'P8-T05')
}

export interface MigrationControlTotalService {
  list(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]>
  supply(batchId: string, input: SupplyControlTotalsRequest, ctx: WriteContext): Promise<MigrationControlTotalRow[]>
}
export function createMigrationControlTotalService(): MigrationControlTotalService {
  return owedBy('MigrationControlTotalService', 'P8-T05')
}

export interface OpeningBalanceReconciliationService {
  reconcile(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]>
}
export function createOpeningBalanceReconciliationService(): OpeningBalanceReconciliationService {
  return owedBy('OpeningBalanceReconciliationService', 'P8-T05')
}

export interface OpeningBalanceExplanationService {
  explain(batchId: string, key: string, input: ExplainControlTotalRequest, ctx: WriteContext): Promise<MigrationControlTotalRow>
}
export function createOpeningBalanceExplanationService(): OpeningBalanceExplanationService {
  return owedBy('OpeningBalanceExplanationService', 'P8-T05')
}

export interface OpeningBalancePostingService {
  post(batchId: string, ctx: WriteContext): Promise<PostOpeningBalanceBatchResponse>
}
export function createOpeningBalancePostingService(): OpeningBalancePostingService {
  return owedBy('OpeningBalancePostingService', 'P8-T05')
}

export interface OpeningBalancePasteService {
  diff(batchId: string, input: OpeningBalancePasteRequest, ctx: WriteContext): Promise<OpeningBalancePasteDiffResponse>
  apply(diffId: string, input: ApplyOpeningBalancePasteRequest, ctx: WriteContext): Promise<ApplyOpeningBalancePasteResponse>
}
export function createOpeningBalancePasteService(): OpeningBalancePasteService {
  return owedBy('OpeningBalancePasteService', 'P8-T06')
}

export interface StandingOverrideMigrationService {
  migrate(rows: StandingOverrideMigrationRow[], ctx: WriteContext): Promise<StandingOverrideMigrationResponse>
  approve(migrationId: string, ctx: WriteContext, reason: string): Promise<ApproveStandingOverrideMigrationResponse>
}
export function createStandingOverrideMigrationService(): StandingOverrideMigrationService {
  return owedBy('StandingOverrideMigrationService', 'P8-T12')
}

export interface FinancialAccountMigrationState {
  person_id: string
  advances: {
    rows: AdvanceListResponse['rows']
    total_row_count: number
    totals: { approved_amount: string; outstanding_balance: string }
  }
  suspense: { balance: string; opened_at: string | null; reason: string | null; held: boolean }
}
/** Adds migrated balances to the existing person financial-account response (A-9). */
export interface FinancialAccountMigrationService {
  read(personId: string, ctx: ScopeContext): Promise<FinancialAccountMigrationState>
}
export function createFinancialAccountMigrationService(): FinancialAccountMigrationService {
  return owedBy('FinancialAccountMigrationService', 'P8-T05b')
}
