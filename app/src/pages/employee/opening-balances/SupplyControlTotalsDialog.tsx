import { useEffect, useRef, useState } from 'react'
import { Scale } from 'lucide-react'
import type {
  MigrationControlTotalRow,
  OpeningBalanceRequiredControlKey,
  SupplyControlTotalsRequest,
} from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Callout } from '../../../ui/Card'
import { Input } from '../../../ui/Field'
import { CONTROL_STATUS_AR, CONTROL_UNIT_AR } from './vocab'

type DraftRow = {
  key: string
  label_ar: string
  unit: MigrationControlTotalRow['unit']
  control_value: string
  supplied_by: string
  source_document_key: string
  existingStatus: MigrationControlTotalRow['status'] | null
}

/**
 * The batch's REQUIRED keys are the SERVER's (`required_keys`, W3-13) — the client cannot
 * know the `leave_liability_days:<leave_type_code>` keys — and each carries the server's own
 * unit and Arabic label. Only the value, the supplier and the source document are typed; the
 * key, its label and its unit are not editable, and a value-less or document-less row cannot
 * be saved. The parent re-mounts this per open, so a later open starts from the fresh read.
 */
function draftFrom(
  requiredKeys: OpeningBalanceRequiredControlKey[],
  controls: MigrationControlTotalRow[],
): DraftRow[] {
  const existing = new Map(controls.map((row) => [row.key, row]))
  return requiredKeys.map((entry) => {
    const stored = existing.get(entry.key)
    return {
      key: entry.key,
      label_ar: entry.label_ar,
      unit: entry.unit,
      control_value: stored?.control_value ?? '',
      supplied_by: stored?.supplied_by ?? '',
      source_document_key: stored?.source_document_key ?? '',
      existingStatus: stored?.status ?? null,
    }
  })
}

export function SupplyControlTotalsDialog({
  open, requiredKeys, controls, busy, error, onClose, onSubmit,
}: {
  open: boolean
  requiredKeys: OpeningBalanceRequiredControlKey[]
  controls: MigrationControlTotalRow[]
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: (rows: SupplyControlTotalsRequest) => void
}) {
  const [rows, setRows] = useState<DraftRow[]>(() => draftFrom(requiredKeys, controls))
  // The dialog may open before the reconciliation read has arrived (its required keys are
  // server-owned). Re-initialise whenever that read changes the required key set or the
  // stored rows, without wiping what the operator has typed while the set is stable (item 8).
  const signature = useRef('')
  useEffect(() => {
    const nextSignature = `${requiredKeys.map((entry) => entry.key).join('|')}::${controls.map((row) => `${row.key}:${row.status}:${row.control_value}`).join('|')}`
    if (signature.current === nextSignature) return
    signature.current = nextSignature
    setRows(draftFrom(requiredKeys, controls))
  }, [requiredKeys, controls])
  if (!open) return null

  const set = (index: number, patch: Partial<DraftRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  const invalid = rows.some((row) =>
    row.control_value.trim() === '' || row.supplied_by.trim() === '' || row.source_document_key.trim() === '',
  )

  return (
    <div role="dialog" aria-label="أرقام ضبط العميل" data-testid="e9-supply-dialog">
      <Modal
        open={open}
        onClose={onClose}
        title="أرقام ضبط العميل"
        icon={<Scale className="w-4 h-4" />}
        width="max-w-4xl"
        data-testid="e9-supply-modal"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button
              data-testid="e9-supply-save"
              variant="primary"
              disabled={busy || invalid || rows.length === 0}
              onClick={() => onSubmit(rows.map((row) => ({
                key: row.key,
                label_ar: row.label_ar,
                unit: row.unit,
                control_value: row.control_value.trim(),
                supplied_by: row.supplied_by.trim(),
                source_document_key: row.source_document_key.trim(),
              })))}
            >
              حفظ الأرقام
            </Button>
          </>
        }
      >
        <Callout tone="slate" title="التسامح صفر">
          النظام يعيد حساب إجمالياته من الخطط، ويقابلها بهذه الأرقام. كل بند دون رقم أو مستند مصدر لا يُقبل،
          والوحدة يحدّدها الخادم حسب نوع البند.
        </Callout>
        <div className="border border-slate-200 rounded overflow-auto max-h-[42vh]">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="p-2 text-right font-semibold">البند</th>
                <th className="p-2 text-right font-semibold">الوحدة</th>
                <th className="p-2 text-right font-semibold">رقم العميل</th>
                <th className="p-2 text-right font-semibold">المُورّد</th>
                <th className="p-2 text-right font-semibold">المستند المصدر</th>
                <th className="p-2 text-right font-semibold">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={6} className="p-3 text-center text-slate-400">لم تُحدَّد بنود مطابقة لهذه الدفعة بعد.</td></tr>
              )}
              {rows.map((row, index) => (
                <tr key={row.key} data-testid="e9-supply-row" data-row-key={row.key} className="border-t border-slate-100">
                  <td className="p-2 font-semibold text-slate-800">{row.label_ar}</td>
                  <td className="p-2 text-slate-500">{CONTROL_UNIT_AR[row.unit]}</td>
                  <td className="p-2"><Input data-testid="e9-supply-value" aria-label={`${row.label_ar} — رقم العميل`} numeric dir="ltr" value={row.control_value} onChange={(event) => set(index, { control_value: event.target.value })} /></td>
                  <td className="p-2"><Input data-testid="e9-supply-provider" aria-label={`${row.label_ar} — المُورّد`} value={row.supplied_by} onChange={(event) => set(index, { supplied_by: event.target.value })} /></td>
                  <td className="p-2"><Input data-testid="e9-supply-source" aria-label={`${row.label_ar} — المستند المصدر`} dir="ltr" value={row.source_document_key} onChange={(event) => set(index, { source_document_key: event.target.value })} /></td>
                  <td className="p-2 text-[10px] text-slate-500">{row.existingStatus ? CONTROL_STATUS_AR[row.existingStatus] : 'لم تُسجَّل'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && <Callout tone="red" title="تعذّر حفظ الأرقام">{error}</Callout>}
      </Modal>
    </div>
  )
}
