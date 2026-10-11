import { useMemo, useState } from 'react'
import { AlertTriangle, KeyRound, ShieldCheck, Undo2 } from 'lucide-react'
import { Card, Callout } from '../../../ui/Card'
import { DataTable, type Col } from '../../../ui/DataTable'
import { Badge } from '../../../ui/Badge'
import { Code } from '../../../ui/Num'
import { Button } from '../../../ui/Button'
import { Field, Input, Select, Textarea } from '../../../ui/Field'
import { Segmented } from '../../../ui/Tabs'
import { Modal } from '../../../ui/Modal'
import { SearchSelect, type SearchSelectOption } from '../../../ui/SearchSelect'
import { fmtDate } from '../../../lib/format'
import { reasonGiven } from '../../../lib/reason-text'
import { TESTIDS } from '../../../testids'
import type { useSetUserRoles, useSetUserScopes } from '../../../api/users'
import { useAllDepartments, useClients, useSites, useWorkPackages } from '../../../api/org'
import { OPTION_PAGE } from '../../../api/query-plumbing'
import type {
  DataScopeRow, ScopeKind, UserRoleRow, UserRow,
} from '@tajwal/contracts'
import {
  DEFAULT_LEGAL_ENTITY, SCOPE_KINDS, SCOPE_KIND_LABEL,
  buildRoleGrants, buildScopeGrants, isClosed, scopeRefLabel, scopeRefOptionsFor,
  withdrawRoleGrant, withdrawScopeGrant,
  type GrantMode,
} from './grants'

/** The row an admin asked to withdraw — one at a time, confirmed with its own reason. */
type Withdrawal =
  | { kind: 'role'; grant: UserRoleRow }
  | { kind: 'scope'; grant: DataScopeRow }

// Sibling of A13Users.tsx; lives in A13/ so the screen glob in test/render.test.tsx
// (depth 2) sees exactly one A-13 page file.

/**
 * The dated-grant editor of A-13 «المستخدمون والأدوار والصلاحيات» (PD-46, INV-10, §2.8),
 * split out of `A13Users.tsx` behaviour-preservingly: the Modal's JSX, its field state
 * and its four catalogue queries moved here unchanged. The two mutations stay PAGE-owned
 * (their error Callout sits at the page top and lingers after close); the page mounts a
 * FRESH editor per target via `key={grantsTargetId ?? 'closed'}` — that remount is the
 * form-field reset `openGrants` used to do by hand (the mutation reset is explicit there).
 */
export function GrantsEditor({
  user,
  roleOptions,
  roleOptionsTruncated,
  scopeNames,
  scopeOptionsTruncated,
  today,
  onClose,
  setRoles,
  setScopes,
}: {
  user: UserRow | null
  roleOptions: SearchSelectOption[]
  roleOptionsTruncated: boolean
  scopeNames: {
    clientNameById: Map<string, string>
    siteNameById: Map<string, string>
    departmentNameById: Map<string, string>
    workPackageNameById: Map<string, string>
  }
  scopeOptionsTruncated: boolean
  today: string
  onClose: () => void
  setRoles: ReturnType<typeof useSetUserRoles>
  setScopes: ReturnType<typeof useSetUserScopes>
}) {
  const [grantMode, setGrantMode] = useState<GrantMode>('role')
  const [pendingRoleId, setPendingRoleId] = useState('')
  const [pendingScopeKind, setPendingScopeKind] = useState<ScopeKind>('site')
  const [pendingScopeRef, setPendingScopeRef] = useState('')
  const [validFrom, setValidFrom] = useState('')
  const [validTo, setValidTo] = useState('')
  const [grantReason, setGrantReason] = useState('')
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null)
  const [withdrawReason, setWithdrawReason] = useState('')

  // The scope editor's «مرجع الصف» picker (§2.8): one options source per `scope_kind`,
  // so a grant can never carry a code that does not resolve to a real row (PD-46's
  // ancestor-chain matching in `kernel/iam/delegation.service.ts` reads `scope_ref`
  // literally — a typo used to close the scope silently instead of failing loudly).
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const sitesQuery = useSites({ page: 1, limit: 500 })
  const allDepartmentsQuery = useAllDepartments(OPTION_PAGE)
  const workPackagesQuery = useWorkPackages(OPTION_PAGE)
  const scopeRefOptions: SearchSelectOption[] = useMemo(
    () => scopeRefOptionsFor(pendingScopeKind, {
      clients: clientsQuery.data?.rows ?? [],
      sites: sitesQuery.data?.rows ?? [],
      departments: allDepartmentsQuery.data?.rows ?? [],
      workPackages: workPackagesQuery.data?.rows ?? [],
    }),
    [pendingScopeKind, clientsQuery.data, sitesQuery.data, allDepartmentsQuery.data, workPackagesQuery.data],
  )

  function submitGrants() {
    if (!user || !reasonGiven(grantReason)) return
    if (grantMode === 'role') {
      const grants = buildRoleGrants(user.roles, { roleId: pendingRoleId, validFrom, validTo })
      setRoles.mutate(
        { userId: user.id, grants, reason: grantReason.trim() },
        { onSuccess: onClose },
      )
      return
    }
    const scopes = buildScopeGrants(user.scopes, {
      scopeKind: pendingScopeKind, scopeRef: pendingScopeRef, validFrom, validTo,
    })
    setScopes.mutate(
      { userId: user.id, scopes, reason: grantReason.trim() },
      { onSuccess: onClose },
    )
  }

  const grantsSaving = setRoles.isPending || setScopes.isPending

  /**
   * Withdrawing is the SAME complete-set PUT as adding (INV-10): the set minus this row
   * (`withdrawRoleGrant`/`withdrawScopeGrant`, ./grants.ts), and the server closes the
   * row it no longer finds — `valid_to = today` — instead of deleting it, so the row is
   * still on screen afterwards as «فترة منتهية». Its own reason, its own confirmation:
   * an admin must never have to add something in order to take something away.
   */
  function submitWithdrawal() {
    if (!user || !withdrawal || !reasonGiven(withdrawReason)) return
    const reason = withdrawReason.trim()
    if (withdrawal.kind === 'role') {
      setRoles.mutate(
        { userId: user.id, grants: withdrawRoleGrant(user.roles, withdrawal.grant), reason },
        { onSuccess: onClose },
      )
      return
    }
    setScopes.mutate(
      { userId: user.id, scopes: withdrawScopeGrant(user.scopes, withdrawal.grant), reason },
      { onSuccess: onClose },
    )
  }

  function withdrawButton(onClick: () => void) {
    return (
      <Button
        className="text-[10px] px-2 py-1" icon={<Undo2 className="w-3 h-3" />}
        disabled={!!withdrawal || grantsSaving} onClick={onClick}
      >
        سحب
      </Button>
    )
  }

  /**
   * «حتى تاريخ»: the end date when the period has one; otherwise the day it was WITHDRAWN
   * (0110 — a grant taken back on or before its first day keeps `valid_to` open, and
   * showing «مفتوح» there would call a withdrawn grant permanent); otherwise «مفتوح».
   */
  function untilCell(g: { valid_to: string | null; withdrawn_at: string | null }) {
    if (g.valid_to) return <Code>{fmtDate(g.valid_to)}</Code>
    if (g.withdrawn_at) return <span className="text-[10px] text-slate-500">سُحب <Code>{fmtDate(g.withdrawn_at)}</Code></span>
    return <Badge tone="emerald">مفتوح</Badge>
  }

  function stateBadge(g: { valid_to: string | null; withdrawn_at: string | null }) {
    if (g.withdrawn_at !== null) return <Badge tone="slate">مسحوب</Badge>
    if (isClosed(g, today)) return <Badge tone="slate">فترة منتهية</Badge>
    return <Badge tone="emerald" dot>سارٍ</Badge>
  }

  /** PD-46: a grant is a period, and a withdrawn one is a period that CLOSED. Both dates
   *  are their own `<Code>` so each is readable — and monospace/LTR (DS-11 / DS-51). */
  const grantCols: Col<UserRoleRow>[] = [
    { key: 'role', header: 'الدور', sticky: true, render: (g) => <Badge tone={isClosed(g, today) ? 'slate' : 'blue'}>{g.name_ar}</Badge> },
    { key: 'code', header: 'الرمز', render: (g) => <Code className="text-[10px]">{g.code}</Code> },
    { key: 'from', header: 'من تاريخ', render: (g) => <Code>{fmtDate(g.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (g) => untilCell(g) },
    { key: 'state', header: 'الحالة', align: 'center', render: (g) => stateBadge(g) },
    // A closed period has nothing left to withdraw — the action is offered on live (and
    // not-yet-started) grants only.
    { key: 'act', header: '', align: 'end', render: (g) => isClosed(g, today) ? null : withdrawButton(() => setWithdrawal({ kind: 'role', grant: g })) },
  ]

  const scopeCols: Col<DataScopeRow>[] = [
    { key: 'kind', header: 'النوع', sticky: true, render: (s) => <Badge tone={isClosed(s, today) ? 'slate' : 'purple'}>{SCOPE_KIND_LABEL[s.scope_kind]}</Badge> },
    { key: 'ref', header: 'المرجع', render: (s) => <span className="text-[11px] font-semibold">{scopeRefLabel(s, scopeNames)}</span> },
    { key: 'from', header: 'من تاريخ', render: (s) => <Code>{fmtDate(s.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (s) => untilCell(s) },
    { key: 'state', header: 'الحالة', align: 'center', render: (s) => stateBadge(s) },
    { key: 'act', header: '', align: 'end', render: (s) => isClosed(s, today) ? null : withdrawButton(() => setWithdrawal({ kind: 'scope', grant: s })) },
  ]
  // `buildRoleGrants`/`buildScopeGrants` (./grants.ts) drop the pending entry SILENTLY
  // when it's incomplete (their `&& pending.validFrom` guard exists so a half-filled
  // form can never reach the API as a malformed grant) — which used to leave حفظ
  // enabled on an incomplete form: the PUT re-sent only the already-held grants
  // unchanged, the server accepted that as a legitimate no-op 200, and the modal
  // closed as if the add had worked. The pending fields are required here too, not
  // just server-side, so an incomplete add is refused before it is ever sent.
  const pendingIncomplete = grantMode === 'role' ? !pendingRoleId : !pendingScopeRef.trim()
  // One act per save: while a withdrawal is being confirmed, the add form's حفظ waits.
  const grantsDisabled = !reasonGiven(grantReason) || !validFrom || pendingIncomplete || grantsSaving || !!withdrawal

  const withdrawalLabel = withdrawal === null
    ? ''
    : withdrawal.kind === 'role'
      ? `الدور «${withdrawal.grant.name_ar}»`
      : `نطاق ${SCOPE_KIND_LABEL[withdrawal.grant.scope_kind]} «${scopeRefLabel(withdrawal.grant, scopeNames)}»`

  return (
    <Modal
        data-testid={TESTIDS.a13.grantsDialog}
        open={!!user} onClose={onClose}
        title={`الأدوار ونطاقات البيانات — ${user?.display_name ?? ''}`}
        icon={<KeyRound className="w-4 h-4" />} width="max-w-3xl" refId="§2.5 · §2.8"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button data-testid={TESTIDS.a13.saveGrants} variant="primary" disabled={grantsDisabled} onClick={submitGrants}>حفظ</Button>
          </>
        }
      >
        <Card title="الأدوار الممنوحة" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={grantCols}
            rows={user?.roles ?? []}
            rowKey={(g) => `${g.role_id}-${g.valid_from}`}
            rowTone={(g) => isClosed(g, today) ? 'muted' : undefined}
            empty="لا أدوار ممنوحة"
          />
        </Card>

        <Card title="نطاقات البيانات" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={scopeCols}
            rows={user?.scopes ?? []}
            rowKey={(s) => `${s.scope_kind}-${s.scope_ref}-${s.valid_from}`}
            rowTone={(s) => isClosed(s, today) ? 'muted' : undefined}
            empty="لا نطاقات مسندة"
          />
        </Card>

        {withdrawal && (
          <Callout
            tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title={`سحب ${withdrawalLabel}`}
          >
            <p className="text-[11px] mb-2">
              يُغلق المنح اليوم ويبقى في الجدول فترةً منتهية؛ لا يُحذف صف (<span className="num">INV-10</span>).
              لتعديل التواريخ: اسحب المنح ثم أضف منحاً جديداً بالفترة الصحيحة.
            </p>
            <Field label="سبب السحب" required refId="§5.8 · PD-44">
              <Textarea
                aria-label="سبب السحب" value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)}
                placeholder="مثال: انتهاء التكليف بتغطية الموقع"
              />
            </Field>
            <div className="flex gap-2 justify-end mt-2">
              <Button variant="ghost" disabled={grantsSaving} onClick={() => { setWithdrawal(null); setWithdrawReason('') }}>تراجع</Button>
              <Button variant="danger" disabled={!reasonGiven(withdrawReason) || grantsSaving} onClick={submitWithdrawal}>تأكيد السحب</Button>
            </div>
          </Callout>
        )}

        <Segmented
          value={grantMode}
          onChange={(v) => setGrantMode(v)}
          options={[{ value: 'role', label: 'الأدوار' }, { value: 'scope', label: 'نطاقات البيانات' }]}
        />

        {grantMode === 'role' ? (
          <Field label="الدور المضاف" refId="§2.5">
            <SearchSelect
              data-testid={TESTIDS.a13.grantRole}
              aria-label="الدور المضاف"
              value={pendingRoleId}
              onChange={setPendingRoleId}
              options={roleOptions}
              emptyLabel="— بلا إضافة —"
              placeholder="ابحث باسم الدور أو رمزه…"
            />
            {roleOptionsTruncated && <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>}
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="نوع النطاق" refId="§2.8">
              <Select
                data-testid={TESTIDS.a13.scopeKind}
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
                data-testid={TESTIDS.a13.scopeRef}
                aria-label="مرجع النطاق"
                value={pendingScopeRef}
                onChange={setPendingScopeRef}
                options={scopeRefOptions}
                disabled={pendingScopeKind === 'legal_entity'}
                clearable={pendingScopeKind !== 'legal_entity'}
                emptyLabel="— اختر —"
                placeholder="ابحث بالاسم أو الرمز…"
              />
              {scopeOptionsTruncated && <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>}
            </Field>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="من تاريخ" required>
            <Input data-testid={TESTIDS.a13.grantValidFrom} type="date" numeric aria-label="بداية الفترة" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
          </Field>
          <Field label="حتى تاريخ" hint="تغطية بلا تاريخ انتهاء هي منح دائم">
            <Input data-testid={TESTIDS.a13.grantValidTo} type="date" numeric aria-label="نهاية الفترة" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
          </Field>
        </div>

        <Field label="سبب التغيير" required refId="§5.8 · PD-44">
          <Textarea
            data-testid={TESTIDS.a13.grantReason}
            aria-label="سبب التغيير" value={grantReason} onChange={(e) => setGrantReason(e.target.value)}
            placeholder="مثال: تغطية إجازة رئيس القسم — بموجب كتاب مدير المشروع"
          />
        </Field>
        <p className="text-[10px] text-slate-500">
          يُرسَل مجموع المنح كاملاً لا الفرق: الفترات المنتهية تبقى مع الجديد، لأن المنح المسحوب فترةٌ أُغلقت لا صفٌّ حُذف
          (<span className="num">INV-10</span>).
        </p>
    </Modal>
  )
}
