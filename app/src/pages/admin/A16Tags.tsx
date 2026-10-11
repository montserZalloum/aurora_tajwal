import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Tag as TagIcon, Plus, Users2, Info, ListChecks, AlertTriangle, CalendarClock, UserMinus } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Name } from '../../ui/Name'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { TagMembershipModal } from '../../ui/TagMembershipModal'
import type { ScreenDef } from '../../nav/screens'
import { fmtDate } from '../../lib/format'
import { todayIso } from '../../lib/iso-date'
import { useCreateTag, useSetTagSystemKind, useTagMembers, useTags } from '../../api/tags'
import type { TagAppliesTo, TagMembershipRow, TagRow } from '../../api/tags'
import { usePage } from '../../api/query-plumbing'
import { useDepartmentNames, usePersonNames } from '../../api/name-resolvers'

/**
 * A-16 — the tag catalogue and its dated membership, wired to `kernel/rules/tag.controller.ts`
 * (spec §4, §1.2). Every hook this screen uses (`../../api/tags`) survives being
 * rendered with no `<QueryClientProvider>`, same as `../../api/rules` — see that
 * module's header for why (`render.test.tsx` mounts all 81 screens bare).
 *
 * Two rules from the brief drive the shape below:
 *   - `applies_to` is a closed set of four — person, contract, department, record —
 *     and `contract` is first-class (third meeting §5.4): a person with two
 *     concurrent contracts can be tagged differently on each. Attendance type is
 *     never offered here; it is a mandatory contract column, not a tag.
 *   - Membership is DATED (spec §1.2): the member list is always read "as of" a
 *     date, and the control that picks it is on screen so the date being answered
 *     is never a guess.
 */

const APPLIES_LABEL: Record<TagAppliesTo, string> = {
  person: 'موظف', contract: 'عقد', department: 'قسم', record: 'سجل',
}
const APPLIES_TONE: Record<TagAppliesTo, Tone> = {
  person: 'blue', contract: 'purple', department: 'amber', record: 'slate',
}
const APPLIES_OPTIONS: TagAppliesTo[] = ['person', 'contract', 'department', 'record']

function subjectKindLabel(kind: string): string {
  return APPLIES_LABEL[kind as TagAppliesTo] ?? '—'
}

type TagSystemKind = TagRow['system_kind']
const SYSTEM_KIND_LABEL: Record<Exclude<TagSystemKind, null>, string> = {
  ready_medical: 'جاهزية طبية', ready_safety: 'جاهزية السلامة', ready_equipment: 'جاهزية المعدات',
}
type AddTagForm = { name: string; appliesTo: TagAppliesTo; description: string; systemKind: TagSystemKind }
const emptyAddTag = (): AddTagForm => ({ name: '', appliesTo: 'person', description: '', systemKind: null })

type MembershipModal = { mode: 'add' } | { mode: 'end'; member: TagMembershipRow } | null

export default function Screen({ screen }: { screen: ScreenDef }) {
  const tagsPage = usePage('tags')
  const membersPage = usePage('members')
  const tagsQuery = useTags({ page: tagsPage.page, limit: tagsPage.limit })
  const tags = useMemo(() => tagsQuery.data?.rows ?? [], [tagsQuery.data])

  const [selectedId, setSelectedId] = useState<string>()
  const effectiveId = selectedId ?? tags[0]?.id
  const selectedTag: TagRow | undefined = tags.find((t) => t.id === effectiveId)

  const [asOf, setAsOf] = useState(() => todayIso())
  const membersQuery = useTagMembers(effectiveId, asOf, { page: membersPage.page, limit: membersPage.limit })
  const members = useMemo(() => membersQuery.data?.rows ?? [], [membersQuery.data])
  const personIds = useMemo(
    () => Array.from(new Set(members.filter((member) => member.subject_kind === 'person').map((member) => member.subject_ref))),
    [members],
  )
  const departmentIds = useMemo(
    () => Array.from(new Set(members.filter((member) => member.subject_kind === 'department').map((member) => member.subject_ref))),
    [members],
  )
  const personNames = usePersonNames(personIds)
  const departmentNames = useDepartmentNames(departmentIds)

  const createTag = useCreateTag()
  const setSystemKind = useSetTagSystemKind(selectedTag?.id)

  const [addTagOpen, setAddTagOpen] = useState(false)
  const [addTagForm, setAddTagForm] = useState<AddTagForm>(emptyAddTag())

  const [membershipModal, setMembershipModal] = useState<MembershipModal>(null)
  const [subjectRef, setSubjectRef] = useState('')

  const contractTagCount = tagsQuery.data?.totals.contract_tag_count ?? 0
  const personTagCount = tagsQuery.data?.totals.person_tag_count ?? 0

  function openAddTag() {
    setAddTagForm(emptyAddTag())
    setAddTagOpen(true)
  }

  function submitAddTag() {
    if (!addTagForm.name.trim()) return
    createTag.mutate(
      {
        name_ar: addTagForm.name.trim(),
        applies_to: [addTagForm.appliesTo],
        description: addTagForm.description.trim() || undefined,
        system_kind: addTagForm.appliesTo === 'contract' ? addTagForm.systemKind : null,
      },
      { onSuccess: () => setAddTagOpen(false) },
    )
  }

  function openAddMembership() {
    setSubjectRef('')
    setMembershipModal({ mode: 'add' })
  }

  function openEndMembership(member: TagMembershipRow) {
    setMembershipModal({ mode: 'end', member })
  }

  function memberSubjectLabel(member: TagMembershipRow): React.ReactNode {
    switch (member.subject_kind) {
      case 'person':
        return <Name byId={personNames.byId} id={member.subject_ref} isPending={personNames.isPending} />
      case 'department':
        return <Name byId={departmentNames.byId} id={member.subject_ref} isPending={departmentNames.isPending} />
      case 'contract':
        return <span>عقد <Code className="text-[9px] text-slate-400">معرّف العقد: {member.subject_ref}</Code></span>
      case 'record':
        return <span>سجل <Code className="text-[9px] text-slate-400">معرّف السجل: {member.subject_ref}</Code></span>
      default:
        return '—'
    }
  }

  const catalogCols: Col<TagRow>[] = [
    { key: 'name', header: 'التاغ', render: (t) => <span className="font-bold text-slate-800">{t.name_ar}</span> },
    {
      key: 'applies', header: 'ينطبق على', align: 'center',
      render: (t) => (
        <span className="flex items-center gap-1 flex-wrap justify-center">
          {t.applies_to.map((a) => <Badge key={a} tone={APPLIES_TONE[a]}>{APPLIES_LABEL[a]}</Badge>)}
        </span>
      ),
    },
    { key: 'description', header: 'الوصف', render: (t) => <span className="text-[11px] text-slate-600">{t.description || <span className="text-slate-300">—</span>}</span> },
  ]

  const memberCols: Col<TagMembershipRow>[] = [
    { key: 'subject', header: 'المرجع', sticky: true, width: '150px', render: (m) => <span className="font-bold">{memberSubjectLabel(m)}</span> },
    { key: 'kind', header: 'النوع', align: 'center', render: (m) => <Badge tone="slate">{subjectKindLabel(m.subject_kind)}</Badge> },
    { key: 'from', header: 'من تاريخ', render: (m) => <Code>{fmtDate(m.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (m) => m.valid_to ? <Code>{fmtDate(m.valid_to)}</Code> : <Badge tone="emerald">مستمر</Badge> },
    { key: 'reason', header: 'السبب', render: (m) => <span className="text-[11px] text-slate-600">{m.reason || <span className="text-slate-300">—</span>}</span> },
    {
      key: 'action', header: '', align: 'center', width: '70px',
      render: (m) => !m.valid_to ? (
        <Button variant="ghost" icon={<UserMinus className="w-3.5 h-3.5" />} onClick={() => openEndMembership(m)}>إنهاء</Button>
      ) : null,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<TagIcon className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          <Button data-testid={TESTIDS.a16.addTag} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAddTag}>تاغ جديد</Button>
        </div>
      }
    >
      {tagsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يتم تحميل كتالوج التاغات">
          {tagsQuery.error.messageAr || tagsQuery.error.messageEn}
        </Callout>
      )}
      {createTag.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُقبل التاغ">
          {createTag.error.messageAr || createTag.error.messageEn}
        </Callout>
      )}
      {setSystemKind.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يتم تحديث الجاهزية">
          {setSystemKind.error.messageAr || setSystemKind.error.messageEn}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="عدد التاغات" value={<Num kind="int" bold value={tagsQuery.data?.total_row_count ?? 0} />} icon={<TagIcon className="w-4 h-4" />} tone="blue" context="مفردات الطبقة 1 المنشورة" />
        <KpiCard label="تنطبق على عقد" value={<Num kind="int" bold value={contractTagCount} />} icon={<Users2 className="w-4 h-4" />} tone="purple" context="third meeting §5.4 — عقدان لشخص واحد يُوسمان بشكل مستقل" />
        <KpiCard label="تنطبق على موظف" value={<Num kind="int" bold value={personTagCount} />} icon={<Users2 className="w-4 h-4" />} tone="emerald" context={<span>من أصل <Num kind="int" value={tagsQuery.data?.total_row_count ?? 0} /></span>} />
        <KpiCard
          label="التاغ المحدد"
          value={selectedTag ? selectedTag.name_ar : '—'}
          icon={<ListChecks className="w-4 h-4" />}
          tone="amber"
          context={selectedTag ? <span><Num kind="int" value={membersQuery.data?.total_row_count ?? 0} /> عضو كما في <Code>{fmtDate(asOf)}</Code></span> : 'لا يوجد تاغ محدد'}
        />
      </div>

      <Callout className="shrink-0" tone="blue" title="التاغات هي مفردات الاستهداف — الطبقة 1 من محرك القواعد" icon={<Info className="w-3.5 h-3.5" />} right={<Badge tone="blue" mono>§4.1</Badge>}>
        كل قاعدة في محرك القواعد (A-10) تستهدف مجموعة سجلات عبر شروط AND/OR فوق مجموعة صفات مغلقة —
        <b> site, department, contract_type, attendance_type, job_title, grade, nationality, tag, date_range</b> —
        والتاغ هو الصفة الوحيدة القابلة للتوسعة يدوياً. العضوية في تاغ مؤرَّخة دائماً: القائمة أدناه تعرض من يملك التاغ
        <b> كما في تاريخ محدد</b>، لا اليوم فقط — نفس التاغ يمكن أن يعطي إجابة مختلفة لشهر أُقفل من قبل.
      </Callout>

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <Card
          title="كتالوج التاغات"
          icon={<TagIcon className="w-3.5 h-3.5" />}
          refId="§4.1"
          className="col-span-2"
          dense
        >
          {selectedTag?.applies_to.includes('contract') && (
            <Field label="نوع الجاهزية" hint="اختياري — يضيف هذه الجاهزية إلى العقد عند التجهيز">
              <Select
                data-testid={TESTIDS.a16.systemKind}
                aria-label="نوع الجاهزية"
                value={selectedTag.system_kind ?? ''}
                disabled={setSystemKind.isPending}
                onChange={(event) => setSystemKind.mutate((event.target.value || null) as TagSystemKind)}
              >
                <option value="">بدون جاهزية</option>
                {Object.entries(SYSTEM_KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
          )}
          <DataTable
            cols={catalogCols}
            rows={tags}
            rowKey={(t) => t.id}
            rowTestId={TESTIDS.a16.row}
            selectedKey={effectiveId}
            onRowClick={(t) => { setSelectedId(t.id); membersPage.resetPage() }}
            totals={tagsQuery.data?.totals}
            totalRowCount={tagsQuery.data?.total_row_count}
            countLabel="تاغ"
            empty={tagsQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد تاغات بعد'}
            className="max-h-[560px]"
          />
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-2.5 py-2">
            <RowCount n={tagsQuery.data?.total_row_count ?? 0} label="تاغ" />
            <Pager page={tagsPage.page} limit={tagsPage.limit} totalRowCount={tagsQuery.data?.total_row_count ?? 0} onPage={tagsPage.setPage} />
          </div>
        </Card>

        <Card
          title={selectedTag ? `العضوية — ${selectedTag.name_ar}` : 'العضوية'}
          icon={<Users2 className="w-3.5 h-3.5" />}
          refId="§1.2"
          className="col-span-3"
          dense
          actions={
            <div className="flex items-center gap-2">
              <Field label="كما في تاريخ" className="mb-0">
                <Input aria-label="كما في تاريخ" type="date" value={asOf} onChange={(e) => { setAsOf(e.target.value); membersPage.resetPage() }} className="w-36" />
              </Field>
              <Button variant="secondary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAddMembership} disabled={!selectedTag}>إضافة عضوية</Button>
            </div>
          }
          footer={
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <CalendarClock className="w-3 h-3" />
                العرض كما في <Code>{fmtDate(asOf)}</Code> — تغيير التاريخ يعيد سؤال الخادم عن تلك اللحظة تحديداً
              </span>
              <span className="flex items-center gap-2">
                <RowCount n={membersQuery.data?.total_row_count ?? 0} label="عضو" />
                <Pager
                  page={membersPage.page}
                  limit={membersPage.limit}
                  totalRowCount={membersQuery.data?.total_row_count ?? 0}
                  onPage={membersPage.setPage}
                />
              </span>
            </div>
          }
        >
          {membersQuery.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يتم تحميل العضوية">
              {membersQuery.error.messageAr || membersQuery.error.messageEn}
            </Callout>
          )}
          <DataTable
            cols={memberCols}
            rows={members}
            rowKey={(m) => m.id}
            totalRowCount={membersQuery.data?.total_row_count}
            countLabel="عضو"
            empty={membersQuery.isPending ? 'جارٍ التحميل…' : 'لا يوجد أعضاء لهذا التاغ في هذا التاريخ'}
            className="max-h-[560px]"
          />
        </Card>
      </div>

      <Modal
        data-testid={TESTIDS.a16.createDialog}
        open={addTagOpen} onClose={() => setAddTagOpen(false)} title="تاغ جديد" icon={<Plus className="w-4 h-4" />} refId="§4.1"
        footer={<>
          <Button variant="secondary" onClick={() => setAddTagOpen(false)}>إلغاء</Button>
          <Button data-testid={TESTIDS.a16.save} variant="primary" onClick={submitAddTag} disabled={!addTagForm.name.trim() || createTag.isPending}>
            {createTag.isPending ? 'جارٍ الإنشاء…' : 'إنشاء التاغ'}
          </Button>
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم التاغ" required className="col-span-2">
            <Input data-testid={TESTIDS.a16.name} aria-label="اسم التاغ" value={addTagForm.name} onChange={(e) => setAddTagForm({ ...addTagForm, name: e.target.value })} placeholder="مثال: معتمد للسفر" />
          </Field>
          <Field label="ينطبق على" required hint="مجموعة مغلقة — نوع الدوام ليس تاغاً أبداً (third meeting §5.4)">
            <Select data-testid={TESTIDS.a16.appliesTo} aria-label="ينطبق على" value={addTagForm.appliesTo} onChange={(e) => setAddTagForm({ ...addTagForm, appliesTo: e.target.value as TagAppliesTo })}>
              {APPLIES_OPTIONS.map((a) => <option key={a} value={a}>{APPLIES_LABEL[a]}</option>)}
            </Select>
          </Field>
          <Field label="نوع الجاهزية" hint="اختياري — متاح للتاغات التي تنطبق على العقود">
            <Select
              data-testid={TESTIDS.a16.createSystemKind}
              aria-label="نوع الجاهزية عند الإنشاء"
              value={addTagForm.appliesTo === 'contract' ? addTagForm.systemKind ?? '' : ''}
              disabled={addTagForm.appliesTo !== 'contract'}
              onChange={(e) => setAddTagForm({ ...addTagForm, systemKind: (e.target.value || null) as TagSystemKind })}
            >
              <option value="">بدون جاهزية</option>
              {Object.entries(SYSTEM_KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="وصف (اختياري)" className="col-span-2" hint="يظهر في الكتالوج ويوضّح دور التاغ للمستخدمين الآخرين">
            <Textarea data-testid={TESTIDS.a16.description} value={addTagForm.description} onChange={(e) => setAddTagForm({ ...addTagForm, description: e.target.value })} placeholder="ما الذي يستهدفه هذا التاغ، وأين يُستخدم في محرك القواعد؟" />
          </Field>
        </div>
      </Modal>

      {membershipModal && (
        <TagMembershipModal
          data-testid={TESTIDS.a16.membershipDialog}
          validFromTestId={TESTIDS.a16.membershipFrom}
          reasonTestId={TESTIDS.a16.membershipReason}
          saveTestId={TESTIDS.a16.saveMembership}
          action={membershipModal.mode === 'add'
            ? {
                mode: 'add',
                tagId: selectedTag?.id,
                subject: subjectRef.trim() ? { kind: selectedTag?.applies_to[0] ?? 'person', ref: subjectRef } : null,
                defaultFrom: asOf,
              }
            : { mode: 'end', tagId: selectedTag?.id, memberId: membershipModal.member.id }}
          title={membershipModal.mode === 'end'
            ? <span>إنهاء عضوية — {memberSubjectLabel(membershipModal.member)}</span>
            : `إضافة عضوية — ${selectedTag?.name_ar ?? ''}`}
          onClose={() => setMembershipModal(null)}
        >
          {membershipModal.mode === 'add' && selectedTag && (
            <>
              <Callout tone="slate" title={`النوع يتبع التاغ: ${APPLIES_LABEL[selectedTag.applies_to[0] ?? 'person']}`}>
                هذا التاغ ينطبق على «{APPLIES_LABEL[selectedTag.applies_to[0] ?? 'person']}» — العضوية الجديدة تُسجَّل بهذا النوع تلقائياً.
              </Callout>
              <Field label="المرجع" required hint="رقم العقد أو الرقم الوظيفي بحسب نوع التاغ — لا يوجد منتقٍ بعد قبل المرحلة 1">
                <Input data-testid={TESTIDS.a16.membershipRef} aria-label="المرجع" value={subjectRef} onChange={(e) => setSubjectRef(e.target.value)} placeholder="مثال: EC-3310" />
              </Field>
            </>
          )}
        </TagMembershipModal>
      )}
    </Page>
  )
}
