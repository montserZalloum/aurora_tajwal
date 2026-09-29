import { ReportPrint, type PrintEnumLabels } from './ReportPrint'
import type { PrintPayload } from './types'

/**
 * Arabic wording for the reconciliation report's two raw enums. `unit` mirrors the E-9
 * screen's «دينار»/«يوم»; `status` uses E-9's «مطابق» and its failing badge «تحقّق مطلوب»,
 * with «بانتظار المطابقة» for `pending` and «مفسَّر» for an accepted difference.
 */
export const RECONCILIATION_UNIT_LABEL: Record<string, string> = {
  money: 'دينار',
  days: 'يوم',
  count: 'عدد',
}

export const RECONCILIATION_STATUS_LABEL: Record<string, string> = {
  match: 'مطابق',
  mismatch: 'تحقّق مطلوب',
  pending: 'بانتظار المطابقة',
  explained: 'مفسَّر',
}

const RECONCILIATION_LABELS: PrintEnumLabels = {
  unit: RECONCILIATION_UNIT_LABEL,
  status: RECONCILIATION_STATUS_LABEL,
}

export function ReconciliationPrint({ payload }: { payload: PrintPayload }) {
  return <ReportPrint payload={payload} labels={RECONCILIATION_LABELS} />
}
