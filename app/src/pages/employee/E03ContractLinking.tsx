import { useCallback, useEffect, useState } from 'react'
import {
  GitMerge, PlusCircle, Save, MapPin, Star, Ban, Edit3,
  ShieldCheck, DollarSign, CalendarRange, Info, AlertTriangle, CheckCircle2,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { EMPLOYEES, FEATURED, employeeByJobNo, type Contract } from '../../data/employees'
import { SITES, JOB_TITLES, ATT_TYPE_TONE, SS_EMPLOYEE_RATE, type AttendanceType } from '../../data/core'
import { WORK_PACKAGES } from '../../data/billing'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'

/** English billing-title gloss per internal job code — screen-local, no shared data touched. */
const JOB_TITLE_EN: Record<string, string> = {
  'JT-01': 'General Labourer', 'JT-02': 'Skilled Worker', 'JT-03': 'Mechanical Technician',
  'JT-04': 'Electrical Technician', 'JT-05': 'Senior Welder', 'JT-06': 'Equipment Operator',
  'JT-07': 'Truck Driver', 'JT-08': 'Site Supervisor', 'JT-09': 'Section Engineer',
  'JT-10': 'Safety Observer', 'JT-11': 'Hospitality Worker', 'JT-12': 'Warehouse Keeper',
  'JT-13': 'Scaffolding Technician', 'JT-14': 'Refractory Technician', 'JT-15': 'Site Accountant',
}

/** Nominal hours/day per attendance type — used only to size the overlap-hours warning. */
const NOMINAL_HOURS: Record<AttendanceType, number> = { 'شهري': 8, 'شفتات': 12, 'يوميات': 8, 'مقطوع': 8 }

const YEAR = 2026
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const jobTitleOf = (code: string) => JOB_TITLES.find((j) => j.code === code) ?? JOB_TITLES[0]
const siteOf = (id: string) => SITES.find((s) => s.id === id) ?? SITES[0]

/** Work package the contract is billed under — deterministic pick from the site's client packages. */
function workPackageOf(c: Contract) {
  const pkgs = WORK_PACKAGES.filter((w) => w.clientId === siteOf(c.siteId).client)
  if (pkgs.length === 0) return null
  return pkgs[(c.attendanceType === 'يوميات' ? 1 : 0) % pkgs.length]
}

/** Commercial billing reference printed on the client invoice line (FR-BIL-1). */
const billingRefOf = (c: Contract) => `${c.siteId}-${c.jobCode}`

/** Clip a contract's [from, to] to the 2026 month axis (1..12), open-ended = runs to year end. */
function monthRange(from: string, to: string | null): [number, number] {
  const f = new Date(from + 'T00:00:00')
  const start = f.getFullYear() < YEAR ? 1 : f.getFullYear() > YEAR ? 12 : f.getMonth() + 1
  let end = 12
  if (to) {
    const t = new Date(to + 'T00:00:00')
    end = t.getFullYear() < YEAR ? 1 : t.getFullYear() > YEAR ? 12 : t.getMonth() + 1
  }
  return [Math.min(Math.max(start, 1), 12), Math.min(Math.max(end, 1), 12)]
}

const rangesOverlap = (aFrom: string, aTo: string | null, bFrom: string, bTo: string | null) =>
  aFrom <= (bTo ?? '9999-12-31') && bFrom <= (aTo ?? '9999-12-31')

const nextContractId = (jobNo: string, existing: Contract[]) => `CNT-${jobNo}-${existing.length + 1}`

/** Multi-contract employees float to the top of the picker — this screen exists for them. */
const EMPLOYEE_OPTIONS = [...EMPLOYEES].sort((a, b) => {
  const ma = a.contracts.length > 1 ? 0 : 1
  const mb = b.contracts.length > 1 ? 0 : 1
  return ma !== mb ? ma - mb : a.jobNo.localeCompare(b.jobNo)
})

type FormState = {
  id: string | null
  siteId: string
  department: string
  jobCode: string
  attendanceType: AttendanceType
  rate: string
  rateUnit: Contract['rateUnit']
  billRate: string
  otEligible: boolean
  from: string
  to: string
  primary: boolean
}

const emptyForm = (siteId: string): FormState => ({
  id: null, siteId, department: siteOf(siteId).departments[0], jobCode: JOB_TITLES[0].code,
  attendanceType: 'يوميات', rate: '', rateUnit: 'يوم', billRate: '', otEligible: true,
  from: `${YEAR}-01-01`, to: '', primary: false,
})

function buildContractFields(form: FormState, rate: number, billRate: number) {
  return {
    siteId: form.siteId, department: form.department, jobCode: form.jobCode,
    attendanceType: form.attendanceType, from: form.from, to: form.to || null,
    rate, rateUnit: form.rateUnit, billRate, otEligible: form.otEligible,
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [jobNo, setJobNo] = useState(FEATURED.jobNo)
  const employee = employeeByJobNo(jobNo) ?? FEATURED
  const [contracts, setContracts] = useState<Contract[]>(employee.contracts)
  const [toast, setToast] = useState<React.ReactNode>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState<FormState>(() => emptyForm(employee.siteId))
  const [formError, setFormError] = useState<string | null>(null)

  function flash(msg: React.ReactNode) {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2800)
  }

  function pickEmployee(next: string) {
    setJobNo(next)
    setContracts((employeeByJobNo(next) ?? FEATURED).contracts)
  }

  function setPrimary(id: string) {
    setContracts((prev) => prev.map((c) => ({ ...c, primary: c.id === id })))
    flash(<>تم تعيين العقد <Code>{id}</Code> كعقد أساسي — سيُوجَّه اشتراك الضمان والسلف إليه حصراً (PRD-INV-20).</>)
  }

  function terminate(id: string) {
    setContracts((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'منتهٍ' } : c)))
    flash(<>تم إنهاء العقد <Code>{id}</Code>. سيتوقف احتساب الساعات له من تاريخ الإغلاق.</>)
  }

  const openNew = useCallback(() => {
    setForm(emptyForm(employee.siteId))
    setFormError(null)
    setModalOpen(true)
  }, [employee.siteId])

  // DS-55 — the key hints printed on the buttons are live, not decoration.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        openNew()
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        flash('تم حفظ كافة إعدادات وربط العقود بنجاح.')
      } else if (e.key === 'Escape') {
        setModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openNew])

  function openEdit(c: Contract) {
    setForm({
      id: c.id, siteId: c.siteId, department: c.department, jobCode: c.jobCode,
      attendanceType: c.attendanceType, rate: String(c.rate), rateUnit: c.rateUnit,
      billRate: String(c.billRate), otEligible: c.otEligible, from: c.from, to: c.to ?? '', primary: c.primary,
    })
    setFormError(null)
    setModalOpen(true)
  }

  function submit() {
    const rate = Number(form.rate)
    const billRate = Number(form.billRate)
    if (!form.from || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(billRate) || billRate <= 0) {
      setFormError('الحقول المطلوبة: تاريخ البدء، ريت الموظف، وريت الفوترة — أكبر من صفر.')
      return
    }
    const conflict = contracts.find(
      (c) => c.id !== form.id && c.status === 'نشط' && c.siteId === form.siteId && c.department === form.department
        && rangesOverlap(form.from, form.to || null, c.from, c.to),
    )
    if (conflict) {
      setFormError(`تعارض: العقد ${conflict.id} نشط بنفس الموقع والقسم (${siteOf(conflict.siteId).name} — ${conflict.department}) خلال هذه الفترة.`)
      return
    }
    const fields = buildContractFields(form, rate, billRate)
    setContracts((prev) => {
      let next: Contract[]
      if (form.id) {
        next = prev.map((c) => (c.id === form.id ? { ...c, ...fields } : c))
      } else {
        next = [...prev, { id: nextContractId(employee.jobNo, prev), ...fields, primary: false, status: 'نشط' }]
      }
      if (form.primary) {
        const targetId = form.id ?? next[next.length - 1].id
        next = next.map((c) => ({ ...c, primary: c.id === targetId }))
      }
      return next
    })
    setModalOpen(false)
    flash(form.id
      ? <>تم تحديث العقد <Code>{form.id}</Code> بنجاح.</>
      : 'تمت إضافة العقد الجديد وربطه بملف الموظف وسجل الفوترة.')
  }

  const primaryContract = contracts.find((c) => c.primary)
  const activeCount = contracts.filter((c) => c.status === 'نشط').length
  const monthActive = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1
    return contracts.filter((c) => c.status === 'نشط').filter((c) => {
      const [s, e] = monthRange(c.from, c.to)
      return m >= s && m <= e
    })
  })
  const overlapMonths = monthActive.map((cs, i) => ({ month: i + 1, contracts: cs })).filter((x) => x.contracts.length > 1)
  const hasOverlap = overlapMonths.length > 0
  const overlapHoursPerDay = hasOverlap
    ? overlapMonths[0].contracts.reduce((sum, c) => sum + NOMINAL_HOURS[c.attendanceType], 0)
    : 0
  const overlapStart = hasOverlap ? overlapMonths[0].month : 0
  const overlapEnd = hasOverlap ? overlapMonths[overlapMonths.length - 1].month : 0

  /** Approved-sample column set (docs/samples — ربط وادارة العقود المتعددة.html). */
  const contractCols: Col<Contract>[] = [
    {
      key: 'primary', header: 'الأساسي', align: 'center', width: '54px',
      render: (c) => (
        <button
          type="button" onClick={() => setPrimary(c.id)} disabled={c.status !== 'نشط'}
          title={c.primary ? 'العقد الأساسي الحالي' : 'اضغط لجعله العقد الأساسي للاستقطاعات'}
          className={cn('transition disabled:cursor-not-allowed', c.primary ? 'text-amber-500' : 'text-slate-300 hover:text-amber-500')}
        >
          <Star className={cn('w-4 h-4', c.primary && 'fill-amber-400')} />
        </button>
      ),
    },
    {
      key: 'id', header: 'رقم العقد والموقع', width: '150px',
      render: (c) => (
        <div>
          <div className="flex items-center gap-1.5">
            <Code className={cn('font-bold', c.primary ? 'text-blue-700' : 'text-slate-700')}>{c.id}</Code>
            {c.status !== 'نشط' && <Badge tone={c.status === 'معلّق' ? 'amber' : 'red'}>{c.status}</Badge>}
          </div>
          <div className="text-[11px] font-semibold text-slate-800 flex items-center gap-1">
            <MapPin className="w-3 h-3 text-slate-400" />{siteOf(c.siteId).name}
          </div>
        </div>
      ),
    },
    {
      key: 'dept', header: 'القسم الداخلي والحزمة', width: '170px',
      render: (c) => {
        const wp = workPackageOf(c)
        return (
          <div>
            <div className="font-semibold text-slate-800">{c.department}</div>
            {wp && <div className="text-[10px] text-slate-400"><Code>WP</Code>: {wp.title} — <Code>{wp.poNumber}</Code></div>}
          </div>
        )
      },
    },
    {
      key: 'title', header: 'المسمى والدرجة (الداخلي)', width: '160px',
      render: (c) => {
        const jt = jobTitleOf(c.jobCode)
        return (
          <div>
            <div className="font-bold text-slate-800">{jt.name}</div>
            <div className="text-[10px] text-slate-500">درجة: <Code className="font-bold text-slate-700">{jt.grade}</Code></div>
          </div>
        )
      },
    },
    {
      key: 'billing', header: 'مسمى الفوترة (العميل)', width: '160px',
      render: (c) => (
        <div>
          <div className="font-semibold text-purple-900">{JOB_TITLE_EN[c.jobCode] ?? jobTitleOf(c.jobCode).name}</div>
          <div className="text-[10px] text-slate-400"><Code>Ref: {billingRefOf(c)}</Code></div>
        </div>
      ),
    },
    {
      key: 'att', header: 'نوع الدوام', align: 'center', width: '90px',
      render: (c) => <Badge tone={ATT_TYPE_TONE[c.attendanceType]}>{c.attendanceType}</Badge>,
    },
    {
      key: 'rate', header: 'ريت الموظف', sub: 'Pay Rate', align: 'end', width: '110px',
      render: (c) => (
        <div>
          <Num value={c.rate} kind="money" bold />
          <div className="text-[10px] text-slate-400">أجر لكل {c.rateUnit}</div>
        </div>
      ),
    },
    {
      key: 'bill', header: 'ريت الفوترة', sub: 'Billing', align: 'end', width: '110px',
      render: (c) => (
        <div>
          <Num value={c.billRate} kind="money" tone="good" bold />
          <div className="text-[10px] text-emerald-600">سعر البيع للعميل</div>
        </div>
      ),
    },
    {
      key: 'range', header: 'فترة السريان', align: 'center', width: '120px',
      render: (c) => (
        <div>
          <Code className="font-bold text-slate-800">{fmtDate(c.from)}</Code>
          <div className="text-[10px] text-slate-400">{c.to ? <>إلى <Code>{fmtDate(c.to)}</Code></> : 'مستمر — بلا نهاية'}</div>
        </div>
      ),
    },
    {
      key: 'ot', header: 'العمل الإضافي', align: 'center', width: '100px',
      render: (c) => <Badge tone={c.otEligible ? 'emerald' : 'slate'}>{c.otEligible ? 'مفعّل' : 'غير خاضع'}</Badge>,
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '80px',
      render: (c) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEdit(c)} title="تعديل العقد" />
          <IconButton icon={<Ban className="w-3.5 h-3.5" />} onClick={() => terminate(c.id)} title="إنهاء / إغلاق العقد" disabled={c.status !== 'نشط'} />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitMerge className="w-4 h-4" />}
      actions={
        <>
          <Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} shortcut="Ctrl+N" onClick={openNew}>
            إضافة عقد جديد
          </Button>
          <Button variant="secondary" icon={<Save className="w-3.5 h-3.5" />} shortcut="Ctrl+S" onClick={() => flash('تم حفظ كافة إعدادات وربط العقود بنجاح.')}>
            حفظ التغييرات
          </Button>
        </>
      }
      toolbar={
        <>
          <Control label="الموظف">
            <ControlSelect value={jobNo} onChange={(e) => pickEmployee(e.target.value)}>
              {EMPLOYEE_OPTIONS.map((e) => (
                <option key={e.jobNo} value={e.jobNo}>
                  {e.jobNo} — {e.name}{e.contracts.length > 1 ? ' (عقدان)' : ''}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <div className="h-6 w-px bg-slate-200 mx-1" />
          <div className="w-8 h-8 rounded bg-blue-100 border border-blue-300 text-blue-800 font-bold flex items-center justify-center text-[11px] shrink-0">
            <Code>{employee.jobNo}</Code>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-800 text-xs">{employee.name}</span>
              <Badge tone="slate">الرقم الوطني: <Code>{employee.nationalId || '—'}</Code></Badge>
              <Badge tone="emerald"><Num value={activeCount} kind="int" /> عقود نشطة</Badge>
            </div>
            <p className="text-[10px] text-slate-500 flex items-center gap-2 flex-wrap">
              <span>المهنة الأساسية: <strong className="text-slate-700">{employee.jobTitle}</strong></span>
              <span>•</span>
              <span>الموقع: <strong className="text-slate-700">{siteOf(employee.siteId).name}</strong></span>
              {hasOverlap && (
                <span className="text-amber-700 font-semibold flex items-center gap-0.5">
                  <AlertTriangle className="w-3 h-3" /> تزامن عقود نشط — <Num value={overlapHoursPerDay} kind="hours" tone="bad" bold /> ساعة/يوم
                </span>
              )}
            </p>
          </div>
        </>
      }
    >
      {toast && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}>{toast}</Callout>
      )}

      <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Callout
          tone="amber" icon={<GitMerge className="w-4 h-4" />}
          title="تزامن العقود المتعددة" right={<RefTag>FR-EMP-2 / FR-EMP-16</RefTag>}
        >
          يمتلك هذا الموظف <strong><Num value={activeCount} kind="int" /> عقود نشطة</strong>. يُحتسب الأجر والفوترة لكل عقد بشكل مستقل، بينما تخضع
          ساعات العمل المجمّعة لاختبار الامتثال لقانون العمل الأردني (المادة 57/59) عند تجاوزها <Num value={16} kind="hours" bold /> ساعة/يوم.
          {hasOverlap && <> رُصد تزامن فعلي بواقع <Num value={overlapHoursPerDay} kind="hours" tone="bad" bold /> ساعة/يوم خلال {MONTHS_SHORT[overlapStart - 1]}–{MONTHS_SHORT[overlapEnd - 1]}.</>}
        </Callout>
        <Callout
          tone="blue" icon={<ShieldCheck className="w-4 h-4" />}
          title="حتمية العقد الأساسي" right={<RefTag>PRD-INV-20 / BR-9c</RefTag>}
        >
          تُقتطع اشتراكات الضمان الاجتماعي (<Num value={SS_EMPLOYEE_RATE * 100} kind="num" dp={2} suffix="%" bold />) وأقساط السلف المركزية حصراً من العقد الأساسي المحدد بنجمة
          (<Code>{primaryContract?.id ?? '—'}</Code>)، ويمنع النظام تكرار الخصم على أي عقد ثانوي لنفس الشخص.
        </Callout>
        <Callout
          tone="slate" icon={<DollarSign className="w-4 h-4" />}
          title="التسعير المزدوج" right={<RefTag>BR-15 / FR-BIL-1</RefTag>}
        >
          تُحسب الرواتب وفق ريت العامل الداخلي، وتصدر الفواتير للعميل وفق ريت ومسمى الفوترة التجاري المعتمد لكل عقد على حدة، بلا أي إدخال مزدوج.
        </Callout>
      </div>

      <div className="shrink-0 flex items-center justify-between pt-1">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-bold text-slate-800">قائمة العقود المرتبطة بالموظف</h2>
          <span className="text-[10px] text-slate-500">(إجمالي العقود: <Num value={contracts.length} kind="int" />)</span>
        </div>
        <div className="text-[10px] text-slate-500 flex items-center gap-1">
          <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> يشير إلى العقد الأساسي المعتمد للاستقطاعات المركزية
        </div>
      </div>

      <Card className="shrink-0" bodyClass="p-0" footer={<RowCount n={contracts.length} label="عقد مسجَّل" />}>
        <DataTable
          cols={contractCols}
          rows={contracts}
          rowKey={(c) => c.id}
          rowTone={(c) => (c.status !== 'نشط' ? 'muted' : c.primary ? 'info' : undefined)}
          className="max-h-[42vh]"
          empty="لا يوجد أي عقد مسجَّل لهذا الموظف"
        />
      </Card>

      <Card className="shrink-0" title={<>المخطط الزمني لتزامن العقود (<Code>{YEAR}</Code>)</>} icon={<CalendarRange className="w-3.5 h-3.5" />} refId="§6.2">
        <div className="space-y-2">
          {/* PRD §6.0(3): the day/month axis stays LTR — Jan leftmost, ascending rightwards. */}
          <div dir="ltr" className="grid grid-cols-12 gap-1 text-[10px] text-center font-semibold text-slate-500 pb-1 border-b border-slate-100">
            {MONTHS_SHORT.map((m, i) => (
              <div key={m} className={cn('num', hasOverlap && i + 1 >= overlapStart && i + 1 <= overlapEnd && 'text-amber-700 bg-amber-50 rounded')}>
                {m} {String(i + 1).padStart(2, '0')}
              </div>
            ))}
          </div>
          <div className="space-y-2 pt-1">
            {contracts.map((c) => {
              const [s, e] = monthRange(c.from, c.to)
              return (
                <div key={c.id} className="flex items-center gap-2">
                  <div className="w-32 text-[10px] font-bold text-slate-600 truncate"><Code>{c.id}</Code> ({c.attendanceType})</div>
                  <div dir="ltr" className="flex-1 grid grid-cols-12 gap-1 h-5 bg-slate-50 rounded p-0.5 border border-slate-200">
                    <div
                      dir="rtl"
                      className={cn(
                        'text-white text-[9px] rounded flex items-center justify-center font-bold px-2 truncate',
                        c.status !== 'نشط' ? 'bg-slate-400' : c.primary ? 'bg-blue-500/90' : 'bg-amber-500/90',
                      )}
                      style={{ gridColumn: `${s} / ${e + 1}` }}
                    >
                      {c.primary ? 'العقد الأساسي' : 'عقد ثانوي'} — {siteOf(c.siteId).name}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {hasOverlap ? (
            <div className="text-[10px] text-amber-800 bg-amber-50/60 p-1.5 rounded border border-amber-200 flex items-center gap-1.5 mt-2">
              <Info className="w-3 h-3 text-amber-600 shrink-0" />
              <span>
                منطقة التزامن ({MONTHS_SHORT[overlapStart - 1]}–{MONTHS_SHORT[overlapEnd - 1]}): تسجيل حضور مستقل لكل عقد، وإجمالي الالتزام النظري
                {' '}<Num value={overlapHoursPerDay} kind="hours" tone="bad" bold /> ساعة/يوم — يتجاوز سقف <Num value={16} kind="hours" /> ساعة/يوم المستهدف بالرقابة (FR-EMP-16).
              </span>
            </div>
          ) : (
            <div className="text-[10px] text-slate-500 bg-slate-50 p-1.5 rounded border border-slate-200 flex items-center gap-1.5 mt-2">
              <Info className="w-3 h-3 text-slate-400 shrink-0" /> لا يوجد تزامن نشط بين العقود الحالية لهذا الموظف.
            </div>
          )}
        </div>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? `تعديل بيانات العقد ${form.id}` : 'إضافة عقد عمل تشغيلي جديد'}
        icon={<PlusCircle className="w-4 h-4 text-blue-400" />}
        refId={`Person #${employee.jobNo}`}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">يتم التحقق آلياً من عدم تضارب الموقع والقسم والتواريخ.</span>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submit}>تثبيت العقد</Button>
          </>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <Field label="الموقع" required>
            <Select
              value={form.siteId}
              onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value, department: siteOf(e.target.value).departments[0] }))}
            >
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="القسم الداخلي" required>
            <Select value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}>
              {siteOf(form.siteId).departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          </Field>
          <Field label="المسمى الوظيفي">
            <Select value={form.jobCode} onChange={(e) => setForm((f) => ({ ...f, jobCode: e.target.value }))}>
              {JOB_TITLES.map((j) => <option key={j.code} value={j.code}>{j.name}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-blue-50/50 border border-blue-200 rounded p-2 space-y-2">
            <span className="text-[10px] font-bold text-blue-900 block">طرف الموظف والراتب</span>
            <Field label="نوع الدوام">
              <Select
                value={form.attendanceType}
                onChange={(e) => setForm((f) => ({
                  ...f,
                  attendanceType: e.target.value as AttendanceType,
                  rateUnit: e.target.value === 'شهري' ? 'شهر' : e.target.value === 'يوميات' ? 'يوم' : 'ساعة',
                }))}
              >
                <option value="شهري">شهري</option>
                <option value="شفتات">شفتات</option>
                <option value="يوميات">يوميات</option>
                <option value="مقطوع">مقطوع</option>
              </Select>
            </Field>
            <Field label={`ريت أجر الموظف (JOD/${form.rateUnit})`} required>
              <Input numeric value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} placeholder="0.000" />
            </Field>
          </div>
          <div className="bg-purple-50/50 border border-purple-200 rounded p-2 space-y-2">
            <span className="text-[10px] font-bold text-purple-900 block">طرف العميل والفوترة (BR-15)</span>
            <Field label={`ريت الفوترة للعميل (JOD/${form.rateUnit})`} required>
              <Input numeric value={form.billRate} onChange={(e) => setForm((f) => ({ ...f, billRate: e.target.value }))} placeholder="0.000" />
            </Field>
            <div className="pt-3">
              <Checkbox
                label="مؤهل للعمل الإضافي (Overtime Eligible)"
                checked={form.otEligible}
                onChange={(e) => setForm((f) => ({ ...f, otEligible: e.target.checked }))}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <Field label="ساري من تاريخ" required>
            <Input type="date" numeric value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} />
          </Field>
          <Field label="ساري إلى تاريخ (اختياري)">
            <Input type="date" numeric value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} />
          </Field>
          <div className="flex items-center pt-4">
            <Checkbox
              label={<span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" /> تعيين كعقد أساسي</span>}
              checked={form.primary}
              onChange={(e) => setForm((f) => ({ ...f, primary: e.target.checked }))}
            />
          </div>
        </div>

        {formError && <Callout tone="red">{formError}</Callout>}
      </Modal>
    </Page>
  )
}
