import { useState } from 'react'
import { CloudOff, Wifi, CheckCheck, Users, Inbox, Sparkles, RotateCcw, Lock, AlertTriangle, ListChecks, HardDriveDownload, KeyRound, DatabaseZap } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import { Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { SITES } from '../../data/core'
import { employeesByDept } from '../../data/employees'
import { fmtDate, dayOfWeekAr } from '../../lib/format'
import { seeded } from '../../lib/utils'

// ── screen scope — Shidiya: 4.5-hour drive, «ما فيها بث» (PRD §7.2) ─────────
const SITE = SITES.find((s) => s.id === 'JPMC')!
const TODAY = '2026-08-26'
const ROSTER_SYNCED_AT = '2026-08-26 06:10'

type CaptureRow = {
  jobNo: string
  name: string
  jobTitle: string
  attendanceType: string
  suggested: number
  hours: number
  status: 'مقترح' | 'معدّل'
  exceptionType: string | null
  note: string
}

/** Cached roster slice → suggested fill, per §7.2's read-only reference-data list. */
function buildBaseRows(dept: string): CaptureRow[] {
  const rnd = seeded(dept.length * 97 + dept.charCodeAt(0) * 7)
  return employeesByDept(SITE.id, dept).map((e) => {
    const suggested = e.attendanceType === 'شفتات' ? 12 : e.attendanceType === 'مقطوع' ? 10 : 8
    const r = rnd()
    let hours = suggested
    let exceptionType: string | null = null
    if (r < 0.06) { hours = 0; exceptionType = 'غياب' }
    else if (r < 0.10) { hours = +(suggested / 2).toFixed(1); exceptionType = 'نصف يوم' }
    else if (r < 0.14) { hours = suggested; exceptionType = 'إجازة معتمدة' }
    else if (r < 0.19) { hours = Math.max(0, suggested - 2); exceptionType = 'مغادرة مبكرة' }
    return {
      jobNo: e.jobNo, name: e.name, jobTitle: e.jobTitle, attendanceType: e.attendanceType,
      suggested, hours, status: exceptionType ? 'معدّل' : 'مقترح', exceptionType, note: '',
    }
  })
}

type OutboxSheet = { id: string; department: string; date: string; headcount: number; totalHours: number; exceptions: number; capturedAt: string }

const SEED_OUTBOX: OutboxSheet[] = [
  { id: 'OUT-1', department: 'السلامة العامة', date: '2026-08-24', headcount: 31, totalHours: 356, exceptions: 3, capturedAt: '2026-08-24 18:40' },
  { id: 'OUT-2', department: 'التعدين — شفت B', date: '2026-08-25', headcount: 48, totalHours: 552, exceptions: 5, capturedAt: '2026-08-25 18:52' },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [dept, setDept] = useState(SITE.departments[0])
  const [isOnline, setIsOnline] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, Partial<CaptureRow>>>({})
  const [signedDepts, setSignedDepts] = useState<Set<string>>(new Set())
  const [outbox, setOutbox] = useState<OutboxSheet[]>(SEED_OUTBOX)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [justQueued, setJustQueued] = useState(false)

  const baseRows = buildBaseRows(dept)
  const rows: CaptureRow[] = baseRows.map((r) => ({ ...r, ...overrides[r.jobNo] }))
  const locked = signedDepts.has(dept)

  const editedCount = rows.filter((r) => r.status === 'معدّل').length
  const totalHours = rows.reduce((s, r) => s + r.hours, 0)

  function patch(jobNo: string, p: Partial<CaptureRow>) {
    if (locked) return
    setOverrides((prev) => ({ ...prev, [jobNo]: { ...prev[jobNo], ...p, status: 'معدّل' } }))
  }
  function resetRow(jobNo: string, suggested: number) {
    if (locked) return
    setOverrides((prev) => ({ ...prev, [jobNo]: { hours: suggested, status: 'مقترح', exceptionType: null } }))
  }
  function onDeptChange(d: string) {
    setDept(d)
    setOverrides({})
  }
  function confirmSignOff() {
    setOutbox((prev) => [
      { id: `OUT-${prev.length + 1}`, department: dept, date: TODAY, headcount: rows.length, totalHours: +totalHours.toFixed(1), exceptions: editedCount, capturedAt: '2026-08-26 13:15' },
      ...prev,
    ])
    setSignedDepts((prev) => new Set(prev).add(dept))
    setConfirmOpen(false)
    setJustQueued(true)
    setTimeout(() => setJustQueued(false), 3000)
  }

  const cols: Col<CaptureRow>[] = [
    { key: 'i', header: '#', width: '32px', align: 'center', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    { key: 'emp', header: 'الموظف', render: (r) => (
      <div><div className="font-bold text-slate-800">{r.name}</div><div className="text-[11px] text-slate-500">{r.jobTitle} — <Code>{r.jobNo}</Code></div></div>
    ) },
    { key: 'sug', header: 'المقترح', align: 'center', render: (r) => <span className="flex items-center justify-center gap-1"><Sparkles className="w-3 h-3 text-amber-500" /><Num value={r.suggested} kind="hours" suffix="h" tone="muted" /></span> },
    { key: 'hours', header: 'الساعات المسجَّلة', align: 'center', width: '150px', render: (r) => (
      <Input type="number" step="0.5" numeric disabled={locked}
        className="min-h-[44px] w-24 mx-auto text-center text-sm font-bold"
        value={r.hours} onChange={(e) => patch(r.jobNo, { hours: parseFloat(e.target.value) || 0 })} />
    ) },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => r.status === 'مقترح'
      ? <Badge tone="slate">مطابق للمقترح</Badge>
      : <Badge tone="blue">{r.exceptionType ?? 'معدّل يدوياً'}</Badge> },
    { key: 'quick', header: 'إجراء سريع', align: 'center', width: '210px', render: (r) => (
      <div className="flex items-center justify-center gap-1.5">
        <Button touch variant="secondary" disabled={locked} className="!px-2.5 text-[11px]" onClick={() => patch(r.jobNo, { hours: 0, exceptionType: 'غياب' })}>غياب</Button>
        <Button touch variant="secondary" disabled={locked} className="!px-2.5 text-[11px]" onClick={() => patch(r.jobNo, { hours: +(r.suggested / 2).toFixed(1), exceptionType: 'نصف يوم' })}>نصف يوم</Button>
        <Button touch variant="ghost" disabled={locked || r.status === 'مقترح'} className="!px-2.5 text-[11px]" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => resetRow(r.jobNo, r.suggested)}>استعادة</Button>
      </div>
    ) },
  ]

  return (
    <Page
      screen={screen}
      icon={<CloudOff className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع"><span className="text-xs font-bold text-slate-800">{SITE.name} — {SITE.geo}</span></Control>
          <Control label="اليوم"><span className="num text-xs font-bold text-slate-800">{fmtDate(TODAY)} — {dayOfWeekAr(TODAY)}</span></Control>
          <Control label="قسم اليوم">
            <ControlSelect value={dept} onChange={(e) => onDeptChange(e.target.value)}>
              {SITE.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
          <Control label="محاكاة الاتصال — للعرض فقط">
            <Segmented touch value={isOnline ? 'on' : 'off'} onChange={(v) => setIsOnline(v === 'on')}
              options={[{ value: 'off', label: 'دون اتصال', icon: <CloudOff className="w-3.5 h-3.5" /> }, { value: 'on', label: 'متصل', icon: <Wifi className="w-3.5 h-3.5" /> }]} />
          </Control>
        </>
      }
    >
      {isOnline ? (
        <Callout tone="emerald" icon={<Wifi className="w-4 h-4" />} title="متصل الآن" className="shrink-0"
          right={<span className="text-[11px] font-semibold">الالتقاط يستمر محلياً كالمعتاد</span>}>
          العناصر المعلّقة في الصادر لا تُرسل من هنا تلقائياً — تابع «حالة المزامنة» (T-11) لبدء الإرسال يدوياً.
        </Callout>
      ) : (
        <Callout tone="blue" icon={<CloudOff className="w-4 h-4" />} title={<span className="flex items-center gap-1.5"><StatusDot tone="slate" />لا يوجد اتصال — العمل مستمر محلياً</span>} className="shrink-0">
          كل ما تسجّله الآن يُحفظ على الجهاز ويُرفَق برقم تعريف فريد — لا داعي للانتظار أو إعادة المحاولة. سيُزامَن تلقائياً عند توفر الشبكة.
        </Callout>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عدد الموظفين" value={<Num value={rows.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" context={dept} />
        <KpiCard label="استثناءات محرَّرة" value={<Num value={editedCount} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="amber" context="عن المقترح الآلي" />
        <KpiCard label="إجمالي الساعات" value={<Num value={totalHours} kind="hours" />} icon={<ListChecks className="w-4 h-4" />} tone="slate" context="لكشف اليوم الحالي" />
        <KpiCard label="كشوف بانتظار المزامنة" value={<Num value={outbox.length} kind="int" tone={outbox.length ? 'bad' : 'good'} />} icon={<Inbox className="w-4 h-4" />} tone="red" context="الصادر المحلي — outbox" />
      </div>

      <Card
        title={<span className="flex items-center gap-2">كشف الحضور — {dept} {locked && <Badge tone="slate" dot>مقفل — بانتظار المزامنة</Badge>}</span>}
        icon={<Sparkles className="w-3.5 h-3.5" />}
        refId="§7.2"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        actions={<span className="text-[10px] text-slate-400">شريحة الروستر المخزَّنة: <span className="num">{ROSTER_SYNCED_AT}</span></span>}
      >
        <DataTable touch cols={cols} rows={rows} rowKey={(r) => r.jobNo} footer countLabel="موظف"
          rowTone={(r) => r.status === 'معدّل' ? 'info' : undefined} />
      </Card>

      <div className="flex items-center justify-between gap-3 shrink-0 bg-white border border-slate-200 rounded p-2.5">
        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
          {locked ? <><Lock className="w-3.5 h-3.5 text-slate-400" /> تم توقيع هذا الكشف محلياً — بانتظار دوره في الصادر.</> : <>راجع الاستثناءات فقط ثم وقّع الكشف — لا حاجة لإعادة تعبئة الحضور الكامل.</>}
        </div>
        <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} disabled={locked} onClick={() => setConfirmOpen(true)}>
          توقيع واعتماد كشف اليوم
        </Button>
      </div>

      {justQueued && (
        <Callout tone="emerald" icon={<CheckCheck className="w-4 h-4" />} className="shrink-0">
          تم حفظ الكشف محلياً وإضافته للصادر — لا يتطلب اتصالاً الآن. راجع «حالة المزامنة» (T-11) لمتابعة الإرسال.
        </Callout>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        {outbox.length > 0 && (
          <Card title="كشوف هذا الجهاز بانتظار المزامنة" icon={<Inbox className="w-3.5 h-3.5" />} bodyClass="p-2.5">
            <div className="flex flex-wrap gap-2">
              {outbox.slice(0, 6).map((o) => (
                <div key={o.id} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-[11px]">
                  <Badge tone="slate" dot>معلَّق</Badge>
                  <span className="font-bold text-slate-700">{o.department}</span>
                  <span className="num text-slate-500">{fmtDate(o.date)}</span>
                  <span className="text-slate-400">|</span>
                  <span className="text-slate-600">عدد <Num value={o.headcount} kind="int" bold /></span>
                  <span className="text-slate-400">|</span>
                  <span className="num text-slate-400">{o.capturedAt}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card title="لماذا هذا يعمل بلا شبكة" icon={<DatabaseZap className="w-3.5 h-3.5" />} refId="§7.2" bodyClass="p-2.5">
          <ul className="space-y-1.5 text-[11px] text-slate-600">
            <li className="flex items-start gap-1.5"><HardDriveDownload className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />الصادر يُكتب أولاً ويُزامَن أولاً — دائم عبر إعادة تشغيل التطبيق؛ نسخة البيانات المرجعية تُعامَل كقابلة للإتلاف لأن تخزين iPadOS قد يُفرغها تحت ضغط المساحة.</li>
            <li className="flex items-start gap-1.5"><KeyRound className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />كل توقيع يحمل مفتاح تكرار (idempotency key) من الجهاز — إعادة الإرسال عند اضطراب الشبكة لا تُنتج نسخاً مكررة.</li>
            <li className="flex items-start gap-1.5"><Lock className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />لا استرجاع تلقائي للأخير-يكتب-يفوز على بيانات مالية — أي تعارض مع تعديل مركزي مزامَن لاحقاً ينتقل لقائمة مراجعة بدل الكتابة فوقه (T-11).</li>
          </ul>
        </Card>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="تأكيد توقيع كشف اليوم"
        icon={<CheckCheck className="w-4 h-4" />}
        refId="FR-ATT-7"
        footer={<>
          <Button variant="secondary" touch onClick={() => setConfirmOpen(false)}>تراجع</Button>
          <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} onClick={confirmSignOff}>توقيع وإضافة للصادر</Button>
        </>}
      >
        <p className="text-xs text-slate-600">سيُحفظ الكشف محلياً فوراً ويُضاف لقائمة الانتظار — الإرسال يتم لاحقاً دون تدخل يدوي عند توفر الاتصال.</p>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">القسم</div><div className="font-bold text-slate-800">{dept}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">التاريخ</div><div className="num font-bold text-slate-800">{fmtDate(TODAY)}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">عدد الموظفين</div><div className="num font-bold text-slate-800"><Num value={rows.length} kind="int" /></div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">إجمالي الساعات</div><div className="num font-bold text-slate-800"><Num value={totalHours} kind="hours" /></div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2 col-span-2"><div className="micro">استثناءات عن المقترح</div><div className="num font-bold text-amber-700"><Num value={editedCount} kind="int" /></div></div>
        </div>
      </Modal>
    </Page>
  )
}
