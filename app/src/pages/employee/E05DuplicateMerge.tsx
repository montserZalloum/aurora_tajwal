import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Combine, ShieldAlert, AlertTriangle, CheckCircle2, Scale, Info, Split, ArrowLeftRight, Search,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Checkbox } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  MERGE_CANDIDATE_STATUS_AR, MERGE_ENTITY_AR, MERGE_SIGNAL_AR, PERSON_STATUS_AR,
  isMasked,
  useDismissMergeCandidate, useMerge, useMergeCandidates, useMergePreview, usePersonFiles,
  useReasonCodes, useScanMergeCandidates,
  type MergeCandidateRow, type MergeCandidateStatus, type MergeResult, type PersonRow,
} from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import { reasonGiven } from '../../lib/reason-text'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * E-5 «دمج السجلات المكرّرة» — wired to `GET /api/identity/merge-candidates` and the
 * three merge verbs (spec §5, FR-EMP-5).
 *
 * Note the queue's PATH. It is `identity/merge-candidates` and not
 * `persons/merge-candidates` (PD-51): `PersonController.@Get(':id')` is registered
 * first, so Express would answer the second path with «person merge-candidates does not
 * exist» — a 404 a client reads as «no duplicates», which is the most expensive wrong
 * answer this screen can give.
 *
 * Three rules make this the most dangerous screen in the module:
 *
 *   **The preview is mandatory and its hash goes into the execute.** The server
 *   RECOMPUTES the hash and compares; no hash, a hash it never issued, and a hash whose
 *   population has moved all fail the same test. Nobody merges two files having seen a
 *   picture of a third — so switching the surviving record re-previews, because what
 *   moves depends entirely on which file survives.
 *
 *   **`matched_on` never contains a name (INV-8).** Eleven pairs in the A6 corpus were
 *   merged by somebody reading names off a screen, and case A5 is two men behind one
 *   identical `name_ar`. The scanner scores on ids only and the database refuses `name`
 *   at the schema. Here the id is the EVIDENCE and the name difference is ANNOTATION —
 *   never the other way round.
 *
 *   **A merge is sensitive, audited and irreversible (PD-44, §5.8).** A reason CODE is
 *   mandatory because free text cannot be counted across two hundred merges, and the
 *   note is mandatory because «RC-11» does not answer «why was this man's file merged in
 *   August 2026?». The button is dead until both exist: a control that looks live and
 *   produces a 422 has walked the operator through a decision the system was never going
 *   to accept.
 */

const STATUS_TONE: Record<MergeCandidateStatus, Tone> = {
  pending: 'blue', weak: 'slate', confirmed: 'amber', dismissed: 'slate', merged: 'emerald',
}

const STATUS_FILTERS: Array<{ value: 'all' | MergeCandidateStatus; label: string }> = [
  { value: 'all', label: 'الكل' },
  { value: 'pending', label: MERGE_CANDIDATE_STATUS_AR.pending },
  { value: 'weak', label: MERGE_CANDIDATE_STATUS_AR.weak },
  { value: 'confirmed', label: MERGE_CANDIDATE_STATUS_AR.confirmed },
  { value: 'merged', label: MERGE_CANDIDATE_STATUS_AR.merged },
]

/** The comparison, field by field. `undefined` is a HIDDEN key and renders as nothing
 *  claimed; `'•••'` is the projection's own answer and renders verbatim (PD-26). */
type CompareField = { key: string; label: string; read: (p: PersonRow) => string | null | undefined }

const COMPARE_FIELDS: CompareField[] = [
  { key: 'name', label: 'الاسم كما هو مسجَّل', read: (p) => p.name_ar },
  { key: 'jobNo', label: 'الرقم الوظيفي', read: (p) => p.master_job_number },
  { key: 'nationalId', label: 'الرقم الوطني', read: (p) => p.national_id },
  { key: 'birthDate', label: 'تاريخ الميلاد', read: (p) => p.birth_date },
  { key: 'phone', label: 'الهاتف', read: (p) => p.phone },
  { key: 'hireDate', label: 'تاريخ التعيين', read: (p) => p.hire_date },
  { key: 'status', label: 'حالة الملف', read: (p) => PERSON_STATUS_AR[p.status] },
]

function CompareValue({ value }: { value: string | null | undefined }) {
  if (value === undefined || value === null || value === '') return <span className="text-slate-300">—</span>
  if (isMasked(value)) return <Code>{value}</Code>
  return <span className="font-semibold text-slate-800">{value}</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [statusFilter, setStatusFilter] = useState<'all' | MergeCandidateStatus>('all')
  const { page, limit, setPage, resetPage } = usePage()
  const [selectedId, setSelectedId] = useState<string>()
  const [survivorId, setSurvivorId] = useState<string>()
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [result, setResult] = useState<MergeResult | null>(null)

  const queue = useMergeCandidates(statusFilter === 'all' ? undefined : statusFilter, { page, limit })
  const reasonCodes = useReasonCodes()
  const preview = useMergePreview()
  const merge = useMerge()
  const dismissCandidate = useDismissMergeCandidate()
  const scan = useScanMergeCandidates()

  const rows = useMemo(() => queue.data?.rows ?? [], [queue.data])
  const totalRowCount = queue.data?.total_row_count ?? 0

  /** Every pair names two people and `MergeCandidateRow` carries ids only, so each file
   *  is its own audited read (§2.7). There is no batch person endpoint. */
  const personIds = useMemo(
    () => Array.from(new Set(rows.flatMap((row) => [row.person_a_id, row.person_b_id]))),
    [rows],
  )
  const personQueries = usePersonFiles(personIds)
  const people = useMemo(() => {
    const byId = new Map<string, PersonRow>()
    personQueries.forEach((query, index) => {
      const id = personIds[index]
      if (id && query.data) byId.set(id, query.data)
    })
    return byId
  }, [personQueries, personIds])

  const pair = rows.find((row) => row.id === selectedId)
  const personA = pair ? people.get(pair.person_a_id) : undefined
  const personB = pair ? people.get(pair.person_b_id) : undefined

  const previewMutate = preview.mutate
  const previewedRef = useRef<string>(undefined)

  useEffect(() => {
    if (!pair || !survivorId) return
    const token = `${pair.id}:${survivorId}`
    if (previewedRef.current === token) return
    previewedRef.current = token
    previewMutate({ a: pair.person_a_id, b: pair.person_b_id, survivor: survivorId })
  }, [pair, survivorId, previewMutate])

  function selectPair(row: MergeCandidateRow) {
    merge.reset()
    setResult(null)
    setSelectedId(row.id)
    setSurvivorId(row.person_a_id)
    setReasonCodeId('')
    setNote('')
    setAcknowledged(false)
  }

  const previewData = preview.data
  const previewIsForThisPair =
    !!previewData && !!pair && !!survivorId &&
    previewData.survivor === survivorId &&
    [previewData.a, previewData.b].includes(pair.person_a_id)

  const alreadyMerged = pair?.status === 'merged'
  const canExecute =
    !!pair && !!survivorId && !!previewData && !alreadyMerged &&
    reasonCodeId.trim().length > 0 && reasonGiven(note) && acknowledged && !merge.isPending

  function executeMerge() {
    if (!pair || !survivorId || !previewData || !canExecute) return
    merge.mutate(
      {
        a: pair.person_a_id,
        b: pair.person_b_id,
        survivor: survivorId,
        reason_code_id: reasonCodeId,
        note: note.trim(),
        preview_hash: previewData.preview_hash,
      },
      { onSuccess: (merged) => setResult(merged) },
    )
  }

  const cols: Col<MergeCandidateRow>[] = [
    {
      key: 'score', header: 'درجة التطابق', numeric: true, width: '110px',
      render: (r) => <Num value={r.score} bold />,
    },
    {
      key: 'matched', header: 'دليل الترشيح',
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          {r.matched_on.map((signal) => (
            <Badge key={signal} tone="blue">{MERGE_SIGNAL_AR[signal] ?? '—'}</Badge>
          ))}
        </div>
      ),
    },
    {
      key: 'a', header: 'الطرف الأول',
      render: (r) => {
        const person = people.get(r.person_a_id)
        return (
          <div>
            <span className="font-semibold text-slate-800">{person?.name_ar ?? '—'}</span>{' '}
            <Code className="text-slate-500">{person?.master_job_number ?? '—'}</Code>
          </div>
        )
      },
    },
    {
      key: 'b', header: 'الطرف الثاني',
      render: (r) => {
        const person = people.get(r.person_b_id)
        return (
          <div>
            <span className="font-semibold text-slate-800">{person?.name_ar ?? '—'}</span>{' '}
            <Code className="text-slate-500">{person?.master_job_number ?? '—'}</Code>
          </div>
        )
      },
    },
    { key: 'detected', header: 'رُصد في', align: 'center', render: (r) => <Code className="text-[11px]">{fmtDate(r.detected_at)}</Code> },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (r) => <Badge tone={STATUS_TONE[r.status]}>{MERGE_CANDIDATE_STATUS_AR[r.status]}</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Combine className="w-4 h-4" />}
      actions={
        <Button
          variant="secondary"
          icon={<Search className="w-3.5 h-3.5" />}
          onClick={() => scan.mutate()}
          disabled={scan.isPending}
        >
          إعادة فحص المكرّرات
        </Button>
      }
      toolbar={
        <Segmented
          value={statusFilter}
          onChange={(value) => { setStatusFilter(value); resetPage() }}
          options={STATUS_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
        />
      }
    >
      {queue.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُحمَّل طابور المرشحين">
          {messageOf(queue.error)}
        </Callout>
      )}

      {scan.data && (
        <Callout className="shrink-0" tone="blue" icon={<Search className="w-4 h-4" />} title="اكتمل الفحص">
          <span className="flex flex-wrap items-center gap-3">
            <span>فُحص <Num value={scan.data.scanned} kind="int" bold /> ملفاً</span>
            <span>أُنشئ <Num value={scan.data.created} kind="int" bold /> زوجاً</span>
            <span>حُدِّث <Num value={scan.data.updated} kind="int" bold /> زوجاً</span>
          </span>
        </Callout>
      )}

      {result && (
        <Callout
          className="shrink-0"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
          title="اكتمل الدمج"
          right={<RefTag>FR-EMP-5</RefTag>}
        >
          <div className="space-y-2">
            <div>
              الرقم الباقي <Code className="font-bold">{result.survivor.master_job_number ?? '—'}</Code>،
              ويبقى الرقم <Code>{result.merged.master_job_number ?? '—'}</Code> قابلاً للتتبع كإعادة
              توجيه دائم — أي بحث به يفتح الملف الباقي.
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(result.moved).map(([entity, count]) => (
                <span key={entity} className="border border-emerald-200 bg-white/70 rounded px-2 py-1">
                  <span className="micro">{MERGE_ENTITY_AR[entity] ?? '—'}</span>
                  <span className="block text-sm font-bold"><Num value={count} kind="int" /></span>
                </span>
              ))}
            </div>
          </div>
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="أزواج في هذا الطابور" tone="blue" icon={<Combine className="w-4 h-4" />}
          value={<Num value={totalRowCount} kind="int" />} context="احتسبه الخادم على كامل المجموعة"
        />
        <KpiCard
          label="أزواج مطابقة للمرشح" tone="slate" icon={<ShieldAlert className="w-4 h-4" />}
          value={<Num value={totalRowCount} kind="int" />} context="إجمالي الطابور بعد الفلتر"
        />
        <KpiCard
          label="الزوج المفتوح" tone="amber" icon={<Split className="w-4 h-4" />}
          value={pair ? <Code className="text-lg">{MERGE_CANDIDATE_STATUS_AR[pair.status]}</Code> : '—'}
          context={pair ? 'قرار بشري مطلوب' : 'اختر زوجاً من الطابور'}
        />
        <KpiCard
          label="درجة الزوج المفتوح" tone="purple" icon={<Scale className="w-4 h-4" />}
          value={pair ? <Num value={pair.score} /> : '—'}
          context="مجموع أوزان دليل الترشيح — لا الاسم"
        />
      </div>

      <Callout
        className="shrink-0"
        tone="blue"
        icon={<Info className="w-4 h-4" />}
        title="لا ترشيح بالاسم وحده أبداً"
        right={<RefTag>PRD-INV-8</RefTag>}
      >
        الدليل المقبول أربعة فقط: الرقم الوطني، رقم الجواز، تاريخ الميلاد مع الهاتف، أو قيمة معرّف
        مشترك — وقاعدة البيانات نفسها ترفض أي دليل غيرها. اختلاف كتابة الاسم يُعرض هنا للقراءة، لا
        كسبب: رجلان يحملان الاسم نفسه حرفياً وليسا الشخص نفسه، وأحد عشر زوجاً في السجل التاريخي
        دُمجت لأن أحدهم قرأ اسمين على شاشة.
      </Callout>

      <Card
        className="shrink-0"
        title="أزواج الترشيح للدمج"
        icon={<Combine className="w-3.5 h-3.5" />}
        refId="FR-EMP-5 / PRD-INV-9"
        bodyClass="p-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={totalRowCount} label="زوج مرشّح" />
            <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <DataTable
          cols={cols}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={selectPair}
          selectedKey={selectedId}
          rowTone={(r) => (r.status === 'merged' ? 'ok' : r.status === 'confirmed' ? 'warn' : undefined)}
          totals={queue.data?.totals}
          totalRowCount={totalRowCount}
          empty={queue.isPending ? 'جارٍ التحميل…' : 'لا يوجد تطابق في هذا الطابور'}
        />
      </Card>

      {pair && (
        <>
          <Card
            title="مقارنة السجلين"
            icon={<Split className="w-3.5 h-3.5" />}
            refId="PD-26"
            actions={
              <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                <span>السجل الباقي:</span>
                <Segmented
                  value={survivorId ?? pair.person_a_id}
                  onChange={(value) => setSurvivorId(value)}
                  options={[
                    { value: pair.person_a_id, label: personA ? `${personA.name_ar}${personA.master_job_number ? ` — ${personA.master_job_number}` : ''}` : 'الشخص الأول' },
                    { value: pair.person_b_id, label: personB ? `${personB.name_ar}${personB.master_job_number ? ` — ${personB.master_job_number}` : ''}` : 'الشخص الثاني' },
                  ]}
                />
              </div>
            }
          >
            <div className="border border-slate-200 rounded overflow-hidden">
              <div className="grid grid-cols-[150px_1fr_1fr] bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600">
                <div className="p-2">الحقل</div>
                <div className="p-2">الطرف الأول</div>
                <div className="p-2">الطرف الثاني</div>
              </div>
              {COMPARE_FIELDS.map((field) => {
                const left = personA ? field.read(personA) : undefined
                const right = personB ? field.read(personB) : undefined
                const same = left !== undefined && left !== null && left === right
                return (
                  <div
                    key={field.key}
                    className={cn(
                      'grid grid-cols-[150px_1fr_1fr] border-b border-slate-100 text-xs last:border-b-0',
                      same && 'bg-emerald-50/50',
                    )}
                  >
                    <div className="p-2 font-semibold text-slate-500 text-[11px] flex items-center gap-1">
                      {field.label}
                      {same && <Badge tone="emerald">متطابق</Badge>}
                    </div>
                    <div className="p-2"><CompareValue value={left} /></div>
                    <div className="p-2"><CompareValue value={right} /></div>
                  </div>
                )
              })}
            </div>
            <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
              الحقول الحسّاسة تصل محسومة من الخادم: القيمة المحجوبة تُعرض كما أُرسلت، والحقل المخفي
              لا يُذكر إطلاقاً — لا توجد أي طريقة في هذه الشاشة لكشف أيّهما (PD-26).
            </p>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Card title="معاينة ما سينتقل" icon={<ArrowLeftRight className="w-3.5 h-3.5" />} refId="§2.3">
              {preview.isPending && <div className="text-[11px] text-slate-400">جارٍ حساب المعاينة…</div>}
              {preview.isError && (
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر حساب المعاينة">
                  {messageOf(preview.error)}
                </Callout>
              )}
              {previewData && (
                <>
                  <p className="text-[10px] text-slate-500 mb-2">
                    تُحسب الأعداد على قاعدة البيانات، لكل جدول على حدة — وتُنقل إلى الملف الباقي بلا
                    فقدان صفّ واحد. الأصفار مذكورة لأن «لا شيء لينتقل» و«لم يُنظر في هذا الجدول»
                    جوابان مختلفان.
                  </p>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                    {previewData.movers.map((mover) => (
                      <div key={mover.entity} className="border border-slate-200 rounded p-2">
                        <div className="micro">{MERGE_ENTITY_AR[mover.entity] ?? '—'}</div>
                        <div className="text-lg font-bold"><Num value={mover.count} kind="int" /></div>
                      </div>
                    ))}
                  </div>
                  {previewData.conflicts.length > 0 && (
                    <Callout className="mt-2" tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="تعارضات يحسمها الدمج بالإغلاق لا بالحذف">
                      <div className="space-y-1">
                        {previewData.conflicts.map((conflict, index) => (
                          <div key={`${conflict.entity}-${index}`}>
                            <span className="font-bold">{MERGE_ENTITY_AR[conflict.entity] ?? '—'}</span>
                            {' — '}
                            <span>{conflict.reason}</span>
                          </div>
                        ))}
                      </div>
                    </Callout>
                  )}
                  {!previewIsForThisPair && (
                    <div className="text-[10px] text-amber-700 mt-2">تتغيّر المعاينة مع تغيّر السجل الباقي — يُعاد حسابها الآن.</div>
                  )}
                </>
              )}
            </Card>

            <Card title="تنفيذ الدمج" icon={<CheckCircle2 className="w-3.5 h-3.5" />} refId="PD-44 / §5.8">
              <div className="space-y-2.5">
                <Field
                  label="ملاحظة الدمج"
                  required
                  hint="تُحفظ في محضر التدقيق مع المستخدم والوقت — ثلاثة أحرف على الأقل بعد المسح."
                  error={note.trim() !== '' && !reasonGiven(note) ? 'الملاحظة مطلوبة — ثلاثة أحرف على الأقل بعد المسح.' : undefined}
                >
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="مثال: نفس الرقم الوطني وتاريخ الميلاد والهاتف — تأكيد يدوي."
                  />
                </Field>

                <Field label="رمز سبب الدمج" required hint="مفردات مغلقة — النصّ الحر لا يُعدّ عبر مئتي عملية دمج">
                  <Select value={reasonCodeId} onChange={(e) => setReasonCodeId(e.target.value)}>
                    <option value="">— اختر رمزاً —</option>
                    {(reasonCodes.data?.rows ?? []).map((r) => (
                      <option key={r.id} value={r.id}>{r.name_ar} — {r.code}</option>
                    ))}
                  </Select>
                </Field>

                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />}>
                  <Checkbox
                    checked={acknowledged}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                    label={<span>أؤكد أن هذا الإجراء <strong>نهائي ولا يمكن التراجع عنه</strong>.</span>}
                  />
                </Callout>

                {merge.isError && (
                  <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الدمج — لم يُنقل أي صفّ">
                    <div className="space-y-1">
                      <div>{messageOf(merge.error)}</div>
                      {typeof merge.error?.details?.constraint === 'string' && (
                        <div className="flex items-center gap-1.5">
                          <span>القيد الذي رفض العملية:</span>
                          <Code className="font-bold">{merge.error.details.constraint}</Code>
                        </div>
                      )}
                    </div>
                  </Callout>
                )}

                {alreadyMerged && (
                  <Callout tone="slate" title="مقفل — هذا الزوج مدموج بالفعل">
                    الدمج لا يُكرَّر ولا يُتراجع عنه؛ يبقى الصفّ في الطابور لأنه قرار يخصّ صاحبه.
                  </Callout>
                )}

                <div className="flex justify-end">
                  <Button
                    variant="danger"
                    disabled={!canExecute}
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={executeMerge}
                  >
                    {alreadyMerged ? 'تم الدمج' : 'تنفيذ الدمج نهائياً'}
                  </Button>
                </div>

                <div className="flex justify-end">
                  <Button
                    variant="secondary"
                    disabled={note.trim().length < 3 || dismissCandidate.isPending}
                    onClick={() => {
                      if (note.trim().length < 3) return
                      dismissCandidate.mutate({ candidateId: pair.id, reason: note.trim() })
                    }}
                  >
                    ليسا نفس الشخص
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
    </Page>
  )
}
