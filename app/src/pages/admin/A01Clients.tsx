import { useState } from 'react'
import {
  Briefcase, Plus, CalendarRange, CalendarDays, History, Percent,
  ShieldCheck, FileText, Search,
} from 'lucide-react'
import { Page, Control, ControlSelect, Timeline, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Toggle, Checkbox, Stat } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import {
  CLIENTS, SITES, HOLIDAYS_2026, PRICE_LISTS, SPECIAL_MONTHS, siteById,
  type Client, type Holiday,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data: effective-dated contract history ──────────────── */

type ContractVersion = { version: number; from: string; to: string | null; priceList: string; invoiceTemplate: string; note: string }

const CONTRACT_VERSIONS: Record<string, ContractVersion[]> = Object.fromEntries(
  CLIENTS.map((c, i) => {
    const startYear = Number(c.from.slice(0, 4))
    const versions: ContractVersion[] = []
    if (i % 3 !== 2) {
      versions.push({
        version: 1,
        from: `${startYear - 1}-01-01`, to: c.from,
        priceList: `PL-${c.id}-${String(startYear - 1).slice(2)}`,
        invoiceTemplate: 'قالب أولي — ما قبل التحديث',
        note: 'توقيع العقد الأصلي',
      })
    }
    if (i % 2 === 0) {
      versions.push({
        version: versions.length + 1,
        from: c.from, to: null,
        priceList: `${c.priceList} — مراجعة`,
        invoiceTemplate: c.invoiceTemplate,
        note: 'تجديد سنوي — مراجعة الأسعار',
      })
    }
    versions.push({
      version: versions.length + 1,
      from: c.from, to: c.to,
      priceList: c.priceList, invoiceTemplate: c.invoiceTemplate,
      note: 'الإصدار الساري حالياً',
    })
    return [c.id, versions]
  }),
)

const STATUS_OPTIONS = ['الكل', 'نشط', 'قيد التجديد', 'منتهٍ'] as const
type StatusFilter = (typeof STATUS_OPTIONS)[number]

const STATUS_TONE: Record<Client['status'], 'emerald' | 'amber' | 'slate'> = {
  'نشط': 'emerald', 'قيد التجديد': 'amber', 'منتهٍ': 'slate',
}

type Override = { billable?: boolean; approval?: boolean; face?: 'قيمة' | 'نسبة'; holidays?: Record<string, boolean> }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('الكل')
  const [selectedId, setSelectedId] = useState(CLIENTS[0].id)
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [extraVersions, setExtraVersions] = useState<Record<string, ContractVersion[]>>({})
  const [flash, setFlash] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)

  // new-contract form state
  const [nFrom, setNFrom] = useState('')
  const [nTo, setNTo] = useState('')
  const [nPriceList, setNPriceList] = useState('')
  const [nTemplate, setNTemplate] = useState('')
  const [nFace, setNFace] = useState<'قيمة' | 'نسبة'>('قيمة')
  const [nBillable, setNBillable] = useState(true)
  const [nApproval, setNApproval] = useState(true)
  const [nHolidays, setNHolidays] = useState<Record<string, boolean>>({})

  const filtered = CLIENTS.filter((c) => {
    const q = query.trim()
    const matchesQ = !q || c.name.includes(q) || c.nameEn.toLowerCase().includes(q.toLowerCase()) || c.contractNo.includes(q) || c.id.includes(q)
    const matchesStatus = status === 'الكل' || c.status === status
    return matchesQ && matchesStatus
  })

  const selected = CLIENTS.find((c) => c.id === selectedId) ?? CLIENTS[0]
  const ov = overrides[selected.id] ?? {}
  const effBillable = ov.billable ?? selected.billableDefault
  const effApproval = ov.approval ?? selected.clientApproval
  const effFace = ov.face ?? selected.specialMonthFace
  const effHoliday = (h: Holiday) => ov.holidays?.[h.date] ?? h.recognisedBy.includes(selected.id)

  function patchOv(id: string, patch: Partial<Override>) {
    setOverrides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))
  }
  function toggleHoliday(h: Holiday) {
    const cur = effHoliday(h)
    setOverrides((prev) => ({
      ...prev,
      [selected.id]: { ...prev[selected.id], holidays: { ...(prev[selected.id]?.holidays ?? {}), [h.date]: !cur } },
    }))
  }
  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  function historyFor(id: string) {
    return [...(CONTRACT_VERSIONS[id] ?? []), ...(extraVersions[id] ?? [])]
  }

  function openNewContract() {
    setNFrom(''); setNTo('')
    setNPriceList(selected.priceList); setNTemplate(selected.invoiceTemplate)
    setNFace(effFace); setNBillable(effBillable); setNApproval(effApproval)
    setNHolidays(Object.fromEntries(HOLIDAYS_2026.map((h) => [h.date, effHoliday(h)])))
    setModalOpen(true)
  }

  function submitNewContract() {
    if (!nFrom) return
    const list = historyFor(selected.id)
    setExtraVersions((prev) => ({
      ...prev,
      [selected.id]: [...(prev[selected.id] ?? []), {
        version: list.length + 1, from: nFrom, to: nTo || null,
        priceList: nPriceList || selected.priceList, invoiceTemplate: nTemplate || selected.invoiceTemplate,
        note: 'عقد جديد — أُنشئ من الشاشة',
      }],
    }))
    patchOv(selected.id, { billable: nBillable, approval: nApproval, face: nFace, holidays: nHolidays })
    setModalOpen(false)
    showFlash(`تم إنشاء عقد جديد لـ«${selected.name}» بسريان اعتباراً من ${fmtDate(nFrom)}`)
  }

  const clientSites = SITES.filter((s) => s.client === selected.id)
  const linkedSpecialMonths = SPECIAL_MONTHS.filter((sm) => clientSites.some((s) => s.id === sm.siteId))

  const clientCols: Col<Client>[] = [
    {
      key: 'name', header: 'العميل', sticky: true,
      render: (c) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{c.name}</div>
          <div className="text-[10px] text-slate-400 num truncate">{c.nameEn} · {c.id}</div>
        </div>
      ),
    },
    { key: 'contractNo', header: 'رقم العقد', render: (c) => <Code>{c.contractNo}</Code> },
    {
      key: 'period', header: 'مدة العقد',
      render: (c) => <span className="text-[11px]"><span className="num">{fmtDate(c.from)}</span> → {c.to ? <span className="num">{fmtDate(c.to)}</span> : 'مفتوح'}</span>,
    },
    { key: 'status', header: 'الحالة', align: 'center', render: (c) => <Badge tone={STATUS_TONE[c.status]} dot>{c.status}</Badge> },
  ]

  const holidayCols: Col<Holiday>[] = [
    {
      key: 'name', header: 'العطلة',
      render: (h) => (
        <div>
          <div className="font-semibold text-slate-800">{h.name}</div>
          {h.block && <div className="text-[10px] text-slate-400">{h.block}</div>}
        </div>
      ),
    },
    { key: 'date', header: 'التاريخ', numeric: true, render: (h) => <Code>{fmtDate(h.date)}</Code> },
    { key: 'days', header: 'الأيام', numeric: true, render: (h) => <Num value={h.days} kind="int" /> },
    {
      key: 'rec', header: 'الاعتراف بالعميل', align: 'center',
      render: (h) => (
        <button onClick={() => toggleHoliday(h)} className="cursor-pointer">
          <Badge tone={effHoliday(h) ? 'emerald' : 'slate'} dot>{effHoliday(h) ? 'معترفة' : 'غير معترفة'}</Badge>
        </button>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Briefcase className="w-4 h-4" />}
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewContract}>عقد جديد</Button>}
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="اسم العميل، رقم العقد…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44"
            />
          </Control>
          <Control label="الحالة">
            <ControlSelect value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </ControlSelect>
          </Control>
          <span className="text-[10px] text-slate-400 mr-auto"><Num value={filtered.length} kind="int" /> / <Num value={CLIENTS.length} kind="int" /> عميل</span>
          {flash && <Callout tone="emerald" className="py-1 px-2"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card title="العملاء والعقود" icon={<Briefcase className="w-3.5 h-3.5" />} className="w-[420px] shrink-0" bodyClass="p-0">
          {filtered.length === 0
            ? <EmptyState title="لا يوجد عملاء مطابقون" hint="جرّب تعديل البحث أو مرشّح الحالة." />
            : (
              <DataTable
                cols={clientCols} rows={filtered} rowKey={(c) => c.id}
                onRowClick={(c) => setSelectedId(c.id)} selectedKey={selectedId}
                footer countLabel="عميل"
              />
            )}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={`بيانات العقد — ${selected.name}`}
            icon={<CalendarRange className="w-3.5 h-3.5" />}
            actions={<Badge tone={STATUS_TONE[selected.status]} dot>{selected.status}</Badge>}
          >
            <div className="grid grid-cols-4 gap-3">
              <Stat label="رقم العقد" value={<Code>{selected.contractNo}</Code>} />
              <Stat label="من تاريخ" value={<Code>{fmtDate(selected.from)}</Code>} />
              <Stat label="إلى تاريخ" value={<Code>{selected.to ? fmtDate(selected.to) : 'مفتوح'}</Code>} />
              <Stat label="قائمة الأسعار" value={<Code>{selected.priceList}</Code>} />
              <Stat label="قالب الفاتورة" value={selected.invoiceTemplate} />
              <Stat label="عدد المواقع" value={<Num value={clientSites.length} kind="int" />} />
              <Stat label="إجمالي القوى العاملة" value={<Num value={clientSites.reduce((s, x) => s + x.headcount, 0)} kind="int" bold />} />
              <Stat label="عدد إصدارات العقد" value={<Num value={historyFor(selected.id).length} kind="int" />} />
            </div>
            <div className="flex items-center gap-6 mt-3 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <RefTag>FR-BIL-4</RefTag>
                <Toggle
                  checked={effBillable}
                  onChange={(v) => { patchOv(selected.id, { billable: v }); showFlash(v ? 'تم تفعيل الفوترة الافتراضية' : 'تم إيقاف الفوترة الافتراضية') }}
                  label="فوترة افتراضية للساعات"
                />
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                <Toggle
                  checked={effApproval}
                  onChange={(v) => { patchOv(selected.id, { approval: v }); showFlash(v ? 'اعتماد العميل مُفعّل على الكشوف' : 'تم تعطيل اعتماد العميل') }}
                  label="يتطلب اعتماد العميل على الكشوف"
                />
              </div>
            </div>
          </Card>

          <Card title="سجل إصدارات العقد" icon={<History className="w-3.5 h-3.5" />} bodyClass="pt-2">
            <Timeline
              items={historyFor(selected.id).map((v, idx, arr) => ({
                time: `${fmtDate(v.from)} → ${v.to ? fmtDate(v.to) : 'ساري'}`,
                title: <span>إصدار <span className="num">{v.version}</span> — <Code>{v.priceList}</Code></span>,
                actor: v.invoiceTemplate,
                body: v.note,
                tone: (idx === arr.length - 1 ? 'blue' : 'slate') as 'blue' | 'slate',
              }))}
            />
          </Card>

          <Card
            title="الاعتراف بالعطل الرسمية لهذا العميل"
            icon={<CalendarDays className="w-3.5 h-3.5" />}
            refId="FR-BIL-3 · FR-FRI-11"
            bodyClass="p-0"
            footer={<span className="text-[10px] text-slate-500"><Num value={HOLIDAYS_2026.filter(effHoliday).length} kind="int" bold /> من <Num value={HOLIDAYS_2026.length} kind="int" /> عطلة معترفة — انقر على الشارة للتبديل</span>}
          >
            <DataTable cols={holidayCols} rows={HOLIDAYS_2026} rowKey={(h) => h.date} dense />
          </Card>

          <Card title="وجه الفوترة للأشهر الخاصة" icon={<Percent className="w-3.5 h-3.5" />} refId="FR-ROS-5a(c)">
            <div className="flex items-center gap-3 flex-wrap">
              <Segmented
                value={effFace}
                onChange={(v) => { patchOv(selected.id, { face: v }); showFlash(`تم ضبط وجه الفوترة على «${v}»`) }}
                options={[
                  { value: 'قيمة', label: 'قيمة ثابتة (ساعات معيارية)' },
                  { value: 'نسبة', label: 'نسبة مئوية من المطلوب' },
                ]}
              />
              <p className="text-[11px] text-slate-500 flex-1 min-w-[220px]">
                الفجوة بين وجه الرواتب ووجه الفوترة في الأشهر الخاصة (رمضان، الصيانة السنوية) تُرحَّل كسطر ربحية مستقل — FR-ROS-5a(d).
              </p>
            </div>
            {linkedSpecialMonths.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {linkedSpecialMonths.map((sm) => (
                  <div key={sm.id} className="flex items-center justify-between text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                    <span className="font-semibold text-slate-700">{sm.month} — {siteById(sm.siteId).name}</span>
                    <span className="flex items-center gap-3 text-slate-500">
                      <span>وجه الرواتب <Num value={sm.payrollFace} kind="hours" bold /></span>
                      <span>وجه الفوترة <Num value={sm.billingFace} kind="hours" bold /></span>
                      <span>الفجوة <Num value={sm.billingFace - sm.payrollFace} kind="hours" tone={sm.billingFace - sm.payrollFace >= 0 ? 'good' : 'bad'} bold /></span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={modalOpen} onClose={() => setModalOpen(false)}
        title={`عقد جديد — ${selected.name}`} icon={<FileText className="w-4 h-4" />}
        refId={selected.id} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitNewContract} disabled={!nFrom}>حفظ العقد الجديد</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="ساري من تاريخ" required>
            <Input type="date" numeric value={nFrom} onChange={(e) => setNFrom(e.target.value)} />
          </Field>
          <Field label="حتى تاريخ" hint="اتركها فارغة لعقد مفتوح">
            <Input type="date" numeric value={nTo} onChange={(e) => setNTo(e.target.value)} />
          </Field>
          <Field label="قائمة الأسعار">
            <Select value={nPriceList} onChange={(e) => setNPriceList(e.target.value)}>
              {PRICE_LISTS.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
            </Select>
          </Field>
          <Field label="قالب الفاتورة">
            <Input value={nTemplate} onChange={(e) => setNTemplate(e.target.value)} />
          </Field>
          <Field label="وجه الفوترة للأشهر الخاصة" refId="FR-ROS-5a(c)">
            <Select value={nFace} onChange={(e) => setNFace(e.target.value as 'قيمة' | 'نسبة')}>
              <option value="قيمة">قيمة ثابتة</option>
              <option value="نسبة">نسبة مئوية</option>
            </Select>
          </Field>
          <div className="flex items-end gap-4">
            <Toggle checked={nBillable} onChange={setNBillable} label="فوترة افتراضية" />
            <Toggle checked={nApproval} onChange={setNApproval} label="اعتماد العميل" />
          </div>
        </div>
        <div>
          <div className="lbl mb-1">العطل المعترف بها في هذا العقد</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 border border-slate-200 rounded p-2 max-h-40 overflow-y-auto">
            {HOLIDAYS_2026.map((h) => (
              <Checkbox
                key={h.date}
                checked={nHolidays[h.date] ?? false}
                onChange={(e) => setNHolidays((prev) => ({ ...prev, [h.date]: e.target.checked }))}
                label={<span className="flex items-center gap-1.5">{h.name} <Code className="text-[10px] text-slate-400">{fmtDate(h.date)}</Code></span>}
              />
            ))}
          </div>
        </div>
      </Modal>
    </Page>
  )
}
