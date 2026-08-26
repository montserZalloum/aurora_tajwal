import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Users, Search, AlertTriangle, Fingerprint, ArrowLeft } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { EMPLOYEES, employeeByJobNo, siteById, TAGS, ATT_TYPE_TONE, type Employee, type AttendanceType } from '../../data'
import type { ScreenDef } from '../../nav/screens'

const ATT_TYPES: AttendanceType[] = ['شهري', 'شفتات', 'يوميات', 'مقطوع']

const STATUS_TONE: Record<Employee['status'], Tone> = {
  'نشط': 'emerald', 'تحت التجربة': 'amber', 'موقوف': 'red', 'مؤرشف': 'slate',
}

const EMPLOYEE_TAGS = TAGS.filter((t) => t.appliesTo === 'موظف')

export default function Screen({ screen }: { screen: ScreenDef }) {
  const nav = useNavigate()
  const searchRef = useRef<HTMLInputElement>(null)

  const [query, setQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState('all')
  const [attFilter, setAttFilter] = useState<'all' | AttendanceType>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | Employee['status']>('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [heldOnly, setHeldOnly] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  // F3 — DS-55: focus the job-number search box, matching the shell's own hint.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F3') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim()
    return EMPLOYEES.filter((e) => {
      if (siteFilter !== 'all' && e.siteId !== siteFilter) return false
      if (attFilter !== 'all' && e.attendanceType !== attFilter) return false
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (tagFilter !== 'all' && !e.tags.includes(tagFilter)) return false
      if (heldOnly && !e.held) return false
      if (q && !(e.jobNo.includes(q) || e.name.includes(q) || e.nationalId.includes(q))) return false
      return true
    })
  }, [query, siteFilter, attFilter, statusFilter, tagFilter, heldOnly])

  const total = EMPLOYEES.length
  const byType = (t: AttendanceType) => EMPLOYEES.filter((e) => e.attendanceType === t).length
  const heldCount = EMPLOYEES.filter((e) => e.held).length
  const fpExemptCount = EMPLOYEES.filter((e) => e.fingerprintExempt).length

  const openEmployee = openId ? employeeByJobNo(openId) : undefined

  const cols: Col<Employee>[] = [
    { key: 'jobNo', header: 'الرقم الوظيفي', sub: 'Master ID', sticky: true, render: (e) => <Code className="font-bold">{e.jobNo}</Code> },
    { key: 'name', header: 'الاسم', render: (e) => <span className="font-semibold text-slate-800">{e.name}</span> },
    { key: 'natId', header: 'الرقم الوطني', render: (e) => e.nationalId ? <Code>{e.nationalId}</Code> : <span className="text-slate-300">—</span> },
    { key: 'site', header: 'الموقع', render: (e) => { const s = siteById(e.siteId); return <Badge tone={s.tone}>{s.name}</Badge> } },
    { key: 'dept', header: 'القسم', render: (e) => <span className="text-slate-600">{e.department}</span> },
    {
      key: 'title', header: 'المسمى والدرجة', render: (e) => (
        <span className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-700">{e.jobTitle}</span>
          <Badge tone="slate">{e.grade}</Badge>
        </span>
      ),
    },
    { key: 'att', header: 'نوع الدوام', render: (e) => <Badge tone={ATT_TYPE_TONE[e.attendanceType]}>{e.attendanceType}</Badge> },
    { key: 'status', header: 'الحالة', render: (e) => <Badge tone={STATUS_TONE[e.status]}>{e.status}</Badge> },
    {
      key: 'tags', header: 'التاغات', render: (e) => (
        <span className="flex flex-wrap items-center gap-1">
          {e.tags.slice(0, 2).map((t) => <Badge key={t} tone="slate">{t}</Badge>)}
          {e.tags.length > 2 && <span className="num text-[9px] text-slate-400">+{e.tags.length - 2}</span>}
        </span>
      ),
    },
    {
      key: 'held', header: 'موقف للصرف', align: 'center', render: (e) => e.held
        ? <Badge tone="red" dot>موقف</Badge>
        : <span className="text-slate-300">—</span>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Users className="w-4 h-4" />}
      toolbar={
        <>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث بالاسم أو الرقم الوظيفي أو الرقم الوطني…"
              className="fld pr-7 pl-12 w-72"
            />
            <span className="num absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold bg-slate-100 text-slate-500 border border-slate-300 rounded px-1 py-0.5">F3</span>
          </div>

          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="all">كل المواقع</option>
              {Array.from(new Set(EMPLOYEES.map((e) => e.siteId))).map((id) => (
                <option key={id} value={id}>{siteById(id).name}</option>
              ))}
            </ControlSelect>
          </Control>

          <Control label="نوع الدوام">
            <ControlSelect value={attFilter} onChange={(e) => setAttFilter(e.target.value as 'all' | AttendanceType)}>
              <option value="all">الكل</option>
              {ATT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </ControlSelect>
          </Control>

          <Control label="الحالة">
            <ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | Employee['status'])}>
              <option value="all">الكل</option>
              <option value="نشط">نشط</option>
              <option value="تحت التجربة">تحت التجربة</option>
              <option value="موقوف">موقوف</option>
              <option value="مؤرشف">مؤرشف</option>
            </ControlSelect>
          </Control>

          <Control label="التاغ">
            <ControlSelect value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
              <option value="all">كل التاغات</option>
              {EMPLOYEE_TAGS.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </ControlSelect>
          </Control>

          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer select-none bg-slate-50 border border-slate-300 rounded px-2 py-1">
            <input type="checkbox" checked={heldOnly} onChange={(e) => setHeldOnly(e.target.checked)} className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600" />
            موقف فقط
          </label>

          <span className="mr-auto text-[11px] text-slate-500">
            <span className="num font-bold text-slate-800">{filtered.length}</span> من <span className="num font-bold text-slate-800">{total}</span> موظف
          </span>
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        <KpiCard label="إجمالي الموظفين" value={<Num kind="int" value={total} bold />} icon={<Users className="w-4 h-4" />} tone="blue" context="في هذا السجل" />
        {ATT_TYPES.map((t) => (
          <KpiCard key={t} label={t} value={<Num kind="int" value={byType(t)} bold />} tone={ATT_TYPE_TONE[t] as 'blue' | 'emerald' | 'amber' | 'purple'} context="نوع الدوام" />
        ))}
        <KpiCard label="موقف للصرف" value={<Num kind="int" value={heldCount} bold tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context="FR-PAY-17(b)" />
        <KpiCard label="معفى من البصمة" value={<Num kind="int" value={fpExemptCount} bold />} icon={<Fingerprint className="w-4 h-4" />} tone="purple" context="FR-EMP-11" />
      </div>

      <Card title="سجل الموظفين" icon={<Users className="w-3.5 h-3.5" />} refId="PRD-INV-9" bodyClass="p-0" className="flex-1 min-h-0">
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(e) => e.jobNo}
          onRowClick={(e) => setOpenId(e.jobNo)}
          selectedKey={openId ?? undefined}
          rowTone={(e) => e.held ? 'danger' : e.status === 'موقوف' ? 'warn' : undefined}
          footer
          countLabel="موظف"
          className="max-h-[68vh]"
        />
      </Card>

      <Drawer
        open={!!openEmployee}
        onClose={() => setOpenId(null)}
        title={openEmployee?.name ?? ''}
        icon={<Users className="w-4 h-4" />}
        footer={
          <Button variant="ghost" icon={<ArrowLeft className="w-3.5 h-3.5" />} onClick={() => nav('/employee/file')}>
            فتح الملف الكامل
          </Button>
        }
      >
        {openEmployee && (
          <>
            <div className="flex items-center gap-2">
              <Code className="text-sm font-bold">{openEmployee.jobNo}</Code>
              <Badge tone={STATUS_TONE[openEmployee.status]}>{openEmployee.status}</Badge>
              {openEmployee.held && <Badge tone="red" dot>موقف للصرف</Badge>}
            </div>

            {openEmployee.held && (
              <Callout tone="red" title="حساب موقف للصرف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                الصافي يُحتجز آلياً في حساب الأمانات ولا يدخل ملف الصرف — FR-PAY-17(b). الرصيد المعلَّق حالياً{' '}
                <Num kind="money" value={openEmployee.suspenseBalance} tone="bad" bold /> د.أ.
              </Callout>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="micro">الرقم الوطني</div>
                <div className="font-bold">{openEmployee.nationalId ? <Code>{openEmployee.nationalId}</Code> : <span className="text-slate-300">—</span>}</div>
              </div>
              <div>
                <div className="micro">الجنسية</div>
                <div className="font-bold">{openEmployee.nationality}</div>
              </div>
              <div>
                <div className="micro">الموقع</div>
                <div className="font-bold"><Badge tone={siteById(openEmployee.siteId).tone}>{siteById(openEmployee.siteId).name}</Badge></div>
              </div>
              <div>
                <div className="micro">القسم</div>
                <div className="font-bold">{openEmployee.department}</div>
              </div>
              <div>
                <div className="micro">المسمى والدرجة</div>
                <div className="font-bold flex items-center gap-1.5">{openEmployee.jobTitle} <Badge tone="slate">{openEmployee.grade}</Badge></div>
              </div>
              <div>
                <div className="micro">نوع الدوام</div>
                <div className="font-bold"><Badge tone={ATT_TYPE_TONE[openEmployee.attendanceType]}>{openEmployee.attendanceType}</Badge></div>
              </div>
              <div>
                <div className="micro">تاريخ التعيين</div>
                <div className="font-bold"><Code>{fmtDate(openEmployee.hireDate)}</Code></div>
              </div>
              <div>
                <div className="micro">الهاتف</div>
                <div className="font-bold"><Code>{openEmployee.phone}</Code></div>
              </div>
            </div>

            <div>
              <div className="micro mb-1">التاغات</div>
              <div className="flex flex-wrap gap-1">
                {openEmployee.tags.map((t) => <Badge key={t} tone="slate">{t}</Badge>)}
              </div>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
