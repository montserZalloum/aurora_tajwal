import { useEffect, useState } from 'react'
import { CalendarStripPrint } from './CalendarStripPrint'
import { PayslipStatementPrint } from './PayslipStatementPrint'
import { ReconciliationPrint } from './ReconciliationPrint'
import { ReportPrint } from './ReportPrint'
import type { PrintPayload } from './types'

export function PrintApp() {
  const token = new URLSearchParams(window.location.search).get('token')
  const [payload, setPayload] = useState<PrintPayload | null>(null)
  const [error, setError] = useState<string | null>(() => token ? null : 'رابط الطباعة غير صالح')

  useEffect(() => {
    let active = true
    if (!token) return () => { active = false }
    void fetch(`/api/print/data/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('تعذر تحميل بيانات التقرير')
        return response.json() as Promise<PrintPayload>
      })
      .then((data) => {
        if (active) setPayload(data)
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'تعذر تحميل بيانات التقرير')
      })
    return () => { active = false }
  }, [token])

  useEffect(() => {
    document.documentElement.dataset.printState = payload ? 'ready' : error ? 'error' : 'loading'
  }, [payload, error])

  if (error) return <main className="print-error" dir="rtl">{error}</main>
  if (!payload) return <main className="print-loading" dir="rtl">جارٍ إعداد التقرير للطباعة…</main>
  if (payload.kind === 'payslip_statement') return <PayslipStatementPrint payload={payload} />
  if (payload.kind === 'reconciliation') return <ReconciliationPrint payload={payload} />
  if (payload.kind === 'calendar') return <CalendarStripPrint payload={payload} />
  return <ReportPrint payload={payload} />
}
