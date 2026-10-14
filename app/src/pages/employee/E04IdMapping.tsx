import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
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
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  IDENTIFIER_KIND_AR,
  useCreateIdentifier, useDismissBadgeSighting, useIdentifiers, useMapBadgeSighting,
  useMarkBadgeForeign, usePerson, usePersons, useSiteCatalogue, useUnresolvedBadges,
  useUpdateIdentifierValidity,
  type CreateIdentifierInput,
  type BadgeReprocessOutcome, type PersonIdentifierRow, type UnresolvedBadgeSighting,
} from '../../api/identity'
import { useDeviceBadges, useDevices, type DeviceBadgeRow, type DeviceRow } from '../../api/devices'
import { useMe } from '../../api/auth'
import { messageOf } from '../../lib/api-errors'
import { todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, useAmbientClient, usePage } from '../../api/query-plumbing'
import { TESTIDS } from '../../testids'

/**
 * E-4 «ربط معرّفات البصمة» — wired to `GET /persons/{id}/identifiers` and
 * `GET /identity/unresolved-badges` (spec §4, §5).
 *
 * Case A1 as a SCREEN. One man is 82308 internally, TB121 across the Attarat site and
 * BioTime 12 at the maintenance site, and none of those numbers is derivable from
 * another. A client badge defaults to the site scope; a deliberately selected device
 * row is an exception that takes precedence on that reader. So:
 *
 *   Every value is rendered WITH ITS SCOPE. «TB121» in a column of its own is a string
 *   that identifies nobody, and «12» without its site is a BioTime enrolment number in a
 *   space that overlaps job numbers.
 *
 *   A site-wide row is one mapping for every reader there. A device-specific exception
 *   stays separate, so each row remains visible with the scope that controls it.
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
const ADD_MAPPING_HINT = 'ربط بطاقة بموظف'

type ManualIdentifierKind = 'client_badge' | 'biotime_id'
type BadgeMappingScope = 'site' | 'device'
type KnownEmployee = { id: string; name_ar: string; master_job_number: string | null }
type MappingSuccess = {
  value: string
  employeeName: string
  scopeLabel: string
  reprocess: BadgeReprocessOutcome | null
  returnTo?: string
}
type MappedBadgeSuccess = { value: string; reprocess: BadgeReprocessOutcome | null; returnTo?: string }

/**
 * What the mapping did to the badge's quarantined punches. The server re-resolves them the
 * moment the mapping commits (`reprocessBadge`), so the person mapping — HR or data entry,
 * who cannot open T-5 — is told the outcome rather than sent to re-run a batch. Only a batch
 * the server could not reprocess (`batches_pending`, or `reprocess: null`) still needs T-5;
 * the link is offered only to someone who can open it, and anyone else is told whom to ask.
 */
function ReprocessNote({
  reprocess,
  returnTo,
  canRunImport,
}: {
  reprocess: BadgeReprocessOutcome | null
  returnTo?: string
  canRunImport: boolean
}) {
  const importLink = returnTo ? (
    <Link to={returnTo} className="font-bold underline">العودة إلى الدفعة</Link>
  ) : (
    <Link to="/attendance/import" className="font-bold underline">وحدة استيراد البصمة</Link>
  )
  const rerunAsk = canRunImport ? (
    <>أعد تشغيلها من {importLink}.</>
  ) : (
    <>اطلب من مدير الموقع إعادة تشغيلها من وحدة استيراد البصمة.</>
  )

  if (reprocess === null) {
    return <> لم تُنسب البصمات المحجوزة تلقائياً لهذا الربط — دفعاتها تحتاج إعادة تشغيل: {rerunAsk}</>
  }
  const resolved = reprocess.punches_resolved > 0
    ? <> نُسبت {reprocess.punches_resolved} بصمة محجوزة لهذا الموظف تلقائياً.</>
    : <> لا توجد بصمات محجوزة لهذه البطاقة ضمن فترة الصلاحية المختارة.</>
  if (reprocess.batches_pending.length > 0) {
    return (
      <>
        {resolved} {reprocess.batches_pending.length === 1 ? 'دفعة واحدة' : `${reprocess.batches_pending.length} دفعات`} لم
        تُعالَج الآن (قيد المعالجة أو متعثّرة) وتحتاج إعادة تشغيل: {rerunAsk}
      </>
    )
  }
  return (
    <>
      {resolved} لا حاجة لإعادة تشغيل أي دفعة.
      {canRunImport && returnTo && <> {importLink}</>}
    </>
  )
}

const SIGHTING_STATUS_LABEL: Record<Exclude<UnresolvedBadgeSighting['status'], 'open'>, string> = {
  mapped: 'مربوطة',
  foreign_candidate: 'بطاقة شركة أخرى',
  dismissed: 'مستبعدة',
}

/** Only permit an in-app path to come back from T-5; never turn a query value into a redirect. */
function safeInAppPath(value: string | null): string | undefined {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return undefined
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return undefined
  try {
    const url = new URL(value, 'http://tajwal.local')
    if (url.origin !== 'http://tajwal.local') return undefined
  } catch {
    return undefined
  }
  return value
}

/** `[from, to)` date ranges, `null` = open — the same `daterange(…, '[)')` overlap the
 *  server's 409 uses (`identifier.repository.ts`). ISO dates compare as strings. */
function periodsOverlap(aFrom: string, aTo: string | null, bFrom: string, bTo: string | null): boolean {
  return (bTo === null || aFrom < bTo) && (aTo === null || bFrom < aTo)
}

function groupBySite(devices: readonly DeviceRow[]): [string, DeviceRow[]][] {
  const bySite = new Map<string, DeviceRow[]>()
  for (const device of devices) bySite.set(device.site_name_ar, [...(bySite.get(device.site_name_ar) ?? []), device])
  return [...bySite]
}

function deviceLabel(device: DeviceRow): string {
  return `${device.name} · ${device.serial}${device.location ? ` — ${device.location}` : ''}`
}

function holderPeriod(row: DeviceBadgeRow): string {
  return row.valid_to ? `من ${fmtDate(row.valid_from)} حتى ${fmtDate(row.valid_to)}` : `منذ ${fmtDate(row.valid_from)}`
}

type MapDialog = { sighting: UnresolvedBadgeSighting }
type NoteDialog = { sighting: UnresolvedBadgeSighting }
type ValidityDialog = { identifier: PersonIdentifierRow }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search, setSearchParams] = useSearchParams()
  const routePersonId = search.get('person') ?? search.get('id') ?? undefined
  const focusedBadgeValue = search.get('badge')?.trim() || undefined
  const focusedDeviceValue = search.get('device')?.trim() || undefined
  const badgeFocus = focusedBadgeValue && focusedDeviceValue
    ? { badge: focusedBadgeValue, device: focusedDeviceValue }
    : null
  const returnTo = safeInAppPath(search.get('returnTo'))

  const [toolbarQuery, setToolbarQuery] = useState('')
  const [toolbarSubmitted, setToolbarSubmitted] = useState('')
  const [toolbarPickedId, setToolbarPickedId] = useState<string>()
  const [selectedPersonId, setSelectedPersonId] = useState<string>()
  const [knownEmployee, setKnownEmployee] = useState<KnownEmployee>()
  const [siteFilter, setSiteFilter] = useState('all')
  const { page, limit, setPage, resetPage } = usePage()
  const { client } = useAmbientClient()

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
  const personId = selectedPersonId ?? searchedPersonId ?? routePersonId

  const chains = useIdentifiers(personId, OPTION_PAGE)
  const queue = useUnresolvedBadges(
    badgeFocus ? undefined : siteFilter === 'all' ? undefined : siteFilter,
    badgeFocus ? 'all' : 'open',
    badgeFocus ? { page: 1, limit } : { page, limit },
    badgeFocus ? { rawBadge: badgeFocus.badge, deviceSerial: badgeFocus.device } : {},
  )

  const me = useMe()
  const canRunImport = me.data?.permissions.includes('attendance.import.run') === true
  const mapSighting = useMapBadgeSighting(personId)
  /** The badge just mapped, and what the server's reprocess did to its quarantined punches. */
  const [mappedBadge, setMappedBadge] = useState<MappedBadgeSuccess | null>(null)
  const [mappingSuccess, setMappingSuccess] = useState<MappingSuccess | null>(null)
  const markForeign = useMarkBadgeForeign(personId)
  const dismissSighting = useDismissBadgeSighting(personId)
  const updateValidity = useUpdateIdentifierValidity(personId)

  const [mapDialog, setMapDialog] = useState<MapDialog | null>(null)
  const [addDialog, setAddDialog] = useState(false)
  const [foreignDialog, setForeignDialog] = useState<NoteDialog | null>(null)
  const [dismissDialog, setDismissDialog] = useState<NoteDialog | null>(null)
  const [validityDialog, setValidityDialog] = useState<ValidityDialog | null>(null)

  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerSubmitted, setPickerSubmitted] = useState('')
  const [candidateId, setCandidateId] = useState<string>()
  const [validFrom, setValidFrom] = useState('')
  const [mapScope, setMapScope] = useState<BadgeMappingScope>('site')
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [validTo, setValidTo] = useState('')

  const [manualPickerQuery, setManualPickerQuery] = useState('')
  const [manualPickerSubmitted, setManualPickerSubmitted] = useState('')
  const [manualCandidateId, setManualCandidateId] = useState<string>()
  const [manualKind, setManualKind] = useState<ManualIdentifierKind>('client_badge')
  const [manualScope, setManualScope] = useState<BadgeMappingScope>('site')
  const [manualValue, setManualValue] = useState('')
  const [manualDeviceSerial, setManualDeviceSerial] = useState('')
  /** The user picked the device himself — the auto-pick below never overrides that. */
  const [manualDeviceTouched, setManualDeviceTouched] = useState(false)
  const [manualSiteId, setManualSiteId] = useState('')
  const [manualValidFrom, setManualValidFrom] = useState('')
  const [manualValidTo, setManualValidTo] = useState('')

  const picker = usePersons({ q: pickerSubmitted || undefined, ...OPTION_PAGE }, { enabled: !!pickerSubmitted })
  const manualPicker = usePersons(
    { q: manualPickerSubmitted || undefined, ...OPTION_PAGE },
    { enabled: !!manualPickerSubmitted },
  )
  const manualCandidates = manualPicker.data?.rows ?? []
  const manualSelectedPerson = manualCandidates.find((person) => person.id === manualCandidateId)

  /**
   * `GET /persons/{id}` is an audited person-file read (§2.7). Keep it lazy: a route-open
   * E-4 can render the identifier rows without auditing a person read, and toolbar/picker
   * results already carry the employee label. Only the dialogs that need a fallback name
   * enable this query; a disabled React Query v5 query remains pending forever, so the table
   * renders «—» until a known name is available instead of showing a fake loading state.
   */
  const searchedPerson = toolbarMatches.find((p) => p.id === personId)
  const manualChainOwner = manualSelectedPerson?.id === personId ? manualSelectedPerson : undefined
  const knownChainOwner = searchedPerson ?? manualChainOwner ?? (knownEmployee?.id === personId ? knownEmployee : undefined)
  const needsPersonFile =
    !!personId && (validityDialog !== null || addDialog) && knownChainOwner === undefined
  const openedPerson = usePerson(needsPersonFile ? personId : undefined)
  const chainOwner = knownChainOwner ?? openedPerson.data
  const manualEmployee = manualSelectedPerson ?? (chainOwner?.id === manualCandidateId ? chainOwner : undefined)
  const createIdentifier = useCreateIdentifier(manualCandidateId)

  /**
   * «رقم الجهاز» is picked from the A-15 registry, never typed (PD-527): a serial with a typo
   * saved fine and then matched no punch at all. The chosen employee's sites (only a search
   * row carries them) put his own devices first; if they hold exactly one, it is picked.
   */
  const pickingDevice = addDialog && manualKind === 'client_badge' && manualScope === 'device'
  const manualDevices = useDevices({}, { enabled: pickingDevice })
  const manualEmployeeSites =
    (manualSelectedPerson ?? (searchedPerson?.id === manualCandidateId ? searchedPerson : undefined))?.sites
  const deviceOptions = useMemo(() => {
    const own = new Set(manualEmployeeSites ?? [])
    const active = (manualDevices.data?.rows ?? [])
      .filter((device) => device.retired_at === null)
      .slice()
      .sort((a, b) => a.site_name_ar.localeCompare(b.site_name_ar, 'ar') || a.name.localeCompare(b.name, 'ar'))
    return {
      own: active.filter((device) => own.has(device.site_id)),
      other: active.filter((device) => !own.has(device.site_id)),
    }
  }, [manualDevices.data, manualEmployeeSites])
  const autoPickedSerial = deviceOptions.own.length === 1 ? deviceOptions.own[0]!.serial : ''

  useEffect(() => {
    if (!pickingDevice || manualDeviceTouched) return
    setManualDeviceSerial(autoPickedSerial)
  }, [pickingDevice, manualDeviceTouched, autoPickedSerial])

  /** Who already holds this exact value on this serial in an overlapping period (the 409's rule). */
  const [holderValue, setHolderValue] = useState('')
  useEffect(() => {
    const next = manualValue.trim()
    const timer = setTimeout(() => setHolderValue(next), 300)
    return () => clearTimeout(timer)
  }, [manualValue])
  const holders = useDeviceBadges(
    { device: manualDeviceSerial || undefined, value: holderValue || undefined },
    { enabled: pickingDevice && !!manualDeviceSerial && !!holderValue },
  )
  const overlappingHolders = pickingDevice && manualDeviceSerial && holderValue && holderValue === manualValue.trim()
    ? (holders.data?.rows ?? []).filter((row) =>
        row.device_serial === manualDeviceSerial &&
        row.value === holderValue &&
        periodsOverlap(row.valid_from, row.valid_to, manualValidFrom, manualValidTo || null))
    : []
  const heldBySamePerson = overlappingHolders.find((row) => row.person_id === manualCandidateId)
  const heldByOther = overlappingHolders.find((row) => row.person_id !== manualCandidateId)

  const siteNames = useMemo(() => {
    const byId = new Map<string, string>()
    for (const site of sites.data?.rows ?? []) byId.set(site.id, site.name_ar)
    return byId
  }, [sites.data])

  const chainRows = chains.data?.rows ?? []
  const allQueueRows = queue.data?.rows ?? []
  const focusedQueueRows = badgeFocus
    ? allQueueRows.filter((row) => row.raw_badge === badgeFocus.badge && row.device_serial === badgeFocus.device)
    : allQueueRows
  const focusedSighting = badgeFocus ? focusedQueueRows[0] : undefined
  const queueRows = badgeFocus
    ? focusedQueueRows.filter((row) => row.status === 'open')
    : focusedQueueRows
  const queueTotal = badgeFocus ? queueRows.length : queue.data?.total_row_count ?? 0
  const liveChains = chains.data?.totals?.live_count ?? 0
  const queueCardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!badgeFocus || queue.isFetching || !queue.data) return
    const card = queueCardRef.current
    if (!card) return
    card.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    card.focus({ preventScroll: true })
  }, [badgeFocus?.badge, badgeFocus?.device, queue.data, queue.isFetching])

  function clearBadgeFocus() {
    resetPage()
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('badge')
      next.delete('device')
      return next
    }, { replace: true })
  }

  function openMap(sighting: UnresolvedBadgeSighting) {
    mapSighting.reset()
    setPickerQuery('')
    setPickerSubmitted('')
    setCandidateId(undefined)
    setValidFrom(todayIso())
    setMapScope('site')
    setMapDialog({ sighting })
  }

  function openAddMapping() {
    createIdentifier.reset()
    setManualPickerQuery('')
    setManualPickerSubmitted('')
    setManualCandidateId(personId)
    setManualKind('client_badge')
    setManualScope('site')
    setManualValue('')
    setManualDeviceSerial('')
    setManualDeviceTouched(false)
    setManualSiteId('')
    setManualValidFrom(todayIso())
    setManualValidTo('')
    setAddDialog(true)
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
      key: 'employee', header: 'الموظف', width: '180px',
      render: () => (
        chainOwner ? (
          <div className="min-w-0">
            <div className="font-semibold text-slate-700 truncate">{chainOwner.name_ar}</div>
            <Code className="text-[10px] text-slate-500 font-normal">{chainOwner.master_job_number ?? '—'}</Code>
          </div>
        ) : <span className="text-slate-300">—</span>
      ),
    },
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
                  setSelectedPersonId(undefined)
                  setKnownEmployee(undefined)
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
                  onChange={(e) => {
                    setSelectedPersonId(undefined)
                    setKnownEmployee(undefined)
                    setToolbarPickedId(e.target.value || undefined)
                  }}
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
      {mappedBadge && (
        <Callout className="shrink-0" tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title={`رُبطت البطاقة ${mappedBadge.value}`}>
          <ReprocessNote reprocess={mappedBadge.reprocess} returnTo={mappedBadge.returnTo} canRunImport={canRunImport} />
        </Callout>
      )}
      {mappingSuccess && (
        <Callout
          className="shrink-0"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
          title={`رُبط المعرّف ${mappingSuccess.value} بالموظف ${mappingSuccess.employeeName}`}
        >
          أي استيراد لاحق على {mappingSuccess.scopeLabel} سيُحل مباشرة لهذا الموظف.
          <ReprocessNote reprocess={mappingSuccess.reprocess} returnTo={mappingSuccess.returnTo} canRunImport={canRunImport} />
        </Callout>
      )}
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
      {badgeFocus && !queue.isError && queue.data && !queue.isFetching && (
        <Callout
          className="shrink-0"
          tone={focusedSighting?.status === 'open' ? 'blue' : focusedSighting ? 'amber' : 'red'}
          icon={<ShieldAlert className="w-4 h-4" />}
          title={focusedSighting?.status === 'open' ? 'تم التركيز على البطاقة المطلوبة' : 'لا توجد بطاقة غير محلولة مطابقة الآن'}
          right={<Button variant="secondary" onClick={clearBadgeFocus}>عرض الطابور كاملاً</Button>}
        >
          {focusedSighting?.status === 'open' ? (
            <>تم تضييق القائمة إلى البطاقة <Code>{badgeFocus.badge}</Code> على الجهاز <Code>{badgeFocus.device}</Code> — الصف المظلل هو المطابق.</>
          ) : focusedSighting ? (
            <>البطاقة <Code>{badgeFocus.badge}</Code> على الجهاز <Code>{badgeFocus.device}</Code> موجودة، لكن حالتها «{SIGHTING_STATUS_LABEL[focusedSighting.status as Exclude<UnresolvedBadgeSighting['status'], 'open'>]}» وليست ضمن البطاقات غير المحلولة.</>
          ) : (
            <>لا توجد بطاقة غير محلولة بهذا الرقم على هذا الجهاز.</>
          )}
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
        تُطبّق بطاقة العميل على كل أجهزة الموقع افتراضياً، ويمكن حفظ استثناء لجهاز واحد؛ وعندها
        يتقدّم استثناء الجهاز على الربط العام. قد تعود الأرقام نفسها لأشخاص مختلفين ضمن نطاقات
        مستقلة، ومعرّفات ساعة البصمة فضاء منفصل عن الأرقام الوظيفية. لذلك يظهر
        النطاق بجانب كل قيمة، ويُغلق الصفّ ويُفتح صفّ جديد عند إعادة تسليم البطاقة — ولا يُحرَّر رقم
        بطاقة في مكانه أبداً، فذلك يعيد كتابة تاريخ كل بصمة حُلَّت عبره. معرّف البطاقة أو البصمة
        ليس الرقم الوظيفي: قد يتطابق الرقمان مصادفة، لكن إدخال أحدهما هنا لا يغيّر الآخر.
      </Callout>

      <Card
        className="shrink-0"
        title="خريطة البطاقات — المعرّفات المرتبطة بالموظف والقيمة والنوع والنطاق والصلاحية"
        icon={<Link2 className="w-3.5 h-3.5" />}
        refId="FR-EMP-1"
        actions={
          <Button
            variant="primary"
            icon={<UserPlus className="w-3.5 h-3.5" />}
            aria-label={ADD_MAPPING_HINT}
            onClick={openAddMapping}
          >
            {ADD_MAPPING_HINT}
          </Button>
        }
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

      <div ref={queueCardRef} tabIndex={-1} className="shrink-0 outline-none" id="e4-unresolved-badges">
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
                <Pager page={badgeFocus ? 1 : page} limit={limit} totalRowCount={queueTotal} onPage={setPage} />
              </span>
              <span className="text-[10px] text-slate-500">الترتيب من الخادم — الأكثر بصمات أولاً</span>
            </span>
          }
        >
          <DataTable
            cols={queueCols}
            rows={queueRows}
            rowKey={(r) => r.id}
            rowTone={(r) => badgeFocus && r.raw_badge === badgeFocus.badge && r.device_serial === badgeFocus.device ? 'warn' : undefined}
            totals={queue.data?.totals}
            totalRowCount={queueTotal}
            empty={queue.isPending ? 'جارٍ التحميل…' : 'لا توجد بطاقات غير محلولة حالياً'}
          />
        </Card>
      </div>

      {/* ── pre-import mapping: create a resolver-visible identifier ────── */}
      <Modal
        open={addDialog}
        onClose={() => setAddDialog(false)}
        title="ربط بطاقة بموظف قبل الاستيراد"
        icon={<UserPlus className="w-4 h-4 text-blue-400" />}
        refId="POST /persons/{id}/identifiers"
        width="max-w-3xl"
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">
              لا يتغير الرقم الوظيفي بهذا الإجراء.
            </span>
            <Button variant="secondary" onClick={() => setAddDialog(false)}>إلغاء</Button>
            <Button
              variant="primary"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={
                !manualCandidateId ||
                !manualValue.trim() ||
                !manualValidFrom ||
                (manualKind === 'client_badge' && manualScope === 'device' ? !manualDeviceSerial : !manualSiteId) ||
                !!heldBySamePerson || !!heldByOther ||
                createIdentifier.isPending
              }
              onClick={() => {
                if (
                  !manualCandidateId ||
                  !manualValue.trim() ||
                  !manualValidFrom ||
                  (manualKind === 'client_badge' && manualScope === 'device' ? !manualDeviceSerial : !manualSiteId)
                ) return
                const body: CreateIdentifierInput = {
                  kind: manualKind,
                  value: manualValue.trim(),
                  scope_device_serial: manualKind === 'client_badge' && manualScope === 'device' ? manualDeviceSerial : null,
                  scope_site_id: manualKind === 'biotime_id' || (manualKind === 'client_badge' && manualScope === 'site') ? manualSiteId : null,
                  valid_from: manualValidFrom,
                  valid_to: manualValidTo || null,
                  source: 'e4_manual_mapping',
                }
                createIdentifier.mutate(body, {
                  onSuccess: (created) => {
                    const selectedEmployee = manualEmployee
                    const employeeName = selectedEmployee?.name_ar ?? 'الموظف المختار'
                    if (selectedEmployee) {
                      setKnownEmployee({
                        id: selectedEmployee.id,
                        name_ar: selectedEmployee.name_ar,
                        master_job_number: selectedEmployee.master_job_number,
                      })
                    }
                    setSelectedPersonId(manualCandidateId)
                    setMappingSuccess({
                      value: body.value,
                      employeeName,
                      reprocess: created.reprocess ?? null,
                      returnTo,
                      scopeLabel:
                        manualKind === 'client_badge' && manualScope === 'device'
                          ? `الجهاز ${manualDeviceSerial}`
                          : `الموقع ${siteNames.get(manualSiteId) ?? manualSiteId}`,
                    })
                    void client.invalidateQueries({ queryKey: ['unresolved-badges'] })
                    setAddDialog(false)
                  },
                })
              }}
            >
              حفظ الربط
            </Button>
          </>
        }
      >
        {addDialog && (
          <>
            {createIdentifier.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الربط">
                {messageOf(createIdentifier.error)}
              </Callout>
            )}

            <Callout tone="blue" icon={<Fingerprint className="w-4 h-4" />} title="البطاقة ليست الرقم الوظيفي">
              معرّف البطاقة أو البصمة مستقل عن الرقم الوظيفي. قد تحمل القيمتان الأرقام نفسها،
              لكن إدخال البطاقة هنا لا يغيّر الرقم الوظيفي، وتغيير الرقم الوظيفي لا يغيّر هذه البطاقة.
            </Callout>

            <Field
              label="الموظف"
              required
              hint="ابحث بالاسم أو الرقم الوظيفي ثم اختر الموظف من النتائج. الرقم الوظيفي للبحث فقط، وليس نوع المعرّف الذي سيُحفظ."
            >
              <Input
                value={manualPickerQuery}
                aria-label="بحث موظف بالاسم أو الرقم الوظيفي"
                placeholder="اكتب الاسم أو الرقم الوظيفي ثم Enter"
                onChange={(e) => setManualPickerQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && manualPickerQuery.trim()) {
                    setManualPickerSubmitted(manualPickerQuery.trim())
                  }
                }}
              />
            </Field>

            {manualEmployee && (
              <Callout tone="emerald" title="الموظف المختار">
                <span className="flex items-center gap-2">
                  <span>{manualEmployee.name_ar}</span>
                  <Code className="font-normal">{manualEmployee.master_job_number ?? '—'}</Code>
                </span>
              </Callout>
            )}

            <div>
              <div className="text-[10px] font-bold text-slate-500 mb-1">نتائج الموظفين</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {manualCandidates.length === 0 && (
                  <div className="text-[11px] text-slate-400 p-2">ابحث ثم اختر موظفاً.</div>
                )}
                {manualCandidates.map((p) => (
                  <label
                    key={p.id}
                    className={cn(
                      'flex items-center gap-2 border rounded p-2 cursor-pointer transition',
                      manualCandidateId === p.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50',
                    )}
                    onClick={() => setManualCandidateId(p.id)}
                  >
                    <input
                      type="radio"
                      name="e4-manual-candidate"
                      checked={manualCandidateId === p.id}
                      onChange={() => setManualCandidateId(p.id)}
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

            <div className="grid grid-cols-2 gap-2">
              <Field label="نوع المعرّف" required>
                <Select
                  aria-label="نوع المعرّف"
                  value={manualKind}
                  onChange={(e) => {
                    const kind = e.target.value as ManualIdentifierKind
                    setManualKind(kind)
                    setManualScope('site')
                    setManualDeviceSerial('')
                    setManualDeviceTouched(false)
                    setManualSiteId('')
                  }}
                >
                  <option value="client_badge">بطاقة دخول — افتراضيًا على مستوى الموقع</option>
                  <option value="biotime_id">معرّف ساعة البصمة على مستوى موقع</option>
                </Select>
              </Field>
              <Field
                label="قيمة البطاقة أو معرّف البصمة"
                required
                hint="هذه القيمة ليست الرقم الوظيفي، حتى لو تطابقت معه."
              >
                <Input
                  aria-label="قيمة البطاقة أو معرّف البصمة"
                  value={manualValue}
                  onChange={(e) => setManualValue(e.target.value)}
                  placeholder="أدخل القيمة كما يرسلها الجهاز"
                />
              </Field>
            </div>

            {manualKind === 'client_badge' && (
              <Field label="نطاق بطاقة العميل" required hint="الافتراضي يطبّق البطاقة على كل أجهزة الموقع. اختر جهازاً واحداً فقط عند وجود استثناء مقصود.">
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2">
                    <input
                      data-testid={TESTIDS.e4.manualScopeSite}
                      type="radio"
                      name="e4-manual-badge-scope"
                      value="site"
                      checked={manualScope === 'site'}
                      onChange={() => setManualScope('site')}
                    />
                    كل أجهزة الموقع (افتراضي)
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      data-testid={TESTIDS.e4.manualScopeDevice}
                      type="radio"
                      name="e4-manual-badge-scope"
                      value="device"
                      checked={manualScope === 'device'}
                      onChange={() => setManualScope('device')}
                    />
                    هذا الجهاز فقط (استثناء)
                  </label>
                </div>
              </Field>
            )}

            {manualKind === 'client_badge' && manualScope === 'device' ? (
              manualDevices.isError ? (
                <Field
                  label="رقم الجهاز"
                  required
                  hint="تعذّر تحميل قائمة الأجهزة؛ أدخل الرقم التسلسلي كما هو مسجّل في «الأجهزة»."
                >
                  <Input
                    aria-label="جهاز البطاقة"
                    value={manualDeviceSerial}
                    onChange={(e) => {
                      setManualDeviceTouched(true)
                      setManualDeviceSerial(e.target.value)
                    }}
                    placeholder="مثال: ATR-DEV-01"
                  />
                </Field>
              ) : (
                <Field
                  label="الجهاز"
                  required
                  hint={
                    autoPickedSerial && manualDeviceSerial === autoPickedSerial && !manualDeviceTouched
                      ? 'اختير تلقائياً: الجهاز الوحيد في موقع الموظف. غيّره إن كانت البطاقة على جهاز آخر.'
                      : 'اختر الجهاز الذي تُمرَّر عليه البطاقة؛ أجهزة مواقع الموظف تظهر أولاً.'
                  }
                >
                  <Select
                    aria-label="جهاز البطاقة"
                    value={manualDeviceSerial}
                    disabled={manualDevices.isPending}
                    onChange={(e) => {
                      setManualDeviceTouched(true)
                      setManualDeviceSerial(e.target.value)
                    }}
                  >
                    <option value="">{manualDevices.isPending ? 'جارٍ تحميل الأجهزة…' : 'اختر الجهاز…'}</option>
                    {deviceOptions.own.length > 0 && (
                      <optgroup label="أجهزة مواقع الموظف">
                        {deviceOptions.own.map((device) => (
                          <option key={device.id} value={device.serial}>
                            {deviceLabel(device)} ({device.site_name_ar})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {groupBySite(deviceOptions.other).map(([siteName, devices]) => (
                      <optgroup key={siteName} label={deviceOptions.own.length > 0 ? `أجهزة أخرى — ${siteName}` : siteName}>
                        {devices.map((device) => (
                          <option key={device.id} value={device.serial}>{deviceLabel(device)}</option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                </Field>
              )
            ) : (
              <Field
                label="الموقع"
                required
                hint={manualKind === 'client_badge' ? 'تُطابق بطاقة العميل على كل قارئات هذا الموقع.' : 'معرّف ساعة البصمة يُطابق على أجهزة هذا الموقع.'}
              >
                <Select
                  aria-label={manualKind === 'client_badge' ? 'موقع بطاقة العميل' : 'موقع معرّف البصمة'}
                  value={manualSiteId}
                  onChange={(e) => setManualSiteId(e.target.value)}
                >
                  <option value="">اختر الموقع…</option>
                  {(sites.data?.rows ?? []).map((site) => (
                    <option key={site.id} value={site.id}>{site.name_ar}</option>
                  ))}
                </Select>
              </Field>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Field label="سريان من" required hint="يبدأ المطابقة من هذا التاريخ.">
                <Input
                  type="date"
                  numeric
                  aria-label="سريان من للربط الجديد"
                  value={manualValidFrom}
                  onChange={(e) => setManualValidFrom(e.target.value)}
                />
              </Field>
              <Field label="سريان حتى (اختياري)" hint="اتركه فارغاً ليستمر الربط.">
                <Input
                  type="date"
                  numeric
                  aria-label="سريان حتى للربط الجديد"
                  value={manualValidTo}
                  onChange={(e) => setManualValidTo(e.target.value)}
                />
              </Field>
            </div>

            {heldBySamePerson && (
              <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title="الربط موجود أصلاً">
                البطاقة <Code>{heldBySamePerson.value}</Code> مربوطة بهذا الموظف على هذا الجهاز
                {' '}{holderPeriod(heldBySamePerson)}. لا حاجة لربط جديد.
              </Callout>
            )}
            {heldByOther && (
              <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="البطاقة مربوطة بموظف آخر">
                <span>
                  البطاقة <Code>{heldByOther.value}</Code> مربوطة بـ «{heldByOther.person_name_ar}»
                  {heldByOther.master_job_number && <> (<Code>{heldByOther.master_job_number}</Code>)</>}
                  {' '}على هذا الجهاز {holderPeriod(heldByOther)}. لا يمكن ربطها بموظفَين في فترة متداخلة:
                  أنهِ ربطها الحالي أولاً، أو اجعل «سريان من» بعد انتهائه.
                </span>
                <span className="block mt-1.5">
                  <Button
                    variant="secondary"
                    icon={<CalendarRange className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setKnownEmployee({
                        id: heldByOther.person_id,
                        name_ar: heldByOther.person_name_ar,
                        master_job_number: heldByOther.master_job_number,
                      })
                      setSelectedPersonId(heldByOther.person_id)
                      setAddDialog(false)
                    }}
                  >
                    عرض ربط «{heldByOther.person_name_ar}» لإنهائه
                  </Button>
                </span>
              </Callout>
            )}
          </>
        )}
      </Modal>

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
              disabled={!candidateId || !validFrom || (mapScope === 'site' && !mapDialog?.sighting.site_id) || mapSighting.isPending}
              onClick={() => {
                if (!mapDialog || !candidateId || !validFrom) return
                mapSighting.mutate(
                  { sightingId: mapDialog.sighting.id, person_id: candidateId, valid_from: validFrom, scope: mapScope },
                  { onSuccess: (sighting) => { setMappedBadge({ value: sighting.raw_badge, reprocess: sighting.reprocess ?? null, returnTo }); setMapDialog(null) } },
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

            <Field label="نطاق الربط" required hint="الافتراضي يطبّق البطاقة على كل قارئات الموقع. اختر جهاز هذا البلاغ فقط عند وجود استثناء مقصود.">
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    data-testid={TESTIDS.e4.mapScopeSite}
                    type="radio"
                    name="e4-map-badge-scope"
                    value="site"
                    checked={mapScope === 'site'}
                    disabled={!mapDialog.sighting.site_id}
                    onChange={() => setMapScope('site')}
                  />
                  كل أجهزة الموقع (افتراضي)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    data-testid={TESTIDS.e4.mapScopeDevice}
                    type="radio"
                    name="e4-map-badge-scope"
                    value="device"
                    checked={mapScope === 'device'}
                    onChange={() => setMapScope('device')}
                  />
                  هذا الجهاز فقط (استثناء)
                </label>
              </div>
            </Field>

            <Field label="بحث برقم وظيفي أو اسم" hint="الاسم يساعد في البحث لكنه ليس مفتاحاً — تحقّق من الرقم الوظيفي قبل الإسناد (INV-8)">
              <Input
                data-testid={TESTIDS.e4.mapPersonSearch}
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
                    data-testid={TESTIDS.e4.mapCandidateRow}
                    data-row-key={p.master_job_number ?? p.id}
                    className={cn(
                      'flex items-center gap-2 border rounded p-2 cursor-pointer transition',
                      candidateId === p.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50',
                    )}
                    onClick={() => setCandidateId(p.id)}
                  >
                    <input
                      data-testid={TESTIDS.e4.mapCandidateRadio}
                      type="radio"
                      name="e4-candidate"
                      checked={candidateId === p.id}
                      onChange={() => setCandidateId(p.id)}
                      className="w-3.5 h-3.5 text-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        <span>{p.name_ar}</span>
                        <span data-testid={TESTIDS.e4.mapCandidateJobNumber}>
                          <Code className="text-slate-500 font-normal">{p.master_job_number ?? '—'}</Code>
                        </span>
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
                ) : openedPerson.isFetching && personId ? 'جارٍ التحميل…' : '—'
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
