import { useState } from 'react'
import { Link } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import {
  Banknote, Landmark, Smartphone, Coins, Lock, Download, Store,
  CheckCircle2, AlertTriangle, ShieldAlert, Send, Undo2, Ban,
} from 'lucide-react'
import { Page, EmptyState, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Select } from '../../ui/Field'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { useReasonCodes } from '../../api/identity'
import {
  PAYMENT_CHANNEL_LABEL_AR,
  PAYMENT_CHANNELS,
  REQUIRED_CHANNEL_FIELDS,
  WALLET_PROVIDERS,
  useGeneratePaymentFile,
  useHeldPayments,
  useHoldPayment,
  usePaymentFileExport,
  usePaymentInstructions,
  usePaymentScopes,
  usePutPaymentChannelData,
  useRecallPaymentFile,
  useReleasePayment,
  useTransmitPaymentFile,
  useVoidPaymentFile,
  validateChannelData,
  type CreatePaymentFileResponse,
  type HeldPaymentRow,
  type PaymentChannel,
  type PaymentInstructionRow,
} from '../../api/payments'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { PAYMENT_INSTRUCTION_STATUS_LABEL_AR, WALLET_PROVIDER_LABEL_AR } from '@tajwal/contracts'
import { currentPeriod } from '../../lib/business-date'
import { saveFile } from '../../lib/save-file'

/**
 * P-10 «الصرف وتعليمات الدفع» — wired to the phase-5 `/payments` surface (spec §4,
 * §5 «P-10», §6.5: *"channel tabs from instructions; per-channel required-field
 * validation from the contracts' schemas; held list with suspense; hold/release with
 * the same-actor error surfaced; payment file generate/export/transmit/recall."*)
 *
 * The approved layout is kept and only the data source changed (PD-6). Every read is
 * a hook: the instruction list (`GET /payments`), the held list with suspense
 * (`GET /payments/held`), the reason-code vocabulary (`/reason-codes`, migration 0004)
 * and the four payment-file calls. Nothing sums or re-prices — money is the exact
 * string the server sent, rendered through `<Num kind="money">` (INV-5); the per-channel
 * editor validates with the contracts' OWN `validateChannelData` before any call
 * (PD-365) and renders a 422's `details.fields[]` inline (PD-178). Row counts come from
 * the envelope's `total_row_count` (PD-94), never from `rows.length`.
 *
 * Lazy targets: the toolbar hold/release controls and the file control exist before
 * their reads answer and resolve the target instruction at action time (re-reading the
 * held list if it has not loaded yet), so the page never assumes a fetch has settled.
 */

/** ASCII channel → icon; a closed record keyed by the wire code (PD-357). */
const CHANNEL_ICON: Record<PaymentChannel, React.ReactNode> = {
  bank: <Landmark className="w-3.5 h-3.5" />,
  exchange_house: <Store className="w-3.5 h-3.5" />,
  wallet: <Smartphone className="w-3.5 h-3.5" />,
  cash: <Coins className="w-3.5 h-3.5" />,
}

/** The instruction status vocabulary is closed (`PAYMENT_INSTRUCTION_STATUSES`); an
 *  unknown member is a typecheck error, never a fallback string. */
const STATUS_TONE: Record<PaymentInstructionRow['status'], Tone> = {
  incomplete: 'amber',
  normal: 'emerald',
  'موقف': 'red',
  'موقف_للمخالصة': 'purple',
  'تمت_المخالصة': 'slate',
  'transferred_على_راتبه': 'cyan',
}

/** Display labels for the contracts' required channel fields (the shape is theirs). */
const FIELD_LABEL_AR: Record<string, string> = {
  bank_id: 'البنك',
  iban: 'الآيبان',
  account_name: 'اسم الحساب',
  provider: 'المزوّد',
  phone: 'الهاتف',
  exchange_house: 'شركة الصرافة',
  recipient_reference: 'مرجع المستفيد',
  voucher_no: 'رقم السند',
  cashier_id: 'أمين الصندوق',
  signature_key: 'مفتاح التوقيع',
}

function fieldLabel(path: string): string {
  const field = path.split('.').at(-1) ?? path
  return FIELD_LABEL_AR[field] ?? 'حقل القناة'
}

function channelString(row: PaymentInstructionRow, field: string): string {
  const value = row.channel_data[field]
  return typeof value === 'string' ? value : ''
}

function baseChannelData(row: PaymentInstructionRow): Record<string, string> {
  const data: Record<string, string> = {}
  for (const field of REQUIRED_CHANNEL_FIELDS[row.channel]) data[field] = channelString(row, field)
  return data
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const instructionsPage = usePage('instructions')
  const heldPage = usePage('held')
  const [active, setActive] = useState<PaymentChannel>(PAYMENT_CHANNELS[0])
  const [selectedScope, setSelectedScope] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorRow, setEditorRow] = useState<PaymentInstructionRow | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [holdOpen, setHoldOpen] = useState(false)
  const [holdRow, setHoldRow] = useState<PaymentInstructionRow | null>(null)
  const [holdReason, setHoldReason] = useState('')
  const [recallReason, setRecallReason] = useState('')
  const [voidOpen, setVoidOpen] = useState(false)
  const [voidFileId, setVoidFileId] = useState<string | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [generated, setGenerated] = useState<CreatePaymentFileResponse | null>(null)

  const scopeQuery = usePaymentScopes()
  const availableScopes = scopeQuery.data?.scopes ?? []
  // The API orders these periods newest first; the current business month is only the empty-data fallback.
  const scopeOptions = availableScopes.length > 0 ? availableScopes : [currentPeriod()]
  const scope = selectedScope ?? scopeOptions[0] ?? currentPeriod()
  const activeChannel = active
  const instructionsQuery = usePaymentInstructions({ scope, channel: activeChannel, page: instructionsPage.page, limit: instructionsPage.limit })
  const channelTotalsQuery = usePaymentInstructions({ scope, page: 1, limit: 1 })
  const heldQuery = useHeldPayments({ scope, channel: activeChannel, page: heldPage.page, limit: heldPage.limit })
  // P5-FIX-17: the hold/recall reasons are the payroll domain's RC-P01/RC-P06 (the seed
  // registers no `disbursement` domain, so the dialog listed nothing and every hold was 422).
  const reasonCodesQuery = useReasonCodes('payroll')

  const hold = useHoldPayment()
  const release = useReleasePayment()
  const putChannelData = usePutPaymentChannelData()
  const generateFile = useGeneratePaymentFile()
  const exportFile = usePaymentFileExport()
  const transmitFile = useTransmitPaymentFile()
  const recallFile = useRecallPaymentFile()
  const voidFile = useVoidPaymentFile()

  const instructions = instructionsQuery.data?.rows ?? []
  const heldRows = heldQuery.data?.rows ?? []
  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  const counts: Record<PaymentChannel, number> = { bank: 0, cash: 0, exchange_house: 0, wallet: 0 }
  for (const channel of PAYMENT_CHANNELS) counts[channel] = channelTotalsQuery.data?.totals?.by_channel?.[channel]?.count ?? 0

  const currentRows = instructions
  const editorTarget = editorRow ?? currentRows[0] ?? null
  // E2E-R02-011: an instruction inside a file is frozen until that file is voided
  // (generated) or recalled (transmitted); the row carries the file's status so the editor
  // can say which path applies.
  const filedStatus = editorTarget?.payment_file_status ?? null
  const filedLocked = filedStatus === 'generated' || filedStatus === 'transmitted'
  // E2E-R02-015: `eligible_count` is the server's own count of normal, unfiled
  // instructions over the WHOLE scope+channel (never just this page) — «تصدير ملف الدفع»
  // must not offer an empty file. `undefined` (not loaded yet) is deliberately not
  // coalesced to 0 — the control disables on a CONFIRMED zero, never on a load in flight.
  const eligibleCount = instructionsQuery.data?.totals?.eligible_count
  // E2E-R02-014: a generated file's row goes stale when its settlement re-assembled from a
  // newer completed payroll run after the file was built — `amount` (frozen, PD-575) no
  // longer equals `settlement_net_payable` (live). The server is the rail (`transmit()`
  // refuses); this is the same check surfaced for the clerk.
  const staleFiledRows = currentRows.filter(
    (row) =>
      row.payment_file_status === 'generated'
      && row.settlement_net_payable != null
      && row.amount !== row.settlement_net_payable,
  )
  const fileIsStale = staleFiledRows.length > 0
  // E2E-R02-017: the file card and stale callout must survive a reload — `generated` only
  // exists in the session that built the file, so the live generated file is ALSO read from
  // the instruction rows (`payment_file_id` + `payment_file_status`, both server truth).
  const liveFileId =
    generated?.id
    ?? currentRows.find((row) => row.payment_file_status === 'generated' && row.payment_file_id)?.payment_file_id
    ?? null

  const tabs: TabDef[] = PAYMENT_CHANNELS.map((channel) => ({
    id: channel,
    label: PAYMENT_CHANNEL_LABEL_AR[channel],
    icon: CHANNEL_ICON[channel],
    badge: <span className="num text-[10px] font-bold text-slate-400">{counts[channel]}</span>,
  }))

  function openEditor(row: PaymentInstructionRow | null) {
    setEditorRow(row)
    setDraft({})
    setFormError(null)
    putChannelData.reset()
    setEditorOpen(true)
  }

  function saveChannelData() {
    if (!editorTarget) return
    setFormError(null)
    const data = { ...baseChannelData(editorTarget), ...draft }
    // The contracts' OWN predicate — the same one the server validates with (PD-365).
    const validation = validateChannelData(editorTarget.channel, data)
    if (!validation.ok) {
      setFormError(
        validation.missing.length > 0
          ? `حقول القناة المطلوبة ناقصة: ${validation.missing.map(fieldLabel).join('، ')}`
          : 'قيمة حقل غير صالحة لقناة الصرف — راجع صيغة الحقل (مثال: الهاتف 07xxxxxxxx)',
      )
      return
    }
    putChannelData.mutate({ id: editorTarget.id, body: { channel: editorTarget.channel, channel_data: data } })
  }

  async function confirmHold() {
    let target: PaymentInstructionRow | undefined = holdRow ?? currentRows[0]
    if (!target) {
      const reply = await instructionsQuery.refetch()
      target = reply.data?.rows[0]
    }
    if (!target) return
    hold.mutate(
      { id: target.id, body: { reason_code_id: holdReason } },
      { onSuccess: () => { setHoldOpen(false); setHoldRow(null); setHoldReason('') } },
    )
  }

  async function releaseFirstHeld() {
    let id: string | undefined = heldRows[0]?.instruction.id
    if (!id) {
      const reply = await heldQuery.refetch()
      id = reply.data?.rows[0]?.instruction.id
    }
    if (id) release.mutate(id)
  }

  function openVoid(fileId: string | null | undefined) {
    if (!fileId) return
    voidFile.reset()
    setVoidFileId(fileId)
    setVoidReason('')
    setVoidOpen(true)
  }

  function confirmVoid() {
    if (!voidFileId) return
    voidFile.mutate(
      { id: voidFileId, body: { reason_code_id: voidReason } },
      {
        onSuccess: () => {
          // The file is history now; drop the in-session «ملف مُنشأ» controls so the freed
          // instructions can be edited and filed again.
          if (generated?.id === voidFileId) setGenerated(null)
          setVoidOpen(false)
          setVoidFileId(null)
          setVoidReason('')
          setEditorOpen(false)
          setEditorRow(null)
        },
      },
    )
  }

  const channelError = putChannelData.error
  const detailFields = (channelError?.details.fields ?? []) as Array<{ path?: unknown; message?: unknown }>

  const heldCols: Col<HeldPaymentRow>[] = [
    {
      key: 'emp',
      header: 'الموظف / التسوية',
      sticky: true,
      render: (r) => (
        <div className="min-w-0">
          <div className="text-[11px] font-bold text-slate-800">{r.instruction.person_name_ar ?? '—'}</div>
          {r.instruction.master_job_number && <Code className="text-[10px] text-slate-500">{r.instruction.master_job_number}</Code>}
          <div className="text-[10px] text-slate-400">التسوية · {r.instruction.settlement_period_ref ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'سبب الحجز / الأمانات',
      render: (r) => <span className="text-[11px] text-slate-600">{r.suspense_balance?.reason ?? 'موقف للصرف'}</span>,
    },
    {
      key: 'amount',
      header: 'صافي التعليمات (مستبعد)',
      numeric: true,
      render: (r) => <Num kind="money" tone="bad" value={r.instruction.amount} />,
    },
    {
      key: 'suspense',
      header: 'رصيد الأمانات',
      numeric: true,
      render: (r) => r.suspense_balance
        ? <Num kind="money" tone="bad" value={r.suspense_balance.amount} />
        : <span className="text-slate-300">—</span>,
    },
    { key: 'by', header: 'طبّق الحجز', render: (r) => <span className="text-[10px] text-slate-500">{r.instruction.held_by_display_name ?? '—'}</span> },
    {
      key: 'release',
      header: 'رفع الحجز',
      align: 'center',
      render: (r) => (
        <Button
          data-testid={TESTIDS.p10.release}
          variant="ghost"
          className="!text-red-600 !text-[10px]"
          disabled={release.isPending}
          onClick={() => release.mutate(r.instruction.id)}
        >
          <Lock className="w-3 h-3" /> رفع الحجز
        </Button>
      ),
    },
  ]

  const instructionCols: Col<PaymentInstructionRow>[] = [
    {
      key: 'emp',
      header: 'الموظف / التسوية',
      sticky: true,
      render: (row) => (
        <div className="min-w-0">
          <div className="text-[11px] font-bold text-slate-800">{row.person_name_ar ?? '—'}</div>
          {row.master_job_number && <Code className="text-[10px] text-slate-500">{row.master_job_number}</Code>}
          <div className="text-[10px] text-slate-400">التسوية · {row.settlement_period_ref ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'صافي التعليمة',
      numeric: true,
      render: (row) => <Num kind="money" value={row.amount} />,
    },
    {
      key: 'status',
      header: 'الحالة',
      align: 'center',
      render: (row) => <Badge tone={STATUS_TONE[row.status]} dot>{PAYMENT_INSTRUCTION_STATUS_LABEL_AR[row.status]}</Badge>,
    },
    {
      key: 'data',
      header: 'بيانات القناة',
      render: (row) => (
        <div className="flex flex-col gap-0.5">
          {REQUIRED_CHANNEL_FIELDS[row.channel].map((field) => (
            <span key={field} className="text-[10px] text-slate-600">
              {fieldLabel(field)}: <Code>{channelString(row, field) || '—'}</Code>
            </span>
          ))}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'إجراء',
      align: 'center',
      render: (row) => (
        <div className="flex items-center justify-center gap-1">
          <Button data-testid={TESTIDS.p10.openEditor} variant="secondary" className="!text-[10px]" onClick={() => openEditor(row)}>بيانات القناة</Button>
          {row.status === 'موقف' ? (
            <Button
              data-testid={TESTIDS.p10.release}
              variant="ghost"
              className="!text-red-600 !text-[10px]"
              disabled={release.isPending}
              onClick={() => release.mutate(row.id)}
            >
              <Lock className="w-3 h-3" /> رفع الحجز
            </Button>
          ) : (
            <Button
              data-testid={TESTIDS.p10.hold}
              variant="ghost"
              className="!text-[10px]"
              onClick={() => { setHoldRow(row); setHoldOpen(true) }}
            >
              <Undo2 className="w-3 h-3" /> حجز
            </Button>
          )}
        </div>
      ),
    },
  ]

  const totalRowCount = instructionsQuery.data?.total_row_count ?? 0
  const heldRowCount = heldQuery.data?.total_row_count ?? 0
  const scopeInstructionCount = channelTotalsQuery.data?.total_row_count

  return (
    <Page
      screen={screen}
      icon={<Banknote className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="نطاق الملف">
            <ControlSelect data-testid={TESTIDS.p10.scope} value={scope} onChange={(e) => { setSelectedScope(e.target.value); instructionsPage.resetPage(); heldPage.resetPage() }}>
              {scopeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </ControlSelect>
          </Control>
          <Button data-testid={TESTIDS.p10.openEditor} variant="secondary" className="!text-[10px]" onClick={() => openEditor(null)}>
            بيانات القناة
          </Button>
          <Button data-testid={TESTIDS.p10.holdAll} variant="secondary" className="!text-[10px]" onClick={() => { setHoldRow(null); setHoldOpen(true) }}>
            إيقاف الصرف
          </Button>
          <Control label="تعليمات محمّلة"><Num kind="int" value={totalRowCount} /></Control>
          <Control label="القاعدة"><RefTag>FR-PAY-17 · INV-13/14</RefTag></Control>
        </>
      }
    >
      {/* DS-43 dialogs, rendered first inside the workspace so their controls are the
          first matching ones in document order while open. */}
      <Modal
        data-testid={TESTIDS.p10.editorDialog}
        open={editorOpen}
        onClose={() => { setEditorOpen(false); setEditorRow(null); setFormError(null); putChannelData.reset() }}
        title={<span>بيانات قناة الصرف — <Code>{editorTarget ? PAYMENT_CHANNEL_LABEL_AR[editorTarget.channel] : ''}</Code></span>}
        icon={<Smartphone className="w-4 h-4" />}
        refId="§2.16 · PD-365"
        footer={
          <>
            <Button data-testid={TESTIDS.p10.cancelChannel} variant="secondary" onClick={() => { setEditorOpen(false); setEditorRow(null); setFormError(null); putChannelData.reset() }}>إلغاء</Button>
            <Button data-testid={TESTIDS.p10.saveChannel} variant="primary" disabled={!editorTarget || putChannelData.isPending || filedLocked} onClick={saveChannelData}>حفظ البيانات</Button>
          </>
        }
      >
        {editorTarget && filedLocked && (
          <Callout
            tone="amber"
            icon={<Lock className="w-3.5 h-3.5" />}
            title={filedStatus === 'generated' ? 'التعليمة ضمن ملف دفع مُولَّد' : 'التعليمة ضمن ملف دفع أُرسل'}
          >
            {filedStatus === 'generated'
              ? 'لا يمكن تعديل بيانات القناة حتى يُلغى ملف الدفع المُولَّد — ألغِ الملف أولًا ثم عدّل وأعد التوليد.'
              : 'الملف أُرسل بالفعل؛ مسار التعديل هو استدعاء الملف أولًا ثم تعديل التعليمة.'}
            {filedStatus === 'generated' && (
              <div className="mt-1.5">
                <Button
                  variant="secondary"
                  className="!text-[10px]"
                  data-testid={TESTIDS.p10.voidFileEditor}
                  onClick={() => openVoid(editorTarget.payment_file_id)}
                >
                  <Ban className="w-3 h-3" /> إلغاء ملف الدفع
                </Button>
              </div>
            )}
          </Callout>
        )}
        {editorTarget && (
          <div className="grid grid-cols-2 gap-2">
            {REQUIRED_CHANNEL_FIELDS[editorTarget.channel].map((field) => (
              <label key={field} className="flex flex-col gap-0.5">
                <span className="text-[10px] font-semibold text-slate-600">
                  {fieldLabel(field)}
                </span>
                {field === 'provider' ? (
                  <Select
                    data-testid={TESTIDS.p10.channelField(field)}
                    disabled={filedLocked}
                    value={draft[field] ?? channelString(editorTarget, field)}
                    onChange={(e) => setDraft((d) => ({ ...d, [field]: e.target.value }))}
                  >
                    {WALLET_PROVIDERS.map((provider) => <option key={provider} value={provider}>{WALLET_PROVIDER_LABEL_AR[provider]}</option>)}
                  </Select>
                ) : (
                  <input
                    data-testid={TESTIDS.p10.channelField(field)}
                    className="fld !text-[11px]"
                    disabled={filedLocked}
                    value={draft[field] ?? channelString(editorTarget, field)}
                    onChange={(e) => setDraft((d) => ({ ...d, [field]: e.target.value }))}
                  />
                )}
              </label>
            ))}
          </div>
        )}
        <p className="text-[10px] text-slate-500">
          يُتحقَّق من الحقول بمخطط القناة نفسه في <Code>packages/contracts</Code> قبل الإرسال؛ القيمة الحاضرة غير الصالحة
          تجعل التعليمة غير مكتملة ولا تُصرف (PD-365).
        </p>
        {formError && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="رُفض محليًا قبل الإرسال — مخطط القناة نفسه">
            {formError}
          </Callout>
        )}
        {channelError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="رفض الخادم (422)">
            <div>{channelError.messageAr}</div>
            {detailFields.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {detailFields.map((field, index) => (
                  <li key={index} className="text-[10px]">
                    {fieldLabel(String(field.path ?? ''))}
                    {field.message ? <span> — {String(field.message)}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p10.holdDialog}
        open={holdOpen}
        onClose={() => { setHoldOpen(false); setHoldRow(null) }}
        title="حجز تعليمة دفع («موقف»)"
        icon={<Lock className="w-4 h-4" />}
        refId="FR-PAY-17(b) · INV-13"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => { setHoldOpen(false); setHoldRow(null) }}>إلغاء</Button>
            <Button data-testid={TESTIDS.p10.confirmHold} variant="danger" disabled={hold.isPending || !holdReason} onClick={confirmHold}>تأكيد الحجز</Button>
          </>
        }
      >
        <Callout tone="red" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="ما الذي يفعله الحجز">
          يُستبعد صافي التعليمة من كل ملف دفع ويُحوَّل إلى رصيد أمانات ظاهر، ويتطلّب رفعه فاعلاً آخر (INV-14).
        </Callout>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-bold text-slate-700">سبب الحجز <span className="text-red-500">*</span></span>
          <Select data-testid={TESTIDS.p10.holdReason} value={holdReason} onChange={(e) => setHoldReason(e.target.value)}>
            <option value="">— اختر سببًا —</option>
            {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </label>
        {hold.error && <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر الحجز">{hold.error.messageAr}</Callout>}
      </Modal>

      <Modal
        data-testid={TESTIDS.p10.voidDialog}
        open={voidOpen}
        onClose={() => { setVoidOpen(false); setVoidFileId(null); setVoidReason('') }}
        title="إلغاء ملف الدفع المُولَّد"
        icon={<Ban className="w-4 h-4" />}
        refId="E2E-R02-011"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setVoidOpen(false); setVoidFileId(null); setVoidReason('') }}>إلغاء</Button>
            <Button data-testid={TESTIDS.p10.confirmVoid} variant="danger" disabled={voidFile.isPending || !voidReason} onClick={confirmVoid}>تأكيد الإلغاء</Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="ما الذي يفعله إلغاء الملف">
          يُلغى الملف قبل إرساله: تتحرّر تعليماته لتعديل بيانات القناة وإعادة توليد الملف، ويبقى الملف سجلًا في السجل بلا حذف.
        </Callout>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-bold text-slate-700">سبب الإلغاء <span className="text-red-500">*</span></span>
          <Select data-testid={TESTIDS.p10.voidReason} value={voidReason} onChange={(e) => setVoidReason(e.target.value)}>
            <option value="">— اختر سببًا —</option>
            {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </label>
        {voidFile.error && <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إلغاء الملف">{voidFile.error.messageAr}</Callout>}
      </Modal>

      {scopeInstructionCount !== undefined && (
        <Callout
          data-testid={TESTIDS.p10.workflowGate}
          tone={scopeInstructionCount === 0 ? 'amber' : 'blue'}
          className="shrink-0"
          icon={scopeInstructionCount === 0 ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          title={scopeInstructionCount === 0 ? 'لا توجد تعليمات صرف في هذا الشهر' : 'ملفات الصرف تأتي بعد التسوية'}
        >
          {scopeInstructionCount === 0
            ? 'ارجع إلى التسوية واعتمدها من نسخة دفع مجمّدة. ستظهر تعليمات الصرف هنا بعد اعتماد التسوية.'
            : 'أكمل بيانات القناة وأنشئ ملفاً لكل قناة مستحقة في هذا النطاق. لا يصبح الإقفال جاهزاً حتى تغطي الملفات الحالية كل تعليمات التسوية الموجبة.'}
        </Callout>
      )}

      <Card className="shrink-0" refId="PRD-INV-13 · FR-PAY-17(b)" title="معادلة الاستبعاد — «موقف» حساب أمانات، يُستبعد من كل ملف دفع">
        <div className="grid grid-cols-3 gap-3">
          <KpiCard
            label="تعليمات الدفع (من الخادم)"
            value={<Num kind="int" value={totalRowCount} />}
            icon={<Banknote className="w-4 h-4" />}
            tone="blue"
            context={<Num value={channelTotalsQuery.data?.totals?.amount_total ?? '0.0000'} kind="money" />}
          />
          <KpiCard
            label="موقوفة «موقف» (من الخادم)"
            value={<Num kind="int" value={heldRowCount} />}
            icon={<Lock className="w-4 h-4" />}
            tone="red"
            context={<RowCount n={heldRowCount} label="صفوف الحجز" />}
          />
          <KpiCard
            label="ملف الدفع — الإجمالي المُخدَّم"
            value={generated ? <Num kind="money" tone="total" value={generated.total} /> : <span className="text-slate-400 text-sm">لم يُنشأ بعد</span>}
            icon={<CheckCircle2 className="w-4 h-4" />}
            tone="emerald"
            context={generated ? `عدد التعليمات: ${generated.instruction_count}` : 'يُولَّد من تعليمات القناة النشطة'}
          />
        </div>
        <div className="mt-3 border border-slate-200 rounded overflow-hidden">
          <div className="bg-slate-50 px-2.5 py-1 text-[10px] font-bold text-slate-500 border-b border-slate-200">توزيع التعليمات على القنوات (الأعداد من الخادم)</div>
          <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-x-reverse divide-slate-100">
            {PAYMENT_CHANNELS.map((channel) => (
              <div key={channel} className="p-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-500">{CHANNEL_ICON[channel]}{PAYMENT_CHANNEL_LABEL_AR[channel]}</div>
                <Num kind="int" value={counts[channel]} className="block text-xs font-bold mt-0.5" />
              </div>
            ))}
          </div>
        </div>
        <Callout tone="amber" className="mt-3" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لماذا هذه المعادلة ظاهرة صراحة">
          «موقف» هنا حساب أمانات فعلي: يُحسب صافي الكشف، يُستبعد من كل ملف دفع أدناه، ويُحوَّل لرصيد أمانات ظاهر — وليس وسمًا نصيًا داخل إجمالي واحد. ملف الدفع يستثنيه بحكم استعلامه (INV-13)، ورفع الحجز يتطلّب فاعلاً مختلفاً (INV-14).
        </Callout>
      </Card>

      <Card
        refId="FR-PAY-17(b) · PRD-INV-14"
        title={<span className="flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5 text-red-600" />قائمة «موقف» — الموظفون المحجوز صافيهم</span>}
        className="shrink-0 border-red-200"
        actions={
          heldRows.length === 0 ? (
            <Button data-testid={TESTIDS.p10.releaseFirst} variant="ghost" className="!text-red-600 !text-[10px]" disabled={release.isPending} onClick={releaseFirstHeld}>
              <Lock className="w-3 h-3" /> رفع الحجز
            </Button>
          ) : undefined
        }
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={heldRowCount} label="تعليمة موقوفة" />
            <Pager data-testid={TESTIDS.p10.heldPager} page={heldPage.page} limit={heldPage.limit} totalRowCount={heldRowCount} onPage={heldPage.setPage} />
          </div>
        )}
      >
        {heldRows.length === 0 ? (
          <EmptyState icon={<Lock className="w-5 h-5" />} title="لا تعليمات موقوفة في هذا النطاق" hint="تُقرأ القائمة من GET /payments/held مع أرصدة الأمانات." />
        ) : (
          <DataTable rowTestId={TESTIDS.p10.row} cols={heldCols} rows={heldRows} rowKey={(r) => r.instruction.id} totalRowCount={heldRowCount} totals={heldQuery.data?.totals} />
        )}
        {release.error && (
          <Callout tone="red" className="mt-2" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="مرفوض — فصل الصلاحيات (PRD-INV-14)">
            {release.error.messageAr}
          </Callout>
        )}
      </Card>

      <Tabs data-testid={TESTIDS.p10.channelTabs} className="shrink-0" tabs={tabs.map((tab) => ({ ...tab, testId: TESTIDS.p10.channelTab }))} active={activeChannel} onChange={(id) => { setActive(id as PaymentChannel); instructionsPage.resetPage(); heldPage.resetPage() }} />

      <Card
        className="shrink-0"
        title={<span className="flex items-center gap-1.5">{CHANNEL_ICON[activeChannel]}{PAYMENT_CHANNEL_LABEL_AR[activeChannel]} — تعليمات الدفع</span>}
        refId="FR-PAY-17"
        actions={
          <div className="flex items-center gap-2">
            {generated && (
              <>
                <Badge tone="emerald" dot>ملف مُنشأ</Badge>
                <Num kind="int" value={generated.instruction_count} className="text-[11px]" />
                <Num kind="money" value={generated.total} tone="total" className="text-[11px]" />
              </>
            )}
            {!generated && (
              <div className="flex items-center gap-2">
                <Button
                  data-testid={TESTIDS.p10.export}
                  variant="primary"
                  icon={<Download className="w-3.5 h-3.5" />}
                  disabled={generateFile.isPending || eligibleCount === 0}
                  onClick={() => generateFile.mutate({ scope, channel: activeChannel }, { onSuccess: (reply) => setGenerated(reply) })}
                >
                  تصدير ملف الدفع
                </Button>
                {eligibleCount === 0 && (
                  <span data-testid={TESTIDS.p10.noEligible} className="text-[10px] text-slate-500">
                    لا تعليمات مؤهلة للتصدير في هذا النطاق والقناة (عادية وغير مُدرجة في ملف)
                  </span>
                )}
              </div>
            )}
          </div>
        }
      >
        {currentRows.length === 0 ? (
          <EmptyState icon={CHANNEL_ICON[activeChannel]} title={`لا تعليمات على قناة «${PAYMENT_CHANNEL_LABEL_AR[activeChannel]}» في هذا النطاق`} />
        ) : (
          <DataTable rowTestId={TESTIDS.p10.row} cols={instructionCols} rows={currentRows} rowKey={(row) => row.id} totals={instructionsQuery.data?.totals} totalRowCount={totalRowCount} />
        )}

        {liveFileId && fileIsStale && (
          <Callout
            data-testid={TESTIDS.p10.staleFile}
            tone="red"
            className="mt-2"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title="ملف الدفع لا يطابق آخر احتساب"
          >
            أعاد احتساب الرواتب تجميع تسوية ضمن هذا الملف بعد توليده — ألغِ الملف وأعد التوليد لتصدير الصافي الحالي.
          </Callout>
        )}
        {liveFileId && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
            <Button
              variant="secondary"
              icon={<Download className="w-3.5 h-3.5" />}
              disabled={exportFile.isPending}
              data-testid={TESTIDS.p10.exportFile}
              onClick={() =>
                exportFile.mutate(liveFileId, {
                  onSuccess: (file) => saveFile(file.blob, file.fileName ?? `payment-file-${liveFileId}.csv`),
                })
              }
            >
              تصدير (تنزيل)
            </Button>
            <Button data-testid={TESTIDS.p10.transmitFile} variant="secondary" icon={<Send className="w-3.5 h-3.5" />} disabled={transmitFile.isPending || fileIsStale} onClick={() => transmitFile.mutate(liveFileId)}>
              إرسال
            </Button>
            <Select data-testid={TESTIDS.p10.recallReason} className="!py-1 !text-[11px]" value={recallReason} onChange={(e) => setRecallReason(e.target.value)}>
              <option value="">— سبب الاستدعاء —</option>
              {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
            </Select>
            <Button
              data-testid={TESTIDS.p10.recall}
              variant="danger"
              className="!text-[11px]"
              disabled={recallFile.isPending || !recallReason}
              onClick={() => recallFile.mutate({ id: liveFileId, body: { reason_code_id: recallReason } })}
            >
              استدعاء
            </Button>
            <Button
              variant="danger"
              className="!text-[11px]"
              disabled={voidFile.isPending}
              data-testid={TESTIDS.p10.voidFile}
              onClick={() => openVoid(liveFileId)}
            >
              <Ban className="w-3 h-3" /> إلغاء الملف
            </Button>
            {exportFile.isSuccess && (
              <span className="text-[10px] text-emerald-700 flex items-center gap-1" role="status">
                <CheckCircle2 className="w-3 h-3" /> تم تنزيل ملف الدفع
              </span>
            )}
            {exportFile.error && (
              <span className="text-[10px] text-red-600 flex items-center gap-1" role="alert">
                <AlertTriangle className="w-3 h-3" /> تعذّر تنزيل ملف الدفع — {exportFile.error.messageAr}
              </span>
            )}
          </div>
        )}

        {generateFile.error && (
          <Callout data-testid={TESTIDS.p10.error} tone="red" className="mt-2" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر توليد ملف الدفع">
            {generateFile.error.details.reason === 'payroll_run_stale_allowance' ? (
              <span data-testid={TESTIDS.p10.staleFile}>تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> ثم أعد توليد ملف الدفع.</span>
            ) : generateFile.error.details.reason === 'payroll_run_stale_leave_correction' ? (
              <span data-testid={TESTIDS.p10.staleFile}>صُحّحت إجازة معتمدة بعد آخر احتساب. أعد احتساب الرواتب في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> ثم أعد توليد ملف الدفع.</span>
            ) : generateFile.error.details.reason === 'payroll_run_input_changed_after_freeze' ? (
              <span data-testid={TESTIDS.p10.outdatedFrozenRefusal}>تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة وجمّدها في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link>، ثم أنشئ ملف الصرف.</span>
            ) : ['payroll_transmitted_difference_acknowledgement_required', 'payroll_transmitted_difference_already_disbursed'].includes(String(generateFile.error.details.reason ?? '')) ? (
              <span data-testid={TESTIDS.p10.transmittedDifferenceRefusal}>{generateFile.error.messageAr}</span>
            ) : generateFile.error.messageAr}
          </Callout>
        )}

        {transmitFile.error && (
          <Callout data-testid={TESTIDS.p10.outdatedFrozenTransmitRefusal} tone="red" className="mt-2" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إرسال ملف الصرف">
            {transmitFile.error.details.reason === 'payroll_run_input_changed_after_freeze' ? (
              <span>تغيّرت بيانات الرواتب بعد تجميد النسخة. ألغِ ملف الصرف المُنشأ بسبب موثّق، ثم أعد احتساب نسخة دفع جديدة وجمّدها في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> وأنشئ ملفاً جديداً.</span>
            ) : ['payroll_transmitted_difference_acknowledgement_required', 'payroll_transmitted_difference_already_disbursed'].includes(String(transmitFile.error.details.reason ?? '')) ? (
              <span data-testid={TESTIDS.p10.transmittedDifferenceTransmitRefusal}>{transmitFile.error.messageAr}</span>
            ) : transmitFile.error.messageAr}
          </Callout>
        )}

        <div className="flex items-center justify-between gap-3 mt-1">
          <RowCount n={totalRowCount} label="تعليمة في النطاق" />
          <Pager data-testid={TESTIDS.p10.pager} page={instructionsPage.page} limit={instructionsPage.limit} totalRowCount={totalRowCount} onPage={instructionsPage.setPage} />
        </div>
      </Card>
    </Page>
  )
}
