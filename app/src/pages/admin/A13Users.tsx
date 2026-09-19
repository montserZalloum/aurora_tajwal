import { useMemo, useState } from 'react'
import {
  UserCog, Users, ShieldCheck, Eye, Plus, Ban, CheckCircle2, AlertTriangle, Lock, KeyRound, Send,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Tabs, Segmented, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { InvitationLinkModal } from '../../ui/InvitationLinkModal'
import { SearchSelect, type SearchSelectOption } from '../../ui/SearchSelect'
import { fmtDate, fmtDateTime } from '../../lib/format'
import {
  useDeactivateUser, useFieldVisibility, useInviteUser, useResendInvitation, useRoles,
  useSetFieldVisibility, useSetUserRoles, useSetUserScopes, useUsers,
  type InvitationIssued,
} from '../../api/users'
import { useAllDepartments, useClients, useSites, useWorkPackages } from '../../api/org'
import type {
  DataScopeGrant, FieldVisibility, FieldVisibilityRow, RoleGrant, RoleRow, ScopeKind, UserRoleRow,
  UserRow, UserStatus,
} from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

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

/** `data_scope.scope_kind` — the CHECK in 0005_iam.sql, in the order it lists them. */
const SCOPE_KINDS: ScopeKind[] = ['legal_entity', 'client', 'site', 'department', 'work_package']

const SCOPE_KIND_LABEL: Record<ScopeKind, string> = {
  legal_entity: 'كيان قانوني',
  client: 'عميل',
  site: 'موقع',
  department: 'قسم',
  work_package: 'حزمة عمل',
}

/**
 * `legal_entity`'s only row (0003's seed, `default_legal_entity_id()`): third meeting
 * §2.4 deferred multi-company operation, and `kernel/org/index.ts` records that no
 * screen offers a choice among legal entities yet — so this scope kind is not a picker,
 * it is this one fixed id shown as a locked selection (`org.legal_entity_one_default`
 * keeps it true at the database).
 */
const DEFAULT_LEGAL_ENTITY: SearchSelectOption = {
  value: '00000000000000000000000000',
  label: 'تجوال',
  hint: 'TAJWAL — الكيان الافتراضي الوحيد',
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

/** The operator's own calendar date — "has this grant ended" is a question about the wall. */
function todayIso(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const fieldKey = (row: { entity: string; field: string }) => `${row.entity}.${row.field}`

/** §5.8 / `reasonText`: min 3 after trimming — "mandatory" has to mean more than non-empty. */
const reasonGiven = (value: string) => value.trim().length >= 3

type Tab = 'users' | 'matrix' | 'fields'
type GrantMode = 'role' | 'scope'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<Tab>('users')
  const [today] = useState(() => todayIso())

  const usersQuery = useUsers()
  const rolesQuery = useRoles()

  const users = useMemo(() => {
    // Presented in account-code order. Phase 0's `GET /users` orders by `created_at DESC`,
    // which reshuffles the directory every time somebody is invited; an administrator
    // scanning for a colleague should find the list where he left it.
    const rows = usersQuery.data?.rows ?? []
    return [...rows].sort((a, b) => a.login.localeCompare(b.login))
  }, [usersQuery.data])
  const roles: RoleRow[] = useMemo(() => rolesQuery.data?.rows ?? [], [rolesQuery.data])
  // The grant editor's role picker: the code beside the name (PD-29 — the code is what an
  // audit row names), the English name matched but not shown.
  const roleOptions: SearchSelectOption[] = useMemo(
    () => roles.map((r) => ({ value: r.id, label: r.name_ar, hint: `${r.code} · ${r.realm === 'external' ? 'خارجي' : 'داخلي'}`, keywords: r.name_en ?? undefined })),
    [roles],
  )
  const totalUsers = usersQuery.data?.total_row_count ?? users.length

  // ── the dated-grant editor ────────────────────────────────────────────────
  const [grantsTargetId, setGrantsTargetId] = useState<string | null>(null)
  const grantsTarget = users.find((u) => u.id === grantsTargetId) ?? null
  const [grantMode, setGrantMode] = useState<GrantMode>('role')
  const [pendingRoleId, setPendingRoleId] = useState('')
  const [pendingScopeKind, setPendingScopeKind] = useState<ScopeKind>('site')
  const [pendingScopeRef, setPendingScopeRef] = useState('')

  // The scope editor's «مرجع الصف» picker (§2.8): one options source per `scope_kind`,
  // so a grant can never carry a code that does not resolve to a real row (PD-46's
  // ancestor-chain matching in `kernel/iam/delegation.service.ts` reads `scope_ref`
  // literally — a typo used to close the scope silently instead of failing loudly).
  const clientsQuery = useClients()
  const sitesQuery = useSites()
  const allDepartmentsQuery = useAllDepartments()
  const workPackagesQuery = useWorkPackages()
  const scopeRefOptions: SearchSelectOption[] = useMemo(() => {
    switch (pendingScopeKind) {
      case 'legal_entity':
        return [DEFAULT_LEGAL_ENTITY]
      case 'client':
        return (clientsQuery.data?.rows ?? []).map((c) => (
          { value: c.id, label: c.name_ar, hint: c.code, keywords: c.name_en ?? undefined }
        ))
      case 'site':
        return (sitesQuery.data?.rows ?? []).map((s) => (
          { value: s.id, label: s.name_ar, hint: s.code, keywords: s.name_en ?? undefined }
        ))
      case 'department': {
        const siteById = new Map((sitesQuery.data?.rows ?? []).map((s) => [s.id, s] as const))
        return (allDepartmentsQuery.data?.rows ?? []).map((d) => {
          const site = siteById.get(d.site_id)
          return {
            value: d.id, label: d.name_ar,
            hint: site ? `${d.code} · ${site.name_ar}` : d.code,
            keywords: d.name_en ?? undefined,
          }
        })
      }
      case 'work_package':
        return (workPackagesQuery.data?.rows ?? []).map((w) => (
          { value: w.id, label: w.name, hint: w.po_number ?? undefined }
        ))
      default:
        return []
    }
  }, [pendingScopeKind, clientsQuery.data, sitesQuery.data, allDepartmentsQuery.data, workPackagesQuery.data])

  const [validFrom, setValidFrom] = useState('')
  const [validTo, setValidTo] = useState('')
  const [grantReason, setGrantReason] = useState('')

  // ── deactivation ──────────────────────────────────────────────────────────
  const [deactivateTargetId, setDeactivateTargetId] = useState<string | null>(null)
  const deactivateTarget = users.find((u) => u.id === deactivateTargetId) ?? null
  const [deactivateReason, setDeactivateReason] = useState('')

  // ── invitation ────────────────────────────────────────────────────────────
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteName, setInviteName] = useState('')
  const [inviteLogin, setInviteLogin] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRoleId, setInviteRoleId] = useState('')

  // ── the field-visibility matrix ───────────────────────────────────────────
  const [fieldsRoleId, setFieldsRoleId] = useState('')
  const effectiveFieldsRoleId = fieldsRoleId || roles[0]?.id || ''
  const fieldVisQuery = useFieldVisibility(effectiveFieldsRoleId || undefined)
  const serverMatrix: FieldVisibilityRow[] = useMemo(
    () => fieldVisQuery.data?.rows ?? [],
    [fieldVisQuery.data],
  )
  const [edits, setEdits] = useState<Record<string, FieldVisibility>>({})
  const [fieldsReason, setFieldsReason] = useState('')

  const setRoles = useSetUserRoles()
  const setScopes = useSetUserScopes()
  const deactivate = useDeactivateUser()
  const invite = useInviteUser()
  const resend = useResendInvitation()
  const [invitationIssued, setInvitationIssued] = useState<InvitationIssued | null>(null)
  const setFieldVisibility = useSetFieldVisibility()

  const shownVisibility = (row: FieldVisibilityRow): FieldVisibility =>
    edits[fieldKey(row)] ?? row.visibility

  function openGrants(user: UserRow) {
    setGrantsTargetId(user.id)
    setGrantMode('role')
    setPendingRoleId('')
    setPendingScopeKind('site')
    setPendingScopeRef('')
    setValidFrom('')
    setValidTo('')
    setGrantReason('')
    setRoles.reset()
    setScopes.reset()
  }

  function submitGrants() {
    if (!grantsTarget || !reasonGiven(grantReason)) return
    if (grantMode === 'role') {
      // The COMPLETE dated grant set, newest first: the grants the account already holds
      // travel with the new one, closed periods included. A delta API produces an audit
      // trail that has to be replayed to be read, and dropping a period that ended
      // deletes the answer to "who could approve this in May".
      const grants: RoleGrant[] = []
      if (pendingRoleId && validFrom) {
        grants.push({ role_id: pendingRoleId, valid_from: validFrom, valid_to: validTo || null })
      }
      for (const held of grantsTarget.roles) {
        grants.push({ role_id: held.role_id, valid_from: held.valid_from, valid_to: held.valid_to })
      }
      setRoles.mutate(
        { userId: grantsTarget.id, grants, reason: grantReason.trim() },
        { onSuccess: () => setGrantsTargetId(null) },
      )
      return
    }
    const scopes: DataScopeGrant[] = []
    if (pendingScopeRef.trim() && validFrom) {
      scopes.push({
        scope_kind: pendingScopeKind,
        scope_ref: pendingScopeRef.trim(),
        valid_from: validFrom,
        valid_to: validTo || null,
      })
    }
    for (const held of grantsTarget.scopes) {
      scopes.push({
        scope_kind: held.scope_kind,
        scope_ref: held.scope_ref,
        valid_from: held.valid_from,
        valid_to: held.valid_to,
      })
    }
    setScopes.mutate(
      { userId: grantsTarget.id, scopes, reason: grantReason.trim() },
      { onSuccess: () => setGrantsTargetId(null) },
    )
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

  function openInvite() {
    setInviteName('')
    setInviteLogin('')
    setInviteEmail('')
    setInviteRoleId('')
    invite.reset()
    setInviteOpen(true)
  }

  function submitInvite() {
    if (!inviteName.trim() || !inviteLogin.trim() || !inviteEmail.trim()) return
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

  const activeCount = users.filter((u) => u.status === 'active').length
  const suspendedCount = users.filter((u) => u.status === 'suspended').length
  const externalCount = users.filter((u) => u.realm === 'external').length

  const ended = (validityTo: string | null) => validityTo !== null && validityTo <= today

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
      key: 'roles', header: 'الأدوار الممنوحة',
      render: (u) => (
        <span className="flex items-center gap-1 flex-wrap">
          {u.roles.length === 0 && <span className="text-[10px] text-slate-400">لا دور ممنوح</span>}
          {u.roles.map((grant) => (
            <Badge
              key={`${grant.role_id}-${grant.valid_from}`}
              tone={ended(grant.valid_to) ? 'slate' : 'blue'}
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
            <span key={`${scope.scope_kind}-${scope.scope_ref}-${scope.valid_from}`} className="text-[10px] text-slate-600">
              {SCOPE_KIND_LABEL[scope.scope_kind]} <Code>{scope.scope_ref}</Code>
            </span>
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
          <Button className="text-[10px] px-2 py-1" icon={<KeyRound className="w-3 h-3" />} onClick={() => openGrants(u)}>
            الأدوار
          </Button>
          {u.status === 'invited' && (
            <Button
              className="text-[10px] px-2 py-1" icon={<Send className="w-3 h-3" />}
              disabled={resend.isPending}
              onClick={() => resend.mutate(u.id, { onSuccess: (issued) => setInvitationIssued(issued) })}
            >
              توليد رابط دعوة جديد
            </Button>
          )}
          {u.status !== 'deactivated' && (
            <Button variant="danger" className="text-[10px] px-2 py-1" icon={<Ban className="w-3 h-3" />} onClick={() => openDeactivate(u)}>
              تعطيل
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

  /** PD-46: a grant is a period, and a withdrawn one is a period that CLOSED. Both dates
   *  are their own `<Code>` so each is readable — and monospace/LTR (DS-11 / DS-51). */
  const grantCols: Col<UserRoleRow>[] = [
    { key: 'role', header: 'الدور', sticky: true, render: (g) => <Badge tone={ended(g.valid_to) ? 'slate' : 'blue'}>{g.name_ar}</Badge> },
    { key: 'code', header: 'الرمز', render: (g) => <Code className="text-[10px]">{g.code}</Code> },
    { key: 'from', header: 'من تاريخ', render: (g) => <Code>{fmtDate(g.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (g) => g.valid_to ? <Code>{fmtDate(g.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge> },
    { key: 'state', header: 'الحالة', align: 'center', render: (g) => ended(g.valid_to) ? <Badge tone="slate">فترة منتهية</Badge> : <Badge tone="emerald" dot>سارٍ</Badge> },
  ]

  const scopeCols: Col<DataScopeGrant>[] = [
    { key: 'kind', header: 'النوع', sticky: true, render: (s) => <Badge tone="purple">{SCOPE_KIND_LABEL[s.scope_kind]}</Badge> },
    { key: 'ref', header: 'المرجع', render: (s) => <Code className="font-bold">{s.scope_ref}</Code> },
    { key: 'from', header: 'من تاريخ', render: (s) => <Code>{fmtDate(s.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (s) => s.valid_to ? <Code>{fmtDate(s.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge> },
  ]

  const grantsSaving = setRoles.isPending || setScopes.isPending
  const grantsError = setRoles.error ?? setScopes.error

  return (
    <Page
      screen={screen}
      icon={<UserCog className="w-4 h-4" />}
      actions={tab === 'users'
        ? <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openInvite}>دعوة مستخدم</Button>
        : undefined}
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
      {invite.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُقبل الدعوة">
          {invite.error.messageAr || invite.error.messageEn}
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
          context={<span>من أصل <Num value={users.length} kind="int" /> صفاً معروضاً</span>}
        />
        <KpiCard
          label="حسابات موقوفة" value={<Num value={suspendedCount} kind="int" />}
          icon={<Ban className="w-4 h-4" />} tone="amber"
          context={<span>من أصل <Num value={users.length} kind="int" /> صفاً معروضاً</span>}
        />
        <KpiCard
          label="هويات خارجية (عميل)" value={<Num value={externalCount} kind="int" />}
          icon={<ShieldCheck className="w-4 h-4" />} tone="purple"
          context="دورة حياة لا تسجيل — §5.8"
        />
      </div>

      <Card bodyClass="p-0" className="shrink-0">
        <Tabs tabs={TABS} active={tab} onChange={(id) => setTab(id as Tab)} />
      </Card>

      <div className="flex-1 min-h-0 space-y-3">
        {tab === 'users' && (
          <Card
            title="المستخدمون" icon={<Users className="w-3.5 h-3.5" />} refId="§4.9 · §5.8" bodyClass="p-0"
            /* INV-9: the count the SERVER computed over the whole filtered directory, not
               the number of rows this page happens to be drawing. */
            footer={<RowCount n={totalUsers} label="حساباً" />}
          >
            <DataTable
              cols={userCols} rows={users} rowKey={(u) => u.id}
              rowTone={(u) => u.is_self ? 'muted' : u.status === 'deactivated' ? 'muted' : undefined}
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
              footer={<RowCount n={rolesQuery.data?.total_row_count ?? roles.length} label="دوراً" />}
            >
              <DataTable
                cols={roleCols} rows={roles} rowKey={(r) => r.id}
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
                  aria-label="الدور" className="w-52 text-[11px]"
                  value={effectiveFieldsRoleId}
                  onChange={(e) => { setFieldsRoleId(e.target.value); setEdits({}) }}
                >
                  {roles.length === 0 && <option value="">— لا أدوار —</option>}
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </Select>
              }
              footer={<RowCount n={fieldVisQuery.data?.total_row_count ?? serverMatrix.length} label="عموداً حسّاساً" />}
            >
              <DataTable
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
      <Modal
        open={!!grantsTarget} onClose={() => setGrantsTargetId(null)}
        title={`الأدوار ونطاقات البيانات — ${grantsTarget?.display_name ?? ''}`}
        icon={<KeyRound className="w-4 h-4" />} width="max-w-3xl" refId="§2.5 · §2.8"
        footer={
          <>
            <Button variant="ghost" onClick={() => setGrantsTargetId(null)}>إلغاء</Button>
            <Button variant="primary" disabled={!reasonGiven(grantReason) || grantsSaving} onClick={submitGrants}>حفظ</Button>
          </>
        }
      >
        <Card title="الأدوار الممنوحة" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={grantCols}
            rows={grantsTarget?.roles ?? []}
            rowKey={(g) => `${g.role_id}-${g.valid_from}`}
            rowTone={(g) => ended(g.valid_to) ? 'muted' : undefined}
            empty="لا أدوار ممنوحة"
          />
        </Card>

        <Card title="نطاقات البيانات" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={scopeCols}
            rows={grantsTarget?.scopes ?? []}
            rowKey={(s) => `${s.scope_kind}-${s.scope_ref}-${s.valid_from}`}
            empty="لا نطاقات مسندة"
          />
        </Card>

        <Segmented
          value={grantMode}
          onChange={(v) => setGrantMode(v)}
          options={[{ value: 'role', label: 'الأدوار' }, { value: 'scope', label: 'نطاقات البيانات' }]}
        />

        {grantMode === 'role' ? (
          <Field label="الدور المضاف" refId="§2.5">
            <SearchSelect
              aria-label="الدور المضاف"
              value={pendingRoleId}
              onChange={setPendingRoleId}
              options={roleOptions}
              emptyLabel="— بلا إضافة —"
              placeholder="ابحث باسم الدور أو رمزه…"
            />
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="نوع النطاق" refId="§2.8">
              <Select
                aria-label="نوع النطاق" value={pendingScopeKind}
                onChange={(e) => {
                  const kind = e.target.value as ScopeKind
                  setPendingScopeKind(kind)
                  setPendingScopeRef(kind === 'legal_entity' ? DEFAULT_LEGAL_ENTITY.value : '')
                }}
              >
                {SCOPE_KINDS.map((k) => <option key={k} value={k}>{SCOPE_KIND_LABEL[k]}</option>)}
              </Select>
            </Field>
            <Field label="مرجع الصف" hint="السجل الذي يُطبَّق عليه النطاق">
              <SearchSelect
                aria-label="مرجع النطاق"
                value={pendingScopeRef}
                onChange={setPendingScopeRef}
                options={scopeRefOptions}
                disabled={pendingScopeKind === 'legal_entity'}
                clearable={pendingScopeKind !== 'legal_entity'}
                emptyLabel="— اختر —"
                placeholder="ابحث بالاسم أو الرمز…"
              />
            </Field>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="من تاريخ" required>
            <Input type="date" numeric aria-label="بداية الفترة" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
          </Field>
          <Field label="حتى تاريخ" hint="تغطية بلا تاريخ انتهاء هي منح دائم">
            <Input type="date" numeric aria-label="نهاية الفترة" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
          </Field>
        </div>

        <Field label="سبب التغيير" required refId="§5.8 · PD-44">
          <Textarea
            aria-label="سبب التغيير" value={grantReason} onChange={(e) => setGrantReason(e.target.value)}
            placeholder="مثال: تغطية إجازة رئيس القسم — بموجب كتاب مدير المشروع"
          />
        </Field>
        <p className="text-[10px] text-slate-500">
          يُرسَل مجموع المنح كاملاً لا الفرق: الفترات المنتهية تبقى مع الجديد، لأن المنح المسحوب فترةٌ أُغلقت لا صفٌّ حُذف
          (<span className="num">INV-10</span>).
        </p>
      </Modal>

      {/* ── deactivation (INV-10, §5.8) ────────────────────────────────────── */}
      <Modal
        open={!!deactivateTarget} onClose={() => setDeactivateTargetId(null)}
        title={`تعطيل حساب — ${deactivateTarget?.display_name ?? ''}`}
        icon={<Ban className="w-4 h-4" />} width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeactivateTargetId(null)}>تراجع</Button>
            <Button variant="danger" disabled={!reasonGiven(deactivateReason) || deactivate.isPending} onClick={submitDeactivate}>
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
            aria-label="سبب التعطيل" value={deactivateReason} onChange={(e) => setDeactivateReason(e.target.value)}
            placeholder="مثال: انتهاء الانتداب إلى موقع سمنترا"
          />
        </Field>
      </Modal>

      {/* ── invitation (spec §2.5, the realm law) ──────────────────────────── */}
      <Modal
        open={inviteOpen} onClose={() => setInviteOpen(false)}
        title="دعوة مستخدم جديد" icon={<Plus className="w-4 h-4" />} width="max-w-lg" refId="§2.5"
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>إلغاء</Button>
            <Button
              variant="primary" icon={<Plus className="w-3.5 h-3.5" />}
              disabled={!inviteName.trim() || !inviteLogin.trim() || !inviteEmail.trim() || invite.isPending}
              onClick={submitInvite}
            >
              إرسال الدعوة
            </Button>
          </>
        }
      >
        <Field label="الاسم الكامل" required>
          <Input aria-label="الاسم الكامل" value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="اسم المستخدم الكامل" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم الدخول" required hint="فريد داخل المجال — (realm, login)">
            <Input aria-label="اسم الدخول" value={inviteLogin} onChange={(e) => setInviteLogin(e.target.value)} placeholder="U-181" />
          </Field>
          <Field label="البريد الإلكتروني" required hint="إليه يُرسَل رابط الدعوة لمرة واحدة">
            <Input aria-label="البريد الإلكتروني" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@tajwal.example" />
          </Field>
        </div>
        <Field label="الدور الممنوح">
          <Select aria-label="الدور الممنوح" value={inviteRoleId} onChange={(e) => setInviteRoleId(e.target.value)}>
            <option value="">— بلا دور —</option>
            {roles.filter((r) => r.realm === 'staff').map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
          </Select>
        </Field>
        <p className="text-[10px] text-slate-400">
          <RefTag>§2.5</RefTag> هذه الشاشة تدعو حسابات داخلية فقط، ولذلك لا تحمل الدعوة عميلاً: حساب داخلي مقيَّد بعميل
          يبدو تضييقاً بريئاً وهو في الحقيقة حساب Tajwal تعامله ارتباطات النطاق لاحقاً كحساب عميل. دعوة ممثل العميل من A-18.
        </p>
      </Modal>

      <InvitationLinkModal issued={invitationIssued} onClose={() => setInvitationIssued(null)} />
    </Page>
  )
}
