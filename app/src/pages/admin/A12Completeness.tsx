import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ShieldAlert, CircleSlash2, Shuffle, FileQuestion, ArrowDownUp, ExternalLink,
  CheckCircle2, PlayCircle, ListFilter,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import type { Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Name } from '../../ui/Name'
import { Badge, RefTag } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import {
  useAcknowledgeCompletenessWarnings,
  useCompleteness,
  useRuleSet,
  useRuleSets,
  useRuleTemplates,
} from '../../api/rules'
import { useMe } from '../../api/auth'
import type { CompletenessCode, CompletenessReport, CompletenessRow, CompletenessSeverity } from '../../api/rules'
import {
  useClientNames, useContractTypeNames, useDepartmentNames, useGradeNames, useJobTitleNames,
  useNationalityNames, usePersonNames, useSiteNames, useTagNames,
} from '../../api/name-resolvers'
import { KIND_LABEL_AR } from './rule-editor/vocab'

// ── vocabulary — the report's codes translated once, here ───────────────────

type Category = 'فجوة' | 'التباس' | 'افتراض ناقص' | 'انعكاس علاوة'

/**
 * The approved layout (PD-6) groups findings into four Arabic categories; the real
 * report carries twelve `CompletenessCode`s (spec §2.4). Every code the seeded
 * fixtures actually exercise in P0 (`gap`, `ambiguous`, `missing_default`,
 * `premium_below_basic`) keeps its original bucket; the rest — mostly phase 1+
 * checks that run vacuously in P0 — are grouped with the closest existing bucket
 * by meaning rather than growing the card grid.
 */
const CATEGORY_OF: Record<CompletenessCode, Category> = {
  gap: 'فجوة',
  ambiguous: 'التباس',
  missing_default: 'افتراض ناقص',
  missing_accrual_window: 'افتراض ناقص',
  missing_price_list_item: 'افتراض ناقص',
  missing_correction_policy: 'افتراض ناقص',
  missing_queue_sla: 'افتراض ناقص',
  missing_ot_authorization: 'افتراض ناقص',
  ss_allocation_not_unique: 'افتراض ناقص',
  leave_tiers_not_contiguous: 'افتراض ناقص',
  denominator_inversion: 'انعكاس علاوة',
  premium_below_basic: 'انعكاس علاوة',
}

type KpiTone = 'blue' | 'emerald' | 'red' | 'amber' | 'purple' | 'slate' | 'orange' | 'cyan'

const CATEGORIES: { key: Category; label: string; icon: typeof CircleSlash2; tone: KpiTone; hint: string }[] = [
  { key: 'فجوة', label: 'فجوات', icon: CircleSlash2, tone: 'red', hint: '|matches| = 0 — لا توجد قاعدة من هذا النوع لهذا القطاع' },
  { key: 'التباس', label: 'التباسات', icon: Shuffle, tone: 'orange', hint: 'قاعدتان فأكثر تتعادلان على نفس النطاق والأولوية — تعادل §4.2 نفسه وقت التشغيل' },
  { key: 'افتراض ناقص', label: 'افتراضات وإعدادات ناقصة', icon: FileQuestion, tone: 'amber', hint: 'معامل بلا قيمة وبلا افتراضي، أو إعداد لهذا النوع لم يكتمل بعد' },
  { key: 'انعكاس علاوة', label: 'انعكاس العلاوات', icon: ArrowDownUp, tone: 'purple', hint: 'سعر علاوة محسوب لا يتجاوز السعر الذي يُفترض أن يتجاوزه' },
]

const SEVERITY_LABEL_AR: Record<CompletenessSeverity, string> = { error: 'خطأ', warning: 'تحذير' }
const SEVERITY_TONE: Record<CompletenessSeverity, Tone> = { error: 'red', warning: 'amber' }

type CohortDisplay = CompletenessRow['cohort'] & {
  cohort_names?: { person_name_ar?: string | null }
}

type CohortNames = {
  clients: ReturnType<typeof useClientNames>
  departments: ReturnType<typeof useDepartmentNames>
  jobTitles: ReturnType<typeof useJobTitleNames>
  persons: ReturnType<typeof usePersonNames>
  sites: ReturnType<typeof useSiteNames>
  contractTypes: ReturnType<typeof useContractTypeNames>
  grades: ReturnType<typeof useGradeNames>
  nationalities: ReturnType<typeof useNationalityNames>
  tags: ReturnType<typeof useTagNames>
}

const ULID_VALUE = /^[0-9A-HJKMNP-TV-Z]{26}$/i

function cohortValue(value: string, names: ReadonlyMap<string, string>): string {
  return names.get(value) ?? (ULID_VALUE.test(value) ? 'غير معروف' : value)
}

/** The cohort vector a finding is about (spec §2.4) — every populated attribute, so a row can be told apart from ~10³ others. */
function cohortLabel(cohort: CompletenessRow['cohort'], names: CohortNames): React.ReactNode {
  const display = cohort as CohortDisplay
  const parts: React.ReactNode[] = []
  if (cohort.site) parts.push(<span key="site">الموقع: <Name byId={names.sites.byId} id={cohort.site} isPending={names.sites.isPending} /></span>)
  if (cohort.department) parts.push(<span key="department">القسم: <Name byId={names.departments.byId} id={cohort.department} isPending={names.departments.isPending} /></span>)
  if (cohort.client) parts.push(<span key="client">العميل: <Name byId={names.clients.byId} id={cohort.client} isPending={names.clients.isPending} /></span>)
  if (cohort.job_title) parts.push(<span key="job-title">المسمى: <Name byId={names.jobTitles.byId} id={cohort.job_title} isPending={names.jobTitles.isPending} /></span>)
  if (display.cohort_names?.person_name_ar) {
    parts.push(<span key="person">{display.cohort_names.person_name_ar}</span>)
  } else if (cohort.person_id) {
    parts.push(<span key="person">الموظف: <Name byId={names.persons.byId} id={cohort.person_id} isPending={names.persons.isPending} /></span>)
  }
  if (cohort.attendance_type) parts.push(<span key="attendance">نوع الدوام: {cohort.attendance_type}</span>)
  if (cohort.contract_type) parts.push(<span key="contract-type">نوع العقد: {cohortValue(cohort.contract_type, names.contractTypes.byId)}</span>)
  if (cohort.grade) parts.push(<span key="grade">الدرجة: {cohortValue(cohort.grade, names.grades.byId)}</span>)
  if (cohort.nationality) parts.push(<span key="nationality">الجنسية: {cohortValue(cohort.nationality, names.nationalities.byId)}</span>)
  if (cohort.tags && cohort.tags.length > 0) parts.push(<span key="tags">التاغات: {cohort.tags.map((tag) => cohortValue(tag, names.tags.byId)).join('،')}</span>)
  const rendered = parts.reduce<React.ReactNode[]>((all, part, index) => [...all, ...(index > 0 ? [' · '] : []), part], [])
  return rendered.length > 0 ? rendered : '—'
}

/** Styled like `Button` (primary), but an `<a>` via `Link` — a real link, not a
 *  button with an onClick (middle-click / open-in-new-tab must work), and never a
 *  `<button>` nested inside it. */
function FixLink({ to, children, 'data-testid': testId }: { to: string; children: React.ReactNode; 'data-testid'?: string }) {
  return (
    <Link
      data-testid={testId}
      to={to}
      className="inline-flex items-center justify-center gap-1.5 rounded border text-xs transition select-none px-3 py-1.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white border-transparent shadow-sm font-bold whitespace-nowrap"
    >
      <ExternalLink className="w-3 h-3" />
      {children}
    </Link>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams] = useSearchParams()
  // A-9 hands A-12 the version being checked via `?set=` (gate.md §3.4). Read
  // straight from the URL rather than waiting on the rule-set list to resolve it,
  // so the check can run the instant the page opens — not only once a second
  // network round trip has finished.
  const setParam = searchParams.get('set') ?? undefined

  // Rule-set choices are a bounded option source for this report; the report rows
  // themselves are returned as one bounded completeness result and are not paged.
  const ruleSetsQuery = useRuleSets({ page: 1, limit: 500 })
  const rows = useMemo(() => ruleSetsQuery.data?.rows ?? [], [ruleSetsQuery.data])
  const fallbackId = rows.find((r) => r.status === 'draft' || r.status === 'dry_run_ready')?.id
    ?? rows.find((r) => r.status === 'active')?.id
  const ruleSetId = setParam ?? fallbackId
  const draft = rows.find((r) => r.id === ruleSetId)
  const ruleSetQuery = useRuleSet(ruleSetId)
  const templatesQuery = useRuleTemplates()
  const templateCodeById = useMemo(
    () => new Map((templatesQuery.data?.rows ?? []).map((template) => [template.id, template.code] as const)),
    [templatesQuery.data],
  )
  const ruleLabelById = useMemo(
    () => new Map((ruleSetQuery.data?.rules ?? []).map((rule) => {
      const templateCode = templateCodeById.get(rule.templateId)
      return [rule.id, templateCode ? `${KIND_LABEL_AR[rule.kind]} · ${templateCode}` : KIND_LABEL_AR[rule.kind]] as const
    })),
    [ruleSetQuery.data, templateCodeById],
  )

  const [report, setReport] = useState<CompletenessReport>()
  // Reset the report the instant `ruleSetId` changes (a different `?set=`
  // navigated to in place) rather than in an effect — an effect would let one
  // extra render show the previous set's report mislabelled under the new one.
  const [reportForId, setReportForId] = useState(ruleSetId)
  if (ruleSetId !== reportForId) {
    setReportForId(ruleSetId)
    setReport(undefined)
  }

  const [onlyBlocking, setOnlyBlocking] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<Category | 'الكل'>('الكل')

  const runCheck = useCompleteness(ruleSetId)
  const acknowledge = useAcknowledgeCompletenessWarnings()
  // RE-007 (26 Sep QA run): «إقرار صريح» is activator-only (matrix.ts's
  // `rules.completeness_report.acknowledge` — super_admin/project_manager, never
  // the payroll_accountant who ran the check). The button used to be rendered
  // for every role and the resulting 403 failed completely silently.
  const meQuery = useMe()
  const canAcknowledge = meQuery.data?.permissions?.includes('rules.completeness_report.acknowledge') ?? false

  function handleAcknowledge(code: string) {
    if (!report) return
    // `acknowledge()` REPLACES the acknowledged set server-side (`checker.ts`), not
    // adds to it — send the union, never the single new code alone, or a second
    // acknowledgement silently un-signs the first.
    const warningKeys = Array.from(new Set([...report.acknowledgedWarnings, code]))
    acknowledge.mutate({ reportId: report.id, warningKeys }, { onSuccess: (data) => setReport(data) })
  }

  const allRows = useMemo(() => report?.rows ?? [], [report])
  const cohortRows = useMemo(() => allRows.map((row) => row.cohort), [allRows])
  const siteIds = useMemo(() => Array.from(new Set(cohortRows.map((cohort) => cohort.site).filter((id): id is string => Boolean(id)))), [cohortRows])
  const departmentIds = useMemo(() => Array.from(new Set(cohortRows.map((cohort) => cohort.department).filter((id): id is string => Boolean(id)))), [cohortRows])
  const clientIds = useMemo(() => Array.from(new Set(cohortRows.map((cohort) => cohort.client).filter((id): id is string => Boolean(id)))), [cohortRows])
  const jobTitleIds = useMemo(() => Array.from(new Set(cohortRows.map((cohort) => cohort.job_title).filter((id): id is string => Boolean(id)))), [cohortRows])
  const personIds = useMemo(() => Array.from(new Set(cohortRows.map((cohort) => cohort.person_id).filter((id): id is string => Boolean(id)))), [cohortRows])
  const contractTypeNames = useContractTypeNames()
  const gradeNames = useGradeNames()
  const nationalityNames = useNationalityNames()
  const tagNames = useTagNames()
  const clientNames = useClientNames(clientIds)
  const departmentNames = useDepartmentNames(departmentIds)
  const jobTitleNames = useJobTitleNames(jobTitleIds)
  const personNames = usePersonNames(personIds)
  const siteNames = useSiteNames(siteIds)
  const cohortNames: CohortNames = {
    clients: clientNames,
    departments: departmentNames,
    jobTitles: jobTitleNames,
    persons: personNames,
    sites: siteNames,
    contractTypes: contractTypeNames,
    grades: gradeNames,
    nationalities: nationalityNames,
    tags: tagNames,
  }
  const acked = new Set(report?.acknowledgedWarnings ?? [])
  const isBlocking = (r: CompletenessRow) => r.severity === 'error'
  const blockingCount = report?.errorCount ?? 0
  // RE-009: `warningCount` is a ROW count (one per affected cohort) and
  // `acknowledgedWarnings` is a set of distinct CODES (`checker.ts`'s
  // `acknowledge()`) — subtracting one from the other is the same row-vs-code
  // mismatch the activation gate had, and shows a nonzero "still needs
  // acknowledgement" count even once every code on the report has been. Count
  // unacknowledged CODES instead, the same quantity `activation.service.ts` now
  // gates on.
  const warningCodes = new Set(allRows.filter((r) => r.severity === 'warning').map((r) => r.code))
  const unacknowledgedWarnings = report
    ? [...warningCodes].filter((code) => !acked.has(code)).length
    : 0
  const blocked = blockingCount > 0

  const filteredRows = allRows.filter((r) => {
    if (categoryFilter !== 'الكل' && CATEGORY_OF[r.code] !== categoryFilter) return false
    if (onlyBlocking && !isBlocking(r)) return false
    return true
  })

  const cols: Col<CompletenessRow>[] = [
    { key: 'severity', header: 'الخطورة', render: (r) => <Badge tone={SEVERITY_TONE[r.severity]}>{SEVERITY_LABEL_AR[r.severity]}</Badge> },
    {
      key: 'cohort', header: 'الفئة المتأثرة', width: '24%',
      render: (r) => <span className="block text-[11px] leading-snug text-slate-700">{cohortLabel(r.cohort, cohortNames)}</span>,
    },
    { key: 'kind', header: 'النوع', render: (r) => r.kind ? <Badge tone="slate">{KIND_LABEL_AR[r.kind]}</Badge> : <span className="text-slate-300">—</span> },
    { key: 'code', header: 'الرمز', render: (r) => <RefTag>{r.code}</RefTag> },
    {
      key: 'rules', header: 'القواعد المتأثرة',
      render: (r) => r.rules.length > 0
        ? <span className="flex flex-wrap gap-1">{r.rules.map((id) => {
          const label = ruleLabelById.get(id)
          return label
            ? <RefTag key={id}>قاعدة {label}</RefTag>
            : <RefTag key={id}>قاعدة <Code>معرّف القاعدة: {id}</Code></RefTag>
        })}</span>
        : <span className="text-slate-300">—</span>,
    },
    {
      key: 'message', header: 'ما الناقص', width: '28%',
      render: (r) => <span className="text-[11px] leading-snug text-slate-600 block">{r.message_ar}</span>,
    },
    {
      key: 'actions', header: '', width: '190px',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          {r.severity === 'warning' && (
            acked.has(r.code)
              ? <Badge tone="emerald">مُقَرّ — غير حاجب</Badge>
              : canAcknowledge
                ? <Button data-testid={TESTIDS.a12.acknowledge} variant="secondary" onClick={() => handleAcknowledge(r.code)}>إقرار صريح</Button>
                : <Badge tone="slate">لا تملك صلاحية الإقرار</Badge>
          )}
          <FixLink data-testid={TESTIDS.a12.openEditor} to={r.fix_link}>افتح المحرّر</FixLink>
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<ShieldAlert className="w-4 h-4" />}
      actions={
        <Button
          data-testid={TESTIDS.a12.rerun}
          variant="primary"
          icon={<PlayCircle className="w-3.5 h-3.5" />}
          onClick={() => runCheck.mutate(undefined, { onSuccess: (data) => setReport(data) })}
          disabled={!ruleSetId || runCheck.isPending}
        >
          {runCheck.isPending ? 'جارٍ الفحص…' : 'تشغيل فحص الاكتمال'}
        </Button>
      }
      toolbar={
        <>
          <Control label="المسودة قيد الفحص">
            <span className="text-xs font-bold">
              {draft ? <>{draft.name} — <Code>v{draft.version}</Code></> : ruleSetQuery.data ? <>{ruleSetQuery.data.name} — <Code>v{ruleSetQuery.data.version}</Code></> : ruleSetId ? <span>مجموعة قواعد <Code>معرّف المجموعة: {ruleSetId}</Code></span> : '—'}
            </span>
          </Control>
          <Control label="التصنيف">
            <select data-testid={TESTIDS.a12.categoryFilter} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as Category | 'الكل')} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
              <option value="الكل">الكل</option>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </Control>
          <Toggle data-testid={TESTIDS.a12.onlyBlocking} checked={onlyBlocking} onChange={setOnlyBlocking} label="ما الذي يحجب التفعيل؟" />
          <span className="text-[11px] text-slate-500 flex items-center gap-1">
            <ListFilter className="w-3.5 h-3.5" />
            <Num value={filteredRows.length} kind="int" bold /> من <Num value={allRows.length} kind="int" /> بنداً
          </span>
        </>
      }
    >
      {ruleSetsQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل مجموعات القواعد">{ruleSetsQuery.error.messageAr || ruleSetsQuery.error.messageEn}</Callout>
      )}
      {runCheck.isError && (
        <Callout tone="red" title="تعذّر تشغيل فحص الاكتمال">{runCheck.error.messageAr || runCheck.error.messageEn}</Callout>
      )}
      {/*
        RE-007: the mutation call site (`handleAcknowledge` above) used to have no
        `onError`/error rendering at all — a 403 (or any other refusal) left the
        button exactly as it was, with no toast, no callout, nothing a user with
        no visibility into network traffic could read. Same pattern as
        `runCheck.isError`/`ruleSetsQuery.isError` right above it.
      */}
      {acknowledge.isError && (
        <Callout tone="red" icon={<ShieldAlert className="w-4 h-4" />} title="تعذّر إقرار التحذير">
          {acknowledge.error.messageAr || acknowledge.error.messageEn}
        </Callout>
      )}

      <Callout className="shrink-0" tone="slate" title="نطاق التقرير">
        تقرير الاكتمال محدود النطاق ويُعاد كاملاً من الخادم لهذه المسودة؛ لا توجد صفحات لهذا التقرير.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="بنود حاجبة للتفعيل"
          value={report ? <span><Num value={blockingCount} kind="int" tone="bad" bold /> / <Num value={allRows.length} kind="int" /></span> : '—'}
          icon={<ShieldAlert className="w-5 h-5" />}
          tone={report ? (blocked ? 'red' : 'emerald') : 'slate'}
          context={report ? (blocked ? 'التفعيل محجوب' : 'التفعيل غير محجوب من ناحية الاكتمال') : 'شغّل الفحص لعرض النتيجة'}
        />
        {CATEGORIES.map((c) => (
          <KpiCard
            key={c.key}
            label={c.label}
            value={<Num value={allRows.filter((r) => CATEGORY_OF[r.code] === c.key).length} kind="int" bold />}
            icon={<c.icon className="w-5 h-5" />}
            tone={c.tone}
            context={<span><Num value={allRows.filter((r) => CATEGORY_OF[r.code] === c.key && isBlocking(r)).length} kind="int" /> حاجب</span>}
          />
        ))}
      </div>

      {report && (
        <Callout
          className="shrink-0"
          tone={blocked ? 'red' : 'emerald'}
          icon={blocked ? <ShieldAlert className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          title={
            blocked
              ? <span>التفعيل محجوب — <Num value={blockingCount} kind="int" bold /> خطأ يمنع اعتماد هذه المسودة</span>
              : 'لا شيء يمنع تفعيل هذه المسودة من ناحية الاكتمال'
          }
          right={<RefTag>§2.4</RefTag>}
        >
          فحص الاكتمال يعمل عند تفعيل أي إصدار قواعد ويثبت أن لكل حالة قاعدة واحدة بالضبط من كل نوع — يرفض الفجوات والالتباسات معاً قبل تشغيل الرواتب لا بعده.
          {unacknowledgedWarnings > 0 && <> بالإضافة إلى <Num value={unacknowledgedWarnings} kind="int" bold /> تحذير بحاجة لإقرار صريح قبل التفعيل.</>}
        </Callout>
      )}

      {!report && (
        <Callout className="shrink-0" tone="slate" title="لم يُشغَّل فحص الاكتمال بعد">
          اضغط «تشغيل فحص الاكتمال» أعلاه لتقييم كل الأنواع المسجَّلة مقابل مجموعة القواعد المحدَّدة.
        </Callout>
      )}

      {report && CATEGORIES.map((c) => {
        const rowsOfCategory = filteredRows.filter((r) => CATEGORY_OF[r.code] === c.key)
        if (categoryFilter !== 'الكل' && categoryFilter !== c.key) return null
        return (
          <Card
            key={c.key}
            title={<span className="flex items-center gap-1.5"><c.icon className="w-3.5 h-3.5" />{c.label}</span>}
            refId="§2.4"
            actions={<Badge tone={c.tone} mono>{rowsOfCategory.length}</Badge>}
            footer={<span className="text-[10px] text-slate-500">{c.hint}</span>}
            dense
          >
            <DataTable rowTestId={TESTIDS.a12.row}
              cols={cols}
              rows={rowsOfCategory}
              rowKey={(r, i) => `${r.code}-${i}-${r.rules.join(',')}`}
              rowTone={(r) => isBlocking(r) ? 'danger' : 'warn'}
              empty="لا بنود ضمن هذا التصنيف بعد الفلترة الحالية"
              footer
              countLabel="بند"
            />
          </Card>
        )
      })}
    </Page>
  )
}
