import { useMemo, useState } from 'react'
import { TESTIDS } from '../../../testids'
import { ClipboardPaste, Eye, Info, PenLine, Plus, Trash2, ArrowLeftRight, Link2, AlertTriangle } from 'lucide-react'
import type { DeclarationRow, ImportDeclarationInput } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Field, Input, Textarea } from '../../../ui/Field'
import { Callout } from '../../../ui/Card'
import { Code } from '../../../ui/Num'
import { messageOf } from '../../../lib/api-errors'
import type { ApiError } from '../../../api/client'
import {
  blankRow, buildBody, checkRows, isBlank, looksLikeDuty, mergePasted, parsePaste, rowsFromStored,
  type EditorRow, type Scope,
} from './declaration-editor'

/**
 * R-9's «إدخال إعلان العميل» — the client's monthly declaration typed or pasted in, for the
 * (contract, department, period) the page's toolbar already names. The modal has no scope
 * control of its own, so what it previews is always the scope on screen.
 *
 * It ends at «معاينة»: the page sends the preview, keeps THAT body, and «تأكيد الاستيراد»
 * posts it unchanged (CONVENTIONS §4). Mapping a code onto a pattern is not here — it is
 * the mapping table's, after the confirm (س62).
 */

const COLUMN_HINTS = {
  code: 'الرمز كما يكتبه العميل: D، N، OFF… حروف وأرقام فقط، بلا *',
  duty: 'اختياري — ساعات*ورديات كما يكتبها العميل، مثل 12*2 أو 6*1',
  heads: 'عدد الموظفين الذين يعلنهم العميل على هذا الرمز',
}

export type ScopeLabels = { client: string; contract: string; site: string; department: string }

export function DeclarationEditorModal({
  scope, labels, stored, pending, error, onPreview, onClose,
}: {
  scope: Scope
  labels: ScopeLabels
  /** What is stored for this scope and period — the table starts from it. */
  stored: readonly DeclarationRow[]
  pending: boolean
  error: ApiError | null
  onPreview: (body: ImportDeclarationInput) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<EditorRow[]>(() => rowsFromStored(stored))
  const [batchRef, setBatchRef] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [skipped, setSkipped] = useState<string[]>([])
  const [attempted, setAttempted] = useState(false)

  const check = useMemo(() => checkRows(scope, rows, batchRef), [scope, rows, batchRef])
  const showErrors = attempted

  // Import adds and updates; it never deletes. A stored code missing from the table stays.
  const kept = useMemo(() => {
    const inTable = new Set(rows.filter((row) => !isBlank(row)).map((row) => row.code.trim()))
    return stored.filter((row) => !inTable.has(row.declared_shift_code))
  }, [rows, stored])

  function update(key: string, patch: Partial<EditorRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  function remove(key: string) {
    setRows((current) => {
      const next = current.filter((row) => row.key !== key)
      return next.length === 0 ? [blankRow()] : next
    })
  }

  function addPasted() {
    const parsed = parsePaste(pasteText)
    setSkipped(parsed.skipped)
    if (parsed.rows.length > 0) {
      setRows((current) => mergePasted(current, parsed.rows))
      setPasteText('')
    }
  }

  function preview() {
    setAttempted(true)
    if (!check.ok) return
    onPreview(buildBody(scope, rows, batchRef))
  }

  const serverFields = fieldErrorsOf(error)
  const filledRows = rows.filter((row) => !isBlank(row))

  return (
    <Modal
      data-testid={TESTIDS.r9.editor}
      open
      onClose={onClose}
      width="max-w-4xl"
      icon={<PenLine className="w-4 h-4" />}
      title="إدخال إعلان العميل"
      refId="FR-ROS-8"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button data-testid={TESTIDS.r9.preview} variant="primary" onClick={preview} disabled={pending} icon={<Eye className="w-3.5 h-3.5" />}>
            {pending ? 'جارٍ التحضير…' : 'معاينة'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1.5" aria-label="نطاق الإعلان">
        <span>العميل: <b>{labels.client}</b></span>
        <span>العقد: <b>{labels.contract}</b></span>
        <span>الموقع: <b>{labels.site}</b></span>
        <span>القسم: <b>{labels.department}</b></span>
        <span>الفترة: <Code>{scope.period}</Code></span>
      </div>

      <Callout tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="رمز العميل غير سلسلة الدوام">
        <b>رمز العميل</b> هو اسم الوردية في كشف العميل (D، N، OFF). <b>سلسلة الدوام</b> هي الساعات والورديات بصيغة
        ساعات*ورديات (<Code>12*2</Code> = ١٢ ساعة، ورديتان). إن كتب العميل <Code>12*2</Code> وحدها فهي سلسلة دوام:
        ضعها في «سلسلة الدوام» واكتب في «رمز العميل» الرمز الذي يقابلها (مثل D).
      </Callout>

      <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="الاستيراد يضيف ويعدّل فقط — لا يحذف">
        حذف صف من هذا الجدول لا يحذف الرمز من الإعلان المحفوظ: الرموز الجديدة تُضاف، والموجودة يُحدَّث عدد موظفيها
        وسلسلة دوامها، وأي رمز محفوظ غير مذكور هنا يبقى كما هو.
        {kept.length > 0 && (
          <div className="mt-1" data-testid={TESTIDS.r9.dialogKeptCodes}>
            رموز محفوظة ليست في الجدول وستبقى:{' '}
            {kept.map((row) => <Code key={row.id} className="mx-0.5">{row.declared_shift_code}</Code>)}
          </div>
        )}
      </Callout>

      <div className="border border-slate-200 rounded overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-2 py-1 text-right w-8">#</th>
              <th className="px-2 py-1 text-right">رمز العميل<div className="font-normal text-[10px] text-slate-400">{COLUMN_HINTS.code}</div></th>
              <th className="px-2 py-1 text-right">سلسلة الدوام<div className="font-normal text-[10px] text-slate-400">{COLUMN_HINTS.duty}</div></th>
              <th className="px-2 py-1 text-right">عدد الموظفين المعلن<div className="font-normal text-[10px] text-slate-400">{COLUMN_HINTS.heads}</div></th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const errors = showErrors ? check.rows.get(row.key) ?? {} : {}
              const n = index + 1
              return (
                <tr key={row.key} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-1 text-slate-400 num">{n}</td>
                  <td className="px-2 py-1">
                    <Input
                      data-testid={TESTIDS.r9.code}
                      aria-label={`رمز العميل — الصف ${n}`}
                      value={row.code}
                      dir="ltr"
                      onChange={(e) => update(row.key, { code: e.target.value })}
                      className={errors.code ? 'border-red-400' : undefined}
                    />
                    {errors.code && <span className="block text-[10px] text-red-600 mt-0.5">{errors.code}</span>}
                    {looksLikeDuty(row.code) && !row.duty.trim() && (
                      <button
                        type="button"
                        className="mt-0.5 text-[10px] text-blue-700 hover:underline inline-flex items-center gap-1"
                        onClick={() => update(row.key, { duty: row.code.trim(), code: '' })}
                      >
                        <ArrowLeftRight className="w-3 h-3" />نقل إلى سلسلة الدوام
                      </button>
                    )}
                  </td>
                  <td className="px-2 py-1">
                    <Input
                      data-testid={TESTIDS.r9.duty}
                      aria-label={`سلسلة الدوام — الصف ${n}`}
                      value={row.duty}
                      dir="ltr"
                      placeholder="12*2"
                      onChange={(e) => update(row.key, { duty: e.target.value })}
                      className={errors.duty ? 'border-red-400' : undefined}
                    />
                    {errors.duty && <span className="block text-[10px] text-red-600 mt-0.5">{errors.duty}</span>}
                  </td>
                  <td className="px-2 py-1">
                    <Input
                      numeric
                      data-testid={TESTIDS.r9.heads}
                      aria-label={`عدد الموظفين المعلن — الصف ${n}`}
                      value={row.heads}
                      inputMode="numeric"
                      onChange={(e) => update(row.key, { heads: e.target.value })}
                      className={errors.heads ? 'border-red-400' : undefined}
                    />
                    {errors.heads && <span className="block text-[10px] text-red-600 mt-0.5">{errors.heads}</span>}
                  </td>
                  <td className="px-1 py-1">
                    <button type="button" aria-label={`حذف الصف ${n}`} onClick={() => remove(row.key)} className="text-slate-400 hover:text-red-600 p-1">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="flex items-center justify-between px-2 py-1 border-t border-slate-100">
          <Button data-testid={TESTIDS.r9.addRow} variant="secondary" onClick={() => setRows((current) => [...current, blankRow()])} icon={<Plus className="w-3.5 h-3.5" />}>
            إضافة صف
          </Button>
          <span className="text-[11px] text-slate-500">{filledRows.length} رمز في الدفعة</span>
        </div>
      </div>

      {showErrors && check.batch.map((message) => (
        <div key={message} className="text-[11px] text-red-600">{message}</div>
      ))}

      <Field
        label="لصق من Excel"
        hint="انسخ الأعمدة من كشف العميل والصقها هنا: رمز العميل، ثم سلسلة الدوام (اختياري)، ثم عدد الموظفين المعلن — سطر لكل رمز. سطر العناوين يُتجاهل، والرمز الموجود في الجدول تُستبدل قيمه."
      >
        <Textarea
          aria-label="لصق من Excel"
          dir="ltr"
          rows={4}
          value={pasteText}
          placeholder={'D\t12*2\t24\nN\t6*1\t8\nOFF\t\t6'}
          onChange={(e) => setPasteText(e.target.value)}
        />
      </Field>
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={addPasted} disabled={!pasteText.trim()} icon={<ClipboardPaste className="w-3.5 h-3.5" />}>
          إضافة الصفوف الملصوقة
        </Button>
        {skipped.length > 0 && (
          <span className="text-[11px] text-amber-700">
            {skipped.length} سطر لم يُفهم ولم يُضف: {skipped.map((line, i) => <Code key={i} className="mx-0.5">{line}</Code>)}
          </span>
        )}
      </div>

      <Field label="مرجع الدفعة (اختياري)" hint="مرجع كشف العميل أو اسم ملفه — يظهر في «دفعة الاستيراد»">
        <Input aria-label="مرجع الدفعة" value={batchRef} maxLength={64} onChange={(e) => setBatchRef(e.target.value)} />
      </Field>

      <div className="text-[11px] text-slate-500 flex items-center gap-1">
        <Link2 className="w-3 h-3" />
        لا يُربط أي رمز بنمط داخلي هنا: بعد «تأكيد الاستيراد» تظهر الرموز الجديدة «غير مربوطة» في جدول الربط، والربط القائم لا يتغيّر.
      </div>

      {error && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="رفض الخادم المعاينة">
          {messageOf(error)}
          {serverFields.map((f, i) => (
            <div key={i} className="mt-1">{rowLabelOf(f.path)} — {f.message_ar || f.message_en}</div>
          ))}
        </Callout>
      )}
    </Modal>
  )
}

function fieldErrorsOf(error?: ApiError | null): { path: string; message_ar?: string; message_en?: string }[] {
  const fields = (error?.details as { fields?: unknown } | undefined)?.fields
  return Array.isArray(fields)
    ? fields.filter((f): f is { path: string; message_ar?: string; message_en?: string } => typeof f === 'object' && f !== null && 'path' in f)
    : []
}

const FIELD_LABELS: Record<string, string> = {
  declared_shift_code: 'رمز العميل',
  duty_string: 'سلسلة الدوام',
  declared_headcount: 'عدد الموظفين المعلن',
}

/** `rows.2.duty_string` → «الصف 3 — سلسلة الدوام»; the numbering counts filled rows, as sent. */
function rowLabelOf(path: string): string {
  const [head, index, field] = path.split('.')
  if (head === 'rows' && index !== undefined && /^\d+$/.test(index)) {
    return `الصف ${Number(index) + 1}${field ? ` — ${FIELD_LABELS[field] ?? '—'}` : ''}`
  }
  return FIELD_LABELS[path.split('.').at(-1) ?? ''] ?? '—'
}
