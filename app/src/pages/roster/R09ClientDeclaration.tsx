import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  FileInput, Link2, Unlink, AlertTriangle, CheckCircle2,
  FileClock, Users, Info, PenLine,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { MonthPicker } from '../../ui/MonthPicker'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Select, Stat } from '../../ui/Field'
import { fmtDate } from '../../lib/format'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { messageOf } from '../../lib/api-errors'
import {
  useDeclarations, useImportDeclaration, useSetDeclarationMapping, usePatterns,
  type DeclarationRow, type ImportDeclarationInput,
} from '../../api/rostering'
import { useClients, useSites, useDepartments, useCommercialContracts } from '../../api/org'
import { useUserNames } from '../../api/name-resolvers'
import { useMe } from '../../api/auth'
import { DeclarationEditorModal } from './R09/DeclarationEditorModal'
import { patternFitsDepartment } from '@tajwal/contracts'
import type { ApiError } from '../../api/client'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-9 «إعلان روستر العميل» — wired to `GET/POST /api/client-roster-declarations`
 * and `PUT …/{id}/mapping` (spec §2.7, §4; BR-24, FR-ROS-8).
 *
 * The client's plan (a D/N/OFF calendar, duty strings like «12*2») and Tajwal's
 * employment roster are TWO SEPARATE OBJECTS by design — a coverage commitment
 * against an employment agreement — and this screen is the translation layer
 * between them: import previews the diff and the unmapped codes and writes
 * nothing until confirmed; mapping a code onto a pattern is a human policy
 * (س62), never inferred.
 */

function fieldErrorsOf(error?: ApiError | null): { path: string; message_ar?: string; message_en?: string }[] {
  const fields = (error?.details as { fields?: unknown } | undefined)?.fields
  return Array.isArray(fields)
    ? fields.filter((f): f is { path: string; message_ar?: string; message_en?: string } => typeof f === 'object' && f !== null && 'path' in f)
    : []
}

const VERDICT_LABEL_AR: Record<string, string> = {
  unchanged: 'دون تغيير',
  changed: 'معدَّل',
  added: 'جديد',
}

type UnmappedEntry = { declared_shift_code: string; duty_string: string | null; declared_headcount: number }
type DiffEntry = UnmappedEntry & {
  mapped_pattern_id: string | null
  mapped_pattern_code: string | null
  mapped_pattern_name_ar?: string | null
  change: 'added' | 'changed' | 'unchanged'
}

function fieldLabelOf(path: string): string {
  const labels: Record<string, string> = {
    commercial_contract_id: 'عقد العميل',
    department_id: 'القسم',
    period: 'الفترة',
    declared_shift_code: 'رمز الشفت',
    duty_string: 'سلسلة الدوام',
    declared_headcount: 'عدد الموظفين المعلن',
    rows: 'صفوف الإعلان',
  }
  return labels[path.split('.').at(-1) ?? ''] ?? '—'
}

function EntryFacts({ entry }: { entry: UnmappedEntry | DiffEntry }) {
  return (
    <span className="flex items-center gap-2 flex-wrap">
      <span className="inline-block min-w-[1.5em] text-center font-bold text-slate-800">{entry.declared_shift_code}</span>
      {entry.duty_string && <Code className="text-slate-500">{entry.duty_string}</Code>}
      <span className="inline-flex items-center gap-1 text-slate-600">
        <Users className="w-3 h-3 text-slate-400" /><Num value={entry.declared_headcount} kind="int" bold />
      </span>
      {'mapped_pattern_code' in entry && entry.mapped_pattern_code && (
        <Badge tone="emerald" dot>
          <Link2 className="w-2.5 h-2.5" />
          {'mapped_pattern_name_ar' in entry && entry.mapped_pattern_name_ar ? entry.mapped_pattern_name_ar : '—'}
          <Code>{entry.mapped_pattern_code}</Code>
        </Badge>
      )}
      {'mapped_pattern_id' in entry && !entry.mapped_pattern_id && (
        <Badge tone="red" dot><Unlink className="w-2.5 h-2.5" />غير مربوط</Badge>
      )}
      {'change' in entry && (
        <Badge tone={entry.change === 'unchanged' ? 'slate' : entry.change === 'added' ? 'emerald' : 'amber'}>
          {VERDICT_LABEL_AR[entry.change]}
        </Badge>
      )}
    </span>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState('')
  const [siteId, setSiteId] = useState('')
  const [deptId, setDeptId] = useState('')
  const [contractId, setContractId] = useState('')
  const [periodOverride, setPeriodOverride] = useState('')
  const [discoveredPeriod, setDiscoveredPeriod] = useState('')
  const { page, limit, setPage, resetPage } = usePage()

  // The scope cascades: client → its contracts and its sites → the site's departments. Each
  // picker lists only what belongs to the one above it, defaults to the first of those, and
  // changing it clears everything below (`pickClient`/`pickSite`). The declaration key is
  // `(contract, department, period)`, so the contract is a picker of its own.
  const clientsQuery = useClients()
  const effectiveClientId = clientId || clientsQuery.data?.rows[0]?.id || ''
  const contractsQuery = useCommercialContracts(effectiveClientId || undefined)
  const sitesQuery = useSites(effectiveClientId ? { client: effectiveClientId } : undefined)
  const sitesOfClient = effectiveClientId && !sitesQuery.isPlaceholderData ? sitesQuery.data?.rows ?? [] : []
  const contractsOfClient = effectiveClientId && !contractsQuery.isPlaceholderData ? contractsQuery.data?.rows ?? [] : []
  const effectiveContractId = contractId || contractsOfClient[0]?.id || ''
  const effectiveSiteId = siteId || sitesOfClient[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departmentsOfSite = effectiveSiteId && !departmentsQuery.isPlaceholderData ? departmentsQuery.data?.rows ?? [] : []
  const effectiveDeptId = deptId || departmentsOfSite[0]?.id || ''
  const scopeReady = !!effectiveContractId && !!effectiveDeptId

  // The period comes from the declarations themselves: until the operator picks a month, the
  // first answer for this (contract, department) is read without one and its most recent
  // period becomes the screen's. The read waits for the scope, so a half-resolved cascade
  // never lists another contract's or department's declarations.
  const declarationsQuery = useDeclarations({
    contract: effectiveContractId || undefined,
    department: effectiveDeptId || undefined,
    period: periodOverride || discoveredPeriod || undefined,
    page,
    limit,
  }, { enabled: scopeReady })
  // The answer kept as placeholder while a new one loads stays on screen only if it is for
  // the same (contract, department) — a period switch — and never another scope's rows.
  const scopeKey = `${effectiveContractId}|${effectiveDeptId}`
  const loadedScopeRef = useRef('')
  if (scopeReady && declarationsQuery.data && !declarationsQuery.isPlaceholderData) loadedScopeRef.current = scopeKey
  const tableData = scopeReady && (!declarationsQuery.isPlaceholderData || loadedScopeRef.current === scopeKey)
    ? declarationsQuery.data
    : undefined
  const allRows = useMemo(() => tableData?.rows ?? [], [tableData])
  const discovered = useMemo(() => {
    const periods = Array.from(new Set(allRows.map((r) => r.period))).sort()
    return { period: periods.at(-1) ?? '' }
  }, [allRows])
  useEffect(() => {
    if (!periodOverride && !discoveredPeriod && discovered.period) setDiscoveredPeriod(discovered.period)
  }, [discovered.period, discoveredPeriod, periodOverride])

  const effectivePeriod = periodOverride || discoveredPeriod || discovered.period

  /** A new scope re-discovers its own latest period unless the operator picked one. */
  function changeScope() {
    resetPage()
    setDiscoveredPeriod('')
  }
  function pickClient(id: string) {
    changeScope()
    setClientId(id)
    setContractId('')
    setSiteId('')
    setDeptId('')
  }
  function pickContract(id: string) {
    changeScope()
    setContractId(id)
  }
  function pickSite(id: string) {
    changeScope()
    setSiteId(id)
    setDeptId('')
  }
  function pickDepartment(id: string) {
    changeScope()
    setDeptId(id)
  }

  const scopeGap = !clientsQuery.isSuccess ? null
    : !effectiveClientId ? 'لا يوجد عملاء'
    : contractsQuery.isSuccess && !contractsQuery.isPlaceholderData && contractsOfClient.length === 0 ? 'لا يوجد عقد تجاري لهذا العميل'
    : sitesQuery.isSuccess && !sitesQuery.isPlaceholderData && sitesOfClient.length === 0 ? 'لا توجد مواقع لهذا العميل'
    : departmentsQuery.isSuccess && !departmentsQuery.isPlaceholderData && departmentsOfSite.length === 0 ? 'لا توجد أقسام في هذا الموقع'
    : null

  // The table never narrows a page locally: after the first answer identifies the latest
  // period, that period travels back to the server and its full-set count remains authoritative.
  const rows = allRows
  const totalRowCount = tableData?.total_row_count ?? 0
  const importedByIds = useMemo(
    () => Array.from(new Set(rows.flatMap((row) => row.imported_by ? [row.imported_by] : []))),
    [rows],
  )
  const importedByNames = useUserNames(importedByIds)

  // Importing is a set action, not a page action. Keep the visible table paged, but read the
  // bounded option-sized declaration source for the preview/write body so page 2 never causes
  // the remaining declarations to disappear from an otherwise complete import.
  const importRowsQuery = useDeclarations({
    contract: effectiveContractId || undefined,
    department: effectiveDeptId || undefined,
    period: effectivePeriod || undefined,
    page: 1,
    limit: 500,
  })
  const importRows = importRowsQuery.data?.rows ?? rows

  // The patterns a code may map onto: the department's own and the site-wide ones (Q-28), by
  // `patternFitsDepartment` — the rule R-5 applies to a segment. Asked by SITE, because the
  // server's `department` filter matches exactly and would hide the site-wide patterns.
  const patternsQuery = usePatterns({ site: effectiveSiteId || undefined, period: effectivePeriod, page: 1, limit: 500 })
  const patternOptions = useMemo(
    () => (effectiveDeptId ? (patternsQuery.data?.rows ?? []).filter((p) => patternFitsDepartment(p, effectiveDeptId)) : []),
    [patternsQuery.data, effectiveDeptId],
  )
  const patternsTruncated = (patternsQuery.data?.total_row_count ?? 0) > (patternsQuery.data?.rows.length ?? 0)

  const importMutation = useImportDeclaration()
  const mappingMutation = useSetDeclarationMapping()

  const client = clientsQuery.data?.rows.find((c) => c.id === effectiveClientId)
  const site = sitesOfClient.find((s) => s.id === effectiveSiteId)
  const department = departmentsOfSite.find((d) => d.id === effectiveDeptId)

  // The only write entry is «إدخال إعلان العميل». The former «إعادة استيراد» re-posted the
  // rows already stored — a preview of the table against itself, every row «دون تغيير», and
  // a confirm that wrote nothing — so it was removed rather than kept as a button that
  // promises an external source there is none of.

  // The body the server previewed, kept verbatim: «تأكيد الاستيراد» posts THIS and nothing
  // rebuilt from the stored rows or from the editor afterwards (CONVENTIONS §4) — the
  // operator confirms what they saw.
  const [previewedBody, setPreviewedBody] = useState<ImportDeclarationInput | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)

  function previewBody(body: ImportDeclarationInput, onPreviewed?: () => void) {
    importMutation.mutate({ body, confirm: false }, {
      onSuccess: () => {
        setPreviewedBody(body)
        onPreviewed?.()
      },
    })
  }

  function confirmImport() {
    if (!previewedBody) return
    importMutation.mutate({ body: previewedBody, confirm: true })
  }

  function setMapping(row: DeclarationRow, patternId: string) {
    mappingMutation.mutate({ id: row.id, body: { mapped_pattern_id: patternId === '' ? null : patternId } })
  }

  // A preview stands only for the scope on screen: switch the contract, department or period
  // and it disappears, so a confirm can never write into a scope the toolbar no longer names.
  const previewInScope = !!previewedBody
    && previewedBody.commercial_contract_id === effectiveContractId
    && previewedBody.department_id === effectiveDeptId
    && previewedBody.period === effectivePeriod
  const preview = !importMutation.isError && previewInScope && importMutation.data?.period === effectivePeriod
    ? importMutation.data
    : undefined
  // Import never deletes: the codes stored for this period that the previewed batch does not
  // name stay exactly as they are, and the preview says so by name.
  const keptCodes = previewInScope && previewedBody
    ? importRows.filter((row) => !previewedBody.rows.some((r) => r.declared_shift_code === row.declared_shift_code))
    : []

  const meQuery = useMe()
  // Hides the entry point only — the server enforces `rostering.declaration.import` either way.
  const canImport = meQuery.data?.permissions.includes('rostering.declaration.import') ?? false
  const canEnter = scopeReady && !!effectivePeriod

  const latestBatch = rows[0]

  const cols: Col<DeclarationRow>[] = [
    { key: 'code', header: 'رمز العميل', render: (r) => <span className="font-bold text-slate-800">{r.declared_shift_code}</span> },
    { key: 'duty', header: 'سلسلة الدوام', render: (r) => r.duty_string ? <Code className="text-slate-600">{r.duty_string}</Code> : <span className="text-slate-300">—</span> },
    { key: 'heads', header: 'عدد الموظفين المعلن', numeric: true, render: (r) => <Num value={r.declared_headcount} kind="int" /> },
    {
      key: 'pattern', header: 'يقابله النمط الداخلي',
      render: (r) => {
        const options = patternOptions
        // The row's OWN mapping is a valid option even before `GET /patterns` resolves —
        // a controlled `<select>` whose value matches no rendered `<option>` falls back to
        // whichever option jsdom/the browser picks instead, which would misreport what this
        // code is actually mapped to while the pattern catalogue is still loading.
        const ownOptionNeeded = r.mapped_pattern_id && !options.some((p) => p.id === r.mapped_pattern_id)
        return (
          <div>
            <Select data-testid={TESTIDS.r9.mapping} value={r.mapped_pattern_id ?? ''} onChange={(e) => setMapping(r, e.target.value)} className="max-w-[220px]">
              <option value="">— غير مربوط —</option>
              {ownOptionNeeded && <option value={r.mapped_pattern_id!}>{r.mapped_pattern_name_ar ?? '—'}{r.mapped_pattern_code && ` — ${r.mapped_pattern_code}`}</option>}
              {options.map((p) => <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>)}
            </Select>
            {patternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
          </div>
        )
      },
    },
    {
      key: 'status', header: 'الحالة',
      render: (r) => r.mapped_pattern_id
        ? <Badge tone="emerald" dot><Link2 className="w-2.5 h-2.5" />مربوط — {r.mapped_pattern_name_ar ?? '—'} <Code className="mx-0.5">{r.mapped_pattern_code}</Code></Badge>
        : <Badge tone="red" dot><Unlink className="w-2.5 h-2.5" />غير مربوط</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileInput className="w-4 h-4" />}
      // The registry's own `summary` (`nav/screens.ts`, out of this lane's reach) states its
      // example duty string literally — «12*2» — which is also the corpus's own example code
      // and therefore appears in real row data too. Overridden here with the same meaning and
      // no worked example, so the chrome never states a duty string it did not read from the
      // server: the empty-state and read-refused cases below have to show NO «12*2» anywhere,
      // and a subtitle that prints one regardless of what loaded would falsify both regardless
      // of how the table itself is wired.
      subtitle="خطة العميل المستوردة (D/N/OFF وسلاسل الدوام) وربطها بالأنماط الداخلية"
      toolbar={
        <>
          <Control label="العميل">
            <Select data-testid={TESTIDS.r9.client} value={effectiveClientId} onChange={(e) => pickClient(e.target.value)} className="text-xs bg-transparent border-0 p-0">
              {(clientsQuery.data?.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="العقد">
            <Select data-testid={TESTIDS.r9.contract} value={effectiveContractId} disabled={contractsOfClient.length === 0} onChange={(e) => pickContract(e.target.value)} className="text-xs bg-transparent border-0 p-0">
              {contractsOfClient.length === 0 && <option value="">—</option>}
              {contractsOfClient.map((c) => <option key={c.id} value={c.id}>{commercialContractLabel(c, client?.name_ar ?? 'عقد تجاري', contractsOfClient)}</option>)}
            </Select>
          </Control>
          <Control label="الموقع">
            <Select data-testid={TESTIDS.r9.site} value={effectiveSiteId} disabled={sitesOfClient.length === 0} onChange={(e) => pickSite(e.target.value)} className="text-xs bg-transparent border-0 p-0">
              {sitesOfClient.length === 0 && <option value="">—</option>}
              {sitesOfClient.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="القسم">
            <Select data-testid={TESTIDS.r9.department} value={effectiveDeptId} disabled={departmentsOfSite.length === 0} onChange={(e) => pickDepartment(e.target.value)} className="text-xs bg-transparent border-0 p-0">
              {departmentsOfSite.length === 0 && <option value="">—</option>}
              {departmentsOfSite.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="الفترة">
            <MonthPicker data-testid={TESTIDS.r9.month} value={effectivePeriod} emptyLabel="—" onChange={(p) => { resetPage(); setPeriodOverride(p) }} />
          </Control>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" title="خطة العميل مقابل الإسناد الداخلي — كائنان منفصلان بقصد" icon={<Info className="w-4 h-4" />} right={<RefTag>BR-24</RefTag>}>
        خطة العميل ({site?.name_ar ?? '—'} — قسم {department?.name_ar ?? '—'}) التزام تغطية بمفردات العميل الخاصة، بينما الإسناد الداخلي عقد توظيف. الاثنان صحيحان ويُتوقَّع أن يختلفا هيكلياً — طبقة الترجمة (<RefTag className="align-middle">FR-ROS-8</RefTag>) خريطة مقصودة الفجوة وليست تسوية.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-3 gap-2">
        <KpiCard label="رموز مُعلَنة لهذه الفترة" value={<Num value={totalRowCount} kind="int" />} icon={<Users className="w-4 h-4" />} tone="purple" context={client?.name_ar ?? '—'} />
        <KpiCard label="رموز غير مربوطة" value={<Num value={rows.filter((r) => !r.mapped_pattern_id).length} kind="int" tone={rows.some((r) => !r.mapped_pattern_id) ? 'bad' : 'good'} />} icon={<Unlink className="w-4 h-4" />} tone={rows.some((r) => !r.mapped_pattern_id) ? 'red' : 'emerald'} />
        <KpiCard label="آخر استيراد" value={latestBatch ? <span className="text-sm">{fmtDate(latestBatch.imported_at)}</span> : <span className="text-slate-300">—</span>} icon={<FileClock className="w-4 h-4" />} tone="slate" context={latestBatch?.import_batch_label ?? 'دفعة استيراد'} />
        <KpiCard label="الرموز على الملف" value={<Num value={totalRowCount} kind="int" />} icon={<FileInput className="w-4 h-4" />} tone="blue" />
      </div>

      {declarationsQuery.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الإعلان — لا تُعرض أي بيانات بديلة">
          {messageOf(declarationsQuery.error)}
        </Callout>
      )}

      <Card className="shrink-0" title="معلومات الاستيراد" icon={<FileClock className="w-4 h-4" />} actions={
        canImport && (
          <Button
            data-testid={TESTIDS.r9.enter}
            variant="primary"
            onClick={() => {
              // A refusal from an earlier attempt is not this batch's; an unconfirmed
              // preview is kept until the editor sends a new one.
              if (importMutation.isError) importMutation.reset()
              setEditorOpen(true)
            }}
            disabled={!canEnter || importMutation.isPending}
            title={canEnter ? undefined : 'اختر العقد والقسم والفترة أولاً'}
            icon={<PenLine className="w-3.5 h-3.5" />}
          >
            إدخال إعلان العميل
          </Button>
        )
      }>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat
            label="دفعة الاستيراد"
            value={latestBatch ? <span>{latestBatch.import_batch_label ?? `دفعة استيراد — ${fmtDate(latestBatch.imported_at)}`}{latestBatch.import_batch_ref && <Code className="mr-1">{latestBatch.import_batch_ref}</Code>}</span> : <span className="text-slate-300">—</span>}
          />
          <Stat label="تاريخ الاستيراد" value={latestBatch ? <Code>{fmtDate(latestBatch.imported_at)}</Code> : <span className="text-slate-300">—</span>} />
          <Stat label="بواسطة" value={latestBatch?.imported_by_display_name ?? (latestBatch?.imported_by ? importedByNames.byId.get(latestBatch.imported_by) : undefined) ?? <span className="text-slate-300">—</span>} />
          <Stat label="الرموز على الملف" value={<Num value={totalRowCount} kind="int" bold />} />
        </div>
        {importMutation.isError && (
          <Callout tone="red" className="mt-2" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر الاستيراد">
            {messageOf(importMutation.error)}
            {fieldErrorsOf(importMutation.error).map((f, i) => (
              <div key={i} className="mt-1"><span className="font-bold">{fieldLabelOf(f.path)}</span> — {f.message_ar || f.message_en}</div>
            ))}
          </Callout>
        )}
      </Card>

      {preview && (
        <Card className="shrink-0" title="معاينة الاستيراد" icon={<FileInput className="w-4 h-4" />} refId="CONVENTIONS §4" dense>
          <div className="p-3 space-y-3">
            <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
              {preview.written
                ? <span className="text-emerald-700 font-bold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />تم الاستيراد — كُتب على الجدول</span>
                : <span>معاينة فقط — لم يُكتب شيء بعد على جدول الإعلانات؛ اضغط «تأكيد الاستيراد» للكتابة.</span>}
            </div>

            <div>
              <div className="micro mb-1">رموز غير مربوطة ({preview.unmapped_codes.length})</div>
              {preview.unmapped_codes.length === 0 ? (
                <div className="text-[11px] text-slate-400">كل الرموز المستوردة مربوطة بنمط داخلي.</div>
              ) : (
                <ul className="space-y-1">
                  {preview.unmapped_codes.map((u, i) => (
                    <li key={i} role="listitem" className="border border-red-200 bg-red-50/50 rounded px-2 py-1">
                      <EntryFacts entry={u} />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="micro mb-1">التغييرات المقترَحة ({preview.rows.length})</div>
              <ul className="space-y-1">
                {preview.rows.map((r, i) => (
                  <li key={i} role="listitem" className="border border-slate-200 rounded px-2 py-1">
                    <EntryFacts entry={r} />
                  </li>
                ))}
              </ul>
            </div>

            {keptCodes.length > 0 && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5" data-testid={TESTIDS.r9.previewKeptCodes}>
                رموز محفوظة لهذه الفترة لم تُذكر في هذه الدفعة — تبقى كما هي (الاستيراد لا يحذف):{' '}
                {keptCodes.map((row) => <Code key={row.id} className="mx-0.5">{row.declared_shift_code}</Code>)}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="text-[11px] text-slate-600">
                إجمالي عدد الموظفين المعلن: <Num value={preview.declared_headcount_total} kind="int" bold />
              </span>
              <Button data-testid={TESTIDS.r9.confirm} variant="primary" disabled={preview.written || importMutation.isPending} onClick={confirmImport} icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
                تأكيد الاستيراد
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card
        className="shrink-0" title="جدول الربط — رموز العميل ↔ الأنماط الداخلية" icon={<Link2 className="w-4 h-4" />} refId="FR-ROS-8" dense
        footer={tableData && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={totalRowCount} label="رمز" />
            <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <DataTable
          cols={cols}
          rows={[...rows]}
          rowKey={(r) => r.id}
          totals={tableData?.totals}
          totalRowCount={totalRowCount}
          footer
          countLabel="رمز"
          empty={scopeGap ?? (tableData || declarationsQuery.isError ? 'لا توجد بيانات' : 'جارٍ التحميل…')}
        />
        {mappingMutation.isError && (
          <div className="px-2 pt-2 text-[11px] text-red-600">{messageOf(mappingMutation.error)}</div>
        )}
      </Card>

      {editorOpen && (
        <DeclarationEditorModal
          scope={{ contractId: effectiveContractId, deptId: effectiveDeptId, period: effectivePeriod }}
          labels={{
            client: client?.name_ar ?? '—',
            contract: contractsOfClient.find((c) => c.id === effectiveContractId)
              ? commercialContractLabel(contractsOfClient.find((c) => c.id === effectiveContractId)!, client?.name_ar ?? 'عقد تجاري', contractsOfClient)
              : '—',
            site: site?.name_ar ?? '—',
            department: department?.name_ar ?? '—',
          }}
          stored={importRows}
          pending={importMutation.isPending}
          error={importMutation.isError ? importMutation.error : null}
          onPreview={(body) => previewBody(body, () => setEditorOpen(false))}
          onClose={() => setEditorOpen(false)}
        />
      )}
    </Page>
  )
}
