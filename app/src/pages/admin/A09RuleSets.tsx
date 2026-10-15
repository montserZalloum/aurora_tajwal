import { useEffect, useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  GitBranch, GitFork, History, PlayCircle, CheckCircle2, AlertTriangle, ShieldCheck,
  Plus, Pencil, Minus, ChevronLeft, Banknote, TestTube, Trash2, GitPullRequestArrow,
} from 'lucide-react'
import { conditionsOf } from '@tajwal/contracts'
import type { Condition, Targeting, TargetingSubject } from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import type { Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Name } from '../../ui/Name'
import { Badge, RefTag } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { Field, Input, Textarea, Stat } from '../../ui/Field'
import { ScopeChain } from '../../ui/Trace'
import { MonthPicker } from '../../ui/MonthPicker'
import type { ScreenDef } from '../../nav/screens'
import { SITES } from '@tajwal/seed-data'
import { fmtDate, MONTHS_AR } from '../../lib/format'
import { businessToday, currentPeriod } from '../../lib/business-date'
import {
  useActivate, useActivationPreview, useDryRun, useDryRunJob, useDryRunReport, useForkRuleSet, useRebaseRuleSet, useRetireRuleSet,
  useRuleSet, useRuleSetDiff, useRuleSets, useRuleTemplates, RULE_SET_STATUS_AR,
} from '../../api/rules'
import type {
  DryRunKindOutcome, DryRunRow, RuleRow, RuleSetDetail, RuleSetDiff, RuleSetListRow, RuleSetStatus,
} from '../../api/rules'
import { usePage } from '../../api/query-plumbing'
import { useMe } from '../../api/auth'
import { useDepartmentNames, usePersonNames, useSiteNames, useUserNames } from '../../api/name-resolvers'
import { KIND_LABEL_AR as RULE_KIND_LABEL_AR } from './rule-editor/vocab'

// ── vocabulary — the API's status/attribute strings translated once, here ───

const STATUS_TONE: Record<RuleSetStatus, Tone> = {
  draft: 'slate',
  dry_run_ready: 'amber',
  active: 'emerald',
  superseded: 'slate',
  retired: 'slate',
}

const RULE_SET_KIND_LABEL_AR: Record<'system' | 'site_profile', string> = {
  system: 'نظام',
  site_profile: 'بروفايل موقع',
}

const OP_LABEL: Record<Condition['op'], string> = {
  eq: '=', in: 'ضمن', not_in: 'ليس ضمن', between: 'بين', has: 'يملك', lacks: 'لا يملك',
}

function valueLabel(value: Condition['value']): string {
  if (Array.isArray(value)) return value.join('، ')
  if (typeof value === 'object' && value !== null && 'from' in value) {
    const range = value as { from: string; to: string | null }
    return `${range.from} → ${range.to ?? '∞'}`
  }
  return String(value)
}

/** Every leaf condition in a targeting tree, as a short `attr op value` chip label. */
function conditionLabels(targeting: Targeting): string[] {
  return conditionsOf(targeting).map((c) => `${c.attr} ${OP_LABEL[c.op]} ${valueLabel(c.value)}`)
}

function siteTone(id: string | undefined): Tone {
  return (SITES.find((s) => s.id === id)?.tone ?? 'slate') as Tone
}

/** A decimal-string sign check (never `Number()` — INV-5) used only to pick a row tint. */
function isNegativeAmount(v: string): boolean {
  return v.trimStart().startsWith('-')
}

/** Dry-run lines have no stored row id, so identify them by their rule subject. */
function dryRunRowKey(row: DryRunRow): string {
  const subject = row.subject
  return JSON.stringify([
    subject.legal_entity ?? null,
    subject.date ?? null,
    subject.person_id ?? null,
    subject.client ?? null,
    subject.commercial_contract ?? null,
    subject.site ?? null,
    subject.department ?? null,
    subject.contract_type ?? null,
    subject.attendance_type ?? null,
    subject.job_title ?? null,
    subject.grade ?? null,
    subject.nationality ?? null,
    subject.fingerprint_exempt ?? null,
    [...(subject.tags ?? [])].sort(),
  ])
}

type RuleSetDisplay = {
  createdByDisplayName?: string | null
  activatedByDisplayName?: string | null
}

type DryRunSubjectDisplay = Partial<TargetingSubject> & {
  person_name_ar?: string | null
  site_name_ar?: string | null
  department_name_ar?: string | null
}

function ruleKindLabel(kind: string): string {
  return RULE_KIND_LABEL_AR[kind as keyof typeof RULE_KIND_LABEL_AR] ?? '—'
}

/**
 * RE-008/PD-568 — one line of Arabic describing a `DryRunKindOutcome`'s own `outcome`
 * object (`kind-preview.ts`'s own per-kind shapes). This is deliberately a plain-text
 * summary and not a typed renderer: the outcome shapes differ by kind FAMILY (money vs.
 * classification vs. queue vs. billing), and a screen-level text line is what makes
 * every one of the 26 kinds show something concrete without a bespoke component per kind.
 */
function kindOutcomeText(o: DryRunKindOutcome): string {
  if (o.status === 'not_previewable') return `تعذّرت المعاينة: ${o.reason ?? 'سبب غير محدد'}`
  const out = o.outcome ?? {}
  if (!o.changed) return String(out.note ?? 'لا تغيير')
  if (typeof out.total_delta === 'string') {
    return `صافي التغيير ${out.total_delta} عن ${out.evaluated_contracts ?? 0} عقد`
  }
  if (typeof out.changed_records === 'number') {
    return `${out.changed_records} سجل تغيّر — ${String(out.note ?? '')}`
  }
  if (typeof out.matched_subjects === 'number') {
    return `${out.matched_subjects} موضوع خاضع لقاعدة تغيّرت — ${String(out.note ?? '')}`
  }
  if (typeof out.open_queue_items_affected === 'number') {
    return `${out.open_queue_items_affected} عنصر طابور مفتوح خاضع لقاعدة تغيّرت` +
      (typeof out.blocks_close_items === 'number' && out.blocks_close_items > 0
        ? ` (منها ${out.blocks_close_items} يمنع الإقفال)`
        : '')
  }
  if (typeof out.affected_subjects === 'number') {
    return `${out.affected_subjects} موضوع متأثر — ${String(out.note ?? '')}`
  }
  return String(out.note ?? 'قاعدة هذا النوع تغيّرت')
}

/** Classification freshness (30 Sep 2026): report the durable background scopes. */
function reprocessingSummary(r: NonNullable<RuleSetDetail['reprocessing']>): React.ReactNode {
  const queuedAnything = r.departmentMonthsQueued > 0 || r.contractMonthsQueued > 0
  return (
    <>
      {queuedAnything ? (
        <>
          جُدول تحديث التصنيف تلقائياً لـ <Num value={r.departmentMonthsQueued} kind="int" bold /> شهر قسم و{' '}
          <Num value={r.contractMonthsQueued} kind="int" bold /> شهر عقد
        </>
      ) : (
        'لم يُجدول تحديث لأي شهر بهذا التفعيل'
      )}
      {r.proposedPeriodsSkipped > 0 && (
        <>؛ تُرك <Num value={r.proposedPeriodsSkipped} kind="int" bold /> شهر مقترح دون تغيير</>
      )}
      {r.closedPeriodsSkipped > 0 && (
        <>؛ تُرك <Num value={r.closedPeriodsSkipped} kind="int" bold /> شهر مقفل دون تغيير</>
      )}
      .
    </>
  )
}

/**
 * E2E-R02-006 — a `yyyy-MM` month in the clerk's words (month name + year), for the
 * activation dialog's «سيُعاد احتساب…» line. Never the raw `2026-05`, and the year in
 * Arabic-Indic digits as the sentence around it is Arabic.
 */
const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩']
function monthLabelAr(yearMonth: string): string {
  const [year = '', month = ''] = yearMonth.split('-')
  const name = MONTHS_AR[Number(month) - 1]
  const yearAr = year.replace(/[0-9]/g, (digit) => ARABIC_INDIC_DIGITS[Number(digit)]!)
  return name ? `${name} ${yearAr}` : yearMonth
}


function DiffValue({ v }: { v: unknown }) {
  if (v === undefined || v === null) return <span className="text-slate-300 text-[11px]">—</span>
  if (typeof v === 'string') return <Num value={v} />
  if (typeof v === 'number') return <Num value={v} kind="num" />
  if (typeof v === 'boolean') return <Badge tone={v ? 'emerald' : 'slate'}>{v ? 'نعم' : 'لا'}</Badge>
  return <span className="text-[11px] num">{JSON.stringify(v)}</span>
}

type DiffEntryType = 'added' | 'removed' | 'changed'

function DiffTypeIcon({ type }: { type: DiffEntryType }) {
  const cls = type === 'added' ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
    : type === 'removed' ? 'bg-red-50 text-red-600 border-red-200'
    : 'bg-blue-50 text-blue-600 border-blue-200'
  return (
    <span className={`shrink-0 w-6 h-6 rounded flex items-center justify-center border ${cls}`}>
      {type === 'added' ? <Plus className="w-3.5 h-3.5" /> : type === 'removed' ? <Minus className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
    </span>
  )
}

type DiffEntry =
  | { type: 'added' | 'removed'; rule: RuleRow }
  | { type: 'changed'; change: RuleSetDiff['changed'][number] }

function diffEntriesOf(diff: RuleSetDiff | undefined): DiffEntry[] {
  if (!diff) return []
  return [
    ...diff.added.map((rule): DiffEntry => ({ type: 'added', rule })),
    ...diff.removed.map((rule): DiffEntry => ({ type: 'removed', rule })),
    ...diff.changed.map((change): DiffEntry => ({ type: 'changed', change })),
  ]
}

/**
 * The per-rule diff list, extracted so RE-013's "الفرق عن النسخة النشطة الآن" can
 * render the exact same shape as the original "الفرق عن السابق" tab without a
 * second, drifting copy of this markup.
 */
function DiffEntryList({
  entries,
  ruleKindLabel,
  templateLabel,
}: {
  entries: DiffEntry[]
  ruleKindLabel: (kind: string) => React.ReactNode
  templateLabel: (id: string) => React.ReactNode
}) {
  return (
    <div className="space-y-2">
      {entries.map((entry, i) => (
        <div key={i} className="flex items-start gap-2 p-2 border border-slate-200 rounded">
          <DiffTypeIcon type={entry.type} />
          <div className="min-w-0 flex-1">
            {entry.type === 'changed' ? (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-800">قاعدة معدَّلة</span>
                  <RefTag>معرّف القاعدة: {entry.change.ruleId}</RefTag>
                </div>
                <div className="mt-1 space-y-1">
                  {entry.change.parameters.map((p) => (
                    <div key={p.name} className="flex items-center gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1 w-fit">
                      <RefTag>{p.name}</RefTag>
                      <DiffValue v={p.before} />
                      <ChevronLeft className="w-3 h-3 text-slate-300" />
                      <DiffValue v={p.after} />
                    </div>
                  ))}
                  {entry.change.priority && (
                    <div className="flex items-center gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1 w-fit">
                      <RefTag>priority</RefTag>
                      <DiffValue v={entry.change.priority.before} />
                      <ChevronLeft className="w-3 h-3 text-slate-300" />
                      <DiffValue v={entry.change.priority.after} />
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-800">{ruleKindLabel(entry.rule.kind)}</span>
                  <RefTag>{templateLabel(entry.rule.templateId)}</RefTag>
                </div>
                <div className="mt-1"><ScopeChain chain={conditionLabels(entry.rule.targeting)} /></div>
                {entry.rule.notes && <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{entry.rule.notes}</p>}
              </>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

// ── screen ────────────────────────────────────────────────────────────────

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const ruleSetsQuery = useRuleSets({ page, limit })
  const rows = useMemo(() => ruleSetsQuery.data?.rows ?? [], [ruleSetsQuery.data])

  const [selectedId, setSelectedId] = useState<string>()
  const effectiveId = selectedId ?? rows[0]?.id

  const detailQuery = useRuleSet(effectiveId)
  const detail = detailQuery.data
  // Declared here (ahead of the diff/rebase hooks below that read it) rather than
  // further down beside the other derived values — RE-013's second diff query
  // needs it as an argument. Shares the KPI card's own limitation: `rows` is the
  // current PAGE of the list, not every rule set, so this can miss the active row
  // on a page it does not appear on; the server-side 409 stays exact regardless.
  const activeRow = rows.find((r) => r.status === 'active')
  const templatesQuery = useRuleTemplates()
  const templates = templatesQuery.data?.rows ?? []

  const [tab, setTab] = useState<'diff' | 'dryrun'>('diff')
  const diffQuery = useRuleSetDiff(detail?.forkedFromId ?? undefined, detail?.id)
  // RE-013: the diff above compares a draft against its own IMMEDIATE parent —
  // exactly the reference point the QA run found misleading for a stale draft
  // («الفرق عن السابق» showed 3 dead rules and said nothing about every real
  // change the currently active set carries that this draft would discard). This
  // second diff compares against whatever IS active right now; A-9 shows it
  // ADDITIONALLY, not instead, and only when the draft is actually stale.
  //
  // RE-013 follow-up (coordinator, 26 Sep 2026): reads `detail.staleAgainst` — a
  // server-computed field (`GET /rule-sets/{id}`, `computeStaleAgainst()`) — not
  // `activeRow` off the current PAGE of `GET /rule-sets`, which could miss the
  // active row entirely and either show or hide this section wrongly.
  const currentDiffQuery = useRuleSetDiff(detail?.staleAgainst?.activeId, detail?.id)
  const [dryRunJob, setDryRunJob] = useState<{ ruleSetId: string; jobId: string } | null>(null)
  const dryRunJobQuery = useDryRunJob(dryRunJob?.ruleSetId, dryRunJob?.jobId)
  const jobForCurrentSet = dryRunJob?.ruleSetId === effectiveId
  const currentJob = jobForCurrentSet ? dryRunJobQuery.data : undefined
  const reportId = jobForCurrentSet
    ? currentJob?.status === 'complete' ? currentJob.report_id ?? undefined : undefined
    : detail?.dryRunReportId ?? undefined
  const dryRunQuery = useDryRunReport(reportId)

  // RE-008/PD-568 — the headline must never read as a bare 0 for a reason other than
  // "genuinely nothing changed". `summary` carries the real preview's own numbers
  // (net_payroll_delta, period_before_effective, not_previewable) alongside the legacy
  // `totals.delta`/`total_row_count` every earlier spec already pins.
  const dryRunSummary = dryRunQuery.data?.summary
  const dryRunPeriodBeforeEffective = dryRunSummary?.period_before_effective === true
  const dryRunNotPreviewable = Array.isArray(dryRunSummary?.not_previewable)
    ? (dryRunSummary!.not_previewable as Array<{ kind: string; reason?: string }>)
    : []
  const dryRunNetDelta =
    typeof dryRunSummary?.net_payroll_delta === 'string'
      ? dryRunSummary.net_payroll_delta
      : dryRunQuery.data?.totals.delta

  const fork = useForkRuleSet()
  const activate = useActivate(effectiveId)
  const retire = useRetireRuleSet()
  const rebase = useRebaseRuleSet()

  // `rules.dry_run.run` (matrix.ts): super_admin/project_manager/hr/payroll_accountant
  // only — the same line that keeps site_manager off `rules.rule_set.activate`. A-9
  // gates no other action on a permission today, so this follows the app-wide
  // pattern (`useMe().permissions.includes(...)`, e.g. A02Sites's `canCreateSite`)
  // rather than inventing a local one.
  const meQuery = useMe()
  // Review finding (item 7): the original RE-004 fix wrote `data?.permissions.includes(...)`
  // — the `?.` guards `data` but not `permissions` itself, so any `GET /auth/me`
  // response shaped without that key (a 200 with an unexpected body, a mocked
  // fixture that forgets the field) throws mid-render and blanks the whole
  // screen. The extra `?.` costs nothing and A12/A10's own new gates use it.
  const canRunDryRun = meQuery.data?.permissions?.includes('rules.dry_run.run') ?? false
  // RE-005/RE-013: retiring a draft and rebasing a stale one are both authoring
  // acts (matrix.ts's `RULE_AUTHORING_PERMISSIONS`) — the same holders as «تفريع».
  const canRetire = meQuery.data?.permissions?.includes('rules.rule_set.retire') ?? false
  const canRebase = meQuery.data?.permissions?.includes('rules.rule_set.rebase') ?? false
  // R2-004 (rules-engine QA run 02): «تفريع» had no permission gate at all — visible
  // and enabled for a role the matrix denies (super_admin/project_manager), whose
  // click then correctly 403s server-side. Same holders as retire/rebase.
  const canFork = meQuery.data?.permissions?.includes('rules.rule_set.fork') ?? false
  // R2-004's related gap: «تفعيل» was shown/enabled purely off the draft's own
  // readiness (status/dry-run/completeness/staleness), never off this permission —
  // a denied author viewing a ready, non-stale draft would see it enabled.
  const canActivateRuleSet = meQuery.data?.permissions?.includes('rules.rule_set.activate') ?? false
  const dryRun = useDryRun(effectiveId)
  const dryRunBusy = dryRun.isPending || (jobForCurrentSet && !dryRunJobQuery.isError && currentJob?.status !== 'complete' && currentJob?.status !== 'failed')
  const [dryRunPeriod, setDryRunPeriod] = useState(currentPeriod)
  const [dryRunEffectiveFrom, setDryRunEffectiveFrom] = useState(() => businessToday())

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [reason, setReason] = useState('')
  // E2E-R02-006 — the day the activated rules take effect. Defaults to the business
  // today, the only value activation had before the ruling; a past date backdates the
  // activation into an open month and needs a reason and a preview.
  const [effectiveFrom, setEffectiveFrom] = useState(() => businessToday())
  const [businessTodayISO] = useState(() => businessToday())
  const isPastEffectiveFrom = effectiveFrom !== '' && effectiveFrom < businessTodayISO
  const activationPreview = useActivationPreview(
    effectiveId,
    isPastEffectiveFrom ? effectiveFrom : undefined,
  )
  const previewRefused = isPastEffectiveFrom && activationPreview.data?.allowed === false
  // PD-563 (UX-003): the full activation response, not only its id — `reprocessing`
  // (present ONLY on activate()'s own response, never on a plain GET) is what the
  // success callout below reports with real numbers.
  const [justActivated, setJustActivated] = useState<RuleSetDetail>()
  const [retireConfirmOpen, setRetireConfirmOpen] = useState(false)

  useEffect(() => {
    if (!justActivated) return
    const t = window.setTimeout(() => setJustActivated(undefined), 5000)
    return () => window.clearTimeout(t)
  }, [justActivated])

  const pendingCount = ruleSetsQuery.data?.totals.pending_count ?? 0
  const userIds = useMemo(
    () => Array.from(new Set([
      ...rows.flatMap((row) => [row.created_by, row.activated_by].filter((id): id is string => Boolean(id))),
      ...(detail ? [detail.createdBy, detail.activatedBy].filter((id): id is string => Boolean(id)) : []),
    ])),
    [rows, detail],
  )
  const userNames = useUserNames(userIds)
  const dryRunRows = useMemo(() => dryRunQuery.data?.rows ?? [], [dryRunQuery.data])
  const personIds = useMemo(
    () => Array.from(new Set(dryRunRows.map((row) => row.subject.person_id).filter((id): id is string => Boolean(id)))),
    [dryRunRows],
  )
  const siteIds = useMemo(
    () => Array.from(new Set(dryRunRows.map((row) => row.subject.site).filter((id): id is string => Boolean(id)))),
    [dryRunRows],
  )
  const departmentIds = useMemo(
    () => Array.from(new Set(dryRunRows.map((row) => row.subject.department).filter((id): id is string => Boolean(id)))),
    [dryRunRows],
  )
  const personNames = usePersonNames(personIds)
  const siteNames = useSiteNames(siteIds)
  const departmentNames = useDepartmentNames(departmentIds)

  function templateLabel(id: string) {
    const template = templates.find((row) => row.id === id)
    return template
      ? <span>{template.code} · <Code>v{template.templateVersion}</Code></span>
      : <span>— <Code>معرّف القالب: {id}</Code></span>
  }

  function userLabel(id: string | null | undefined, projected?: string | null) {
    return id ? (projected ?? <Name byId={userNames.byId} id={id} isPending={userNames.isPending} />) : '—'
  }

  const canActivate = detail && (detail.status === 'draft' || detail.status === 'dry_run_ready')

  // RE-013 (26 Sep QA run): a draft's `forkedFromId` may no longer be the CURRENT
  // active system set — a newer draft may have activated ahead of it since the
  // fork. The server refuses activation of a stale draft with `RuleSetStale`
  // (409); this is the client-side warning shown BEFORE the click, so an author
  // never discovers it only from a rejected request.
  //
  // RE-013 follow-up (coordinator, 26 Sep 2026): reads the server-computed
  // `detail.staleAgainst` (`GET /rule-sets/{id}`) rather than deriving staleness
  // from `activeRow` off the current PAGE of `GET /rule-sets` — that page could
  // simply not contain the active row, which would silently hide (or, on a
  // differently-sorted page, wrongly show) this warning. `staleAgainst` is
  // computed by the SAME function (`computeStaleAgainst()`) the 409 guardrail
  // calls, so this warning and the server's refusal can never disagree.
  const isStale = Boolean(detail && canActivate && detail.staleAgainst)
  // Whether the ATTACHED report's `version_hash` still matches `detail.versionHash`
  // is knowable from fields already on hand (no new backend field needed) and is
  // shown as a note in the dry-run tab below — but it is deliberately NOT folded into
  // `missingDryRun`/`activateDisabled`: a09.spec.tsx's 409 case (`'shows the API's
  // Arabic message when the server refuses with 409'`) is written against a report
  // that WAS current when this page's own GET /rule-sets/{id} answered and went stale
  // only after — the client's copy of `versionHash` is exactly as out of date as the
  // report is, so a same-render comparison of the two cannot detect that gap; it can
  // only ever catch a mismatch the mocked fixture manufactures directly. The 409 the
  // server sends when activation is attempted anyway is the real backstop, and it is
  // already surfaced (`activate.isError` below).
  const missingDryRun = !detail?.dryRunReportId
  const missingCompleteness = !detail?.completenessReportId
  const activateDisabled = !detail || missingDryRun || missingCompleteness || isStale
  const activateReasonId = 'a9-activate-blocked-reason'
  const activateBlockedText = isStale
    ? `مبنية على إصدار قديم (${detail?.staleAgainst ? `الإصدار النشط الآن هو v${detail.staleAgainst.activeVersion}` : 'ظهر إصدار أحدث'}) — أعد البناء على الإصدار الحالي أو فرّع مسودة جديدة قبل التفعيل`
    : missingDryRun
      ? 'يتطلب تشغيل جاف كامل مرتبط بهذه النسخة قبل التفعيل — لا يوجد تقرير مرفق بعد'
      : missingCompleteness
        ? 'يتطلب تقرير اكتمال بلا أخطاء قبل التفعيل — لم يُشغَّل فحص الاكتمال على هذه النسخة بعد'
        : ''
  // Same fields, shown rather than enforced (see the note above): a report attached
  // to a hash that no longer matches the set's current one is likely stale, so the
  // dry-run tab flags it — but this can lag exactly like the paragraph above says, so
  // it is a hint next to the report, never a reason to disable «تفعيل».
  const dryRunStale = Boolean(
    detail?.dryRunReportId && detail.versionHash && dryRunQuery.data
      && dryRunQuery.data.version_hash !== detail.versionHash,
  )

  function openActivate() {
    setReason('')
    setEffectiveFrom(dryRunEffectiveFrom)
    setConfirmOpen(true)
  }

  function runDryRun() {
    if (!effectiveId || dryRunBusy) return
    const ruleSetId = effectiveId
    dryRun.mutate({ period: dryRunPeriod, effective_from: dryRunEffectiveFrom }, { onSuccess: (accepted) => {
      setDryRunJob({ ruleSetId, jobId: accepted.job_id })
      setTab('dryrun')
    } })
  }

  function confirmActivate() {
    if (!effectiveId || !reason.trim() || previewRefused) return
    activate.mutate(
      { reason: reason.trim(), effective_from: effectiveFrom },
      {
        onSuccess: (activated) => {
          setConfirmOpen(false)
          setReason('')
          setEffectiveFrom(businessToday())
          setJustActivated(activated)
        },
      },
    )
  }

  const versionCols: Col<RuleSetListRow>[] = [
    { key: 'version', header: 'الإصدار', width: '64px', render: (r) => <Code className="font-bold">v{r.version}</Code> },
    { key: 'name', header: 'الاسم', render: (r) => <span className="font-semibold">{r.name}</span> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]} dot={r.status === 'active'}>{RULE_SET_STATUS_AR[r.status]}</Badge> },
    {
      key: 'range', header: 'مدى السريان', render: (r) => (
        <span className="flex items-center gap-1 text-[10px]">
          {r.effective_from ? (
            <>
              <Code>{fmtDate(r.effective_from)}</Code>
              <ChevronLeft className="w-3 h-3 text-slate-300" />
              {r.effective_to ? <Code>{fmtDate(r.effective_to)}</Code> : <span className="text-emerald-600 font-semibold">مستمر</span>}
            </>
          ) : (
            <span className="text-slate-300">—</span>
          )}
        </span>
      ),
    },
    { key: 'kind', header: 'النوع', render: (r) => <Badge tone={r.kind === 'system' ? 'blue' : 'purple'}>{RULE_SET_KIND_LABEL_AR[r.kind]}</Badge> },
    {
      key: 'author',
      header: 'المؤلف',
      render: (r) => {
        const display = r as RuleSetListRow & RuleSetDisplay
        return userLabel(r.created_by, display.createdByDisplayName)
      },
    },
    {
      key: 'activatedBy',
      header: 'فعّله',
      render: (r) => {
        const display = r as RuleSetListRow & RuleSetDisplay
        return r.activated_by ? userLabel(r.activated_by, display.activatedByDisplayName) : <span className="text-slate-300">—</span>
      },
    },
  ]

  const dryRunCols: Col<DryRunRow>[] = [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      render: (r) => {
        const subject = r.subject as DryRunSubjectDisplay
        return subject.person_name_ar
          ? <span className="font-bold">{subject.person_name_ar}</span>
          : <Name byId={personNames.byId} id={subject.person_id} isPending={personNames.isPending} className="font-bold" />
      },
    },
    {
      key: 'site', header: 'الموقع',
      render: (r) => {
        const subject = r.subject as DryRunSubjectDisplay
        return subject.site
          ? <Badge tone={siteTone(subject.site)}><Name byId={siteNames.byId} id={subject.site} isPending={siteNames.isPending} /></Badge>
          : <span className="text-slate-300">—</span>
      },
    },
    {
      key: 'dept', header: 'القسم / نوع الدوام',
      render: (r) => {
        const subject = r.subject as DryRunSubjectDisplay
        return (
          <span className="text-[10px] text-slate-500">
            {subject.department && <Name byId={departmentNames.byId} id={subject.department} isPending={departmentNames.isPending} />}
            {subject.department && subject.attendance_type && ' · '}
            {subject.attendance_type ?? (!subject.department ? '—' : '')}
          </span>
        )
      },
    },
    { key: 'before', header: 'قبل', numeric: true, render: (r) => <Num value={r.before} kind="money" /> },
    { key: 'after', header: 'بعد', numeric: true, render: (r) => <Num value={r.after} kind="money" bold /> },
    { key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="money" tone="auto" bold /> },
  ]

  const diffEntries = diffEntriesOf(diffQuery.data)

  return (
    <Page
      screen={screen}
      icon={<GitBranch className="w-4 h-4" />}
      actions={
        canFork && (
          <Button
            data-testid={TESTIDS.a9.fork}
            variant="secondary"
            icon={<GitFork className="w-3.5 h-3.5" />}
            disabled={!effectiveId || fork.isPending}
            onClick={() => effectiveId && fork.mutate(effectiveId)}
          >
            {fork.isPending ? 'جارٍ التفريع…' : 'تفريع'}
          </Button>
        )
      }
    >
      {ruleSetsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل قائمة الإصدارات">
          {ruleSetsQuery.error.messageAr || ruleSetsQuery.error.messageEn}
        </Callout>
      )}

      {fork.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر التفريع">
          {fork.error.messageAr || fork.error.messageEn}
        </Callout>
      )}

      {dryRun.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر التشغيل الجاف">
          {dryRun.error.messageAr || dryRun.error.messageEn}
        </Callout>
      )}

      {justActivated && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title="تم التفعيل بنجاح">
          <p>أُرشف الإصدار النشط السابق تلقائياً. القواعد الجديدة سارية اعتباراً من {justActivated.effectiveFrom ? fmtDate(justActivated.effectiveFrom) : 'اليوم'}.</p>
          {/* PD-563/UX-003: what activation ITSELF just reprocessed automatically — never
              undefined on a real activate() response, but guarded since `justActivated`'s
              type is the general RuleSetDetail shape. */}
          {justActivated.reprocessing && (
            <p className="mt-1">{reprocessingSummary(justActivated.reprocessing)}</p>
          )}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="الإصدار النشط" value={activeRow ? <Code className="text-2xl">v{activeRow.version}</Code> : '—'} icon={<CheckCircle2 className="w-5 h-5" />} tone="emerald" context={activeRow?.effective_from ? `ساري من ${fmtDate(activeRow.effective_from)}` : 'لا يوجد إصدار نشط'} />
        <KpiCard label="مسودات قيد المراجعة" value={<Num value={pendingCount} kind="int" bold />} icon={<Pencil className="w-5 h-5" />} tone="amber" context={pendingCount > 0 ? 'يتطلب تشغيل جاف قبل التفعيل' : 'لا توجد مسوّدة معلّقة'} />
        <KpiCard
          label="صافي تغيير آخر تشغيل جاف مرفق"
          value={
            !dryRunQuery.data
              ? '—'
              : dryRunPeriodBeforeEffective
                ? <span className="text-sm font-bold text-slate-600">لا أثر — الفترة قبل تاريخ السريان</span>
                : dryRunNotPreviewable.length > 0
                  ? <span className="text-sm font-bold text-amber-700">تعذّرت معاينة {dryRunNotPreviewable.length} نوع</span>
                  : dryRunNetDelta
                    ? <Num value={dryRunNetDelta} kind="money" bold />
                    : '—'
          }
          icon={<Banknote className="w-5 h-5" />}
          tone={dryRunPeriodBeforeEffective || dryRunNotPreviewable.length > 0 ? 'amber' : 'blue'}
          context={
            dryRunPeriodBeforeEffective
              ? String(dryRunSummary?.period_before_effective_message ?? '')
              : dryRunQuery.data
                ? <span>عن <Num value={dryRunQuery.data.total_row_count} kind="int" /> موظفاً — {dryRunQuery.data.period}</span>
                : 'لا يوجد تقرير محمَّل'
          }
        />
        <KpiCard label="عدد الإصدارات" value={<Num value={ruleSetsQuery.data?.total_row_count ?? 0} kind="int" bold />} icon={<History className="w-5 h-5" />} tone="slate" context="لكل مجموعات القواعد" />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="الضمانتان 2 و3 — نسخ لا يُحرَّر، وتشغيل جاف قبل أي تفعيل" right={<RefTag>§4.4 G2–G3</RefTag>}>
        كل تعديل على القواعد يُفرّع مسوّدة جديدة عن الإصدار النشط (PRD-INV-15) — لا تحرير في مكانه أبداً. ولا يمكن تفعيل مسوّدة قبل إرفاق تقرير تشغيل جاف وتقرير اكتمال بلا أخطاء لنفس النسخة — هذا ما يمنع تعديل قاعدة من أن يعيد تسعير كشف رواتب بصمت.
      </Callout>

      <Card
        data-testid={TESTIDS.a9.versionList}
        className="shrink-0"
        title={<span className="flex items-center gap-1.5"><History className="w-3.5 h-3.5" />قائمة الإصدارات</span>}
        actions={<Badge tone="slate" mono>{ruleSetsQuery.data?.total_row_count ?? 0}</Badge>}
        footer={
          <div className="flex items-center justify-between gap-2">
            <RowCount n={ruleSetsQuery.data?.total_row_count ?? 0} label="إصدار" />
            <Pager
              data-testid={TESTIDS.a9.pager}
              page={page}
              limit={limit}
              totalRowCount={ruleSetsQuery.data?.total_row_count ?? 0}
              onPage={setPage}
            />
          </div>
        }
        dense
      >
        <DataTable rowTestId={TESTIDS.a9.row}
          cols={versionCols}
          rows={rows}
          rowKey={(r) => r.id}
          selectedKey={effectiveId}
          onRowClick={(r) => setSelectedId(r.id)}
          rowTone={(r) => r.status === 'active' ? 'ok' : r.status === 'draft' || r.status === 'dry_run_ready' ? 'warn' : undefined}
          totals={ruleSetsQuery.data?.totals}
          totalRowCount={ruleSetsQuery.data?.total_row_count}
          empty={ruleSetsQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد مجموعات قواعد بعد'}
          footer
          countLabel="إصدار"
        />
      </Card>

      {effectiveId && (
        <Card
          className="shrink-0"
          title={<span className="flex items-center gap-1.5"><GitBranch className="w-3.5 h-3.5" />{detail ? <>الإصدار <Code>v{detail.version}</Code> — {RULE_SET_STATUS_AR[detail.status]}</> : 'جارٍ تحميل الإصدار…'}</span>}
          refId="§4.4 G2–G3"
          actions={
            canActivate ? (
              <div className="flex items-center gap-2">
                {canRunDryRun && (
                  <span className="flex items-center gap-1.5">
                    <MonthPicker
                      data-testid={TESTIDS.a9.dryRunPeriod}
                      value={dryRunPeriod}
                      onChange={(period) => {
                        setDryRunPeriod(period)
                        setDryRunEffectiveFrom(`${period}-01`)
                      }}
                      disabled={dryRunBusy}
                    />
                    <Field label="تاريخ السريان للمعاينة">
                      <Input
                        data-testid={TESTIDS.a9.dryRunEffectiveFrom}
                        type="date"
                        value={dryRunEffectiveFrom}
                        onChange={(event) => setDryRunEffectiveFrom(event.target.value)}
                        disabled={dryRunBusy}
                      />
                    </Field>
                    <Button
                      data-testid={TESTIDS.a9.dryRun}
                      variant="secondary"
                      icon={<TestTube className="w-3.5 h-3.5" />}
                      onClick={runDryRun}
                      disabled={dryRunBusy}
                    >
                      {dryRunBusy ? 'جارٍ التشغيل الجاف…' : 'تشغيل جاف'}
                    </Button>
                  </span>
                )}
                {isStale && canRebase && (
                  <Button
                    data-testid={TESTIDS.a9.rebase}
                    variant="secondary"
                    icon={<GitPullRequestArrow className="w-3.5 h-3.5" />}
                    onClick={() => detail && rebase.mutate(detail.id, { onSuccess: (result) => setSelectedId(result.ruleSetId) })}
                    disabled={rebase.isPending}
                  >
                    {rebase.isPending ? 'جارٍ إعادة البناء…' : 'إعادة البناء على الإصدار الحالي'}
                  </Button>
                )}
                {canActivateRuleSet && (
                  <>
                    <Button
                      data-testid={TESTIDS.a9.activate}
                      variant="primary"
                      icon={<PlayCircle className="w-3.5 h-3.5" />}
                      onClick={openActivate}
                      disabled={activateDisabled}
                      aria-describedby={activateDisabled ? activateReasonId : undefined}
                    >
                      تفعيل
                    </Button>
                    {activateDisabled && (
                      <span id={activateReasonId} className="text-[10px] text-amber-700 max-w-xs">{activateBlockedText}</span>
                    )}
                  </>
                )}
                {canRetire && (
                  <Button
                    data-testid={TESTIDS.a9.retire}
                    variant="ghost"
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => setRetireConfirmOpen(true)}
                  >
                    حذف المسودة
                  </Button>
                )}
              </div>
            ) : detail?.status === 'active' ? (
              <Badge tone="emerald" dot>نشط الآن</Badge>
            ) : detail ? (
              <Badge tone="slate">{RULE_SET_STATUS_AR[detail.status]} — للاطلاع فقط</Badge>
            ) : null
          }
        >
          {detail && (
            <>
              {isStale && (
                <Callout
                  tone="amber"
                  icon={<AlertTriangle className="w-4 h-4" />}
                  title="مبنية على إصدار قديم"
                  right={<RefTag>RE-013</RefTag>}
                >
                  هذه المسودة مُفرَّعة عن نسخة سبق تجاوزها —
                  {' '}<b>{detail.staleAgainst ? `الإصدار النشط الآن هو v${detail.staleAgainst.activeVersion}` : 'ظهر إصدار نشط أحدث'}</b>.
                  تفعيلها الآن سيتجاهل كل تعديل جرى منذ التفريع بصمت. استخدم «إعادة البناء على الإصدار الحالي» لتكرار
                  تعديلاتك الخاصة فوق الإصدار الحالي، أو فرّع مسودة جديدة وأعد التعديل يدوياً.
                </Callout>
              )}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3 pb-3 border-b border-slate-100">
                <Stat label="ساري من" value={detail.effectiveFrom ? <Code>{fmtDate(detail.effectiveFrom)}</Code> : <span className="text-slate-400">— لم يُفعَّل بعد</span>} />
                <Stat
                  label="المؤلف"
                  value={userLabel(detail.createdBy, (detail as typeof detail & RuleSetDisplay).createdByDisplayName)}
                />
                <Stat
                  label="فعّله"
                  value={detail.activatedBy
                    ? userLabel(detail.activatedBy, (detail as typeof detail & RuleSetDisplay).activatedByDisplayName)
                    : '— لم يُفعَّل بعد'}
                />
                <Stat
                  label="مُفرَّع عن"
                  value={detail.forkedFromId
                    ? rows.find((row) => row.id === detail.forkedFromId)
                      ? <span>{rows.find((row) => row.id === detail.forkedFromId)?.name} <Code>v{rows.find((row) => row.id === detail.forkedFromId)?.version}</Code></span>
                      : <span>مجموعة قواعد سابقة <Code>معرّف المجموعة: {detail.forkedFromId}</Code></span>
                    : '— إصدار تأسيسي'}
                />
              </div>

              <Tabs
                data-testid={TESTIDS.a9.versionTabs}
                tabs={[
                  { id: 'diff', label: <span>الفرق عن السابق (<span className="num">{diffEntries.length}</span>)</span> },
                  { id: 'dryrun', label: 'التشغيل الجاف' },
                ]}
                active={tab}
                onChange={(id) => setTab(id as 'diff' | 'dryrun')}
                className="mb-3 -mx-3 px-3"
              />

              {tab === 'diff' && (
                !detail.forkedFromId ? (
                  <Callout tone="slate" title="لا يوجد إصدار سابق للمقارنة">هذا هو الإصدار التأسيسي لمجموعة القواعد.</Callout>
                ) : diffQuery.isPending ? (
                  <Callout tone="slate" title="جارٍ تحميل الفرق…">—</Callout>
                ) : diffQuery.isError ? (
                  <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الفرق">{diffQuery.error.messageAr || diffQuery.error.messageEn}</Callout>
                ) : diffEntries.length === 0 ? (
                  <Callout tone="slate" title="لا فرق بين هذا الإصدار وسابقه">لم تتغيّر أي قاعدة بعد التفريع.</Callout>
                ) : (
                  <DiffEntryList entries={diffEntries} ruleKindLabel={ruleKindLabel} templateLabel={templateLabel} />
                )
              )}

              {/*
                RE-013: shown ADDITIONALLY to the diff above, only when the
                draft is actually stale (`detail.staleAgainst`, server-computed —
                see the `currentDiffQuery` note above) — an author reading only
                «الفرق عن السابق» on a stale draft cannot see what activation
                would really discard, because that tab compares against the
                immediate parent, not against what is live now.
              */}
              {tab === 'diff' && detail.staleAgainst && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                  <div className="flex items-center gap-1.5 mb-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span className="text-xs font-bold text-amber-800">
                      الفرق عن النسخة النشطة الآن (v{detail.staleAgainst.activeVersion}) — ما تفقده هذه المسودة فعلاً عند التفعيل
                    </span>
                  </div>
                  {currentDiffQuery.isPending ? (
                    <Callout tone="slate" title="جارٍ تحميل الفرق عن النسخة النشطة…">—</Callout>
                  ) : currentDiffQuery.isError ? (
                    <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الفرق عن النسخة النشطة">
                      {currentDiffQuery.error.messageAr || currentDiffQuery.error.messageEn}
                    </Callout>
                  ) : (
                    <DiffEntryList
                      entries={diffEntriesOf(currentDiffQuery.data)}
                      ruleKindLabel={ruleKindLabel}
                      templateLabel={templateLabel}
                    />
                  )}
                </div>
              )}

              {tab === 'dryrun' && (
                jobForCurrentSet && dryRunJobQuery.isError ? (
                  <Callout tone="red" title="تعذّر متابعة التشغيل الجاف">
                    {dryRunJobQuery.error.messageAr || 'تعذّر تحميل حالة التشغيل الجاف. حاول مرة أخرى.'}
                  </Callout>
                ) : jobForCurrentSet && currentJob?.status === 'failed' ? (
                  <Callout tone="red" title="تعذّر التشغيل الجاف">
                    {typeof currentJob.error?.message_ar === 'string' ? currentJob.error.message_ar : 'تعذّر إكمال التشغيل الجاف. حاول مرة أخرى.'}
                  </Callout>
                ) : jobForCurrentSet && currentJob?.status !== 'complete' ? (
                  <div data-testid={TESTIDS.a9.dryRunProgress} role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                    {currentJob?.status === 'running' ? 'جارٍ حساب تقرير التشغيل الجاف…' : 'في انتظار بدء التشغيل الجاف…'}
                  </div>
                ) : !reportId ? (
                  <Callout tone="slate" title="لا يوجد تقرير تشغيل جاف مرفق بهذه النسخة">
                    {canRunDryRun
                      ? 'استخدم زر «تشغيل جاف» أعلى البطاقة لعرض فرق المبلغ لكل موظف قبل التفعيل.'
                      : 'شغّل تشغيلاً جافاً لعرض فرق المبلغ لكل موظف قبل التفعيل.'}
                  </Callout>
                ) : dryRunQuery.isPending ? (
                  <Callout tone="slate" title="جارٍ تحميل تقرير التشغيل الجاف…">—</Callout>
                ) : dryRunQuery.isError ? (
                  <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل تقرير التشغيل الجاف">{dryRunQuery.error.messageAr || dryRunQuery.error.messageEn || 'تعذّر التحقق من تقرير التشغيل الجاف.'}</Callout>
                ) : dryRunQuery.data ? (
                  <div className="space-y-3">
                    {dryRunStale && (
                      <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="هذا التقرير يعود لنسخة سابقة من القواعد">
                        عُدِّلت القواعد بعد هذا التشغيل الجاف — الفروق أدناه لا تعكس النسخة الحالية. شغّل تشغيلاً جافاً جديداً قبل التفعيل.
                      </Callout>
                    )}
                    <div className="flex items-center justify-between flex-wrap gap-3 text-[11px]">
                      <span className="flex items-center gap-3">
                        <Stat label="الفترة" value={<Code>{dryRunQuery.data.period}</Code>} />
                        <RowCount n={dryRunQuery.data.total_row_count} label="موظف متأثر" />
                        {typeof dryRunQuery.data.summary?.evaluated_contracts === 'number' && (
                          <>
                            <Stat label="عقود مُقيَّمة" value={<Num value={dryRunQuery.data.summary.evaluated_contracts as number} kind="int" />} />
                            <Stat label="عقود متأثرة" value={<Num value={dryRunQuery.data.summary.affected_contracts as number} kind="int" />} />
                            <Stat label="عقود غير متأثرة" value={<Num value={dryRunQuery.data.summary.unaffected_contracts as number} kind="int" />} />
                          </>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-slate-500">صافي التغيير الإجمالي</span>
                        <Num value={dryRunNetDelta ?? dryRunQuery.data.totals.delta ?? '0.0000'} kind="money" bold />
                      </span>
                    </div>

                    {/* RE-008/PD-568 — the period-before-effective-date case: NOT a "0 changed". */}
                    {dryRunPeriodBeforeEffective && (
                      <Callout tone="slate" icon={<AlertTriangle className="w-4 h-4" />} title="لا أثر لهذا التغيير على هذه الفترة">
                        {String(dryRunSummary?.period_before_effective_message ?? '')}
                      </Callout>
                    )}

                    {/* RE-008/PD-568 — what a REAL activation right now would automatically
                        reprocess (PD-563's own shape, computed here inside a rolled-back
                        transaction rather than merely promised). */}
                    {(() => {
                      const reprocessing = dryRunQuery.data?.summary?.reprocessing as
                        | { recordsRepaid?: number; recordsReclassified?: number; openPeriodsAffected?: number; proposedPeriodsSkipped?: number; closedPeriodsSkipped?: number }
                        | undefined
                      if (!reprocessing) return null
                      return (
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
                          <span>سيُعاد حساب <b>{reprocessing.recordsRepaid ?? 0}</b> سجل حضور (تقريب/سماحية)</span>
                          <span>وإعادة تصنيف <b>{reprocessing.recordsReclassified ?? 0}</b> يوم عمل</span>
                          <span>عبر <b>{reprocessing.openPeriodsAffected ?? 0}</b> فترة مفتوحة</span>
                          {(reprocessing.proposedPeriodsSkipped ?? 0) > 0 && (
                            <span className="text-amber-700">و<b>{reprocessing.proposedPeriodsSkipped}</b> فترة مقترحة لن تُلمس</span>
                          )}
                          {(reprocessing.closedPeriodsSkipped ?? 0) > 0 && (
                            <span className="text-amber-700">و<b>{reprocessing.closedPeriodsSkipped}</b> فترة مقفلة لن تُلمس</span>
                          )}
                        </div>
                      )
                    })()}

                    {dryRunQuery.data.truncated && (
                      <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="تقرير مبتور">
                        عدد الفترات المحاسبية المفتوحة لهذا الشهر أكبر من الحد الذي عالجه هذا التشغيل الجاف — النتائج أعلاه جزئية.
                      </Callout>
                    )}

                    {/* RE-008/PD-568 — EVERY one of the 26 kinds, always. `not_previewable`
                        kinds are surfaced prominently (their own amber callout), never as a
                        silent gap the headline number could be mistaken for. */}
                    {dryRunQuery.data.kind_outcomes.length > 0 && (
                      <Card title="أثر كل نوع قاعدة" dense>
                        <ul className="divide-y divide-slate-100">
                          {dryRunQuery.data.kind_outcomes.map((o) => (
                            <li key={o.kind} className="px-2 py-1.5 flex items-start gap-2 text-[11px]">
                              <Badge tone={o.status === 'not_previewable' ? 'red' : o.changed ? 'blue' : 'slate'} mono>
                                {ruleKindLabel(o.kind)}
                              </Badge>
                              <span className={o.status === 'not_previewable' ? 'text-red-700 font-medium' : 'text-slate-700'}>
                                {kindOutcomeText(o)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </Card>
                    )}

                    {dryRunNotPreviewable.length > 0 && (
                      <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={`لا يمكن معاينة أثر تغيير ${dryRunNotPreviewable.length} نوع`}>
                        <ul className="list-disc pr-4 space-y-0.5">
                          {dryRunNotPreviewable.map((n, i) => (
                            <li key={i}>لا يمكن معاينة أثر تغيير {ruleKindLabel(n.kind)}: {n.reason ?? 'سبب غير محدد'}</li>
                          ))}
                        </ul>
                      </Callout>
                    )}

                    {dryRunQuery.data.skipped.length > 0 && (
                      <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="أنواع لم يُحتسب لها — لا مُقيِّم مسجَّل بعد">
                        <div className="flex flex-wrap gap-1.5">
                          {dryRunQuery.data.skipped.map((s, i) => (
                            <RefTag key={i}>{ruleKindLabel(s.kind)} — {s.reason}</RefTag>
                          ))}
                        </div>
                      </Callout>
                    )}

                    <DataTable rowTestId={TESTIDS.a9.row}
                      cols={dryRunCols}
                      rows={dryRunQuery.data.rows}
                      rowKey={dryRunRowKey}
                      rowTone={(r) => isNegativeAmount(r.delta) ? 'danger' : 'ok'}
                      empty="لا صفوف في هذا التقرير"
                    />
                  </div>
                ) : null
              )}
            </>
          )}
        </Card>
      )}

      <Modal
        data-testid={TESTIDS.a9.activationDialog}
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={detail ? <span>تأكيد تفعيل <Code>v{detail.version}</Code></span> : 'تأكيد التفعيل'}
        icon={<ShieldCheck className="w-4 h-4" />}
        refId="spec §2.7"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setConfirmOpen(false)}>تراجع</Button>
            <Button
              data-testid={TESTIDS.a9.confirmActivation}
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={confirmActivate}
              disabled={!reason.trim() || activate.isPending || previewRefused}
            >
              تأكيد التفعيل
            </Button>
          </>
        }
      >
        {/*
          Review finding (UX-003, PD-563): the title used to read «هذا القرار يعيد تسعير
          كشف رواتب فعلي» ("this decision re-prices an actual payslip") — stale since
          PD-562/563: activation itself never produces or re-prices a payslip; it only
          reprocesses ATTENDANCE (rounding/grace/classification) in open periods, per the
          callout below. The irreversibility warning stays — it is still true and unrelated
          to the payroll claim being removed.
        */}
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="سيستبدل هذا الإصدار الإصدارَ النشط الحالي">
          فور التفعيل. لا يمكن التراجع إلا بتفعيل مسوّدة جديدة لاحقاً.
        </Callout>

        <Callout tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="ماذا يحدث فور التفعيل">
          {isPastEffectiveFrom ? (
            <>
              تسري القواعد الجديدة اعتباراً من <Code>{fmtDate(effectiveFrom)}</Code>. تُعاد حسبة سجلات الحضور من ذلك
              التاريخ فصاعداً في الأشهر المفتوحة تلقائياً (التقريب والسماح والتصنيف)، ولا تُمسّ الأشهر المقترحة أو المقفلة.
              لإظهار الأثر في كشف رواتب فعلي، يلزم تشغيل رواتب جديد يُصدر كشوفاً جديدة — التفعيل نفسه لا يُصدر أو
              يُعدّل أي كشف.
            </>
          ) : (
            <>
              تسري القواعد الجديدة اعتباراً من اليوم. تُعاد حسبة سجلات الحضور من اليوم فصاعداً في الأشهر المفتوحة
              تلقائياً (التقريب والسماح والتصنيف)، ولا تُمسّ الأشهر المقترحة أو المقفلة. لإظهار الأثر في كشف رواتب فعلي، يلزم
              تشغيل رواتب جديد يُصدر كشوفاً جديدة — التفعيل نفسه لا يُصدر أو يُعدّل أي كشف.
            </>
          )}
        </Callout>

        <Field
          label="يسري من"
          required
          hint={
            isPastEffectiveFrom
              ? 'تاريخ سابق — تُعاد حسبة الأشهر المفتوحة من هذا الشهر فصاعداً، ويلزم سبب مكتوب'
              : 'اليوم افتراضياً؛ اختر تاريخاً سابقاً للتفعيل بأثر رجعي داخل شهر محاسبي مفتوح'
          }
        >
          <Input
            type="date"
            value={effectiveFrom}
            max={businessTodayISO}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            data-testid={TESTIDS.a9.effectiveFrom}
          />
        </Field>

        {isPastEffectiveFrom && (
          activationPreview.data ? (
            activationPreview.data.allowed ? (
              <div className="text-[11px] text-slate-600" data-testid={TESTIDS.a9.recomputePreview}>
                {activationPreview.data.recomputeMonths.length > 0 ? (
                  <>سيُعاد احتساب: {activationPreview.data.recomputeMonths.map((month) => {
                    const preserved = activationPreview.data.clientFinalPreservedByMonth?.[month] ?? 0
                    return <span key={month} className="block">
                      {monthLabelAr(month)}
                      {preserved > 0 && <> — <Num value={preserved} kind="int" /> يوماً معتمداً من العميل تبقى على تصنيفها المعتمد</>}
                    </span>
                  })}</>
                ) : (
                  'لا توجد أشهر مفتوحة عليها سجلات حضور لإعادة احتسابها من هذا التاريخ'
                )}
              </div>
            ) : (
              <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="لا يمكن التفعيل من هذا التاريخ" data-testid={TESTIDS.a9.activationRefusal}>
                {activationPreview.data.refusalCondition === 'inside_closed' && activationPreview.data.blockingMonth
                  ? `يمرّ السريان بشهر محاسبي مقفل (${monthLabelAr(activationPreview.data.blockingMonth)}) — اختر تاريخاً قبل هذا الشهر أو افتحه أولاً`
                  : activationPreview.data.refusalCondition === 'inside_proposed' && activationPreview.data.blockingMonth
                    ? `يمرّ السريان بشهر محاسبي مقترح للإقفال (${monthLabelAr(activationPreview.data.blockingMonth)}) — اسحب الاقتراح أولاً`
                    : 'اختر تاريخاً لا يمرّ بأي شهر مقفل أو مقترح للإقفال حتى اليوم'}
              </Callout>
            )
          ) : (
            <div className="text-[11px] text-slate-400" data-testid={TESTIDS.a9.recomputePreview}>جارٍ حساب الأشهر المفتوحة…</div>
          )
        )}

        <Field label="سبب التفعيل" required hint="يُسجَّل مع محضر التدقيق (spec §2.7) — سبب فارغ يرفضه الخادم بخطأ 422">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="مثال: اعتماد تصحيح مضاعف يوم الراحة بعد مراجعة البروفايل"
            data-testid={TESTIDS.a9.activationReason}
          />
        </Field>

        {dryRunQuery.data && (
          <div className="grid grid-cols-2 gap-3">
            <Stat label="عدد الموظفين المتأثرين بآخر تشغيل جاف" value={<Num value={dryRunQuery.data.total_row_count} kind="int" bold />} />
            <Stat label="صافي التغيير الإجمالي" value={<Num value={dryRunQuery.data.totals.delta ?? '0.0000'} kind="money" bold />} />
          </div>
        )}

        {activate.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم التفعيل">
            {activate.error.messageAr || activate.error.messageEn}
          </Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.a9.retirementDialog}
        open={retireConfirmOpen}
        onClose={() => setRetireConfirmOpen(false)}
        title={detail ? <span>حذف المسودة <Code>v{detail.version}</Code></span> : 'حذف المسودة'}
        icon={<Trash2 className="w-4 h-4" />}
        refId="RE-005"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setRetireConfirmOpen(false)}>تراجع</Button>
            <Button
              data-testid={TESTIDS.a9.confirmRetirement}
              variant="primary"
              icon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={() => detail && retire.mutate(detail.id, {
                onSuccess: () => { setRetireConfirmOpen(false); setSelectedId(undefined) },
              })}
              disabled={retire.isPending}
            >
              {retire.isPending ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
            </Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="لا يمكن التراجع عن هذا الإجراء">
          ستُسحب هذه المسودة نهائياً — لن تظهر ضمن المسودات القابلة للتفعيل، ولن يمكن تعديلها أو إعادتها بعد ذلك.
          هذا لا يؤثر على أي إصدار نشط أو مؤرشف؛ فقط المسودة الحالية.
        </Callout>
        {retire.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر حذف المسودة">
            {retire.error.messageAr || retire.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
