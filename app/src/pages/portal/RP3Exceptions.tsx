import { useRef, useState } from 'react'
import {
  FileWarning, ShieldAlert, ListChecks, CircleAlert, CheckCircle2, ClipboardList, Scale, Loader2,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { fmtDateTime } from '../../lib/format'
import { messageOf } from '../../lib/api-errors'
import { reasonDomainFilterLabel } from '../../lib/reason-domains'
import { useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import { useMe } from '../../api/auth'
import { useExceptionsLedger, type ExceptionsLedgerParams } from '../../api/audit'
import type { ScreenDef } from '../../nav/screens'

// ── RP-3 · the exceptions & overrides ledger (read-only) ────────────────────
// Spec §2.4/§5, A-10/A-11, W2-15/W2-17, W3-6. The server owns every figure: the
// reasoned share (MIG-UNEXPLAINED counts as unreasoned), the row counts, the
// subject/actor names and the chase list; the ledger sums nothing because
// `delta` mixes units across domains. The screen only filters and prints.

type LedgerRow = { _masked?: Record<string, true> } & Record<string, unknown>

const ALL = 'الكل'
const UNEXPLAINED = 'NONE'
const OPENING_PANEL = '/employee/opening-balances?panel=migrated-overrides'

const KIND_LABELS: Record<string, string> = { applied: 'تطبيق', reversal: 'عكس' }

function text(row: LedgerRow, key: string): string | null {
  const value = row[key]
  return typeof value === 'string' ? value : null
}

function maskedValue(row: LedgerRow, key: string): boolean {
  return row._masked?.[key] === true || text(row, key) === '•••'
}

/** PD-26: a masked value renders exactly as it arrived, never re-encoded. */
function Masked() {
  return <span className="num text-slate-400">•••</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [domain, setDomain] = useState<string>(ALL)
  const [reason, setReason] = useState<string>(ALL)
  const [actor, setActor] = useState<string>(ALL)
  const [site, setSite] = useState<string>(ALL)
  const [period, setPeriod] = useState<string>('')

  const reasonCodes = useReasonCodes()
  const sites = useSites()
  const me = useMe()
  const canOpenBalances = me.data?.permissions?.includes('payroll.opening_balance.manage') ?? false

  const filters: ExceptionsLedgerParams = {
    domain: domain === ALL ? undefined : domain,
    reason: reason !== ALL && reason !== UNEXPLAINED ? reason : undefined,
    actor: actor === ALL ? undefined : actor,
    site: site === ALL ? undefined : site,
    period: period || undefined,
    unexplained: reason === UNEXPLAINED ? true : undefined,
  }
  const ledger = useExceptionsLedger(filters)
  // Finding 4: the chase list is its own server query; its count is the server's.
  const chaseQuery = useExceptionsLedger({ ...filters, unexplained: true })

  const rows = (ledger.data?.rows ?? []) as LedgerRow[]
  const chaseRows = (chaseQuery.data?.rows ?? []) as LedgerRow[]
  const kpis = ledger.data?.kpis ?? {}
  const codes = reasonCodes.data?.rows ?? []
  const reasonById = new Map(codes.map((code) => [code.id, code]))
  const siteNames = new Map((sites.data?.rows ?? []).map((entry) => [entry.id, entry.name_ar]))
  // Finding W3-6: the actor options are the actors the server returned, not /users.
  // Accumulated across renders so picking one actor never collapses the list.
  const actorOptions = useRef(new Map<string, string>())
  for (const row of rows) {
    const id = text(row, 'actor_id')
    const name = text(row, 'actor_name')
    if (id && name) actorOptions.current.set(id, name)
  }
  const domains = Array.from(new Set(codes.map((code) => code.domain)))

  const reasonedPercent = kpis.reasoned_percent ?? '—'
  const reasonedCount = kpis.reasoned_count ?? '0'
  const unreasonedCount = kpis.unreasoned_count ?? '0'
  const totalCount = kpis.total_row_count ?? String(ledger.data?.total_row_count ?? 0)
  const unfilteredCount = ledger.data?.unfiltered_row_count ?? ledger.data?.total_row_count ?? 0
  const filtersActive = domain !== ALL || reason !== ALL || actor !== ALL || site !== ALL || period !== ''
  const loading = ledger.isPending || chaseQuery.isPending

  const reasonLabel = (row: LedgerRow): string | null => {
    const id = text(row, 'reason_code_id')
    return (id && reasonById.get(id)?.name_ar) || text(row, 'reason_code')
  }

  const ledgerCols: Col<LedgerRow>[] = [
    { key: 'kind', header: 'النوع', render: (row) => <Badge tone={text(row, 'kind') === 'reversal' ? 'amber' : 'blue'}>{KIND_LABELS[text(row, 'kind') ?? ''] ?? '—'}</Badge> },
    { key: 'subject', header: 'الموظف', render: (row) => text(row, 'person_name_ar') ?? '—' },
    { key: 'site', header: 'الموقع', render: (row) => { const id = text(row, 'site_id'); return (id && siteNames.get(id)) ?? '—' } },
    { key: 'computed', header: 'المحتسَبة', numeric: true, render: (row) => maskedValue(row, 'computed_value') ? <Masked /> : <Num value={text(row, 'computed_value') ?? '—'} /> },
    { key: 'applied', header: 'المطبَّقة', numeric: true, render: (row) => maskedValue(row, 'applied_value') ? <Masked /> : <Num value={text(row, 'applied_value') ?? '—'} /> },
    { key: 'delta', header: 'الفرق', numeric: true, render: (row) => maskedValue(row, 'delta') ? <Masked /> : <Num value={text(row, 'delta') ?? '—'} bold /> },
    { key: 'reason', header: 'السبب', align: 'center', render: (row) => { const label = reasonLabel(row); return label ? <Badge tone={text(row, 'reason_code') === 'MIG-UNEXPLAINED' ? 'red' : 'emerald'} dot>{label}</Badge> : <Badge tone="red" dot>بدون سبب</Badge> } },
    { key: 'actor', header: 'الفاعل', render: (row) => text(row, 'actor_name') ?? '—' },
    { key: 'at', header: 'التاريخ والوقت', numeric: true, render: (row) => { const at = text(row, 'at'); return at ? <span className="num">{fmtDateTime(at)}</span> : '—' } },
    { key: 'note', header: 'التفسير', render: (row) => text(row, 'note') ?? '—' },
  ]

  const chaseCols: Col<LedgerRow>[] = [
    { key: 'subject', header: 'الموظف', render: (row) => text(row, 'person_name_ar') ?? '—' },
    { key: 'delta', header: 'الفرق', numeric: true, render: (row) => maskedValue(row, 'delta') ? <Masked /> : <Num value={text(row, 'delta') ?? '—'} bold /> },
    { key: 'at', header: 'تاريخ القيد', numeric: true, render: (row) => { const at = text(row, 'at'); return at ? <span className="num">{fmtDateTime(at)}</span> : '—' } },
    { key: 'open', header: '', align: 'center', render: () => canOpenBalances
      ? <Link className="text-blue-600 underline underline-offset-2 text-[11px] font-semibold" to={OPENING_PANEL}>تجاوزات مرحّلة</Link>
      : <span className="text-slate-500 text-[11px]">تجاوز مرحّل بلا تفسير</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileWarning className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="السبب"><ControlSelect data-testid="rp3-filter-reason" aria-label="السبب" value={reason} onChange={(e) => setReason(e.target.value)}><option value={ALL}>كل الأسباب</option><option value={UNEXPLAINED}>بدون تفسير فقط</option>{codes.map((code) => <option key={code.id} value={code.id}>{code.name_ar}</option>)}</ControlSelect></Control>
          <Control label="النطاق"><ControlSelect data-testid="rp3-filter-domain" aria-label="النطاق" value={domain} onChange={(e) => setDomain(e.target.value)}><option value={ALL}>كل النطاقات</option>{domains.map((value) => <option key={value} value={value}>{reasonDomainFilterLabel(value)}</option>)}</ControlSelect></Control>
          <Control label="الفاعل"><ControlSelect data-testid="rp3-filter-actor" aria-label="الفاعل" value={actor} onChange={(e) => setActor(e.target.value)}><option value={ALL}>الكل</option>{[...actorOptions.current].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</ControlSelect></Control>
          <Control label="الموقع"><ControlSelect data-testid="rp3-filter-site" aria-label="الموقع" value={site} onChange={(e) => setSite(e.target.value)}><option value={ALL}>كل المواقع</option>{(sites.data?.rows ?? []).map((entry) => <option key={entry.id} value={entry.id}>{entry.name_ar}</option>)}</ControlSelect></Control>
          <Control label="الفترة"><input data-testid="rp3-filter-period" aria-label="الفترة" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="text-xs bg-transparent border-0 p-0 num" /></Control>
        </>
      }
    >
      {ledger.isError ? (
        <Callout tone="red" icon={<CircleAlert className="w-3.5 h-3.5" />} title="تعذّر تحميل سجل الاستثناءات">
          {messageOf(ledger.error)}
        </Callout>
      ) : loading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-xs">جارٍ تحميل السجل…</span>
        </div>
      ) : (
        <>
          <Card className="shrink-0" title="المقياس الرئيسي — لا انحراف صامت" icon={<ShieldAlert className="w-3.5 h-3.5" />}
            actions={filtersActive ? <Badge tone="amber" dot>نطاق مُرشَّح</Badge> : <Badge tone="slate">كامل السجل — بلا مرشّحات</Badge>}
          >
            <div className="grid grid-cols-4 gap-2">
              <KpiCard
                label="الاستثناءات التي تحمل سبباً موثَّقاً" value={<span><span className="num">{reasonedPercent}</span><span className="text-sm text-slate-400">٪</span></span>} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald"
                context={<span><span className="num font-bold">{reasonedCount}</span> من <span className="num font-bold">{totalCount}</span> صف</span>}
              />
              <KpiCard label="إجمالي الاستثناءات المطابقة" value={<span className="num">{totalCount}</span>} icon={<ListChecks className="w-4 h-4" />} tone="slate" context="التسويات والسلف والضمان والتجاوزات المرحّلة" />
              <KpiCard label="بلا تفسير — تحتاج ملاحقة" value={<span className="num font-bold text-red-500">{unreasonedCount}</span>} icon={<CircleAlert className="w-4 h-4" />} tone="red" context={<span>قائمة الملاحقة: <span className="num font-bold">{chaseQuery.data?.total_row_count ?? 0}</span> صف</span>} />
              <KpiCard label="إجمالي السجل قبل الفلاتر" value={<Num value={unfilteredCount} kind="int" />} icon={<ClipboardList className="w-4 h-4" />} tone="blue" context={<RowCount n={ledger.data?.total_row_count ?? 0} label="صف بعد الفلاتر" />} />
            </div>
          </Card>

          <Callout className="shrink-0" tone="red" icon={<Scale className="w-3.5 h-3.5" />} title="السياق">
            هذا السجل يحل محل نحو مئتي خلية كانت تُكتب يدوياً في ملفات الرواتب بلا فاعل ولا سبب ولا تاريخ. كل صف انحراف عن القيمة المحتسَبة آلياً — القيمة المطبَّقة والفرق مرئيان دائماً، وأي صف بلا تفسير موثَّق يظهر في قائمة الملاحقة حتى يُوثَّق. التصحيح لا يجري هنا: يُبطَل التجاوز ويُعاد تطبيقه بسبب حقيقي، فيكتب السجل قيدين جديدين ولا يعدّل شيئاً.
          </Callout>

          <Card className="shrink-0" title="قائمة الملاحقة — استثناءات بلا تفسير" icon={<CircleAlert className="w-3.5 h-3.5" />}
            bodyClass="p-0" footer={<RowCount data-testid="rp3-chase-count" n={chaseQuery.data?.total_row_count ?? 0} label="صف بلا تفسير" />}
          >
            <div className="max-h-56 overflow-y-auto">
              {chaseQuery.isError
                ? <Callout tone="red" title="تعذّر تحميل قائمة الملاحقة">{messageOf(chaseQuery.error)}</Callout>
                : chaseRows.length === 0
                  ? <EmptyState icon={<CheckCircle2 className="w-5 h-5" />} title="لا يوجد صف بلا تفسير ضمن هذا النطاق" hint="امسح الفلاتر لرؤية كامل السجل" />
                  : <DataTable cols={chaseCols} rows={chaseRows} rowKey={(row) => String(row.id ?? '')} rowTestId="rp3-chase-row" footer countLabel="صف بلا تفسير" />}
            </div>
          </Card>

          <Card title="السجل الكامل — للقراءة فقط" icon={<ListChecks className="w-3.5 h-3.5" />} className="flex-1 min-h-[280px] flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden" footer={<RowCount n={ledger.data?.total_row_count ?? 0} label="صف مطابق للفلاتر" />}>
            <div className="h-full overflow-y-auto">
              <DataTable cols={ledgerCols} rows={rows} rowKey={(row) => String(row.id ?? '')} rowTestId="rp3-ledger-row" footer countLabel="صف" empty="لا توجد استثناءات ضمن هذا النطاق" />
            </div>
          </Card>
        </>
      )}
    </Page>
  )
}
