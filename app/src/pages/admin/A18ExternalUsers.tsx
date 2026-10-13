import { useMemo, useState } from 'react'
import {
  UserPlus, ShieldCheck, Clock, UserX, Ban, CheckCircle2, AlertTriangle, ArrowLeftRight,
  Building2, MailWarning, Send, Users2,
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
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import { reasonGiven } from '../../lib/reason-text'
import {
  useClientCatalogue, useExternalUsers, useInviteUser,
  useOffboardExternalUser, useResendInvitation, useReverifyExternalUser, useRoles,
  type InvitationIssued,
} from '../../api/users'
import type { ExternalRepRow, UserStatus } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'
import { A18Delegations } from './A18/Delegations'
import { reverifyState } from './A18/reverify-state'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { TESTIDS } from '../../testids'

/**
 * A-18 «المستخدمون الخارجيون والتفويضات», wired to `kernel/iam`'s external-user
 * lifecycle (`GET /users/external`, `POST /users/{id}/reverify|offboard`,
 * `POST /users/invite`) and, since phase 6, via `./A18/Delegations.tsx`
 * (`app/src/api/delegations.ts`), to the delegations tab's full surface:
 * `GET /delegations?scope=`, `POST /delegations`, `POST /delegations/{id}/revoke`.
 * Approved UI (PD-6), wired in place.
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
 * The delegations tab lives in ./A18/Delegations.tsx; the reverify-clock rule in ./A18/reverify-state.ts.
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
const REP_STATUS_VALUE: Record<RepFilter, UserStatus | undefined> = {
  الكل: undefined,
  مدعو: 'invited',
  نشط: 'active',
  موقوف: 'suspended',
  أُنهي: 'deactivated',
}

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

type Tab = 'reps' | 'delegations'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<Tab>('reps')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<RepFilter>('الكل')
  const [clientFilter, setClientFilter] = useState('')
  const { page, limit, setPage, resetPage } = usePage()

  const localSearch = query.trim().toLocaleLowerCase()
  const localStatus = REP_STATUS_VALUE[statusFilter]
  const localFilter = localSearch !== '' || localStatus !== undefined
  const repsQuery = useExternalUsers({
    ...(localFilter ? OPTION_PAGE : { page, limit }),
    q: query.trim() || undefined,
    status: localStatus,
    client: clientFilter || undefined,
  })
  const clientsQuery = useClientCatalogue()
  const rolesQuery = useRoles()

  const serverReps = repsQuery.data?.rows ?? []
  const reps: ExternalRepRow[] = useMemo(
    () => serverReps.filter((rep) =>
      (localSearch === '' || `${rep.display_name} ${rep.login} ${rep.client_name_ar}`.toLocaleLowerCase().includes(localSearch))
      && (localStatus === undefined || rep.status === localStatus),
    ),
    [localSearch, localStatus, serverReps],
  )
  const totalReps = localFilter ? reps.length : repsQuery.data?.total_row_count ?? 0
  const totals = repsQuery.data?.totals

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

  const activeCount = totals?.active_count ?? 0
  const suspendedCount = totals?.suspended_count ?? 0
  const invitedCount = totals?.invited_count ?? 0
  const dueSoonCount = totals?.due_soon_count ?? 0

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
      render: (rep) => <span data-testid={TESTIDS.a18.rowLogin}><Code className="text-[10px]">{rep.login}</Code></span>,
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
        const state = reverifyState(rep)
        if (state === 'closed') {
          return (
            <div className="text-left">
              {rep.offboarded_at ? <Code className="text-[10px] text-slate-400">{fmtDate(rep.offboarded_at)}</Code> : <span className="text-[10px] text-slate-400">—</span>}
              <div className="text-[9px] text-slate-400">حساب مُغلق — خارج العدّاد</div>
            </div>
          )
        }
        if (state === 'no-clock') {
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
        const overdue = state === 'overdue'
        const soon = state === 'soon'
        return (
          <div className="text-left">
            <Code className={overdue ? 'text-red-600 font-bold' : soon ? 'text-amber-600 font-bold' : ''}>
              {fmtDate(rep.reverify_due_at!)}
            </Code>
            {overdue ? (
              <div className="text-[9px] text-red-600">
                تجاوز الموعد بـ <Num value={-rep.days_to_due!} kind="int" bold /> يوماً
              </div>
            ) : (
              <div className={soon ? 'text-[9px] text-amber-600' : 'text-[9px] text-slate-500'}>
                بعد <Num value={rep.days_to_due!} kind="int" bold /> يوماً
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
              data-testid={TESTIDS.a18.offboard}
              onClick={() => openOffboard(rep)}
            >
              إنهاء الخدمة
            </Button>
          </span>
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

      {/* always mounted — see A18/Delegations.tsx; its error Callout sits here, under the Tabs, on both tabs */}
      <A18Delegations active={tab === 'delegations'} />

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
                <Control label="بحث">
                  <input
                    data-testid={TESTIDS.a18.search}
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); resetPage() }}
                    placeholder="الاسم، الدخول، البريد…"
                    className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-40"
                  />
                </Control>
                <Control label="العميل">
                  <ControlSelect value={clientFilter} onChange={(e) => { setClientFilter(e.target.value); resetPage() }}>
                    <option value="">كل العملاء</option>
                    {clientOptions.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
                  </ControlSelect>
                </Control>
                <Control label="الحالة">
                  <ControlSelect value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as RepFilter); resetPage() }}>
                    {REP_FILTERS.map((option) => <option key={option} value={option}>{option}</option>)}
                  </ControlSelect>
                </Control>
                <Button variant="primary" icon={<Send className="w-3.5 h-3.5" />} onClick={() => { invite.reset(); setInviteOpen(true) }}>
                  دعوة ممثل جديد
                </Button>
              </>
            }
            footer={
              <div className="flex items-center justify-between gap-2">
                <RowCount n={totalReps} label="ممثلاً" />
                <Pager page={page} limit={limit} totalRowCount={totalReps} onPage={setPage} />
              </div>
            }
          >
            <DataTable
              data-testid={TESTIDS.a18.table} rowTestId={TESTIDS.a18.row}
              cols={repCols} rows={reps} rowKey={(rep) => rep.user_account_id}
              rowTone={(rep) =>
                rep.status === 'deactivated' ? 'muted'
                : rep.status === 'suspended' ? 'danger'
                : reverifyState(rep) === 'soon' ? 'warn'
                : undefined}
              totals={repsQuery.data?.totals}
              totalRowCount={repsQuery.data?.total_row_count}
              empty={repsQuery.isPending ? 'جارٍ تحميل الممثلين…' : 'لا يوجد ممثلون'}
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
          {clientsQuery.truncated && <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>}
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
        width="max-w-lg" refId="§5.8" data-testid={TESTIDS.a18.offboardDialog}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOffboardTargetId(null)}>تراجع</Button>
            <Button data-testid={TESTIDS.a18.confirmOffboard} variant="danger" disabled={!reasonGiven(offboardReason) || offboard.isPending} onClick={submitOffboard}>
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
            data-testid={TESTIDS.a18.reason}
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

      <InvitationLinkModal issued={invitationIssued} onClose={() => setInvitationIssued(null)} />
    </Page>
  )
}
