import { useMemo, useState } from 'react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { Card } from '../../../ui/Card'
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
import type { useSetUserRoles, useSetUserScopes } from '../../../api/users'
import { useAllDepartments, useClients, useSites, useWorkPackages } from '../../../api/org'
import type {
  DataScopeGrant, ScopeKind, UserRoleRow, UserRow,
} from '@tajwal/contracts'
import {
  DEFAULT_LEGAL_ENTITY, SCOPE_KINDS, SCOPE_KIND_LABEL,
  buildRoleGrants, buildScopeGrants, isEnded, scopeRefOptionsFor,
  type GrantMode,
} from './grants'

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
  today,
  onClose,
  setRoles,
  setScopes,
}: {
  user: UserRow | null
  roleOptions: SearchSelectOption[]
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

  // The scope editor's «مرجع الصف» picker (§2.8): one options source per `scope_kind`,
  // so a grant can never carry a code that does not resolve to a real row (PD-46's
  // ancestor-chain matching in `kernel/iam/delegation.service.ts` reads `scope_ref`
  // literally — a typo used to close the scope silently instead of failing loudly).
  const clientsQuery = useClients()
  const sitesQuery = useSites()
  const allDepartmentsQuery = useAllDepartments()
  const workPackagesQuery = useWorkPackages()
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

  /** PD-46: a grant is a period, and a withdrawn one is a period that CLOSED. Both dates
   *  are their own `<Code>` so each is readable — and monospace/LTR (DS-11 / DS-51). */
  const grantCols: Col<UserRoleRow>[] = [
    { key: 'role', header: 'الدور', sticky: true, render: (g) => <Badge tone={isEnded(g.valid_to, today) ? 'slate' : 'blue'}>{g.name_ar}</Badge> },
    { key: 'code', header: 'الرمز', render: (g) => <Code className="text-[10px]">{g.code}</Code> },
    { key: 'from', header: 'من تاريخ', render: (g) => <Code>{fmtDate(g.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (g) => g.valid_to ? <Code>{fmtDate(g.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge> },
    { key: 'state', header: 'الحالة', align: 'center', render: (g) => isEnded(g.valid_to, today) ? <Badge tone="slate">فترة منتهية</Badge> : <Badge tone="emerald" dot>سارٍ</Badge> },
  ]

  const scopeCols: Col<DataScopeGrant>[] = [
    { key: 'kind', header: 'النوع', sticky: true, render: (s) => <Badge tone="purple">{SCOPE_KIND_LABEL[s.scope_kind]}</Badge> },
    { key: 'ref', header: 'المرجع', render: (s) => <Code className="font-bold">{s.scope_ref}</Code> },
    { key: 'from', header: 'من تاريخ', render: (s) => <Code>{fmtDate(s.valid_from)}</Code> },
    { key: 'to', header: 'حتى تاريخ', render: (s) => s.valid_to ? <Code>{fmtDate(s.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge> },
  ]

  const grantsSaving = setRoles.isPending || setScopes.isPending

  return (
    <Modal
        open={!!user} onClose={onClose}
        title={`الأدوار ونطاقات البيانات — ${user?.display_name ?? ''}`}
        icon={<KeyRound className="w-4 h-4" />} width="max-w-3xl" refId="§2.5 · §2.8"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button variant="primary" disabled={!reasonGiven(grantReason) || grantsSaving} onClick={submitGrants}>حفظ</Button>
          </>
        }
      >
        <Card title="الأدوار الممنوحة" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={grantCols}
            rows={user?.roles ?? []}
            rowKey={(g) => `${g.role_id}-${g.valid_from}`}
            rowTone={(g) => isEnded(g.valid_to, today) ? 'muted' : undefined}
            empty="لا أدوار ممنوحة"
          />
        </Card>

        <Card title="نطاقات البيانات" icon={<ShieldCheck className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable
            cols={scopeCols}
            rows={user?.scopes ?? []}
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
  )
}
