import { useEffect, useMemo, useState } from 'react'
import { FileSignature, Printer, CheckCircle2, ShieldCheck, PenLine, Unlock, Sparkles } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { buildGridRows, type DayKind } from '../../data/attendance'
import { SITES, CLIENTS, USERS } from '../../data/core'
import { seeded, cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'

/* ---------------------------------------------------------------------- */
/* Module-level fake data (T-9 only) — deterministic.                     */
/* ---------------------------------------------------------------------- */

const DEFAULT_CLIENT_ID = 'CL-02'
const DEFAULT_DATE = '2026-08-18'

function siteForClient(clientId: string) {
  return SITES.find((s) => s.client === clientId) ?? SITES[0]
}

function fmtClock(min: number) {
  const m = ((min % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}
function synthTimes(seed: number, hours: number, startHour = 6) {
  const rnd = seeded(seed)
  const inMin = startHour * 60 + Math.floor(rnd() * 10) - 5
  const outMin = inMin + Math.round(hours * 60)
  return { inTime: fmtClock(inMin), outTime: fmtClock(outMin) }
}

type SheetRow = {
  contractId: string
  jobNo: string
  name: string
  jobTitle: string
  kind: DayKind
  hours: number
  basic: number
  ot: number
  holiday: number
  inTime: string | null
  outTime: string | null
}

const KIND_BADGE: Partial<Record<DayKind, string>> = {
  'غياب': 'غياب',
  'إجازة معتمدة': 'إجازة',
  'عطلة رسمية': 'عطلة رسمية',
  'راحة': 'راحة',
  'جمعة': 'جمعة',
  'خارج الروستر': 'خارج الروستر',
}

function buildSheetRows(siteId: string, dept: string, date: string): SheetRow[] {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  const gridRows = buildGridRows(siteId, dept, year, month)
  return gridRows.map((r) => {
    const cell = r.days[day - 1]
    const nominal = r.attendanceType === 'شفتات' ? 12 : 8
    const hours = cell.hours ?? 0
    let basic = 0, ot = 0, holiday = 0
    if (cell.kind === 'عطلة رسمية') holiday = hours
    else if (cell.kind !== 'غياب') { basic = Math.min(hours, nominal); ot = Math.max(hours - nominal, 0) }
    const seed = Number(r.jobNo) * 131 + day + month * 10007
    const punch = cell.kind === 'عمل' && hours > 0 ? synthTimes(seed, hours, r.department.includes('شفت B') ? 18 : 6) : null
    return {
      contractId: r.contractId, jobNo: r.jobNo, name: r.name, jobTitle: r.jobTitle, kind: cell.kind,
      hours: +hours.toFixed(1), basic: +basic.toFixed(1), ot: +ot.toFixed(1), holiday: +holiday.toFixed(1),
      inTime: punch?.inTime ?? null, outTime: punch?.outTime ?? null,
    }
  })
}

function SignatureBlock({
  heading, party, signed, name, title, date, onSign, disabled,
}: { heading: string; party: 'blue' | 'emerald'; signed: boolean; name: string; title: string; date: string; onSign: () => void; disabled?: boolean }) {
  return (
    <div className={cn('border rounded p-3', signed ? (party === 'blue' ? 'border-blue-300 bg-blue-50/40' : 'border-emerald-300 bg-emerald-50/40') : 'border-slate-300 border-dashed')}>
      <div className="text-[10px] font-bold text-slate-500 mb-2">{heading}</div>
      {signed ? (
        <>
          <div className={cn('text-sm font-bold', party === 'blue' ? 'text-blue-900' : 'text-emerald-900')} style={{ fontFamily: 'cursive' }}>{name}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">{title}</div>
          <div className="h-8 border-b border-slate-300 mt-2" />
          <div className="text-[10px] text-slate-400 mt-1">تاريخ التوقيع: <span className="num">{fmtDate(date)}</span></div>
        </>
      ) : (
        <>
          <div className="h-14 border-b border-dashed border-slate-300 flex items-end justify-center pb-1 text-[10px] text-slate-300">بانتظار التوقيع</div>
          <button
            type="button" disabled={disabled} onClick={onSign}
            className="mt-2 w-full min-h-[44px] rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5"
          >
            <PenLine className="w-3.5 h-3.5" />توقيع الآن
          </button>
        </>
      )}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState(DEFAULT_CLIENT_ID)
  const [date, setDate] = useState(DEFAULT_DATE)
  const site = useMemo(() => siteForClient(clientId), [clientId])
  const [dept, setDept] = useState(site.departments[0])
  const client = CLIENTS.find((c) => c.id === clientId) ?? CLIENTS[0]

  const [supSigned, setSupSigned] = useState(false)
  const [supName, setSupName] = useState(USERS.find((u) => u.role === 'مشرف موقع' && u.site === site.name)?.name ?? 'م. خلدون المجالي')
  const [supTitle, setSupTitle] = useState('مشرف موقع — تجوال')

  const [clientSigned, setClientSigned] = useState(false)
  const [clientRepName, setClientRepName] = useState(USERS.find((u) => u.role === 'ممثل العميل')?.name ?? 'ممثل العميل المفوَّض')
  const [clientRepTitle, setClientRepTitle] = useState('ممثل العميل المفوَّض بالاعتماد')

  const [signing, setSigning] = useState<null | 'supervisor' | 'client'>(null)
  const [draftName, setDraftName] = useState('')
  const [draftTitle, setDraftTitle] = useState('')
  const [toast, setToast] = useState('')

  useEffect(() => {
    setDept(site.departments[0])
  }, [site])

  useEffect(() => {
    setSupSigned(false)
    setClientSigned(false)
  }, [clientId, dept, date])

  const rows = useMemo(() => buildSheetRows(site.id, dept, date), [site, dept, date])
  const isAmco = client.id === 'CL-06'
  const bothSigned = supSigned && clientSigned

  const totalHours = rows.reduce((s, r) => s + r.hours, 0)
  const presentCount = rows.filter((r) => r.kind === 'عمل' && r.hours > 0).length

  function flash(msg: string) { setToast(msg); window.setTimeout(() => setToast(''), 2600) }

  function openSign(party: 'supervisor' | 'client') {
    setSigning(party)
    if (party === 'supervisor') { setDraftName(supName); setDraftTitle(supTitle) }
    else { setDraftName(clientRepName); setDraftTitle(clientRepTitle) }
  }
  function confirmSign() {
    if (signing === 'supervisor') { setSupName(draftName); setSupTitle(draftTitle); setSupSigned(true); flash('تم توقيع المشرف من طرف تجوال.') }
    else if (signing === 'client') { setClientRepName(draftName); setClientRepTitle(draftTitle); setClientSigned(true); flash('تم توقيع ممثل العميل — الكشف موثّق نهائياً.') }
    setSigning(null)
  }
  function regenerate() { setSupSigned(false); setClientSigned(false); flash('تمت إعادة توليد المعاينة — التوقيعان بانتظار الاعتماد من جديد.') }

  const baseCols: Col<SheetRow>[] = [
    { key: 'idx', header: '#', align: 'center', width: '28px', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    { key: 'jobNo', header: 'الرقم الموحد', width: '76px', render: (r) => <Code className="text-blue-700 font-bold">{r.jobNo}</Code> },
    {
      key: 'name', header: 'الاسم والمسمى الوظيفي', render: (r) => (
        <div>
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <span>{r.name}</span>
            {KIND_BADGE[r.kind] && <Badge tone={r.kind === 'غياب' ? 'red' : r.kind === 'إجازة معتمدة' ? 'blue' : 'slate'}>{KIND_BADGE[r.kind]}</Badge>}
          </div>
          <div className="text-[10px] text-slate-500">{r.jobTitle}</div>
        </div>
      ),
    },
  ]

  const standardCols: Col<SheetRow>[] = [
    ...baseCols,
    { key: 'in', header: 'الدخول', align: 'center', width: '68px', render: (r) => r.inTime ? <span className="num">{r.inTime}</span> : <span className="num text-slate-300">--:--</span> },
    { key: 'out', header: 'الخروج', align: 'center', width: '68px', render: (r) => r.outTime ? <span className="num">{r.outTime}</span> : <span className="num text-slate-300">--:--</span> },
    { key: 'basic', header: 'ساعات أساسية', align: 'center', width: '84px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.basic, 0)} />, render: (r) => <Num kind="hours" value={r.basic} tone={r.basic === 0 ? 'muted' : 'plain'} /> },
    { key: 'ot', header: 'إضافي', align: 'center', width: '72px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.ot, 0)} />, render: (r) => <Num kind="hours" value={r.ot} tone={r.ot > 0 ? 'good' : 'muted'} /> },
    { key: 'total', header: 'الإجمالي', align: 'center', width: '84px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.hours, 0)} suffix=" h" />, render: (r) => <Num kind="hours" value={r.hours} tone="total" /> },
  ]

  const amcoCols: Col<SheetRow>[] = [
    ...baseCols,
    { key: 'basic', header: 'أساسي', align: 'center', width: '76px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.basic, 0)} />, render: (r) => <Num kind="hours" value={r.basic} tone={r.basic === 0 ? 'muted' : 'plain'} /> },
    { key: 'ot', header: 'إضافي', align: 'center', width: '76px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.ot, 0)} />, render: (r) => <Num kind="hours" value={r.ot} tone={r.ot > 0 ? 'good' : 'muted'} /> },
    { key: 'holiday', header: 'عطلة رسمية', align: 'center', width: '84px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.holiday, 0)} />, render: (r) => <Num kind="hours" value={r.holiday} tone={r.holiday > 0 ? 'total' : 'muted'} /> },
    { key: 'total', header: 'الإجمالي', align: 'center', width: '84px', total: (rs) => <Num kind="hours" tone="total" value={rs.reduce((s, r) => s + r.hours, 0)} suffix=" h" />, render: (r) => <Num kind="hours" value={r.hours} tone="total" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileSignature className="w-4 h-4" />}
      actions={bothSigned ? (
        <div className="flex items-center gap-2">
          <Badge tone="emerald" dot>موثّق نهائياً</Badge>
          <Button variant="ghost" touch icon={<Unlock className="w-4 h-4" />} onClick={regenerate}>إعادة توليد المعاينة</Button>
          <Button variant="secondary" touch icon={<Printer className="w-4 h-4" />} onClick={() => window.print()}>طباعة</Button>
        </div>
      ) : !supSigned ? (
        <Button variant="primary" touch icon={<PenLine className="w-4 h-4" />} onClick={() => openSign('supervisor')}>توقيع تجوال — المشرف</Button>
      ) : (
        <div className="flex items-center gap-2">
          <Badge tone="blue" dot>موقَّع — {supName}</Badge>
          <Button variant="primary" touch icon={<PenLine className="w-4 h-4" />} onClick={() => openSign('client')}>توقيع العميل — المفوَّض</Button>
        </div>
      )}
      toolbar={(
        <>
          <Control label="قالب / عميل">
            <ControlSelect value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.invoiceTemplate}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الموقع"><span className="font-bold text-slate-800">{site.name}</span></Control>
          <Control label="القسم">
            <ControlSelect value={dept} onChange={(e) => setDept(e.target.value)}>
              {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
          <Control label="التاريخ">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 cursor-pointer" />
          </Control>
          {isAmco && <Badge tone="orange">قالب مركّب — <span className="num">3</span> مستويات ساعات</Badge>}
        </>
      )}
    >
      <Card className="shrink-0" title="حالة الاعتماد والتوقيع الثنائي" icon={<FileSignature className="w-3.5 h-3.5" />} refId="FR-ATT-7" bodyClass="p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <Stat label="عدد العاملين" value={<Num kind="int" value={rows.length} bold />} />
            <div className="h-6 w-px bg-slate-200" />
            <div className="flex items-center gap-1.5"><StatusDot tone="emerald" /><span className="text-[10px] text-slate-500 font-semibold">حضور مكتمل</span><Num kind="int" value={presentCount} tone="good" bold /></div>
            <div className="h-6 w-px bg-slate-200" />
            <div className="flex items-center gap-1.5"><StatusDot tone={supSigned ? 'blue' : 'slate'} /><span className="text-[10px] text-slate-500 font-semibold">تجوال</span><span className="text-[11px] font-bold">{supSigned ? 'موقَّع' : 'بانتظار'}</span></div>
            <div className="flex items-center gap-1.5"><StatusDot tone={clientSigned ? 'emerald' : 'slate'} /><span className="text-[10px] text-slate-500 font-semibold">العميل</span><span className="text-[11px] font-bold">{clientSigned ? 'موقَّع' : 'بانتظار'}</span></div>
          </div>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded">
            <span className="text-[10px] font-semibold text-slate-500">مجموع الساعات</span>
            <Num kind="hours" tone="total" value={totalHours} suffix=" h" className="text-sm" />
          </div>
        </div>
      </Card>

      <div className="text-center shrink-0">
        <span className="text-[10px] text-slate-400 font-semibold">معاينة الطباعة — مقاس A4</span>
      </div>

      {/* Print-preview framing: white A4-ish sheet on a slate ground (Page's main already provides the slate-100 ground). */}
      <div className="w-full max-w-[820px] mx-auto shrink-0">
        <div className="relative bg-white border border-slate-300 shadow-xl p-8" style={{ minHeight: 760 }}>
          {bothSigned && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
              <span className="text-emerald-600/15 text-7xl font-extrabold rotate-[-18deg] select-none whitespace-nowrap border-8 border-emerald-600/15 rounded-2xl px-8 py-3">
                موقَّع ونهائي
              </span>
            </div>
          )}

          <div className="relative text-center border-b-2 border-slate-800 pb-3 mb-3">
            <div className="text-sm font-extrabold text-slate-900">تجوال لخدمات القوى العاملة</div>
            <div className="text-xs font-bold text-slate-600 mt-0.5">كشف الحضور اليومي الموقَّع</div>
            <div className="text-[10px] text-slate-400 mt-1 num">{client.invoiceTemplate} · FR-ATT-7</div>
          </div>

          <div className="relative grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] mb-4">
            <div>العميل: <strong className="text-slate-800">{client.name}</strong></div>
            <div>رقم العقد: <Code className="font-bold">{client.contractNo}</Code></div>
            <div>الموقع: <strong className="text-slate-800">{site.name}</strong></div>
            <div>القسم: <strong className="text-slate-800">{dept}</strong></div>
            <div>التاريخ: <span className="num font-bold">{fmtDate(date)}</span></div>
            <div>عدد العاملين: <span className="num font-bold">{rows.length}</span></div>
          </div>

          <div className="relative">
            <DataTable
              touch
              stickyHead={false}
              cols={isAmco ? amcoCols : standardCols}
              rows={rows}
              rowKey={(r) => r.contractId}
              footer
              countLabel="عامل"
              empty="لا يوجد عمال ضمن هذا القسم لهذا اليوم"
              className="border border-slate-200 rounded"
            />
          </div>

          {isAmco && (
            <div className="relative mt-3">
              <Callout tone="amber" title="ملخص فئات الساعات — قالب AMCO (3 مستويات)">
                <div className="grid grid-cols-3 gap-2 num text-[11px] pt-1">
                  <span>أساسي: <strong>{rows.reduce((s, r) => s + r.basic, 0).toFixed(1)} h</strong></span>
                  <span>إضافي: <strong>{rows.reduce((s, r) => s + r.ot, 0).toFixed(1)} h</strong></span>
                  <span>عطلة رسمية: <strong>{rows.reduce((s, r) => s + r.holiday, 0).toFixed(1)} h</strong></span>
                </div>
              </Callout>
            </div>
          )}

          <div className="relative grid grid-cols-2 gap-6 mt-6 pt-4 border-t border-slate-300">
            <SignatureBlock heading="تجوال — المشرف المسؤول" party="blue" signed={supSigned} name={supName} title={supTitle} date={date} onSign={() => openSign('supervisor')} />
            <SignatureBlock heading="العميل — المفوَّض بالاعتماد" party="emerald" signed={clientSigned} name={clientRepName} title={clientRepTitle} date={date} onSign={() => openSign('client')} disabled={!supSigned} />
          </div>

          <div className="relative text-center text-[9px] text-slate-300 mt-4 num">DOC-{site.id}-{dept.slice(0, 4)}-{date} · FR-ATT-7</div>
        </div>
      </div>

      <Modal
        open={!!signing}
        onClose={() => setSigning(null)}
        icon={signing === 'client' ? <ShieldCheck className="w-4 h-4 text-emerald-400" /> : <PenLine className="w-4 h-4 text-blue-400" />}
        title={signing === 'client' ? 'توقيع ممثل العميل المفوَّض' : 'توقيع مشرف تجوال المسؤول'}
        refId="FR-ATT-7"
        width="max-w-sm"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setSigning(null)}>إلغاء</Button>
            <Button variant={signing === 'client' ? 'success' : 'primary'} touch icon={<CheckCircle2 className="w-4 h-4" />} onClick={confirmSign}>تأكيد التوقيع</Button>
          </>
        )}
      >
        <Field label="الاسم الكامل" required><Input value={draftName} onChange={(e) => setDraftName(e.target.value)} /></Field>
        <Field label="المسمى / الصفة" required><Input value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} /></Field>
        <Callout tone={signing === 'client' ? 'emerald' : 'blue'} icon={<Sparkles className="w-3.5 h-3.5" />}>
          يُسجَّل التوقيع باسم الموقِّع وتاريخه ضمن سجل التدقيق، ويُعتبر الكشف موثّقاً نهائياً بعد توقيع الطرفين (FR-ATT-7).
        </Callout>
      </Modal>

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
