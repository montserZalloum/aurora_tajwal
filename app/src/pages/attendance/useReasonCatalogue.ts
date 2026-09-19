/**
 * The reason-code catalogue read the attendance editor screens (T-1, T-2, T-3, T-6,
 * T-8) share — five copies of the same query + memo + error triple, one home. The
 * reason pickers have no empty-but-happy state: a failed or empty catalogue is said
 * out loud, in the strings T-1/T-2/T-3/T-8 always used (T-6 adopted the
 * «خطأ غير متوقع» fallback when it joined).
 */
import { useMemo } from 'react'
import { useReasonCodes, type ReasonCodeRow } from '../../api/identity'

export function useReasonCatalogue(domain: string): { rows: ReasonCodeRow[]; error: string | null } {
  const query = useReasonCodes(domain)
  const rows = useMemo(() => query.data?.rows ?? [], [query.data])
  const error: string | null = query.isError
    ? `تعذّر تحميل رموز السبب — ${query.error.messageAr || query.error.messageEn || 'خطأ غير متوقع'}`
    : query.isSuccess && rows.length === 0
      ? `تعذّر تحميل رموز السبب — لا رموز في النطاق ${domain}`
      : null
  return { rows, error }
}
