import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  UserCog, Users, ShieldCheck, Eye, Plus, Ban, CheckCircle2, AlertTriangle, Lock, KeyRound, Send,
  RotateCcw, UserCheck,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { InvitationLinkModal } from '../../ui/InvitationLinkModal'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import type { SearchSelectOption } from '../../ui/SearchSelect'
import { fmtDateTime } from '../../lib/format'
import { todayIso } from '../../lib/iso-date'
import { reasonGiven } from '../../lib/reason-text'
import {
  useDeactivateUser, useFieldVisibility, useInviteUser, useLinkEssPerson, useReactivateUser,
  useResendInvitation, useRoles, useSetFieldVisibility, useSetUserRoles, useSetUserScopes, useUsers,
  type InvitationIssued,
} from '../../api/users'
import { useAllDepartments, useClients, useSites, useWorkPackages } from '../../api/org'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { ESS_ROLE_CODE } from '@tajwal/contracts'
import type {
  FieldVisibility, FieldVisibilityRow, RoleRow, UserRow, UserStatus,
} from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'
import { GrantsEditor } from './A13/GrantsEditor'
import { SCOPE_KIND_LABEL, isClosed, scopeRefLabel } from './A13/grants'

/**
 * A-13 «المستخدمون والأدوار والصلاحيات», wired to `kernel/iam`'s user administration
 * (spec §4, §5.8; `packages/contracts/src/users.ts`). Approved UI (PD-6): the three tabs,
 * the KPI strip and the invitation dialogue are the shapes that were approved; what
 * changed is where every value on them comes from.
 *
 * Four rules from the brief drive everything below:
 *
 *   EVERY mutation here is sensitive. Role grants, data scopes, deactivation and
 *   field-visibility changes each carry a `reason`, each save is refused by the form
 *   before it is refused by the API (422 `ReasonRequired`), and no screen state moves
 *   until the server has answered. A confirmation for a change nobody made is worse
 *   than an error, because the admin stops looking.
 *
 *   A grant is a PERIOD, not a tick (PD-46, INV-10). `user_role` is
 *   `[valid_from, valid_to)`, there is no DELETE on it, and a withdrawn grant is a
 *   period that CLOSED — it stays on screen with its dates, because "who could approve
 *   this in May" has to stay answerable in September.
 *
 *   Your own row is read-only, and the SERVER says which one it is (`is_self`). The UI
 *   does not work it out by comparing ids: a wrong guess either hides a row an admin may
 *   edit or walks him through a form the API will refuse with 409 `SelfGrant`.
 *
 *   Field visibility has THREE values — visible | masked | hidden — and the difference
 *   between the last two is the whole point (PD-26): `masked` says the field exists and
 *   you may not read it, `hidden` removes the key so the caller cannot learn the value
 *   exists. A checkbox says the same thing about both. Enforcement is server-side
 *   projection; this screen reflects it and never implements it, which is why the
 *   preview below holds no person at all.
 *
 * The dated-grant editor lives in ./A13/GrantsEditor.tsx, its pure logic in ./A13/grants.ts.
 */

const STATUS_LABEL: Record<UserStatus, string> = {
  invited: 'مدعو',
  active: 'نشط',
  suspended: 'موقوف',
  deactivated: 'معطّل',
}

const STATUS_TONE: Record<UserStatus, Tone> = {
  invited: 'blue',
  active: 'emerald',
  suspended: 'amber',
  deactivated: 'slate',
}

const VISIBILITIES: FieldVisibility[] = ['visible', 'masked', 'hidden']

const VISIBILITY_LABEL: Record<FieldVisibility, string> = {
  visible: 'ظاهر',
  masked: 'مقنّع',
  hidden: 'مخفي',
}

const VISIBILITY_TONE: Record<FieldVisibility, Tone> = {
  visible: 'emerald',
  masked: 'amber',
  hidden: 'slate',
}

const TABS: TabDef[] = [
  { id: 'users', label: 'المستخدمون', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'matrix', label: 'مصفوفة الأدوار', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  { id: 'fields', label: 'ظهور الحقول', icon: <Eye className="w-3.5 h-3.5" /> },
]

const fieldKey = (row: { entity: string; field: string }) => `${row.entity}.${row.field}`

/** True when the account holds a LIVE `employee_self_service` grant — only these can be
 *  (re)linked to a person, and only these show the relink control. */
function isEssAccount(user: UserRow): boolean {
  return user.roles.some((grant) => grant.code === ESS_ROLE_CODE && grant.withdrawn_at === null)
}

type Tab = 'users' | 'matrix' | 'fields'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<Tab>('users')
  const [today] = useState(() => todayIso())
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('')
  const { page, limit, setPage, resetPage } = usePage()

  const localSearch = query.trim()
  const usersQuery = useUsers({
    ...(localSearch ? OPTION_PAGE : { page, limit }),
    q: localSearch || undefined,
    status: statusFilter || undefined,
  })
  const rolesQuery = useRoles({ page: 1, limit: 500 })

  // The «نطاق البيانات» column below shows names, not the `scope_ref` ids the API
  // carries (PD-46's `data_scope` row is keyed by id) — same four catalogues
  // `scopeRefOptionsFor` (./A13/grants.ts) resolves the grant editor's picker from.
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const sitesQuery = useSites({ page: 1, limit: 500 })
  const allDepartmentsQuery = useAllDepartments({ page: 1, limit: 500 })
  const workPackagesQuery = useWorkPackages({ page: 1, limit: 500 })
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((c) => [c.id, c.name_ar] as const)),
    [clientsQuery.data],
  )
  const siteNameById = useMemo(
    () => new Map((sitesQuery.data?.rows ?? []).map((s) => [s.id, s.name_ar] as const)),
    [sitesQuery.data],
  )
  const departmentNameById = useMemo(
    () => new Map((allDepartmentsQuery.data?.rows ?? []).map((d) => [d.id, d.name_ar] as const)),
    [allDepartmentsQuery.data],
  )
  const workPackageNameById = useMemo(
    () => new Map((workPackagesQuery.data?.rows ?? []).map((w) => [w.id, w.name] as const)),
    [workPackagesQuery.data],
  )
  const scopeNames = { clientNameById, siteNameById, departmentNameById, workPackageNameById }
  const scopeOptionsTruncated = clientsQuery.truncated
    || sitesQuery.truncated
    || allDepartmentsQuery.truncated
    || ((workPackagesQuery.data?.total_row_count ?? 0) > (workPackagesQuery.data?.rows.length ?? 0))

  const serverUsers = usersQuery.data?.rows ?? []
  const users = useMemo(
    () => localSearch === ''
      ? serverUsers
      : serverUsers.filter((user) => `${user.display_name} ${user.login}`.toLocaleLowerCase().includes(localSearch.toLocaleLowerCase())),
    [localSearch, serverUsers],
  )
  const roles: RoleRow[] = useMemo(() => rolesQuery.data?.rows ?? [], [rolesQuery.data])
  // The grant editor's role picker: the code beside the name (PD-29 — the code is what an
  // audit row names), the English name matched but not shown.
  const roleOptions: SearchSelectOption[] = useMemo(
    () => roles.map((r) => ({ value: r.id, label: r.name_ar, hint: `${r.code} · ${r.realm === 'external' ? 'خارجي' : 'داخلي'}`, keywords: r.name_en ?? undefined })),
    [roles],
  )
  const totalUsers = localSearch === '' ? usersQuery.data?.total_row_count ?? 0 : users.length

  // ── the dated-grant editor (./A13/GrantsEditor.tsx) ───────────────────────
  const [grantsTargetId, setGrantsTargetId] = useState<string | null>(null)
  const grantsTarget = users.find((u) => u.id === grantsTargetId) ?? null

  // ── deactivation ──────────────────────────────────────────────────────────
  const [deactivateTargetId, setDeactivateTargetId] = useState<string | null>(null)
  const deactivateTarget = users.find((u) => u.id === deactivateTargetId) ?? null
  const [deactivateReason, setDeactivateReason] = useState('')

  // ── reactivation (the way back; same permission, same reason rule) ────────
  const [reactivateTargetId, setReactivateTargetId] = useState<string | null>(null)
  const reactivateTarget = users.find((u) => u.id === reactivateTargetId) ?? null
  const [reactivateReason, setReactivateReason] = useState('')

  // ── invitation ────────────────────────────────────────────────────────────
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteName, setInviteName] = useState('')
  const [inviteLogin, setInviteLogin] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRoleId, setInviteRoleId] = useState('')
  // ESS is `realm = 'staff'`, so the old realm filter offered it beside every ordinary
  // staff role — and then asked for no person, though S-1 scopes ONLY by
  // `user_account.person_id`. The picker below offers it deliberately and reveals the
  // person the login belongs to (spec §2.10).
  const [invitePerson, setInvitePerson] = useState<PersonRef | null>(null)
  const essRole = roles.find((r) => r.code === ESS_ROLE_CODE) ?? null
  const inviteStaffRoles = roles.filter((r) => r.realm === 'staff' && r.code !== ESS_ROLE_CODE)
  const inviteIsEss = inviteRoleId !== '' && essRole !== null && inviteRoleId === essRole.id

  // ── relinking an existing ESS account (the link IS the S-1 scope) ─────────
  const [linkTargetId, setLinkTargetId] = useState<string | null>(null)
  const linkTarget = users.find((u) => u.id === linkTargetId) ?? null
  const [linkPerson, setLinkPerson] = useState<PersonRef | null>(null)
  const [linkReason, setLinkReason] = useState('')

  // ── the field-visibility matrix ───────────────────────────────────────────
  const [fieldsRoleId, setFieldsRoleId] = useState('')
  const effectiveFieldsRoleId = fieldsRoleId || roles[0]?.id || ''
  const fieldVisQuery = useFieldVisibility(effectiveFieldsRoleId || undefined, { page: 1, limit: 500 })
  const serverMatrix: FieldVisibilityRow[] = useMemo(
    () => fieldVisQuery.data?.rows ?? [],
    [fieldVisQuery.data],
  )
  const [edits, setEdits] = useState<Record<string, FieldVisibility>>({})
  const [fieldsReason, setFieldsReason] = useState('')

  const setRoles = useSetUserRoles()
  const setScopes = useSetUserScopes()
  const deactivate = useDeactivateUser()
  const reactivate = useReactivateUser()
  const invite = useInviteUser()
  const resend = useResendInvitation()
  const relink = useLinkEssPerson()
  const [invitationIssued, setInvitationIssued] = useState<InvitationIssued | null>(null)
  const setFieldVisibility = useSetFieldVisibility()

  const shownVisibility = (row: FieldVisibilityRow): FieldVisibility =>
    edits[fieldKey(row)] ?? row.visibility

  const [grantsOpenCount, setGrantsOpenCount] = useState(0)
  function openGrants(user: UserRow) {
    // Every open bumps the count that keys GrantsEditor below — the fresh mount is
    // the reset of every form field, even when the same user is opened twice without
    // a close in between (keyboard re-trigger); the MUTATIONS are page-owned (their
    // refusal Callout must linger after close), so their reset stays explicit here.
    setGrantsTargetId(user.id)
    setGrantsOpenCount((n) => n + 1)
    setRoles.reset()
    setScopes.reset()
  }

  function openDeactivate(user: UserRow) {
    setDeactivateTargetId(user.id)
    setDeactivateReason('')
    deactivate.reset()
  }

  function submitDeactivate() {
    if (!deactivateTarget || !reasonGiven(deactivateReason)) return
    deactivate.mutate(
      { userId: deactivateTarget.id, reason: deactivateReason.trim() },
      { onSuccess: () => setDeactivateTargetId(null) },
    )
  }

  function openReactivate(user: UserRow) {
    setReactivateTargetId(user.id)
    setReactivateReason('')
    reactivate.reset()
  }

  function submitReactivate() {
    if (!reactivateTarget || !reasonGiven(reactivateReason)) return
    reactivate.mutate(
      { userId: reactivateTarget.id, reason: reactivateReason.trim() },
      { onSuccess: () => setReactivateTargetId(null) },
    )
  }

  function openInvite() {
    setInviteName('')
    setInviteLogin('')
    setInviteEmail('')
    setInviteRoleId('')
    setInvitePerson(null)
    invite.reset()
    setInviteOpen(true)
  }

  function submitInvite() {
    if (!inviteName.trim() || !inviteLogin.trim() || !inviteEmail.trim()) return
    // ESS is refused without a person by the server (422); the form refuses it first so
    // the admin is not walked through a request the API will reject.
    if (inviteIsEss && !invitePerson) return
    invite.mutate(
      {
        // The realm law's quiet half (`inviteUserSchema`'s superRefine): a staff account
        // carrying a client_id reads like a harmless narrowing and is in fact an internal
        // account a later scope join will treat as a customer's. A-13 invites staff; the
        // external door is A-18.
        realm: 'staff',
        client_id: null,
        login: inviteLogin.trim(),
        display_name: inviteName.trim(),
        contact_email: inviteEmail.trim(),
        // `person_id` is sent ONLY for ESS: an ordinary staff invite carries none, and
        // the API refuses one on any other role.
        person_id: inviteIsEss ? invitePerson?.id ?? null : null,
        roles: inviteRoleId ? [inviteRoleId] : [],
        scopes: [],
      },
      {
        onSuccess: (issued) => {
          setInviteOpen(false)
          setInvitationIssued(issued)
        },
      },
    )
  }

  function openLinkPerson(user: UserRow) {
    setLinkTargetId(user.id)
    // Seed the picker with the CURRENT link so a rebind starts from what is there.
    setLinkPerson(
      user.person_id
        ? {
            id: user.person_id,
            name_ar: user.person_name_ar ?? '',
            master_job_number: user.person_master_job_number ?? null,
          }
        : null,
    )
    setLinkReason('')
    relink.reset()
  }

  function submitLinkPerson() {
    if (!linkTarget || !linkPerson || !reasonGiven(linkReason)) return
    relink.mutate(
      { userId: linkTarget.id, person_id: linkPerson.id, reason: linkReason.trim() },
      { onSuccess: () => setLinkTargetId(null) },
    )
  }

  function submitFieldVisibility() {
    if (!effectiveFieldsRoleId || !reasonGiven(fieldsReason) || serverMatrix.length === 0) return
    // The role's WHOLE matrix in one payload (`setFieldVisibilitySchema`), rebuilt from
    // the rows the server sent so a column nobody touched keeps the answer it had — the
    // primary key is (role, entity, field) and the last write wins.
    const rows: FieldVisibilityRow[] = serverMatrix.map((row) => ({
      entity: row.entity,
      field: row.field,
      visibility: shownVisibility(row),
    }))
    setFieldVisibility.mutate(
      { roleId: effectiveFieldsRoleId, rows, reason: fieldsReason.trim() },
      {
        onSuccess: () => {
          setEdits({})
          setFieldsReason('')
        },
      },
    )
  }

  const activeCount = usersQuery.data?.totals.active_count ?? 0
  const suspendedCount = usersQuery.data?.totals.suspended_count ?? 0
  const externalCount = usersQuery.data?.totals.external_count ?? 0

  const userCols: Col<UserRow>[] = [
    {
      key: 'name', header: 'المستخدم', sticky: true,
      render: (u) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{u.display_name}</div>
          <Code className="text-[10px] text-slate-400">{u.login}</Code>
        </div>
      ),
    },
    {
      // The person this login belongs to — the whole meaning of an ESS account. Shown
      // by name and job number (DS-11: codes are mono), never as the `person_id` ULID.
      key: 'person', header: 'الموظف المرتبط',
      render: (u) => u.person_id ? (
        <div className="min-w-0">
          <div className="text-slate-700 truncate">{u.person_name_ar ?? '—'}</div>
          {u.person_master_job_number && (
            <Code className="text-[10px] text-slate-400">{u.person_master_job_number}</Code>
          )}
        </div>
      ) : (
        <span className="text-[10px] text-slate-400">—</span>
      ),
    },
    {
      key: 'roles', header: 'الأدوار الممنوحة',
      render: (u) => (
        <span className="flex items-center gap-1 flex-wrap">
          {u.roles.length === 0 && <span className="text-[10px] text-slate-400">لا دور ممنوح</span>}
          {u.roles.map((grant) => (
            <Badge
              key={`${grant.role_id}-${grant.valid_from}`}
              tone={isClosed(grant, today) ? 'slate' : 'blue'}
            >
              {grant.name_ar}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'scopes', header: 'نطاق البيانات',
      render: (u) => (
        <span className="flex items-center gap-1 flex-wrap">
          {u.scopes.length === 0 && <span className="text-[10px] text-slate-400">بلا تحديد</span>}
          {u.scopes.map((scope) => (
            <Badge
              key={`${scope.scope_kind}-${scope.scope_ref}-${scope.valid_from}`}
              tone={isClosed(scope, today) ? 'slate' : 'purple'}
            >
              {SCOPE_KIND_LABEL[scope.scope_kind]} · {scopeRefLabel(scope, scopeNames)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (u) => (
        <span className="flex items-center justify-center gap-1 flex-wrap">
          <Badge tone={STATUS_TONE[u.status]} dot>{STATUS_LABEL[u.status]}</Badge>
          {/* DS-59: a refusal readable at a glance, never a message that appears only
              after somebody tries. `is_self` is the server's word, not a comparison. */}
          {u.is_self && <Badge tone="slate"><Lock className="w-2.5 h-2.5" />مقفل — حسابك</Badge>}
        </span>
      ),
    },
    {
      key: 'lastLogin', header: 'آخر دخول', numeric: true,
      render: (u) => u.last_login_at
        ? <Code className="text-[10px]">{fmtDateTime(u.last_login_at)}</Code>
        : <span className="text-[10px] text-slate-400">لم يدخل بعد</span>,
    },
    {
      key: 'action', header: 'إجراء', align: 'center',
      render: (u) => u.is_self ? (
        <span className="text-[10px] text-slate-400">لا يعدّل المستخدم صلاحياته بنفسه</span>
      ) : (
        <span className="flex items-center justify-center gap-1 flex-wrap">
          <Button data-testid={TESTIDS.a13.editGrants} className="text-[10px] px-2 py-1" icon={<KeyRound className="w-3 h-3" />} onClick={() => openGrants(u)}>
            الأدوار
          </Button>
          {u.status === 'invited' && (
            <Button
              data-testid={TESTIDS.a13.resendInvite} className="text-[10px] px-2 py-1" icon={<Send className="w-3 h-3" />}
              disabled={resend.isPending}
              onClick={() => resend.mutate(u.id, { onSuccess: (issued) => setInvitationIssued(issued) })}
            >
              توليد رابط دعوة جديد
            </Button>
          )}
          {isEssAccount(u) && (
            <Button
              data-testid={TESTIDS.a13.linkPerson} className="text-[10px] px-2 py-1" icon={<UserCheck className="w-3 h-3" />}
              onClick={() => openLinkPerson(u)}
            >
              ربط بموظف
            </Button>
          )}
          {u.status !== 'deactivated' && (
            <Button data-testid={TESTIDS.a13.deactivate} variant="danger" className="text-[10px] px-2 py-1" icon={<Ban className="w-3 h-3" />} onClick={() => openDeactivate(u)}>
              تعطيل
            </Button>
          )}
          {u.status === 'deactivated' && (
            <Button data-testid={TESTIDS.a13.reactivate} className="text-[10px] px-2 py-1" icon={<RotateCcw className="w-3 h-3" />} onClick={() => openReactivate(u)}>
              إعادة تفعيل
            </Button>
          )}
        </span>
      ),
    },
  ]

  const roleCols: Col<RoleRow>[] = [
    { key: 'name', header: 'الدور', sticky: true, render: (r) => <span className="font-bold text-slate-800">{r.name_ar}</span> },
    { key: 'code', header: 'الرمز', render: (r) => <Code>{r.code}</Code> },
    { key: 'realm', header: 'المجال', align: 'center', render: (r) => <Badge tone={r.realm === 'external' ? 'purple' : 'blue'}>{r.realm === 'external' ? 'خارجي' : 'داخلي'}</Badge> },
    { key: 'system', header: 'مصدره', align: 'center', render: (r) => r.is_system ? <Badge tone="slate">مصفوفة التفويض</Badge> : <Badge tone="amber">مُنشأ يدوياً</Badge> },
    { key: 'holders', header: 'عدد الحاملين', numeric: true, render: (r) => <Num value={r.user_count} kind="int" tone={r.user_count === 0 ? 'muted' : 'auto'} /> },
  ]

  const fieldCols: Col<FieldVisibilityRow>[] = [
    {
      key: 'column', header: 'العمود', sticky: true,
      render: (row) => <Code className="font-bold">{row.entity}.{row.field}</Code>,
    },
    {
      key: 'visibility', header: 'الظهور', align: 'center',
      render: (row) => (
        <Select
          data-testid={TESTIDS.a13.fieldVisibility}
          aria-label={`ظهور ${row.entity}.${row.field}`}
          className="w-32 text-[11px] mx-auto"
          value={shownVisibility(row)}
          onChange={(e) => setEdits((prev) => ({ ...prev, [fieldKey(row)]: e.target.value as FieldVisibility }))}
        >
          {VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
        </Select>
      ),
    },
    {
      key: 'meaning', header: 'ما يصل إلى العميل', align: 'center',
      render: (row) => {
        const v = shownVisibility(row)
        return (
          <Badge tone={VISIBILITY_TONE[v]}>
            {v === 'visible' ? 'القيمة كاملة' : v === 'masked' ? 'قيمة مقنّعة مع بيان وجودها' : 'المفتاح غائب عن الاستجابة'}
          </Badge>
        )
      },
    },
  ]

  const grantsError = setRoles.error ?? setScopes.error

  return (
    <Page
      screen={screen}
      icon={<UserCog className="w-4 h-4" />}
      actions={tab === 'users'
        ? <Button data-testid={TESTIDS.a13.invite} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openInvite}>دعوة مستخدم</Button>
        : undefined}
      toolbar={
        <>
          <Control label="بحث">
            <Input
              data-testid={TESTIDS.a13.userSearch}
              value={query}
              onChange={(e) => { setQuery(e.target.value); resetPage() }}
              placeholder="اسم المستخدم أو اسم الدخول…"
              className="w-48"
            />
          </Control>
          <Control label="الحالة">
            <Select
              data-testid={TESTIDS.a13.statusFilter}
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as UserStatus | ''); resetPage() }}
            >
              <option value="">الكل</option>
              {(Object.keys(STATUS_LABEL) as UserStatus[]).map((status) => (
                <option key={status} value={status}>{STATUS_LABEL[status]}</option>
              ))}
            </Select>
          </Control>
          <span className="mr-auto" />
          {usersQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      {usersQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل دليل المستخدمين">
          {usersQuery.error.messageAr || usersQuery.error.messageEn}
        </Callout>
      )}
      {rolesQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل كتالوج الأدوار">
          {rolesQuery.error.messageAr || rolesQuery.error.messageEn}
        </Callout>
      )}
      {deactivate.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُنفَّذ التعطيل">
          {deactivate.error.messageAr || deactivate.error.messageEn}
        </Callout>
      )}
      {reactivate.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُنفَّذ إعادة التفعيل">
          {reactivate.error.messageAr || reactivate.error.messageEn}
        </Callout>
      )}
      {invite.isError && !inviteOpen && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُقبل الدعوة">
          {invite.error.messageAr || invite.error.messageEn}
        </Callout>
      )}
      {relink.isError && !linkTarget && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُقبل ربط الحساب بالموظف">
          {relink.error.messageAr || relink.error.messageEn}
        </Callout>
      )}
      {setFieldVisibility.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُقبل تغيير ظهور الحقول">
          {setFieldVisibility.error.messageAr || setFieldVisibility.error.messageEn}
        </Callout>
      )}
      {grantsError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُقبل تعديل الصلاحيات">
          {grantsError.messageAr || grantsError.messageEn}
        </Callout>
      )}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard
          label="إجمالي المستخدمين" value={<Num value={totalUsers} kind="int" />}
          icon={<Users className="w-4 h-4" />} tone="blue" context="ما يعدّه الخادم عن المجموعة كاملة"
        />
        <KpiCard
          label="حسابات نشطة" value={<Num value={activeCount} kind="int" />}
          icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald"
          context={<span>من أصل <Num value={totalUsers} kind="int" /> حساباً في المجموعة المفلترة</span>}
        />
        <KpiCard
          label="حسابات موقوفة" value={<Num value={suspendedCount} kind="int" />}
          icon={<Ban className="w-4 h-4" />} tone="amber"
          context={<span>من أصل <Num value={totalUsers} kind="int" /> حساباً في المجموعة المفلترة</span>}
        />
        <KpiCard
          label="هويات خارجية (عميل)" value={<Num value={externalCount} kind="int" />}
          icon={<ShieldCheck className="w-4 h-4" />} tone="purple"
          context="دورة حياة لا تسجيل — §5.8"
        />
      </div>

      <Card bodyClass="p-0" className="shrink-0">
        <Tabs
          data-testid={TESTIDS.a13.tabs}
          tabs={TABS.map((item) => ({
            ...item,
            testId: item.id === 'users' ? TESTIDS.a13.usersTab : item.id === 'matrix' ? TESTIDS.a13.rolesTab : TESTIDS.a13.grantsTab,
          }))}
          active={tab} onChange={(id) => setTab(id as Tab)}
        />
      </Card>

      <div className="flex-1 min-h-0 space-y-3">
        {tab === 'users' && (
          <Card
            title="المستخدمون" icon={<Users className="w-3.5 h-3.5" />} refId="§4.9 · §5.8" bodyClass="p-0"
            /* INV-9: the count the SERVER computed over the whole filtered directory, not
               the number of rows this page happens to be drawing. */
            footer={
              <div className="flex items-center justify-between gap-2">
                <RowCount n={totalUsers} label="حساباً" />
                <Pager data-testid={TESTIDS.a13.pager} page={page} limit={limit} totalRowCount={totalUsers} onPage={setPage} />
              </div>
            }
          >
            <DataTable rowTestId={TESTIDS.a13.row}
              cols={userCols} rows={users} rowKey={(u) => u.id}
              rowTone={(u) => u.is_self ? 'muted' : u.status === 'deactivated' ? 'muted' : undefined}
              totals={usersQuery.data?.totals}
              totalRowCount={usersQuery.data?.total_row_count}
              empty={usersQuery.isPending ? 'جارٍ تحميل الدليل…' : 'لا توجد حسابات'}
            />
          </Card>
        )}

        {tab === 'matrix' && (
          <>
            <Callout tone="amber" title="مصفوفة الأدوار مرجع للقراءة، وليست محرِّراً" right={<RefTag>§4.9 · BR-16</RefTag>}>
              جدول <span className="num">role_permission</span> يُزرع من مصفوفة التفويض، وكل دور مزروع هو
              <span className="font-bold"> دور نظام</span>: لا تعرض المرحلة 1 أي منفذ لقراءته أو تعديله، وأي تعديل هنا
              كان سيُمحى مع أول إعادة زرع. ما يُعرض أدناه هو كتالوج الأدوار كما يرسله الخادم — الرمز، المجال، ومن يحمله.
            </Callout>
            <Card
              title="كتالوج الأدوار" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="§4.9" bodyClass="p-0"
              footer={<RowCount n={rolesQuery.data?.total_row_count ?? 0} label="دوراً" />}
            >
              <DataTable rowTestId={TESTIDS.a13.row}
                cols={roleCols} rows={roles} rowKey={(r) => r.id}
                totals={rolesQuery.data?.totals}
                totalRowCount={rolesQuery.data?.total_row_count}
                empty={rolesQuery.isPending ? 'جارٍ تحميل الأدوار…' : 'لا توجد أدوار'}
              />
            </Card>
          </>
        )}

        {tab === 'fields' && (
          <>
            <Card
              title="ظهور الحقول الحسّاسة حسب الدور" icon={<Eye className="w-3.5 h-3.5" />} refId="§4.9 · §7.3" bodyClass="p-0"
              actions={
                <Select
                  data-testid={TESTIDS.a13.fieldRole}
                  aria-label="الدور" className="w-52 text-[11px]"
                  value={effectiveFieldsRoleId}
                  onChange={(e) => { setFieldsRoleId(e.target.value); setEdits({}) }}
                >
                  {roles.length === 0 && <option value="">— لا أدوار —</option>}
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </Select>
              }
              footer={<RowCount n={fieldVisQuery.data?.total_row_count ?? 0} label="عموداً حسّاساً" />}
            >
              <DataTable rowTestId={TESTIDS.a13.row}
                cols={fieldCols} rows={serverMatrix} rowKey={(row) => fieldKey(row)}
                empty={fieldVisQuery.isPending ? 'جارٍ تحميل المصفوفة…' : 'لا توجد أعمدة محكومة لهذا الدور'}
              />
            </Card>

            <Card title="تطبيق التغيير" icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="§5.8 · PD-44">
              <Callout tone="amber" className="mb-2">
                كشف عمود أو تقنيعه تغييرٌ لا يُجرى بصمت: السبب جزء من الطلب، ويُسجَّل مع الحدث في المعاملة نفسها.
              </Callout>
              <Field label="سبب تغيير الظهور" required>
                <Textarea
                  data-testid={TESTIDS.a13.fieldsReason}
                  aria-label="سبب تغيير الظهور" value={fieldsReason}
                  onChange={(e) => setFieldsReason(e.target.value)}
                  placeholder="مثال: قرار حماية البيانات — مشرفو المواقع لا يحتاجون الرقم الوطني"
                />
              </Field>
              <div className="flex items-center justify-between gap-2 mt-2">
                <span className="text-[10px] text-slate-500">
                  يُرسَل المصفوفة كاملة (<Num value={serverMatrix.length} kind="int" /> عموداً) لا الخلية المتغيّرة وحدها.
                </span>
                <Button
                  data-testid={TESTIDS.a13.saveFields}
                  variant="primary"
                  disabled={!reasonGiven(fieldsReason) || serverMatrix.length === 0 || setFieldVisibility.isPending}
                  onClick={submitFieldVisibility}
                >
                  حفظ
                </Button>
              </div>
            </Card>

            <Card title="معاينة المصفوفة — ما يصل إلى حامل الدور" icon={<Eye className="w-3.5 h-3.5" />} refId="PD-26">
              <p className="text-[10px] text-slate-500 mb-2">
                المعاينة مبنية على صفوف الظهور نفسها ولا تحمل أي بيانات موظف: التقنيع تصفيةُ إسقاط على الخادم،
                وهذه الشاشة تعكسه ولا تنفّذه.
              </p>
              <div className="grid grid-cols-3 gap-3">
                {serverMatrix.map((row) => {
                  const v = shownVisibility(row)
                  return (
                    <div key={fieldKey(row)} className="min-w-0 border border-slate-200 rounded p-2">
                      <Code className="text-[10px] text-slate-500">{row.entity}.{row.field}</Code>
                      <div className="text-xs font-bold text-slate-800 truncate mt-0.5">
                        {v === 'visible' && <span className="text-emerald-700">القيمة كاملة</span>}
                        {v === 'masked' && <span className="num text-slate-400">•••</span>}
                        {v === 'hidden' && <span className="text-slate-400">لا مفتاح في الاستجابة</span>}
                      </div>
                    </div>
                  )
                })}
                {serverMatrix.length === 0 && (
                  <span className="text-[11px] text-slate-400">لا توجد أعمدة محكومة لهذا الدور.</span>
                )}
              </div>
            </Card>
          </>
        )}
      </div>

      {/* ── the dated-grant editor (PD-46, INV-10, §2.8) ───────────────────── */}
      {/* The key IS the form-field reset: every openGrants mounts a FRESH
          GrantsEditor (fresh field state) — the reset openGrants used to do by
          hand. The mutations stay page-owned so their refusal Callout above
          lingers after close; openGrants resets them explicitly. */}
      <GrantsEditor
        key={grantsTargetId ? `${grantsTargetId}:${grantsOpenCount}` : 'closed'}
        user={grantsTarget}
        roleOptions={roleOptions}
        roleOptionsTruncated={rolesQuery.truncated}
        scopeNames={scopeNames}
        scopeOptionsTruncated={scopeOptionsTruncated}
        today={today}
        onClose={() => setGrantsTargetId(null)}
        setRoles={setRoles}
        setScopes={setScopes}
      />

      {/* ── deactivation (INV-10, §5.8) ────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a13.deactivateDialog}
        open={!!deactivateTarget} onClose={() => setDeactivateTargetId(null)}
        title={`تعطيل حساب — ${deactivateTarget?.display_name ?? ''}`}
        icon={<Ban className="w-4 h-4" />} width="max-w-lg"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setDeactivateTargetId(null)}>تراجع</Button>
            <Button data-testid={TESTIDS.a13.confirmDeactivate} variant="danger" disabled={!reasonGiven(deactivateReason) || deactivate.isPending} onClick={submitDeactivate}>
              تأكيد التعطيل
            </Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          الحساب يبقى في الدليل وتتغيّر حالته — أرشفة لا حذف. الجلسات القائمة تُلغى في المعاملة نفسها.
        </Callout>
        <Field label="سبب التعطيل" required refId="§5.8 · PD-44">
          <Textarea
            data-testid={TESTIDS.a13.deactivateReason}
            aria-label="سبب التعطيل" value={deactivateReason} onChange={(e) => setDeactivateReason(e.target.value)}
            placeholder="مثال: انتهاء الانتداب إلى موقع سمنترا"
          />
        </Field>
      </Modal>

      {/* ── reactivation (the way back from INV-10's archive) ──────────────── */}
      <Modal
        data-testid={TESTIDS.a13.reactivateDialog}
        open={!!reactivateTarget} onClose={() => setReactivateTargetId(null)}
        title={`إعادة تفعيل حساب — ${reactivateTarget?.display_name ?? ''}`}
        icon={<RotateCcw className="w-4 h-4" />} width="max-w-lg"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setReactivateTargetId(null)}>تراجع</Button>
            <Button data-testid={TESTIDS.a13.confirmReactivate} variant="primary" disabled={!reasonGiven(reactivateReason) || reactivate.isPending} onClick={submitReactivate}>
              تأكيد إعادة التفعيل
            </Button>
          </>
        }
      >
        <Callout tone="blue" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
          يعود الحساب نشطاً بأدواره ونطاقاته كما كانت. حساب لم يُعيّن كلمة مرور بعد يعود «مدعواً» ويحتاج رابط دعوة جديداً. مندوب عميل أُنهي حسابه من جهة العميل لا يُعاد تفعيله بل يُدعى من جديد.
        </Callout>
        <Field label="سبب إعادة التفعيل" required refId="§5.8 · PD-44">
          <Textarea
            data-testid={TESTIDS.a13.reactivateReason}
            aria-label="سبب إعادة التفعيل" value={reactivateReason} onChange={(e) => setReactivateReason(e.target.value)}
            placeholder="مثال: عودة من الإجازة الطويلة إلى موقع سمنترا"
          />
        </Field>
      </Modal>

      {/* ── invitation (spec §2.5, the realm law) ──────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a13.inviteDialog}
        open={inviteOpen} onClose={() => setInviteOpen(false)}
        title="دعوة مستخدم جديد" icon={<Plus className="w-4 h-4" />} width="max-w-lg" refId="§2.5"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setInviteOpen(false)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.a13.submitInvite}
              variant="primary" icon={<Plus className="w-3.5 h-3.5" />}
              disabled={
                !inviteName.trim() || !inviteLogin.trim() || !inviteEmail.trim()
                || (inviteIsEss && !invitePerson) || invite.isPending
              }
              onClick={submitInvite}
            >
              إرسال الدعوة
            </Button>
          </>
        }
      >
        {/* GAP-001 (gap retest 28 Sep): the refusal lives INSIDE the open dialog — a page-level
            callout sat behind the modal and hid the login the admin needs («حساب قائم باسم …»). */}
        {invite.isError && (
          <Callout data-testid={TESTIDS.a13.inviteError} tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُقبل الدعوة">
            {invite.error.messageAr || invite.error.messageEn}
          </Callout>
        )}
        <Field label="الاسم الكامل" required>
          <Input data-testid={TESTIDS.a13.inviteName} aria-label="الاسم الكامل" value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="اسم المستخدم الكامل" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم الدخول" required hint="فريد داخل المجال — (realm, login)">
            <Input data-testid={TESTIDS.a13.inviteLogin} aria-label="اسم الدخول" value={inviteLogin} onChange={(e) => setInviteLogin(e.target.value)} placeholder="U-181" />
          </Field>
          <Field label="البريد الإلكتروني" required hint="إليه يُرسَل رابط الدعوة لمرة واحدة">
            <Input data-testid={TESTIDS.a13.inviteEmail} aria-label="البريد الإلكتروني" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@tajwal.example" />
          </Field>
        </div>
        <Field label="الدور الممنوح">
          <Select data-testid={TESTIDS.a13.inviteRole} aria-label="الدور الممنوح" value={inviteRoleId} onChange={(e) => setInviteRoleId(e.target.value)}>
            <option value="">— بلا دور —</option>
            {inviteStaffRoles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
            {/* ESS is offered DELIBERATELY, not as a side effect of `realm === 'staff'`:
                choosing it is what reveals the person the login belongs to. */}
            {essRole && <option value={essRole.id}>{essRole.name_ar}</option>}
          </Select>
        </Field>
        {inviteIsEss && (
          <Field
            label="الموظف المرتبط" required
            hint="حساب الخدمة الذاتية يقرأ بيانات موظف واحد فقط، فلا بد من اختياره"
          >
            <PersonPicker
              data-testid={TESTIDS.a13.invitePerson}
              value={invitePerson?.id ?? null}
              selected={invitePerson}
              onChange={(person) => {
                setInvitePerson(person)
                // The full name defaults from the person — the admin can still correct it.
                if (person) setInviteName(person.name_ar)
              }}
            />
          </Field>
        )}
        <p className="text-[10px] text-slate-400">
          <RefTag>§2.5</RefTag> هذه الشاشة تدعو حسابات داخلية فقط، ولذلك لا تحمل الدعوة عميلاً: حساب داخلي مقيَّد بعميل
          يبدو تضييقاً بريئاً وهو في الحقيقة حساب Tajwal تعامله ارتباطات النطاق لاحقاً كحساب عميل. دعوة ممثل العميل من A-18.
          {' '}وحساب «الخدمة الذاتية للموظف» يُربط بموظف واحد، وهو نطاق ما يراه في بوابة الموظف.
        </p>
      </Modal>

      {/* ── relinking an ESS account (the link IS the S-1 scope) ────────────── */}
      <Modal
        data-testid={TESTIDS.a13.linkPersonDialog}
        open={!!linkTarget} onClose={() => setLinkTargetId(null)}
        title={`ربط الحساب بموظف — ${linkTarget?.display_name ?? ''}`}
        icon={<UserCheck className="w-4 h-4" />} width="max-w-lg" refId="§2.10 · PD-44"
        footer={
          <>
            <Button data-testid={TESTIDS.a13.cancelLinkPerson} variant="ghost" onClick={() => setLinkTargetId(null)}>تراجع</Button>
            <Button
              data-testid={TESTIDS.a13.confirmLinkPerson}
              variant="primary"
              disabled={!linkPerson || !reasonGiven(linkReason) || relink.isPending}
              onClick={submitLinkPerson}
            >
              تأكيد الربط
            </Button>
          </>
        }
      >
        {relink.isError && (
          <Callout data-testid={TESTIDS.a13.linkPersonError} tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُقبل ربط الحساب بالموظف">
            {relink.error.messageAr || relink.error.messageEn}
          </Callout>
        )}
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          الربط يحدّد أي موظف يرى حامل هذا الحساب بياناته في بوابة الخدمة الذاتية. الموظف يجب أن يكون في الكيان
          القانوني نفسه، ولا يجوز أن يكون له حساب خدمة ذاتية فعّال آخر.
        </Callout>
        <Field label="الموظف المرتبط" required hint="ابحث بالاسم أو الرقم الوظيفي">
          <PersonPicker
            data-testid={TESTIDS.a13.linkPersonPicker}
            value={linkPerson?.id ?? null}
            selected={linkPerson}
            onChange={setLinkPerson}
          />
        </Field>
        <Field label="سبب الربط" required refId="§5.8 · PD-44">
          <Textarea
            data-testid={TESTIDS.a13.linkPersonReason}
            aria-label="سبب الربط" value={linkReason} onChange={(e) => setLinkReason(e.target.value)}
            placeholder="مثال: تصحيح ربط الحساب بالموظف الصحيح بعد خطأ في الإدخال"
          />
        </Field>
      </Modal>

      <InvitationLinkModal issued={invitationIssued} onClose={() => setInvitationIssued(null)} />
    </Page>
  )
}
