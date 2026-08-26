import { useEffect, useState } from 'react'
import { Tag as TagIcon, Plus, Users2, Info, CheckCircle2, Search, ListChecks } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { TAGS, type Tag, ATT_TYPE_TONE, siteById } from '../../data/core'
import { EMPLOYEES, type Employee } from '../../data/employees'

const TONE_OPTIONS: { value: Tone; label: string }[] = [
  { value: 'blue', label: 'أزرق' }, { value: 'emerald', label: 'أخضر' }, { value: 'red', label: 'أحمر' },
  { value: 'amber', label: 'كهرماني' }, { value: 'purple', label: 'بنفسجي' }, { value: 'orange', label: 'برتقالي' },
  { value: 'cyan', label: 'سماوي' }, { value: 'slate', label: 'رمادي' }, { value: 'pink', label: 'وردي' },
]
const TONE_LABEL: Record<Tone, string> = Object.fromEntries(TONE_OPTIONS.map((t) => [t.value, t.label])) as Record<Tone, string>
const APPLIES_OPTIONS = ['موظف', 'عقد', 'قسم'] as const

const STATUS_TONE: Record<Employee['status'], Tone> = { 'نشط': 'emerald', 'موقوف': 'red', 'تحت التجربة': 'amber', 'مؤرشف': 'slate' }

type AddForm = { name: string; appliesTo: string; tone: Tone; note: string }
const emptyAdd = (): AddForm => ({ name: '', appliesTo: 'موظف', tone: 'blue', note: '' })

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tags, setTags] = useState<Tag[]>(TAGS)
  const [selected, setSelected] = useState<string>(TAGS[0].name)
  const [extra, setExtra] = useState<Record<string, string[]>>({})

  const [addOpen, setAddOpen] = useState(false)
  const [addForm, setAddForm] = useState<AddForm>(emptyAdd())

  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkTag, setBulkTag] = useState(TAGS[0].name)
  const [bulkSite, setBulkSite] = useState('ALL')
  const [bulkQuery, setBulkQuery] = useState('')
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set())

  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const membersFor = (tag: Tag): Employee[] =>
    EMPLOYEES.filter((e) =>
      e.tags.includes(tag.name)
      || (extra[e.jobNo]?.includes(tag.name) ?? false)
      || (tag.name === 'مؤهل للإضافي' && e.contracts.some((c) => c.otEligible)),
    )

  const selectedTag = tags.find((t) => t.name === selected) ?? tags[0]
  const members = membersFor(selectedTag)
  const employeeLevelTags = tags.filter((t) => t.appliesTo === 'موظف').length
  const totalSampleMembers = tags.reduce((s, t) => s + membersFor(t).length, 0)

  const openAdd = () => { setAddForm(emptyAdd()); setAddOpen(true) }
  const submitAdd = () => {
    if (!addForm.name.trim()) return
    const nt: Tag = { name: addForm.name.trim(), appliesTo: addForm.appliesTo, tone: addForm.tone, members: 0, note: addForm.note.trim() || 'تاغ جديد بلا وصف' }
    setTags((prev) => [...prev, nt])
    setSelected(nt.name)
    setAddOpen(false)
    setToast(`تم إنشاء التاغ «${nt.name}»`)
  }

  const openBulk = () => {
    setBulkTag(selected); setBulkSite('ALL'); setBulkQuery(''); setBulkSelected(new Set())
    setBulkOpen(true)
  }
  const bulkCandidates = EMPLOYEES.filter((e) =>
    (bulkSite === 'ALL' || e.siteId === bulkSite)
    && (!bulkQuery || e.name.includes(bulkQuery) || e.jobNo.includes(bulkQuery)),
  ).slice(0, 60)
  const toggleBulk = (jobNo: string) => setBulkSelected((prev) => {
    const next = new Set(prev)
    if (next.has(jobNo)) next.delete(jobNo); else next.add(jobNo)
    return next
  })
  const applyBulk = () => {
    if (bulkSelected.size === 0) return
    setExtra((prev) => {
      const next = { ...prev }
      bulkSelected.forEach((jobNo) => {
        const arr = next[jobNo] ? [...next[jobNo]] : []
        if (!arr.includes(bulkTag)) arr.push(bulkTag)
        next[jobNo] = arr
      })
      return next
    })
    setToast(`تم إسناد التاغ «${bulkTag}» إلى ${bulkSelected.size} موظف`)
    setBulkOpen(false)
  }

  const catalogCols: Col<Tag>[] = [
    { key: 'name', header: 'التاغ', render: (t) => (
      <div className="flex items-center gap-1.5">
        <StatusDot tone={t.tone} />
        <span className="font-bold text-slate-800">{t.name}</span>
      </div>
    ) },
    { key: 'applies', header: 'ينطبق على', align: 'center', render: (t) => <Badge tone="slate">{t.appliesTo}</Badge> },
    { key: 'members', header: 'الأعضاء (الكلي)', numeric: true, render: (t) => <Num kind="int" bold value={t.members} />, total: (rows) => <Num kind="int" tone="total" value={rows.reduce((s, x) => s + x.members, 0)} /> },
    { key: 'sample', header: 'في العينة الحالية', numeric: true, render: (t) => <Num kind="int" tone="muted" value={membersFor(t).length} /> },
    { key: 'tone', header: 'اللون', align: 'center', render: (t) => <Badge tone={t.tone} dot>{TONE_LABEL[t.tone]}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (t) => <span className="text-[11px] text-slate-600">{t.note}</span> },
  ]

  const memberCols: Col<Employee>[] = [
    { key: 'jobNo', header: 'الرقم الوظيفي', render: (e) => <Code>{e.jobNo}</Code>, width: '90px', sticky: true },
    { key: 'name', header: 'الاسم', render: (e) => <span className="font-bold text-slate-800">{e.name}</span> },
    { key: 'site', header: 'الموقع', render: (e) => <span className="text-slate-600">{siteById(e.siteId).name}</span> },
    { key: 'dept', header: 'القسم', render: (e) => <span className="text-slate-600">{e.department}</span> },
    { key: 'att', header: 'نوع الدوام', align: 'center', render: (e) => <Badge tone={ATT_TYPE_TONE[e.attendanceType]}>{e.attendanceType}</Badge> },
    { key: 'status', header: 'الحالة', align: 'center', render: (e) => <Badge tone={STATUS_TONE[e.status]} dot>{e.status}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<TagIcon className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {toast && <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button variant="secondary" icon={<Users2 className="w-3.5 h-3.5" />} onClick={openBulk}>إسناد جماعي</Button>
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>تاغ جديد</Button>
        </div>
      }
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="عدد التاغات" value={<Num kind="int" value={tags.length} />} icon={<TagIcon className="w-4 h-4" />} tone="blue" context="مفردات الطبقة 1 المنشورة" />
        <KpiCard label="تاغات على مستوى الموظف" value={<Num kind="int" value={employeeLevelTags} />} icon={<Users2 className="w-4 h-4" />} tone="emerald" context={<span>من أصل <Num kind="int" value={tags.length} /></span>} />
        <KpiCard label="عضويات في العينة الحالية" value={<Num kind="int" value={totalSampleMembers} />} icon={<ListChecks className="w-4 h-4" />} tone="purple" context={<span>مجموع الأعضاء عبر كل التاغات (<Num kind="int" value={EMPLOYEES.length} /> موظف)</span>} />
        <KpiCard label="التاغ المحدد" value={selectedTag.name} icon={<StatusDot tone={selectedTag.tone} />} tone="amber" context={<span><Num kind="int" value={members.length} /> عضو ظاهر أدناه</span>} />
      </div>

      <Callout className="shrink-0" tone="blue" title="التاغات هي مفردات الاستهداف — الطبقة 1 من محرك القواعد" icon={<Info className="w-3.5 h-3.5" />} right={<Badge tone="blue" mono>§4.1</Badge>}>
        كل قاعدة في محرك القواعد (A-10) تستهدف مجموعة سجلات عبر شروط AND/OR فوق مجموعة صفات مغلقة —
        <b> site, department, contract_type, attendance_type, job_title, grade, nationality, tag, date_range</b> —
        والتاغ هو الصفة الوحيدة القابلة للتوسعة يدوياً دون تعديل مخطط قاعدة البيانات. لكن الفوج (cohort) الذي يتحقق منه فحص
        اكتمال الإعداد (§4.6) <b>مُشتق من البيانات الفعلية نفسها، لا من قائمة صفات ثابتة مكتوبة مسبقاً</b> — أي تاغ جديد يُسنَد هنا
        يدخل فوراً ضمن فحص كل التراكيب الممكنة، ولا يحتاج شاشة أو كود إضافي ليصبح مرئياً للمحرك.
      </Callout>

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <Card
          title="كتالوج التاغات"
          icon={<TagIcon className="w-3.5 h-3.5" />}
          refId="§4.1"
          className="col-span-2"
          dense
        >
          <DataTable
            cols={catalogCols}
            rows={tags}
            rowKey={(t) => t.name}
            selectedKey={selected}
            onRowClick={(t) => setSelected(t.name)}
            footer
            countLabel="تاغ"
            className="max-h-[560px]"
          />
        </Card>

        <Card
          title={`العضوية الحالية — ${selectedTag.name}`}
          icon={<Users2 className="w-3.5 h-3.5" />}
          refId={selectedTag.appliesTo === 'موظف' ? 'FR-EMP-1' : '§4.1'}
          className="col-span-3"
          dense
          footer={
            selectedTag.appliesTo !== 'موظف'
              ? <span className="text-[11px] text-amber-700">هذا التاغ من نوع «{selectedTag.appliesTo}» — قد تختلف العضوية الظاهرة هنا (على مستوى الموظف) عن العدد الكلي المُدار على مستوى {selectedTag.appliesTo}.</span>
              : <span className="text-[11px] text-slate-500">مطابقة مباشرة على مصفوفة «تاغات» الموظف — {selectedTag.note}</span>
          }
        >
          <DataTable
            cols={memberCols}
            rows={members}
            rowKey={(e) => e.jobNo}
            footer
            countLabel="موظف"
            empty="لا يوجد أعضاء لهذا التاغ ضمن عينة الموظفين الحالية"
            className="max-h-[560px]"
          />
        </Card>
      </div>

      <Modal
        open={addOpen} onClose={() => setAddOpen(false)} title="تاغ جديد" icon={<Plus className="w-4 h-4" />} refId="§4.1"
        footer={<>
          <Button variant="secondary" onClick={() => setAddOpen(false)}>إلغاء</Button>
          <Button variant="primary" onClick={submitAdd}>إنشاء التاغ</Button>
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم التاغ" required className="col-span-2">
            <Input value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} placeholder="مثال: معتمد للسفر" />
          </Field>
          <Field label="ينطبق على">
            <Select value={addForm.appliesTo} onChange={(e) => setAddForm({ ...addForm, appliesTo: e.target.value })}>
              {APPLIES_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
            </Select>
          </Field>
          <Field label="اللون">
            <Select value={addForm.tone} onChange={(e) => setAddForm({ ...addForm, tone: e.target.value as Tone })}>
              {TONE_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <Field label="ملاحظة" className="col-span-2" hint="يظهر في الكتالوج ويوضّح دور التاغ للمستخدمين الآخرين">
            <Textarea value={addForm.note} onChange={(e) => setAddForm({ ...addForm, note: e.target.value })} placeholder="ما الذي يستهدفه هذا التاغ، وأين يُستخدم في محرك القواعد؟" />
          </Field>
        </div>
      </Modal>

      <Modal
        open={bulkOpen} onClose={() => setBulkOpen(false)} title="إسناد تاغ جماعي" icon={<Users2 className="w-4 h-4" />} refId="§4.1" width="max-w-3xl"
        footer={<>
          <span className="text-[11px] text-slate-500 ml-auto">تم تحديد <Num kind="int" bold value={bulkSelected.size} /> موظف</span>
          <Button variant="secondary" onClick={() => setBulkOpen(false)}>إلغاء</Button>
          <Button variant="primary" onClick={applyBulk} disabled={bulkSelected.size === 0}>تطبيق الإسناد</Button>
        </>}
      >
        <div className="grid grid-cols-3 gap-3">
          <Field label="التاغ المراد إسناده">
            <Select value={bulkTag} onChange={(e) => setBulkTag(e.target.value)}>
              {tags.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="تصفية حسب الموقع">
            <Select value={bulkSite} onChange={(e) => setBulkSite(e.target.value)}>
              <option value="ALL">كل المواقع</option>
              {Array.from(new Set(EMPLOYEES.map((e) => e.siteId))).map((sid) => <option key={sid} value={sid}>{siteById(sid).name}</option>)}
            </Select>
          </Field>
          <Field label="بحث">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2" />
              <Input value={bulkQuery} onChange={(e) => setBulkQuery(e.target.value)} placeholder="اسم أو رقم وظيفي…" className="pr-7" />
            </div>
          </Field>
        </div>
        <div className="border border-slate-200 rounded max-h-64 overflow-y-auto divide-y divide-slate-100">
          {bulkCandidates.length === 0 && <div className="text-center text-slate-400 text-xs py-6">لا نتائج مطابقة</div>}
          {bulkCandidates.map((e) => (
            <Checkbox
              key={e.jobNo}
              checked={bulkSelected.has(e.jobNo)}
              onChange={() => toggleBulk(e.jobNo)}
              className="px-2.5 py-1.5 hover:bg-slate-50 w-full"
              label={
                <span className="flex items-center gap-2 flex-1 min-w-0">
                  <Code className="text-[10px]">{e.jobNo}</Code>
                  <span className="font-bold text-slate-800">{e.name}</span>
                  <span className="text-slate-400 truncate">— {siteById(e.siteId).name} / {e.department}</span>
                  {e.tags.includes(bulkTag) && <Badge tone="slate" className="mr-auto">لديه التاغ مسبقاً</Badge>}
                </span>
              }
            />
          ))}
        </div>
        <span className="text-[10px] text-slate-400">تُعرض أول <span className="num">60</span> نتيجة مطابقة من عينة الموظفين الحالية.</span>
      </Modal>
    </Page>
  )
}
