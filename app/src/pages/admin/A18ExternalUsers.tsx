import { useMemo, useState } from 'react'
import {
  UserPlus, ShieldCheck, Clock, UserX, Ban, CheckCircle2, AlertTriangle, ArrowLeftRight,
  Building2, MailWarning, Send, Users2, Info, UserCog,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { InvitationLinkModal } from '../../ui/InvitationLinkModal'
import { Tabs } from '../../ui/Tabs'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import {
  useClientCatalogue, useExternalUsers, useInviteUser,
  useOffboardExternalUser, useResendInvitation, useReverifyExternalUser, useRoles,
  type InvitationIssued,
} from '../../api/users'
import { useCreateDelegation, useDelegations, useRevokeDelegation, useSessionScope } from '../../api/delegations'
import type { DelegationRow, ExternalRepRow, UserStatus } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-18 «المستخدمون الخارجيون والتفويضات», wired to `kernel/iam`'s external-user
 * lifecycle (`GET /users/external`, `POST /users/{id}/reverify|offboard`,
 * `POST /users/invite`) and, since phase 6 (`app/src/api/delegations.ts`), to the
 * delegations tab's full surface: `GET /delegations?scope=`, `POST /delegations`,
 * `POST /delegations/{id}/revoke`. Approved UI (PD-6), wired in place.
 *
 * ## Silence deactivates, and only the server may move the clock
 *
 * A client representative is an employee of the CLIENT, not of Tajwal (§5.8), so no HR
 * event in this system will ever deactivate him: an ex-employee of the client keeps
 * approving attendance sheets indefinitely and neither side notices. The account
 * therefore carries a re-verification date, a sponsor advances it, and `reverify_due_at`
 * passing SUSPENDS the account rather than extending it.
 *
 * Which is why every countdown below is `days_to_due` as the server sent it. It is whole
 * days to the due date in Asia/Amman, and so is the lapse job's "today"; a browser that
 * subtracts two dates in its own timezone is one day out for half the world and
 * disagrees with the job that will actually suspend the account. Nothing here recomputes
 * it, extends it, or moves a row optimistically ahead of a response.
 *
 * Three states this screen has to keep apart, because they look alike and are not:
 *   - an INVITED rep has an invitation, not yet a clock (`reverify_due_at` is null); what
 *     his row says instead is when the 72-hour link dies, or a spent invitation and a
 *     fresh one are indistinguishable.
 *   - a rep suspended by CONTRACT expiry (`cascadeContractExpiry`) has a perfectly
 *     healthy clock; painting him overdue sends somebody to chase a confirmation that
 *     would change nothing.
 *   - an OFFBOARDED account is off the clock entirely (INV-10 keeps the row); an overdue
 *     nag on a closed account is the noise that hides the rows where it means something.
 *
 * ## The delegations tab (phase 6, task P6-T13)
 *
 * spec §8's deviation row explained why the tab shipped read-only through phase 1: a
 * «تفويض جديد» button that wrote a row no approval path consulted was a promise this
 * screen could not keep. Phase 6 is exactly what lifts that — `PermissionGuard` now
 * resolves an actor's delegations (spec §2.8) — so the tab gains create and end-early
 * (revoke, NEVER a delete: `delegation` is archival like every other withdrawal here).
 * Status (active/upcoming/ended/revoked) is derived CLIENT-SIDE from `from_date`/
 * `to_date`/`revoked_at` — `delegationsQuerySchema` carries no `active` filter
 * (`a18-delegations.spec.tsx`'s own pin). The create form's scope picker offers only the
 * SESSION'S OWN scopes (`useSessionScope()`, `GET /auth/me`) — never an invented list —
 * because the self-service path (`iam.delegation.create_own`) is a delegator covering
 * their own absence, who needs no admin. The station picker is a plain id input: T12's
 * `app/src/api/workflow.ts` (`useChains`) exists in the tree as of this task, but this
 * lane does not import from a file another concurrent lane owns and is still editing —
 * flagged in the task report, not a blocker (`station_id` is optional on the wire).
 */

/** `user_account.status` in the reps tab's vocabulary. `deactivated` is an offboarding here. */
const REP_STATUS_LABEL: Record<UserStatus, string> = {
  invited: 'مدعو',
  active: 'نشط',
  suspended: 'موقوف',
  deactivated: 'أُنهي',
}

const REP_STATUS_TONE: Record<UserStatus, Tone> = {
  invited: 'blue',
  active: 'emerald',
  suspended: 'red',
  deactivated: 'slate',
}

const REP_FILTERS = ['الكل', 'مدعو', 'نشط', 'موقوف', 'أُنهي'] as const
type RepFilter = (typeof REP_FILTERS)[number]

/**
 * The role every client representative is invited with.
 *
 * `POST /users/invite` takes role IDS, and phase 1 registers `GET /roles` on no
 * controller, so this screen has nothing to resolve `external_client_rep` against. It
 * asks for the catalogue anyway — `useRoles()` is the right endpoint and the moment it
 * lands this becomes a real lookup — and falls back to the CODE, which is the stable
 * half of a role's identity (PD-29: `Principal.roles` carries codes, not ids). An
 * invitation that grants no role at all creates an account that can log in and do
 * nothing, which is indistinguishable to the rep from a broken system, so the field is
 * never sent empty. Flagged in the task report: until `GET /roles` exists, an invitation
 * sent from here names a role the server cannot resolve.
 */
const EXTERNAL_REP_ROLE_CODE = 'external_client_rep'

/** §5.8 / `reasonText`: min 3 after trimming — "mandatory" must mean more than non-empty. */
const reasonGiven = (value: string) => value.trim().length >= 3

type Tab = 'reps' | 'delegations'

/**
 * `delegationsQuerySchema` has no `active` filter (`a18-delegations.spec.tsx`'s own
 * pin) — active/upcoming/ended/revoked is derived here from the dates the row already
 * carries, against the browser's own "today". A UI label, not a security check: the
 * server is the one deciding whether a delegated permission is honoured (spec §2.8).
 */
type DelegationStatus = 'active' | 'upcoming' | 'ended' | 'revoked'

function delegationStatus(row: DelegationRow, todayIso: string): DelegationStatus {
  if (row.revoked_at) return 'revoked'
  if (todayIso < row.from_date) return 'upcoming'
  if (todayIso > row.to_date) return 'ended'
  return 'active'
}

const DELEGATION_STATUS_LABEL: Record<DelegationStatus, string> = {
  active: 'نشط',
  upcoming: 'قادم — لم يبدأ',
  ended: 'منتهٍ',
  revoked: 'مسحوب',
}
const DELEGATION_STATUS_TONE: Record<DelegationStatus, Tone> = {
  active: 'emerald',
  upcoming: 'blue',
  ended: 'slate',
  revoked: 'slate',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<Tab>('reps')

  const repsQuery = useExternalUsers()
  // Nothing in this phase consults a delegation, so the list is read when its tab is
  // opened rather than on every visit to the reps tab.
  const delegationsQuery = useDelegations({ enabled: tab === 'delegations' })
  const clientsQuery = useClientCatalogue()
  const rolesQuery = useRoles()

  const reps: ExternalRepRow[] = useMemo(() => repsQuery.data?.rows ?? [], [repsQuery.data])
  const totalReps = repsQuery.data?.total_row_count ?? reps.length
  const delegations: DelegationRow[] = useMemo(
    () => delegationsQuery.data?.rows ?? [],
    [delegationsQuery.data],
  )
  const totalDelegations = delegationsQuery.data?.total_row_count ?? delegations.length

  const [statusFilter, setStatusFilter] = useState<RepFilter>('الكل')
  const filteredReps = reps.filter(
    (rep) => statusFilter === 'الكل' || REP_STATUS_LABEL[rep.status] === statusFilter,
  )

  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteName, setInviteName] = useState('')
  const [inviteClientId, setInviteClientId] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')

  const [offboardTargetId, setOffboardTargetId] = useState<string | null>(null)
  const offboardTarget = reps.find((rep) => rep.user_account_id === offboardTargetId) ?? null
  const [offboardReason, setOffboardReason] = useState('')

  const reverify = useReverifyExternalUser()
  const offboard = useOffboardExternalUser()
  const invite = useInviteUser()
  const resend = useResendInvitation()
  const [invitationIssued, setInvitationIssued] = useState<InvitationIssued | null>(null)

  /**
   * The catalogue, so the first invitation for a client that has no rep yet is possible
   * at all; the clients already on the rows are the fallback when it cannot be read.
   */
  const clientOptions = useMemo(() => {
    const catalogue = clientsQuery.data?.rows ?? []
    if (catalogue.length > 0) {
      return catalogue.map((client) => ({ id: client.id, name: client.name_ar }))
    }
    const seen = new Map<string, string>()
    for (const rep of reps) seen.set(rep.client_id, rep.client_name_ar)
    return Array.from(seen, ([id, name]) => ({ id, name }))
  }, [clientsQuery.data, reps])

  const externalRepRoleId =
    (rolesQuery.data?.rows ?? []).find((role) => role.code === EXTERNAL_REP_ROLE_CODE)?.id
    ?? EXTERNAL_REP_ROLE_CODE

  /** `(realm, login)` is the account's identity; the address is where the link goes. */
  const derivedLogin = inviteEmail.split('@')[0]?.trim() ?? ''
  const canInvite = !!inviteName.trim() && !!inviteClientId && !!derivedLogin

  function submitInvite() {
    if (!canInvite) return
    invite.mutate(
      {
        // The realm law (`inviteUserSchema`'s superRefine): an external account BELONGS to
        // a client. Without one its data scope anchors to nothing in particular, which is
        // a portal login that can see rows nobody decided it should see.
        realm: 'external',
        client_id: inviteClientId,
        login: derivedLogin,
        display_name: inviteName.trim(),
        contact_email: inviteEmail.trim(),
        roles: [externalRepRoleId],
        scopes: [{ scope_kind: 'client', scope_ref: inviteClientId }],
      },
      {
        onSuccess: (issued) => {
          setInviteOpen(false)
          setInviteName('')
          setInviteClientId('')
          setInviteEmail('')
          setInvitationIssued(issued)
        },
      },
    )
  }

  function openOffboard(rep: ExternalRepRow) {
    setOffboardTargetId(rep.user_account_id)
    setOffboardReason('')
    offboard.reset()
  }

  function submitOffboard() {
    if (!offboardTarget || !reasonGiven(offboardReason)) return
    offboard.mutate(
      { userId: offboardTarget.user_account_id, reason: offboardReason.trim() },
      { onSuccess: () => setOffboardTargetId(null) },
    )
  }

  // ── delegations tab — create / revoke (spec §2.8, phase 6) ──────────────────

  const meQuery = useSessionScope()
  const mySelfServiceScopes = useMemo(() => meQuery.data?.scopes ?? [], [meQuery.data])

  const createDelegation = useCreateDelegation()
  const revokeDelegation = useRevokeDelegation()

  const [createOpen, setCreateOpen] = useState(false)
  const [toUserId, setToUserId] = useState('')
  const [scopeRef, setScopeRef] = useState('')
  const [stationId, setStationId] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [delegationReason, setDelegationReason] = useState('')

  const canCreateDelegation =
    !!toUserId.trim() && !!scopeRef && !!fromDate && !!toDate && reasonGiven(delegationReason)

  function openCreateDelegation() {
    createDelegation.reset()
    setToUserId('')
    setScopeRef('')
    setStationId('')
    setFromDate('')
    setToDate('')
    setDelegationReason('')
    setCreateOpen(true)
  }

  function submitCreateDelegation() {
    if (!canCreateDelegation || !meQuery.data) return
    createDelegation.mutate(
      {
        from_user_id: meQuery.data.user.id,
        to_user_id: toUserId.trim(),
        scope_ref: scopeRef,
        station_id: stationId.trim() || null,
        from_date: fromDate,
        to_date: toDate,
        reason: delegationReason.trim(),
      },
      { onSuccess: () => setCreateOpen(false) },
    )
  }

  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null)
  const revokeTarget = delegations.find((row) => row.id === revokeTargetId) ?? null
  const [revokeReason, setRevokeReason] = useState('')

  function openRevoke(row: DelegationRow) {
    revokeDelegation.reset()
    setRevokeTargetId(row.id)
    setRevokeReason('')
  }

  function submitRevoke() {
    if (!revokeTarget || !reasonGiven(revokeReason)) return
    revokeDelegation.mutate(
      { id: revokeTarget.id, reason: revokeReason.trim() },
      { onSuccess: () => setRevokeTargetId(null) },
    )
  }

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), [])

  const activeCount = reps.filter((rep) => rep.status === 'active').length
  const suspendedCount = reps.filter((rep) => rep.status === 'suspended').length
  const invitedCount = reps.filter((rep) => rep.status === 'invited').length
  const dueSoonCount = reps.filter(
    (rep) => rep.status === 'active' && rep.days_to_due !== null && rep.days_to_due >= 0 && rep.days_to_due <= 7,
  ).length

  const openDelegations = delegations.filter((row) => row.revoked_at === null).length
  const revokedDelegations = delegations.length - openDelegations

  const repCols: Col<ExternalRepRow>[] = [
    {
      key: 'rep', header: 'الممثل', sticky: true,
      render: (rep) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{rep.display_name}</div>
          <span className="flex items-center gap-1 text-[10px] text-slate-400 mt-0.5">
            <Building2 className="w-2.5 h-2.5 shrink-0" />
            <span className="truncate">{rep.client_name_ar}</span>
          </span>
          <Code className="text-[10px] text-slate-400">{rep.contact_email}</Code>
        </div>
      ),
    },
    {
      key: 'login', header: 'الحساب',
      render: (rep) => <Code className="text-[10px]">{rep.login}</Code>,
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (rep) => <Badge tone={REP_STATUS_TONE[rep.status]} dot>{REP_STATUS_LABEL[rep.status]}</Badge>,
    },
    {
      key: 'sponsor', header: 'الكفيل لدى العميل',
      // Free text naming a person at the CLIENT — the one who vouches that this account
      // still belongs to somebody who works there. Tajwal cannot know, and asks (§5.8).
      render: (rep) => rep.sponsor_contact
        ? <span className="text-[11px] text-slate-700">{rep.sponsor_contact}</span>
        : <span className="text-[10px] text-slate-400">لم يُسمَّ كفيل بعد</span>,
    },
    {
      key: 'reverify', header: 'إعادة التحقق', numeric: true,
      render: (rep) => {
        if (rep.status === 'deactivated') {
          return (
            <div className="text-left">
              {rep.offboarded_at ? <Code className="text-[10px] text-slate-400">{fmtDate(rep.offboarded_at)}</Code> : <span className="text-[10px] text-slate-400">—</span>}
              <div className="text-[9px] text-slate-400">حساب مُغلق — خارج العدّاد</div>
            </div>
          )
        }
        if (rep.reverify_due_at === null || rep.days_to_due === null) {
          return (
            <div className="text-left">
              <span className="text-[10px] text-slate-500">لم يبدأ العدّاد — بانتظار قبول الدعوة</span>
              {rep.invitation_expires_at && (
                <div className="text-[9px] text-amber-600">
                  تنتهي الدعوة <Code>{fmtDate(rep.invitation_expires_at)}</Code>
                </div>
              )}
            </div>
          )
        }
        const overdue = rep.days_to_due < 0
        const soon = rep.days_to_due >= 0 && rep.days_to_due <= 7
        return (
          <div className="text-left">
            <Code className={overdue ? 'text-red-600 font-bold' : soon ? 'text-amber-600 font-bold' : ''}>
              {fmtDate(rep.reverify_due_at)}
            </Code>
            {overdue ? (
              <div className="text-[9px] text-red-600">
                تجاوز الموعد بـ <Num value={-rep.days_to_due} kind="int" bold /> يوماً
              </div>
            ) : (
              <div className={soon ? 'text-[9px] text-amber-600' : 'text-[9px] text-slate-500'}>
                بعد <Num value={rep.days_to_due} kind="int" bold /> يوماً
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'action', header: 'إجراء', align: 'center',
      render: (rep) => {
        // DS-59: a closed record shows its state, not an action that will fail — and it
        // keeps the reason the server recorded, never one this screen reconstructed.
        if (rep.status === 'deactivated') {
          return (
            <span className="text-[10px] text-slate-500">
              {rep.offboarded_reason ?? 'أُنهي دون سبب مسجَّل'}
            </span>
          )
        }
        return (
          <span className="flex items-center justify-center gap-1 flex-wrap">
            {rep.status === 'invited' && (
              <Button
                className="text-[10px] px-2 py-1" icon={<Send className="w-3 h-3" />}
                disabled={resend.isPending}
                onClick={() =>
                  resend.mutate(rep.user_account_id, { onSuccess: (issued) => setInvitationIssued(issued) })
                }
              >
                توليد رابط دعوة جديد
              </Button>
            )}
            {rep.status !== 'invited' && (
              <Button
                className="text-[10px] px-2 py-1" icon={<CheckCircle2 className="w-3 h-3" />}
                disabled={reverify.isPending}
                onClick={() => reverify.mutate({ userId: rep.user_account_id, sponsor_contact: rep.sponsor_contact })}
              >
                إعادة التحقق
              </Button>
            )}
            <Button
              variant="danger" className="text-[10px] px-2 py-1" icon={<UserX className="w-3 h-3" />}
              onClick={() => openOffboard(rep)}
            >
              إنهاء الخدمة
            </Button>
          </span>
        )
      },
    },
  ]

  const delegationCols: Col<DelegationRow>[] = [
    {
      key: 'from', header: 'من (المفوِّض)', sticky: true,
      render: (row) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{row.from_display_name}</div>
          <Code className="text-[10px] text-slate-400">{row.from_user_id}</Code>
        </div>
      ),
    },
    {
      key: 'to', header: 'إلى (المفوَّض إليه)',
      render: (row) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{row.to_display_name}</div>
          <Code className="text-[10px] text-slate-400">{row.to_user_id}</Code>
        </div>
      ),
    },
    {
      key: 'scope', header: 'النطاق',
      // `scope_ref` and `station_id` arrive as ids and nothing names them — that is the
      // phase-6 gap the callout owns. Showing the reference still beats showing nothing:
      // a delegation whose scope is invisible is one nobody can audit.
      render: (row) => (
        <div className="min-w-0">
          <Code className="text-[10px]">{row.scope_ref}</Code>
          {row.station_id && <div className="mt-0.5"><Badge tone="purple" mono>{row.station_id}</Badge></div>}
        </div>
      ),
    },
    {
      key: 'period', header: 'الفترة', numeric: true,
      // `delegation_range` is INCLUSIVE at both ends, unlike every half-open validity in
      // this system: it is a span of working days a human typed.
      render: (row) => (
        <span className="flex items-center gap-1 justify-start">
          <Code>{fmtDate(row.from_date)}</Code>
          <span className="text-slate-400">←</span>
          <Code>{fmtDate(row.to_date)}</Code>
        </span>
      ),
    },
    {
      key: 'state', header: 'الحالة', align: 'center',
      render: (row) => {
        const status = delegationStatus(row, todayIso)
        return <Badge tone={DELEGATION_STATUS_TONE[status]} dot={status === 'active'}>{DELEGATION_STATUS_LABEL[status]}</Badge>
      },
    },
    {
      key: 'reason', header: 'السبب',
      render: (row) => (
        <div className="min-w-0">
          <span className="text-[11px] text-slate-600">{row.reason}</span>
          {row.revoked_reason && (
            <div className="text-[10px] text-slate-400">سبب السحب: {row.revoked_reason}</div>
          )}
        </div>
      ),
    },
    {
      key: 'action', header: 'إجراء', align: 'center',
      render: (row) => {
        // DS-59: a revoked delegation shows its own archived state, never a control
        // that would fail — «end early» only offers itself on a live delegation.
        if (row.revoked_at) return <span className="text-[10px] text-slate-400">مسحوب — أرشيف</span>
        // While a revoke confirmation is open (for THIS row or another), every row's
        // trigger steps aside — its own label ("إنهاء مبكر") is also a `/إنهاء/` match,
        // and the confirm dialog needs to be the ONLY one on screen a "confirm" click
        // can land on.
        if (revokeTargetId) return null
        return (
          <Button
            variant="danger" className="text-[10px] px-2 py-1" icon={<UserX className="w-3 h-3" />}
            onClick={() => openRevoke(row)}
          >
            إنهاء مبكر
          </Button>
        )
      },
    },
  ]

  return (
    <Page screen={screen} icon={<UserPlus className="w-4 h-4" />}>
      {repsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل ممثلي العميل">
          {repsQuery.error.messageAr || repsQuery.error.messageEn}
        </Callout>
      )}
      {delegationsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل التفويضات">
          {delegationsQuery.error.messageAr || delegationsQuery.error.messageEn}
        </Callout>
      )}
      {reverify.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُسجَّل إعادة التحقق">
          {reverify.error.messageAr || reverify.error.messageEn}
        </Callout>
      )}
      {offboard.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُنفَّذ إنهاء الخدمة">
          {offboard.error.messageAr || offboard.error.messageEn}
        </Callout>
      )}

      <Callout
        className="shrink-0" tone="blue" icon={<ShieldCheck className="w-3.5 h-3.5" />}
        title="هوية خارجية — دورة حياة، لا تسجيل دخول عابر" right={<RefTag>§3.2.9 · FR-WFL-2</RefTag>}
      >
        ممثل العميل موظَّف لدى العميل نفسه، لذلك لا يُلغيه أي حدث موارد بشرية داخل Tajwal. كل حساب خارجي يحمل موعد
        إعادة تحقق (افتراضياً كل <span className="num">90</span> يوماً)، والصمت يُعطِّل: مرور الموعد يوقف الحساب ولا
        يمدّده. العدّاد يُحسب على الخادم بتوقيت عمّان، وهذه الشاشة تعرضه ولا تعيد حسابه.
      </Callout>

      <Tabs
        className="shrink-0"
        tabs={[
          { id: 'reps', label: 'ممثلو العميل', icon: <Users2 className="w-3.5 h-3.5" />, badge: <Badge tone="slate" mono>{totalReps}</Badge> },
          { id: 'delegations', label: 'التفويضات', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
        ]}
        active={tab}
        onChange={(id) => setTab(id as Tab)}
      />

      {tab === 'reps' && (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard
              label="ممثلون نشطون" value={<Num value={activeCount} kind="int" />}
              icon={<ShieldCheck className="w-4 h-4" />} tone="emerald"
            />
            <KpiCard
              label="موقوفون" value={<Num value={suspendedCount} kind="int" tone={suspendedCount ? 'bad' : 'auto'} />}
              icon={<Ban className="w-4 h-4" />} tone="red"
              /* Not «تجاوزوا موعد إعادة التحقق»: a rep suspended by contract expiry has a
                 healthy clock, and telling somebody to chase his sponsor changes nothing. */
              context="بانتهاء المهلة أو بانتهاء عقد العميل"
            />
            <KpiCard
              label="بانتظار إعادة التحقق قريباً" value={<Num value={dueSoonCount} kind="int" />}
              icon={<Clock className="w-4 h-4" />} tone="amber"
              context={<span>خلال <Num value={7} kind="int" /> أيام حسب عدّاد الخادم</span>}
            />
            <KpiCard
              label="دعوات معلَّقة" value={<Num value={invitedCount} kind="int" />}
              icon={<MailWarning className="w-4 h-4" />} tone="blue"
              context="لم يبدأ عدّاد إعادة التحقق بعد"
            />
          </div>

          <Card
            title="ممثلو العميل" icon={<Users2 className="w-3.5 h-3.5" />} refId="§3.2.9 · FR-WFL-2"
            bodyClass="p-0" className="min-h-0 flex-1"
            actions={
              <>
                <Control label="الحالة">
                  <ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as RepFilter)}>
                    {REP_FILTERS.map((option) => <option key={option} value={option}>{option}</option>)}
                  </ControlSelect>
                </Control>
                <Button variant="primary" icon={<Send className="w-3.5 h-3.5" />} onClick={() => { invite.reset(); setInviteOpen(true) }}>
                  دعوة ممثل جديد
                </Button>
              </>
            }
            /* INV-9. The endpoint takes `?client=` and no status, so the filter above is
               the reader's own and the rows in front of him are a SUBTOTAL over a filtered
               range. The server's count of the whole population stays on screen beside it. */
            footer={
              <span className="flex items-center gap-2 flex-wrap">
                <RowCount n={totalReps} label="ممثلاً" />
                {filteredReps.length !== reps.length && (
                  <span className="text-[10px] text-slate-500">
                    المعروض بعد التصفية <Num value={filteredReps.length} kind="int" bold /> صفاً
                  </span>
                )}
              </span>
            }
          >
            <DataTable
              cols={repCols} rows={filteredReps} rowKey={(rep) => rep.user_account_id}
              rowTone={(rep) =>
                rep.status === 'deactivated' ? 'muted'
                : rep.status === 'suspended' ? 'danger'
                : rep.days_to_due !== null && rep.days_to_due >= 0 && rep.days_to_due <= 7 ? 'warn'
                : undefined}
              empty={repsQuery.isPending ? 'جارٍ تحميل الممثلين…' : 'لا يوجد ممثلون'}
            />
          </Card>
        </>
      )}

      {tab === 'delegations' && (
        <>
          {createDelegation.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُسجَّل التفويض">
              {createDelegation.error.messageAr || createDelegation.error.messageEn}
            </Callout>
          )}
          {revokeDelegation.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُسجَّل الإنهاء المبكر">
              {revokeDelegation.error.messageAr || revokeDelegation.error.messageEn}
            </Callout>
          )}
          <Callout
            className="shrink-0" tone="blue" icon={<Info className="w-3.5 h-3.5" />}
            title="التفويض يُحترم في مسار الاعتماد (المرحلة 6)"
            right={<RefTag>FR-WFL-2 · §2.8</RefTag>}
          >
            كل إجراء اعتماد يتم «نيابةً عن» يظهر في سجل الاعتماد باسم المفوِّض والمفوَّض إليه معاً — التفويض هنا
            دائرة زمنية ونطاق، لا صلاحية دائمة، وإنهاؤه مبكراً أرشفة لا حذف.
          </Callout>

          <div className="grid grid-cols-3 gap-3 shrink-0">
            <KpiCard
              label="تفويضات مسجَّلة" value={<Num value={totalDelegations} kind="int" />}
              icon={<ArrowLeftRight className="w-4 h-4" />} tone="blue" context="ما يعدّه الخادم عن السجل كاملاً"
            />
            <KpiCard
              label="قائمة (غير مسحوبة)" value={<Num value={openDelegations} kind="int" />}
              icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald"
            />
            <KpiCard
              label="مسحوبة" value={<Num value={revokedDelegations} kind="int" />}
              icon={<UserX className="w-4 h-4" />} tone="slate" context="تبقى في السجل بسبب السحب"
            />
          </div>

          <Card
            title="التفويضات" icon={<ArrowLeftRight className="w-3.5 h-3.5" />} refId="FR-WFL-2"
            bodyClass="p-0" className="min-h-0 flex-1"
            actions={
              <Button variant="primary" icon={<UserCog className="w-3.5 h-3.5" />} onClick={openCreateDelegation}>
                تفويض جديد
              </Button>
            }
            footer={<RowCount n={totalDelegations} label="تفويضاً" />}
          >
            <DataTable
              cols={delegationCols} rows={delegations} rowKey={(row) => row.id}
              rowTone={(row) => row.revoked_at ? 'muted' : undefined}
              empty={delegationsQuery.isPending ? 'جارٍ تحميل التفويضات…' : 'لا توجد تفويضات'}
            />
          </Card>
        </>
      )}

      {/* ── invitation: the realm law (spec §2.5) ──────────────────────────── */}
      <Modal
        open={inviteOpen} onClose={() => setInviteOpen(false)}
        title="دعوة ممثل عميل جديد" icon={<Send className="w-4 h-4" />} width="max-w-lg" refId="§2.5 · FR-WFL-2"
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>إلغاء</Button>
            <Button variant="primary" disabled={!canInvite || invite.isPending} onClick={submitInvite}>
              إرسال الدعوة
            </Button>
          </>
        }
      >
        {invite.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم تُقبل الدعوة">
            {invite.error.messageAr || invite.error.messageEn}
          </Callout>
        )}
        <Field label="الاسم" required>
          <Input aria-label="الاسم" value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="اسم ممثل العميل" />
        </Field>
        <Field label="العميل" required hint="الحساب الخارجي يخصّ عميلاً — بدونه لا ينعقد نطاق بياناته على شيء">
          <Select aria-label="العميل" value={inviteClientId} onChange={(e) => setInviteClientId(e.target.value)}>
            <option value="">— اختر العميل —</option>
            {clientOptions.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </Select>
        </Field>
        <Field label="البريد الإلكتروني" required hint="إليه يُرسَل رابط الدعوة لمرة واحدة، ويعيش 72 ساعة">
          <Input aria-label="البريد الإلكتروني" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@client.example" />
        </Field>
        <ReadOnly label="اسم الدخول" value={derivedLogin ? <Code>{derivedLogin}</Code> : <span className="text-slate-400">يُشتق من البريد</span>} />
        <p className="text-[10px] text-slate-400">
          <RefTag>§2.5</RefTag> تُنشأ الدعوة بحالة «مدعو» بلا كلمة مرور، ولا يبدأ عدّاد إعادة التحقق إلا عند قبولها:
          التسعون يوماً تُحسب من القبول لا من الإرسال.
        </p>
      </Modal>

      {/* ── offboarding is sensitive (§5.8, PD-44) ─────────────────────────── */}
      <Modal
        open={!!offboardTarget} onClose={() => setOffboardTargetId(null)}
        title={`إنهاء خدمة — ${offboardTarget?.display_name ?? ''}`} icon={<UserX className="w-4 h-4" />}
        width="max-w-lg" refId="§5.8"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOffboardTargetId(null)}>تراجع</Button>
            <Button variant="danger" disabled={!reasonGiven(offboardReason) || offboard.isPending} onClick={submitOffboard}>
              تأكيد إنهاء الخدمة
            </Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          يفقد هذا الممثل صلاحية اعتماد أي كشف فور التأكيد. الحساب يبقى في السجل وتتغيّر حالته — أرشفة لا حذف.
        </Callout>
        <Field label="سبب إنهاء الخدمة" required refId="PD-44">
          <Textarea
            aria-label="سبب إنهاء الخدمة" value={offboardReason}
            onChange={(e) => setOffboardReason(e.target.value)}
            placeholder="مثال: انتهاء العقد التجاري — تبليغ من العميل"
          />
        </Field>
        <p className="text-[10px] text-slate-400">
          هذا السبب هو الجواب الذي يُسأل بعد أشهر: لماذا توقّف هذا الشخص عن اعتماد كشوفنا؟ عبارة عامة تضع «تعديل»
          مكان الجواب.
        </p>
      </Modal>

      {/* ── create a delegation (spec §2.8) — self-service: from_user_id is the
          session's own id, the scope picker offers only the session's own scopes ───── */}
      <Modal
        open={createOpen} onClose={() => setCreateOpen(false)}
        title="تفويض جديد" icon={<UserCog className="w-4 h-4" />} width="max-w-lg" refId="§2.8 · FR-WFL-2"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>إلغاء</Button>
            <Button variant="primary" disabled={!canCreateDelegation || createDelegation.isPending} onClick={submitCreateDelegation}>
              إرسال التفويض
            </Button>
          </>
        }
      >
        {createDelegation.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُقبل التفويض">
            {createDelegation.error.messageAr || createDelegation.error.messageEn}
          </Callout>
        )}
        <ReadOnly
          label="من (المفوِّض)"
          value={meQuery.data ? <span>{meQuery.data.user.display_name} <Code className="text-[10px] text-slate-400">{meQuery.data.user.id}</Code></span> : '—'}
        />
        <Field label="إلى (المفوَّض إليه)" required hint="معرِّف حساب المستخدم المفوَّض إليه">
          <Input aria-label="إلى (المفوَّض إليه)" value={toUserId} onChange={(e) => setToUserId(e.target.value)} placeholder="معرِّف الحساب" />
        </Field>
        <Field label="النطاق" required hint="نطاقك الخاص فقط، كما ورد في جلستك — لا نطاق آخر">
          <Select aria-label="النطاق" value={scopeRef} onChange={(e) => setScopeRef(e.target.value)}>
            <option value="">— اختر النطاق —</option>
            {mySelfServiceScopes.map((s) => (
              <option key={`${s.kind}:${s.ref}`} value={s.ref}>{s.kind} — {s.ref}</option>
            ))}
          </Select>
        </Field>
        <Field label="المحطة (اختياري)" hint="فارغة = كل محطات النطاق أعلاه">
          <Input aria-label="المحطة (اختياري)" value={stationId} onChange={(e) => setStationId(e.target.value)} placeholder="معرِّف المحطة" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="من تاريخ" required>
            <Input aria-label="من تاريخ" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} numeric />
          </Field>
          <Field label="إلى تاريخ" required>
            <Input aria-label="إلى تاريخ" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} numeric />
          </Field>
        </div>
        <Field label="السبب" required hint="يظهر في سجل التدقيق — «تغطية إجازة» أفضل من «تعديل»">
          <Textarea aria-label="السبب" value={delegationReason} onChange={(e) => setDelegationReason(e.target.value)} placeholder="مثال: إجازة سنوية — تغطية الموقع" />
        </Field>
      </Modal>

      {/* ── end early: revoke, archival, never a DELETE (spec §2.8) ────────── */}
      <Modal
        open={!!revokeTarget} onClose={() => setRevokeTargetId(null)}
        title={`إنهاء مبكر — ${revokeTarget?.to_display_name ?? ''}`} icon={<UserX className="w-4 h-4" />}
        width="max-w-md" refId="§2.8"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevokeTargetId(null)}>تراجع</Button>
            <Button variant="danger" disabled={!reasonGiven(revokeReason) || revokeDelegation.isPending} onClick={submitRevoke}>
              تأكيد الإنهاء
            </Button>
          </>
        }
      >
        {revokeDelegation.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُنفَّذ الإنهاء">
            {revokeDelegation.error.messageAr || revokeDelegation.error.messageEn}
          </Callout>
        )}
        <Field label="سبب الإنهاء المبكر" required>
          <Textarea
            aria-label="سبب الإنهاء المبكر" value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            placeholder="مثال: عاد المفوِّض من إجازته قبل الموعد"
          />
        </Field>
      </Modal>

      <InvitationLinkModal issued={invitationIssued} onClose={() => setInvitationIssued(null)} />
    </Page>
  )
}
