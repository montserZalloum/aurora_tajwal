import { useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  Tags, Copy, AlertTriangle, CalendarRange, AlarmClockCheck, ListChecks, Lock, GitCompare, Plus, BadgeCheck, Info,
} from 'lucide-react'
import {
  HOUR_CLASSES, clonePriceListSchema, createPriceListSchema, priceListItemsSchema, updatePriceListSchema,
} from '@tajwal/contracts'
import type { HourClass, PriceListItemInput, PriceListStatus } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { cn } from '../../lib/utils'
import { normalizeDecimalInput } from '../../lib/numeric-input'
import {
  compareMoneyStrings, useClients, useClonePriceList, useCommercialContracts, useCreatePriceList,
  useGradesOfTitles, usePriceListItems, usePriceLists, useReplacePriceListItems, useUpdatePriceList,
} from '../../api/org'
import { useJobTitles } from '../../api/lookups'
import { usePage } from '../../api/query-plumbing'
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
 * `POST /price-lists` is still on the screen, for the one case clone cannot cover: a
 * contract's FIRST list. It opens empty, and a draft grows rows through the (title ×
 * grade) adder — a row is a local axis entry until its cells carry rates, and the same
 * preview → confirm cycle writes them. Activation is `PUT /price-lists/{id}` with
 * `status: 'active'`, behind its own confirmation, because it is the one click after
 * which every cell is locked.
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

type MatrixRow = { billingTitleId: string; gradeId: string | null }

const cellKey = (row: MatrixRow, hourClass: HourClass) =>
  `${row.billingTitleId}|${row.gradeId ?? ''}|${hourClass}`

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState<string>()
  const [contractId, setContractId] = useState<string>()
  const [selectedListId, setSelectedListId] = useState<string>()
  const [edits, setEdits] = useState<Record<string, string>>({})
  /** (title × grade) rows added on screen and not yet priced on the server. */
  const [addedRows, setAddedRows] = useState<MatrixRow[]>([])
  const { page, limit, setPage, resetPage } = usePage()

  /** Everything local to ONE list's matrix — dropped whenever another list is shown. */
  function resetMatrix() {
    setEdits({})
    setAddedRows([])
  }

  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clients = clientsQuery.data?.rows ?? []
  const client = clients.find((c) => c.id === clientId) ?? clients[0]

  const contractsQuery = useCommercialContracts(client?.id, undefined, { page: 1, limit: 500 })
  const contracts = contractsQuery.data?.rows ?? []
  const contract = contracts.find((c) => c.id === contractId) ?? contracts[0]

  const listsQuery = usePriceLists(contract?.id, { page, limit })
  const lists = listsQuery.data?.rows ?? []
  const seriesListsQuery = usePriceLists(contract?.id)
  const seriesLists = seriesListsQuery.data?.rows ?? []
  const selectedList: PriceListRow | undefined = lists.find((l) => l.id === selectedListId) ?? lists[0]
  const locked = selectedList !== undefined && selectedList.status !== 'draft'

  // The matrix is a bounded child table: one price list's title × grade × hour-class
  // grid is intentionally loaded as a single 500-row read, with no second pager.
  const itemsQuery = usePriceListItems(selectedList?.id, { page: 1, limit: 500 })
  const items = itemsQuery.data?.rows ?? []

  const jobTitlesQuery = useJobTitles({ page: 1, limit: 500 })
  const jobTitles = jobTitlesQuery.data?.rows ?? []

  // The matrix axis: one row per (billing title × grade/all-grades) the SERVER priced, in the order
  // it sent them, then the rows added on screen for this draft. Nothing is invented for a
  // cell there is no row for — an unpriced bucket is a billing gap phase 7 reports, not a
  // zero — and an added row is empty cells until somebody types a rate into them.
  const matrixRows: MatrixRow[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const key = `${item.billing_title_id}|${item.grade_id ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    matrixRows.push({ billingTitleId: item.billing_title_id, gradeId: item.grade_id })
  }
  for (const row of addedRows) {
    const key = `${row.billingTitleId}|${row.gradeId ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    matrixRows.push(row)
  }

  // ── the (title × grade) adder for a draft ──────────────────────────────────
  const [adderTitleId, setAdderTitleId] = useState('')
  const [adderGradeId, setAdderGradeId] = useState('')
  const billingTitles = jobTitles.filter((t) => t.is_billing_title && t.archived_at === null)

  // The adder's title rides along in the same fan-out, so its grades are read the way
  // every other title's are — per title, never global.
  const grades = useGradesOfTitles(
    Array.from(new Set([...matrixRows.map((row) => row.billingTitleId), ...(adderTitleId ? [adderTitleId] : [])])),
  )
  const adderGrades = Array.from(grades.byId.values())
    .filter((g) => g.job_title_id === adderTitleId && g.archived_at === null)
    .sort((a, b) => a.sort_order - b.sort_order)
  const adderDuplicate = seen.has(`${adderTitleId}|${adderGradeId}`)

  function addRow() {
    if (!adderTitleId || adderDuplicate) return
    setAddedRows((prev) => [...prev, { billingTitleId: adderTitleId, gradeId: adderGradeId || null }])
    setAdderGradeId('')
  }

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
  const gradeName = (id: string | null) => id === null ? 'كل الدرجات' : grades.byId.get(id)?.name_ar ?? ''
  const gradeCode = (id: string | null) => id === null ? undefined : grades.byId.get(id)?.code

  /** BR-3 — decimal comparison, never lexicographic. */
  function inversionsOf(row: MatrixRow): HourClass[] {
    const basic = rateOf(row, 'regular')
    if (basic === '') return []
    return PREMIUM_CLASSES.filter((hourClass) => {
      const rate = rateOf(row, hourClass)
      return rate !== '' && compareMoneyStrings(rate, basic) < 0
    })
  }

  const inversionCount = itemsQuery.data?.totals.inversion_count ?? 0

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
    if (payload.length === 0) {
      // `priceListItemsSchema` is `.min(1)`, and a matrix of added rows with no rate
      // typed yet is exactly that — the schema's message would blame the cells' format.
      setPayloadError('لا توجد أسعار لإرسالها — أدخل سعراً واحداً على الأقل في الصفوف المضافة')
      return
    }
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
          resetMatrix()
        },
      },
    )
  }

  // ── a contract's FIRST list (everything after it is a clone) ───────────────
  const createPriceList = useCreatePriceList()
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({ seriesId: '', nameAr: '', validFrom: '', validTo: '' })
  const [createError, setCreateError] = useState<string>()

  function openCreate() {
    setCreateForm({ seriesId: '', nameAr: '', validFrom: '', validTo: '' })
    setCreateError(undefined)
    createPriceList.reset()
    setCreateOpen(true)
  }

  function submitCreate() {
    if (!contract) return
    const parsed = createPriceListSchema.safeParse({
      commercial_contract_id: contract.id,
      ...(createForm.seriesId ? { series_id: createForm.seriesId } : {}),
      name_ar: createForm.nameAr.trim(),
      valid_from: createForm.validFrom,
      valid_to: createForm.validTo === '' ? null : createForm.validTo,
      status: 'draft',
    })
    if (!parsed.success) {
      setCreateError('راجع الاسم وتاريخ السريان، ويجب أن يسبق تاريخ السريان تاريخ الانتهاء إن وُجد')
      return
    }
    setCreateError(undefined)
    createPriceList.mutate(parsed.data, {
      onSuccess: (created) => {
        setCreateOpen(false)
        setSelectedListId(created.id)
        resetMatrix()
      },
    })
  }

  // ── activation: the click after which every cell is locked ─────────────────
  const updatePriceList = useUpdatePriceList()
  const [activateOpen, setActivateOpen] = useState(false)
  const dirty = Object.keys(edits).length > 0

  function openActivate() {
    updatePriceList.reset()
    setActivateOpen(true)
  }

  function submitActivate() {
    if (!selectedList || locked || dirty) return
    // A full-body PUT (`updatePriceListSchema`): the header exactly as the server has it,
    // with only the status moved. Anything else on the row is not this button's to change.
    const parsed = updatePriceListSchema.safeParse({
      name_ar: selectedList.name_ar,
      valid_from: selectedList.valid_from,
      valid_to: selectedList.valid_to,
      status: 'active',
    })
    if (!parsed.success) return
    updatePriceList.mutate(
      { id: selectedList.id, body: parsed.data },
      { onSuccess: () => setActivateOpen(false) },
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
          resetMatrix()
        },
      },
    )
  }

  // ── the two tables ─────────────────────────────────────────────────────────

  const listCols: Col<PriceListRow>[] = [
    {
      key: 'name_ar', header: 'قائمة الأسعار', sticky: true,
      render: (list) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800">{list.name_ar}</div>
          <div className="text-[10px] text-slate-500">{fmtDate(list.valid_from)} → {list.valid_to ? fmtDate(list.valid_to) : 'مفتوحة'}</div>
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
            <span className="flex items-center gap-1.5">
              <span>{gradeName(row.gradeId) || '—'}</span>
              {gradeName(row.gradeId) && gradeCode(row.gradeId) && gradeName(row.gradeId) !== gradeCode(row.gradeId) && <Badge tone="slate" mono>{gradeCode(row.gradeId)}</Badge>}
            </span>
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
            aria-label={`${HOUR_CLASS_LABEL_AR[hourClass]} — دينار لكل ساعة`}
            value={value}
            disabled={locked}
            onChange={(e) => {
              if (locked) return
              // A text field kept numeric by hand: Arabic digits fold to Western, and
              // anything that is not a decimal never reaches the edit.
              setEdits((prev) => ({ ...prev, [cellKey(row, hourClass)]: normalizeDecimalInput(e.target.value) }))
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
    { key: 'grade', header: 'الدرجة', render: (row) => <span className="flex items-center gap-1.5">{gradeName(row.grade_id) || '—'}{gradeCode(row.grade_id) && gradeName(row.grade_id) !== gradeCode(row.grade_id) && <Badge tone="slate" mono>{gradeCode(row.grade_id)}</Badge>}</span> },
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
              onChange={(e) => { setClientId(e.target.value); setContractId(undefined); setSelectedListId(undefined); resetMatrix(); resetPage() }}
            >
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="العقد التجاري">
            <ControlSelect
              value={contract?.id ?? ''}
              onChange={(e) => { setContractId(e.target.value); setSelectedListId(undefined); resetMatrix(); resetPage() }}
            >
              {contracts.map((c) => <option key={c.id} value={c.id}>{commercialContractLabel(c, client?.name_ar ?? 'عقد تجاري', contracts)}</option>)}
            </ControlSelect>
          </Control>
          {(clientsQuery.truncated || contractsQuery.truncated || jobTitlesQuery.truncated) && (
            <span className="text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>
          )}
          <span className="mr-auto" />
          {(listsQuery.isFetching || itemsQuery.isFetching) && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card
          title="قوائم الأسعار" icon={<Tags className="w-3.5 h-3.5" />} refId="§3.2.1"
          className="w-[380px] shrink-0" bodyClass="p-0"
          actions={
            <Button variant="secondary" icon={<Plus className="w-3.5 h-3.5" />} disabled={!contract} onClick={openCreate}>
              قائمة جديدة
            </Button>
          }
          footer={
            <div className="flex items-center justify-between gap-2">
              <RowCount n={listsQuery.data?.total_row_count ?? 0} label="قائمة" />
              <Pager
                page={page}
                limit={limit}
                totalRowCount={listsQuery.data?.total_row_count ?? 0}
                onPage={setPage}
              />
            </div>
          }
        >
          {listsQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قوائم الأسعار" className="m-3">
              {listsQuery.error.messageAr || listsQuery.error.messageEn}
            </Callout>
          ) : lists.length === 0 ? (
            <EmptyState title="لا توجد قوائم أسعار لهذا العقد" hint={contract && !listsQuery.data ? 'جارٍ التحميل…' : undefined} />
          ) : (
            <DataTable
              cols={listCols} rows={lists} rowKey={(list) => list.id}
              rowTestId={TESTIDS.a4.row}
              onRowClick={(list) => { setSelectedListId(list.id); resetMatrix() }}
              selectedKey={selectedList?.id}
              totals={listsQuery.data?.totals}
              totalRowCount={listsQuery.data?.total_row_count}
            />
          )}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={
              <span className="flex items-center gap-2">
                مصفوفة الأسعار — {selectedList?.name_ar ?? 'قائمة أسعار'}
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
                {selectedList && !locked && (
                  <Button
                    data-testid={TESTIDS.a4.activate}
                    variant="success" icon={<BadgeCheck className="w-3.5 h-3.5" />}
                    disabled={updatePriceList.isPending} onClick={openActivate}
                  >
                    اعتماد القائمة
                  </Button>
                )}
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
            <Callout tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="كل الأسعار بالدينار الأردني لكل ساعة" right={<RefTag>UOM · hour</RefTag>} className="mb-3">
              كل خلية في المصفوفة سعر ساعة واحدة من صنف الساعة المذكور في رأس العمود، بالدينار الأردني (د.أ) وبأربع منازل عشرية على الأكثر.
            </Callout>

            {locked && (
              <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="قائمة سارية — غير قابلة للتعديل" right={<RefTag>INV-15</RefTag>} className="mb-3">
                الأسعار في هذه القائمة اتفق عليها العميل وفُوتر عليها. تغيير أي سعر يكون بنسخ القائمة إلى مسودة جديدة بتاريخ سريان، لا بتحرير هذه.
              </Callout>
            )}

            <div className="grid grid-cols-3 gap-3 mb-3">
              <KpiCard
                label="خلايا سعرية"
                value={<Num value={itemsQuery.data?.total_row_count ?? 0} kind="int" />}
                icon={<ListChecks className="w-4 h-4" />} tone="blue"
                context={contract ? `للعقد ${commercialContractLabel(contract, client?.name_ar ?? 'عقد تجاري', contracts)}` : '—'}
              />
              <KpiCard
                label="أصناف الساعات"
                value={<Num value={HOUR_CLASSES.length} kind="int" />}
                icon={<AlarmClockCheck className="w-4 h-4" />} tone="slate"
                context="مجموعة الفوترة المغلقة"
              />
              <KpiCard
                label="تحذيرات انعكاس العلاوة"
                value={<Num value={inversionCount} kind="int" />}
                icon={<AlertTriangle className="w-4 h-4" />}
                tone={inversionCount > 0 ? 'red' : 'emerald'}
                context="PRD-INV-16 · BR-3"
              />
            </div>

            {inversionCount > 0 && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تحذير انعكاس العلاوة" right={<RefTag>PRD-INV-16 · BR-3</RefTag>} className="mb-3">
                <Num value={inversionCount} kind="int" bold /> خلية سعرية فيها صنف ساعة إضافي بسعر أقل من السعر الأساسي — لا يُرفض تلقائياً (قد يكون شرطاً تعاقدياً)، لكنه يستوجب إقراراً صريحاً قبل الاعتماد.
              </Callout>
            )}

            {payloadError && (
              <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُرسل المصفوفة" className="mb-3">
                {payloadError}
              </Callout>
            )}

            {selectedList && !locked && (
              <div className="flex items-end gap-2 mb-3 p-2 bg-slate-50 border border-slate-200 rounded">
                <Field label="المسمى الفوتري" className="w-[220px]">
                  <Select
                    aria-label="المسمى الفوتري للصف الجديد"
                    value={adderTitleId}
                    onChange={(e) => { setAdderTitleId(e.target.value); setAdderGradeId('') }}
                  >
                    <option value="">— اختر مسمى —</option>
                    {billingTitles.map((t) => <option key={t.id} value={t.id}>{t.name_ar}</option>)}
                  </Select>
                </Field>
                <Field label="الدرجة" className="w-[160px]">
                  <Select
                    data-testid={TESTIDS.a4.grade}
                    aria-label="درجة الصف الجديد"
                    value={adderGradeId}
                    disabled={!adderTitleId}
                    onChange={(e) => setAdderGradeId(e.target.value)}
                  >
                    <option value="">كل الدرجات</option>
                    {adderTitleId && grades.isPending && <option disabled value="__loading">جارٍ التحميل…</option>}
                    {adderTitleId && !grades.isPending && adderGrades.length === 0 && <option disabled value="__none">لا درجات لهذا المسمى</option>}
                    {adderGrades.map((g) => <option key={g.id} value={g.id}>{g.name_ar ? `${g.name_ar} — ${g.code}` : '—'}</option>)}
                  </Select>
                </Field>
                <Button
                  variant="secondary" icon={<Plus className="w-3.5 h-3.5" />}
                  disabled={!adderTitleId || adderDuplicate}
                  onClick={addRow}
                >
                  إضافة صف
                </Button>
                <span className="text-[10px] text-slate-500 pb-1.5">
                  {adderDuplicate ? 'هذا المسمى بهذه الدرجة موجود في المصفوفة' : 'الصف يُحفظ عندما تُراجع أسعاره وتؤكدها'}
                </span>
              </div>
            )}

            {itemsQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل بنود القائمة">
                {itemsQuery.error.messageAr || itemsQuery.error.messageEn}
              </Callout>
            ) : matrixRows.length === 0 ? (
              <EmptyState
                title="لا توجد بنود سعرية في هذه القائمة"
                hint={selectedList && !itemsQuery.data
                  ? 'جارٍ التحميل…'
                  : 'لم يُسعَّر أي مسمى فوتري بعد. الخلية غير الموجودة فجوة فوترة تُبلَّغ في المرحلة السابعة، لا سعر صفر.'}
              />
            ) : (
              <DataTable
                cols={matrixCols}
                rows={matrixRows}
                rowKey={(row) => `${row.billingTitleId}|${row.gradeId}`}
                totals={itemsQuery.data?.totals}
                totalRowCount={itemsQuery.data?.total_row_count}
                dense
              />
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
        refId={selectedList?.name_ar}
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

      {/* ── a new, empty list on the contract ─────────────────────────────── */}
      <Modal
        open={createOpen} onClose={() => setCreateOpen(false)}
        title="قائمة أسعار جديدة" icon={<Plus className="w-4 h-4" />}
        refId={contract ? commercialContractLabel(contract, client?.name_ar ?? 'عقد تجاري', contracts) : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitCreate} disabled={createPriceList.isPending}>إنشاء القائمة</Button>
          </>
        }
      >
        {createPriceList.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء القائمة">
            {createPriceList.error.messageAr || createPriceList.error.messageEn}
          </Callout>
        )}
        {lists.length > 0 && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="هذا العقد له قوائم بالفعل">
            القائمة الجديدة تفتح فارغة. لنسخ أسعار قائمة موجودة إلى إصدار جديد، استخدم «نسخ إلى قائمة جديدة بتاريخ سريان» فتنتقل كل البنود معها.
          </Callout>
        )}
        <Field label="اسم القائمة" required error={createError} hint="اسم واضح يميّز هذه القائمة عند إسنادها للعقد أو القسم">
          <Input value={createForm.nameAr} onChange={(e) => setCreateForm({ ...createForm, nameAr: e.target.value })} placeholder="مثال: أسعار موقع عمّان ٢٠٢٦" />
        </Field>
        {seriesLists.length > 0 && <Field label="إصدار جديد من قائمة" hint="اختر قائمة لمتابعة سريان الأسعار ضمن المجموعة نفسها">
          <Select data-testid={TESTIDS.a4.seriesSource} value={createForm.seriesId} onChange={(e) => setCreateForm({ ...createForm, seriesId: e.target.value })}>
            <option value="">مجموعة جديدة</option>
            {[...new Map(seriesLists.map((list) => [list.series_id, list])).values()].map((list) => <option key={list.series_id} value={list.series_id}>{list.name_ar} · {fmtDate(list.valid_from)}</option>)}
          </Select>
        </Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="ساري اعتباراً من" required>
            <Input type="date" numeric value={createForm.validFrom} onChange={(e) => setCreateForm({ ...createForm, validFrom: e.target.value })} />
          </Field>
          <Field label="ينتهي في" hint="اتركه فارغاً لقائمة مفتوحة">
            <Input type="date" numeric value={createForm.validTo} onChange={(e) => setCreateForm({ ...createForm, validTo: e.target.value })} />
          </Field>
        </div>
        <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
          تُفتح القائمة مسودةً بلا بنود على العقد {contract ? commercialContractLabel(contract, client?.name_ar ?? 'عقد تجاري', contracts) : '—'}. أضف صفوف (المسمى × الدرجة) في المصفوفة، أدخل الأسعار، راجعها وأكّدها، ثم اعتمد القائمة. كل خلية تُترك فارغة فجوة فوترة تُبلَّغ في المرحلة السابعة.
        </div>
      </Modal>

      {/* ── activation ────────────────────────────────────────────────────── */}
      <Modal
        open={activateOpen} onClose={() => setActivateOpen(false)}
        data-testid={TESTIDS.a4.activationDialog}
        title="اعتماد قائمة الأسعار" icon={<BadgeCheck className="w-4 h-4" />}
        refId={selectedList?.name_ar}
        footer={
          <>
            <Button variant="ghost" onClick={() => setActivateOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a4.confirmActivation} variant="success" icon={<BadgeCheck className="w-3.5 h-3.5" />} onClick={submitActivate} disabled={dirty || updatePriceList.isPending}>تأكيد الاعتماد</Button>
          </>
        }
      >
        {updatePriceList.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="رفض الخادم اعتماد القائمة">
            {updatePriceList.error.messageAr || updatePriceList.error.messageEn}
          </Callout>
        )}
        {dirty && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="هناك تعديلات غير محفوظة في المصفوفة">
            راجع التغييرات وأكّدها أولاً — الاعتماد يقفل القائمة على ما حُفظ في الخادم، لا على ما يظهر في الخلايا.
          </Callout>
        )}
        {items.length === 0 && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="القائمة بلا بنود محفوظة">
            اعتماد قائمة فارغة يعني أن كل ساعة تُفوتر عليها فجوة فوترة في المرحلة السابعة.
          </Callout>
        )}
        <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="بعد الاعتماد لا تعديل" right={<RefTag>INV-15</RefTag>}>
          تصبح قائمة {selectedList?.name_ar ?? 'الأسعار'} السارية اعتباراً من <Code>{selectedList ? fmtDate(selectedList.valid_from) : '—'}</Code> مقفلة: <Num value={items.length} kind="int" bold /> خلية سعرية لا تُعدَّل بعدها إلا بنسخ القائمة إلى مسودة جديدة بتاريخ سريان.
        </Callout>
        <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
          الاعتماد لا يُسند القائمة إلى العقد تلقائياً؛ إسنادها للعقد أو للقسم يبقى من شاشة العملاء والعقود.
        </div>
      </Modal>

      {/* ── clone ─────────────────────────────────────────────────────────── */}
      <Modal
        open={cloneOpen} onClose={() => setCloneOpen(false)}
        title="نسخ إلى قائمة جديدة بتاريخ سريان" icon={<Copy className="w-4 h-4" />}
        refId={selectedList?.name_ar}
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
          تبقى النسخة ضمن مجموعة القائمة المصدر، ويحدد تاريخ السريان النسخة المناسبة لكل فترة. إنشاء مجموعة جديدة فارغة شيء آخر تماماً: كل خلية فيها فجوة فوترة.
        </div>
      </Modal>
    </Page>
  )
}
