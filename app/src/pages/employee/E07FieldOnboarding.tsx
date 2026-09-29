import { useRef, useState, type ComponentType } from 'react'
import { TESTIDS } from '../../testids'
import { useSearchParams } from 'react-router-dom'
import {
  Camera, IdCard, FileText, Award, UserSquare2, CheckCircle2, Send, ClipboardCheck,
  WifiOff, Pencil, ChevronLeft, ChevronRight, ShieldCheck, XCircle, AlertTriangle,
} from 'lucide-react'
import type { DocumentKind, OcrSuggestionField, OnboardingCandidate } from '@tajwal/contracts'
import { cn } from '../../lib/utils'
import { fmtDateTime } from '../../lib/format'
import { Page, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Select, Input, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Num, Code } from '../../ui/Num'
import { refusalOf } from '../../lib/api-errors'
import { useOnline } from '../../pwa/online'
import { useMe } from '../../api/auth'
import { useDocuments } from '../../api/identity'
import {
  findOnboardingCandidates, useApproveOnboarding, useCreateOnboarding, useOcrSuggest, useOnboardingDraft,
  useOnboardingDrafts, useRejectOnboarding, useSites, useSubmitOnboarding,
  useUpdateOnboarding, useUploadOnboardingDocument,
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

class CandidateDecisionRequired extends Error {}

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

/**
 * The review view's four states, the words the server's `status` enum means to a
 * reviewer. `in_progress` and `submitted` are drafts; `approved` and `rejected` are
 * HR's answers, and each renders its own callout with NO action controls except the
 * one whose grant the signed-in user actually holds.
 */
const DRAFT_STATUS_LABEL: Record<OnboardingDraft['status'], string> = {
  in_progress: 'لم تُرسل للاعتماد بعد',
  submitted: 'بانتظار الاعتماد',
  approved: 'اعتُمدت',
  rejected: 'مرفوضة',
}

const DRAFT_STATUS_TONE: Record<OnboardingDraft['status'], 'slate' | 'amber' | 'emerald' | 'red'> = {
  in_progress: 'slate',
  submitted: 'amber',
  approved: 'emerald',
  rejected: 'red',
}

/**
 * `onboardingDraftSchema` carries `person_name_ar` and `site_id` but not the hire
 * date or the minted master job number. Both are read defensively off the row so the
 * review view shows each the day the API starts sending it and never invents one.
 */
type DraftWithExtras = OnboardingDraft & {
  hire_date?: string | null
  master_job_number?: string | null
}

/** `DocumentKind` → the capture tile's Arabic label; an unknown kind keeps its code. */
function documentLabel(kind: string): string {
  return DOC_TILES.find((tile) => tile.id === kind)?.label ?? kind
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
  const [candidates, setCandidates] = useState<OnboardingCandidate[] | null>(null)
  const confirmedNewPersonName = useRef<string | null>(null)
  const pendingDraftAction = useRef<{ kind: TileId; file: File } | { next: true } | null>(null)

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

  // ── the URL is the source of truth for "which draft is open" ────────────────
  const [searchParams, setSearchParams] = useSearchParams()
  const draftParam = searchParams.get('draft')
  // A session that arrived at `?draft=` (a notification link, a refresh) starts on the
  // review view, and the queue's own row click moves it there. A draft the engineer
  // submits gets the param written for the NEXT load (so a refresh keeps it open)
  // WITHOUT switching the view out from under him mid-session — which is why
  // `reviewing` is state and not `Boolean(draftParam)` recomputed every render.
  const [reviewing, setReviewing] = useState(Boolean(draftParam))
  const [captureRevealed, setCaptureRevealed] = useState(false)
  const [rejectTarget, setRejectTarget] = useState<string | null>(null)

  // `useMe` is how a page gates an ACTION on a grant (A-2's `org.site.create` is the
  // precedent): the route's own permission (`identity.onboarding.read`) only opens the
  // screen. The API still refuses a caller without the grant; this stops the screen
  // drawing a button that would 403.
  const me = useMe()
  const permissions = me.data?.permissions ?? []
  const canApproveDraft = permissions.includes('identity.onboarding.approve')
  const canRejectDraft = permissions.includes('identity.onboarding.reject')
  const canCreateDraft = permissions.includes('identity.onboarding.create')
  const canSubmitDraft = permissions.includes('identity.onboarding.submit')

  const showReview = reviewing && !!draftParam
  const showQueue = !showReview && canApproveDraft && !captureRevealed
  // `me` is already in the query cache by the time this page mounts (`ScreenGate` read
  // it to open the route), so the grants are known on the first render in the app.
  const showCapture = !showReview && !showQueue

  const reviewDraft = useOnboardingDraft(showReview ? draftParam ?? undefined : undefined)
  const reviewDocuments = useDocuments(showReview ? reviewDraft.data?.person_id : undefined)
  const queue = useOnboardingDrafts('submitted', undefined, { enabled: showQueue })
  // E2E-001: a draft nobody has sent yet is on the server from its first photograph, and
  // a reload or a sidebar tap drops the wizard's memory of it. Listing the unsent drafts
  // is the only way back to it that does not start from the id — so HR's queue and the
  // capture flow's first step both show them until this session holds a draft of its own.
  const unsent = useOnboardingDrafts('in_progress', undefined, {
    enabled: canCreateDraft && !showReview && !draft,
  })

  const siteRows = sites.data?.rows ?? []
  const siteName = siteRows.find((s) => s.id === siteId)?.name_ar ?? ''
  const siteNameById = (id: string) => siteRows.find((s) => s.id === id)?.name_ar ?? id
  const suggestions = ocr?.fields ?? []
  const weak = suggestions.filter((f) => f.confidence < LOW_CONFIDENCE && !corrected[f.field])
  // Rejection is correctable in this wizard and remains `rejected` until submit succeeds.
  const submitted = draft?.status === 'submitted' || draft?.status === 'approved'
  const idDocument = documents.id_passport

  // ── review view data ────────────────────────────────────────────────────────
  const reviewed = reviewDraft.data ?? null
  const reviewExtras = reviewed as DraftWithExtras | null
  const reviewHireDate = reviewExtras?.hire_date ?? null
  const reviewOcr = reviewed?.ocr_suggestions?.fields ?? []
  const reviewDocumentRows = reviewDocuments.data?.rows ?? []
  const queueRows = queue.data?.rows ?? []
  const unsentRows = unsent.data?.rows ?? []
  const unsentTotal = unsent.data?.total_row_count ?? 0
  const queueTotal = queue.data?.total_row_count ?? 0
  // The number an approval mints, whether this session watched it happen (`approval`)
  // or the row already carried it when the review opened.
  const reviewJobNumber =
    approval && approval.draft.id === reviewed?.id
      ? approval.masterJobNumber
      : reviewExtras?.master_job_number ?? null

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
    // `createOnboardingSchema` requires all three; sending an empty one buys a 422 whose
    // envelope names the path but whose Arabic is the generic «فشل التحقق» — so name the
    // box here, before the round trip, where the engineer can still fill it.
    const missing = !nameAr.trim() ? 'الاسم الكامل' : !hireDate ? 'تاريخ المباشرة' : !siteId ? 'الموقع' : null
    if (missing) {
      setNotice(`أدخل «${missing}» قبل التصوير أو المتابعة`)
      return Promise.reject(new Error(`missing ${missing}`))
    }
    const pending = (async () => {
      // INV-8: a name is evidence for a human, never an identity key. Query again for
      // each new spelling before the first write; a failed read must block creation.
      if (confirmedNewPersonName.current !== nameAr.trim()) {
        const found = await findOnboardingCandidates(nameAr.trim())
        if (found.length > 0) {
          setCandidates(found)
          throw new CandidateDecisionRequired()
        }
      }
      const created = await createDraft.mutateAsync({
        site_id: siteId,
        name_ar: nameAr,
        name_en: null,
        national_id: null,
        passport_no: null,
        nationality_id: null,
        birth_date: null,
        hire_date: hireDate,
        phone: null,
      })
      draftIdRef.current = created.id
      setDraft(created)
      // The draft exists from here on, so a reload has to be able to find it.
      setSearchParams({ draft: created.id }, { replace: true })
      return created.id
    })().catch((error: unknown) => {
      creating.current = null
      if (!(error instanceof CandidateDecisionRequired)) setNotice(refusalOf(error))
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
    pendingDraftAction.current = { kind, file }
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
      pendingDraftAction.current = null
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
      pendingDraftAction.current = { next: true }
      void ensureDraft()
        .then((draftId) => {
          pendingDraftAction.current = null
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
        // Write the deep link for the NEXT load. `replace` so the engineer's own
        // submission does not add a history entry that a back-tap has to cross — and
        // `reviewing` stays false, so the view he is standing on does not change.
        setSearchParams({ draft: sent.id }, { replace: true })
      })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  /** The queue row / notification link: open that draft's review view and record it in the URL. */
  function openDraft(id: string) {
    setReviewing(true)
    setSearchParams({ draft: id })
  }

  /**
   * «متابعة التعبئة» / «تصحيح وإعادة الإرسال» — load an unsent or rejected draft back
   * into the wizard from what the server holds: the draft row, uploaded documents and its
   * OCR reading. Nothing is re-created; the next «التالي» writes to the same draft id.
   */
  function resumeDraft(row: OnboardingDraft, uploaded: PersonDocument[]) {
    const extras = row as DraftWithExtras
    draftIdRef.current = row.id
    creating.current = null
    setDraft(row)
    setNameAr(row.person_name_ar ?? '')
    setSiteId(row.site_id)
    setHireDate(extras.hire_date ?? '')
    const byKind: Partial<Record<TileId, PersonDocument>> = {}
    for (const doc of uploaded) {
      if (!DOC_TILES.some((tile) => tile.id === doc.kind)) continue
      const kind = doc.kind as TileId
      const held = byKind[kind]
      if (!held || held.uploaded_at < doc.uploaded_at) byKind[kind] = doc
    }
    documentsRef.current = byKind
    setDocuments(byKind)
    const stored = row.ocr_suggestions
    setOcr(stored)
    ocrAsked.current = !!stored
    setValues(stored ? Object.fromEntries(stored.fields.map((f) => [f.field, f.value])) : {})
    setCorrected({})
    setEditing(null)
    setApproval(null)
    setNotice(null)
    setStep(1)
    setCaptureRevealed(true)
    setReviewing(false)
    setSearchParams({ draft: row.id }, { replace: true })
  }

  /** 404 on a stale link, or an explicit back-tap: drop the param and leave the review. */
  function backToTheQueue() {
    setReviewing(false)
    setSearchParams({})
  }

  /**
   * The SAME approve for the capture flow's fourth step and the review view — lifted
   * out of the step so both paths post the identical empty body to the identical
   * route with the identical idempotency handling. The id is passed in rather than
   * read off `draftIdRef`, because the review view's draft never lived on a tablet.
   */
  function approve(draftId: string | null) {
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

  function openReject(draftId: string | null) {
    if (!draftId) return
    setReason('')
    setReasonError(null)
    setRejectTarget(draftId)
    setRejectOpen(true)
  }

  function confirmReject() {
    const draftId = rejectTarget ?? draftIdRef.current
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

  /**
   * The deep-link / queue review of ONE draft, loaded from the server rather than
   * from the capture wizard's memory. The action row below is drawn from `me`'s
   * grants alone: a user without `identity.onboarding.approve` reads the file and
   * sees no approve button, and no request for one is ever sent.
   */
  const backControl = (
    <Button
      data-testid={TESTIDS.e7.backToQueue}
      variant="secondary"
      touch
      icon={<ChevronRight className="w-4 h-4" />}
      onClick={backToTheQueue}
    >
      العودة إلى قائمة الانتظار
    </Button>
  )

  const reviewPanel = (
    <Card
      data-testid={TESTIDS.e7.reviewPanel}
      title="مراجعة التسجيل"
      icon={<ClipboardCheck className="w-3.5 h-3.5" />}
      refId="FR-EMP-8"
      actions={reviewed ? <Badge data-testid={TESTIDS.e7.status} tone={DRAFT_STATUS_TONE[reviewed.status]} dot>{DRAFT_STATUS_LABEL[reviewed.status]}</Badge> : undefined}
    >
      {reviewDraft.isPending && (
        <EmptyState icon={<ClipboardCheck className="w-5 h-5" />} title="جارٍ تحميل المسودة…" />
      )}

      {reviewDraft.isError && (
        reviewDraft.error.status === 404 ? (
          <Callout
            tone="red"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title="المسودة غير موجودة أو حُذفت"
          >
            <div className="mt-2">{backControl}</div>
          </Callout>
        ) : (
          <>
            <Callout tone="red" icon={<XCircle className="w-3.5 h-3.5" />}>
              {refusalOf(reviewDraft.error)}
            </Callout>
            <div className="mt-3">{backControl}</div>
          </>
        )
      )}

      {reviewed && (
        <>
          {reviewed.status === 'in_progress' && (
            <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُرسل للاعتماد بعد">
              المسودة ما زالت قيد التعبئة؛ لا يمكن اعتمادها قبل أن تُرسَل للاعتماد.
              {canCreateDraft && (
                <div className="mt-2">
                  <Button
                    data-testid={TESTIDS.e7.resume}
                    variant="primary"
                    touch
                    icon={<Pencil className="w-4 h-4" />}
                    onClick={() => resumeDraft(reviewed, reviewDocumentRows)}
                    disabled={reviewDocuments.isPending}
                  >
                    متابعة التعبئة
                  </Button>
                </div>
              )}
            </Callout>
          )}
          {reviewed.status === 'submitted' && (
            <Callout tone="blue" icon={<Send className="w-3.5 h-3.5" />} title="بانتظار اعتماد الموارد البشرية">
              أُرسلت بتاريخ <Code>{reviewed.submitted_at ? fmtDateTime(reviewed.submitted_at) : '—'}</Code>. الاعتماد هو ما يمنح الرقم الوظيفي وينقل الشخص إلى «تحت التجربة».
            </Callout>
          )}
          {reviewed.status === 'approved' && (
            <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />} title="اعتُمدت">
              {reviewJobNumber ? (
                <>الرقم الوظيفي الرئيسي — مُنِح بالاعتماد: <Code className="text-blue-700 font-bold">{reviewJobNumber}</Code></>
              ) : (
                <>اعتُمدت بتاريخ <Code>{reviewed.reviewed_at ? fmtDateTime(reviewed.reviewed_at) : '—'}</Code>.</>
              )}
            </Callout>
          )}
          {reviewed.status === 'rejected' && (
            <Callout tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="رُفض الملف المؤقت">
              {reviewed.rejection_reason
                ? <>سبب الرفض كما سجّلته الموارد البشرية: {reviewed.rejection_reason}</>
                : 'رُفض الملف دون سبب مسجّل.'}
              {canCreateDraft && canSubmitDraft && (
                <div className="mt-2">
                  <Button
                    data-testid={TESTIDS.e7.resubmit}
                    variant="primary"
                    touch
                    icon={<Pencil className="w-4 h-4" />}
                    onClick={() => resumeDraft(reviewed, reviewDocumentRows)}
                    disabled={reviewDocuments.isPending}
                  >
                    تصحيح وإعادة الإرسال
                  </Button>
                </div>
              )}
            </Callout>
          )}

          <div className="grid grid-cols-4 gap-3 mt-3">
            <Stat label="الاسم" value={reviewed.person_name_ar ?? reviewed.person_id} />
            <Stat label="الموقع" value={siteNameById(reviewed.site_id)} />
            <Stat label="تاريخ المباشرة" value={reviewHireDate ? <Code>{reviewHireDate}</Code> : '—'} />
            <Stat label="أُرسلت في" value={reviewed.submitted_at ? <Code>{fmtDateTime(reviewed.submitted_at)}</Code> : '—'} />
          </div>

          {reviewOcr.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100">
              <div className="micro mb-1">قراءة OCR — تُعرض ولا تُقرِّر (INV-8)</div>
              <div className="divide-y divide-slate-100">
                {reviewOcr.map((f) => (
                  <div key={f.field} data-testid={TESTIDS.e7.ocrRow} data-row-key={f.field} className="flex items-center gap-3 py-1.5">
                    <span className="w-40 shrink-0 text-sm font-semibold text-slate-700">{OCR_LABELS[f.field]}</span>
                    <span className="flex-1 min-w-0">
                      {OCR_IS_NUMERIC[f.field] ? (
                        <Code className="text-sm font-bold text-slate-800">{f.value}</Code>
                      ) : (
                        <span className="text-sm font-bold text-slate-800">{f.value}</span>
                      )}
                    </span>
                    <Badge tone={f.confidence < LOW_CONFIDENCE ? 'red' : 'slate'}>
                      ثقة <Num value={f.confidence} kind="int" suffix="%" />
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-3 pt-3 border-t border-slate-100">
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="micro">الوثائق المرفوعة</span>
              <Num value={reviewDocumentRows.length} kind="int" />
            </div>
            {reviewDocuments.isPending ? (
              <span className="text-[11px] text-slate-400">جارٍ التحميل…</span>
            ) : reviewDocumentRows.length === 0 ? (
              <span className="text-[11px] text-slate-400">لا توجد وثائق مرفوعة</span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {reviewDocumentRows.map((doc) => (
                  <Badge key={doc.id} data-testid={TESTIDS.e7.documentRow} data-row-key={doc.kind} tone="emerald" dot>
                    {documentLabel(doc.kind)} · <Code>{fmtDateTime(doc.uploaded_at)}</Code>
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {reviewed.status === 'submitted' && (canApproveDraft || canRejectDraft) && (
            <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-100">
              {canApproveDraft && (
                <Button
                  data-testid={TESTIDS.e7.approve}
                  variant="primary"
                  touch
                  icon={<ShieldCheck className="w-4 h-4" />}
                  onClick={() => approve(reviewed.id)}
                  disabled={!online || approveDraft.isPending}
                >
                  اعتماد ومنح الرقم الوظيفي
                </Button>
              )}
              {canRejectDraft && (
                <Button
                  data-testid={TESTIDS.e7.reject}
                  variant="danger"
                  touch
                  icon={<XCircle className="w-4 h-4" />}
                  onClick={() => openReject(reviewed.id)}
                  disabled={!online}
                >
                  رفض مع بيان السبب
                </Button>
              )}
              <span className="text-[11px] text-slate-500">
                الاعتماد هو ما يمنح الرقم الوظيفي وينقل الشخص إلى «تحت التجربة» — لا يختاره الطرف الطالب.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-slate-100">
            {backControl}
          </div>
        </>
      )}
    </Card>
  )

  /**
   * Drafts started and not yet sent — each one opens its review view, whose «متابعة
   * التعبئة» puts it back in the wizard. Drawn only when there is at least one, so a
   * session with nothing to resume sees no extra card.
   */
  const unsentPanel = unsentRows.length > 0 && (
    <Card
      title="مسودات لم تُرسل للاعتماد بعد"
      icon={<Pencil className="w-3.5 h-3.5" />}
      refId="FR-EMP-8"
      bodyClass="p-0"
      actions={<Badge tone="slate" dot><Num value={unsentTotal} kind="int" /> مسودة</Badge>}
      footer={
        <span className="flex items-center gap-1.5">
          عرض <Num value={unsentRows.length} kind="int" /> من أصل <Num value={unsentTotal} kind="int" /> مسودة
        </span>
      }
    >
      <div className="divide-y divide-slate-100">
        {unsentRows.map((row) => (
          <button
            key={row.id}
            data-testid={TESTIDS.e7.draftRow}
            data-row-key={row.person_id}
            type="button"
            onClick={() => openDraft(row.id)}
            className="w-full text-right flex items-center gap-3 px-3 py-2.5 min-h-[52px] transition hover:bg-slate-50"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-800 truncate">{row.person_name_ar ?? row.person_id}</span>
              <span className="block text-[11px] text-slate-500 truncate">{siteNameById(row.site_id)}</span>
            </span>
            <Badge tone="slate">متابعة التعبئة</Badge>
            <ChevronLeft className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        ))}
      </div>
    </Card>
  )

  /** HR's pending-approval queue: submitted drafts only, newest-first as the server sent them. */
  const queuePanel = (
    <Card
      data-testid={TESTIDS.e7.queue}
      title="بانتظار الاعتماد"
      icon={<ClipboardCheck className="w-3.5 h-3.5" />}
      refId="FR-EMP-8"
      bodyClass="p-0"
      actions={<Badge tone="amber" dot><Num value={queueTotal} kind="int" /> تسجيل</Badge>}
      footer={
        <span className="flex items-center gap-1.5">
          عرض <Num value={queueRows.length} kind="int" /> من أصل <Num value={queueTotal} kind="int" /> تسجيل
        </span>
      }
    >
      {canCreateDraft && (
        <div className="px-3 py-2 border-b border-slate-100">
          <Button
            data-testid={TESTIDS.e7.create}
            variant="secondary"
            touch
            icon={<Camera className="w-4 h-4" />}
            onClick={() => setCaptureRevealed(true)}
          >
            تسجيل جديد
          </Button>
        </div>
      )}
      {queue.isPending ? (
        <EmptyState icon={<ClipboardCheck className="w-5 h-5" />} title="جارٍ تحميل التسجيلات…" />
      ) : queueRows.length === 0 ? (
        <EmptyState icon={<CheckCircle2 className="w-5 h-5" />} title="لا توجد تسجيلات بانتظار الاعتماد" />
      ) : (
        <div className="divide-y divide-slate-100">
          {queueRows.map((row) => (
            <button
              key={row.id}
              data-testid={TESTIDS.e7.row}
              data-row-key={row.person_id}
              type="button"
              onClick={() => openDraft(row.id)}
              className="w-full text-right flex items-center gap-3 px-3 py-2.5 min-h-[52px] transition hover:bg-slate-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-slate-800 truncate">{row.person_name_ar ?? row.person_id}</span>
                <span className="block text-[11px] text-slate-500 truncate">{siteNameById(row.site_id)}</span>
              </span>
              <span className="num text-[11px] text-slate-500 shrink-0">
                {row.submitted_at ? fmtDateTime(row.submitted_at) : '—'}
              </span>
              <ChevronLeft className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </Card>
  )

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
          data-testid={TESTIDS.e7.error}
          className="shrink-0"
          tone="red"
          icon={<XCircle className="w-3.5 h-3.5" />}
          title="رفض الخادم الإجراء"
        >
          <span>{notice}</span>
        </Callout>
      )}

      {showReview && reviewPanel}
      {showQueue && queuePanel}
      {(showQueue || (showCapture && step === 1 && !draft)) && unsentPanel}

      {showCapture && (
        <>
      {draft?.status === 'rejected' && (
        <Callout data-testid={TESTIDS.e7.rejection} className="shrink-0" tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="سبب الرفض">
          {draft.rejection_reason ?? 'رُفض الملف دون سبب مسجّل.'}
        </Callout>
      )}
      {/* step indicator — big, one primary action per step (DS-54) */}
      <div className="shrink-0 flex items-stretch gap-2">
        {STEPS.map((s) => {
          const state = step === s.n ? 'active' : step > s.n ? 'done' : 'todo'
          return (
            <button
              key={s.n}
              data-testid={TESTIDS.e7.step}
              data-row-key={String(s.n)}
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
                  data-testid={TESTIDS.e7.draftName}
                  className="text-sm min-h-[44px]"
                  value={nameAr}
                  onChange={(e) => {
                    setNameAr(e.target.value)
                    setCandidates(null)
                    confirmedNewPersonName.current = null
                  }}
                  placeholder="اسم العامل"
                />
              </Field>
              <Field label="تاريخ المباشرة" required hint="لا يُستخرج من الاسم لاحقاً — قضية التضامن">
                <Input
                  data-testid={TESTIDS.e7.hireDate}
                  type="date"
                  numeric
                  className="text-sm min-h-[44px]"
                  value={hireDate}
                  onChange={(e) => setHireDate(e.target.value)}
                />
              </Field>
              <Field label="الموقع" required>
                <Select data-testid={TESTIDS.e7.site} className="text-sm min-h-[44px]" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                  <option value="">— اختر —</option>
                  {siteRows.map((s) => (
                    <option key={s.id} value={s.id}>{s.name_ar}</option>
                  ))}
                </Select>
              </Field>
            </div>
          </Card>

          {candidates && candidates.length > 0 && (
            <Callout
              data-testid={TESTIDS.e7.candidates}
              tone="amber"
              icon={<AlertTriangle className="w-4 h-4" />}
              title="أشخاص بالاسم نفسه — راجع قبل إنشاء ملف جديد"
            >
              <p>تشابه الاسم لا يثبت أن الشخص واحد. راجع الملفات القائمة قبل المتابعة.</p>
              <div className="mt-2 space-y-1">
                {candidates.map((candidate) => (
                  <div key={candidate.id} data-testid={TESTIDS.e7.candidateRow} data-row-key={candidate.master_job_number ?? candidate.id}>
                    {candidate.name_ar} · {candidate.master_job_number
                      ? <Code>{candidate.master_job_number}</Code>
                      : 'لا رقم وظيفي بعد'}
                  </div>
                ))}
              </div>
              <Button
                data-testid={TESTIDS.e7.continueNewPerson}
                variant="secondary"
                touch
                onClick={() => {
                  confirmedNewPersonName.current = nameAr.trim()
                  setCandidates(null)
                  const action = pendingDraftAction.current
                  if (action && 'kind' in action) void capture(action.kind, action.file)
                  else goNext()
                }}
              >
                متابعة كشخص جديد
              </Button>
            </Callout>
          )}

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
                      data-testid={TESTIDS.e7.documentUpload(t.id)}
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
                <div key={f.field} data-testid={TESTIDS.e7.ocrRow} data-row-key={f.field} className="flex items-center gap-3 py-2.5">
                  <span className="w-40 shrink-0 text-sm font-semibold text-slate-700">{OCR_LABELS[f.field]}</span>
                  <span className="flex-1 min-w-0">
                    {isEditing ? (
                      <Input
                        data-testid={TESTIDS.e7.ocrField(f.field)}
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
                    data-testid={TESTIDS.e7.editOcr}
                    data-row-key={f.field}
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
            <Stat label="الشخص" value={draft?.person_name_ar ?? values.name_ar ?? nameAr ?? '—'} />
          </div>
          <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-slate-100">
            <Field label="الموقع" required hint="الإسناد الوحيد الذي يحمله سجل المسودة">
              <Select data-testid={TESTIDS.e7.site} className="text-sm min-h-[44px]" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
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
                  <Stat label="الموظف المعتمد" value={approval.draft.person_name_ar ?? values.name_ar ?? nameAr ?? '—'} />
                  <Stat label="الحالة" value={<Badge tone="emerald" dot>تحت التجربة — يمكنه حمل عقد</Badge>} />
                </div>
              ) : draft?.status === 'submitted' ? (
                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-100">
                  <Button
                    data-testid={TESTIDS.e7.approve}
                    variant="primary"
                    touch
                    icon={<ShieldCheck className="w-4 h-4" />}
                    onClick={() => approve(draftIdRef.current)}
                    disabled={!online || approveDraft.isPending}
                  >
                    اعتماد ومنح الرقم الوظيفي
                  </Button>
                  <Button
                    data-testid={TESTIDS.e7.reject}
                    variant="danger"
                    touch
                    icon={<XCircle className="w-4 h-4" />}
                    onClick={() => openReject(draftIdRef.current)}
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
          data-testid={TESTIDS.e7.previousStep}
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
            data-testid={draft?.status === 'rejected' ? TESTIDS.e7.resubmit : TESTIDS.e7.submit}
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
        </>
      )}

      <Modal
        data-testid={TESTIDS.e7.rejectDialog}
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="رفض الملف المؤقت"
        icon={<XCircle className="w-4 h-4" />}
        refId="§5.8"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" touch onClick={() => setRejectOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e7.confirmReject} variant="danger" touch icon={<XCircle className="w-4 h-4" />} onClick={confirmReject} disabled={rejectDraft.isPending}>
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
            data-testid={TESTIDS.e7.rejectReason}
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
