import { useState } from 'react'
import {
  Tags, Copy, AlertTriangle, CalendarRange, AlarmClockCheck, ListChecks, Lock, GitCompare,
} from 'lucide-react'
import { HOUR_CLASSES, clonePriceListSchema, priceListItemsSchema } from '@tajwal/contracts'
import type { HourClass, PriceListItemInput, PriceListStatus } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import {
  compareMoneyStrings, useClients, useClonePriceList, useCommercialContracts, useGradesOfTitles,
  usePriceListItems, usePriceLists, useReplacePriceListItems,
} from '../../api/org'
import { useJobTitles } from '../../api/lookups'
import type { PriceListItemDiffRow, PriceListItemRow, PriceListItemsDiff, PriceListRow } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-4 «قوائم الأسعار» (spec §4 · §5, gate.md §3 check 9).
 *
 * CONVENTIONS §4's «no bulk change without a preview» wearing a screen. The matrix editor
 * posts the WHOLE matrix to `?preview=true` first, shows what moved, and writes nothing
 * until a human confirms — the flag is a query parameter and not a body field precisely
 * so it cannot be forgotten, and the same payload is posted twice so the two calls differ
 * in nothing but the flag.
 *
 * An ACTIVE list is immutable: a rate the client agreed to and has been invoiced against
 * is not a field to leave open and refuse. DS-59 — disabled cells and a «مقفل» badge,
 * never an error after the click — and *clone* is the way through, which copies every
 * item across where `POST /price-lists` would open an empty list phase 7 reports as a
 * billing gap on every bucket.
 *
 * Every rate is the exact decimal STRING the server sent, from the database to the pixel
 * (INV-5). `Number("2.6250")` renders "2.625"; at ten thousand billed hours that is 250
 * JOD, on a rate nobody edited. The premium-inversion warning (PRD-INV-16 / BR-3)
 * compares those strings by VALUE — `'13.0000' < '5.2000'` is true as TEXT, and a card
 * that rises the whole way up would raise a false alarm on every supervisor row.
 */

const STATUS_LABEL_AR: Record<PriceListStatus, string> = {
  draft: 'مسودة',
  active: 'سارية',
  superseded: 'مستبدلة',
}

const STATUS_TONE: Record<PriceListStatus, 'slate' | 'emerald'> = {
  draft: 'slate',
  active: 'emerald',
  superseded: 'slate',
}

/** The BILLING hour classes (`HOUR_CLASSES` in the contracts) — not the pay palette. */
const HOUR_CLASS_LABEL_AR: Record<HourClass, string> = {
  regular: 'أساسي',
  overtime: 'إضافي',
  overtime_holiday: 'إضافي على عطلة',
  rest_pay: 'بدل راحة',
  holiday_unworked: 'عطلة غير مشتغلة',
  non_labor: 'غير عمالة',
}

/** Classes a rate below basic is a premium inversion on (BR-3). */
const PREMIUM_CLASSES: HourClass[] = ['overtime', 'overtime_holiday', 'rest_pay', 'holiday_unworked']

const CHANGE_LABEL_AR: Record<PriceListItemDiffRow['change'], string> = {
  added: 'مضافة',
  changed: 'معدّلة',
  removed: 'محذوفة',
}

const CHANGE_TONE: Record<PriceListItemDiffRow['change'], 'emerald' | 'blue' | 'red'> = {
  added: 'emerald',
  changed: 'blue',
  removed: 'red',
}

type MatrixRow = { billingTitleId: string; gradeId: string }

const cellKey = (row: MatrixRow, hourClass: HourClass) =>
  `${row.billingTitleId}|${row.gradeId}|${hourClass}`

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState<string>()
  const [contractId, setContractId] = useState<string>()
  const [selectedListId, setSelectedListId] = useState<string>()
  const [edits, setEdits] = useState<Record<string, string>>({})

  const clientsQuery = useClients()
  const clients = clientsQuery.data?.rows ?? []
  const client = clients.find((c) => c.id === clientId) ?? clients[0]

  const contractsQuery = useCommercialContracts(client?.id)
  const contracts = contractsQuery.data?.rows ?? []
  const contract = contracts.find((c) => c.id === contractId) ?? contracts[0]

  const listsQuery = usePriceLists(contract?.id)
  const lists = listsQuery.data?.rows ?? []
  const selectedList: PriceListRow | undefined = lists.find((l) => l.id === selectedListId) ?? lists[0]
  const locked = selectedList !== undefined && selectedList.status !== 'draft'

  const itemsQuery = usePriceListItems(selectedList?.id)
  const items = itemsQuery.data?.rows ?? []

  const jobTitlesQuery = useJobTitles()
  const jobTitles = jobTitlesQuery.data?.rows ?? []

  // The matrix axis: one row per (billing title × grade) the SERVER priced, in the order
  // it sent them. Nothing is invented for a cell there is no row for — an unpriced bucket
  // is a billing gap phase 7 reports, not a zero.
  const matrixRows: MatrixRow[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const key = `${item.billing_title_id}|${item.grade_id}`
    if (seen.has(key)) continue
    seen.add(key)
    matrixRows.push({ billingTitleId: item.billing_title_id, gradeId: item.grade_id })
  }

  const grades = useGradesOfTitles(Array.from(new Set(matrixRows.map((row) => row.billingTitleId))))

  const itemAt = (row: MatrixRow, hourClass: HourClass): PriceListItemRow | undefined =>
    items.find(
      (item) =>
        item.billing_title_id === row.billingTitleId &&
        item.grade_id === row.gradeId &&
        item.hour_class === hourClass,
    )

  const rateOf = (row: MatrixRow, hourClass: HourClass): string =>
    edits[cellKey(row, hourClass)] ?? itemAt(row, hourClass)?.unit_rate ?? ''

  const titleName = (id: string) => jobTitles.find((t) => t.id === id)?.name_ar ?? '—'
  const gradeName = (id: string) => grades.byId.get(id)?.code ?? ''

  /** BR-3 — decimal comparison, never lexicographic. */
  function inversionsOf(row: MatrixRow): HourClass[] {
    const basic = rateOf(row, 'regular')
    if (basic === '') return []
    return PREMIUM_CLASSES.filter((hourClass) => {
      const rate = rateOf(row, hourClass)
      return rate !== '' && compareMoneyStrings(rate, basic) < 0
    })
  }

  const warningRows = matrixRows.filter((row) => inversionsOf(row).length > 0)

  /** The whole matrix, as the bare array `priceListItemsSchema` takes. */
  function buildPayload(): PriceListItemInput[] {
    const payload: PriceListItemInput[] = []
    for (const row of matrixRows) {
      for (const hourClass of HOUR_CLASSES) {
        const rate = rateOf(row, hourClass)
        if (rate === '') continue
        payload.push({
          billing_title_id: row.billingTitleId,
          grade_id: row.gradeId,
          hour_class: hourClass,
          unit_rate: rate,
          uom: itemAt(row, hourClass)?.uom ?? 'hour',
        })
      }
    }
    return payload
  }

  // ── the preview → confirm cycle ────────────────────────────────────────────
  const replaceItems = useReplacePriceListItems()
  const [diffOpen, setDiffOpen] = useState(false)
  const [diff, setDiff] = useState<PriceListItemsDiff | null>(null)
  /** The EXACT payload that was previewed — the apply must resend it unchanged. */
  const [previewed, setPreviewed] = useState<PriceListItemInput[] | null>(null)
  const [payloadError, setPayloadError] = useState<string>()

  function reviewChanges() {
    if (!selectedList || locked) return
    const payload = buildPayload()
    const parsed = priceListItemsSchema.safeParse(payload)
    if (!parsed.success) {
      setPayloadError('راجع الأسعار: كل خلية سعر عشري موجب بأربع خانات على الأكثر، وخلية واحدة لكل مسمى × درجة × صنف ساعة')
      return
    }
    setPayloadError(undefined)
    setPreviewed(payload)
    replaceItems.mutate(
      { listId: selectedList.id, items: payload, mode: 'preview' },
      {
        onSuccess: (preview) => {
          setDiff(preview)
          setDiffOpen(true)
        },
      },
    )
  }

  function applyChanges() {
    if (!selectedList || !previewed) return
    replaceItems.mutate(
      { listId: selectedList.id, items: previewed, mode: 'apply' },
      {
        onSuccess: () => {
          setDiffOpen(false)
          setDiff(null)
          setPreviewed(null)
          setEdits({})
        },
      },
    )
  }

  // ── clone (the only way through an active list) ────────────────────────────
  const clonePriceList = useClonePriceList()
  const [cloneOpen, setCloneOpen] = useState(false)
  const [cloneFrom, setCloneFrom] = useState('')
  const [cloneError, setCloneError] = useState<string>()

  function openClone() {
    setCloneFrom('')
    setCloneError(undefined)
    clonePriceList.reset()
    setCloneOpen(true)
  }

  function submitClone() {
    if (!selectedList) return
    const parsed = clonePriceListSchema.safeParse({ valid_from: cloneFrom })
    if (!parsed.success) {
      setCloneError('تاريخ السريان مطلوب — الزوج (الرمز، تاريخ السريان) هو ما يفرّق بين نسختي القائمة')
      return
    }
    setCloneError(undefined)
    clonePriceList.mutate(
      { id: selectedList.id, body: parsed.data },
      {
        onSuccess: (created) => {
          setCloneOpen(false)
          setSelectedListId(created.id)
          setEdits({})
        },
      },
    )
  }

  // ── the two tables ─────────────────────────────────────────────────────────

  const listCols: Col<PriceListRow>[] = [
    {
      key: 'code', header: 'قائمة الأسعار', sticky: true,
      render: (list) => (
        <div className="min-w-0">
          <Code className="font-bold text-slate-800">{list.code}</Code>
          {list.cloned_from_id && <div className="text-[10px] text-slate-400">منسوخة عن نسخة سابقة</div>}
        </div>
      ),
    },
    {
      key: 'range', header: 'السريان',
      render: (list) => (
        <span className="text-[11px] flex items-center gap-1">
          <Code>{fmtDate(list.valid_from)}</Code>
          <span className="text-slate-300">→</span>
          {list.valid_to
            ? <Code>{fmtDate(list.valid_to)}</Code>
            : <span className="text-emerald-600 font-semibold">مفتوح</span>}
        </span>
      ),
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (list) => (
        <span className="flex items-center justify-center gap-1">
          <Badge tone={STATUS_TONE[list.status]} dot={list.status === 'active'}>{STATUS_LABEL_AR[list.status]}</Badge>
          {list.status !== 'draft' && <Badge tone="slate">مقفل</Badge>}
        </span>
      ),
    },
  ]

  const matrixCols: Col<MatrixRow>[] = [
    {
      key: 'title', header: 'المسمى الفوتري', sticky: true,
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-slate-800">{titleName(row.billingTitleId)}</span>
            {gradeName(row.gradeId) && <Badge tone="slate" mono>{gradeName(row.gradeId)}</Badge>}
            {inversionsOf(row).length > 0 && <AlertTriangle className="w-3 h-3 text-red-500" />}
          </div>
        </div>
      ),
    },
    ...HOUR_CLASSES.map((hourClass): Col<MatrixRow> => ({
      key: hourClass,
      header: HOUR_CLASS_LABEL_AR[hourClass],
      numeric: true,
      render: (row) => {
        const value = rateOf(row, hourClass)
        const inverted = inversionsOf(row).includes(hourClass)
        return (
          <input
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={value}
            disabled={locked}
            onChange={(e) => {
              if (locked) return
              setEdits((prev) => ({ ...prev, [cellKey(row, hourClass)]: e.target.value }))
            }}
            className={cn(
              'num font-bold w-[76px] text-left bg-transparent border rounded px-1 py-0.5',
              'focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:text-slate-500 disabled:bg-slate-50',
              inverted ? 'border-red-300 bg-red-50'
                : hourClass === 'regular' ? 'border-blue-200 bg-blue-50/50'
                  : 'border-transparent hover:border-slate-300',
            )}
          />
        )
      },
    })),
  ]

  const diffCols: Col<PriceListItemDiffRow>[] = [
    { key: 'title', header: 'المسمى الفوتري', render: (row) => <span className="font-semibold">{titleName(row.billing_title_id)}</span> },
    { key: 'grade', header: 'الدرجة', render: (row) => <Badge tone="slate" mono>{gradeName(row.grade_id) || '—'}</Badge> },
    { key: 'class', header: 'صنف الساعة', render: (row) => HOUR_CLASS_LABEL_AR[row.hour_class] },
    {
      key: 'before', header: 'السعر قبل', numeric: true,
      render: (row) => row.unit_rate_before ? <Num value={row.unit_rate_before} tone="muted" /> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'after', header: 'السعر بعد', numeric: true,
      render: (row) => row.unit_rate_after ? <Num value={row.unit_rate_after} bold /> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'change', header: 'نوع التغيير', align: 'center',
      render: (row) => <Badge tone={CHANGE_TONE[row.change]}>{CHANGE_LABEL_AR[row.change]}</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Tags className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="العميل">
            <ControlSelect
              value={client?.id ?? ''}
              onChange={(e) => { setClientId(e.target.value); setContractId(undefined); setSelectedListId(undefined); setEdits({}) }}
            >
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="العقد التجاري">
            <ControlSelect
              value={contract?.id ?? ''}
              onChange={(e) => { setContractId(e.target.value); setSelectedListId(undefined); setEdits({}) }}
            >
              {contracts.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
            </ControlSelect>
          </Control>
          <span className="mr-auto" />
          {(listsQuery.isFetching || itemsQuery.isFetching) && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card
          title="قوائم الأسعار" icon={<Tags className="w-3.5 h-3.5" />} refId="§3.2.1"
          className="w-[380px] shrink-0" bodyClass="p-0"
          footer={<RowCount n={listsQuery.data?.total_row_count ?? 0} label="قائمة" />}
        >
          {listsQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قوائم الأسعار" className="m-3">
              {listsQuery.error.messageAr || listsQuery.error.messageEn}
            </Callout>
          ) : lists.length === 0 ? (
            <EmptyState title="لا توجد قوائم أسعار لهذا العقد" hint={listsQuery.isPending ? 'جارٍ التحميل…' : undefined} />
          ) : (
            <DataTable
              cols={listCols} rows={lists} rowKey={(list) => list.id}
              onRowClick={(list) => { setSelectedListId(list.id); setEdits({}) }}
              selectedKey={selectedList?.id}
            />
          )}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={
              <span className="flex items-center gap-2">
                مصفوفة الأسعار — <Code>{selectedList?.code ?? '—'}</Code>
                <Badge tone="slate">مؤرَّخ بالسريان</Badge>
                {locked && <Badge tone="slate"><Lock className="w-2.5 h-2.5" />مقفل</Badge>}
              </span>
            }
            icon={<CalendarRange className="w-3.5 h-3.5" />}
            refId="§3.2.1 · FR-BIL-6"
            actions={
              <span className="flex items-center gap-2">
                <Button
                  variant="primary" icon={<GitCompare className="w-3.5 h-3.5" />}
                  disabled={locked || matrixRows.length === 0 || replaceItems.isPending}
                  onClick={reviewChanges}
                >
                  مراجعة التغييرات
                </Button>
                <Button
                  variant="secondary" icon={<Copy className="w-3.5 h-3.5" />}
                  disabled={!selectedList} onClick={openClone}
                >
                  نسخ إلى قائمة جديدة بتاريخ سريان
                </Button>
              </span>
            }
            footer={<RowCount n={itemsQuery.data?.total_row_count ?? 0} label="خلية سعرية" />}
          >
            {locked && (
              <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="قائمة سارية — غير قابلة للتعديل" right={<RefTag>INV-15</RefTag>} className="mb-3">
                الأسعار في هذه القائمة اتفق عليها العميل وفُوتر عليها. تغيير أي سعر يكون بنسخ القائمة إلى مسودة جديدة بتاريخ سريان، لا بتحرير هذه.
              </Callout>
            )}

            <div className="grid grid-cols-3 gap-3 mb-3">
              <KpiCard
                label="مسميات فوترية مسعّرة"
                value={<Num value={matrixRows.length} kind="int" />}
                icon={<ListChecks className="w-4 h-4" />} tone="blue"
                context={contract ? `للعقد ${contract.code}` : '—'}
              />
              <KpiCard
                label="أصناف الساعات"
                value={<Num value={HOUR_CLASSES.length} kind="int" />}
                icon={<AlarmClockCheck className="w-4 h-4" />} tone="slate"
                context="مجموعة الفوترة المغلقة"
              />
              <KpiCard
                label="تحذيرات انعكاس العلاوة"
                value={<Num value={warningRows.length} kind="int" />}
                icon={<AlertTriangle className="w-4 h-4" />}
                tone={warningRows.length > 0 ? 'red' : 'emerald'}
                context="PRD-INV-16 · BR-3"
              />
            </div>

            {warningRows.length > 0 && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تحذير انعكاس العلاوة" right={<RefTag>PRD-INV-16 · BR-3</RefTag>} className="mb-3">
                <Num value={warningRows.length} kind="int" bold /> مسمى فوتري فيه صنف ساعة إضافي بسعر أقل من السعر الأساسي — لا يُرفض تلقائياً (قد يكون شرطاً تعاقدياً)، لكنه يستوجب إقراراً صريحاً قبل الاعتماد.
              </Callout>
            )}

            {payloadError && (
              <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُرسل المصفوفة" className="mb-3">
                {payloadError}
              </Callout>
            )}

            {itemsQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل بنود القائمة">
                {itemsQuery.error.messageAr || itemsQuery.error.messageEn}
              </Callout>
            ) : matrixRows.length === 0 ? (
              <EmptyState
                title="لا توجد بنود سعرية في هذه القائمة"
                hint={itemsQuery.isPending
                  ? 'جارٍ التحميل…'
                  : 'لم يُسعَّر أي مسمى فوتري بعد. الخلية غير الموجودة فجوة فوترة تُبلَّغ في المرحلة السابعة، لا سعر صفر.'}
              />
            ) : (
              <DataTable cols={matrixCols} rows={matrixRows} rowKey={(row) => `${row.billingTitleId}|${row.gradeId}`} dense />
            )}
          </Card>
        </div>
      </div>

      {/* ── the preview modal: nothing is written until this is confirmed ──── */}
      <Modal
        open={diffOpen && diff !== null}
        onClose={() => setDiffOpen(false)}
        title="مراجعة تغييرات المصفوفة قبل الحفظ"
        icon={<GitCompare className="w-4 h-4" />}
        refId={selectedList?.code}
        width="max-w-4xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDiffOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={applyChanges} disabled={replaceItems.isPending}>تأكيد الحفظ</Button>
          </>
        }
      >
        {replaceItems.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="رفض الخادم حفظ المصفوفة">
            {replaceItems.error.messageAr || replaceItems.error.messageEn}
          </Callout>
        )}
        {diff && (
          <>
            <Callout tone="blue" title="ما الذي سيتغيّر" right={<RefTag>CONVENTIONS §4</RefTag>}>
              <span className="flex items-center gap-3 flex-wrap">
                <span>مضافة <Num value={diff.totals.added} kind="int" bold /></span>
                <span>معدّلة <Num value={diff.totals.changed} kind="int" bold /></span>
                <span>محذوفة <Num value={diff.totals.removed} kind="int" bold /></span>
                <span>دون تغيير <Num value={diff.totals.unchanged} kind="int" bold /> خلية</span>
              </span>
            </Callout>
            {diff.rows.length === 0 ? (
              <EmptyState title="لا توجد تغييرات في هذه المصفوفة" />
            ) : (
              <DataTable cols={diffCols} rows={diff.rows} rowKey={(row) => `${row.billing_title_id}|${row.grade_id}|${row.hour_class}`} dense />
            )}
            <RowCount n={diff.total_row_count} label="تغيير" />
            <p className="text-[11px] text-slate-500">
              الحذف ليس تفصيلاً: الخلية المحذوفة تتوقف عن التسعير، وتُبلَّغ في المرحلة السابعة كفجوة فوترة على فاتورة الشهر التالي.
            </p>
          </>
        )}
      </Modal>

      {/* ── clone ─────────────────────────────────────────────────────────── */}
      <Modal
        open={cloneOpen} onClose={() => setCloneOpen(false)}
        title="نسخ إلى قائمة جديدة بتاريخ سريان" icon={<Copy className="w-4 h-4" />}
        refId={selectedList?.code}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloneOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Copy className="w-3.5 h-3.5" />} onClick={submitClone} disabled={clonePriceList.isPending}>إنشاء النسخة</Button>
          </>
        }
      >
        {clonePriceList.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء النسخة">
            {clonePriceList.error.messageAr || clonePriceList.error.messageEn}
          </Callout>
        )}
        <Field label="ساري اعتباراً من" required error={cloneError} hint="تُنسخ كل بنود القائمة المصدر كنقطة بداية للمسودة الجديدة">
          <Input type="date" numeric value={cloneFrom} onChange={(e) => setCloneFrom(e.target.value)} />
        </Field>
        <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
          النسخة تحتفظ برمز القائمة المصدر؛ الزوج (الرمز، تاريخ السريان) هو ما يفرّق بين النسختين. إنشاء قائمة جديدة فارغة شيء آخر تماماً: كل خلية فيها فجوة فوترة.
        </div>
      </Modal>
    </Page>
  )
}
