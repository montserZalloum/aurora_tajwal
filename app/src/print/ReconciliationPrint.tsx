import { ReportPrint } from './ReportPrint'
import type { PrintPayload } from './types'

export function ReconciliationPrint({ payload }: { payload: PrintPayload }) {
  return <ReportPrint payload={payload} />
}
