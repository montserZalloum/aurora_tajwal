import { useState, type ComponentType } from 'react'
import {
  Camera, IdCard, FileText, Award, UserSquare2, CheckCircle2, Send, ClipboardCheck,
  WifiOff, Pencil, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Select, Input, ReadOnly, Stat } from '../../ui/Field'
import { Num, Code } from '../../ui/Num'
import { SITES, JOB_TITLES, USERS } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data (FR-EMP-8 — field onboarding) ─────────────────── */

type DocId = 'id_passport' | 'photo' | 'birth_cert' | 'certs'

const DOC_TILES: { id: DocId; label: string; hint: string; required: boolean; Icon: ComponentType<{ className?: string }> }[] = [
  { id: 'id_passport', label: 'الهوية / الجواز', hint: 'الوجه الأمامي بوضوح تام', required: true, Icon: IdCard },
  { id: 'photo', label: 'صورة شخصية', hint: 'خلفية واضحة — بدون نظارة شمسية', required: true, Icon: UserSquare2 },
  { id: 'birth_cert', label: 'شهادة الميلاد', hint: 'عند توفرها', required: false, Icon: FileText },
  { id: 'certs', label: 'الشهادات المهنية', hint: 'لحام، سلامة، تشغيل آليات…', required: false, Icon: Award },
]

type OcrFieldId = 'name' | 'nationalId' | 'nationality' | 'birthDate' | 'idNo' | 'expiry' | 'jobGuess'

const OCR_FIELDS: { id: OcrFieldId; label: string; confidence: number }[] = [
  { id: 'name', label: 'الاسم الكامل', confidence: 96 },
  { id: 'nationalId', label: 'الرقم الوطني', confidence: 94 },
  { id: 'nationality', label: 'الجنسية', confidence: 98 },
  { id: 'birthDate', label: 'تاريخ الميلاد', confidence: 88 },
  { id: 'idNo', label: 'رقم الوثيقة', confidence: 91 },
  { id: 'expiry', label: 'تاريخ انتهاء الوثيقة', confidence: 69 },
  { id: 'jobGuess', label: 'المهنة المقترحة', confidence: 57 },
]

const OCR_DEFAULTS: Record<OcrFieldId, string> = {
  name: 'خالد سعيد الطراونة',
  nationalId: '9911234567',
  nationality: 'أردني',
  birthDate: '14/03/1996',
  idNo: 'P-2245981',
  expiry: '01/05/2029',
  jobGuess: 'عامل عام',
}

const STEPS: { n: 1 | 2 | 3 | 4; label: string }[] = [
  { n: 1, label: 'التقاط صور الوثائق' },
  { n: 2, label: 'مساعدة OCR' },
  { n: 3, label: 'الملف المؤقت' },
  { n: 4, label: 'الاعتماد' },
]

const APPROVERS = USERS.filter((u) => u.role === 'مدير الموارد البشرية' || u.role === 'مشرف موقع')
const ATT_OPTIONS = ['يوميات', 'مقطوع'] as const
const PROVISIONAL_NO = 'TMP-2026-04871'
const SUBMITTED_AT_LABEL = '26/08/2026 — 11:42 ص'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [captured, setCaptured] = useState<Record<DocId, boolean>>({ id_passport: false, photo: false, birth_cert: false, certs: false })
  const [fields, setFields] = useState<Record<OcrFieldId, string>>(OCR_DEFAULTS)
  const [corrected, setCorrected] = useState<Partial<Record<OcrFieldId, boolean>>>({})
  const [editing, setEditing] = useState<OcrFieldId | null>(null)
  const [siteId, setSiteId] = useState(SITES[0].id)
  const site = SITES.find((s) => s.id === siteId) ?? SITES[0]
  const [department, setDepartment] = useState(site.departments[0])
  const [jobCode, setJobCode] = useState(JOB_TITLES[0].code)
  const [attType, setAttType] = useState<(typeof ATT_OPTIONS)[number]>('مقطوع')
  const [approverId, setApproverId] = useState(APPROVERS[0]?.id ?? '')
  const [note, setNote] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const requiredDone = DOC_TILES.filter((t) => t.required).every((t) => captured[t.id])
  const lowConfidenceOpen = OCR_FIELDS.filter((f) => f.confidence < 75 && !corrected[f.id])
  const approver = USERS.find((u) => u.id === approverId)
  const jobTitle = JOB_TITLES.find((j) => j.code === jobCode) ?? JOB_TITLES[0]
  const canNext = step === 1 ? requiredDone : true

  function toggleCapture(id: DocId) {
    setCaptured((p) => ({ ...p, [id]: !p[id] }))
  }
  function confirmEdit(id: OcrFieldId) {
    setCorrected((p) => ({ ...p, [id]: true }))
    setEditing(null)
  }
  function goNext() {
    if (step === 4) { setSubmitted(true); return }
    setStep((s) => (Math.min(4, s + 1) as 1 | 2 | 3 | 4))
  }
  function goBack() {
    setStep((s) => (Math.max(1, s - 1) as 1 | 2 | 3 | 4))
  }
  function startNew() {
    setSubmitted(false)
    setStep(1)
    setCaptured({ id_passport: false, photo: false, birth_cert: false, certs: false })
    setFields(OCR_DEFAULTS)
    setCorrected({})
    setEditing(null)
    setNote('')
  }

  return (
    <Page screen={screen} icon={<Camera className="w-4 h-4" />}>
      <Callout className="shrink-0" tone="amber" icon={<WifiOff className="w-3.5 h-3.5" />} title="وضع العمل الميداني بدون اتصال">
        هذا التسجيل يُحفظ محلياً على الجهاز فوراً ويُزامَن تلقائياً مع الخادم عند توفر الشبكة — مناسب لمواقع بلا بث مثل الشيدية والعطارات («ما فيها بث»).
      </Callout>

      {/* step indicator — big, one primary action per step (DS-54) */}
      <div className="shrink-0 flex items-stretch gap-2">
        {STEPS.map((s) => {
          const state = step === s.n ? 'active' : step > s.n ? 'done' : 'todo'
          return (
            <button
              key={s.n}
              type="button"
              disabled={state !== 'done' || submitted}
              onClick={() => setStep(s.n)}
              title={state === 'done' ? 'العودة إلى هذه الخطوة' : undefined}
              className={cn(
                'flex-1 flex items-center gap-2 rounded-lg border-2 px-3 py-2.5 min-h-[52px] text-right transition',
                state === 'active' && 'bg-blue-600 border-blue-600 text-white shadow-sm',
                state === 'done' && 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100 cursor-pointer',
                state === 'todo' && 'bg-white border-slate-200 text-slate-400 cursor-not-allowed',
              )}
            >
              <span
                className={cn(
                  'w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold',
                  state === 'active' && 'bg-white/20 text-white',
                  state === 'done' && 'bg-emerald-500 text-white',
                  state === 'todo' && 'bg-slate-100 text-slate-400',
                )}
              >
                {state === 'done' ? <CheckCircle2 className="w-4 h-4" /> : s.n}
              </span>
              <span className="text-sm font-bold truncate">{s.label}</span>
            </button>
          )
        })}
      </div>

      {step === 1 && (
        <Card title="التقاط صور الوثائق" icon={<Camera className="w-3.5 h-3.5" />} refId="FR-EMP-8">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {DOC_TILES.map((t) => {
              const done = captured[t.id]
              return (
                <button
                  key={t.id}
                  onClick={() => toggleCapture(t.id)}
                  className={cn(
                    'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 min-h-[150px] text-center transition',
                    done ? 'border-emerald-400 bg-emerald-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100 hover:border-blue-300',
                  )}
                >
                  <span className={cn('w-14 h-14 rounded flex items-center justify-center', done ? 'bg-emerald-500 text-white' : 'bg-white border border-slate-300 text-slate-400')}>
                    {done ? <CheckCircle2 className="w-7 h-7" /> : <t.Icon className="w-7 h-7" />}
                  </span>
                  <span className="text-sm font-bold text-slate-800 flex items-center gap-1 justify-center">
                    {t.label}{t.required && <span className="text-red-500">*</span>}
                  </span>
                  <span className="text-[11px] text-slate-500">{done ? 'تم الالتقاط — اضغط لإعادة المحاولة' : t.hint}</span>
                  {!t.required && <Badge tone="slate">اختياري</Badge>}
                </button>
              )
            })}
          </div>
          <p className="text-[11px] text-slate-500 mt-3">الوثائق بعلامة <span className="text-red-500">*</span> إلزامية للمتابعة إلى مساعدة OCR.</p>
        </Card>
      )}

      {step === 2 && (
        <Card
          title="مساعدة OCR — تأكيد الحقول المستخرجة"
          icon={<ClipboardCheck className="w-3.5 h-3.5" />}
          refId="FR-EMP-8"
          footer={
            lowConfidenceOpen.length > 0
              ? <span className="text-[11px] text-amber-700 font-semibold">{lowConfidenceOpen.length} حقل بثقة منخفضة — يُستحسن تصحيحه يدوياً قبل المتابعة.</span>
              : <span className="text-[11px] text-emerald-700 font-semibold">جميع الحقول مؤكدة أو ذات ثقة جيدة.</span>
          }
        >
          <div className="divide-y divide-slate-100">
            {OCR_FIELDS.map((f) => {
              const isEditing = editing === f.id
              const isCorrected = !!corrected[f.id]
              const tone = isCorrected ? 'blue' : f.confidence < 75 ? 'red' : f.confidence < 90 ? 'amber' : 'emerald'
              return (
                <div key={f.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-40 shrink-0 text-sm font-semibold text-slate-700">{f.label}</span>
                  <span className="flex-1 min-w-0">
                    {isEditing
                      ? <Input value={fields[f.id]} onChange={(e) => setFields((p) => ({ ...p, [f.id]: e.target.value }))} className="text-sm min-h-[44px]" />
                      : <span className="text-sm font-bold text-slate-800 num">{fields[f.id]}</span>}
                  </span>
                  <Badge tone={tone}>{isCorrected ? 'صُحِّح يدوياً' : <>ثقة <Num value={f.confidence} kind="int" suffix="%" /></>}</Badge>
                  <IconButton
                    touch
                    icon={isEditing ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Pencil className="w-4 h-4" />}
                    onClick={() => (isEditing ? confirmEdit(f.id) : setEditing(f.id))}
                    title={isEditing ? 'تأكيد' : 'تصحيح'}
                  />
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {step === 3 && (
        <Card
          title="الملف المؤقت"
          icon={<FileText className="w-3.5 h-3.5" />}
          refId="FR-EMP-8"
          actions={<Badge tone="amber" dot>مؤقت — ليس موظفاً بعد</Badge>}
        >
          <Callout tone="amber" className="mb-3">
            هذا سجل مسودة («draft person»). لا يمكنه حمل عقد ولا تلقّي أي راتب أو دفعة حتى تُنجز خطوة الاعتماد ويُمنح رقماً وظيفياً فعلياً — FR-EMP-8.
          </Callout>
          <div className="grid grid-cols-4 gap-3">
            <Stat label="الرقم المؤقت" value={<Code className="text-blue-700 font-bold">{PROVISIONAL_NO}</Code>} />
            <Stat label="الاسم (من OCR)" value={fields.name} />
            <Stat label="الرقم الوطني" value={<Code>{fields.nationalId}</Code>} />
            <Stat label="الجنسية" value={fields.nationality} />
          </div>
          <div className="grid grid-cols-4 gap-3 mt-3 pt-3 border-t border-slate-100">
            <Field label="الموقع">
              <Select
                className="text-sm min-h-[44px]"
                value={siteId}
                onChange={(e) => { setSiteId(e.target.value); setDepartment(SITES.find((s) => s.id === e.target.value)!.departments[0]) }}
              >
                {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="القسم">
              <Select className="text-sm min-h-[44px]" value={department} onChange={(e) => setDepartment(e.target.value)}>
                {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </Field>
            <Field label="المسمى الوظيفي المرجَّح">
              <Select className="text-sm min-h-[44px]" value={jobCode} onChange={(e) => setJobCode(e.target.value)}>
                {JOB_TITLES.map((j) => <option key={j.code} value={j.code}>{j.name} — {j.grade}</option>)}
              </Select>
            </Field>
            <Field label="نوع الدوام">
              <Select className="text-sm min-h-[44px]" value={attType} onChange={(e) => setAttType(e.target.value as typeof attType)}>
                {ATT_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t border-slate-100">
            <span className="text-[10px] text-slate-500 font-semibold ml-1">الوثائق المرفقة:</span>
            {DOC_TILES.filter((t) => captured[t.id]).map((t) => <Badge key={t.id} tone="emerald" dot>{t.label}</Badge>)}
            {DOC_TILES.every((t) => !captured[t.id]) && <span className="text-[11px] text-slate-400">لا توجد وثائق ملتقطة</span>}
          </div>
        </Card>
      )}

      {step === 4 && (
        <Card title="الاعتماد" icon={<Send className="w-3.5 h-3.5" />} refId="FR-EMP-8">
          {!submitted ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="يُرسَل للاعتماد إلى" required>
                  <Select className="text-sm min-h-[44px]" value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                    {APPROVERS.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
                  </Select>
                </Field>
                <ReadOnly label="سيصبح فعّالاً فقط بعد" value="اعتماد المسؤول أعلاه + منح رقم وظيفي دائم" />
              </div>
              <Field label="ملاحظة للمعتمِد (اختياري)" className="mt-3">
                <Input className="text-sm min-h-[44px]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: عامل حشد جديد — الشت داون، جاهز للمباشرة غداً" />
              </Field>
              <Callout tone="blue" className="mt-3" title="ملخص الملف المؤقت">
                {fields.name} · {jobTitle.name} — {site.name} / {department} · الرقم المؤقت <Code>{PROVISIONAL_NO}</Code>
              </Callout>
            </>
          ) : (
            <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />} title="تم الإرسال للاعتماد">
              أُرسل الملف المؤقت <Code>{PROVISIONAL_NO}</Code> إلى <strong>{approver?.name}</strong> ({approver?.role}) بتاريخ <Code>{SUBMITTED_AT_LABEL}</Code>. لن يظهر الشخص كموظف فعلي ولن يحمل عقداً حتى تصدر الموافقة.
            </Callout>
          )}
        </Card>
      )}

      <div className="shrink-0 flex items-center justify-between gap-2 mt-1">
        <Button variant="secondary" touch icon={<ChevronRight className="w-4 h-4" />} onClick={goBack} disabled={step === 1 || submitted}>
          السابق
        </Button>
        {!submitted ? (
          <Button
            variant="primary" touch
            icon={step === 4 ? <Send className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            onClick={goNext} disabled={!canNext}
          >
            {step === 4 ? 'إرسال للاعتماد' : 'التالي'}
          </Button>
        ) : (
          <Button variant="primary" touch icon={<Camera className="w-4 h-4" />} onClick={startNew}>
            تسجيل شخص جديد
          </Button>
        )}
      </div>
    </Page>
  )
}
