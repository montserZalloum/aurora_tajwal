import { useMemo, useState } from 'react'
import {
  ArrowLeftRight, CheckCircle2, UserX, AlertTriangle, Info, UserCog,
} from 'lucide-react'
import { Card, Callout, KpiCard } from '../../../ui/Card'
import { Badge, RefTag, type Tone } from '../../../ui/Badge'
import { Button } from '../../../ui/Button'
import { Field, Input, Textarea, ReadOnly } from '../../../ui/Field'
import { Modal } from '../../../ui/Modal'
import { DataTable, RowCount, type Col } from '../../../ui/DataTable'
import { Pager } from '../../../ui/Pager'
import { Num, Code } from '../../../ui/Num'
import { SearchSelect, type SearchSelectOption } from '../../../ui/SearchSelect'
import { fmtDate } from '../../../lib/format'
import { businessToday } from '../../../lib/business-date'
import { reasonGiven } from '../../../lib/reason-text'
import { useCreateDelegation, useDelegations, useRevokeDelegation, useSessionScope } from '../../../api/delegations'
import { useUsers } from '../../../api/users'
import { useClientNames, useDepartmentNames, useSiteNames, useWorkPackageNames } from '../../../api/name-resolvers'
import type { DelegationRow } from '@tajwal/contracts'
import { usePage } from '../../../api/query-plumbing'
import { DEFAULT_LEGAL_ENTITY, SCOPE_KIND_LABEL } from '../A13/grants'

// Sibling of A18ExternalUsers.tsx; lives in A18/ so the screen glob in
// test/render.test.tsx (depth 2) and the screen registry's `p('admin', 'A18ExternalUsers')` see exactly one A-18 file.

/**
 * The delegations tab of A-18 «المستخدمون الخارجيون والتفويضات», split out of
 * `A18ExternalUsers.tsx` (behaviour-preserving refactor — the page keeps the
 * `Tab` type, the `Tabs` strip, and the external-rep lifecycle; everything the
 * delegations tab owns lives here).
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

type SessionScope = { kind: keyof typeof SCOPE_KIND_LABEL; ref: string }
type ScopeNameMaps = {
  client: Map<string, string>
  site: Map<string, string>
  department: Map<string, string>
  work_package: Map<string, string>
}

function sessionScopeName(scope: SessionScope, names: ScopeNameMaps): string {
  if (scope.kind === 'client') return names.client.get(scope.ref) ?? '—'
  if (scope.kind === 'site') return names.site.get(scope.ref) ?? '—'
  if (scope.kind === 'department') return names.department.get(scope.ref) ?? '—'
  if (scope.kind === 'work_package') return names.work_package.get(scope.ref) ?? '—'
  return SCOPE_KIND_LABEL[scope.kind]
}

// ALWAYS MOUNTED: the page renders this unconditionally and only flips `active`, so the
// delegations query does not refetch on every tab switch, the error Callout stays
// visible from the reps tab, and a half-filled create form survives a tab switch.
export function A18Delegations({ active }: { active: boolean }) {
  // Nothing in this phase consults a delegation, so the list is read when its tab is
  // opened rather than on every visit to the reps tab.
  const { page, limit, setPage } = usePage()
  const delegationsQuery = useDelegations({ enabled: active, page, limit })

  const delegations: DelegationRow[] = useMemo(
    () => delegationsQuery.data?.rows ?? [],
    [delegationsQuery.data],
  )
  const totalDelegations = delegationsQuery.data?.total_row_count ?? 0

  // ── delegations tab — create / revoke (spec §2.8, phase 6) ──────────────────

  const meQuery = useSessionScope()
  const mySelfServiceScopes = useMemo(() => meQuery.data?.scopes ?? [], [meQuery.data])
  const scopeIds = useMemo(() => ({
    clients: mySelfServiceScopes.filter((scope) => scope.kind === 'client').map((scope) => scope.ref),
    sites: mySelfServiceScopes.filter((scope) => scope.kind === 'site').map((scope) => scope.ref),
    departments: mySelfServiceScopes.filter((scope) => scope.kind === 'department').map((scope) => scope.ref),
    workPackages: mySelfServiceScopes.filter((scope) => scope.kind === 'work_package').map((scope) => scope.ref),
  }), [mySelfServiceScopes])
  const clientNames = useClientNames(scopeIds.clients)
  const siteNames = useSiteNames(scopeIds.sites)
  const departmentNames = useDepartmentNames(scopeIds.departments)
  const workPackageNames = useWorkPackageNames(scopeIds.workPackages)
  const clientNameById = clientNames.byId
  const siteNameById = siteNames.byId
  const departmentNameById = departmentNames.byId
  const workPackageNameById = workPackageNames.byId
  const usersQuery = useUsers()
  const recipientOptions = useMemo<SearchSelectOption[]>(
    () => (usersQuery.data?.rows ?? []).map((user) => ({
      value: user.id,
      label: user.display_name,
      hint: user.login,
    })),
    [usersQuery.data],
  )
  const scopeOptions = useMemo<SearchSelectOption[]>(
    () => mySelfServiceScopes.map((scope) => {
      const label = sessionScopeName(scope, {
        client: clientNameById,
        site: siteNameById,
        department: departmentNameById,
        work_package: workPackageNameById,
      })
      return {
        value: scope.ref,
        label,
        hint: scope.kind === 'legal_entity' ? DEFAULT_LEGAL_ENTITY.hint : undefined,
        keywords: `${SCOPE_KIND_LABEL[scope.kind]} ${scope.ref}`,
      }
    }),
    [mySelfServiceScopes, clientNameById, siteNameById, departmentNameById, workPackageNameById],
  )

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

  const todayIso = useMemo(() => businessToday(), [])

  const openDelegations = delegationsQuery.data?.totals.open_count ?? 0
  const revokedDelegations = Math.max(0, totalDelegations - openDelegations)

  const delegationCols: Col<DelegationRow>[] = [
    {
      key: 'from', header: 'من (المفوِّض)', sticky: true,
      render: (row) => (
          <div className="min-w-0">
            <div className="font-bold truncate">{row.from_display_name}</div>
          </div>
      ),
    },
    {
      key: 'to', header: 'إلى (المفوَّض إليه)',
      render: (row) => (
          <div className="min-w-0">
            <div className="font-bold truncate">{row.to_display_name}</div>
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
                    <span className="text-[11px] font-semibold">{row.scope_label ?? '—'}</span>
          {row.station_id && <div className="mt-0.5"><Badge tone="purple">{row.station_name_ar ?? 'محطة اعتماد'}</Badge></div>}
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
    <>
      {delegationsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل التفويضات">
          {delegationsQuery.error.messageAr || delegationsQuery.error.messageEn}
        </Callout>
      )}

      {active && (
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
            footer={
              <div className="flex items-center justify-between gap-2">
                <RowCount n={totalDelegations} label="تفويضاً" />
                <Pager page={page} limit={limit} totalRowCount={totalDelegations} onPage={setPage} />
              </div>
            }
          >
            <DataTable
              cols={delegationCols} rows={delegations} rowKey={(row) => row.id}
              rowTone={(row) => row.revoked_at ? 'muted' : undefined}
              totals={delegationsQuery.data?.totals}
              totalRowCount={delegationsQuery.data?.total_row_count}
              empty={delegationsQuery.isPending ? 'جارٍ تحميل التفويضات…' : 'لا توجد تفويضات'}
            />
          </Card>
        </>
      )}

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
          value={meQuery.data?.user.display_name ?? '—'}
        />
        <Field label="إلى (المفوَّض إليه)" required hint="معرِّف حساب المستخدم المفوَّض إليه">
          <SearchSelect
            aria-label="إلى (المفوَّض إليه)"
            value={toUserId}
            onChange={setToUserId}
            options={recipientOptions}
            emptyLabel="— اختر المستخدم —"
            noMatchLabel="لا يوجد مستخدم مطابق"
          />
        </Field>
        <Field label="النطاق" required hint="نطاقك الخاص فقط، كما ورد في جلستك — لا نطاق آخر">
          <SearchSelect
            aria-label="النطاق"
            value={scopeRef}
            onChange={setScopeRef}
            options={scopeOptions}
            emptyLabel="— اختر النطاق —"
            noMatchLabel="لا يوجد نطاق مطابق"
          />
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
    </>
  )
}
