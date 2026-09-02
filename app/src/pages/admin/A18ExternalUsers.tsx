import { useMemo, useState } from 'react'
import {
  UserPlus, ShieldCheck, Clock, UserX, Ban, CheckCircle2, AlertTriangle, ArrowLeftRight,
  Building2, MailWarning, Send, Users2, Info,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import {
  useClientCatalogue, useDelegations, useExternalUsers, useInviteUser,
  useOffboardExternalUser, useReverifyExternalUser, useRoles,
} from '../../api/users'
import type { DelegationRow, ExternalRepRow, UserStatus } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-18 «المستخدمون الخارجيون والتفويضات», wired to `kernel/iam`'s external-user
 * lifecycle (`GET /users/external`, `POST /users/{id}/reverify|offboard`,
 * `POST /users/invite`) and to `GET /delegations`. Approved UI (PD-6), wired in place.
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
 * ## The delegations tab is read-only, and says so
 *
 * spec §8's deviation row: `delegation` is a table plus its CRUD in phase 1 and NOTHING
 * consults it — phase 6 puts it on the approval action. A «تفويض جديد» button that writes
 * a row no approval path reads is a promise this screen cannot keep: the manager who
 * creates it goes on leave believing his site is covered, and every approval that week is
 * refused to the person he named. So the rows are shown, the callout explains, and the
 * tab offers no verb at all.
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
        onSuccess: () => {
          setInviteOpen(false)
          setInviteName('')
          setInviteClientId('')
          setInviteEmail('')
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
      render: (row) => row.revoked_at
        ? <Badge tone="slate">مسحوب</Badge>
        : <Badge tone="emerald" dot>مسجَّل</Badge>,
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
          <Callout
            className="shrink-0" tone="amber" icon={<Info className="w-3.5 h-3.5" />}
            title="سجل للقراءة فقط — مسار الاعتماد الذي يحترم التفويض يأتي في المرحلة 6"
            right={<RefTag>FR-WFL-2</RefTag>}
          >
            المرحلة <span className="num">1</span> تبني جدول التفويضات وعملياته، ولا شيء في هذا الإصدار يستشيره:
            زرُّ إنشاء تفويض هنا كان سيكتب صفاً لا يقرؤه أي مسار اعتماد، فيسافر المدير وهو يظن موقعه مغطّى بينما
            تُرفض كل اعتمادات ذلك الأسبوع لمن سمّاه. لذلك تُعرض الصفوف كما هي — بما فيها المسحوبة، أرشفةً لا حذفاً —
            بلا أي إجراء حتى المرحلة <span className="num">6</span>.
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
    </Page>
  )
}
