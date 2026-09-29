import { useMemo, useState } from 'react'
import { ClipboardPaste, AlertTriangle } from 'lucide-react'
import type {
  ApplyOpeningBalancePasteResponse,
  OpeningBalancePasteDiffResponse,
  OpeningBalancePasteMapping,
  OpeningBalancePasteRequest,
  OpeningBalancePlanRow,
} from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Field, Select, Textarea } from '../../../ui/Field'
import { Callout } from '../../../ui/Card'
import { Code } from '../../../ui/Num'
import { CHANNEL_AR, KIND_AR, KIND_ORDER, PASTE_FIELDS, PASTE_UNIT_AR, migrationErrorAr, pasteFindingAr } from './vocab'

/**
 * The paste workbench (spec §5): a mapping step, then the SERVER's stored diff (A-7).
 * Nothing is applied here — the diff is a preview the second call commits, and the
 * errors/warnings are exactly the ones the server classified (its stable code mapped
 * to Arabic, never its English prose).
 */

type Mapping = OpeningBalancePasteMapping

const fieldSpec = (field: string) => PASTE_FIELDS.find((entry) => entry.field === field)

/** The default mapping is a valid one: job_number (identifier) + amount (JOD) + voucher (text). */
const DEFAULT_MAPPING: Mapping = {
  A: { field: 'job_number', unit: 'identifier' },
  B: { field: 'amount', unit: 'JOD' },
  C: { field: 'voucher_no', unit: 'text' },
}

/** Columns the operator can map — the sheet's own column labels (L1: headers never select a semantic). */
const COLUMNS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']

/**
 * The pasted rows, positionally: a leading tab is an EMPTY cell and a blank line is a
 * ROW (only the textarea's own trailing newline is dropped), so the diff's row numbers
 * match the sheet's (L3/L8).
 */
function parseRows(text: string): string[][] {
  if (text === '') return []
  const lines = text.split(/\r?\n/)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((line) => line.split('\t'))
}

export function PasteDialog({
  open, batchId, locked, onClose, onPreview, onApply, onDone,
}: {
  open: boolean
  batchId: string
  locked: boolean
  onClose: () => void
  onPreview: (request: OpeningBalancePasteRequest) => Promise<OpeningBalancePasteDiffResponse>
  onApply: (diffId: string) => Promise<ApplyOpeningBalancePasteResponse>
  onDone: (diff: OpeningBalancePasteDiffResponse, result: ApplyOpeningBalancePasteResponse) => void
}) {
  const [step, setStep] = useState<'mapping' | 'diff'>('mapping')
  const [kind, setKind] = useState<OpeningBalancePlanRow['kind']>('advance_plan')
  const [mapping, setMapping] = useState<Mapping>(DEFAULT_MAPPING)
  const [editing, setEditing] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [diff, setDiff] = useState<OpeningBalancePasteDiffResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const rows = useMemo(() => parseRows(text), [text])

  const fieldLabel = (field: string) => fieldSpec(field)?.labelAr ?? 'حقل آخر'
  const unitLabel = (unit: string) => PASTE_UNIT_AR[unit] ?? 'وحدة أخرى'
  const valueLabel = (field: string, value: unknown) => {
    if (field === 'disbursed_channel' && typeof value === 'string') {
      return CHANNEL_AR[value as keyof typeof CHANNEL_AR] ?? 'قناة صرف أخرى'
    }
    return String(value)
  }

  /** Choose a field: its first accepted unit; an empty choice REMOVES the column (never ''). */
  const setColumn = (column: string, field: string) => {
    setMapping((current) => {
      const next = { ...current }
      if (field === '') delete next[column]
      else next[column] = { field, unit: fieldSpec(field)?.units[0] ?? 'text' }
      return next
    })
  }

  const setUnit = (column: string, unit: string) => {
    setMapping((current) => {
      const entry = current[column]
      if (!entry) return current
      return { ...current, [column]: { field: entry.field, unit } }
    })
  }

  const reset = () => {
    setStep('mapping')
    setDiff(null)
    setError(null)
    setText('')
  }

  const close = () => {
    reset()
    onClose()
  }

  const preview = async () => {
    setError(null)
    setBusy(true)
    try {
      const result = await onPreview({ kind, mapping, rows })
      setDiff(result)
      setStep('diff')
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  const apply = async () => {
    if (!diff) return
    setError(null)
    setBusy(true)
    try {
      const result = await onApply(diff.diff_id)
      onDone(diff, result)
      reset()
      onClose()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  const ignored = diff?.sheet_totals_ignored ?? []

  if (!open) return null

  return (
    <div role="dialog" aria-label="لصق من Excel" data-testid="e9-paste-dialog">
      <Modal
        open={open}
        onClose={close}
        title={step === 'mapping' ? 'لصق من Excel — ربط الأعمدة' : 'لصق من Excel — الفروقات'}
        icon={<ClipboardPaste className="w-4 h-4" />}
        width="max-w-4xl"
        footer={
          step === 'mapping' ? (
            <>
              <Button variant="ghost" onClick={close}>إلغاء</Button>
              <Button data-testid="e9-paste-preview" variant="primary" onClick={() => void preview()} disabled={busy || locked}>
                معاينة الفروقات
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setStep('mapping')}>رجوع للربط</Button>
              <Button data-testid="e9-paste-apply" variant="primary" onClick={() => void apply()} disabled={busy || locked}>
                تطبيق
              </Button>
            </>
          )
        }
      >
        {batchId && step === 'mapping' && (
          <div className="space-y-3">
            <Callout tone="slate" title="الورقة نفسها لا تختار المعنى — أنت تربط كل عمود">
              تُقرأ الصفوف كما لصقتها، ويُطابق الموظف بالرقم الوظيفي لا بالاسم. إجماليات الورقة تُرفض وتُعرض في الفروقات.
            </Callout>
            <Field label="نوع الأرصدة في هذه الورقة">
              <Select data-testid="e9-paste-kind" value={kind} onChange={(event) => setKind(event.target.value as OpeningBalancePlanRow['kind'])}>
                {KIND_ORDER.map((entry) => <option key={entry} value={entry}>{KIND_AR[entry]}</option>)}
              </Select>
            </Field>
            <div className="border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="p-2 text-right font-semibold">العمود</th>
                    <th className="p-2 text-right font-semibold">الحقل</th>
                    <th className="p-2 text-right font-semibold">الوحدة</th>
                    <th className="p-2 text-right font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {COLUMNS.filter((column) => mapping[column] || editing === column).map((column) => (
                    <tr key={column} className="border-t border-slate-100">
                      <td className="p-2"><Code>{column}</Code></td>
                      <td className="p-2">
                        {editing === column ? (
                          <Select
                            data-testid={`e9-paste-field-${column}`}
                            autoFocus
                            value={mapping[column]?.field ?? ''}
                            onChange={(event) => setColumn(column, event.target.value)}
                          >
                            <option value="">— غير مربوط —</option>
                            {PASTE_FIELDS.map((option) => (
                              <option key={option.field} value={option.field}>{option.labelAr}</option>
                            ))}
                          </Select>
                        ) : (
                          <span className="font-semibold text-slate-700">{mapping[column] ? fieldLabel(mapping[column]!.field) : '—'}</span>
                        )}
                      </td>
                      <td className="p-2">
                        {editing === column ? (
                          <Select data-testid={`e9-paste-unit-${column}`} value={mapping[column]?.unit ?? ''} onChange={(event) => setUnit(column, event.target.value)}>
                            {(fieldSpec(mapping[column]?.field ?? '')?.units ?? []).map((unit) => (
                              <option key={unit} value={unit}>{unitLabel(unit)}</option>
                            ))}
                          </Select>
                        ) : (
                          <span className="text-slate-500">{mapping[column] ? unitLabel(mapping[column]!.unit) : '—'}</span>
                        )}
                      </td>
                      <td className="p-2 text-center">
                        {editing === column
                          ? <Button data-testid={`e9-paste-done-${column}`} variant="ghost" onClick={() => setEditing(null)}>تم</Button>
                          : <Button data-testid={`e9-paste-edit-${column}`} variant="ghost" onClick={() => setEditing(column)}>تغيير</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button data-testid="e9-paste-add-column" variant="secondary" onClick={() => setEditing(COLUMNS.find((column) => !mapping[column]) ?? null)}>
              إضافة عمود
            </Button>
            <Field label="الصفوف الملصوقة" hint="كل سطر صف؛ الأعمدة مفصولة بعلامة تبويب كما تنسخ من Excel.">
              <Textarea
                data-testid="e9-paste-text"
                aria-label="الصفوف الملصوقة"
                value={text}
                onChange={(event) => setText(event.target.value)}
                className="min-h-[120px] num"
                dir="ltr"
              />
            </Field>
          </div>
        )}

        {step === 'diff' && diff && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-100 border border-red-300" /> صف فيه خطأ لا يُطبَّق</span>
              <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-100 border border-amber-300" /> تحذير يُطبَّق مع التنبيه</span>
            </div>
            <div className="border border-slate-200 rounded overflow-auto max-h-[46vh]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="p-2 text-right font-semibold">الصف</th>
                    <th className="p-2 text-right font-semibold">الموظف</th>
                    <th className="p-2 text-right font-semibold">القيم</th>
                    <th className="p-2 text-right font-semibold">تحذيرات</th>
                    <th className="p-2 text-right font-semibold">أخطاء</th>
                  </tr>
                </thead>
                <tbody>
                  {diff.rows.map((row) => {
                    const hasError = row.errors.length > 0
                    const hasWarning = row.warnings.length > 0
                    // The server sends `{person_id, job_number, name_ar, name_en}` (paste/diff.ts:483-488).
                    const person = row.person as { job_number?: string; name_ar?: string; name_en?: string } | null
                    return (
                      <tr
                        key={row.row_number}
                        data-testid="e9-paste-diff-row"
                        data-row-key={row.row_number}
                        className={[
                          'border-t border-slate-100 align-top',
                          hasError ? 'bg-red-50 text-red-900' : '',
                          hasWarning ? 'bg-amber-50/70 text-amber-900' : '',
                        ].filter(Boolean).join(' ')}
                      >
                        <td className="p-2"><span className="num">{row.row_number}</span></td>
                        <td className="p-2">
                          {person && (person.name_ar || person.job_number)
                            ? (
                              <span className="flex flex-col gap-0.5">
                                <span className="font-semibold text-slate-700">{person.name_ar ?? person.name_en ?? '—'}</span>
                                {person.job_number && <Code className="text-[10px] text-slate-400">{person.job_number}</Code>}
                              </span>
                            )
                            : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="p-2">
                          <span className="flex flex-col gap-0.5">
                            {Object.entries(row.values).map(([field, entry]) => (
                              <span key={field} className="flex items-center gap-1.5">
                                <span className="text-[10px] text-slate-500">{fieldLabel(field)}</span>
                                <span className="num">{valueLabel(field, entry.value)}</span>
                                <span className="text-[10px] text-slate-400">{unitLabel(entry.unit)}</span>
                              </span>
                            ))}
                          </span>
                        </td>
                        <td className="p-2">
                          {row.warnings.length > 0
                            ? row.warnings.map((message, index) => (
                              <span key={index} className="block">{pasteFindingAr(row.warning_codes?.[index], message)}</span>
                            ))
                            : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="p-2">
                          {row.errors.length > 0
                            ? row.errors.map((message, index) => (
                              <span key={index} className="block">{pasteFindingAr(row.error_codes?.[index], message)}</span>
                            ))
                            : <span className="text-slate-300">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="border border-slate-200 rounded p-2.5">
                <div className="micro">إجمالي النظام عن الصفوف المقروءة</div>
                <div className="mt-1 flex flex-col gap-0.5">
                  {Object.entries(diff.computed_totals).map(([field, entry]) => (
                    <span key={field} className="flex items-center gap-1.5 text-xs">
                      <span className="text-[10px] text-slate-500">{fieldLabel(field)}</span>
                      <Code className="font-bold">{entry.value}</Code>
                      <span className="text-[10px] text-slate-400">{unitLabel(entry.unit)}</span>
                    </span>
                  ))}
                </div>
              </div>
              <div className="border border-amber-300 bg-amber-50 rounded p-2.5">
                <div className="micro flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> إجماليات الورقة — مهملة</div>
                <div className="mt-1 flex flex-col gap-1">
                  {ignored.map((total) => (
                    <span key={total.row_number} className="flex items-center gap-1.5 text-xs flex-wrap">
                      <span className="text-[10px] text-slate-500">{total.raw_text}</span>
                      {Object.entries(total.totals).map(([field, entry]) => (
                        <span key={field} className="flex items-center gap-1">
                          <Code className="font-bold">{entry.value}</Code>
                          <span className="text-[10px] text-slate-400">{unitLabel(entry.unit)}</span>
                        </span>
                      ))}
                    </span>
                  ))}
                  {ignored.length === 0 && <span className="text-[11px] text-slate-500">لا توجد إجماليات في الورقة.</span>}
                </div>
              </div>
            </div>
          </div>
        )}

        {error !== null && <Callout tone="red" title="تعذّر إتمام اللصق">{migrationErrorAr(error)}</Callout>}
      </Modal>
    </div>
  )
}
