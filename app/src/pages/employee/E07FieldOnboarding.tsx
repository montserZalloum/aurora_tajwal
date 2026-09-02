import { useEffect, useRef, useState, type ComponentType } from 'react'
import {
  Camera, IdCard, FileText, Award, UserSquare2, CheckCircle2, Send, ClipboardCheck,
  WifiOff, Pencil, ChevronLeft, ChevronRight, ShieldCheck, XCircle, AlertTriangle,
} from 'lucide-react'
import type { DocumentKind, OcrSuggestionField } from '@tajwal/contracts'
import { cn } from '../../lib/utils'
import { fmtDateTime } from '../../lib/format'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Select, Input, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Num, Code } from '../../ui/Num'
import { ApiError } from '../../api/client'
import {
  useApproveOnboarding, useCreateOnboarding, useOcrSuggest, useRejectOnboarding, useSites,
  useSubmitOnboarding, useUpdateOnboarding, useUploadOnboardingDocument,
  type OcrSuggestions, type OnboardingApproval, type OnboardingDraft, type PersonDocument,
} from '../../api/onboarding'
import type { ScreenDef } from '../../nav/screens'

/**
 * E-7 «التسجيل الميداني» — FR-EMP-8, spec §2.4 and §5.
 *
 * Four steps, wired to `kernel/identity/onboarding`: create the draft (+ the `draft`
 * person) → photograph the documents → the OCR assist fills the form → submit, and HR
 * answers. Three rules run through every line of it.
 *
 * **The OCR fills the form and decides nothing** (INV-8). `POST …/ocr` stores suggestions
 * on the draft and writes not one person column from them; the panel below puts each
 * reading in a field the engineer can overwrite, and NOTHING reaches
 * `PUT /onboarding/{id}` until he presses «التالي». `accepted` is his to set, not a
 * provider's — which is also why there is no suggested profession here: a machine
 * proposing what a man does for a living, on the screen that decides what he is paid, is
 * a verdict wearing a suggestion's clothes.
 *
 * **A draft is not an employee.** He has no master job number, cannot hold an
 * `employment_contract` (the 0106 trigger) and phase 5 will refuse to pay him. Approval
 * is what assigns the number and moves him to `probation`, so nothing shaped like a job
 * number appears on this screen before HR has answered.
 *
 * **DS-54 — this is a tablet, on a site, in the sun.** ≥44 px targets, `text-sm` base,
 * one primary action per view. The offline banner is `navigator.onLine`: it disables the
 * submission and says the queue arrives in phase 3, because there is no local store and
 * no `POST /sync/outbox` until then, and a screen that swallowed a submission it cannot
 * send would let an engineer walk off site believing a man was registered.
 */

type TileId = Extract<DocumentKind, 'id_passport' | 'photo' | 'birth_cert' | 'certificate'>

const DOC_TILES: {
  id: TileId
  label: string
  hint: string
  required: boolean
  Icon: ComponentType<{ className?: string }>
}[] = [
  { id: 'id_passport', label: 'الهوية / الجواز', hint: 'الوجه الأمامي بوضوح تام', required: true, Icon: IdCard },
  { id: 'photo', label: 'صورة شخصية', hint: 'خلفية واضحة — بدون نظارة شمسية', required: true, Icon: UserSquare2 },
  { id: 'birth_cert', label: 'شهادة الميلاد', hint: 'عند توفرها', required: false, Icon: FileText },
  { id: 'certificate', label: 'الشهادات المهنية', hint: 'لحام، سلامة، تشغيل آليات…', required: false, Icon: Award },
]

/**
 * `OCR_SUGGESTION_FIELDS` has four members and the panel renders exactly what the server
 * sent — no more (the prototype offered seven, three of which no provider in this phase
 * produces) and no less.
 */
const OCR_LABELS: Record<OcrSuggestionField, string> = {
  name_ar: 'الاسم الكامل',
  national_id: 'الرقم الوطني',
  birth_date: 'تاريخ الميلاد',
  nationality: 'الجنسية',
}

/** Digits render monospace + LTR-isolated inside the Arabic page; Arabic never does (DS-11/51). */
const OCR_IS_NUMERIC: Record<OcrSuggestionField, boolean> = {
  name_ar: false,
  national_id: true,
  birth_date: true,
  nationality: false,
}

/** `ocrSuggestionSchema`'s own reason for carrying a confidence: make him look at this one. */
const LOW_CONFIDENCE = 75

const STEPS: { n: 1 | 2 | 3 | 4; label: string }[] = [
  { n: 1, label: 'التقاط صور الوثائق' },
  { n: 2, label: 'مساعدة OCR' },
  { n: 3, label: 'الملف المؤقت' },
  { n: 4, label: 'الاعتماد' },
]

/** The Arabic the user must read when the server refuses (PD-44; never a generic «حدث خطأ»). */
function refusalOf(error: unknown): string {
  if (error instanceof ApiError) {
    return error.messageAr || error.messageEn || 'تعذّر إتمام الإجراء'
  }
  return 'تعذّر إتمام الإجراء'
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)

  // What the engineer typed before any photograph exists: `createOnboardingSchema` will
  // not create a row without these three, and case A10 is why the hire date is among them.
  const [nameAr, setNameAr] = useState('')
  const [hireDate, setHireDate] = useState('')
  const [siteId, setSiteId] = useState('')

  const [draft, setDraft] = useState<OnboardingDraft | null>(null)
  const draftIdRef = useRef<string | null>(null)
  const creating = useRef<Promise<string> | null>(null)

  const [documents, setDocuments] = useState<Partial<Record<TileId, PersonDocument>>>({})
  const documentsRef = useRef<Partial<Record<TileId, PersonDocument>>>({})

  const [ocr, setOcr] = useState<OcrSuggestions | null>(null)
  const ocrAsked = useRef(false)
  const [values, setValues] = useState<Partial<Record<OcrSuggestionField, string>>>({})
  const [corrected, setCorrected] = useState<Partial<Record<OcrSuggestionField, boolean>>>({})
  const [editing, setEditing] = useState<OcrSuggestionField | null>(null)

  const [approval, setApproval] = useState<OnboardingApproval | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const online = useOnline()

  const sites = useSites()
  const createDraft = useCreateOnboarding()
  const uploadDocument = useUploadOnboardingDocument()
  const ocrSuggest = useOcrSuggest()
  const updateDraft = useUpdateOnboarding()
  const submitDraft = useSubmitOnboarding()
  const approveDraft = useApproveOnboarding()
  const rejectDraft = useRejectOnboarding()

  const siteRows = sites.data?.rows ?? []
  const siteName = siteRows.find((s) => s.id === siteId)?.name_ar ?? ''
  const suggestions = ocr?.fields ?? []
  const weak = suggestions.filter((f) => f.confidence < LOW_CONFIDENCE && !corrected[f.field])
  const submitted = draft?.status === 'submitted' || draft?.status === 'approved' || draft?.status === 'rejected'
  const idDocument = documents.id_passport

  /**
   * One draft per man, whatever the tablet does with a double tap. The in-flight promise
   * is held on a ref rather than in state because two captures a few milliseconds apart
   * both read the same render's closure — and two drafts for one man is two persons
   * somebody merges by hand months later (case A6).
   */
  function ensureDraft(): Promise<string> {
    const existing = draftIdRef.current
    if (existing) return Promise.resolve(existing)
    if (creating.current) return creating.current
    const pending = createDraft
      .mutateAsync({ site_id: siteId, name_ar: nameAr, hire_date: hireDate })
      .then((created) => {
        draftIdRef.current = created.id
        setDraft(created)
        return created.id
      })
      .catch((error: unknown) => {
        creating.current = null
        setNotice(refusalOf(error))
        throw error
      })
    creating.current = pending
    return pending
  }

  /**
   * A tile turns green when the SERVER has the photograph, not when a file was chosen —
   * an engineer who walks off a site believing an unsent picture was sent has no way of
   * finding out until the end of the day, off site.
   */
  async function capture(kind: TileId, file: File) {
    setNotice(null)
    let draftId: string
    try {
      draftId = await ensureDraft()
    } catch {
      // The refusal is already on screen and nothing is uploaded: a photograph hung off a
      // draft the server refused to create belongs to a person who does not exist.
      return
    }
    try {
      const document = await uploadDocument.mutateAsync({ draftId, kind, file })
      documentsRef.current = { ...documentsRef.current, [kind]: document }
      setDocuments(documentsRef.current)
    } catch (error) {
      setNotice(refusalOf(error))
    }
  }

  function readTheDocument(draftId: string, documentId: string) {
    if (ocrAsked.current) return
    ocrAsked.current = true
    ocrSuggest
      .mutateAsync({ draftId, documentId })
      .then((read) => {
        setOcr(read)
        // The suggestions land in editable fields and go NOWHERE else. Nothing is written
        // back until the engineer presses «التالي» — INV-8, the whole of it.
        setValues(Object.fromEntries(read.fields.map((f) => [f.field, f.value])))
      })
      .catch((error: unknown) => {
        ocrAsked.current = false
        setNotice(refusalOf(error))
      })
  }

  /** The engineer's confirmed readings — his values, never the machine's (INV-8). */
  function pushCorrections(draftId: string) {
    const body: Record<string, string> = {}
    const nameRead = values.name_ar?.trim()
    const nationalRead = values.national_id?.trim()
    const birthRead = values.birth_date?.trim()
    if (nameRead) body['name_ar'] = nameRead
    if (nationalRead) body['national_id'] = nationalRead
    if (birthRead) body['birth_date'] = birthRead
    if (Object.keys(body).length === 0) return
    // The answer is the draft row again and carries nothing the screen does not already
    // hold; it is deliberately NOT written back over `draft`, because a PUT still in
    // flight when the submit lands would put the status back to `in_progress`.
    updateDraft
      .mutateAsync({ draftId, body })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  function pushSite(draftId: string) {
    if (!siteId) return
    updateDraft
      .mutateAsync({ draftId, body: { site_id: siteId } })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  function goNext() {
    if (!online) return
    if (step === 1) {
      const existing = draftIdRef.current
      if (existing) {
        setStep(2)
        if (idDocument) readTheDocument(existing, idDocument.id)
        return
      }
      void ensureDraft()
        .then((draftId) => {
          setStep(2)
          const document = documentsRef.current.id_passport
          if (document) readTheDocument(draftId, document.id)
        })
        .catch(() => undefined)
      return
    }
    const draftId = draftIdRef.current
    if (step === 2) {
      setStep(3)
      if (draftId) pushCorrections(draftId)
      return
    }
    if (step === 3) {
      setStep(4)
      if (draftId) pushSite(draftId)
      return
    }
    if (!draftId) return
    submitDraft
      .mutateAsync(draftId)
      .then((sent) => {
        setDraft(sent)
        setNotice(null)
      })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  function approve() {
    const draftId = draftIdRef.current
    if (!draftId) return
    setNotice(null)
    approveDraft
      .mutateAsync(draftId)
      .then((result) => {
        setApproval(result)
        setDraft(result.draft)
      })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  function confirmReject() {
    const draftId = draftIdRef.current
    // §5.8 and `requireReason`: it trims before it measures, because a single space
    // satisfies `min(3)` once padded and tells the man on site exactly as much as nothing.
    if (reason.trim().length < 3) {
      setReasonError('السبب مطلوب — ثلاثة أحرف على الأقل، فالمهندس في الموقع يحتاج أن يعرف ماذا يصوّر من جديد.')
      return
    }
    if (!draftId) return
    setReasonError(null)
    setNotice(null)
    rejectDraft
      .mutateAsync({ draftId, reason: reason.trim() })
      .then((rejected) => {
        setDraft(rejected)
        setRejectOpen(false)
      })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  const primaryLabel = step === 4 ? 'إرسال للاعتماد' : 'التالي'

  return (
    <Page screen={screen} icon={<Camera className="w-4 h-4" />}>
      {!online && (
        <Callout
          className="shrink-0"
          tone="amber"
          icon={<WifiOff className="w-3.5 h-3.5" />}
          title="لا يوجد اتصال بالخادم — الإرسال متوقف"
        >
          لا حفظ على الجهاز ولا مزامنة لاحقة في هذه المرحلة: طابور الإرسال دون اتصال يصل في المرحلة الثالثة. أعد المحاولة عند عودة الشبكة — لا تغادر الموقع قبل أن يقبل الخادم التسجيل.
        </Callout>
      )}

      {notice && (
        <Callout
          className="shrink-0"
          tone="red"
          icon={<XCircle className="w-3.5 h-3.5" />}
          title="رفض الخادم الإجراء"
        >
          <span>{notice}</span>
        </Callout>
      )}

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
        <>
          <Card title="ما يُسمع قبل أن يُصوَّر" icon={<FileText className="w-3.5 h-3.5" />} refId="FR-EMP-8">
            <div className="grid grid-cols-3 gap-3">
              <Field label="الاسم الكامل" required hint="كما يُنطق الآن؛ يصحّحه الـ OCR بعد التصوير">
                <Input
                  className="text-sm min-h-[44px]"
                  value={nameAr}
                  onChange={(e) => setNameAr(e.target.value)}
                  placeholder="اسم العامل"
                />
              </Field>
              <Field label="تاريخ المباشرة" required hint="لا يُستخرج من الاسم لاحقاً — قضية التضامن">
                <Input
                  type="date"
                  numeric
                  className="text-sm min-h-[44px]"
                  value={hireDate}
                  onChange={(e) => setHireDate(e.target.value)}
                />
              </Field>
              <Field label="الموقع" required>
                <Select className="text-sm min-h-[44px]" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                  <option value="">— اختر —</option>
                  {siteRows.map((s) => (
                    <option key={s.id} value={s.id}>{s.name_ar}</option>
                  ))}
                </Select>
              </Field>
            </div>
          </Card>

          <Card title="التقاط صور الوثائق" icon={<Camera className="w-3.5 h-3.5" />} refId="FR-EMP-8">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {DOC_TILES.map((t) => {
                const done = !!documents[t.id]
                return (
                  <label
                    key={t.id}
                    className={cn(
                      'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 min-h-[150px] text-center transition cursor-pointer',
                      done ? 'border-emerald-400 bg-emerald-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100 hover:border-blue-300',
                      !online && 'opacity-50 cursor-not-allowed',
                    )}
                  >
                    {/* On a tablet «التقاط» is a file input with `capture` and nothing else —
                        there is no other way for a browser to reach the back camera. */}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      capture="environment"
                      disabled={!online}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) void capture(t.id, file)
                      }}
                    />
                    <span className={cn('w-14 h-14 rounded flex items-center justify-center', done ? 'bg-emerald-500 text-white' : 'bg-white border border-slate-300 text-slate-400')}>
                      {done ? <CheckCircle2 className="w-7 h-7" /> : <t.Icon className="w-7 h-7" />}
                    </span>
                    <span className="text-sm font-bold text-slate-800 flex items-center gap-1 justify-center">
                      {t.label}{t.required && <span className="text-red-500">*</span>}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {done ? 'تم الالتقاط — اضغط لإعادة المحاولة' : t.hint}
                    </span>
                    {!t.required && <Badge tone="slate">اختياري</Badge>}
                  </label>
                )
              })}
            </div>
            <p className="text-[11px] text-slate-500 mt-3">
              تُرفع الصورة إلى الخادم فور اختيارها؛ لا تصبح الخانة خضراء قبل أن يستلمها الخادم فعلاً.
            </p>
          </Card>
        </>
      )}

      {step === 2 && (
        <Card
          title="مساعدة OCR — قراءة تُعرض ولا تُقرِّر"
          icon={<ClipboardCheck className="w-3.5 h-3.5" />}
          refId="FR-EMP-8"
          footer={
            suggestions.length === 0
              ? <span className="text-[11px] text-slate-500 font-semibold">لا توجد قراءة بعد — صوّر الهوية أولاً ليقرأها الخادم.</span>
              : weak.length > 0
                ? (
                  <span className="text-[11px] text-amber-700 font-semibold">
                    <Num value={weak.length} kind="int" /> حقل بثقة منخفضة — راجعه بعينيك قبل المتابعة.
                  </span>
                )
                : <span className="text-[11px] text-emerald-700 font-semibold">جميع الحقول مؤكدة أو ذات ثقة جيدة.</span>
          }
        >
          <Callout tone="blue" className="mb-3" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            القراءة الآلية تملأ النموذج ولا تقرّر شيئاً: لا يُكتب أي حقل على الشخص قبل أن تؤكده أنت وتضغط «التالي» (INV-8).
          </Callout>
          <div className="divide-y divide-slate-100">
            {suggestions.map((f) => {
              const isEditing = editing === f.field
              const isCorrected = !!corrected[f.field]
              const value = values[f.field] ?? ''
              const tone = isCorrected ? 'blue' : f.confidence < LOW_CONFIDENCE ? 'red' : f.confidence < 90 ? 'amber' : 'emerald'
              return (
                <div key={f.field} className="flex items-center gap-3 py-2.5">
                  <span className="w-40 shrink-0 text-sm font-semibold text-slate-700">{OCR_LABELS[f.field]}</span>
                  <span className="flex-1 min-w-0">
                    {isEditing ? (
                      <Input
                        className="text-sm min-h-[44px]"
                        value={value}
                        onChange={(e) => setValues((p) => ({ ...p, [f.field]: e.target.value }))}
                      />
                    ) : OCR_IS_NUMERIC[f.field] ? (
                      <Code className="text-sm font-bold text-slate-800">{value}</Code>
                    ) : (
                      <span className="text-sm font-bold text-slate-800">{value}</span>
                    )}
                  </span>
                  <Badge tone={tone}>
                    {isCorrected ? 'صُحِّح يدوياً' : <>ثقة <Num value={f.confidence} kind="int" suffix="%" /></>}
                  </Badge>
                  <IconButton
                    touch
                    icon={isEditing ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Pencil className="w-4 h-4" />}
                    onClick={() => {
                      if (isEditing) {
                        setCorrected((p) => ({ ...p, [f.field]: true }))
                        setEditing(null)
                      } else {
                        setEditing(f.field)
                      }
                    }}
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
            هذا سجل مسودة («draft person»). لا يحمل رقماً وظيفياً ولا يمكنه حمل عقد ولا تلقّي أي دفعة حتى تعتمده الموارد البشرية — والاعتماد نفسه هو ما يمنحه الرقم (FR-EMP-8).
          </Callout>
          <div className="grid grid-cols-4 gap-3">
            <Stat label="الاسم (بعد القراءة والتصحيح)" value={values.name_ar || nameAr || '—'} />
            <Stat label="رقم وطني" value={values.national_id ? <Code>{values.national_id}</Code> : '—'} />
            <Stat label="الجنسية" value={values.nationality || '—'} />
            <Stat label="معرّف الشخص المؤقت" value={draft ? <Code>{draft.person_id}</Code> : '—'} />
          </div>
          <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-slate-100">
            <Field label="الموقع" required hint="الإسناد الوحيد الذي يحمله سجل المسودة">
              <Select className="text-sm min-h-[44px]" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">— اختر —</option>
                {siteRows.map((s) => (
                  <option key={s.id} value={s.id}>{s.name_ar}</option>
                ))}
              </Select>
            </Field>
            <div className="text-[11px] text-slate-500 leading-relaxed self-end pb-1">
              القسم والمسمى والدرجة ونوع الدوام ليست حقولاً على المسودة — تُحدَّد على عقد التوظيف بعد الاعتماد (E-3)، لأن سجل المسودة لا يستطيع حمل عقد أصلاً.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t border-slate-100">
            <span className="text-[10px] text-slate-500 font-semibold ml-1">الوثائق المرفوعة:</span>
            {DOC_TILES.filter((t) => documents[t.id]).map((t) => (
              <Badge key={t.id} tone="emerald" dot>{t.label}</Badge>
            ))}
            {DOC_TILES.every((t) => !documents[t.id]) && (
              <span className="text-[11px] text-slate-400">لا توجد وثائق مرفوعة</span>
            )}
          </div>
        </Card>
      )}

      {step === 4 && (
        <Card title="الاعتماد" icon={<Send className="w-3.5 h-3.5" />} refId="FR-EMP-8">
          {!submitted ? (
            <>
              <Callout tone="blue" title="ما الذي يُرسَل">
                يُرسَل سجل المسودة كما هو — لا يحمل هذا الإرسال أي حقل إضافي، فحقول المسودة نفسها هي الحمولة.
              </Callout>
              <div className="grid grid-cols-4 gap-3 mt-3">
                <Stat label="الاسم" value={values.name_ar || nameAr || '—'} />
                <Stat label="رقم وطني" value={values.national_id ? <Code>{values.national_id}</Code> : '—'} />
                <Stat label="الموقع" value={siteName || '—'} />
                <Stat label="تاريخ المباشرة" value={hireDate ? <Code>{hireDate}</Code> : '—'} />
              </div>
            </>
          ) : (
            <>
              <Callout
                tone={draft?.status === 'rejected' ? 'red' : 'emerald'}
                icon={draft?.status === 'rejected' ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                title={draft?.status === 'rejected' ? 'رُفض الملف المؤقت' : 'أُرسل الملف المؤقت للاعتماد'}
              >
                {draft?.status === 'rejected' ? (
                  <>سبب الرفض كما سجّلته الموارد البشرية: {draft.rejection_reason}</>
                ) : (
                  <>
                    بتاريخ <Code>{draft?.submitted_at ? fmtDateTime(draft.submitted_at) : '—'}</Code>. لا يزال الشخص مسودة: ليس موظفاً، لا يحمل عقداً، ولا يحمل رقماً وظيفياً حتى يصدر الاعتماد.
                  </>
                )}
              </Callout>

              {approval ? (
                <div className="grid grid-cols-3 gap-3 mt-3">
                  <Stat
                    label="الرقم الوظيفي الرئيسي — مُنِح بالاعتماد"
                    value={<Code className="text-blue-700 font-bold">{approval.masterJobNumber}</Code>}
                  />
                  <Stat label="معرّف الشخص" value={<Code>{approval.personId}</Code>} />
                  <Stat label="الحالة" value={<Badge tone="emerald" dot>تحت التجربة — يمكنه حمل عقد</Badge>} />
                </div>
              ) : draft?.status === 'submitted' ? (
                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-100">
                  <Button
                    variant="primary"
                    touch
                    icon={<ShieldCheck className="w-4 h-4" />}
                    onClick={approve}
                    disabled={!online || approveDraft.isPending}
                  >
                    اعتماد ومنح الرقم الوظيفي
                  </Button>
                  <Button
                    variant="danger"
                    touch
                    icon={<XCircle className="w-4 h-4" />}
                    onClick={() => { setReason(''); setReasonError(null); setRejectOpen(true) }}
                    disabled={!online}
                  >
                    رفض مع بيان السبب
                  </Button>
                  <span className="text-[11px] text-slate-500">
                    الاعتماد هو ما يمنح الرقم الوظيفي وينقل الشخص إلى «تحت التجربة» — لا يختاره الطرف الطالب.
                  </span>
                </div>
              ) : null}
            </>
          )}
        </Card>
      )}

      <div className="shrink-0 flex items-center justify-between gap-2 mt-1">
        <Button
          variant="secondary"
          touch
          icon={<ChevronRight className="w-4 h-4" />}
          onClick={() => setStep((s) => (Math.max(1, s - 1) as 1 | 2 | 3 | 4))}
          disabled={step === 1 || submitted}
        >
          السابق
        </Button>
        {!submitted && (
          <Button
            variant="primary"
            touch
            icon={step === 4 ? <Send className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            onClick={goNext}
            disabled={!online}
          >
            {primaryLabel}
          </Button>
        )}
      </div>

      <Modal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="رفض الملف المؤقت"
        icon={<XCircle className="w-4 h-4" />}
        refId="§5.8"
        footer={
          <>
            <Button variant="secondary" touch onClick={() => setRejectOpen(false)}>إلغاء</Button>
            <Button variant="danger" touch icon={<XCircle className="w-4 h-4" />} onClick={confirmReject} disabled={rejectDraft.isPending}>
              تأكيد الرفض
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-600 leading-relaxed">
          الرفض إجراء حسّاس: السبب إلزامي، لأن المهندس في الموقع هو من سيعيد التصوير ويحتاج أن يعرف ماذا يصوّر.
        </p>
        <Field label="سبب الرفض" required error={reasonError ?? undefined}>
          <Textarea
            className="text-sm min-h-[88px]"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="مثال: صورة الهوية غير واضحة — أعد التقاط الوجه الأمامي"
          />
        </Field>
      </Modal>
    </Page>
  )
}

/**
 * `navigator.onLine` plus the two window events. Read once at mount so a screen that
 * opens with no signal opens already saying so — spec §5's offline bullet is about the
 * tablet the engineer is holding, not about a connection that drops while he watches.
 */
function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}
