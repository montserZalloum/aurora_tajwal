import type { AdvanceListResponse } from '@tajwal/contracts'
import type { ScopeContext } from '../iam/index.js'

export type FinancialAccountReadState = {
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

export type FinancialAccountReader = (
  personId: string,
  context: ScopeContext,
) => Promise<FinancialAccountReadState>

let currentReader: FinancialAccountReader | undefined

/**
 * P8-T05b supplies phase-5 balances at bootstrap; identity keeps its empty P1 answer
 * when the financial-account reader has not been registered.
 */
export function registerFinancialAccountReader(reader: FinancialAccountReader): void {
  currentReader = reader
}

export function readFinancialAccount(
  personId: string,
  context: ScopeContext,
): Promise<FinancialAccountReadState | null> {
  return currentReader ? currentReader(personId, context) : Promise.resolve(null)
}
