import { useEffect, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  PackageOpen, Plus, Search, Wallet, TrendingDown, ClipboardList, RefreshCcw, AlertTriangle, CheckCircle2,
} from 'lucide-react'
import { WORK_PACKAGE_STATUSES, createWorkPackageSchema, updateWorkPackageSchema } from '@tajwal/contracts'
import type { WorkPackageListTotals, WorkPackageStatus } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Stat, ReadOnly } from '../../ui/Field'
import { Drawer, Modal } from '../../ui/Modal'
import { Pager } from '../../ui/Pager'
import { fmtDate } from '../../lib/format'
import { useFlash } from '../../lib/use-flash'
import { useMe } from '../../api/auth'
import {
  addMoneyStrings, useClients, useCommercialContracts, useCommercialContractsOfClients,
  useCreateWorkPackage, useUpdateWorkPackage, useWorkPackages, zeroMoneyString,
} from '../../api/org'
import { usePage } from '../../api/query-plumbing'
import type { WorkPackageRow } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-3 «حزم العمل وأوامر الشراء» (FR-BIL-9, spec §4 · §5).
 *
 * The screen exists because billing keys on the PACKAGE — not on the site and not on the
 * commercial contract. The shutdown ran nine packages against numbers the CLIENT issued
 * and one settlement spanned two client entities at once (OMCO 866 / AMCO 66), so the set
 * of keys a billing clerk matches against the client's paperwork is the PO number, the
 * contract code and the period. All three are nullable on `work_package`, and an absent
 * billing key is STATED rather than left as a blank cell a reader mistakes for a
 * rendering failure.
 *
 * `budget` is a real column; consumption against it is computed by phase 7 and is stored
 * nowhere yet. So the consumed figure is an honest zero at the budget's own declared
 * scale — and the tile says which kind of zero it is, because the day phase 7 lands a
 * package that really has consumed nothing renders the identical glyph, and those are
 * opposite answers to the question a client asks on the phone.
 *
 * Money never becomes a JS number here: the budgets are added as decimal STRINGS
 * (`addMoneyStrings`), because `Number("185000.0000")` back out through `fmtMoney` is
 * "227,750.500" and through the prototype's `dp={0}` is "227,751" — a JOD the customer
 * never budgeted, on the screen whose whole purpose is reconciling against their PO.
 */

const STATUS_LABEL_AR: Record<WorkPackageStatus, string> = {
  active: 'نشطة',
  completed: 'مكتملة',
  suspended: 'معلّقة',
}

const STATUS_TONE: Record<WorkPackageStatus, 'emerald' | 'blue' | 'amber'> = {
  active: 'emerald',
  completed: 'blue',
  suspended: 'amber',
}

/** The cycle the «تحديث الحالة» control walks: نشطة → معلّقة → مكتملة → نشطة. */
const NEXT_STATUS: Record<WorkPackageStatus, WorkPackageStatus> = {
  active: 'suspended',
  suspended: 'completed',
  completed: 'active',
}

/**
 * `createWorkPackageSchema.safeParse` issue → the field's Arabic message, keyed by
 * `issue.path[0]`. `valid_to` carries a SECOND meaning — `refineValidRange`'s custom
 * issue when the end does not fall after the start — handled separately below rather
 * than folded into this table.
 */
const PACKAGE_FIELD_ERROR_AR: Record<string, string> = {
  client_id: 'اختر العميل',
  commercial_contract_id: 'العقد المختار لا يخصّ هذا العميل',
  name: 'اسم حزمة العمل مطلوب (حتى 200 حرف)',
  po_number: 'رقم أمر الشراء حتى 60 حرفاً',
  valid_from: 'تاريخ البداية مطلوب بصيغة صحيحة',
  valid_to: 'تاريخ النهاية بصيغة غير صحيحة',
  budget: 'سقف الميزانية رقم غير سالب بأربع منازل عشرية كحد أقصى، بلا فواصل',
}
const VALID_RANGE_ERROR_AR = 'تاريخ النهاية يجب أن يأتي بعد تاريخ البداية'
const CONTRACT_CLIENT_MISMATCH_AR = 'العقد المختار لا يخصّ هذا العميل — اختر عقداً من قائمة العميل أو اتركه فارغاً'

/** NUMERIC(18,4) — the scale the column was declared with, and the scale a zero wears. */
const MONEY_SCALE = 4
const ZERO = zeroMoneyString(MONEY_SCALE)

const EMPTY_TOTALS: WorkPackageListTotals = {
  budget_total: ZERO,
  consumed_total: ZERO,
  remaining_total: ZERO,
  by_client: {},
}

const negate = (value: string) => (value.startsWith('-') ? value.slice(1) : `-${value}`)

type ClientSummary = {
  clientId: string
  clientName: string
  count: number
  /** `null` when nobody agreed a ceiling for any of this client's packages — a zero
   *  there would say a ceiling of nothing was agreed, which is the opposite. */
  budget: string | null
  consumed: string
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [query, setQuery] = useState('')
  const [serverQuery, setServerQuery] = useState('')
  const [clientFilter, setClientFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<WorkPackageStatus | ''>('')
  const [drawerId, setDrawerId] = useState<string>()
  const { page, limit, setPage, resetPage } = usePage()
  const committedQuery = useRef('')

  useEffect(() => {
    const nextQuery = query.trim()
    const timer = window.setTimeout(() => {
      if (committedQuery.current === nextQuery) return
      committedQuery.current = nextQuery
      setServerQuery(nextQuery)
      resetPage()
    }, 300)
    return () => window.clearTimeout(timer)
  }, [query, resetPage])

  const packagesQuery = useWorkPackages({
    page, limit, client: clientFilter, status: statusFilter, q: serverQuery || undefined,
  })
  const packages = packagesQuery.data?.rows ?? []
  const totals = packagesQuery.data?.totals ?? EMPTY_TOTALS
  const totalRowCount = packagesQuery.data?.total_row_count ?? 0

  const clientsQuery = useClients()
  const clients = clientsQuery.data?.rows ?? []
  const clientName = (id: string) => clients.find((c) => c.id === id)?.name_ar ?? '—'

  // The contract CODE a clerk matches against the paperwork lives on the contract, not on
  // the package: one request per client that actually appears, never one per row.
  const clientIdsInList = Array.from(new Set(packages.map((pkg) => pkg.client_id)))
  const contracts = useCommercialContractsOfClients(clientIdsInList)

  const updatePackage = useUpdateWorkPackage()
  const createPackage = useCreateWorkPackage()
  const { message: saved, flash } = useFlash()

  // `org.work_package.create` is narrower than `org.work_package.read`, which is all
  // the route itself needs (`nav/screens.ts`): only super_admin and project_manager
  // hold it (`matrix.ts`), while site_manager, payroll_accountant and the auditor can
  // still open this screen. A «حزمة عمل جديدة» button that always 403s is not a button.
  const meQuery = useMe()
  const canCreate = meQuery.data?.permissions.includes('org.work_package.create') ?? false

  // ── new package ─────────────────────────────────────────────────────────────
  const [newOpen, setNewOpen] = useState(false)
  const [wClientId, setWClientId] = useState('')
  const [wContractId, setWContractId] = useState('')
  const [wName, setWName] = useState('')
  const [wPoNumber, setWPoNumber] = useState('')
  const [wValidFrom, setWValidFrom] = useState('')
  const [wValidTo, setWValidTo] = useState('')
  const [wBudget, setWBudget] = useState('')
  const [wStatus, setWStatus] = useState<WorkPackageStatus>('active')
  const [wFieldErrors, setWFieldErrors] = useState<Record<string, string | undefined>>({})

  // The contract picker lists the CHOSEN client's contracts and nothing else: there is
  // no bare `GET /commercial-contracts`, and the server takes any contract id on trust
  // (`useCreateWorkPackage`'s note), so this list is the only fence between a package
  // and another client's paperwork.
  const newContractsQuery = useCommercialContracts(wClientId || undefined)
  const newContracts = newContractsQuery.data?.rows ?? []

  function openNewPackage() {
    setWClientId(clientFilter)
    setWContractId(''); setWName(''); setWPoNumber('')
    setWValidFrom(''); setWValidTo(''); setWBudget('')
    setWStatus('active')
    setWFieldErrors({})
    createPackage.reset()
    setNewOpen(true)
  }

  function submitNewPackage() {
    const parsed = createWorkPackageSchema.safeParse({
      client_id: wClientId,
      commercial_contract_id: wContractId === '' ? null : wContractId,
      po_number: wPoNumber.trim() === '' ? null : wPoNumber.trim(),
      name: wName.trim(),
      valid_from: wValidFrom,
      valid_to: wValidTo === '' ? null : wValidTo,
      status: wStatus,
      budget: wBudget.trim() === '' ? null : wBudget.trim(),
    })
    if (!parsed.success) {
      const errors: Record<string, string | undefined> = {}
      for (const issue of parsed.error.issues) {
        const path = String(issue.path[0] ?? '')
        errors[path] = path === 'valid_to' && issue.code === 'custom'
          ? VALID_RANGE_ERROR_AR
          : (PACKAGE_FIELD_ERROR_AR[path] ?? 'قيمة غير صالحة')
      }
      setWFieldErrors(errors)
      return
    }
    // The picker is reset whenever the client changes, so this only trips if the
    // contract list for the chosen client has not answered yet or answered without
    // the id — either way the id is not known to belong to this client, and a package
    // hung off another client's contract is exactly the OMCO/AMCO confusion FR-BIL-9
    // exists to prevent.
    const contractId = parsed.data.commercial_contract_id
    if (contractId !== null && !newContracts.some((c) => c.id === contractId && c.client_id === parsed.data.client_id)) {
      setWFieldErrors({ commercial_contract_id: CONTRACT_CLIENT_MISMATCH_AR })
      return
    }
    setWFieldErrors({})
    createPackage.mutate(parsed.data, {
      onSuccess: (row) => {
        setNewOpen(false)
        // Nothing on the toolbar may hide the row the user just created: the search,
        // a status filter that excludes it, or a client filter for somebody else.
        setQuery('')
        if (statusFilter !== '' && statusFilter !== row.status) setStatusFilter('')
        if (clientFilter !== '' && clientFilter !== row.client_id) setClientFilter('')
        setDrawerId(row.id)
        flash(`تم إنشاء حزمة العمل «${row.name}»`)
      },
    })
  }

  const totalBudget = totals.budget_total
  const totalConsumed = totals.consumed_total
  const totalRemaining = totals.remaining_total
  // Nothing can overrun a ceiling that was never set, and nothing has been measured yet.
  const overBudgetCount = 0

  const drawerPkg = packages.find((pkg) => pkg.id === drawerId)

  const summary: ClientSummary[] = Object.entries(totals.by_client)
    .map(([clientId, aggregate]) => {
      return {
        clientId,
        clientName: clientName(clientId),
        count: aggregate.count,
        budget: aggregate.budget_total,
        consumed: aggregate.consumed_total,
      }
    })

  function cycleStatus(pkg: WorkPackageRow) {
    const parsed = updateWorkPackageSchema.safeParse({
      client_id: pkg.client_id,
      commercial_contract_id: pkg.commercial_contract_id,
      po_number: pkg.po_number,
      name: pkg.name,
      valid_from: pkg.valid_from,
      valid_to: pkg.valid_to,
      status: NEXT_STATUS[pkg.status],
      // The budget goes back exactly as it arrived: `Number("185000.0000")` and back is
      // `185000`, and the four places the customer agreed the figure to are then gone
      // from the database, not merely from a render.
      budget: pkg.budget,
    })
    if (!parsed.success) return
    updatePackage.mutate({ id: pkg.id, body: parsed.data })
  }

  const cols: Col<WorkPackageRow>[] = [
    {
      key: 'name', header: 'حزمة العمل', sticky: true,
      render: (pkg) => <div className="font-bold text-slate-800 min-w-0 truncate">{pkg.name}</div>,
    },
    { key: 'client', header: 'العميل', render: (pkg) => <span className="text-[11px]">{clientName(pkg.client_id)}</span> },
    {
      key: 'contract', header: 'العقد',
      render: (pkg) => {
        if (!pkg.commercial_contract_id) return <span className="text-[11px] text-slate-500">بدون عقد</span>
        const contract = contracts.byId.get(pkg.commercial_contract_id)
        return contract
          ? <span className="text-[11px]">{clientName(pkg.client_id)} · عقد <Code>{contract.code}</Code></span>
          : <span className="text-[11px] text-slate-400">—</span>
      },
    },
    {
      key: 'po', header: 'أمر الشراء',
      render: (pkg) => pkg.po_number
        ? <Code className="font-bold">{pkg.po_number}</Code>
        : <span className="text-[11px] text-slate-500">بدون أمر شراء</span>,
    },
    {
      key: 'period', header: 'الفترة',
      render: (pkg) => (
        <span className="text-[11px] flex items-center gap-1">
          <Code>{fmtDate(pkg.valid_from)}</Code>
          <span className="text-slate-300">→</span>
          {pkg.valid_to ? <Code>{fmtDate(pkg.valid_to)}</Code> : <span className="text-emerald-600 font-semibold">مستمر</span>}
        </span>
      ),
    },
    {
      key: 'budget', header: 'الميزانية', numeric: true,
      render: (pkg) => pkg.budget
        ? <Num value={pkg.budget} />
        : <span className="text-[11px] text-slate-500 font-normal">بلا سقف متفق عليه</span>,
      total: (_rows, aggregate) => <Num value={String(aggregate?.budget_total ?? ZERO)} />,
    },
    {
      key: 'consumed', header: 'المستهلك', numeric: true,
      render: () => <Num value={ZERO} tone="muted" />,
      total: (_rows, aggregate) => <Num value={String(aggregate?.consumed_total ?? ZERO)} tone="muted" />,
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (pkg) => <Badge tone={STATUS_TONE[pkg.status]} dot>{STATUS_LABEL_AR[pkg.status]}</Badge>,
    },
  ]

  const summaryCols: Col<ClientSummary>[] = [
    {
      key: 'client', header: 'العميل', sticky: true,
      render: (row) => (
        <span className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{row.clientName}</span>
          <Badge tone="slate"><Num value={row.count} kind="int" /> حزمة</Badge>
        </span>
      ),
    },
    {
      key: 'budget', header: 'الميزانية', numeric: true,
      render: (row) => row.budget
        ? <Num value={row.budget} />
        : <span className="text-[11px] text-slate-500 font-normal">بلا سقف متفق عليه</span>,
    },
    { key: 'consumed', header: 'المستهلك', numeric: true, render: (row) => <Num value={row.consumed} tone="muted" /> },
    {
      key: 'remaining', header: 'المتبقي', numeric: true,
      render: (row) => row.budget
        ? <Num value={addMoneyStrings([row.budget, negate(row.consumed)], MONEY_SCALE)} tone="good" />
        : <span className="text-slate-300">—</span>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<PackageOpen className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {saved && (
            <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />{saved}
            </span>
          )}
          {canCreate && (
            <Button data-testid={TESTIDS.a3.create} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewPackage}>
              حزمة عمل جديدة
            </Button>
          )}
        </div>
      }
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="اسم الحزمة، رقم أمر الشراء…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-48"
            />
          </Control>
          <Control label="العميل">
            <ControlSelect value={clientFilter} onChange={(e) => { setClientFilter(e.target.value); resetPage() }}>
              <option value="">كل العملاء</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as WorkPackageStatus | ''); resetPage() }}
            >
              <option value="">كل الحالات</option>
              {WORK_PACKAGE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </ControlSelect>
          </Control>
          <span className="mr-auto" />
          {packagesQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard
          label="إجمالي الميزانية"
          value={<Num value={totalBudget} />}
          icon={<Wallet className="w-4 h-4" />}
          tone="blue"
          context={<span><Num value={totalRowCount} kind="int" /> حزمة مطابقة</span>}
        />
        <KpiCard
          label="المستهلك"
          value={<Num value={totalConsumed} />}
          icon={<TrendingDown className="w-4 h-4" />}
          tone="slate"
          context="لم يُحسب بعد — الاستهلاك تكتبه المرحلة 7"
        />
        <KpiCard
          label="المتبقي"
          value={<Num value={totalRemaining} />}
          icon={<ClipboardList className="w-4 h-4" />}
          tone="emerald"
          context="ميزانية − مستهلك"
        />
        <KpiCard
          label="حزم تجاوزت الميزانية"
          value={<Num value={overBudgetCount} kind="int" />}
          icon={<AlertTriangle className="w-4 h-4" />}
          tone="slate"
          context="FR-BIL-9"
        />
      </div>

      {packagesQuery.isError && (
        <Callout
          className="shrink-0" tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />}
          title="تعذّر تحميل حزم العمل"
        >
          {packagesQuery.error.messageAr
            || packagesQuery.error.messageEn
            || 'فشل الطلب قبل أن يصل ردّ من الخادم. لا يمكن القول إنه لا توجد حزم — أعد المحاولة.'}
        </Callout>
      )}

      {!packagesQuery.isError && (
        <>
          <Card
            className="shrink-0"
            title="توزيع الميزانية حسب العميل" icon={<ClipboardList className="w-3.5 h-3.5" />}
            bodyClass="p-0"
            footer={<span className="text-[10px] text-slate-500">انقر على عميل لتصفية الجدول أدناه من الخادم</span>}
          >
            {summary.length === 0
              ? <EmptyState title="لا توجد بيانات ميزانية" hint={packagesQuery.isPending ? 'جارٍ التحميل…' : undefined} />
              : (
                <DataTable
                  cols={summaryCols} rows={summary} rowKey={(row) => row.clientId}
                  onRowClick={(row) => { setClientFilter(row.clientId); resetPage() }}
                  selectedKey={clientFilter === '' ? undefined : clientFilter}
                  dense
                />
              )}
          </Card>

          <Card
            title="حزم العمل وأوامر الشراء" icon={<PackageOpen className="w-3.5 h-3.5" />}
            refId="FR-BIL-9" bodyClass="p-0" className="shrink-0"
            footer={(
              <div className="flex items-center justify-between gap-3">
                <RowCount n={totalRowCount} label="حزمة" />
                <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
              </div>
            )}
          >
            {packages.length === 0
              ? (
                <EmptyState
                  title="لا توجد حزم مطابقة"
                  hint={packagesQuery.isPending ? 'جارٍ التحميل…' : 'جرّب تعديل البحث أو المرشّحات.'}
                />
              )
              : (
                <DataTable
                  cols={cols} rows={packages} totals={totals} totalRowCount={totalRowCount} footer
                  rowKey={(pkg) => pkg.id}
                  onRowClick={(pkg) => setDrawerId(pkg.id)} selectedKey={drawerId}
                />
              )}
          </Card>
        </>
      )}

      <Drawer
        open={!!drawerPkg}
        onClose={() => { setDrawerId(undefined); updatePackage.reset() }}
        title={drawerPkg ? drawerPkg.name : ''}
        icon={<PackageOpen className="w-4 h-4" />}
      >
        {drawerPkg && (
          <>
            {updatePackage.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ الحالة">
                {updatePackage.error.messageAr || updatePackage.error.messageEn}
              </Callout>
            )}
            {updatePackage.isSuccess && (
              <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />} title="حُفظت الحالة على الخادم">
                الحالة المعروضة أدناه هي ما ردّ به الخادم بعد الكتابة.
              </Callout>
            )}
            <div className="grid grid-cols-2 gap-3">
              <ReadOnly label="اسم الحزمة" value={drawerPkg.name} />
              <ReadOnly label="العميل" value={clientName(drawerPkg.client_id)} />
              <ReadOnly
                label="العقد التجاري"
                value={drawerPkg.commercial_contract_id
                  ? contracts.byId.get(drawerPkg.commercial_contract_id)
                    ? <span>{clientName(drawerPkg.client_id)} · عقد <Code>{contracts.byId.get(drawerPkg.commercial_contract_id)?.code}</Code></span>
                    : <span>—</span>
                  : <span className="text-slate-500">بدون عقد — تسوية تتجاوز كياناً واحداً</span>}
              />
              <ReadOnly
                label="أمر الشراء"
                refId="FR-BIL-9"
                value={drawerPkg.po_number ? <Code>{drawerPkg.po_number}</Code> : <span className="text-slate-500">بدون أمر شراء</span>}
              />
              <ReadOnly label="من تاريخ" value={<Code>{fmtDate(drawerPkg.valid_from)}</Code>} />
              <ReadOnly
                label="إلى تاريخ"
                value={drawerPkg.valid_to ? <Code>{fmtDate(drawerPkg.valid_to)}</Code> : <Badge tone="emerald" dot>مستمر</Badge>}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stat
                label="الميزانية"
                value={drawerPkg.budget ? <Num value={drawerPkg.budget} bold /> : <span className="text-slate-500">بلا سقف متفق عليه</span>}
              />
              <Stat label="المستهلك" value={<Num value={ZERO} tone="muted" bold />} />
            </div>
            <Callout tone="slate" title="الاستهلاك تكتبه المرحلة 7">
              لا يوجد اليوم عمود ولا حساب للاستهلاك مقابل الحزمة؛ الصفر أعلاه يعني «لم يُقَس» لا «صُرف لا شيء».
            </Callout>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                الحالة الحالية
                <Badge tone={STATUS_TONE[drawerPkg.status]} dot>{STATUS_LABEL_AR[drawerPkg.status]}</Badge>
              </span>
              <Button
                variant="primary" icon={<RefreshCcw className="w-3.5 h-3.5" />}
                disabled={updatePackage.isPending}
                onClick={() => cycleStatus(drawerPkg)}
              >
                تحديث الحالة
              </Button>
            </div>
          </>
        )}
      </Drawer>

      {/* ── creating a package (org.work_package.create — narrower than the route's own permission) ── */}
      <Modal
        data-testid={TESTIDS.a3.dialog}
        open={newOpen} onClose={() => setNewOpen(false)}
        title="حزمة عمل جديدة" icon={<Plus className="w-4 h-4" />} refId="FR-BIL-9"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.a3.submit}
              variant="primary" icon={<Plus className="w-3.5 h-3.5" />}
              onClick={submitNewPackage} disabled={createPackage.isPending}
            >
              حفظ الحزمة
            </Button>
          </>
        }
      >
        {createPackage.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء حزمة العمل">
            {createPackage.error.messageAr || createPackage.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="العميل" required error={wFieldErrors['client_id']}>
            <Select
              data-testid={TESTIDS.a3.client}
              value={wClientId}
              onChange={(e) => {
                setWClientId(e.target.value)
                // A contract belongs to exactly one client: the old pick is meaningless
                // under the new client and must not ride along into the payload.
                setWContractId('')
              }}
            >
              <option value="" disabled>اختر العميل</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name_ar} — {c.code}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="العقد التجاري"
            error={wFieldErrors['commercial_contract_id']}
            hint={wClientId === ''
              ? 'اختر العميل أولاً لعرض عقوده'
              : 'اختياري — تسوية تتجاوز كياناً واحداً لا تُعلَّق على عقد بعينه'}
          >
            <Select
              data-testid={TESTIDS.a3.contract}
              value={wContractId} onChange={(e) => setWContractId(e.target.value)}
              disabled={wClientId === ''}
            >
              <option value="">بدون عقد</option>
              {newContracts.map((c) => (
                // A renewed contract is a SECOND row under the same code (A-1's version
                // chain), so the code alone does not name one: the dates do.
                <option key={c.id} value={c.id}>
                  {c.code} — من {fmtDate(c.valid_from)}{c.valid_to ? ` إلى ${fmtDate(c.valid_to)}` : ' (مستمر)'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="اسم حزمة العمل" required error={wFieldErrors['name']}>
            <Input data-testid={TESTIDS.a3.name} value={wName} onChange={(e) => setWName(e.target.value)} />
          </Field>
          <Field label="رقم أمر الشراء" error={wFieldErrors['po_number']} hint="الرقم الذي أصدره العميل — يُترك فارغاً إن لم يُصدر">
            <Input data-testid={TESTIDS.a3.poNumber} numeric value={wPoNumber} onChange={(e) => setWPoNumber(e.target.value)} />
          </Field>
          <Field label="تاريخ البداية" required error={wFieldErrors['valid_from']}>
            <Input data-testid={TESTIDS.a3.validFrom} type="date" numeric value={wValidFrom} onChange={(e) => setWValidFrom(e.target.value)} />
          </Field>
          <Field label="تاريخ النهاية" error={wFieldErrors['valid_to']} hint="يُترك فارغاً للحزمة المستمرة">
            <Input data-testid={TESTIDS.a3.validTo} type="date" numeric value={wValidTo} onChange={(e) => setWValidTo(e.target.value)} />
          </Field>
          <Field label="سقف الميزانية" error={wFieldErrors['budget']} hint="بالدينار، حتى أربع منازل عشرية — يُترك فارغاً إن لم يُتفق على سقف">
            <Input data-testid={TESTIDS.a3.budget} numeric value={wBudget} onChange={(e) => setWBudget(e.target.value)} placeholder="85000" />
          </Field>
          <Field label="الحالة الابتدائية">
            <Select data-testid={TESTIDS.a3.status} value={wStatus} onChange={(e) => setWStatus(e.target.value as WorkPackageStatus)}>
              {WORK_PACKAGE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </Select>
          </Field>
        </div>
        <p className="text-[11px] text-slate-500">
          الاستهلاك ليس حقلاً هنا: تحسبه المرحلة 7 مقابل الحزمة، ولا يوجد عمود يُكتب فيه.
        </p>
      </Modal>
    </Page>
  )
}
