import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useForm } from 'react-hook-form'
import type { Control, FieldValues, UseFormRegister, UseFormSetValue } from 'react-hook-form'
import { useSearchParams } from 'react-router-dom'
import {
  SlidersHorizontal, Target, ArrowUpDown, Calculator, Save, AlertTriangle, Lock, StickyNote, Archive,
} from 'lucide-react'
import { RULE_KINDS, SCOPE_NAME_BY_LEVEL, conditionsOf, scopeLevelOf } from '@tajwal/contracts'
import type { FieldError, RuleKind, ScopeName } from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge, RefTag } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Code } from '../../ui/Num'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'
import { useArchiveRule, useRuleSet, useRuleTemplates, useSaveRule, RULE_SET_STATUS_AR } from '../../api/rules'
import type { RuleRow } from '../../api/rules'
import { ApiError } from '../../api/client'
import { useMe } from '../../api/auth'
import { useAllDepartments, useClients, useGradesOfTitles, useSites } from '../../api/org'
import { useJobTitles, useLookup } from '../../api/lookups'
import { useTags } from '../../api/tags'
import { usePersons, useReasonCodes } from '../../api/identity'
import { exemptStandardPolicyWarning } from '../../lib/exempt-conflicts'
import { GroupBox } from './rule-editor/ConditionBuilder'
import type { Catalogues } from './rule-editor/ConditionBuilder'
import { ParamsForm } from './rule-editor/ParamsForm'
import { defaultsFromSchema } from './rule-editor/paramSchema'
import {
  addConditionTo, addSubgroupTo, emptyRoot, fromTargeting, removeEditNode, setGroupLogic,
  toTargeting, updateCondition,
} from './rule-editor/targeting'
import type { EditCondition, EditGroup } from './rule-editor/targeting'
import { KIND_LABEL_AR, SCOPE_LABEL_AR } from './rule-editor/vocab'

/** UX-002 (26 Sep QA run): the unsaved-changes copy, shared by the beforeunload prompt and the in-app confirm. */
const UNSAVED_CHANGES_MESSAGE_AR =
  'لديك تعديلات غير محفوظة على هذه القاعدة — ستُفقد إن غادرت الآن. هل تريد المغادرة دون حفظ؟'

/**
 * A-10, the rule editor (spec §5, third meeting §4.2, gate.md §3.3) — 660 lines of
 * approved UI (PD-6) reading fixtures, now reading `app/src/api/rules.ts`.
 *
 * The centrepiece is the scope level: the moment a condition names `person`, this
 * screen must show `scope_level = person`, computed by `scopeLevelOf()` from
 * `@tajwal/contracts` and nothing else — never a second ladder kept in step by hand.
 * That is what stops an author from filing a per-employee decision at system level
 * to duck a priority conflict, which is exactly how the customer's current process
 * accumulated roughly two hundred untraceable adjustments (third meeting §4.2).
 *
 * The parameter form (Layer 3) is generated from the selected template's
 * `parameterSchema`, as returned by `GET /rule-templates` — never a form hard-coded
 * per `RuleKind` (guardrail 1): a template version can add a parameter
 * (`min_hours` in `a10.spec.tsx`'s fixture) and the form grows the field the moment
 * that version is picked, with no redeploy.
 */

const SCOPE_TONE: Record<ScopeName, Tone> = {
  system: 'slate',
  client: 'purple',
  commercial_contract: 'purple',
  site: 'blue',
  department: 'cyan',
  period: 'amber',
  person: 'orange',
  record: 'red',
}

type RuleFormValues = {
  kind: RuleKind
  templateId: string
  priority: number
  notes: string
  parameters: Record<string, unknown>
}

const EMPTY_DEFAULTS: RuleFormValues = { kind: RULE_KINDS[0], templateId: '', priority: 10, notes: '', parameters: {} }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const setId = searchParams.get('set') ?? undefined
  const ruleId = searchParams.get('rule') ?? undefined
  const focusParam = searchParams.get('param') ?? undefined

  const ruleSetQuery = useRuleSet(setId)
  const detail = ruleSetQuery.data

  const existingRule = useMemo(
    () => (ruleId ? detail?.rules.find((r) => r.id === ruleId) : undefined),
    [detail, ruleId],
  )

  const {
    register, handleSubmit, watch, setValue, reset, setError, setFocus, control,
    formState: { errors, isDirty: formIsDirty },
  } = useForm<RuleFormValues>({ defaultValues: EMPTY_DEFAULTS })

  const kind = watch('kind')
  const templateId = watch('templateId')
  const watchedPriority = watch('priority')
  const parameters = watch('parameters')

  const templatesQuery = useRuleTemplates(kind)
  const templates = templatesQuery.data?.rows ?? []
  const selectedTemplate = templates.find((t) => t.id === templateId)

  // RE-003: the targeting builder's value pickers, live rather than
  // `@tajwal/seed-data` — see `ConditionBuilder.tsx`'s own note on why each maps to
  // the id (including tags and grades) the resolver's subject vector actually carries,
  // and why `grade` is the one attribute still excepted. Every list here is the
  // catalogue a picker reads (`useSites()` etc. with no page window default to the
  // same 500-row `OPTION_PAGE` A-2/A-11's own pickers use), fetched regardless of
  // which attribute is currently selected — one extra idle query per unused attribute
  // costs far less than a picker that has to load on first use of a condition row
  // that already exists.
  const sitesQuery = useSites()
  const departmentsQuery = useAllDepartments()
  const clientsQuery = useClients()
  const jobTitlesQuery = useJobTitles({ includeArchived: true })
  const gradesQuery = useGradesOfTitles((jobTitlesQuery.data?.rows ?? []).map((title) => title.id), true)
  const nationalitiesQuery = useLookup('nationalities')
  const tagsQuery = useTags()
  const personsQuery = usePersons()
  const catalogues: Catalogues = useMemo(() => ({
    options: {
      site: sitesQuery.data?.rows.map((s) => ({ value: s.id, label: s.name_ar })),
      department: departmentsQuery.data?.rows.map((d) => ({ value: d.id, label: d.name_ar })),
      client: clientsQuery.data?.rows.map((c) => ({ value: c.id, label: c.name_ar })),
      job_title: jobTitlesQuery.data?.rows.map((j) => ({ value: j.id, label: j.name_ar })),
      nationality: nationalitiesQuery.data?.rows.map((n) => ({ value: n.id, label: n.name_ar })),
      grade: gradesQuery.isPending ? undefined : [...gradesQuery.byId.values()].map((grade) => ({
        value: grade.id,
        label: `${jobTitlesQuery.data?.rows.find((title) => title.id === grade.job_title_id)?.name_ar ?? 'مسمى غير متاح'} · ${grade.code}`,
      })),
      // A retired tag (`retired_at`) is not a value a NEW condition should still bind
      // to — the same "the default list is what a picker may still offer" rule A-1/
      // A-6's own archived rows follow.
      tag: tagsQuery.data?.rows
        .filter((t) => !t.retired_at)
        .map((t) => ({ value: t.id, label: t.name_ar })),
    },
    persons: (personsQuery.data?.rows ?? []).map((p) => ({
      value: p.id,
      label: p.master_job_number ? `${p.name_ar} — ${p.master_job_number}` : p.name_ar,
    })),
  }), [
    sitesQuery.data, departmentsQuery.data, clientsQuery.data,
    jobTitlesQuery.data, gradesQuery.byId, gradesQuery.isPending, nationalitiesQuery.data, tagsQuery.data, personsQuery.data,
  ])
  // Review finding (RE-003, item 7 of the RE-fix review): every one of these
  // catalogues is capped at `OPTION_PAGE` (500 rows) with no truncation signal
  // anywhere near the targeting builder — unlike the template select just below
  // it, which already shows one. A legal entity with more than 500 people, sites,
  // departments or job titles would have real rows silently missing from a
  // picker, indistinguishable from "this value does not exist yet" — exactly the
  // silent-data-loss shape RE-003 itself was filed to fix, just by size instead
  // of by source. A full searchable picker is a bigger redesign than this review
  // owes; a truthful warning is not.
  const catalogueTruncated = sitesQuery.truncated || departmentsQuery.truncated || clientsQuery.truncated
    || jobTitlesQuery.truncated || nationalitiesQuery.truncated || tagsQuery.truncated || personsQuery.truncated

  const saveRule = useSaveRule()
  const archiveRule = useArchiveRule()
  const meQuery = useMe()
  const canArchiveRule = meQuery.data?.permissions?.includes('rules.rule.archive') ?? false
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false)

  const [root, setRoot] = useState<EditGroup>(() => emptyRoot())
  // UX-002 (26 Sep QA run): `root`'s targeting tree is state OUTSIDE react-hook-
  // form, so `formState.isDirty` alone misses an author who only edited Layer 1
  // (added/removed a condition) and touched no form field at all — this is set
  // by every handler below that mutates `root`, and cleared by the load effect
  // and by a successful save.
  const [targetingDirty, setTargetingDirty] = useState(false)

  // Loads the rule named by the deep link exactly once per `?rule=` — re-running on
  // every fetch would stomp on the author's own edits. A brand-new rule (no `?rule=`)
  // needs no server round trip to start from: `useState`/`useForm`'s own defaults are
  // already the right blank state, so this effect leaves them alone rather than
  // waiting on `detail` and then "resetting" over whatever the author has already
  // typed while the fetch was in flight (gate.md §3.3 builds one before anything else
  // on the page has loaded).
  const initedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!ruleId) {
      if (initedFor.current !== null && initedFor.current !== 'new') {
        reset(EMPTY_DEFAULTS)
        setRoot(emptyRoot())
      }
      initedFor.current = 'new'
      setTargetingDirty(false)
      return
    }
    if (!detail) return
    if (initedFor.current === ruleId) return
    initedFor.current = ruleId
    const rule = detail.rules.find((r) => r.id === ruleId)
    if (rule) {
      reset({
        kind: rule.kind,
        templateId: rule.templateId,
        priority: rule.priority,
        notes: rule.notes ?? '',
        parameters: rule.parameters,
      })
      setRoot(fromTargeting(rule.targeting))
    } else {
      reset(EMPTY_DEFAULTS)
      setRoot(emptyRoot())
    }
    setTargetingDirty(false)
  }, [detail, ruleId, reset])

  // spec §2.4 / gate §3 check 4: the fix link from A-12 focuses the named parameter,
  // which only exists once its template's schema has loaded and rendered the field.
  useEffect(() => {
    if (!focusParam || !selectedTemplate) return
    setFocus(`parameters.${focusParam}` as any)
  }, [focusParam, selectedTemplate, setFocus])

  function handleTemplateChange(id: string) {
    setValue('templateId', id, { shouldDirty: true })
    const tmpl = templates.find((t) => t.id === id)
    if (tmpl) setValue('parameters', defaultsFromSchema(tmpl.parameterSchema))
  }

  const handleAddCondition = (groupId: string) => { setRoot((r) => addConditionTo(r, groupId)); setTargetingDirty(true) }
  const handleAddSubgroup = (groupId: string) => { setRoot((r) => addSubgroupTo(r, groupId)); setTargetingDirty(true) }
  const handleRemove = (id: string) => { setRoot((r) => removeEditNode(r, id)); setTargetingDirty(true) }
  const handleUpdateCondition = (id: string, patch: Partial<EditCondition>) => { setRoot((r) => updateCondition(r, id, patch)); setTargetingDirty(true) }
  const handleSetLogic = (id: string, logic: 'all' | 'any') => { setRoot((r) => setGroupLogic(r, id, logic)); setTargetingDirty(true) }

  const targeting = useMemo(() => toTargeting(root), [root])
  const conditions = useMemo(() => conditionsOf(targeting), [targeting])
  const scopeLevel = useMemo(() => scopeLevelOf(targeting), [targeting])
  const scopeName = SCOPE_NAME_BY_LEVEL[scopeLevel]

  /**
   * PD-673 R9 / study §12.0b — the A-9/A-10 half of the exempt predicate, the one clause
   * the E-2/E-3 write guard deliberately cannot judge: a POLICY is dated and
   * rule-resolved, so a person file cannot know it, but a rule editor is exactly the place
   * it is being written.
   *
   * It is a WARNING and not a refusal, and the distinction is the owner's (§12.0b): saving
   * `standard` over the exempt cohort is a legitimate configuration that the operator may
   * genuinely intend. What is refused is saving it SILENTLY — so the reason is mandatory
   * and the save is gated until one is chosen, which is also what the server demands
   * (`assertExemptPolicyConflictReasoned` → `ReasonRequired`).
   */
  const exemptPolicyWarning = exemptStandardPolicyWarning(kind, parameters, targeting)
  const [exemptPolicyReasonId, setExemptPolicyReasonId] = useState('')
  const ruleReasonsQuery = useReasonCodes('rules-reasons')
  const ruleReasons = ruleReasonsQuery.data?.rows ?? []

  // INV-15: only an ACTIVATED set (active, and whatever it became after — superseded,
  // retired) is frozen by the database trigger; draft and dry_run_ready still accept
  // writes. DS-59's job is to make that legible before anyone types.
  const isLocked = detail ? detail.status !== 'draft' && detail.status !== 'dry_run_ready' : false

  // UX-002 (26 Sep QA run): the Save card's own copy stresses how much structured
  // input one rule edit represents (targeting tree + priority + parameter form) —
  // this is what makes leaving by habit (a sidebar click, a reload) lose it with
  // no signal at all. `formIsDirty` covers Layer 2/3 (priority, parameters, notes,
  // kind, template); `targetingDirty` covers Layer 1, which lives outside the
  // form entirely.
  const hasUnsavedChanges = !isLocked && (formIsDirty || targetingDirty)

  // The `beforeunload` half (hard reload / tab close) and the in-app half (a
  // `<Link>` click anywhere on the page — react-router-dom v7 with a plain
  // `<BrowserRouter>`, as this app uses, has no `useBlocker`/`Prompt`: that hook
  // only works inside a DATA router, and swapping the whole app onto one is not
  // this fix's job). A capturing click listener on `document` catches every
  // in-app navigation `<Link>` renders as an `<a href>`, wherever it lives in the
  // layout, without this screen reaching into the sidebar's own code.
  useEffect(() => {
    if (!hasUnsavedChanges) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    function onClickCapture(event: MouseEvent) {
      const anchor = (event.target as HTMLElement | null)?.closest('a[href]')
      if (!anchor) return
      if (!window.confirm(UNSAVED_CHANGES_MESSAGE_AR)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [hasUnsavedChanges])

  // The detail route is exempt and accepts no `order` query. This is a bounded sibling
  // set, so keep the resolver's deterministic precedence local to the editor.
  const siblingRules = useMemo(
    () => [...(detail?.rules.filter((r) => r.id !== existingRule?.id) ?? [])].sort(
      (a, b) => b.scopeLevel - a.scopeLevel || b.priority - a.priority || a.id.localeCompare(b.id),
    ),
    [detail, existingRule],
  )

  const onSubmit = handleSubmit((values) => {
    if (isLocked || !setId || conditions.length === 0) return
    // RE-001's second bug: leaving `id` out unconditionally meant "editing" an
    // existing rule (`?rule=<id>`) always inserted a duplicate instead. Sending the
    // rule's own id lets `saveRule()`'s same-set-ownership check update it in place;
    // a brand-new rule (no `existingRule`) still sends none, so it inserts as before.
    const rule: Omit<RuleRow, 'id' | 'ruleSetId'> & { id?: string } = {
      ...(existingRule ? { id: existingRule.id } : {}),
      kind: values.kind,
      targeting,
      priority: values.priority,
      scopeLevel,
      templateId: values.templateId,
      parameters: values.parameters,
      notes: values.notes.trim() || undefined,
    }
    saveRule.mutate(
      {
        ruleSetId: setId,
        rule,
        // Sent only when the warning is up, so an unrelated rule never carries a reason
        // the audit trail would then read as its justification.
        ...(exemptPolicyWarning ? { reasonCodeId: exemptPolicyReasonId } : {}),
      },
      {
        onSuccess: () => setTargetingDirty(false),
        onError: (err) => {
          if (err instanceof ApiError) {
            const fields = (err.details.fields as FieldError[] | undefined) ?? []
            for (const f of fields) setError(f.path as any, { type: f.code, message: f.message_ar })
          }
        },
      },
    )
  })

  // Gated on the reason ONLY while the warning is up, so every other rule saves exactly
  // as it did before §12.0b existed.
  const saveDisabled =
    isLocked || saveRule.isPending || conditions.length === 0 || !setId
    || (exemptPolicyWarning && exemptPolicyReasonId.trim() === '')

  return (
    <Page
      screen={screen}
      icon={<SlidersHorizontal className="w-4 h-4" />}
      actions={
        // RE-005: archiving is only meaningful for an EXISTING rule on a
        // writable set — a brand-new, unsaved rule has nothing to archive.
        existingRule && !isLocked && canArchiveRule ? (
          <Button
            data-testid={TESTIDS.a10.archive}
            variant="ghost"
            icon={<Archive className="w-3.5 h-3.5" />}
            onClick={() => setArchiveConfirmOpen(true)}
          >
            أرشفة القاعدة
          </Button>
        ) : undefined
      }
      toolbar={
        <>
          <span className="text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap">
            <span className="font-bold">{existingRule ? KIND_LABEL_AR[existingRule.kind] : 'قاعدة جديدة'}</span>
            {detail && (
              <span>
                · مجموعة القواعد <b className="text-slate-600">{detail.name}</b> — <Code>v{detail.version}</Code> — {RULE_SET_STATUS_AR[detail.status]}
              </span>
            )}
          </span>
          {isLocked && <Badge tone="slate" dot>مقفل</Badge>}
        </>
      }
    >
      {!setId && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُحدَّد مجموعة قواعد">
          افتح هذه الشاشة من قائمة إصدارات A-9، أو من رابط إصلاح في A-12، لتحديد نسخة المسودة المطلوب تعديلها.
        </Callout>
      )}

      {setId && ruleSetQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل مجموعة القواعد">
          {ruleSetQuery.error.messageAr || ruleSetQuery.error.messageEn}
        </Callout>
      )}

      {setId && ruleSetQuery.isPending && (
        <Callout tone="slate" title="جارٍ تحميل مجموعة القواعد…">—</Callout>
      )}

      {/*
        The targeting builder (Layer 1) does not wait on the rule-set fetch — a
        brand-new rule's conditions are local state from the first paint, and
        gate.md §3.3's manual check builds one before anything else has loaded.
        `detail`-derived state (locking, sibling rules, the toolbar's rule-set
        line) degrades to its "not yet known" default (unlocked, no siblings)
        until the fetch resolves, rather than hiding the whole editor.
      */}
      <form onSubmit={onSubmit} className="contents">
        <div className="flex gap-3 flex-1 min-h-0 items-start">
          {/* main column */}
          <div className="flex-1 min-w-0 space-y-3">
            <Card
              title="الطبقة 1 — بنّاء الاستهداف" icon={<Target className="w-3.5 h-3.5" />} refId="§4.1"
              actions={isLocked ? <Badge tone="slate">مقفل</Badge> : undefined}
            >
              {catalogueTruncated && (
                <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} className="mb-2">
                  إحدى قوائم الاختيار (الموقع/القسم/العميل/المسمى الوظيفي/الجنسية/التاغ/الموظف) مقتطعة —
                  ضيّق البحث في الشاشة المصدر إن لم تجد القيمة المطلوبة هنا.
                </Callout>
              )}
              <GroupBox
                group={root} depth={0} disabled={isLocked}
                onSetLogic={handleSetLogic} onAddCondition={handleAddCondition}
                onAddSubgroup={handleAddSubgroup} onRemove={handleRemove} onUpdateCondition={handleUpdateCondition}
                catalogues={catalogues}
              />
            </Card>

            <Card title="الطبقة 3 — القالب والمعاملات" icon={<Calculator className="w-3.5 h-3.5" />} refId="§4.3">
              <div className="grid grid-cols-2 gap-3 mb-3 max-w-xl">
                <Field label="نوع القاعدة">
                  <Select data-testid={TESTIDS.a10.ruleKind} aria-label="نوع القاعدة" disabled={isLocked} {...register('kind')}>
                    {RULE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL_AR[k]}</option>)}
                  </Select>
                </Field>
                <Field label="قالب الاحتساب">
                  {templatesQuery.isPending || (ruleId && !templateId) ? (
                    // No half-populated select while the catalogue for the CURRENT
                    // kind is in flight — `kind` changing re-keys `useRuleTemplates`
                    // (spec §5's "select → parameter form generated from
                    // parameter_schema" starts from a real row, never an empty one)
                    // and a select with only the placeholder option would silently
                    // accept a value that matches nothing. The second half of the
                    // guard covers a deep link to an EXISTING rule: its `templateId`
                    // only lands after the rule-set fetch resolves and the load
                    // effect below runs `reset()` — one render later than `detail`
                    // itself, so this can't gate on `detail` alone.
                    <div className="fld bg-slate-50 text-slate-400 flex items-center min-h-[28px]">جارٍ تحميل القوالب…</div>
                  ) : (
                    <Select
                      data-testid={TESTIDS.a10.template}
                      aria-label="قالب الاحتساب" disabled={isLocked} value={templateId}
                      onChange={(e) => handleTemplateChange(e.target.value)}
                    >
                      {/* No placeholder once a template is chosen — the server's own
                          template rows are the only options this select ever offers
                          (spec §5); a synthetic "— اختر —" entry would sit alongside
                          them as a value the API was never asked about. */}
                      {!templateId && <option value="">— اختر —</option>}
                      {templates.map((t) => <option key={t.id} value={t.id}>{t.code} · v{t.templateVersion}</option>)}
                    </Select>
                  )}
                </Field>
              </div>

              {templatesQuery.isError && (
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل قوالب الاحتساب">
                  {templatesQuery.error.messageAr || templatesQuery.error.messageEn}
                </Callout>
              )}
              {templatesQuery.truncated && (
                <p className="text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</p>
              )}

              <ParamsForm
                template={selectedTemplate}
                disabled={isLocked}
                control={control as unknown as Control<FieldValues>}
                setValue={setValue as unknown as UseFormSetValue<FieldValues>}
                // The widening to FieldValues happens here, once and visibly: the fields
        // are generated from a schema that arrives at runtime, so this form's own
        // path union cannot describe them.
        register={register as unknown as UseFormRegister<FieldValues>}
                errors={(errors.parameters as unknown as Record<string, { message?: string } | undefined>) ?? {}}
              />
            </Card>

            <Card title="ملاحظات" icon={<StickyNote className="w-3.5 h-3.5" />}>
              <Textarea
                data-testid={TESTIDS.a10.notes}
                aria-label="ملاحظات" disabled={isLocked}
                placeholder="سياق اختياري يُحفظ مع القاعدة — لماذا استُثني هذا الشخص أو اعتُمد هذا المضاعف"
                {...register('notes')}
              />
            </Card>
          </div>

          {/* side column */}
          <div className="w-[340px] shrink-0 space-y-3">
            <Card title="الطبقة 2 — الأولوية والنطاق" icon={<ArrowUpDown className="w-3.5 h-3.5" />} refId="§4.2">
              <div className="grid grid-cols-2 gap-2 mb-2">
                <Field label="الأولوية" error={errors.priority?.message}>
                  <Input
                    data-testid={TESTIDS.a10.priority}
                    type="number" numeric aria-label="الأولوية" disabled={isLocked}
                    aria-invalid={errors.priority ? 'true' : undefined}
                    {...register('priority', {
                      valueAsNumber: true,
                      validate: (v) => Number.isFinite(v) || 'أدخل رقماً صالحاً',
                    })}
                  />
                </Field>
                <Field label="مستوى النطاق" hint="محسوب تلقائياً من شروط الاستهداف — spec §2.1">
                  <div data-testid={TESTIDS.a10.targetScope} aria-label="مستوى النطاق" className="fld bg-slate-100 border-slate-200 flex items-center min-h-[28px]">
                    <Badge tone={SCOPE_TONE[scopeName]} dot>{SCOPE_LABEL_AR[scopeName]}</Badge>
                  </div>
                </Field>
              </div>

              {siblingRules.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] text-slate-400 mb-1">قواعد أخرى بنفس مجموعة القواعد — الأعلى نطاقاً ثم الأعلى أولوية يفوز (§4.2)</div>
                  {siblingRules.map((r) => (
                    <div
                      key={r.id}
                      className={cn(
                        'flex items-center gap-2 rounded border px-2 py-1',
                        r.priority === watchedPriority && r.scopeLevel === scopeLevel
                          ? 'bg-amber-50 border-amber-300'
                          : 'bg-white border-slate-200',
                      )}
                    >
                      <Badge tone={SCOPE_TONE[SCOPE_NAME_BY_LEVEL[r.scopeLevel]]}>{SCOPE_LABEL_AR[SCOPE_NAME_BY_LEVEL[r.scopeLevel]]}</Badge>
                      <span className="num text-xs font-bold text-slate-700 w-6 shrink-0">{r.priority}</span>
                      <RefTag className="truncate">قاعدة {KIND_LABEL_AR[r.kind]} <Code>{r.id}</Code></RefTag>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {isLocked && (
              <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="نسخة غير قابلة للتعديل">
                هذه النسخة ليست مسودة — الحقول للاطلاع فقط (DS-59). لتعديل قاعدة، فرّع مسودة جديدة من A-9.
              </Callout>
            )}

            <Card title="الحفظ" icon={<Save className="w-3.5 h-3.5" />}>
              <Callout tone="amber" className="mb-2">
                سيُحفظ هذا التعديل ضمن نسخة <b>مسودة (Draft)</b> — لن يُطبَّق على أي كشف حتى تُعتمد وتُفعَّل من A-9، بعد اجتياز فحص الاكتمال (A-12) وتشغيل تجريبي.
                <RefTag className="mt-1 inline-block">PRD-INV-15 · §4.4 (2, 3)</RefTag>
              </Callout>

              {saveRule.isError && (
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر حفظ القاعدة">
                  {saveRule.error.messageAr || saveRule.error.messageEn}
                </Callout>
              )}
              {saveRule.isSuccess && !saveRule.isError && (
                <Callout tone="emerald">تم حفظ القاعدة ضمن نسخة المسودة.</Callout>
              )}

              <Button
                data-testid={TESTIDS.a10.save}
                type="submit" variant="primary" icon={<Save className="w-3.5 h-3.5" />}
                className="w-full justify-center" disabled={saveDisabled}
              >
                {saveRule.isPending ? 'جارٍ الحفظ…' : 'حفظ'}
              </Button>
              {conditions.length === 0 && !isLocked && (
                <p className="text-[10px] text-slate-500 mt-1">أضف شرط استهداف واحداً على الأقل قبل الحفظ.</p>
              )}
              {/*
                PD-673 R9 / §12.0b A-9/A-10. The warning is placed next to the save control
                because it is a condition ON SAVING, not a note about the rule: it appears
                the moment the three clauses align and it blocks the save until a reason is
                chosen, which is the same shape as the SS-pot warning the plan names as its
                precedent. The picker is a `Select` of referenceable reason codes, never a
                free-text box — the server's `assertReferenceable('rules-reasons', …)` would
                reject a typed string as a note while accepting it as a reference.
              */}
              {exemptPolicyWarning && !isLocked && (
                <Callout
                  tone="amber"
                  icon={<AlertTriangle className="w-4 h-4" />}
                  title="هذه السياسة تُبقي المعفى من البصمة على احتساب ساعاته"
                  data-testid={TESTIDS.a10.exemptPolicyWarning}
                >
                  <p>
                    حفظ سياسة غير «راتب ثابت بلا عمل إضافي» لفئة «معفى من البصمة» يجعل كل عقد شهري
                    لدى هؤلاء الموظفين خارج شرط الأجر الشهري الثابت، فيُحسب أجره من ساعات حضوره.
                    إن كان ذلك مقصودًا فاذكر السبب؛ وإن لم يكن فاختر سياسة الراتب الثابت.
                  </p>
                  <div className="mt-2">
                    <Field label="سبب الحفظ" required hint="يُسجَّل في سجل التدقيق مع القاعدة">
                      <Select
                        data-testid={TESTIDS.a10.exemptPolicyReason}
                        value={exemptPolicyReasonId}
                        onChange={(e) => setExemptPolicyReasonId(e.target.value)}
                        className="font-bold"
                      >
                        <option value="">— اختر السبب —</option>
                        {ruleReasons.map((row) => (
                          <option key={row.id} value={row.id}>{row.name_ar}</option>
                        ))}
                      </Select>
                    </Field>
                    {ruleReasonsQuery.truncated && (
                      <p className="text-[10px] text-amber-700 mt-1">قائمة الأسباب مقتطعة — راجع الدليل المرجعي.</p>
                    )}
                    {ruleReasonsQuery.isError && (
                      <p className="text-[10px] text-red-700 mt-1">تعذّر تحميل أسباب القواعد — لا تحفظ القاعدة قبل ظهورها.</p>
                    )}
                  </div>
                </Callout>
              )}
            </Card>
          </div>
        </div>
      </form>

      <Modal
        data-testid={TESTIDS.a10.archiveDialog}
        open={archiveConfirmOpen}
        onClose={() => setArchiveConfirmOpen(false)}
        title="أرشفة القاعدة"
        icon={<Archive className="w-4 h-4" />}
        refId="RE-005"
        footer={
          <>
            <Button data-testid={TESTIDS.a10.cancelArchive} variant="secondary" onClick={() => setArchiveConfirmOpen(false)}>تراجع</Button>
            <Button
              data-testid={TESTIDS.a10.confirmArchive}
              variant="primary"
              icon={<Archive className="w-3.5 h-3.5" />}
              disabled={archiveRule.isPending}
              onClick={() => {
                if (!setId || !existingRule) return
                archiveRule.mutate(
                  { ruleSetId: setId, ruleId: existingRule.id },
                  {
                    onSuccess: () => {
                      setArchiveConfirmOpen(false)
                      const next = new URLSearchParams(searchParams)
                      next.delete('rule')
                      next.delete('param')
                      setSearchParams(next)
                    },
                  },
                )
              }}
            >
              {archiveRule.isPending ? 'جارٍ الأرشفة…' : 'تأكيد الأرشفة'}
            </Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="لا يمكن التراجع عن هذا الإجراء">
          ستُستثنى هذه القاعدة من التقييم فوراً ضمن هذه المسودة — لا تشارك بعد الآن في الفحص أو في التشغيل الجاف. هذا
          لا يحذف قاعدة من إصدار نشط أو مؤرشف، فقط قاعدة داخل مسودة قابلة للتعديل.
        </Callout>
        {archiveRule.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّرت الأرشفة">
            {archiveRule.error.messageAr || archiveRule.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
