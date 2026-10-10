import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  MapPinned, Plus, Search, Building2, Users, MapPin, History, CheckCircle2, XCircle,
  DoorClosed, AlertTriangle, Lock, Layers, ArrowLeft,
} from 'lucide-react'
import { closeDepartmentSchema, createDepartmentSchema, createSiteSchema, updateDepartmentSchema } from '@tajwal/contracts'
import type { PriceListRow, PriceListStatus } from '@tajwal/contracts'
import { Page, Control, Timeline, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, StatusDot, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Toggle, Stat, ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Drawer, Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { businessToday } from '../../lib/business-date'
import { useFlash } from '../../lib/use-flash'
import { useMe } from '../../api/auth'
import {
  useCloseDepartment, useClients, useCommercialContracts, useCreateDepartment, useCreateSite, useDepartments,
  usePriceListsOfContracts, useSites, useUpdateDepartment,
} from '../../api/org'
import type { DepartmentRow, SiteRow } from '../../api/org'
import { useSiteProfiles, useApplySiteProfile } from '../../api/site-profiles'
import { usePage } from '../../api/query-plumbing'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-2 «المواقع والأقسام» (spec §4 · §5, gate.md §3 check 8).
 *
 * The screen turns on one sentence: **a department is a DATED entity.** It is never
 * deleted (INV-10) — closing sets `closed_on` and KEEPS the row, because rostering needs
 * the department that was live on the day and not the one that is live now — and a
 * department that closes and comes back is a NEW row in the same explicit series. So
 * the as-of list holds one of that pair or the other and never both, the rows are keyed
 * on `id`, and «الكل» asks the SERVER for the closed rows rather than
 * filtering an array the page already had.
 *
 * Closing is sensitive (§5.8): the reason lands in the audit event with the actor, and
 * the answer to "why did Cementra stop having a production department in May?" is written
 * at the moment somebody knows it or it is never written. `headcount` is `count(*)` over
 * live contracts, computed by the server as of the list's own date — never re-derived
 * here, because the browser has no contracts.
 */

const SITE_TONES: Tone[] = ['slate', 'blue', 'emerald', 'red', 'amber', 'purple', 'orange', 'cyan', 'pink']
const toneOf = (tone: string | null): Tone =>
  SITE_TONES.includes((tone ?? '') as Tone) ? ((tone ?? 'slate') as Tone) : 'slate'

type DeptFilter = 'الكل' | 'مفتوحة' | 'مغلقة'

/**
 * `createSiteSchema.safeParse` issue → the field's Arabic message (spec §5 of the
 * brief). Keyed by `issue.path[0]` because every field but the geo pair fails on its
 * own — `geo_lng` carries a SECOND meaning, the `refineGeoPair` custom issue, handled
 * separately below rather than folded into this table.
 */
const SITE_FIELD_ERROR_AR: Record<string, string> = {
  client_id: 'اختر العميل',
  code: 'الرمز مطلوب: حروف وأرقام لاتينية، نقطة، شرطة أو شرطة سفلية (حتى 40 حرفاً)',
  name_ar: 'اسم الموقع بالعربية مطلوب',
  name_en: 'حتى 200 حرف',
  geo_label: 'حتى 200 حرف',
  geo_lat: 'خط العرض بين -90 و90 بست منازل عشرية كحد أقصى',
  geo_lng: 'خط الطول بين -180 و180 بست منازل عشرية كحد أقصى',
}
const GEO_PAIR_ERROR_AR = 'خط العرض وخط الطول يُدخلان معاً أو يُتركان معاً'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const asOf = useMemo(() => businessToday(), [])

  const [query, setQuery] = useState('')
  const [selectedSiteId, setSelectedSiteId] = useState<string>()
  const [deptFilter, setDeptFilter] = useState<DeptFilter>('الكل')
  const [drawerDeptId, setDrawerDeptId] = useState<string>()
  const sitesPage = usePage('sites')
  const departmentsPage = usePage('departments')

  const siteRequest = query.trim()
    ? { page: 1, limit: 500 }
    : { page: sitesPage.page, limit: sitesPage.limit }
  const sitesQuery = useSites(siteRequest)
  const sites = useMemo(() => {
    const rows = sitesQuery.data?.rows ?? []
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return rows
    return rows.filter((site) =>
      [site.code, site.name_ar, site.name_en, site.geo_label]
        .filter((value): value is string => value !== null)
        .some((value) => value.toLocaleLowerCase().includes(needle)),
    )
  }, [query, sitesQuery.data?.rows])
  const siteTotalRowCount = query.trim() ? sites.length : sitesQuery.data?.total_row_count ?? 0
  const selectedSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0]

  // «الكل» and «مغلقة» need the closed rows, and the closed rows live on the server's
  // side of the as-of predicate — a page that filters what it already has shows nothing.
  const includeClosed = deptFilter !== 'مفتوحة'
  const departmentsQuery = useDepartments(selectedSite?.id, {
    page: departmentsPage.page,
    limit: departmentsPage.limit,
    asOf,
    includeClosed,
  })
  const departments = useMemo(() => {
    const rows = departmentsQuery.data?.rows ?? []
    if (deptFilter === 'مفتوحة') return rows.filter((department) => department.closed_on === null)
    if (deptFilter === 'مغلقة') return rows.filter((department) => department.closed_on !== null)
    return rows
  }, [departmentsQuery.data?.rows, deptFilter])
  const departmentTotalRowCount = deptFilter === 'الكل'
    ? departmentsQuery.data?.total_row_count ?? 0
    : departments.length

  const drawerDept = departments.find((d) => d.id === drawerDeptId)

  // The price lists a department may bill against instead of the contract's own: the
  // ones hanging under a version of the site's client's contract chain — the same source
  // A-1's picker reads (`price_list.commercial_contract_id`, 0102). One read per version,
  // only while a site is selected; the table's «تجاوز قائمة الأسعار» column and the
  // drawer's picker both show the stored name, never the ULID.
  const clientContracts = useCommercialContracts(selectedSite?.client_id)
  const clientContractIds = useMemo(
    () => (clientContracts.data?.rows ?? []).map((version) => version.id),
    [clientContracts.data],
  )
  const clientPriceLists = usePriceListsOfContracts(clientContractIds)
  const priceListCode = (listId: string) => clientPriceLists.rows.find((list) => list.id === listId)?.name_ar ?? listId

  const createDepartment = useCreateDepartment()
  const updateDepartment = useUpdateDepartment()
  const closeDepartment = useCloseDepartment()
  const createSite = useCreateSite()
  const { message: saved, flash } = useFlash()

  // `org.site.create` is narrower than `org.site.read`, which is all the route
  // itself needs (`nav/screens.ts`): only super_admin and project_manager hold it
  // (`matrix.ts`), while site_manager and several read-only roles can still open
  // this screen. A «موقع جديد» button that always 403s is not a button.
  const meQuery = useMe()
  const canCreateSite = meQuery.data?.permissions.includes('org.site.create') ?? false

  // Archived clients are asked for on purpose: a site whose client has ENDED still has
  // to say the client's name in the table and the detail card, not a ULID. The «موقع
  // جديد» picker below offers the live ones only.
  const clientsQuery = useClients({ page: 1, limit: 500, includeArchived: true })
  const allClients = clientsQuery.data?.rows ?? []
  const clients = allClients.filter((c) => !c.archived_at)
  /** `site.client_id` → the client's Arabic name; the id itself until the list has answered. */
  const clientName = (clientId: string) => allClients.find((c) => c.id === clientId)?.name_ar ?? clientId
  // A role without `rules.site_profile.read` gets a 403 here; the picker just falls
  // back to «بدون بروفايل» rather than blocking the rest of the form (§4 of the brief).
  const siteProfilesQuery = useSiteProfiles({ page: 1, limit: 500 })
  const siteProfiles = siteProfilesQuery.data?.rows ?? []
  const profileNameById = useMemo(
    () => new Map(siteProfiles.map((profile) => [profile.id, profile.name_ar] as const)),
    [siteProfiles],
  )
  const profileName = (profileId: string | null) =>
    profileId ? (profileNameById.get(profileId) ?? null) : null

  // ── assign a profile to an EXISTING site (E2E-R02-001) ───────────────────────
  //
  // The create form has always been able to pick a profile; a site that already
  // exists could not be given one (Run 02's ATR stayed `profile_id` null). The same
  // `POST /site-profiles/{id}/apply` A-11 uses is the path: it copies the profile's
  // rules onto a draft and points `site.profile_id` at it, with a reason.
  const canApplyProfile = meQuery.data?.permissions.includes('rules.site_profile.apply') ?? false
  const applyProfile = useApplySiteProfile()
  const [profileOpen, setProfileOpen] = useState(false)
  const [pProfileId, setPProfileId] = useState('')
  const [pReason, setPReason] = useState('')
  const pProfile = siteProfiles.find((profile) => profile.id === pProfileId)

  function openChangeProfile() {
    if (!selectedSite) return
    setPProfileId(selectedSite.profile_id ?? '')
    setPReason('')
    applyProfile.reset()
    setProfileOpen(true)
  }

  function submitChangeProfile() {
    if (!selectedSite || !pProfileId || !pReason.trim()) return
    applyProfile.mutate(
      { profileId: pProfileId, siteId: selectedSite.id, reason: pReason.trim() },
      {
        onSuccess: () => {
          setProfileOpen(false)
          flash(`أُسند البروفايل إلى موقع «${selectedSite.name_ar}»`)
        },
      },
    )
  }

  // ── new site ────────────────────────────────────────────────────────────────
  const [siteOpen, setSiteOpen] = useState(false)
  const [sClientId, setSClientId] = useState('')
  const [sCode, setSCode] = useState('')
  const [sNameAr, setSNameAr] = useState('')
  const [sNameEn, setSNameEn] = useState('')
  const [sGeoLabel, setSGeoLabel] = useState('')
  const [sGeoLat, setSGeoLat] = useState('')
  const [sGeoLng, setSGeoLng] = useState('')
  const [sProfileId, setSProfileId] = useState('')
  const [sFieldErrors, setSFieldErrors] = useState<Record<string, string | undefined>>({})

  function openNewSite() {
    setSClientId(selectedSite?.client_id ?? '')
    setSCode(''); setSNameAr(''); setSNameEn(''); setSGeoLabel('')
    setSGeoLat(''); setSGeoLng(''); setSProfileId('')
    setSFieldErrors({})
    createSite.reset()
    setSiteOpen(true)
  }

  function submitNewSite() {
    const candidate = {
      client_id: sClientId,
      code: sCode,
      name_ar: sNameAr,
      name_en: sNameEn === '' ? null : sNameEn,
      geo_label: sGeoLabel === '' ? null : sGeoLabel,
      geo_lat: sGeoLat.trim() === '' ? null : sGeoLat.trim(),
      geo_lng: sGeoLng.trim() === '' ? null : sGeoLng.trim(),
      profile_id: sProfileId === '' ? null : sProfileId,
      // No `timezone`, no `tone`: `createSiteSchema` fills `timezone` with its own
      // default ('Asia/Amman' — org.ts) and `tone` with `null`. Hard-coding either
      // here would be a second copy of a default the contract already owns.
    }
    const parsed = createSiteSchema.safeParse(candidate)
    if (!parsed.success) {
      const errors: Record<string, string | undefined> = {}
      for (const issue of parsed.error.issues) {
        const path = String(issue.path[0] ?? '')
        // `refineGeoPair`'s own issue lands on `geo_lng` with `code: 'custom'` — a
        // different sentence than the plain range refusal that key otherwise gets.
        errors[path] = path === 'geo_lng' && issue.code === 'custom'
          ? GEO_PAIR_ERROR_AR
          : (SITE_FIELD_ERROR_AR[path] ?? 'قيمة غير صالحة')
      }
      setSFieldErrors(errors)
      return
    }
    // `site.code` is UNIQUE across every client (0101:108). The server answers a
    // collision with 409 `SiteCodeExists` (mapped onto the code field in `onError`
    // below), but the list this page already loaded catches the common case — a
    // code that is already on screen — without the round trip. Archived sites are
    // not in this list, so the server's refusal stays the authority.
    const codeTaken = sites.some((s) => s.code.trim() === parsed.data.code.trim())
    if (codeTaken) {
      setSFieldErrors({ code: 'رمز الموقع مستخدم من قبل' })
      return
    }
    setSFieldErrors({})
    createSite.mutate(parsed.data, {
      onSuccess: (row) => {
        setSiteOpen(false)
        // The search filter must not hide the row the user just created.
        setQuery('')
        setSelectedSiteId(row.id)
        flash(`تم إنشاء الموقع «${row.name_ar}»`)
      },
      onError: (err) => {
        if (err.code === 'SiteCodeExists') {
          setSFieldErrors((prev) => ({ ...prev, code: err.messageAr || err.messageEn }))
        }
      },
    })
  }

  // ── new department ─────────────────────────────────────────────────────────
  const [newOpen, setNewOpen] = useState(false)
  const [dNameAr, setDNameAr] = useState('')
  const [dNameEn, setDNameEn] = useState('')
  const [dCostCentre, setDCostCentre] = useState('')
  const [dOpenedOn, setDOpenedOn] = useState('')
  const [dOutside, setDOutside] = useState(false)
  const [dFormError, setDFormError] = useState<string>()
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenOpenedOn, setReopenOpenedOn] = useState('')

  function openNewDepartment() {
    setDNameAr(''); setDNameEn(''); setDCostCentre(''); setDOpenedOn('')
    setDOutside(false); setDFormError(undefined)
    createDepartment.reset()
    setNewOpen(true)
  }

  function submitNewDepartment() {
    if (!selectedSite) return
    const parsed = createDepartmentSchema.safeParse({
      site_id: selectedSite.id,
      name_ar: dNameAr,
      name_en: dNameEn === '' ? null : dNameEn,
      opened_on: dOpenedOn,
      outside_base_contract: dOutside,
      // A REFERENCE to a price list, never a typed rate: there is no JOD-per-hour column
      // on `department` and there never was (FR-BIL-9 — work outside the base contract
      // bills against a work package at a list the client agreed to, and A-4 owns those).
      price_list_override_id: null,
      cost_centre: dCostCentre === '' ? null : dCostCentre,
    })
    if (!parsed.success) {
      setDFormError('اسم القسم وتاريخ الفتح مطلوبان')
      return
    }
    setDFormError(undefined)
    createDepartment.mutate(parsed.data, { onSuccess: () => setNewOpen(false) })
  }

  // ── close (sensitive, §5.8) ────────────────────────────────────────────────
  const [closeOpen, setCloseOpen] = useState(false)
  const [closedOn, setClosedOn] = useState('')
  const [closeReason, setCloseReason] = useState('')
  const [closeFormError, setCloseFormError] = useState<string>()

  function openClose() {
    setClosedOn(''); setCloseReason(''); setCloseFormError(undefined)
    closeDepartment.reset()
    setCloseOpen(true)
  }

  function submitClose() {
    if (!drawerDept || drawerDept.closed_on !== null) return
    const parsed = closeDepartmentSchema.safeParse({ closed_on: closedOn, reason: closeReason.trim() })
    if (!parsed.success) {
      setCloseFormError('سبب الإغلاق إلزامي ولا يقلّ عن ثلاثة أحرف، وتاريخ الإغلاق مطلوب')
      return
    }
    setCloseFormError(undefined)
    closeDepartment.mutate(
      { id: drawerDept.id, siteId: drawerDept.site_id, body: parsed.data },
      {
        onSuccess: () => {
          setCloseOpen(false)
          setDrawerDeptId(undefined)
        },
      },
    )
  }

  // ── the tables ─────────────────────────────────────────────────────────────

  const siteCols: Col<SiteRow>[] = [
    {
      key: 'name', header: 'الموقع', sticky: true,
      render: (s) => (
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot tone={toneOf(s.tone)} />
          <div className="min-w-0">
            <div className="font-bold text-slate-800 truncate">{s.name_ar}</div>
            {s.name_en && <div className="text-[10px] text-slate-400 num truncate">{s.name_en}</div>}
          </div>
        </div>
      ),
    },
    { key: 'code', header: 'الرمز', render: (s) => <Code>{s.code}</Code> },
    {
      key: 'geo', header: 'الموقع الجغرافي',
      render: (s) => s.geo_label
        ? <span className="text-[11px] text-slate-600">{s.geo_label}</span>
        : <span className="text-slate-300">—</span>,
    },
    {
      key: 'client', header: 'العميل',
      render: (s) => <span className="text-[11px] text-slate-600 truncate" title={s.client_id}>{clientName(s.client_id)}</span>,
    },
  ]

  const deptCols: Col<DepartmentRow>[] = [
    {
      key: 'name', header: 'القسم', sticky: true,
      render: (d) => (
        <div>
          <div className="font-semibold text-slate-800">{d.name_ar}</div>
          {d.cost_centre
            ? <div className="text-[10px] text-slate-400 num">{d.cost_centre}</div>
            : <div className="text-[10px] text-slate-300">بلا مركز تكلفة</div>}
        </div>
      ),
    },
    { key: 'period', header: 'الفترة', render: (d) => <span><Code>{fmtDate(d.opened_on)}</Code> → <Code>{d.closed_on ? fmtDate(d.closed_on) : 'مفتوحة'}</Code></span> },
    {
      key: 'close', header: 'إغلاق القسم',
      render: (d) => d.closed_on
        ? (
          <span className="flex items-center gap-1 text-red-600 font-semibold">
            <DoorClosed className="w-3 h-3" />
            <Code>{fmtDate(d.closed_on)}</Code>
            <Badge tone="slate">مغلق</Badge>
          </span>
        )
        : <Badge tone="emerald" dot>مفتوح</Badge>,
    },
    {
      key: 'outside', header: 'خارج العقد الأساسي', align: 'center',
      render: (d) => d.outside_base_contract
        ? <Badge tone="orange" dot>نعم</Badge>
        : <span className="text-slate-300">—</span>,
    },
    {
      key: 'override', header: 'تجاوز قائمة الأسعار',
      render: (d) => d.price_list_override_id
        ? <span title={d.price_list_override_id} className="text-[10px]">{priceListCode(d.price_list_override_id)}</span>
        : <span className="text-slate-300 text-[11px]">قائمة العقد</span>,
    },
    { key: 'hc', header: 'القوى العاملة', numeric: true, render: (d) => <Num value={d.headcount} kind="int" /> },
  ]

  const outsideCount = departmentsQuery.data?.totals.outside_base_contract_count ?? 0

  return (
    <Page
      screen={screen}
      icon={<MapPinned className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {saved && (
            <span data-testid={TESTIDS.toast} className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />{saved}
            </span>
          )}
          {canCreateSite && (
            <Button data-testid={TESTIDS.a2.addSite} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewSite}>
              موقع جديد
            </Button>
          )}
          <Button
            data-testid={TESTIDS.a2.departments}
            variant="primary" icon={<Plus className="w-3.5 h-3.5" />}
            disabled={!selectedSite} onClick={openNewDepartment}
          >
            قسم جديد
          </Button>
        </div>
      }
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              data-testid={TESTIDS.a2.siteSearch}
              value={query} onChange={(e) => { setQuery(e.target.value); sitesPage.resetPage() }}
              placeholder="اسم الموقع، الموقع الجغرافي…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44"
            />
          </Control>
          <span className="mr-auto" />
          {sitesQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card
          title="المواقع" icon={<MapPinned className="w-3.5 h-3.5" />} refId="§3.2.1"
          className="w-[420px] shrink-0" bodyClass="p-0"
          footer={
            <div className="flex items-center justify-between gap-2">
              <RowCount n={siteTotalRowCount} label="موقع" />
              <Pager
                data-testid={TESTIDS.a2.pager}
                page={sitesPage.page}
                limit={sitesPage.limit}
                totalRowCount={siteTotalRowCount}
                onPage={sitesPage.setPage}
              />
            </div>
          }
        >
          {sitesQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل المواقع" className="m-3">
              {sitesQuery.error.messageAr || sitesQuery.error.messageEn}
            </Callout>
          ) : sites.length === 0 ? (
            <EmptyState
              title="لا توجد مواقع"
              hint={sitesQuery.isPending ? 'جارٍ التحميل…' : 'جرّب تعديل البحث.'}
            />
          ) : (
            <DataTable rowTestId={TESTIDS.a2.row}
              cols={siteCols} rows={sites} rowKey={(s) => s.id}
              onRowClick={(s) => { setSelectedSiteId(s.id); setDrawerDeptId(undefined); departmentsPage.resetPage() }}
              selectedKey={selectedSite?.id}
              totals={sitesQuery.data?.totals}
              totalRowCount={siteTotalRowCount}
            />
          )}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={
              <span className="flex items-center gap-2">
                <StatusDot tone={toneOf(selectedSite?.tone ?? null)} />
                {selectedSite?.name_ar ?? '—'}
              </span>
            }
            icon={<Building2 className="w-3.5 h-3.5" />}
            refId="§3.2.1"
            actions={selectedSite && (
              <div className="flex items-center gap-2">
                <Code className="text-[11px]">{selectedSite.code}</Code>
                {canApplyProfile && (
                  <Button
                    data-testid={TESTIDS.a2.changeProfile}
                    variant="secondary"
                    icon={<Layers className="w-3.5 h-3.5" />}
                    onClick={openChangeProfile}
                  >
                    تغيير البروفايل
                  </Button>
                )}
              </div>
            )}
          >
            <div className="grid grid-cols-6 gap-3">
              <Stat label="العميل" value={selectedSite ? <span title={selectedSite.client_id}>{clientName(selectedSite.client_id)}</span> : '—'} />
              <Stat
                label="الموقع الجغرافي"
                value={
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-slate-400" />
                    {selectedSite?.geo_label ?? '—'}
                  </span>
                }
              />
              <Stat
                label="الإحداثيات"
                value={selectedSite?.geo_lat && selectedSite.geo_lng
                  ? <Code className="text-[10px]">{`${selectedSite.geo_lat} / ${selectedSite.geo_lng}`}</Code>
                  : <span className="text-slate-400">— غير مسجّلة</span>}
              />
              <Stat label="المنطقة الزمنية" value={<Code>{selectedSite?.timezone ?? '—'}</Code>} />
              <Stat
                label="بروفايل الموقع"
                value={
                  profileName(selectedSite?.profile_id ?? null)
                    ? <span>{profileName(selectedSite?.profile_id ?? null)}</span>
                    : <span className="text-slate-400">بدون بروفايل</span>
                }
              />
              <Stat label="خارج العقد الأساسي" value={<Num value={outsideCount} kind="int" tone={outsideCount > 0 ? 'bad' : 'plain'} />} />
            </div>
          </Card>

          <Card
            title={<span className="flex items-center gap-2">الأقسام<Badge tone="slate">كيان مؤرَّخ</Badge></span>}
            icon={<Users className="w-3.5 h-3.5" />}
            refId="§3.2.1"
            actions={
              <Segmented
                data-testid={TESTIDS.a2.statusFilter}
                value={deptFilter}
                onChange={(value) => { setDeptFilter(value); setDrawerDeptId(undefined); departmentsPage.resetPage() }}
                options={[
                  { value: 'الكل' as DeptFilter, label: 'الكل', testId: TESTIDS.a2.allDepartments, rowKey: 'all' },
                  { value: 'مفتوحة' as DeptFilter, label: 'مفتوحة', testId: TESTIDS.a2.openDepartments, rowKey: 'open' },
                  { value: 'مغلقة' as DeptFilter, label: 'مغلقة', testId: TESTIDS.a2.closedDepartments, rowKey: 'closed' },
                ]}
              />
            }
            bodyClass="p-0"
            footer={
              <div className="flex items-center justify-between gap-2">
                  <RowCount n={departmentTotalRowCount} label="قسم" />
                  <Pager
                    data-testid={TESTIDS.a2.pager}
                    page={departmentsPage.page}
                    limit={departmentsPage.limit}
                    totalRowCount={departmentTotalRowCount}
                  onPage={departmentsPage.setPage}
                />
              </div>
            }
          >
            {departmentsQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل أقسام الموقع" className="m-3">
                {departmentsQuery.error.messageAr || departmentsQuery.error.messageEn}
              </Callout>
            ) : departments.length === 0 ? (
              <EmptyState
                title="لا توجد أقسام"
                hint={departmentsQuery.isPending ? 'جارٍ التحميل…' : 'لم يُفتح أي قسم في هذا الموقع ضمن هذا العرض.'}
              />
            ) : (
              <DataTable rowTestId={TESTIDS.a2.row}
                cols={deptCols} rows={departments} rowKey={(d) => d.id}
                onRowClick={(d) => setDrawerDeptId(d.id)} selectedKey={drawerDeptId}
                totals={departmentsQuery.data?.totals}
                totalRowCount={departmentsQuery.data?.total_row_count}
              />
            )}
          </Card>

          {outsideCount > 0 && (
            <Callout tone="amber" icon={<XCircle className="w-3.5 h-3.5" />} title="أقسام مسعّرة خارج العقد الأساسي" right={<span className="num text-[10px]">FR-BIL-9</span>}>
              <Num value={outsideCount} kind="int" bold /> من <Num value={departmentsQuery.data?.total_row_count ?? 0} kind="int" /> قسم في هذا الموقع يُسعّر بقائمة أسعار مستقلة عن قائمة العقد — راجع «قوائم الأسعار» (A-4).
            </Callout>
          )}
        </div>
      </div>

      {/* ── the department inspector ───────────────────────────────────────── */}
      <Drawer
        data-testid={TESTIDS.a2.inspectorDialog}
        open={!!drawerDept}
        onClose={() => setDrawerDeptId(undefined)}
        title={drawerDept ? `قسم — ${drawerDept.name_ar}` : ''}
        icon={<Building2 className="w-4 h-4" />}
      >
        {drawerDept && (
          <>
          {drawerDept.closed_on !== null && (
            <Button
              data-testid={TESTIDS.a2.departmentReopen}
              variant="primary"
              onClick={() => { createDepartment.reset(); setReopenOpenedOn(''); setReopenOpen(true) }}
            >إعادة فتح القسم</Button>
          )}
          <DeptDetail
            key={drawerDept.id}
            dept={drawerDept}
            siteName={selectedSite?.name_ar}
            priceLists={clientPriceLists.rows}
            priceListsPending={clientContracts.isPending || clientPriceLists.isPending}
            priceListsError={clientContracts.error ?? clientPriceLists.error}
            saving={updateDepartment.isPending}
            error={updateDepartment.isError ? (updateDepartment.error.messageAr || updateDepartment.error.messageEn) : undefined}
            onClose={openClose}
            onSave={(outside, overrideId) => {
              if (drawerDept.closed_on !== null) return
              const parsed = updateDepartmentSchema.safeParse({
                site_id: drawerDept.site_id,
                name_ar: drawerDept.name_ar,
                name_en: drawerDept.name_en,
                opened_on: drawerDept.opened_on,
                outside_base_contract: outside,
                price_list_override_id: overrideId === '' ? null : overrideId,
                cost_centre: drawerDept.cost_centre,
              })
              if (!parsed.success) return
              updateDepartment.mutate(
                { id: drawerDept.id, siteId: drawerDept.site_id, body: parsed.data },
                {
                  // A saved edit closes the drawer, as a close does: the row it re-reads
                  // from the server is the confirmation, and a drawer left open on the
                  // old values invites a second, identical save.
                  onSuccess: (row) => {
                    setDrawerDeptId(undefined)
                    flash(`تم حفظ تغييرات القسم «${row.name_ar}»`)
                  },
                },
              )
            }}
          />
          </>
        )}
      </Drawer>

      <Modal
        data-testid={TESTIDS.a2.departmentReopenDialog}
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        title={`إعادة فتح القسم «${drawerDept?.name_ar ?? ''}»`}
        footer={<>
          <Button variant="ghost" onClick={() => setReopenOpen(false)}>إلغاء</Button>
          <Button
            data-testid={TESTIDS.a2.departmentReopenSave}
            variant="primary"
            disabled={!drawerDept || !reopenOpenedOn || createDepartment.isPending}
            onClick={() => {
              if (!drawerDept || drawerDept.closed_on === null) return
              createDepartment.mutate({
                site_id: drawerDept.site_id,
                name_ar: drawerDept.name_ar,
                name_en: drawerDept.name_en,
                opened_on: reopenOpenedOn,
                reopens_department_id: drawerDept.id,
                outside_base_contract: drawerDept.outside_base_contract,
                price_list_override_id: null,
                cost_centre: drawerDept.cost_centre,
              }, { onSuccess: () => { setReopenOpen(false); setDrawerDeptId(undefined) } })
            }}
          >حفظ</Button>
        </>}
      >
        <Field label="تاريخ الفتح الجديد" required>
          <Input data-testid={TESTIDS.a2.departmentReopenDate} type="date" numeric value={reopenOpenedOn} onChange={(event) => setReopenOpenedOn(event.target.value)} />
        </Field>
        {createDepartment.isError && <Callout tone="red" title="تعذّرت إعادة فتح القسم">{createDepartment.error.messageAr || createDepartment.error.messageEn}</Callout>}
      </Modal>

      {/* ── closing is sensitive (§5.8): the reason is part of the action ──── */}
      <Modal
        data-testid={TESTIDS.a2.closeDepartmentDialog}
        open={closeOpen} onClose={() => setCloseOpen(false)}
        title={drawerDept ? `إغلاق قسم — ${drawerDept.name_ar}` : ''}
        icon={<DoorClosed className="w-4 h-4" />}
        footer={
          <>
            <Button data-testid={TESTIDS.a2.cancel} variant="ghost" onClick={() => setCloseOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a2.save} variant="danger" onClick={submitClose} disabled={closeDepartment.isPending}>تأكيد الإغلاق</Button>
          </>
        }
      >
        {closeDepartment.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إغلاق القسم">
            {closeDepartment.error.messageAr || closeDepartment.error.messageEn}
          </Callout>
        )}
        <Callout tone="amber" title="إجراء حسّاس — يُسجَّل مع المنفّذ في سجل التدقيق">
          الإغلاق لا يحذف القسم: يُضبط تاريخ الإغلاق ويبقى السجل، فيظل كل ما أشار إلى هذا القسم قابلاً للحل. وعند عودته يُفتح سجل جديد مرتبط بالسجل المغلق.
        </Callout>
        <Field label="تاريخ الإغلاق" required>
          <Input data-testid={TESTIDS.a2.departmentCloseDate} type="date" numeric value={closedOn} onChange={(e) => setClosedOn(e.target.value)} />
        </Field>
        <Field label="سبب الإغلاق" required error={closeFormError} hint="لا يقلّ عن ثلاثة أحرف — يُكتب في حدث التدقيق">
          <Textarea data-testid={TESTIDS.a2.departmentCloseReason} value={closeReason} onChange={(e) => setCloseReason(e.target.value)} />
        </Field>
      </Modal>

      {/* ── opening a site (org.site.create — narrower than the route's own permission) ── */}
      <Modal
        data-testid={TESTIDS.a2.newSiteDialog}
        open={siteOpen} onClose={() => setSiteOpen(false)}
        title="موقع جديد" icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button data-testid={TESTIDS.a2.cancel} variant="ghost" onClick={() => setSiteOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a2.save} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitNewSite} disabled={createSite.isPending}>حفظ الموقع</Button>
          </>
        }
      >
        {createSite.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء الموقع">
            {createSite.error.messageAr || createSite.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="العميل" required error={sFieldErrors['client_id']}>
            <Select data-testid={TESTIDS.a2.client} value={sClientId} onChange={(e) => setSClientId(e.target.value)}>
              <option value="" disabled>اختر العميل</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name_ar} — {c.code}</option>
              ))}
            </Select>
            {clientsQuery.truncated && <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>}
          </Field>
          <Field label="رمز الموقع" required error={sFieldErrors['code']} hint="حروف وأرقام لاتينية، نقطة، شرطة أو شرطة سفلية">
            <Input data-testid={TESTIDS.a2.siteCode} value={sCode} onChange={(e) => setSCode(e.target.value)} />
          </Field>
          <Field label="اسم الموقع بالعربية" required error={sFieldErrors['name_ar']}>
            <Input data-testid={TESTIDS.a2.siteName} value={sNameAr} onChange={(e) => setSNameAr(e.target.value)} />
          </Field>
          <Field label="الاسم بالإنجليزية" error={sFieldErrors['name_en']}>
            <Input data-testid={TESTIDS.a2.siteNameEn} value={sNameEn} onChange={(e) => setSNameEn(e.target.value)} />
          </Field>
          <Field label="اسم المكان" error={sFieldErrors['geo_label']} hint="مثال: الرشادية — الطفيلة">
            <Input data-testid={TESTIDS.a2.siteLocation} value={sGeoLabel} onChange={(e) => setSGeoLabel(e.target.value)} />
          </Field>
          <Field label="خط العرض" error={sFieldErrors['geo_lat']}>
            <Input data-testid={TESTIDS.a2.siteLatitude} numeric value={sGeoLat} onChange={(e) => setSGeoLat(e.target.value)} />
          </Field>
          <Field label="خط الطول" error={sFieldErrors['geo_lng']}>
            <Input data-testid={TESTIDS.a2.siteLongitude} numeric value={sGeoLng} onChange={(e) => setSGeoLng(e.target.value)} />
          </Field>
          <Field label="بروفايل الموقع" hint="يُسجَّل البروفايل على الموقع فقط؛ تطبيق قواعده يتم من شاشة بروفايلات المواقع">
            <Select data-testid={TESTIDS.a2.siteProfile} value={sProfileId} onChange={(e) => setSProfileId(e.target.value)}>
              <option value="">بدون بروفايل</option>
              {siteProfiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>
              ))}
            </Select>
            {siteProfilesQuery.truncated && <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>}
          </Field>
        </div>
        <p className="text-[11px] text-slate-500">
          المنطقة الزمنية ليست حقلاً هنا: كل المواقع على ساعة العمل الواحدة للنظام، ويملؤها الخادم تلقائياً.
        </p>
      </Modal>

      {/* ── assigning a profile to an existing site (E2E-R02-001) ───────────── */}
      <Modal
        data-testid={TESTIDS.a2.profileDialog}
        open={profileOpen} onClose={() => setProfileOpen(false)}
        title={`بروفايل الموقع — ${selectedSite?.name_ar ?? ''}`} icon={<Layers className="w-4 h-4" />}
        refId="§2.7 · §4.4 G4"
        footer={
          <>
            <Button data-testid={TESTIDS.a2.cancelProfile} variant="ghost" onClick={() => setProfileOpen(false)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.a2.confirmProfile}
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={submitChangeProfile}
              disabled={!pProfileId || !pReason.trim() || applyProfile.isPending}
            >
              {applyProfile.isPending ? 'جارٍ الإسناد…' : 'إسناد البروفايل'}
            </Button>
          </>
        }
      >
        {applyProfile.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إسناد البروفايل">
            {applyProfile.error.messageAr || applyProfile.error.messageEn}
          </Callout>
        )}
        <Field label="البروفايل" required hint="بروفايلات جاهزة تُنسخ قواعدها إلى مسودة الموقع">
          <Select
            data-testid={TESTIDS.a2.profileSelect}
            aria-label="البروفايل"
            value={pProfileId}
            onChange={(e) => setPProfileId(e.target.value)}
          >
            <option value="">— اختر بروفايلاً —</option>
            {siteProfiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>
            ))}
          </Select>
        </Field>

        {pProfile && (
          <div className="rounded border border-slate-200 p-3 space-y-2 text-[11px]">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-slate-500">البروفايل الحالي:</span>
              <Badge tone="slate">
                {profileName(selectedSite?.profile_id ?? null) ?? 'بدون بروفايل'}
              </Badge>
              <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
              <Badge tone="blue">{pProfile.name_ar}</Badge>
            </div>
            <p className="text-slate-500 leading-relaxed">
              تُنسخ قواعد البروفايل إلى مسودة جديدة من مجموعة القواعد النشطة، مُعاد توجيهها إلى هذا الموقع. لا تسري
              على الاحتساب حتى تُفعَّل من محرّر القواعد (A-9)، وخلال الفترات المفتوحة فقط (PD-572).
            </p>
          </div>
        )}

        <Field label="سبب الإسناد" required hint="إجراء حساس ومُدقَّق (§2.7)">
          <Textarea
            data-testid={TESTIDS.a2.profileReason}
            aria-label="سبب الإسناد"
            value={pReason}
            onChange={(e) => setPReason(e.target.value)}
            placeholder="سبب اختيار هذا البروفايل لهذا الموقع…"
          />
        </Field>
      </Modal>

      {/* ── opening a department ───────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a2.newDepartmentDialog}
        open={newOpen} onClose={() => setNewOpen(false)}
        title={`قسم جديد — ${selectedSite?.name_ar ?? ''}`} icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button data-testid={TESTIDS.a2.cancel} variant="ghost" onClick={() => setNewOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a2.save} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitNewDepartment} disabled={createDepartment.isPending}>حفظ القسم</Button>
          </>
        }
      >
        {createDepartment.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر فتح القسم">
            {createDepartment.error.messageAr || createDepartment.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم القسم" required error={dFormError}>
            <Input data-testid={TESTIDS.a2.departmentName} value={dNameAr} onChange={(e) => setDNameAr(e.target.value)} />
          </Field>
          <Field label="الاسم بالإنجليزية">
            <Input data-testid={TESTIDS.a2.departmentNameEn} value={dNameEn} onChange={(e) => setDNameEn(e.target.value)} />
          </Field>
          <Field label="مركز التكلفة">
            <Input data-testid={TESTIDS.a2.costCentre} value={dCostCentre} onChange={(e) => setDCostCentre(e.target.value)} />
          </Field>
          <Field label="تاريخ الفتح" required>
            <Input data-testid={TESTIDS.a2.departmentOpenDate} type="date" numeric value={dOpenedOn} onChange={(e) => setDOpenedOn(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Toggle data-testid={TESTIDS.a2.departmentOutsideContract} checked={dOutside} onChange={setDOutside} label="خارج العقد الأساسي" />
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          القوى العاملة ليست حقلاً في هذا النموذج: هي عدد العقود السارية الذي يحسبه الخادم في تاريخ العرض، ولا يوجد عمود تُكتب فيه.
        </p>
      </Modal>
    </Page>
  )
}

/**
 * DS-59 — a closed department is a LOCKED record: read-only fields and a «مغلق» badge,
 * never an error message on an attempted edit. The server would answer 409 for a second
 * close and would ACCEPT a `PUT` that rewrote a period people have already been rostered
 * and paid against, so the refusal has to be visible before the click.
 */
const PRICE_LIST_STATUS_LABEL_AR: Record<PriceListStatus, string> = {
  draft: 'مسودة',
  active: 'سارية',
  superseded: 'مستبدلة',
}

/** The two ways a department prices, in the words the drawer and the locked view share. */
const PRICING_LABEL_AR = {
  outside: 'يُفوتر بقائمة أسعار خاصة بدلاً من قائمة العقد',
  base: 'يُفوتر بقائمة أسعار العقد',
} as const

function DeptDetail({
  dept, siteName, priceLists, priceListsPending, priceListsError, saving, error, onClose, onSave,
}: {
  dept: DepartmentRow
  siteName?: string
  /** The client's lists (see `clientPriceLists` above) — what the override picker offers. */
  priceLists: readonly PriceListRow[]
  priceListsPending: boolean
  priceListsError: { messageAr: string; messageEn: string } | null
  saving: boolean
  error?: string
  onClose: () => void
  onSave: (outside: boolean, overrideId: string) => void
}) {
  const locked = dept.closed_on !== null
  const [outside, setOutside] = useState(dept.outside_base_contract)
  const [overrideId, setOverrideId] = useState(dept.price_list_override_id ?? '')
  // Only a list that can price work TODAY is offered: a draft has no agreed rates yet
  // and a superseded list belongs to a period that ended (A-4 owns those states). A
  // pointer the department already carries at some other list is still shown, by code
  // and status, so the drawer never silently blanks what is on file.
  const offered = priceLists.filter((list) => list.status === 'active')
  const currentNotOffered = overrideId !== '' && !offered.some((list) => list.id === overrideId)
    ? priceLists.find((list) => list.id === overrideId)
    : undefined

  return (
    <>
      {locked && (
        <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="قسم مغلق — للاطلاع فقط" right={<Badge tone="slate">مقفل</Badge>}>
          هذا السجل يصف نافذة زمنية انتهت. لا يُغلق مرتين ولا تُعدَّل بنوده، لأن أشهراً كاملة من الجدولة والفوترة مرتبطة به كما كان. وعند عودة القسم يُنشأ سجل جديد مرتبط بهذا السجل.
        </Callout>
      )}
      {error && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ التغييرات">{error}</Callout>
      )}
      <div className="grid grid-cols-2 gap-3">
        <ReadOnly label="مركز التكلفة" value={dept.cost_centre ? <Code>{dept.cost_centre}</Code> : <span className="text-slate-400">— بلا مركز تكلفة</span>} />
        <ReadOnly label="تاريخ الفتح" value={<Code>{fmtDate(dept.opened_on)}</Code>} />
        <ReadOnly
          label="تاريخ الإغلاق"
          value={dept.closed_on ? <Code>{fmtDate(dept.closed_on)}</Code> : <Badge tone="emerald" dot>مفتوح</Badge>}
        />
        <ReadOnly label="القوى العاملة (عقود سارية)" value={<Num value={dept.headcount} kind="int" bold />} />
        <ReadOnly label="الموقع" value={siteName ?? '—'} />
      </div>

      {locked ? (
        <ReadOnly
          label="تسعير القسم (خارج العقد الأساسي)"
          value={dept.outside_base_contract
            ? <span>{PRICING_LABEL_AR.outside}{dept.price_list_override_id && <> — {priceLists.find((list) => list.id === dept.price_list_override_id)?.name_ar ?? dept.price_list_override_id}</>}</span>
            : PRICING_LABEL_AR.base}
        />
      ) : (
        <>
          <Field label="تسعير القسم (خارج العقد الأساسي)" refId="FR-BIL-9" hint="القسم الذي لا يغطيه العقد الأساسي للعميل يُفوتر بقائمة أسعار يختارها من قوائم العميل">
            <Toggle data-testid={TESTIDS.a2.pricingOutsideContract} checked={outside} onChange={setOutside} label={PRICING_LABEL_AR.outside} />
          </Field>
          {outside && (
            <Field
              label="قائمة الأسعار الخاصة"
              hint={priceListsError ? undefined : 'قوائم أسعار هذا العميل — تُدار في شاشة قوائم الأسعار، ولا سعر يُكتب هنا'}
              error={priceListsError ? (priceListsError.messageAr || priceListsError.messageEn) : undefined}
            >
              <Select data-testid={TESTIDS.a2.pricingList} value={overrideId} onChange={(e) => setOverrideId(e.target.value)} aria-label="قائمة الأسعار الخاصة">
                <option value="">{priceListsPending ? 'جارٍ التحميل…' : '— لم تُحدَّد بعد —'}</option>
                {overrideId !== '' && !offered.some((list) => list.id === overrideId) && (
                  <option value={overrideId}>
                    {currentNotOffered
                      ? `${currentNotOffered.name_ar} — ${currentNotOffered.code} — ${PRICE_LIST_STATUS_LABEL_AR[currentNotOffered.status]} (الحالية)`
                      : overrideId}
                  </option>
                )}
                {offered.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name_ar} — {list.code} · {PRICE_LIST_STATUS_LABEL_AR[list.status]} · {fmtDate(list.valid_from)} → {list.valid_to ? fmtDate(list.valid_to) : 'مفتوحة'}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      )}

      <div>
        <div className="lbl mb-1 flex items-center gap-1"><History className="w-3 h-3" />السجل المؤرَّخ</div>
        <Timeline
          items={[
            {
              time: fmtDate(dept.opened_on),
              title: 'فتح القسم',
              body: dept.cost_centre ? <span>مركز التكلفة <Code>{dept.cost_centre}</Code></span> : 'بلا مركز تكلفة',
              tone: 'slate' as const,
            },
            ...(dept.closed_on
              ? [{
                time: fmtDate(dept.closed_on),
                title: 'إغلاق القسم',
                body: 'أُغلق السجل وبقي — الفترة قبله ما زالت قابلة للحساب',
                tone: 'red' as const,
              }]
              : [{
                time: 'ساري',
                title: 'الوضع الحالي',
                body: <span><Num value={dept.headcount} kind="int" bold /> عقد ساري</span>,
                tone: 'emerald' as const,
              }]),
          ]}
        />
      </div>

      <div className="flex justify-between gap-2 pt-2 border-t border-slate-100">
        <Button data-testid={TESTIDS.a2.closeDepartment} variant="danger" icon={<DoorClosed className="w-3.5 h-3.5" />} disabled={locked} onClick={onClose}>
          إغلاق القسم
        </Button>
        <Button
          data-testid={TESTIDS.a2.closeInspector}
          variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />}
          disabled={locked || saving}
          onClick={() => onSave(outside, overrideId)}
        >
          حفظ التغييرات
        </Button>
      </div>
    </>
  )
}
