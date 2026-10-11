import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  useMutation,
  type UseMutationResult,
} from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import type { FieldValues, UseFormRegister } from 'react-hook-form'
import {
  Layers, CopyPlus, ShieldCheck, CheckCircle2, Info, AlertTriangle,
  SlidersHorizontal, MapPin, ArrowLeft,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { fmtDate } from '../../lib/format'
import { api, type ApiError } from '../../api/client'
import { useAmbientClient, usePage } from '../../api/query-plumbing'
import { useRuleSet, useRuleSets, useRuleTemplates } from '../../api/rules'
import type { RuleRow, TemplateRow } from '../../api/rules'
import { useClients, useSites } from '../../api/org'
import { SITE_PROFILES_KEY, useApplySiteProfile, useSiteProfiles, type SiteProfileRow } from '../../api/site-profiles'
import { ParamsForm } from './rule-editor/ParamsForm'
import { defaultsFromSchema } from './rule-editor/paramSchema'
import { KIND_LABEL_AR } from './rule-editor/vocab'

/**
 * A-11 — site profiles (spec §1.4, §5; guardrail 4). Wired to `GET /site-profiles`
 * and `POST /site-profiles/{id}/clone`. A profile IS a `rule_set` of
 * `kind = 'site_profile'` (spec §1.4), so its parameters are read through the SAME
 * rule-set/rule-template hooks A-9 and A-10 use (`../../api/rules`, landed) — no
 * second copy of that shape here.
 *
 * `app/src/api/site-profiles.ts` now holds the shared `useSiteProfiles()` read
 * (`SiteProfileRow`, `SITE_PROFILES_KEY`): A-2's «بروفايل الموقع» picker on the
 * new-site form (P1-T12) needs the same list this screen does, and a second copy of
 * the hook is exactly the kind of drift CONVENTIONS §6 exists to stop. The clone
 * mutation stays page-local — A-2 never clones a profile, only references one by id.
 * Both still follow `rules.ts`'s provider-less-render contract (`useAmbientClient`,
 * see `../../api/query-plumbing.ts`) — `render.test.tsx` mounts this screen with no
 * `<QueryClientProvider>`, and TanStack Query v5 throws at render without one.
 *
 * The parameter viewer (the "المعاملات" button) is A-10's OWN generated form —
 * `./rule-editor/ParamsForm`, imported unchanged (spec §5: "parameters editor (same
 * generated form)"). It is rendered `disabled` here: A-11 only shows what a profile
 * currently carries, the edit path is cloning into a draft and opening it in A-10.
 */

/** `POST /site-profiles/{id}/clone` — guardrail 4: clone is the primary way a new
 *  site is configured, never forty empty fields. Server truth after the write
 *  (invalidate, never splice the response into local state — CONVENTIONS §6): the
 *  server may normalize the name the browser proposed. */
function useCloneSiteProfile(): UseMutationResult<
  SiteProfileRow,
  ApiError,
  { id: string; name_ar: string; description?: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, name_ar, description }: { id: string; name_ar: string; description?: string }) =>
        api.post<SiteProfileRow>(`/site-profiles/${id}/clone`, {
          name_ar,
          ...(description ? { description } : {}),
        }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: SITE_PROFILES_KEY })
      },
    },
    client,
  )
}

// ── one rule's parameters, read-only, via A-10's generated form ────────────────

/**
 * `useForm` here is local to the viewer, not a save path: A-11 never posts a
 * parameter change (that happens on a clone, in A-10). `defaultValues` seeds every
 * property the template declares (guardrail 1) and is then overridden by whatever
 * this specific rule actually stores, so a parameter the rule left at the
 * template's default still shows that default rather than a blank field.
 */
function ProfileRuleParams({ rule, template }: { rule: RuleRow; template: TemplateRow | undefined }) {
  const { register, formState: { errors } } = useForm<{ parameters: Record<string, unknown> }>({
    defaultValues: { parameters: { ...defaultsFromSchema(template?.parameterSchema), ...rule.parameters } },
  })
  return (
    <div className="border border-slate-200 rounded p-2.5 space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
        <RefTag>{KIND_LABEL_AR[rule.kind]}</RefTag>
        <span className="text-slate-400 font-normal">
          {template
            ? <><Code>{template.code}</Code> · v{template.templateVersion}</>
            : <span>— <Code>معرّف القالب: {rule.templateId}</Code></span>}
        </span>
      </div>
      <ParamsForm
        template={template}
        disabled
        // The widening to FieldValues happens here, once and visibly: the fields
        // are generated from a schema that arrives at runtime, so this form's own
        // path union cannot describe them.
        register={register as unknown as UseFormRegister<FieldValues>}
        errors={(errors.parameters as Record<string, { message?: string } | undefined>) ?? {}}
      />
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const profilesQuery = useSiteProfiles({ page, limit })
  const rows = useMemo(() => profilesQuery.data?.rows ?? [], [profilesQuery.data])
  const profileNameById = useMemo(() => new Map(rows.map((profile) => [profile.id, profile.name_ar] as const)), [rows])
  const ruleSetsQuery = useRuleSets({ kind: 'site_profile' })
  const ruleSetNameById = useMemo(
    () => new Map((ruleSetsQuery.data?.rows ?? []).map((ruleSet) => [ruleSet.id, ruleSet.name] as const)),
    [ruleSetsQuery.data],
  )
  const totalRowCount = profilesQuery.data?.total_row_count ?? 0
  const originalCount = profilesQuery.data?.totals.original_count ?? 0
  const clonedCount = profilesQuery.data?.totals.cloned_count ?? 0

  const clone = useCloneSiteProfile()

  const [cloneFor, setCloneFor] = useState<SiteProfileRow | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftNote, setDraftNote] = useState('')
  const [justCloned, setJustCloned] = useState<SiteProfileRow | null>(null)

  const [paramsFor, setParamsFor] = useState<SiteProfileRow | null>(null)
  const ruleSetQuery = useRuleSet(paramsFor?.rule_set_id)
  const templatesQuery = useRuleTemplates()

  // ── apply a profile to an existing site (A-11 → pick site → confirm) ──────────
  //
  // Sites are read here rather than passed in: the confirmation must name the site and
  // its CURRENT profile before anything is written («which site, current → new»), and
  // that is a fact about the server, not about whichever row A-2 last selected.
  const applyProfile = useApplySiteProfile()
  const sitesQuery = useSites({ page: 1, limit: 500 })
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clientsQuery.data],
  )
  const [applyFor, setApplyFor] = useState<SiteProfileRow | null>(null)
  const [applySiteId, setApplySiteId] = useState('')
  const [applyReason, setApplyReason] = useState('')
  const [justApplied, setJustApplied] = useState<{ site: string; profile: string } | null>(null)
  // The rule COUNT the impact preview promises: the same rule set the viewer reads.
  const applyRuleSetQuery = useRuleSet(applyFor?.rule_set_id)
  const applySite = sites.find((site) => site.id === applySiteId)

  function openApply(p: SiteProfileRow) {
    setApplyFor(p)
    setApplySiteId('')
    setApplyReason('')
    applyProfile.reset()
  }

  function confirmApply() {
    if (!applyFor || !applySiteId || !applyReason.trim()) return
    applyProfile.mutate(
      { profileId: applyFor.id, siteId: applySiteId, reason: applyReason.trim() },
      {
        onSuccess: () => {
          setJustApplied({ site: applySite?.name_ar ?? '', profile: applyFor.name_ar })
          setApplyFor(null)
        },
      },
    )
  }

  function openClone(p: SiteProfileRow) {
    setCloneFor(p)
    const existingNames = new Set(rows.map((row) => row.name_ar.trim().toLocaleLowerCase()))
    let suffix = 1
    let candidate = `${p.name_ar} — نسخة معدَّلة ${suffix}`
    while (existingNames.has(candidate.toLocaleLowerCase())) {
      suffix += 1
      candidate = `${p.name_ar} — نسخة معدَّلة ${suffix}`
    }
    setDraftName(candidate)
    setDraftNote('')
    clone.reset()
  }

  function confirmClone() {
    if (!cloneFor || !draftName.trim()) return
    clone.mutate(
      { id: cloneFor.id, name_ar: draftName.trim(), description: draftNote.trim() || undefined },
      {
        onSuccess: (created) => {
          setCloneFor(null)
          setJustCloned(created)
        },
      },
    )
  }

  return (
    <Page
      screen={screen}
      icon={<Layers className="w-4 h-4" />}
    >
      {profilesQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يتم تحميل قائمة البروفايلات">
          {profilesQuery.error.messageAr || profilesQuery.error.messageEn}
        </Callout>
      )}

      {justCloned && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title="تم إنشاء المسودة">
          استُنسخت المسودة {justCloned.name_ar} بكل قواعد البروفايل المصدر. أكمل تخصيصها من محرّر القواعد (A-10).
        </Callout>
      )}

      {justApplied && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title="تم إسناد البروفايل إلى الموقع">
          أُسند «{justApplied.profile}» إلى موقع «{justApplied.site}». نُسخت قواعده إلى مسودة مجموعة القواعد؛ تبدأ
          احتسابها بعد تفعيلها من محرّر القواعد (A-9)، وخلال الفترات المفتوحة فقط.
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="بروفايلات جاهزة" value={<Num value={totalRowCount} kind="int" bold />} icon={<Layers className="w-5 h-5" />} tone="blue" context="الفوسفات · الصيانة · الذهبي · الشت داون" />
        <KpiCard label="بروفايلات أصلية" value={<Num value={originalCount} kind="int" bold />} icon={<ShieldCheck className="w-5 h-5" />} tone="emerald" context="مصدرها البذرة (seed)، بلا استنساخ" />
        <KpiCard label="نسخ مستنسخة" value={<Num value={clonedCount} kind="int" bold />} icon={<CopyPlus className="w-5 h-5" />} tone="purple" context="عبر «استنساخ» — لكل نسخة معرّف جديد" />
        <KpiCard
          label="السجلات المعروضة"
          value={<Num value={rows.length} kind="int" />}
          icon={<Layers className="w-5 h-5" />}
          tone="amber"
          context="نافذة الصفحة الحالية"
        />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="الضمانة الرابعة — أربعة بروفايلات جاهزة بدل أربعين حقلاً فارغاً" right={<RefTag>§4.4 G4</RefTag>}>
        موقع جديد يُهيَّأ باستنساخ أقرب بروفايل ثم تعديله من محرّر القواعد، لا بتعبئة أربعين حقلاً من الصفر. الاستنساخ هو الإجراء الأساسي هنا، وليس مجرد اختصار. كل بروفايل في هذا الكتالوج — الأصلي والمستنسخ — يبقى مسوّدة لا تُفعَّل مباشرة؛ التفعيل يمر عبر تفريعه إلى مجموعة قواعد نشطة (A-9).
      </Callout>

      {profilesQuery.isPending ? (
        <Callout className="shrink-0" tone="slate" title="جارٍ تحميل البروفايلات…">—</Callout>
      ) : (
        <>
          <div className="shrink-0 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {rows.map((p) => (
            <Card
              key={p.id}
              data-testid={TESTIDS.a11.row}
            data-row-key={p.id}
              title={<span className="flex items-center gap-1.5"><StatusDot tone="blue" />{p.name_ar}</span>}
              actions={
                <div className="flex items-center gap-1.5">
                  <Button data-testid={TESTIDS.a11.parameters} variant="secondary" icon={<SlidersHorizontal className="w-3.5 h-3.5" />} onClick={() => setParamsFor(p)}>المعاملات</Button>
                  <Button data-testid={TESTIDS.a11.applyToSite} variant="secondary" icon={<MapPin className="w-3.5 h-3.5" />} onClick={() => openApply(p)}>تطبيق على موقع</Button>
                  <Button data-testid={TESTIDS.a11.clone} variant="secondary" icon={<CopyPlus className="w-3.5 h-3.5" />} onClick={() => openClone(p)}>استنساخ</Button>
                </div>
              }
              footer={
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <Badge tone="amber">لم يُفعَّل</Badge>
                  {p.cloned_from_id ? (
                    <span className="text-[10px] text-slate-500">
                      مستنسخ من {profileNameById.get(p.cloned_from_id) ?? '—'}
                      {!profileNameById.has(p.cloned_from_id) && <Code>معرّف البروفايل: {p.cloned_from_id}</Code>}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">بروفايل أصلي</span>
                  )}
                  <span className="text-[10px] text-slate-400">أُنشئ <Code>{fmtDate(p.created_at)}</Code></span>
                </div>
              }
            >
              <div className="space-y-2 text-[11px]">
                <p className="text-slate-600 leading-relaxed">{p.description || <span className="text-slate-300">بلا وصف</span>}</p>
                <Stat
                  label="مجموعة القواعد"
                  value={ruleSetNameById.has(p.rule_set_id)
                    ? <span>{ruleSetNameById.get(p.rule_set_id)}</span>
                    : <span>مجموعة قواعد <Code>معرّف المجموعة: {p.rule_set_id}</Code></span>}
                />
              </div>
            </Card>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 shrink-0">
            <RowCount n={totalRowCount} label="بروفايل" />
            <Pager data-testid={TESTIDS.a11.pager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        </>
      )}

      <Modal
        data-testid={TESTIDS.a11.cloneDialog}
        open={!!cloneFor}
        onClose={() => setCloneFor(null)}
        title={`استنساخ — ${cloneFor?.name_ar ?? ''}`}
        icon={<CopyPlus className="w-4 h-4" />}
        refId="§4.4 G4"
        footer={
          <>
            <Button data-testid={TESTIDS.a11.cancelClone} variant="secondary" onClick={() => setCloneFor(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a11.confirmClone} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={confirmClone} disabled={!draftName.trim() || clone.isPending}>
              {clone.isPending ? 'جارٍ الإنشاء…' : 'إنشاء المسودة'}
            </Button>
          </>
        }
      >
        <Callout tone="slate" title="ينسخ الاستنساخ كل قواعد البروفايل المصدر">
          مجموعة القواعد كاملة تُنسخ إلى مسودة جديدة، تُفتح للتعديل في محرّر القواعد (A-10) بدل تعبئتها من الصفر.
        </Callout>
        <Field label="اسم المسودة" required>
          <Input data-testid={TESTIDS.a11.cloneName} aria-label="اسم المسودة" value={draftName} onChange={(e) => setDraftName(e.target.value)} placeholder="مثال: يوميات — عقد موسمي مخصّص" />
        </Field>
        <Field label="ملاحظة (اختياري)" hint="تُحفظ مع المسودة عند إنشائها">
          <Textarea data-testid={TESTIDS.a11.cloneReason} value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="سبب الاستنساخ أو الفرق المقصود عن البروفايل الأصل…" />
        </Field>
        {clone.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر الاستنساخ">
            {clone.error.messageAr || clone.error.messageEn}
          </Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.a11.applyDialog}
        open={!!applyFor}
        onClose={() => setApplyFor(null)}
        title={`تطبيق — ${applyFor?.name_ar ?? ''}`}
        icon={<MapPin className="w-4 h-4" />}
        refId="§2.7 · §4.4 G4"
        width="max-w-lg"
        footer={
          <>
            <Button data-testid={TESTIDS.a11.cancelApply} variant="secondary" onClick={() => setApplyFor(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.a11.confirmApply}
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={confirmApply}
              disabled={!applySiteId || !applyReason.trim() || applyProfile.isPending}
            >
              {applyProfile.isPending ? 'جارٍ التطبيق…' : 'تأكيد التطبيق'}
            </Button>
          </>
        }
      >
        <Callout tone="slate" title="يُسند البروفايل إلى موقع قائم">
          تُنسخ قواعد البروفايل إلى مسودة جديدة من مجموعة القواعد النشطة، مُعاد توجيهها إلى الموقع المختار. لا يسري
          أثرها على الاحتساب حتى تُفعَّل من محرّر القواعد (A-9)؛ والتفعيل يقتصر على الفترات المفتوحة.
        </Callout>

        {applyProfile.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر التطبيق">
            {applyProfile.error.messageAr || applyProfile.error.messageEn}
          </Callout>
        )}

        {sitesQuery.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل المواقع">
            {sitesQuery.error.messageAr || sitesQuery.error.messageEn}
          </Callout>
        )}

        <Field label="الموقع" required hint="المواقع التي لم يُسند إليها بروفايل تظهر أيضاً">
          <Select
            data-testid={TESTIDS.a11.applySite}
            aria-label="الموقع"
            value={applySiteId}
            onChange={(e) => setApplySiteId(e.target.value)}
          >
            <option value="">{sitesQuery.isPending ? 'جارٍ تحميل المواقع…' : '— اختر موقعاً —'}</option>
            {sites.map((site) => (
            <option key={site.id} value={site.id}>{site.name_ar} · {clientNameById.get(site.client_id) ?? 'عميل غير معروف'}</option>
            ))}
          </Select>
        </Field>

        {applySite && (
          <div className="rounded border border-slate-200 p-3 space-y-2 text-[11px]">
            <p className="font-bold text-slate-700 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />أثر التطبيق على «{applySite.name_ar}»
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-slate-500">البروفايل الحالي:</span>
              <Badge tone="slate">
                {applySite.profile_id ? (profileNameById.get(applySite.profile_id) ?? 'بروفايل مُسند') : 'بدون بروفايل'}
              </Badge>
              <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
              <Badge tone="blue">{applyFor?.name_ar}</Badge>
            </div>
            <p className="text-slate-600">
              قواعد البروفايل:{' '}
              {applyRuleSetQuery.data
                ? <><Num value={applyRuleSetQuery.data.rules.length} kind="int" bold /> قاعدة تُعاد توجيهها إلى هذا الموقع</>
                : 'جارٍ التحميل…'}
            </p>
            <p className="text-slate-500 leading-relaxed">
              يسري التغيير عند تفعيل المسودة من محرّر القواعد (A-9) ويخضع لقيد الفترات المفتوحة (PD-572).
            </p>
          </div>
        )}

        <Field label="سبب التطبيق" required hint="إجراء حساس ومُدقَّق (§2.7)">
          <Textarea
            data-testid={TESTIDS.a11.applyReason}
            aria-label="سبب التطبيق"
            value={applyReason}
            onChange={(e) => setApplyReason(e.target.value)}
            placeholder="سبب اختيار هذا البروفايل لهذا الموقع…"
          />
        </Field>
      </Modal>

      <Modal
        data-testid={TESTIDS.a11.parametersDialog}
        open={!!paramsFor}
        onClose={() => setParamsFor(null)}
        title={`المعاملات — ${paramsFor?.name_ar ?? ''}`}
        icon={<SlidersHorizontal className="w-4 h-4" />}
        refId="spec §5"
        width="max-w-3xl"
        footer={<Button data-testid={TESTIDS.a11.closeParameters} variant="secondary" onClick={() => setParamsFor(null)}>إغلاق</Button>}
      >
        <p className="text-[11px] text-slate-500 flex items-start gap-1"><Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />قيَم للاطلاع فقط — التعديل يتم على نسخة مستنسخة عبر محرّر القواعد (A-10).</p>
        {ruleSetQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل مجموعة القواعد">
            {ruleSetQuery.error.messageAr || ruleSetQuery.error.messageEn}
          </Callout>
        ) : templatesQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل قوالب الاحتساب">
            {templatesQuery.error.messageAr || templatesQuery.error.messageEn}
          </Callout>
        ) : ruleSetQuery.isPending || templatesQuery.isPending ? (
          <Callout tone="slate" title="جارٍ تحميل مجموعة القواعد…">—</Callout>
        ) : ruleSetQuery.data && ruleSetQuery.data.rules.length === 0 ? (
          <Callout tone="slate" title="لا توجد قواعد على هذا البروفايل بعد">—</Callout>
        ) : (
          <>
            {templatesQuery.truncated && <p className="text-[10px] text-amber-700 mb-2">القائمة مقتطعة — ضيّق البحث</p>}
            {ruleSetQuery.data?.rules.map((rule) => {
              const template = templatesQuery.data?.rows.find((t) => t.id === rule.templateId)
              return <ProfileRuleParams key={rule.id} rule={rule} template={template} />
            })}
          </>
        )}
      </Modal>
    </Page>
  )
}
