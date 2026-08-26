import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ListChecks, ShieldAlert, Clock3, CheckCircle2, PauseCircle, ArrowUpRight,
  ExternalLink, ChevronRight, Fingerprint, Scale, Ban, Users, Building2, Wallet,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Checkbox, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn, seeded } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  QUEUE_KINDS, buildQueueItems, buildPunches, siteById, USERS, REASON_CODES, SITES, ADVANCES,
  type QueueItem, type Punch,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local derived data ───────────────────────────────────────────── */

const ALL_ITEMS = buildQueueItems()
const KIND_BY_LABEL = new Map(QUEUE_KINDS.map((k) => [k.label, k] as const))
const PAIRING_KIND_CODES = new Set(['Q-UNPAIRED', 'Q-ORPHAN', 'Q-DUP', 'Q-STATE', 'Q-RESTGAP', 'Q-GEO'])
const ASSIGNEE_POOL = USERS
  .filter((u) => ['محاسب رواتب', 'مهندس قسم', 'مشرف موقع', 'مدير الموارد البشرية', 'مدقّق داخلي'].includes(u.role))
  .map((u) => u.name)
const DEFER_REASONS = REASON_CODES.filter((r) => r.applies === 'تعديل دوام')
const BLOCKS = '__BLOCKS__'
/** T-7 is `device: 'dual'` — the rail/list/detail already reflow at `lg`; below it the
 *  same components switch to touch density (DS-54) rather than becoming a second screen. */
const TOUCH_BREAKPOINT = 1023

/** Breakpoint watcher. Deterministic: no media API ⇒ desktop density. */
function useNarrowViewport(maxWidth: number) {
  const query = `(max-width: ${maxWidth}px)`
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const onChange = () => setNarrow(mq.matches)
    onChange()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [query])
  return narrow
}

const PUNCH_STATE_TONE: Record<Punch['state'], 'emerald' | 'red' | 'amber' | 'blue'> = {
  'مقترن': 'emerald', 'يتيم': 'red', 'مكرّر': 'amber', 'مُصلح': 'blue',
}

/** One-line description per kind — what the detector actually checks (design-review reference). */
const KIND_NOTE: Record<string, React.ReactNode> = {
  'Q-UNPAIRED': 'بصمة دخول أو خروج بلا طرف مقابل ضمن نافذة المطابقة المعتمدة.',
  'Q-ORPHAN': 'بصمة معزولة لا يوجد سياق يومي يربطها بدخول أو خروج آخر.',
  'Q-SPAN20': <>الفارق بين الدخول والخروج يتجاوز <Num kind="hours" value={20} bold /> ساعة — يُرفض الاقتران التلقائي.</>,
  'Q-DAY16': <>إجمالي ساعات اليوم للشخص عبر كل عقوده وكشوفه يتجاوز <Num kind="hours" value={16} bold /> ساعة.</>,
  'Q-DAY24': <>إجمالي ساعات اليوم يتجاوز <Num kind="hours" value={24} bold /> ساعة — إدخال مستحيل فيزيائياً غالباً.</>,
  'Q-ATTRIB': 'البصمة تقع على الحدود بين قسمين ولا يوجد إسناد واضح لأيهما.',
  'Q-BADGE': 'بطاقة بصمة لا تُطابق أي موظف مسجَّل في الدليل المرجعي.',
  'Q-FOREIGN': 'شخص مسجَّل على موقع ورُصد على جهاز موقع آخر.',
  'Q-DEPTSTR': 'اسم القسم الوارد من ملف الاستيراد لا يطابق أي قسم في الدليل المرجعي.',
  'Q-ROSTER': 'الساعات الفعلية تخالف ما يقوله النمط الداخلي أو روستر العميل — راجع T-13.',
  'Q-MIDNIGHT': 'وردية تعبر منتصف الليل داخل بلوك عطلة رسمية — يلزم اختيار أحد احتسابين مُسعَّرين.',
  'Q-STATE': 'تسلسل حالات البصمة (دخول/خروج) غير منتظم على نفس الجهاز.',
  'Q-DUP': 'نفس يوم العمل مدفوع أو محتسب في أكثر من كشف.',
  'Q-OTAUTH': 'ساعات إضافية بلا تفويض ساري يغطي الشخص أو القسم بهذا التاريخ.',
  'Q-GEO': 'بصمتان لنفس الشخص في موقعين خلال فارق زمني أقل من زمن التنقل الفعلي بينهما.',
  'Q-RESTGAP': 'الفاصل بين نهاية وردية وبداية التالية أقل من حد الراحة الأدنى.',
  'Q-ADVANCE': 'قسط سلفة مستحق لم يُسترد بعد ضمن كشف الرواتب الجاري.',
}

/** Advance snapshot for the review-queue detail — falls back to a deterministic estimate when the person has no live advance in the sample. */
function advanceInfoFor(jobNo: string) {
  const real = ADVANCES.find((a) => a.jobNo === jobNo)
  if (real) return { approved: real.approved, withheld: real.withheld, installments: real.installments, paidInstallments: real.paidInstallments, status: real.status, voucherNo: real.voucherNo }
  const rnd = seeded(Number(jobNo) * 17 + 3)
  const req = Math.round((150 + rnd() * 850) / 25) * 25
  const inst = [3, 4, 6, 8][Math.floor(rnd() * 4)]
  const paid = Math.max(1, Math.floor(rnd() * inst))
  return { approved: req, withheld: +((req / inst) * paid).toFixed(3), installments: inst, paidInstallments: paid, status: 'قيد المراجعة' as const, voucherNo: null as string | null }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selectedKindCode, setSelectedKindCode] = useState<string>(QUEUE_KINDS[0].code)
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [siteFilter, setSiteFilter] = useState('الكل')
  const [assigneeFilter, setAssigneeFilter] = useState('الكل')
  const [overdueOnly, setOverdueOnly] = useState(false)

  const [resolved, setResolved] = useState<Set<string>>(new Set())
  const [deferred, setDeferred] = useState<Record<string, string>>({})
  const [escalated, setEscalated] = useState<Set<string>>(new Set())
  const [assigneeOverride, setAssigneeOverride] = useState<Record<string, string>>({})
  const [choice, setChoice] = useState<Record<string, number>>({})
  const [flash, setFlash] = useState<string | null>(null)

  const [deferItemId, setDeferItemId] = useState<string | null>(null)
  const [deferReason, setDeferReason] = useState(DEFER_REASONS[0]?.code ?? '')
  const [deferNote, setDeferNote] = useState('')
  const [foreignDecision, setForeignDecision] = useState<Record<string, 'accept' | 'return'>>({})

  const isTouch = useNarrowViewport(TOUCH_BREAKPOINT)

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2600)
    return () => clearTimeout(t)
  }, [flash])

  const openItems = useMemo(() => ALL_ITEMS.filter((i) => !resolved.has(i.id)), [resolved])
  const totalOpen = openItems.length
  const overdueCount = openItems.filter((i) => i.overdue).length
  const blocksCloseCount = openItems.filter((i) => KIND_BY_LABEL.get(i.kind)?.blocksClose).length

  const activeKind = selectedKindCode === BLOCKS ? null : QUEUE_KINDS.find((k) => k.code === selectedKindCode) ?? null
  const kindItems = useMemo(
    () => selectedKindCode === BLOCKS
      ? openItems.filter((i) => KIND_BY_LABEL.get(i.kind)?.blocksClose)
      : openItems.filter((i) => i.kind === activeKind?.label),
    [openItems, selectedKindCode, activeKind],
  )
  const siteOptions = useMemo(() => Array.from(new Set(kindItems.map((i) => i.siteId))), [kindItems])
  const assigneeOptions = useMemo(() => Array.from(new Set(kindItems.map((i) => assigneeOverride[i.id] ?? i.assignee))), [kindItems, assigneeOverride])
  const filteredItems = kindItems.filter((i) =>
    (siteFilter === 'الكل' || i.siteId === siteFilter)
    && (assigneeFilter === 'الكل' || (assigneeOverride[i.id] ?? i.assignee) === assigneeFilter)
    && (!overdueOnly || i.overdue))

  const selectedItem = selectedItemId ? openItems.find((i) => i.id === selectedItemId) ?? null : null
  const selectedItemKind = selectedItem ? KIND_BY_LABEL.get(selectedItem.kind) : undefined

  function pickKind(code: string) { setSelectedKindCode(code); setSelectedItemId(null) }

  function resolveItem(item: QueueItem) {
    if (item.candidates && choice[item.id] === undefined) { setFlash('اختر أحد الاحتسابين المُسعّرين أولاً'); return }
    setResolved((prev) => new Set(prev).add(item.id))
    setFlash(`تم حل البند ${item.id}${item.candidates ? ' — وفق الاحتساب المختار' : ''}`)
    setSelectedItemId(null)
  }
  function assignItem(item: QueueItem, name: string) {
    setAssigneeOverride((prev) => ({ ...prev, [item.id]: name }))
    setFlash(`تم تعيين البند إلى ${name}`)
  }
  function escalateItem(item: QueueItem, to: string) {
    setEscalated((prev) => new Set(prev).add(item.id))
    setFlash(`تم تصعيد البند إلى ${to}`)
  }
  function openDefer(item: QueueItem) { setDeferItemId(item.id); setDeferReason(DEFER_REASONS[0]?.code ?? ''); setDeferNote('') }
  function confirmDefer() {
    if (!deferItemId) return
    const reason = DEFER_REASONS.find((r) => r.code === deferReason)
    setDeferred((prev) => ({ ...prev, [deferItemId]: `${reason?.label ?? deferReason}${deferNote ? ' — ' + deferNote : ''}` }))
    setFlash('تم تأجيل البند مع تسجيل السبب')
    setDeferItemId(null)
  }

  const itemCols: Col<QueueItem>[] = [
    { key: 'person', header: 'الموظف', render: (i) => <div><div className="font-bold text-slate-800">{i.name}</div><Code className="text-[10px] text-slate-400">{i.jobNo}</Code></div> },
    { key: 'site', header: 'الموقع', render: (i) => siteById(i.siteId).name },
    { key: 'dept', header: 'القسم', render: (i) => <span className="block truncate max-w-[130px]">{i.department}</span> },
    { key: 'date', header: 'التاريخ', render: (i) => <Code>{fmtDate(i.date)}</Code> },
    { key: 'age', header: 'العمر', numeric: true, render: (i) => <Num kind="hours" value={i.ageHours} /> },
    {
      key: 'due', header: 'الاستحقاق', render: (i) => {
        const k = KIND_BY_LABEL.get(i.kind)
        const remain = (k?.dueAfterHours ?? 0) - i.ageHours
        return (
          <Badge tone={i.overdue ? 'red' : remain < 6 ? 'amber' : 'emerald'}>
            {i.overdue ? <>متأخر <Num kind="hours" value={Math.abs(remain)} /></> : <>متبقٍ <Num kind="hours" value={remain} /></>}
          </Badge>
        )
      },
    },
    { key: 'assignee', header: 'المكلَّف', render: (i) => assigneeOverride[i.id] ?? i.assignee },
  ]

  const miniPunchCols: Col<Punch>[] = [
    { key: 'device', header: 'الجهاز', render: (p) => <Code>{p.device}</Code> },
    { key: 'time', header: 'الوقت', numeric: true, render: (p) => <Code className="font-bold">{p.ts.slice(11)}</Code> },
    { key: 'dir', header: 'الاتجاه', render: (p) => p.direction },
    { key: 'state', header: 'الحالة', render: (p) => <Badge tone={PUNCH_STATE_TONE[p.state]} dot>{p.state}</Badge> },
  ]

  const kindTitle = selectedKindCode === BLOCKS ? 'يحجب إقفال الشهر — كل الأنواع' : activeKind?.label ?? ''
  const kindRefId = selectedKindCode === BLOCKS ? 'A-19' : activeKind?.code

  return (
    <Page screen={screen} icon={<ListChecks className="w-4 h-4" />} scroll={false}>
      <div className="shrink-0 grid grid-cols-3 gap-3 mb-3">
        <KpiCard label="إجمالي المفتوح" value={<Num kind="int" value={totalOpen} />} icon={<ListChecks className="w-4 h-4" />} tone="blue" context="عبر 17 نوع طابور مراجعة" />
        <KpiCard label="متأخر عن الموعد" value={<Num kind="int" value={overdueCount} tone={overdueCount ? 'bad' : 'plain'} />} icon={<Clock3 className="w-4 h-4" />} tone="amber" context="تجاوز due_after_hours (A-19)" />
        <KpiCard label="يحجب إقفال الشهر" value={<Num kind="int" value={blocksCloseCount} tone="bad" />} icon={<ShieldAlert className="w-4 h-4" />} tone="red" context="لا يمكن إقفال الدورة قبل حلها" />
        {flash && <Callout tone="emerald" className="col-span-3 py-1.5"><span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{flash}</span></Callout>}
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        {/* ── left rail: 17 queue kinds ─────────────────────────────────── */}
        <aside className="lg:w-64 shrink-0 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto lg:overflow-x-visible pb-1 lg:pb-0">
          <button
            onClick={() => pickKind(BLOCKS)}
            className={cn('shrink-0 w-[220px] lg:w-full text-right rounded border p-2 transition',
              selectedKindCode === BLOCKS ? 'bg-red-600 border-red-700 text-white shadow-sm' : 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100')}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold"><ShieldAlert className="w-3.5 h-3.5" /> يحجب إقفال الشهر</div>
            <div className="text-[10px] mt-0.5 opacity-80">كل الأنواع الحاجبة معاً</div>
            <Num kind="int" value={blocksCloseCount} bold className={cn('block mt-1', selectedKindCode === BLOCKS ? 'text-white' : 'text-red-700')} />
          </button>
          <div className="h-px bg-slate-200 shrink-0 hidden lg:block" />
          {QUEUE_KINDS.map((k) => {
            const kCount = openItems.filter((i) => i.kind === k.label).length
            const kOverdue = openItems.filter((i) => i.kind === k.label && i.overdue).length
            const active = selectedKindCode === k.code
            return (
              <button
                key={k.code}
                onClick={() => pickKind(k.code)}
                className={cn('shrink-0 w-[220px] lg:w-full text-right rounded border transition',
                  isTouch ? 'p-3 min-h-[56px]' : 'p-2',
                  active ? 'bg-blue-600 border-blue-700 text-white shadow-sm' : 'bg-white border-slate-200 hover:bg-slate-50')}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className={cn('text-[11px] font-bold truncate', !active && 'text-slate-700')}>{k.label}</span>
                  {k.blocksClose && <ShieldAlert className={cn('w-3 h-3 shrink-0', active ? 'text-white' : 'text-red-500')} />}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <Num kind="int" value={kCount} bold className={active ? 'text-white' : 'text-slate-800'} />
                  {kOverdue > 0 && (
                    <Badge tone={active ? 'slate' : 'red'} className={active ? '!bg-white/20 !text-white !border-white/30' : ''}>
                      <Num kind="int" value={kOverdue} /> متأخر
                    </Badge>
                  )}
                </div>
              </button>
            )
          })}
        </aside>

        {/* ── centre: item list ─────────────────────────────────────────── */}
        <section className={cn('flex-1 min-w-0 min-h-0 flex flex-col gap-2', selectedItemId ? 'hidden lg:flex' : 'flex')}>
          <div className="shrink-0 flex flex-wrap items-center gap-2">
            <Control label="الموقع">
              <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
                <option value="الكل">الكل</option>
                {siteOptions.map((id) => <option key={id} value={id}>{siteById(id).name}</option>)}
              </ControlSelect>
            </Control>
            <Control label="المكلَّف">
              <ControlSelect value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
                <option value="الكل">الكل</option>
                {assigneeOptions.map((n) => <option key={n} value={n}>{n}</option>)}
              </ControlSelect>
            </Control>
            <Checkbox label="متأخر فقط" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
            <span className="text-[10px] text-slate-400 mr-auto">
              <Num kind="int" value={filteredItems.length} /> من <Num kind="int" value={kindItems.length} /> بند
            </span>
          </div>
          <Card title={kindTitle} icon={<ListChecks className="w-3.5 h-3.5" />} refId={kindRefId} dense className="flex-1 min-h-0 overflow-y-auto">
            <DataTable
              touch={isTouch}
              cols={itemCols}
              rows={filteredItems}
              rowKey={(i) => i.id}
              onRowClick={(i) => setSelectedItemId(i.id)}
              selectedKey={selectedItemId ?? undefined}
              rowTone={(i) => i.overdue ? 'danger' : KIND_BY_LABEL.get(i.kind)?.blocksClose ? 'warn' : undefined}
              footer
              countLabel="بند"
            />
          </Card>
        </section>

        {/* ── right: item detail ────────────────────────────────────────── */}
        <section className={cn('lg:w-[420px] shrink-0 min-h-0 flex flex-col gap-2 overflow-y-auto', selectedItemId ? 'flex' : 'hidden lg:flex')}>
          {!selectedItem || !selectedItemKind ? (
            <Card className="flex-1 min-h-0">
              <EmptyState icon={<ListChecks className="w-5 h-5" />} title="اختر بنداً من القائمة" hint="التفاصيل والاحتسابات المُسعّرة حين وجود اختيار تظهر هنا" />
            </Card>
          ) : (
            <>
              <button onClick={() => setSelectedItemId(null)} className="lg:hidden flex items-center gap-1 text-[11px] text-blue-700 font-bold self-start">
                <ChevronRight className="w-4 h-4" /> رجوع للقائمة
              </button>

              <Card title={selectedItemKind.label} icon={<ListChecks className="w-3.5 h-3.5" />} refId={selectedItem.id}>
                <p className="text-[10px] text-slate-500 leading-relaxed">{KIND_NOTE[selectedItemKind.code]}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  يستحق خلال <Num kind="int" value={selectedItemKind.dueAfterHours} /> س من الرصد — يتصعّد إلى <strong className="text-slate-600">{selectedItemKind.escalatesTo}</strong> عند التأخر (A-19)
                </p>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <Stat label="الرقم الوظيفي" value={<Code>{selectedItem.jobNo}</Code>} />
                  <Stat label="الاسم" value={selectedItem.name} />
                  <Stat label="الموقع" value={siteById(selectedItem.siteId).name} />
                  <Stat label="القسم" value={selectedItem.department} />
                  <Stat label="التاريخ" value={<Code>{fmtDate(selectedItem.date)}</Code>} />
                  <Stat label="العمر" value={<Num kind="hours" value={selectedItem.ageHours} />} />
                </div>
                <Callout tone={selectedItem.overdue ? 'red' : selectedItemKind.tone === 'red' ? 'red' : 'blue'} className="mt-2">
                  {selectedItem.detail}
                </Callout>
                {deferred[selectedItem.id] && (
                  <p className="text-[10px] text-amber-700 mt-2 flex items-center gap-1"><PauseCircle className="w-3.5 h-3.5" /> مؤجَّل — {deferred[selectedItem.id]}</p>
                )}
                {escalated.has(selectedItem.id) && (
                  <p className="text-[10px] text-purple-700 mt-1 flex items-center gap-1"><ArrowUpRight className="w-3.5 h-3.5" /> مُصعَّد إلى {selectedItemKind.escalatesTo}</p>
                )}
              </Card>

              {selectedItem.candidates && (
                <Card title="اختيار الاحتساب المُسعّر" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-5 / BR-5a">
                  <div className="grid grid-cols-1 gap-2">
                    {selectedItem.candidates.map((c, idx) => {
                      const picked = choice[selectedItem.id] === idx
                      return (
                        <button
                          key={idx}
                          onClick={() => setChoice((prev) => ({ ...prev, [selectedItem.id]: idx }))}
                          className={cn('text-right border rounded transition', isTouch ? 'p-3 min-h-[64px]' : 'p-2.5', picked ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-300' : 'border-slate-200 hover:border-slate-300 bg-white')}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-700">{c.label}</span>
                            {picked && <Badge tone="blue">مختار</Badge>}
                          </div>
                          <div className="flex items-center gap-3 mt-1.5">
                            <span className="text-[10px] text-slate-500">الساعات <Num kind="hours" value={c.hours} bold /></span>
                            <span className="text-[10px] text-slate-500">المبلغ <Num kind="money" value={c.amount} tone="total" bold /></span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {choice[selectedItem.id] !== undefined && (
                    <p className="text-[10px] text-emerald-700 mt-2 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> تم تسجيل الاختيار — اضغط «حل» لاعتماده وإزالة البند من الطابور.</p>
                  )}
                </Card>
              )}

              {PAIRING_KIND_CODES.has(selectedItemKind.code) && (
                <Card title="البصمات الخام لهذا اليوم" icon={<Fingerprint className="w-3.5 h-3.5" />} refId="T-6" dense>
                  <DataTable
                    touch={isTouch}
                    cols={miniPunchCols}
                    rows={buildPunches(selectedItem.jobNo, selectedItem.date)}
                    rowKey={(p) => p.id}
                    rowTone={(p) => p.state === 'يتيم' ? 'danger' : p.state === 'مكرّر' ? 'warn' : undefined}
                  />
                </Card>
              )}

              {selectedItemKind.code === 'Q-OTAUTH' && (
                <Callout tone="red" title="لا يوجد تفويض ساري" icon={<Ban className="w-3.5 h-3.5" />}>
                  لا يغطي أي تفويض عمل إضافي هذا الشخص أو القسم بتاريخ <Code>{fmtDate(selectedItem.date)}</Code> — الساعات تبقى محتسبة وظاهرة لكن بلا علاوة حتى صدور تفويض (FR-ATT-6).
                  <div className="mt-2">
                    <Link to="/admin/ot-authorisations" className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-bold text-[11px]">
                      <ExternalLink className="w-3.5 h-3.5" /> فتح تفويضات العمل الإضافي (A-17)
                    </Link>
                  </div>
                </Callout>
              )}

              {selectedItemKind.code === 'Q-FOREIGN' && (() => {
                const origin = SITES[(SITES.findIndex((s) => s.id === selectedItem.siteId) + 3) % SITES.length]
                const decision = foreignDecision[selectedItem.id]
                return (
                  <Card title="مرشّح من موقع آخر" icon={<Building2 className="w-3.5 h-3.5" />} refId="FR-ATT-13">
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="border border-slate-200 rounded p-2">
                        <div className="micro">الموقع الأصلي المُسجَّل عليه</div>
                        <div className="font-bold text-slate-800 mt-0.5">{origin.name}</div>
                      </div>
                      <div className="border border-blue-200 bg-blue-50/50 rounded p-2">
                        <div className="micro">موقع الرصد الحالي</div>
                        <div className="font-bold text-blue-800 mt-0.5">{siteById(selectedItem.siteId).name}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <Button touch={isTouch} variant="secondary" onClick={() => setForeignDecision((prev) => ({ ...prev, [selectedItem.id]: 'accept' }))}>قبول ضمن هذا الموقع</Button>
                      <Button touch={isTouch} variant="secondary" onClick={() => setForeignDecision((prev) => ({ ...prev, [selectedItem.id]: 'return' }))}>إعادة للموقع الأصلي</Button>
                      {decision && <Badge tone="blue">{decision === 'accept' ? 'تم القبول هنا' : 'أُعيد للأصلي'}</Badge>}
                    </div>
                  </Card>
                )
              })()}

              {selectedItemKind.code === 'Q-ADVANCE' && (() => {
                const adv = advanceInfoFor(selectedItem.jobNo)
                const remaining = adv.installments - adv.paidInstallments
                return (
                  <Card title="خطة السلفة والاسترداد المعلّق" icon={<Wallet className="w-3.5 h-3.5" />} refId="BR-12">
                    <div className="grid grid-cols-2 gap-2">
                      <Stat label="المبلغ المعتمد" value={<Num kind="money" value={adv.approved} />} />
                      <Stat label="المحجوز حتى الآن" value={<Num kind="money" value={adv.withheld} />} />
                      <Stat label="الأقساط" value={<><Num kind="int" value={adv.paidInstallments} /> / <Num kind="int" value={adv.installments} /></>} />
                      <Stat label="الحالة" value={<Badge tone={adv.status === 'مكتملة' ? 'emerald' : adv.status === 'مرفوضة' ? 'red' : 'amber'}>{adv.status}</Badge>} />
                    </div>
                    <Callout tone="blue" className="mt-2">
                      الرصيد المتبقي يستثني الأقساط المستقبلية غير المستحقة بعد (BR-12) — <Num kind="int" value={remaining} /> قسط متبقٍ قبل إغلاق السلفة بالكامل.
                    </Callout>
                  </Card>
                )
              })()}

              <Card title="الإجراءات" icon={<Users className="w-3.5 h-3.5" />}>
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="تعيين لمستخدم" className="w-44">
                    <Select value={assigneeOverride[selectedItem.id] ?? selectedItem.assignee} onChange={(e) => assignItem(selectedItem, e.target.value)}>
                      {ASSIGNEE_POOL.map((n) => <option key={n} value={n}>{n}</option>)}
                    </Select>
                  </Field>
                  <Button touch={isTouch} variant="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={() => resolveItem(selectedItem)}>حل</Button>
                  <Button touch={isTouch} variant="secondary" icon={<PauseCircle className="w-3.5 h-3.5" />} onClick={() => openDefer(selectedItem)}>تأجيل مع سبب</Button>
                  <Button
                    touch={isTouch}
                    variant="secondary"
                    icon={<ArrowUpRight className="w-3.5 h-3.5" />}
                    disabled={escalated.has(selectedItem.id)}
                    onClick={() => escalateItem(selectedItem, selectedItemKind.escalatesTo)}
                  >
                    تصعيد → {selectedItemKind.escalatesTo}
                  </Button>
                </div>
              </Card>
            </>
          )}
        </section>
      </div>

      <Modal
        open={deferItemId !== null}
        onClose={() => setDeferItemId(null)}
        title="تأجيل البند مع سبب"
        icon={<PauseCircle className="w-4 h-4" />}
        width="max-w-md"
        footer={<>
          <Button variant="secondary" onClick={() => setDeferItemId(null)}>إلغاء</Button>
          <Button variant="primary" onClick={confirmDefer}>تأكيد التأجيل</Button>
        </>}
      >
        <Field label="سبب التأجيل" required>
          <Select value={deferReason} onChange={(e) => setDeferReason(e.target.value)}>
            {DEFER_REASONS.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Textarea value={deferNote} onChange={(e) => setDeferNote(e.target.value)} rows={3} />
        </Field>
      </Modal>
    </Page>
  )
}
