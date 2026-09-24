import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Plus, Pencil, AlertTriangle, Scale, CalendarRange } from 'lucide-react'
import {
  ADJUST_KIND_LABEL_AR,
  SPECIAL_PERIOD_SCOPE_KIND_LABEL_AR,
  createSpecialPeriodSchema,
} from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { ScreenHelp } from '../../ui/ScreenHelp'
import { R08_HELP } from './R08SpecialMonths.help'
import { fmtDate, MONTHS_AR } from '../../lib/format'
import {
  ADJUST_KINDS,
  useCreateSpecialPeriod,
  usePatternsForMonths,
  useSpecialPeriods,
  useUpdateSpecialPeriod,
} from '../../api/rostering'
import type { AdjustKind, SpecialPeriodRow } from '../../api/rostering'
import { useSites } from '../../api/org'
import { useClientNames, useDepartmentNames, usePatternNames, useSiteNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-8 «الأشهر الخاصة» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec §1.4,
 * §2.5, §4, §5; gate.md §3 check 9; PD-9, PD-64, PD-95).
 *
 * A special period is a dated WINDOW, not a month — `[valid_from, valid_to)`, half-open
 * like every other dated row in this schema. Two INDEPENDENT faces: the payroll face is
 * this row's own `(adjust_kind, adjust_value)`; the billing face resolves through the
 * client's contract unless THIS window overrides it. «س7»: every pattern length outside
 * the two the corpus confirms (12→9, 8→6) carries `unconfirmed` — a warning on the one
 * pair the customer DID confirm trains people to ignore it.
 */

/** `valid_to − 1 day`, UTC so a DST change cannot shift the boundary (PD-64). */
function lastDayOf(validToExclusive: string): string {
  const d = new Date(`${validToExclusive}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
/** The inclusive last day the user types, turned back into the stored exclusive bound. */
function exclusiveOf(inclusiveLastDay: string): string {
  const d = new Date(`${inclusiveLastDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
function monthLabel(period: string): string {
  const [y, m] = period.split('-')
  return `${MONTHS_AR[Number(m) - 1] ?? period} ${y ?? ''}`.trim()
}
/** Which calendar months `[from, lastDay]` (inclusive) spans — capped, mirrors the
 *  server's own `months_in_range` so the pattern picker asks for a month the window
 *  actually touches (BR-14 makes `GET /patterns` refuse a periodless query outright). */
function monthsTouchedBy(fromISO: string, lastDayISO: string): string[] {
  if (!fromISO || !lastDayISO) return []
  const months: string[] = []
  let cursor = `${fromISO.slice(0, 7)}-01`
  const stop = lastDayISO.slice(0, 7)
  for (let guard = 0; guard < 36; guard += 1) {
    const period = cursor.slice(0, 7)
    months.push(period)
    if (period >= stop) break
    const d = new Date(`${cursor}T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() + 1)
    cursor = d.toISOString().slice(0, 10)
  }
  return months
}

function conflictingWindowName(error: { code: string; details: Record<string, unknown> } | null | undefined): string | null {
  if (!error || error.code !== 'SpecialPeriodOverlap') return null
  const conflict = error.details['conflicting_window'] as { name_ar?: string } | undefined
  return conflict?.name_ar ?? null
}

type WindowForm = {
  name: string
  from: string
  lastDay: string
  siteId: string
  patternId: string
  adjustKind: AdjustKind
  value: string
  billingOverride: boolean
  billingKind: AdjustKind
  billingValue: string
  unconfirmed: boolean
}

const emptyWindowForm: WindowForm = {
  name: '', from: '', lastDay: '', siteId: '', patternId: '',
  adjustKind: 'ratio', value: '0.75', billingOverride: false, billingKind: 'explicit_hours', billingValue: '',
  unconfirmed: false,
}

function formFromRow(row: SpecialPeriodRow): WindowForm {
  return {
    name: row.name_ar,
    from: row.valid_from,
    lastDay: lastDayOf(row.valid_to),
    siteId: row.scope_kind === 'site' ? row.scope_ref : '',
    patternId: row.roster_pattern_id ?? '',
    adjustKind: row.adjust_kind,
    value: row.adjust_value,
    billingOverride: row.billing_adjust_kind !== null,
    billingKind: row.billing_adjust_kind ?? 'explicit_hours',
    billingValue: row.billing_adjust_value ?? '',
    unconfirmed: row.unconfirmed,
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const windowsQuery = useSpecialPeriods({ page, limit })
  const windows = windowsQuery.data?.rows ?? []

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string) => sites.find((s) => s.id === id)?.name_ar ?? '—'
  const scopeIds = useMemo(() => ({
    clients: windows.filter((w) => w.scope_kind === 'client').map((w) => w.scope_ref),
    departments: windows.filter((w) => w.scope_kind === 'department').map((w) => w.scope_ref),
    sites: windows.filter((w) => w.scope_kind === 'site').map((w) => w.scope_ref),
    patterns: windows.flatMap((w) => w.roster_pattern_id ? [w.roster_pattern_id] : []),
  }), [windows])
  const clientNames = useClientNames(scopeIds.clients)
  const departmentNames = useDepartmentNames(scopeIds.departments)
  const siteNames = useSiteNames(scopeIds.sites)
  const patternNames = usePatternNames(scopeIds.patterns)
  const scopeNameOf = (row: SpecialPeriodRow) => {
    if (row.scope_kind === 'client') return clientNames.byId.get(row.scope_ref) ?? '—'
    if (row.scope_kind === 'department') return departmentNames.byId.get(row.scope_ref) ?? '—'
    if (row.scope_kind === 'site') return siteNames.byId.get(row.scope_ref) ?? siteNameOf(row.scope_ref)
    return SPECIAL_PERIOD_SCOPE_KIND_LABEL_AR[row.scope_kind]
  }

  const createSpecialPeriod = useCreateSpecialPeriod()
  const updateSpecialPeriod = useUpdateSpecialPeriod()

  const unconfirmedCount = windowsQuery.data?.totals.unconfirmed_count ?? 0
  const overrideCount = windowsQuery.data?.totals.override_count ?? 0

  // ── the shared create/edit form ─────────────────────────────────────────
  const [editing, setEditing] = useState<SpecialPeriodRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<WindowForm>(emptyWindowForm)
  const [fieldError, setFieldError] = useState<string | null>(null)

  function openCreate() {
    createSpecialPeriod.reset()
    setEditing(null)
    setForm(emptyWindowForm)
    setFieldError(null)
    setFormOpen(true)
  }
  function openEdit(row: SpecialPeriodRow) {
    updateSpecialPeriod.reset()
    setEditing(row)
    setForm(formFromRow(row))
    setFieldError(null)
    setFormOpen(true)
  }
  function closeForm() { setFormOpen(false) }

  // Every month the window touches, not only its first: a pattern slice that starts on
  // a later month of the window is still a pattern the window can be attached to.
  const windowMonths = monthsTouchedBy(form.from, form.lastDay).join(',')
  // Debounced: the picker's own query keys would otherwise re-fire on every keystroke of
  // the date fields (and again the instant a site is chosen right after) — a window's
  // range is typed a character at a time, and firing `GET /patterns` for each partial
  // date is a request for a month that was never really asked for.
  const [pickerMonths, setPickerMonths] = useState('')
  const [pickerSite, setPickerSite] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => {
      setPickerMonths(windowMonths)
      setPickerSite(form.siteId)
    }, 200)
    return () => clearTimeout(timer)
  }, [windowMonths, form.siteId])
  // The picker depends on the site: no site, no request. The row filter also covers the
  // debounce gap, which would otherwise briefly show the PREVIOUS site's patterns.
  const patternsQuery = usePatternsForMonths({
    site: pickerSite,
    months: pickerSite && pickerMonths ? pickerMonths.split(',') : [],
  })
  const formPatterns = form.siteId && windowMonths
    ? patternsQuery.rows.filter((p) => p.scope_site_id === form.siteId)
    : []
  const patternsTruncated = patternsQuery.truncated
  const patternHint = !form.siteId
    ? 'اختر الموقع أولاً — القائمة تعرض أنماط الموقع المختار فقط'
    : !windowMonths
      ? 'حدّد تاريخ البداية وآخر يوم — القائمة تعرض أنماط الأشهر التي تغطيها النافذة'
      : !patternsQuery.isLoading && formPatterns.length === 0
        ? 'لا توجد أنماط لهذا الموقع في أشهر النافذة — فارغ = كل الأنماط ضمن النطاق'
        : 'فارغ = كل الأنماط ضمن النطاق'

  function submit() {
    const payload = {
      scope_kind: 'site' as const,
      scope_ref: form.siteId,
      valid_from: form.from,
      valid_to: exclusiveOf(form.lastDay),
      roster_pattern_id: form.patternId || null,
      adjust_kind: form.adjustKind,
      adjust_value: form.value,
      billing_adjust_kind: form.billingOverride ? form.billingKind : null,
      billing_adjust_value: form.billingOverride ? form.billingValue : null,
      name_ar: form.name.trim(),
      reason: null,
      unconfirmed: form.unconfirmed,
    }
    const parsed = createSpecialPeriodSchema.safeParse(payload)
    if (!parsed.success) {
      const onValue = parsed.error.issues.some((issue) => issue.path.includes('adjust_value'))
      const onBilling = parsed.error.issues.some((issue) => issue.path.includes('billing_adjust_value'))
      setFieldError(
        onValue || onBilling
          ? 'يجب أن تكون القيمة عدد صحيح من الثواني — عدد الثواني الناتج عن الساعات المُدخلة ليس عدداً صحيحاً'
          : 'راجع الحقول — الاسم، المدى، النطاق والقيمة إلزامية، وآخر يوم لا يسبق تاريخ البداية',
      )
      return
    }
    setFieldError(null)
    if (editing) {
      updateSpecialPeriod.mutate({ id: editing.id, body: parsed.data }, { onSuccess: () => closeForm() })
    } else {
      createSpecialPeriod.mutate(parsed.data, { onSuccess: () => closeForm() })
    }
  }

  const writeError = editing ? updateSpecialPeriod.error : createSpecialPeriod.error
  const writePending = editing ? updateSpecialPeriod.isPending : createSpecialPeriod.isPending
  const conflict = conflictingWindowName(writeError)

  const cols: Col<SpecialPeriodRow>[] = [
    {
      key: 'name', header: 'اسم النافذة', width: '170px',
      render: (w) => (
        <div>
          <div className="font-bold text-slate-800">{w.name_ar}</div>
          {w.unconfirmed && <Badge tone="amber">غير مؤكدة</Badge>}
        </div>
      ),
    },
    {
      key: 'range', header: 'المدى (حتى آخر يوم)', width: '150px',
      render: (w) => <span className="num text-[11px]"><Code>{fmtDate(w.valid_from)}</Code> – <Code>{fmtDate(lastDayOf(w.valid_to))}</Code></span>,
    },
    {
      key: 'months', header: 'الأشهر المتأثرة', width: '140px',
      render: (w) => <span className="text-[10px] text-slate-600">{w.periods_touched.map(monthLabel).join('، ')}</span>,
    },
    { key: 'scope', header: 'النطاق', width: '130px', render: (w) => <Badge tone="blue">{scopeNameOf(w)}</Badge> },
    {
      key: 'pattern', header: 'النمط', width: '90px',
      render: (w) => w.roster_pattern_id === null
        ? <Badge tone="slate">كل الأنماط</Badge>
        : <span className="font-bold">{w.roster_pattern_name_ar ?? patternNames.byId.get(w.roster_pattern_id) ?? '—'}{w.roster_pattern_code && <Code className="mr-1">{w.roster_pattern_code}</Code>}</span>,
    },
    {
      key: 'payroll', header: 'وجه الرواتب', width: '140px',
      render: (w) => <span className="text-[11px]">{ADJUST_KIND_LABEL_AR[w.adjust_kind]} <Num value={w.adjust_value} bold /></span>,
    },
    {
      key: 'billing', header: 'وجه الفوترة', width: '160px',
      render: (w) => w.billing_adjust_kind ? (
        <span className="text-[11px]"><Num value={w.billing_adjust_value ?? ''} bold /> <Badge tone="amber">تجاوز</Badge></span>
      ) : (
        <span className="text-[10px] text-slate-500">تُحسم حسب عقد العميل</span>
      ),
    },
    {
      key: 'act', header: '', width: '80px', align: 'center',
      render: (w) => <Button variant="ghost" icon={<Pencil className="w-3 h-3" />} onClick={() => openEdit(w)}>تعديل</Button>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarClock className="w-4 h-4" />}
      help={<ScreenHelp content={R08_HELP} />}
      actions={
        <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>إضافة نافذة خاصة</Button>
      }
    >
      <div className="grid grid-cols-3 gap-3 shrink-0">
        <KpiCard label="نوافذ خاصة مسجَّلة" value={<Num value={windowsQuery.data?.total_row_count ?? 0} kind="int" />} icon={<CalendarClock className="w-4 h-4" />} tone="blue" context="عبر كل المواقع" />
        <KpiCard label="نوافذ غير مؤكدة (س7)" value={<Num value={unconfirmedCount} kind="int" tone={unconfirmedCount ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={unconfirmedCount ? 'amber' : 'slate'} context="طول نمط لم يؤكده العميل" />
        <KpiCard label="نوافذ بتجاوز فوترة" value={<Num value={overrideCount} kind="int" />} icon={<Scale className="w-4 h-4" />} tone="purple" context="وجه فوترة يخالف عقد العميل" />
      </div>

      <Callout className="shrink-0" tone="amber" icon={<CalendarRange className="w-3.5 h-3.5" />} title="نافذة، لا شهر" right={<RefTag>PD-9</RefTag>}>
        رمضان يبدأ منتصف شهر وينتهي منتصف الذي يليه — شهر تقويمي واحد قد يحمل نظامي ساعات. المدى نصف مفتوح [من، إلى)، والجدول يعرض آخر يوم فعلي (المدى الحصري ناقص يوم واحد، PD-64).
      </Callout>

      <Card
        title="سجل الأشهر الخاصة" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="FR-ROS-5a" dense className="flex-1 min-h-0" bodyClass="flex-1 min-h-0 overflow-auto"
        footer={windowsQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={windowsQuery.data.total_row_count} label="نافذة" />
            <Pager page={page} limit={limit} totalRowCount={windowsQuery.data.total_row_count} onPage={setPage} />
          </div>
        )}
      >
        {windowsQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل الأشهر الخاصة" className="m-3">
            {windowsQuery.error.messageAr || windowsQuery.error.messageEn}
          </Callout>
        ) : (
          <DataTable
            cols={cols} rows={[...windows]} rowKey={(w) => w.id}
            totals={windowsQuery.data?.totals}
            totalRowCount={windowsQuery.data?.total_row_count}
            footer countLabel="نافذة" empty="لا توجد نوافذ خاصة مسجَّلة"
          />
        )}
      </Card>

      <Modal
        open={formOpen}
        onClose={closeForm}
        title={editing ? `تعديل — ${editing.name_ar}` : 'إضافة نافذة خاصة'}
        icon={<CalendarClock className="w-4 h-4" />}
        refId="FR-ROS-5a"
        width="max-w-3xl"
        footer={<><Button variant="ghost" onClick={closeForm}>إلغاء</Button><Button variant="primary" onClick={submit} disabled={writePending}>حفظ</Button></>}
      >
        {writeError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ النافذة">
            {/* The message and the conflicting window's name are two separate elements —
                appending the name onto the same text node would stop the message from
                matching an exact-text lookup against the API's own Arabic string. */}
            <div>{writeError.messageAr || writeError.messageEn}</div>
            {conflict && <div className="mt-0.5">تتداخل مع النافذة «{conflict}»</div>}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم النافذة" required className="col-span-2">
            <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="مثال: رمضان 2026 — الشيدية" />
          </Field>
          <Field label="من تاريخ" required>
            <Input type="date" numeric value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} />
          </Field>
          <Field label="آخر يوم" required hint="اليوم الأخير المشمول — يُحفظ داخلياً كـ +يوم واحد (المدى نصف مفتوح)">
            <Input type="date" numeric value={form.lastDay} onChange={(e) => setForm((f) => ({ ...f, lastDay: e.target.value }))} />
          </Field>
          <Field label="الموقع" required>
            <Select value={form.siteId} onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value, patternId: '' }))}>
              <option value="">— اختر —</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="النمط" hint={patternHint}>
            <Select value={form.patternId} disabled={!form.siteId || !windowMonths} onChange={(e) => setForm((f) => ({ ...f, patternId: e.target.value }))}>
              <option value="">كل الأنماط</option>
              {formPatterns.map((p) => <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>)}
            </Select>
            {patternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
          </Field>
          <Field label="وضع القيمة (وجه الرواتب)">
            <Segmented value={form.adjustKind} onChange={(v) => setForm((f) => ({ ...f, adjustKind: v }))} options={ADJUST_KINDS.map((k) => ({ value: k, label: ADJUST_KIND_LABEL_AR[k] }))} />
          </Field>
          <Field
            label={form.adjustKind === 'ratio' ? 'النسبة' : 'القيمة (ساعات)'}
            required
            hint={form.adjustKind === 'ratio' ? 'مثال: 0.75 تعني 75% من المطلوب المعياري' : undefined}
            error={fieldError ?? undefined}
          >
            <Input numeric value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} />
          </Field>
          <Checkbox
            className="col-span-2"
            checked={form.unconfirmed}
            onChange={(e) => setForm((f) => ({ ...f, unconfirmed: e.target.checked }))}
            label="غير مؤكد — طول نمط لم يؤكده العميل صراحةً (س7)"
          />
          <Checkbox
            className="col-span-2"
            checked={form.billingOverride}
            onChange={(e) => setForm((f) => ({ ...f, billingOverride: e.target.checked }))}
            label="تجاوز وجه الفوترة لهذه النافذة — بدل عقد العميل"
          />
          {form.billingOverride && (
            <>
              <Field label="وضع قيمة الفوترة (تجاوز)">
                <Segmented value={form.billingKind} onChange={(v) => setForm((f) => ({ ...f, billingKind: v }))} options={ADJUST_KINDS.map((k) => ({ value: k, label: ADJUST_KIND_LABEL_AR[k] }))} />
              </Field>
              <Field label="قيمة الفوترة (تجاوز)" required>
                <Input numeric value={form.billingValue} onChange={(e) => setForm((f) => ({ ...f, billingValue: e.target.value }))} />
              </Field>
            </>
          )}
        </div>
      </Modal>
    </Page>
  )
}
