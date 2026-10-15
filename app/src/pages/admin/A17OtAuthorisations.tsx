import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Link } from 'react-router-dom'
import {
  FileCheck2, Plus, Save, AlertTriangle, Paperclip, User, Users, Building2,
  PackageOpen, FileSignature, CheckCircle2, ShieldAlert, XCircle, ExternalLink,
} from 'lucide-react'
import { Hours, type OtAuthorizationStatus, type OtScopeKind, type OtUnauthorisedReason } from '@tajwal/contracts'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Name } from '../../ui/Name'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { fmtDate } from '../../lib/format'
import { SEED_PERIOD } from '@tajwal/seed-data'
import type { ScreenDef } from '../../nav/screens'
import { refusalOf } from '../../lib/api-errors'
import { useFlash } from '../../lib/use-flash'
import {
  useCreateAuthorization,
  useOtRequesterOptions,
  useOvertimeAuthorizations,
  useRevokeAuthorization,
  useUnauthorisedOvertime,
  type OvertimeAuthorizationRow,
  type UnauthorisedOvertimeRow,
} from '../../api/authorisations'
import { useContracts, useReasonCodes, usePersons } from '../../api/identity'
import { usePage } from '../../api/query-plumbing'
import { useAllDepartments, useSites, useWorkPackages } from '../../api/org'
import { useMe } from '../../api/auth'
import { useDepartmentNames, usePersonNames, useUserNames, useWorkPackageNames } from '../../api/name-resolvers'

/**
 * A-17 «تفويضات العمل الإضافي» — the mouse half of INV-21 (FR-ATT-6, PRD §5.3.8,
 * spec §2.14), wired by P3-T18 to `GET/POST /overtime-authorizations`,
 * `POST /overtime-authorizations/{id}/revoke` and `GET /overtime/unauthorised`.
 *
 * The three rules this screen exists to keep:
 *
 *   NO AUTHORISATION WITHOUT A DOCUMENT (PRD-INV-21). The «مستند مساند» is a real
 *   file input and a MANDATORY one: the save button stays disabled and the red
 *   hint stays visible until bytes are attached — the form refuses BEFORE it
 *   sends, because `document_key NOT NULL` means a documentless create can never
 *   succeed. The create travels as multipart: the fields under
 *   `createAuthorizationSchema`'s snake_case names (all strings), the bytes under
 *   `AUTHORIZATION_DOCUMENT_PART`.
 *
 *   THE AUTHORISER IS THE SESSION. `authorised_by` is never a form field — the
 *   API takes it from the signed-in user (§7.3 segregation of duties). The form
 *   names «مقدِّم الطلب» (`requested_by`) instead: the STAFF USER who requested the
 *   overtime — never the employee it is for (R2-006) — picked from live staff
 *   accounts. Entity-scoped lists exclude the session; lower-scope lists may show the
 *   current department/site head, while the create-time SOD check refuses self-approval.
 *
 *   THE OUTSTANDING LIST IS THE SERVER'S TRUTH. `GET /overtime/unauthorised`
 *   ships EMPTY in phase 3 by design (the detector is phase 4's,
 *   `authorisation.ts:413-415`), and the screen renders that honest zero with the
 *   period it asked about — never a client-computed count.
 */

const SCOPE_AR: Record<OtScopeKind, string> = {
  person_day: 'شخص-يوم',
  person_period: 'شخص-فترة',
  contract_period: 'عقد',
  department_period: 'قسم',
  work_package: 'حزمة عمل',
}
const SCOPE_TONE: Record<OtScopeKind, 'blue' | 'cyan' | 'purple' | 'amber' | 'orange'> = {
  person_day: 'blue', person_period: 'cyan', contract_period: 'purple', department_period: 'amber', work_package: 'orange',
}
const SCOPE_ICON: Record<OtScopeKind, typeof User> = {
  person_day: User, person_period: Users, contract_period: FileSignature, department_period: Building2, work_package: PackageOpen,
}
const STATUS_AR: Record<OtAuthorizationStatus, string> = { authorised: 'نشط', revoked: 'ملغى', expired: 'منتهٍ' }
const STATUS_TONE: Record<OtAuthorizationStatus, 'emerald' | 'red' | 'slate'> = { authorised: 'emerald', revoked: 'red', expired: 'slate' }
const UNAUTH_REASON_AR: Record<OtUnauthorisedReason, string> = {
  ceiling_exhausted: 'تجاوز سقف التفويض',
  no_authorisation: 'بلا تفويض',
}

/** «الفترة» the outstanding list is asked about — the current prototype period, آب 2026. */
const PERIOD = `${SEED_PERIOD.year}-${String(SEED_PERIOD.month).padStart(2, '0')}`

/**
 * R2-002-class fix (rules-engine QA run 02 sweep, orchestrator-confirmed 27 Sep 2026):
 * every id this form submits now names a LIVE row, sourced the same way RE-003 fixed
 * A-10's targeting pickers (`useSites`/`useAllDepartments`/`usePersons`, unpaged —
 * `OPTION_PAGE`'s 500-row cap). Reading `createAuthorizationSchema`/0303/
 * `assertCreateReferencesResolve` (`packages/contracts/src/attendance/authorisation.ts`,
 * `api/src/operations/attendance/authorisation/authorisation-support.ts`) for what each
 * field actually names:
 *
 *   `scope_ref`       typed by `scope_kind` via `OT_SCOPE_REF_TARGET` and SERVER-VALIDATED
 *                     to exist (422 `not_found` otherwise) — `person.id` for person_day/
 *                     person_period, `employment_contract.id` for contract_period,
 *                     `department.id` for department_period (and it must then equal
 *                     `department_id`), `work_package.id` for work_package.
 *   `department_id`   a live `department.id`, required on every scope kind (recognition
 *                     is configured per department) and server-validated the same way.
 *
 * `WORK_PACKAGES.title` was never a real field either — `WorkPackageRow.name` is.
 *
 * R2-006 (orchestrator ruling, 27 Sep 2026, filed from this very fix): `requested_by`
 * is settled — it is the STAFF USER who requested the overtime, never the targeted
 * employee's `person.id` this form used to send (which silently defeated §7.3's
 * segregation CHECK: a person id can never equal a session's `user_account.id`, so
 * `requested_by <> authorised_by` always passed, vacuously). 0303's own comment names
 * the control "the one control that stops a supervisor approving their own overtime",
 * and the LIST query's `LEFT JOIN user_account requested_user ON requested_user.id =
 * oa.requested_by` (`authorisation-support.ts`) already treated it as an account id —
 * A-17 alone disagreed. «مقدِّم الطلب» is now its OWN picker, over live STAFF accounts
 * (`useOtRequesterOptions`). Entity-scoped lists exclude the session; a department/site
 * scoped list may show the current user for discovery, but `authorised_by` is ALWAYS the
 * session and the create endpoint still refuses self-approval.
 * The server now validates `requested_by` names an existing staff account too
 * (`assertCreateReferencesResolve`, 422 `not_found` otherwise) — a person id can no
 * longer slip through even if some future caller bypasses this screen's own picker.
 */
function departmentsForSite<T extends { site_id: string }>(departments: readonly T[], siteId: string): T[] {
  return departments.filter((d) => d.site_id === siteId)
}
function personsForSite<T extends { sites: readonly string[] }>(persons: readonly T[], siteId: string): T[] {
  return persons.filter((p) => p.sites.includes(siteId))
}

/** `consumed`/`unauthorised` cross the wire as integer seconds (CONVENTIONS §3);
 *  `Hours` converts once for display — never a bare `seconds / 3600` (INV-5). */
function hoursText(seconds: { seconds: number }): string {
  return Hours.fromSeconds(seconds.seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

type Draft = {
  scope: OtScopeKind
  siteId: string
  /** `person.id` — the employee the hours are FOR, and `scope_ref` on the person kinds;
   *  also what the contract picker below reads contracts for. NEVER `requested_by`
   *  (R2-006) — the employee and the requester are different people in general. */
  targetPersonId: string
  /** `employment_contract.id` — `scope_ref` for `contract_period`. */
  targetContractId: string
  /** `department.id` — always `department_id`; also `scope_ref` for `department_period`. */
  targetDeptId: string
  /** `work_package.id` — `scope_ref` for `work_package`. */
  targetPkgId: string
  /** `user_account.id` (staff realm) — «مقدِّم الطلب», `requested_by` (R2-006). */
  targetRequesterId: string
  from: string
  to: string
  /** Decimal hours as the supervisor typed them — '' means UNCAPPED (omitted, never '0'). */
  ceilingHours: string
  reasonCodeId: string
  note: string
}

const EMPTY_DRAFT: Draft = {
  scope: 'person_day',
  siteId: '',
  targetPersonId: '',
  targetContractId: '',
  targetDeptId: '',
  targetPkgId: '',
  targetRequesterId: '',
  from: '2026-08-26',
  to: '2026-08-26',
  ceilingHours: '8',
  reasonCodeId: '',
  note: '',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState('الكل')
  const [scopeFilter, setScopeFilter] = useState<'الكل' | OtScopeKind>('الكل')
  const [statusFilter, setStatusFilter] = useState<'الكل' | OtAuthorizationStatus>('الكل')
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [file, setFile] = useState<File | null>(null)
  const [revokeId, setRevokeId] = useState<string | null>(null)
  const [revokeReasonCodeId, setRevokeReasonCodeId] = useState('')
  const [revokeNote, setRevokeNote] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const authorisationsPage = usePage('authorisations')
  const unauthorisedPage = usePage('unauthorised')

  const authsQuery = useOvertimeAuthorizations({
    page: authorisationsPage.page,
    limit: authorisationsPage.limit,
    site: siteFilter === 'الكل' ? undefined : siteFilter,
    scopeKind: scopeFilter === 'الكل' ? undefined : scopeFilter,
    status: statusFilter === 'الكل' ? undefined : statusFilter,
  })
  const unauthorisedQuery = useUnauthorisedOvertime(PERIOD, { page: unauthorisedPage.page, limit: unauthorisedPage.limit })
  const reasonCodesQuery = useReasonCodes('overtime_authorization')
  const createAuthorization = useCreateAuthorization()
  const revokeAuthorization = useRevokeAuthorization()
  // R2-008: `overtime_authorization` seeds no reason codes anywhere (PD-570) — the
  // select below would otherwise sit on its loading placeholder forever with no
  // explanation. `canManageReasonCodes` decides whether this session sees a link to
  // go add one (A-21) or only the fact that none exist yet.
  const meQuery = useMe()
  const canManageReasonCodes = meQuery.data?.permissions?.includes('audit.reason_code.create') ?? false

  // R2-002-class fix: the create form's own pickers, live — see the module note above
  // `Draft` for what each field names server-side and why.
  const sitesQuery = useSites()
  const departmentsQuery = useAllDepartments()
  const workPackagesQuery = useWorkPackages()
  const sites = sitesQuery.data?.rows ?? []
  const departments = departmentsQuery.data?.rows ?? []
  const workPackages = workPackagesQuery.data?.rows ?? []
  const siteNameById = useMemo(() => new Map(sites.map((s) => [s.id, s.name_ar])), [sites])
  // Once each vocabulary has loaded the picker shows its first entry for the current
  // site — the same "effective id" fallback `effectiveReasonCodeId` below already uses
  // for the same reason: `submit()` resolves a real id before any payload is built, so
  // an empty one can never leave this screen. Site and department constrain the server
  // person query, together with the authorization window below.
  const effectiveSiteId = draft.siteId || sites[0]?.id || ''
  const siteDepartments = departmentsForSite(departments, effectiveSiteId)
  const effectiveDeptId = draft.targetDeptId || siteDepartments[0]?.id || ''
  const personWindowTo = draft.scope === 'person_day' ? draft.from : draft.to
  const hasValidPersonWindow = /^\d{4}-\d{2}-\d{2}$/.test(draft.from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(personWindowTo) && draft.from <= personWindowTo
  const personsQuery = usePersons({
    site: effectiveSiteId || undefined,
    department: effectiveDeptId || undefined,
    contract_window_from: draft.from || undefined,
    contract_window_to: personWindowTo || undefined,
  }, { enabled: modalOpen && !!effectiveSiteId && !!effectiveDeptId && hasValidPersonWindow })
  const persons = personsQuery.isPlaceholderData ? [] : (personsQuery.data?.rows ?? [])
  const sitePersons = personsForSite(persons, effectiveSiteId)
  const effectivePersonId = draft.targetPersonId || sitePersons[0]?.id || ''
  const effectivePkgId = draft.targetPkgId || workPackages[0]?.id || ''
  // R2-006: «مقدِّم الطلب» (`requested_by`) — a live STAFF account, never the employee.
  // Entity-scoped lists exclude the session; lower-scope lists may include the head so they
  // can see their own eligibility. `authorised_by` is always the session, so create still
  // refuses self-approval.
  const staffUsersQuery = useOtRequesterOptions()
  const staffRequesters = staffUsersQuery.data?.rows ?? []
  const sessionAccountId = meQuery.data?.user?.id
  const defaultRequesterId = staffRequesters.find((user) => user.id !== sessionAccountId)?.id ?? staffRequesters[0]?.id
  const effectiveRequesterId = draft.targetRequesterId || defaultRequesterId || ''
  // The contract picker for `contract_period` reads the SELECTED person's own contracts,
  // live on the authorisation's own `from` date (never "today" — the contract has to be
  // live on the date the hours are FOR, not on the date somebody happens to be filling
  // this form in). No global "list every contract" endpoint exists (`useContracts` is
  // per-person, `identity.ts`'s own E-1 shape), so this is a two-step cascade: pick the
  // man, then pick which of his contracts — driven by the EFFECTIVE person id, so a
  // contract is already available the moment a site's first person is implied, not only
  // after an explicit click.
  const contractsQuery = useContracts(effectivePersonId || undefined, draft.from)
  const contracts = contractsQuery.data?.rows ?? []
  const effectiveContractId = draft.targetContractId || contracts[0]?.id || ''

  const rows = useMemo(() => [...(authsQuery.data?.rows ?? [])], [authsQuery.data])
  const revokeTarget = rows.find((row) => row.id === revokeId)
  const authTotals = authsQuery.data?.totals
  const outstanding = [...(unauthorisedQuery.data?.rows ?? [])]
  const outstandingTotals = unauthorisedQuery.data?.totals
  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  // Once the vocabulary has loaded the select shows its first entry. The ''
  // fallback is display-only: `submit()` resolves a real id (awaiting the query
  // if needed) before any payload is built, so an empty reason_code_id can
  // never leave this screen.
  const effectiveReasonCodeId = draft.reasonCodeId || reasonCodes[0]?.id || ''
  const personScopeIds = useMemo(
    () => Array.from(new Set(rows
      .filter((row) => row.scope_kind === 'person_day' || row.scope_kind === 'person_period')
      .map((row) => row.scope_ref))),
    [rows],
  )
  const departmentScopeIds = useMemo(
    () => Array.from(new Set(rows.filter((row) => row.scope_kind === 'department_period').map((row) => row.scope_ref))),
    [rows],
  )
  const workPackageScopeIds = useMemo(
    () => Array.from(new Set(rows.filter((row) => row.scope_kind === 'work_package').map((row) => row.scope_ref))),
    [rows],
  )
  const authoriserIds = useMemo(() => Array.from(new Set(rows.map((row) => row.authorised_by))), [rows])
  // R2-009: «مقدِّم الطلب» needs its own name resolved too — the SAME fallback pattern
  // «المفوِّض» already uses, since a legacy row (pre-R2-006) may still carry a value
  // `requested_user` never joins (the old bug's own person id), and `requested_by_
  // display_name` is then `null` on the wire.
  const requesterIds = useMemo(() => Array.from(new Set(rows.map((row) => row.requested_by))), [rows])
  const personNames = usePersonNames(personScopeIds)
  const departmentNames = useDepartmentNames(departmentScopeIds)
  const workPackageNames = useWorkPackageNames(workPackageScopeIds)
  const userNames = useUserNames(useMemo(() => [...authoriserIds, ...requesterIds], [authoriserIds, requesterIds]))

  const { message: toast, flash } = useFlash()

  function scopeText(row: Pick<OvertimeAuthorizationRow, 'scope_kind' | 'scope_ref'>): string {
    if (row.scope_kind === 'person_day' || row.scope_kind === 'person_period') {
      return personNames.byId.get(row.scope_ref) ?? '—'
    }
    if (row.scope_kind === 'department_period') return departmentNames.byId.get(row.scope_ref) ?? '—'
    if (row.scope_kind === 'work_package') return workPackageNames.byId.get(row.scope_ref) ?? '—'
    return 'عقد'
  }

  function scopeLabel(row: Pick<OvertimeAuthorizationRow, 'scope_kind' | 'scope_ref'>): React.ReactNode {
    if (row.scope_kind === 'person_day' || row.scope_kind === 'person_period') {
      return <Name byId={personNames.byId} id={row.scope_ref} isPending={personNames.isPending} />
    }
    if (row.scope_kind === 'department_period') {
      return <Name byId={departmentNames.byId} id={row.scope_ref} isPending={departmentNames.isPending} />
    }
    if (row.scope_kind === 'work_package') {
      return <Name byId={workPackageNames.byId} id={row.scope_ref} isPending={workPackageNames.isPending} />
    }
    return <span>عقد <Code>معرّف العقد: {row.scope_ref}</Code></span>
  }

  function authorizationSummary(row: Pick<OvertimeAuthorizationRow, 'scope_kind' | 'scope_ref' | 'from_date'>): string {
    return SCOPE_AR[row.scope_kind] + ' · ' + scopeText(row) + ' · ' + fmtDate(row.from_date)
  }

  // Reads the EFFECTIVE (live) ids — never the raw draft, which may still be '' the
  // instant a vocabulary has not resolved its own first entry yet.
  function scopeRefFor(): string {
    if (draft.scope === 'person_day' || draft.scope === 'person_period') return effectivePersonId
    if (draft.scope === 'contract_period') return effectiveContractId
    if (draft.scope === 'department_period') return effectiveDeptId
    return effectivePkgId
  }

  function openCreate() {
    setDraft(EMPTY_DRAFT)
    setFile(null)
    setNotice(null)
    setModalOpen(true)
  }

  async function submit() {
    // INV-21's refusal happens HERE, before anything is sent: no document, no request.
    if (!file) return
    setNotice(null)
    // `createAuthorizationSchema` requires a non-empty `reason_code_id`, and a
    // multipart create is the one request that cannot be retried cheaply (the
    // document is already stored by the time a 422 answers) — so the id is
    // resolved BEFORE the payload is built, never sent empty. Fast path: the
    // supervisor's pick, or the first row of the already-loaded vocabulary.
    let reasonCodeId = effectiveReasonCodeId
    if (!reasonCodeId) {
      // The query fired at mount; refetch() joins the in-flight fetch if one is
      // still running, so a quick attach-and-submit simply awaits it.
      const result = await reasonCodesQuery.refetch()
      reasonCodeId = result.data?.rows[0]?.id ?? ''
      if (!reasonCodeId) {
        // R2-008: distinguish a genuinely empty catalogue (permanent, until someone
        // adds a code from A-21) from a transient load failure — "retry" is a
        // misleading instruction when retrying changes nothing.
        setNotice(
          result.error
            ? refusalOf(result.error)
            : 'لا توجد أسباب لاعتماد العمل الإضافي بعد — أضِف سبباً إلى القائمة قبل حفظ التفويض؛ إعادة المحاولة لا تغيّر شيئاً.',
        )
        return
      }
    }
    // Every id below is now a live row's own id (site/department/person/contract/work
    // package/staff requester), never a `@tajwal/seed-data` fixture — `assertCreateReferencesResolve`
    // (server-side) checks each reference against the caller's legal-entity or lower-scope
    // department/site grants; a stale or missing pick 422s there rather than posting a fiction.
    const scopeRef = scopeRefFor()
    if (!scopeRef || !effectiveDeptId || !effectiveRequesterId) {
      setNotice('تعذّر تحديد المرجع أو القسم أو مقدِّم الطلب — تأكد من تحميل القوائم ثم أعد المحاولة.')
      return
    }
    createAuthorization.mutate(
      {
        fields: {
          scope_kind: draft.scope,
          scope_ref: scopeRef,
          department_id: effectiveDeptId,
          from_date: draft.from,
          to_date: draft.scope === 'person_day' ? draft.from : draft.to,
          hours_ceiling: draft.ceilingHours.trim() === '' ? undefined : draft.ceilingHours.trim(),
          reason_code_id: reasonCodeId,
          requested_by: effectiveRequesterId,
          note: draft.note.trim() === '' ? undefined : draft.note.trim(),
        },
        file,
      },
      {
        onSuccess: (created) => {
          setModalOpen(false)
          setDraft(EMPTY_DRAFT)
          setFile(null)
          flash('حُفظ التفويض — ' + authorizationSummary(created))
        },
        onError: (error) => setNotice(refusalOf(error)),
      },
    )
  }

  function openRevoke(id: string) {
    setRevokeId(id)
    setRevokeReasonCodeId('')
    setRevokeNote('')
    setNotice(null)
  }

  function confirmRevoke() {
    if (!revokeId || !revokeReasonCodeId) return
    setNotice(null)
    revokeAuthorization.mutate(
      { id: revokeId, body: { reason_code_id: revokeReasonCodeId, note: revokeNote.trim() === '' ? null : revokeNote.trim() } },
      {
        onSuccess: () => {
          setRevokeId(null)
          flash('أُلغي التفويض — يبقى السطر في السجل بحالته الجديدة')
        },
        onError: (error) => setNotice(refusalOf(error)),
      },
    )
  }

  const authCols: Col<OvertimeAuthorizationRow>[] = [
    {
      key: 'summary',
      header: 'المرجع',
      width: '190px',
      render: (a) => (
        <div>
          <div className="font-bold text-slate-800">{SCOPE_AR[a.scope_kind]} · {scopeLabel(a)}</div>
          <Code className="text-[10px] text-slate-400">معرّف التفويض: {a.id}</Code>
        </div>
      ),
    },
    {
      key: 'scope', header: 'النطاق', render: (a) => {
        const Icon = SCOPE_ICON[a.scope_kind]
        return <Badge tone={SCOPE_TONE[a.scope_kind]}><Icon className="w-2.5 h-2.5" />{SCOPE_AR[a.scope_kind]}</Badge>
      },
    },
    {
      key: 'target', header: 'الهدف', render: (a) => (
        <div>
          <div className="font-bold text-slate-800 truncate max-w-[220px]">{scopeLabel(a)}</div>
          <div className="text-[10px] text-slate-400"><Name byId={departmentNames.byId} id={a.department_id} isPending={departmentNames.isPending} /></div>
        </div>
      ),
    },
    { key: 'period', header: 'الفترة', render: (a) => <span className="num text-[10px] text-slate-600">{fmtDate(a.from_date)}{a.from_date !== a.to_date && <> – {fmtDate(a.to_date)}</>}</span> },
    {
      key: 'consumed', header: 'المستهلك / السقف', render: (a) => (
        <span className="num text-[11px] font-semibold">
          {hoursText(a.consumed)}
          {' / '}
          {a.hours_ceiling ?? <span className="text-slate-400">بلا سقف</span>}
        </span>
      ),
    },
    {
      key: 'doc', header: 'المستند المساند', render: (a) => (
        <Badge tone="emerald" dot><Paperclip className="w-2.5 h-2.5" />{a.document_name ?? 'مرفق'}</Badge>
      ),
    },
    { key: 'reason', header: 'السبب', render: (a) => <span className="text-[11px] text-slate-600 truncate block max-w-[160px]">{a.reason_code_name_ar}</span> },
    {
      // R2-009: the requester was correct on the wire since R2-006's fix (the API
      // already joins `requested_user`) but never rendered anywhere on this screen —
      // the one control §7.3's segregation rule exists to make auditable was
      // invisible on the one screen meant to show it.
      key: 'requester',
      header: 'مقدِّم الطلب',
      render: (a) => a.requested_by_display_name ?? <Name byId={userNames.byId} id={a.requested_by} isPending={userNames.isPending} />,
    },
    {
      key: 'authoriser',
      header: 'المفوِّض',
      render: (a) => a.authorised_by_display_name ?? <Name byId={userNames.byId} id={a.authorised_by} isPending={userNames.isPending} />,
    },
    {
      key: 'status', header: 'الحالة', render: (a) => <Badge tone={STATUS_TONE[a.status]}>{STATUS_AR[a.status]}</Badge>,
    },
    {
      key: 'action', header: '', width: '90px', render: (a) => (
        a.status === 'authorised'
          ? <Button data-testid={TESTIDS.a17.revoke} variant="danger" onClick={() => openRevoke(a.id)}>إلغاء التفويض</Button>
          : null
      ),
    },
  ]

  const outCols: Col<UnauthorisedOvertimeRow>[] = [
    { key: 'person', header: 'الموظف', render: (r) => <div className="font-bold text-slate-800">{r.person_name_ar}</div> },
    { key: 'dept', header: 'القسم', render: (r) => <span className="text-[11px]">{r.department_name_ar ?? '—'}</span> },
    { key: 'site', header: 'الموقع', render: (r) => siteNameById.get(r.site_id) ?? '—' },
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num text-[10px]">{fmtDate(r.entry_date)}</span> },
    { key: 'hours', header: 'ساعات غير مفوَّضة', numeric: true, render: (r) => <Num value={hoursText(r.unauthorised)} tone="bad" bold /> },
    { key: 'reason', header: 'السبب', render: (r) => <Badge tone="amber">{UNAUTH_REASON_AR[r.reason]}</Badge> },
    { key: 'blocks', header: 'يمسك الإقفال', render: (r) => (r.blocks_close ? <Badge tone="red">نعم</Badge> : <Badge tone="slate">لا</Badge>) },
    { key: 'due', header: 'المهلة', render: (r) => (r.due_at ? <span className="num text-[10px]">{fmtDate(r.due_at)}</span> : <span className="text-slate-400">—</span>) },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileCheck2 className="w-4 h-4" />}
      actions={
        <>
          {toast && <span data-testid={TESTIDS.toast} className="text-emerald-600 text-xs font-bold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button data-testid={TESTIDS.a17.createAuthorization} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>تفويض جديد</Button>
        </>
      }
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.a17.siteFilter} value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); authorisationsPage.resetPage() }}>
              <option value="الكل">الكل</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="النطاق">
            <ControlSelect data-testid={TESTIDS.a17.scopeFilter} value={scopeFilter} onChange={(e) => { setScopeFilter(e.target.value as 'الكل' | OtScopeKind); authorisationsPage.resetPage() }}>
              <option value="الكل">الكل</option>
              {(Object.keys(SCOPE_AR) as OtScopeKind[]).map((s) => <option key={s} value={s}>{SCOPE_AR[s]}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect data-testid={TESTIDS.a17.statusFilter} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as 'الكل' | OtAuthorizationStatus); authorisationsPage.resetPage() }}>
              <option value="الكل">الكل</option>
              {(Object.keys(STATUS_AR) as OtAuthorizationStatus[]).map((s) => <option key={s} value={s}>{STATUS_AR[s]}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {notice && <Callout className="shrink-0" tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="رفض الخادم الإجراء">{notice}</Callout>}

      <Callout className="shrink-0" tone="blue" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="لا سعر مضاعف بلا تفويض، ولا تفويض بلا مستند" right={<RefTag>FR-ATT-6 · PRD-INV-21 · §5.3.8</RefTag>}>
        الساعات الإضافية لا تُختفي أبدًا — تُصنَّف دائمًا مفوَّضة/غير مفوَّضة وتبقى ظاهرة للفوترة وتقارير الامتثال. ما يتحكم به التفويض هو
        <b> علاوة السعر فقط</b>، لا وجود الساعة نفسها. حقل المستند المساند (<span className="num">document_key</span>) قيد إلزامي على مستوى قاعدة البيانات —
        تفويض بلا مستند لا يمكن حفظه. والإضافي غير المفوَّض <b>يمنع إقفال الشهر افتراضيًا</b> — القائمة أدناه هي ما يقرأه بوّاب الإقفال.
      </Callout>

      <Card
        className="shrink-0"
        title="سجل التفويضات"
        refId="FR-ATT-6"
        dense
        footer={
          <div className="flex items-center justify-between gap-2">
            <RowCount n={authsQuery.data?.total_row_count ?? 0} label="تفويض" />
            <Pager data-testid={TESTIDS.a17.pager} page={authorisationsPage.page} limit={authorisationsPage.limit} totalRowCount={authsQuery.data?.total_row_count ?? 0} onPage={authorisationsPage.setPage} />
          </div>
        }
      >
        <DataTable rowTestId={TESTIDS.a17.authorizationRow}
          cols={authCols}
          rows={rows}
          rowKey={(a) => a.id}
          totals={authsQuery.data?.totals}
          totalRowCount={authsQuery.data?.total_row_count}
          footer
          countLabel="تفويض"
          empty={authsQuery.isError ? 'تعذّر تحميل السجل — أعد المحاولة' : 'لا تفويضات مطابقة'}
        />
      </Card>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="سجلات غير مفوَّضة" value={<Num value={unauthorisedQuery.data?.total_row_count ?? 0} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="amber" context={`الفترة ${PERIOD} — من الخادم مباشرة`} />
        <KpiCard label="يمسك إقفال الشهر" value={<Num value={outstandingTotals?.blocking_count ?? 0} kind="int" tone={(outstandingTotals?.blocking_count ?? 0) > 0 ? 'bad' : 'auto'} />} icon={<ShieldAlert className="w-4 h-4" />} tone="red" context="سجلات تمنع الإقفال" />
        <KpiCard label="إجمالي الساعات غير المفوَّضة" value={<Num value={hoursText(outstandingTotals?.unauthorised ?? { seconds: 0 })} />} icon={<FileCheck2 className="w-4 h-4" />} tone="orange" context="بلا علاوة سعر إلى حين التغطية" />
        <KpiCard
          label="تفويضات نشطة"
          value={<Num value={authTotals?.authorised_count ?? 0} kind="int" />}
          icon={<FileCheck2 className="w-4 h-4" />}
          tone="blue"
          context={<span>ملغى <Num value={authTotals?.revoked_count ?? 0} kind="int" /> · منتهٍ <Num value={authTotals?.expired_count ?? 0} kind="int" /></span>}
        />
      </div>

      <Card
        className="shrink-0"
        title="قائمة الإضافي غير المفوَّض — بانتظار تغطية"
        refId="§5.3.8"
        dense
        footer={
          <div className="flex items-center justify-between gap-2">
            <RowCount n={unauthorisedQuery.data?.total_row_count ?? 0} label="سجل" />
            <Pager data-testid={TESTIDS.a17.pager} page={unauthorisedPage.page} limit={unauthorisedPage.limit} totalRowCount={unauthorisedQuery.data?.total_row_count ?? 0} onPage={unauthorisedPage.setPage} />
          </div>
        }
      >
        <DataTable rowTestId={TESTIDS.a17.unauthorisedRow}
          cols={outCols}
          rows={outstanding}
          rowKey={(r) => r.queue_item_id}
          totals={unauthorisedQuery.data?.totals}
          totalRowCount={unauthorisedQuery.data?.total_row_count}
          footer
          countLabel="سجل"
          empty={`لا إضافي غير مفوَّض عن ${PERIOD} — القائمة تأتي من الخادم، ومصنِّفها يصل في المرحلة الرابعة`}
        />
      </Card>

      <Modal
        data-testid={TESTIDS.a17.createDialog}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="تفويض عمل إضافي جديد"
        icon={<Plus className="w-4 h-4" />}
        refId="FR-ATT-6"
        width="max-w-3xl"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a17.submit} variant="primary" icon={<Save className="w-3.5 h-3.5" />} disabled={!file || createAuthorization.isPending} onClick={submit}>حفظ التفويض</Button>
          </>
        }
      >
        <Field label="النطاق" required>
          <Segmented
            data-testid={TESTIDS.a17.targetMode}
            options={(Object.keys(SCOPE_AR) as OtScopeKind[]).map((s) => ({ value: s, label: SCOPE_AR[s] }))}
            value={draft.scope}
            onChange={(scope) => setDraft((d) => ({ ...d, scope: scope as OtScopeKind, targetPersonId: '', targetContractId: '' }))}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="الموقع" required>
            <Select
              data-testid={TESTIDS.a17.targetSite}
              value={effectiveSiteId}
              onChange={(e) => {
                const siteId = e.target.value
                // A new site invalidates the OLD site's person/department pick — reset
                // both to '' so the "effective id" fallback picks that site's own first
                // row, rather than carrying over a person or department from elsewhere.
                setDraft((d) => ({ ...d, siteId, targetPersonId: '', targetDeptId: '', targetContractId: '' }))
              }}
            >
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>

          {/* `department_id` is required on EVERY scope kind (third meeting §1.2:
              recognition is configured per department), not only on «قسم». */}
          <Field label="القسم — يُقيَّد به الاعتراف" required>
            <Select data-testid={TESTIDS.a17.targetDepartment} value={effectiveDeptId} onChange={(e) => setDraft((d) => ({ ...d, targetDeptId: e.target.value, targetPersonId: '', targetContractId: '' }))}>
              {siteDepartments.map((dep) => <option key={dep.id} value={dep.id}>{dep.name_ar}</option>)}
            </Select>
          </Field>

          {(draft.scope === 'person_day' || draft.scope === 'person_period') && (
            <Field label="الموظف المفوَّض عليه" required>
              <Select
                data-testid={TESTIDS.a17.targetPerson}
                value={effectivePersonId}
                onChange={(e) => setDraft((d) => ({ ...d, targetPersonId: e.target.value, targetContractId: '' }))}
              >
                {sitePersons.map((p) => (
                  <option key={p.id} value={p.id}>{p.name_ar}{p.master_job_number ? ` — ${p.master_job_number}` : ''}</option>
                ))}
              </Select>
            </Field>
          )}
          {draft.scope === 'contract_period' && (
            <Field label="العقد" required hint="عقود الشخص المحدَّد أدناه، السارية بتاريخ «من»">
              <Select data-testid={TESTIDS.a17.targetContract} value={effectiveContractId} onChange={(e) => setDraft((d) => ({ ...d, targetContractId: e.target.value }))}>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {(c.person_name_ar ?? c.person_id)} — {c.job_title_ar ?? c.job_title_id} · {c.site_name_ar ?? c.site_id}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {draft.scope === 'work_package' && (
            <Field label="حزمة العمل" required>
              <Select data-testid={TESTIDS.a17.targetPackage} value={effectivePkgId} onChange={(e) => setDraft((d) => ({ ...d, targetPkgId: e.target.value }))}>
                {workPackages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
          {draft.scope !== 'person_day' && draft.scope !== 'person_period' && (
            <Field label="المفوَّض عليه (الموظف)" required hint="الشخص الذي تُحسب له الساعات">
              <Select
                data-testid={TESTIDS.a17.targetPerson}
                value={effectivePersonId}
                onChange={(e) => setDraft((d) => ({ ...d, targetPersonId: e.target.value, targetContractId: '' }))}
              >
                {sitePersons.map((p) => (
                  <option key={p.id} value={p.id}>{p.name_ar}{p.master_job_number ? ` — ${p.master_job_number}` : ''}</option>
                ))}
              </Select>
            </Field>
          )}

          <Field label={draft.scope === 'person_day' ? 'التاريخ' : 'من تاريخ'} required>
            <Input data-testid={TESTIDS.a17.validFrom} type="date" numeric value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value, targetPersonId: '', targetContractId: '' }))} />
          </Field>
          {draft.scope !== 'person_day' && (
            <Field label="إلى تاريخ" required>
              <Input data-testid={TESTIDS.a17.validTo} type="date" numeric value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value, targetPersonId: '', targetContractId: '' }))} />
            </Field>
          )}
          <Field label="سقف الساعات" hint="اتركه فارغًا لتفويض مفتوح السقف — الصفر حظر وليس سقفًا">
            <Input data-testid={TESTIDS.a17.hourCeiling} type="number" numeric min={0} value={draft.ceilingHours} onChange={(e) => setDraft((d) => ({ ...d, ceilingHours: e.target.value }))} />
          </Field>
          <Field label="السبب" required>
            <Select
              data-testid={TESTIDS.a17.reason}
              value={effectiveReasonCodeId}
              onChange={(e) => setDraft((d) => ({ ...d, reasonCodeId: e.target.value }))}
              disabled={reasonCodesQuery.isSuccess && reasonCodes.length === 0}
            >
              {reasonCodesQuery.isPending && <option value="">…تُحمَّل الرموز</option>}
              {reasonCodesQuery.isSuccess && reasonCodes.length === 0 && <option value="">لا رموز متاحة</option>}
              {reasonCodes.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
            </Select>
          </Field>
          {/* R2-006: «مقدِّم الطلب» — الموظف من طاقم العمل الذي طلب الساعات الإضافية،
              مختلفٌ دومًا عمّن يعتمدها (أنت، المفوِّض) — الفصل الذي تفرضه المادة §7.3. */}
          <Field
            label="مقدِّم الطلب"
            required
            hint="من طاقم العمل طلب هذه الساعات — يجب أن يختلف عن المفوِّض (أنت)؛ قد يظهر حسابك ضمن نطاق القسم أو الموقع، لكن لا يمكن اعتماده كمقدِّم للطلب"
          >
            <Select
              data-testid={TESTIDS.a17.targetRequester}
              value={effectiveRequesterId}
              onChange={(e) => setDraft((d) => ({ ...d, targetRequesterId: e.target.value }))}
            >
              {staffRequesters.length === 0 && staffUsersQuery.isPending && <option value="">…تُحمَّل الحسابات</option>}
              {staffRequesters.length === 0 && staffUsersQuery.isSuccess && <option value="">لا يوجد مقدِّمو طلب نشطون</option>}
              {staffRequesters.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
            </Select>
          </Field>
          {staffUsersQuery.isError && (
            <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قائمة مقدِّمي الطلب">
              أعد تحميل الشاشة للمحاولة مجدداً.
            </Callout>
          )}
        </div>

        {/* R2-008 (PD-570): `overtime_authorization` seeds no reason codes anywhere,
            so an empty select here is a permanent, not a transient, condition —
            never leave it silently blank. */}
        {reasonCodesQuery.isSuccess && reasonCodes.length === 0 && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لا يمكن حفظ تفويض جديد الآن">
            لا توجد رموز أسباب لاعتماد العمل الإضافي بعد — أضِفها من شاشة الأسباب، ولا يمكن حفظ تفويض جديد قبل ذلك.{' '}
            {canManageReasonCodes ? (
              <Link data-testid={TESTIDS.a17.reasonCodesLink} to="/admin/reason-codes" className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline">
                <ExternalLink className="w-3 h-3" />فتح قائمة الأسباب
              </Link>
            ) : (
              'يلزم لذلك صلاحية «audit.reason_code.create» التي لا تحملها جلستك الحالية — اطلبها من مسؤول النظام.'
            )}
          </Callout>
        )}

        <Field label="ملاحظة" hint="تُحفظ مع القيد ولا يمكن تحريرها لاحقًا">
          <Textarea data-testid={TESTIDS.a17.note} value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} placeholder="سبب الحاجة للعمل الإضافي…" />
        </Field>

        <div className="border border-dashed border-slate-300 rounded p-2.5 bg-slate-50">
          {/* INV-21: a REAL file input. The document is the other half of the
              multipart create — without it the form refuses before it sends. */}
          <Field label="المستند المساند (إلزامي — لا يُحفظ التفويض بدونه، PRD-INV-21)" required>
            <input
              data-testid={TESTIDS.a17.attachment}
              type="file"
              accept="application/pdf,image/*"
              className="fld text-[11px]"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          {file ? (
            <div className="text-[10px] text-emerald-700 mt-1.5 flex items-center gap-1"><Paperclip className="w-3 h-3" />{file.name}</div>
          ) : (
            <div className="text-[10px] text-red-600 mt-1.5 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />لا يمكن حفظ التفويض قبل إرفاق مستند مساند.</div>
          )}
        </div>
      </Modal>

      <Modal
        data-testid={TESTIDS.a17.revokeDialog}
        open={revokeId !== null}
        onClose={() => setRevokeId(null)}
        title={revokeTarget ? `إلغاء التفويض — ${authorizationSummary(revokeTarget)}` : 'إلغاء التفويض'}
        icon={<XCircle className="w-4 h-4" />}
        refId="INV-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setRevokeId(null)}>تراجع</Button>
            <Button data-testid={TESTIDS.a17.confirmRevoke} variant="danger" disabled={!revokeReasonCodeId || revokeAuthorization.isPending} onClick={confirmRevoke}>تأكيد الإلغاء</Button>
          </>
        }
      >
        <p className="text-xs text-slate-600 leading-relaxed">
          الإلغاء تغيير حالة لا حذف (INV-10): يبقى التفويض في السجل بمستنده وفترته وفاعلَيه، ويُحفَظ السبب معه.
        </p>
        <Field label="سبب الإلغاء" required>
          <Select data-testid={TESTIDS.a17.revokeReason} value={revokeReasonCodeId} onChange={(e) => setRevokeReasonCodeId(e.target.value)}>
            <option value="">— اختر —</option>
            {reasonCodes.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة" hint="اختيارية — تُحفَظ في سجل التدقيق مع الإلغاء">
          <Textarea data-testid={TESTIDS.a17.revokeNote} value={revokeNote} onChange={(e) => setRevokeNote(e.target.value)} placeholder="سبب إلغاء التفويض…" />
        </Field>
      </Modal>
    </Page>
  )
}
