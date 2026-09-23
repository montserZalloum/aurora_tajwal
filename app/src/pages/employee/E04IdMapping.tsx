import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Fingerprint, AlertTriangle, UserPlus, ShieldAlert, CheckCircle2, Link2, Building2, Ban, CalendarRange,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  IDENTIFIER_KIND_AR,
  useDismissBadgeSighting, useIdentifiers, useMapBadgeSighting, useMarkBadgeForeign,
  usePerson, usePersons, useSiteCatalogue, useUnresolvedBadges, useUpdateIdentifierValidity,
  type PersonIdentifierRow, type UnresolvedBadgeSighting,
} from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import { todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'

/**
 * E-4 «ربط معرّفات البصمة» — wired to `GET /persons/{id}/identifiers` and
 * `GET /identity/unresolved-badges` (spec §4, §5).
 *
 * Case A1 as a SCREEN. One man is 82308 internally, TB121 on the Attarat device and
 * BioTime 12 at the maintenance site, and none of those numbers is derivable from
 * another. A badge is unique only within `(kind, scope, period)` — migration 0103's own
 * comment on `person_identifier_one_live_owner` — so:
 *
 *   Every value is rendered WITH ITS SCOPE. «TB121» in a column of its own is a string
 *   that identifies nobody, and «12» without its site is a BioTime enrolment number in a
 *   space that overlaps job numbers.
 *
 *   The same digits on two devices are TWO ROWS. Collapsing them to one row per kind is
 *   the obvious tidy-up, and it is what makes last January's punches resolve to whoever
 *   holds the card today.
 *
 *   `scope_site_id` is an OPAQUE id on the wire, so the name is joined from
 *   `GET /api/sites`. The prototype's `siteById()` answered `SITES[0]` for an id it did
 *   not know and would have labelled the whole queue «سمنترا» — plausibly, and wrongly.
 *
 * The person pickers search by JOB NUMBER or NAME and post the ID. A name finds people
 * but is not a key (INV-8): «سامي العموش» is two men, so a search that matches more than
 * one person offers the matches — each with its job number — and never picks for the
 * user. A picker offering «مرشحون من نفس الموقع» cannot find the man whose badge was
 * read at a site he holds no contract at (case A4).
 */

const MAP_HINT = 'إسناد إلى موظف'
const FOREIGN_HINT = 'بطاقة شركة أخرى'
const DISMISS_HINT = 'استبعاد البطاقة'
const VALIDITY_HINT = 'تعديل فترة الصلاحية'

type MapDialog = { sighting: UnresolvedBadgeSighting }
type NoteDialog = { sighting: UnresolvedBadgeSighting }
type ValidityDialog = { identifier: PersonIdentifierRow }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search] = useSearchParams()
  const routePersonId = search.get('person') ?? search.get('id') ?? undefined

  const [toolbarQuery, setToolbarQuery] = useState('')
  const [toolbarSubmitted, setToolbarSubmitted] = useState('')
  const [toolbarPickedId, setToolbarPickedId] = useState<string>()
  const [siteFilter, setSiteFilter] = useState('all')
  const { page, limit, setPage, resetPage } = usePage()

  const sites = useSiteCatalogue()
  const toolbarSearch = usePersons(
    { q: toolbarSubmitted || undefined, ...OPTION_PAGE },
    { enabled: !!toolbarSubmitted },
  )

  /**
   * Whose chains are on screen: the man the toolbar search resolved to, or the one the
   * route named. A search that returns exactly one row IS an answer; several rows (a
   * shared name, a job-number prefix) are a question — the matches are offered and
   * none of them is picked for him.
   */
  const toolbarMatches = toolbarSearch.data?.rows ?? []
  const searchedPersonId =
    toolbarMatches.length === 1
      ? toolbarMatches[0]!.id
      : toolbarMatches.some((p) => p.id === toolbarPickedId) ? toolbarPickedId : undefined
  const personId = searchedPersonId ?? routePersonId

  const chains = useIdentifiers(personId, OPTION_PAGE)
  const queue = useUnresolvedBadges(siteFilter === 'all' ? undefined : siteFilter, 'open', { page, limit })

  const mapSighting = useMapBadgeSighting(personId)
  const markForeign = useMarkBadgeForeign(personId)
  const dismissSighting = useDismissBadgeSighting(personId)
  const updateValidity = useUpdateIdentifierValidity(personId)

  const [mapDialog, setMapDialog] = useState<MapDialog | null>(null)
  const [foreignDialog, setForeignDialog] = useState<NoteDialog | null>(null)
  const [dismissDialog, setDismissDialog] = useState<NoteDialog | null>(null)
  const [validityDialog, setValidityDialog] = useState<ValidityDialog | null>(null)

  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerSubmitted, setPickerSubmitted] = useState('')
  const [candidateId, setCandidateId] = useState<string>()
  const [validFrom, setValidFrom] = useState('')
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [validTo, setValidTo] = useState('')

  /**
   * Whose chain the validity dialog is correcting. The toolbar search already carries
   * the name; a man opened from the route is read once, and only when the dialog opens
   * — `GET /persons/{id}` is audited (§2.7).
   */
  const searchedPerson = toolbarMatches.find((p) => p.id === personId)
  const openedPerson = usePerson(validityDialog && !searchedPerson ? personId : undefined)
  const chainOwner = searchedPerson ?? openedPerson.data

  const picker = usePersons({ q: pickerSubmitted || undefined, ...OPTION_PAGE }, { enabled: !!pickerSubmitted })

  const siteNames = useMemo(() => {
    const byId = new Map<string, string>()
    for (const site of sites.data?.rows ?? []) byId.set(site.id, site.name_ar)
    return byId
  }, [sites.data])

  const chainRows = chains.data?.rows ?? []
  const queueRows = queue.data?.rows ?? []
  const queueTotal = queue.data?.total_row_count ?? 0
  const liveChains = chains.data?.totals?.live_count ?? 0

  function openMap(sighting: UnresolvedBadgeSighting) {
    mapSighting.reset()
    setPickerQuery('')
    setPickerSubmitted('')
    setCandidateId(undefined)
    setValidFrom(todayIso())
    setMapDialog({ sighting })
  }

  function openForeign(sighting: UnresolvedBadgeSighting) {
    markForeign.reset()
    setNote('')
    setForeignDialog({ sighting })
  }

  function openDismiss(sighting: UnresolvedBadgeSighting) {
    dismissSighting.reset()
    setReason('')
    setDismissDialog({ sighting })
  }

  function openValidity(identifier: PersonIdentifierRow) {
    updateValidity.reset()
    setValidTo(identifier.valid_to ?? '')
    setValidityDialog({ identifier })
  }

  const chainCols: Col<PersonIdentifierRow>[] = [
    {
      key: 'kind', header: 'نوع السلسلة', width: '210px',
      render: (r) => <span className="font-semibold text-slate-700">{IDENTIFIER_KIND_AR[r.kind] ?? r.kind}</span>,
    },
    { key: 'value', header: 'القيمة', render: (r) => <Code className="font-bold">{r.value}</Code> },
    {
      key: 'scope', header: 'النطاق', sub: 'الجهاز أو الموقع',
      render: (r) => {
        if (r.scope_device_serial) return <Code>{r.scope_device_serial}</Code>
        if (r.scope_site_id) {
          const name = siteNames.get(r.scope_site_id)
          return name ? <Badge tone="blue">{name}</Badge> : <span className="text-slate-300">—</span>
        }
        return <span className="text-slate-400 text-[10px]">على مستوى الشركة</span>
      },
    },
    {
      key: 'validity', header: 'فترة الصلاحية', align: 'center', width: '190px',
      render: (r) => (
        <span className="text-[11px] flex items-center justify-center gap-1">
          <Code>{fmtDate(r.valid_from)}</Code>
          {r.valid_to
            ? <Code>{fmtDate(r.valid_to)}</Code>
            : <span className="text-emerald-600 font-semibold">مستمر</span>}
        </span>
      ),
    },
    {
      key: 'action', header: 'إجراءات', align: 'center', width: '70px',
      render: (r) => (
        <IconButton
          icon={<CalendarRange className="w-3.5 h-3.5" />}
          aria-label={VALIDITY_HINT}
          title={VALIDITY_HINT}
          onClick={() => openValidity(r)}
        />
      ),
    },
  ]

  const queueCols: Col<UnresolvedBadgeSighting>[] = [
    { key: 'badge', header: 'البطاقة', render: (r) => <Code className="font-bold">{r.raw_badge}</Code> },
    {
      key: 'device', header: 'الجهاز / الموقع',
      render: (r) => (
        <div>
          <Code>{r.device_serial}</Code>
          <div className="text-[10px] text-slate-400">
            {r.site_id ? siteNames.get(r.site_id) ?? '—' : '—'}
          </div>
        </div>
      ),
    },
    { key: 'first', header: 'أول ظهور', render: (r) => <Code className="text-[11px]">{fmtDate(r.first_seen_at)}</Code> },
    { key: 'last', header: 'آخر ظهور', render: (r) => <Code className="text-[11px]">{fmtDate(r.last_seen_at)}</Code> },
    { key: 'punches', header: 'عدد البصمات', numeric: true, render: (r) => <Num value={r.punch_count} kind="int" /> },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '120px',
      render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton icon={<UserPlus className="w-3.5 h-3.5" />} aria-label={MAP_HINT} title={MAP_HINT} onClick={() => openMap(r)} />
          <IconButton icon={<Building2 className="w-3.5 h-3.5" />} aria-label={FOREIGN_HINT} title={FOREIGN_HINT} onClick={() => openForeign(r)} />
          <IconButton icon={<Ban className="w-3.5 h-3.5" />} aria-label={DISMISS_HINT} title={DISMISS_HINT} onClick={() => openDismiss(r)} />
        </div>
      ),
    },
  ]

  const candidates = picker.data?.rows ?? []

  return (
    <Page
      screen={screen}
      icon={<Fingerprint className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموظف">
            <input
              value={toolbarQuery}
              onChange={(e) => setToolbarQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && toolbarQuery.trim()) {
                  setToolbarSubmitted(toolbarQuery.trim())
                  setToolbarPickedId(undefined)
                }
              }}
              placeholder="اسم أو رقم وظيفي…"
              aria-label="بحث برقم وظيفي أو اسم"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 w-40"
            />
          </Control>
          {toolbarSubmitted && toolbarSearch.isSuccess && toolbarMatches.length !== 1 && (
            toolbarMatches.length === 0 ? (
              <span className="text-[11px] text-slate-400">لا يوجد موظف مطابق</span>
            ) : (
              <Control label="النتائج">
                <ControlSelect
                  value={toolbarPickedId ?? ''}
                  onChange={(e) => setToolbarPickedId(e.target.value || undefined)}
                  aria-label="اختيار الموظف من نتائج البحث"
                >
                  <option value="">اختر من {toolbarMatches.length} نتيجة…</option>
                  {toolbarMatches.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name_ar} — {p.master_job_number ?? '—'}
                    </option>
                  ))}
                </ControlSelect>
              </Control>
            )
          )}
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); resetPage() }} aria-label="تصفية حسب الموقع">
              <option value="all">كل المواقع</option>
              {(sites.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {queue.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُحمَّل طابور البطاقات">
          {messageOf(queue.error)}
        </Callout>
      )}
      {chains.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُحمَّل سلاسل المعرّفات">
          {messageOf(chains.error)}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-3 gap-3">
        <KpiCard
          label="سلاسل هذا الموظف" tone="blue" icon={<Link2 className="w-4 h-4" />}
          value={<Num value={chains.data?.total_row_count ?? 0} kind="int" />} context="صفّ لكل سلسلة لكل فترة (A1)"
        />
        <KpiCard
          label="سلاسل سارية" tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}
          value={<Num value={liveChains} kind="int" tone="good" />} context="بلا تاريخ انتهاء"
        />
        <KpiCard
          label="بطاقات غير محلولة" tone="amber" icon={<ShieldAlert className="w-4 h-4" />}
          value={<Num value={queueTotal} kind="int" tone="bad" />} context="احتسبه الخادم على كامل الطابور"
        />
      </div>

      <Callout
        className="shrink-0"
        tone="blue"
        icon={<Fingerprint className="w-4 h-4" />}
        title="الرقم بلا نطاقه لا يدلّ على أحد"
        right={<RefTag>FR-EMP-1 / §3.5</RefTag>}
      >
        تفرَّد البطاقة ضمن (النوع، النطاق، الفترة) لا على مستوى النظام: قد تعود الأرقام نفسها لأشخاص
        مختلفين على أجهزة مختلفة، ومعرّفات ساعة البصمة فضاء منفصل عن الأرقام الوظيفية. لذلك يظهر
        النطاق بجانب كل قيمة، ويُغلق الصفّ ويُفتح صفّ جديد عند إعادة تسليم البطاقة — ولا يُحرَّر رقم
        بطاقة في مكانه أبداً، فذلك يعيد كتابة تاريخ كل بصمة حُلَّت عبره.
      </Callout>

      <Card
        className="shrink-0"
        title="خريطة البطاقات ← الجهاز/الموقع ← الرقم الوظيفي"
        icon={<Link2 className="w-3.5 h-3.5" />}
        refId="FR-EMP-1"
        bodyClass="p-0"
        footer={<RowCount n={chains.data?.total_row_count ?? 0} label="معرّف" />}
      >
        <DataTable
          cols={chainCols}
          rows={chainRows}
          rowKey={(r) => r.id}
          rowTone={(r) => (r.valid_to ? 'muted' : undefined)}
          totals={chains.data?.totals}
          totalRowCount={chains.data?.total_row_count}
          empty={
            !personId
              ? 'ابحث برقم وظيفي أو اسم لعرض سلاسل معرّفات الموظف'
              : chains.isPending ? 'جارٍ التحميل…' : 'لا توجد معرّفات مسجَّلة لهذا الموظف'
          }
        />
      </Card>

      <Card
        className="shrink-0"
        title="بطاقات غير محلولة — شوهدت على جهاز ولم تُطابق أي موظف"
        icon={<ShieldAlert className="w-3.5 h-3.5" />}
        refId="PRD-INV-8"
        bodyClass="p-0"
        footer={
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center justify-between gap-2">
              <RowCount n={queueTotal} label="بطاقة غير محلولة" />
              <Pager page={page} limit={limit} totalRowCount={queueTotal} onPage={setPage} />
            </span>
            <span className="text-[10px] text-slate-500">الترتيب من الخادم — الأكثر بصمات أولاً</span>
          </span>
        }
      >
        <DataTable
          cols={queueCols}
          rows={queueRows}
          rowKey={(r) => r.id}
          totals={queue.data?.totals}
          totalRowCount={queue.data?.total_row_count}
          empty={queue.isPending ? 'جارٍ التحميل…' : 'لا توجد بطاقات غير محلولة حالياً'}
        />
      </Card>

      {/* ── map a sighting to a person ─────────────────────────────────── */}
      <Modal
        open={!!mapDialog}
        onClose={() => setMapDialog(null)}
        title={mapDialog ? `إسناد البطاقة ${mapDialog.sighting.raw_badge} إلى موظف` : ''}
        icon={<UserPlus className="w-4 h-4 text-blue-400" />}
        refId={mapDialog?.sighting.device_serial}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">
              الصلاحية تبدأ من التاريخ الذي تختاره — لا من أول ظهور للبطاقة.
            </span>
            <Button variant="secondary" onClick={() => setMapDialog(null)}>إلغاء</Button>
            <Button
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={!candidateId || !validFrom || mapSighting.isPending}
              onClick={() => {
                if (!mapDialog || !candidateId || !validFrom) return
                mapSighting.mutate(
                  { sightingId: mapDialog.sighting.id, person_id: candidateId, valid_from: validFrom },
                  { onSuccess: () => setMapDialog(null) },
                )
              }}
            >
              تأكيد الإسناد
            </Button>
          </>
        }
      >
        {mapDialog && (
          <>
            {mapSighting.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الإسناد">
                {messageOf(mapSighting.error)}
              </Callout>
            )}

            <div className="grid grid-cols-4 gap-2">
              <Stat label="الجهاز" value={<Code>{mapDialog.sighting.device_serial}</Code>} />
              <Stat
                label="الموقع"
                value={mapDialog.sighting.site_id ? siteNames.get(mapDialog.sighting.site_id) ?? '—' : '—'}
              />
              <Stat label="أول ظهور" value={<Code>{fmtDate(mapDialog.sighting.first_seen_at)}</Code>} />
              <Stat label="عدد البصمات" value={<Num value={mapDialog.sighting.punch_count} kind="int" />} />
            </div>

            <Field label="بحث برقم وظيفي أو اسم" hint="الاسم يساعد في البحث لكنه ليس مفتاحاً — تحقّق من الرقم الوظيفي قبل الإسناد (INV-8)">
              <Input
                value={pickerQuery}
                aria-label="بحث برقم وظيفي أو اسم"
                placeholder="اكتب الرقم الوظيفي أو الاسم ثم Enter"
                onChange={(e) => setPickerQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && pickerQuery.trim()) setPickerSubmitted(pickerQuery.trim())
                }}
              />
            </Field>

            <div>
              <div className="text-[10px] font-bold text-slate-500 mb-1">نتائج البحث</div>
              <div className="space-y-1 max-h-56 overflow-y-auto">
                {candidates.length === 0 && (
                  <div className="text-[11px] text-slate-400 p-2">لا نتائج بعد — ابحث برقم وظيفي أو اسم.</div>
                )}
                {candidates.map((p) => (
                  <label
                    key={p.id}
                    className={cn(
                      'flex items-center gap-2 border rounded p-2 cursor-pointer transition',
                      candidateId === p.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50',
                    )}
                    onClick={() => setCandidateId(p.id)}
                  >
                    <input
                      type="radio"
                      name="e4-candidate"
                      checked={candidateId === p.id}
                      onChange={() => setCandidateId(p.id)}
                      className="w-3.5 h-3.5 text-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        <span>{p.name_ar}</span>
                        <Code className="text-slate-500 font-normal">{p.master_job_number ?? '—'}</Code>
                      </div>
                      <div className="text-[10px] text-slate-500 flex flex-wrap gap-1">
                        {p.sites.map((id) => <span key={id}>{siteNames.get(id) ?? id}</span>)}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <Field label="سريان من" required hint="اختيار بشري — تأريخ البطاقة إلى أول ظهورها يمنح بصمات حاملها السابق لصاحبها الجديد">
              <Input
                type="date"
                numeric
                aria-label="سريان من"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
          </>
        )}
      </Modal>

      {/* ── another company's badge ────────────────────────────────────── */}
      <Modal
        open={!!foreignDialog}
        onClose={() => setForeignDialog(null)}
        title={foreignDialog ? `البطاقة ${foreignDialog.sighting.raw_badge} تعود لشركة أخرى` : ''}
        icon={<Building2 className="w-4 h-4 text-amber-400" />}
        footer={
          <>
            <Button variant="secondary" onClick={() => setForeignDialog(null)}>إلغاء</Button>
            <Button
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={markForeign.isPending}
              onClick={() => {
                if (!foreignDialog) return
                markForeign.mutate(
                  { sightingId: foreignDialog.sighting.id, note: note.trim() || null },
                  { onSuccess: () => setForeignDialog(null) },
                )
              }}
            >
              تأكيد
            </Button>
          </>
        }
      >
        {foreignDialog && (
          <>
            {markForeign.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الإجراء">
                {messageOf(markForeign.error)}
              </Callout>
            )}
            <Callout tone="slate" title="الصفّ يبقى ولا يُستبعد">
              البطاقة نفسها ستعود غداً، وعدد مرات ظهورها هو ما يُحرِّك قرار نقل الجهاز.
            </Callout>
            <Field label="ملاحظة">
              <Textarea aria-label="ملاحظة" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </>
        )}
      </Modal>

      {/* ── dismiss: the one action that ends the evidence ─────────────── */}
      <Modal
        open={!!dismissDialog}
        onClose={() => setDismissDialog(null)}
        title={dismissDialog ? `استبعاد البطاقة ${dismissDialog.sighting.raw_badge}` : ''}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="PD-44"
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">
              {reason.trim().length === 0 ? 'السبب إلزامي — الاستبعاد ينهي الدليل.' : ''}
            </span>
            <Button variant="secondary" onClick={() => setDismissDialog(null)}>إلغاء</Button>
            <Button
              variant="danger"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={reason.trim().length === 0 || dismissSighting.isPending}
              onClick={() => {
                if (!dismissDialog || !reason.trim()) return
                dismissSighting.mutate(
                  { sightingId: dismissDialog.sighting.id, reason: reason.trim() },
                  { onSuccess: () => setDismissDialog(null) },
                )
              }}
            >
              تأكيد الاستبعاد
            </Button>
          </>
        }
      >
        {dismissDialog && (
          <>
            {dismissSighting.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الاستبعاد">
                {messageOf(dismissSighting.error)}
              </Callout>
            )}
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="هذا الإجراء ينهي الدليل">
              <span className="flex items-center gap-1">
                خلف هذه البطاقة <Num value={dismissDialog.sighting.punch_count} kind="int" bold /> بصمة
                لن ينظر فيها أحد بعد الاستبعاد. «تمّ» ليست إجابة تُقرأ بعد سنة.
              </span>
            </Callout>
            <Field label="السبب" required>
              <Textarea aria-label="السبب" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </>
        )}
      </Modal>

      {/* ── correct a chain's validity (validity only) ─────────────────── */}
      <Modal
        open={!!validityDialog}
        onClose={() => setValidityDialog(null)}
        title={validityDialog ? `تعديل صلاحية ${validityDialog.identifier.value}` : ''}
        icon={<CalendarRange className="w-4 h-4 text-blue-400" />}
        refId="PUT /identifiers/{id}"
        footer={
          <>
            <Button variant="secondary" onClick={() => setValidityDialog(null)}>إلغاء</Button>
            <Button
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={updateValidity.isPending}
              onClick={() => {
                if (!validityDialog) return
                updateValidity.mutate(
                  {
                    identifierId: validityDialog.identifier.id,
                    valid_from: validityDialog.identifier.valid_from,
                    valid_to: validTo || null,
                  },
                  { onSuccess: () => setValidityDialog(null) },
                )
              }}
            >
              تأكيد
            </Button>
          </>
        }
      >
        {validityDialog && (
          <>
            {updateValidity.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم التعديل">
                {messageOf(updateValidity.error)}
              </Callout>
            )}
            <Stat
              label="الموظف"
              value={
                chainOwner ? (
                  <span className="flex items-center gap-1.5">
                    <span>{chainOwner.name_ar}</span>
                    <Code className="text-slate-500 font-normal">{chainOwner.master_job_number ?? '—'}</Code>
                  </span>
                ) : openedPerson.isPending && personId ? 'جارٍ التحميل…' : '—'
              }
            />
            <Callout tone="slate" title="المدى فقط — لا النوع ولا القيمة ولا النطاق">
              إعادة تسليم البطاقة تُغلق هذه الفترة وتفتح فترة جديدة؛ تحرير الرقم في مكانه يعيد كتابة
              تاريخ كل بصمة حُلَّت عبر هذا الصفّ.
            </Callout>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="النوع" value={IDENTIFIER_KIND_AR[validityDialog.identifier.kind] ?? validityDialog.identifier.kind} />
              <Stat
                label="النطاق"
                value={
                  validityDialog.identifier.scope_device_serial
                    ? <Code>{validityDialog.identifier.scope_device_serial}</Code>
                    : validityDialog.identifier.scope_site_id
                      ? siteNames.get(validityDialog.identifier.scope_site_id) ?? '—'
                      : 'على مستوى الشركة'
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="سريان من" value={<Code>{fmtDate(validityDialog.identifier.valid_from)}</Code>} />
              <Field label="سريان حتى" hint="اتركه فارغاً ليبقى المدى مفتوحاً">
                <Input
                  type="date"
                  numeric
                  aria-label="سريان حتى"
                  value={validTo}
                  onChange={(e) => setValidTo(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}
      </Modal>
    </Page>
  )
}
