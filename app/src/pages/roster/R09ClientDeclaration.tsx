import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FileInput, RefreshCw, Link2, Unlink, AlertTriangle, CheckCircle2,
  FileClock, Users, Info,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Select, Stat } from '../../ui/Field'
import { fmtDate } from '../../lib/format'
import { messageOf } from '../../lib/api-errors'
import { cn } from '../../lib/utils'
import {
  useDeclarations, useImportDeclaration, useSetDeclarationMapping, usePatterns,
  type DeclarationRow, type ImportDeclarationInput,
} from '../../api/rostering'
import { useClients, useSites, useDepartments, useCommercialContracts } from '../../api/org'
import { useUserNames } from '../../api/name-resolvers'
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
    declared_headcount: 'الرؤوس المعلنة',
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

  const clientsQuery = useClients()
  const sitesQuery = useSites()
  const contractsQuery = useCommercialContracts(clientId || clientsQuery.data?.rows[0]?.id || undefined)
  const departmentsQuery = useDepartments(siteId || sitesQuery.data?.rows[0]?.id || undefined)

  // The period — and, until the operator says otherwise, the whole scope — comes from the
  // declarations themselves rather than a multi-hop cascade off the client/site pickers: the
  // query below carries ONLY what the operator has explicitly chosen (all three start unset),
  // so its key never re-keys itself as the org-hierarchy pickers resolve their own defaults
  // later and asynchronously. A `DeclarationRow` already carries its own
  // `commercial_contract_id`/`department_id`/`period`, so the most recent period on file (and
  // the scope that period belongs to) is read off THIS SAME answer rather than a second one.
  const declarationsQuery = useDeclarations({
    contract: contractId || undefined,
    department: deptId || undefined,
    period: periodOverride || discoveredPeriod || undefined,
    page,
    limit,
  })
  const allRows = declarationsQuery.data?.rows ?? []
  const discovered = useMemo(() => {
    const periods = Array.from(new Set(allRows.map((r) => r.period))).sort()
    const period = periods.at(-1) ?? ''
    const latest = allRows.find((r) => r.period === period)
    return { period, contractId: latest?.commercial_contract_id ?? '', deptId: latest?.department_id ?? '' }
  }, [allRows])
  useEffect(() => {
    if (!periodOverride && !discoveredPeriod && discovered.period) setDiscoveredPeriod(discovered.period)
  }, [discovered.period, discoveredPeriod, periodOverride])

  const effectivePeriod = periodOverride || discoveredPeriod || discovered.period
  const effectiveContractId = contractId || discovered.contractId || contractsQuery.data?.rows[0]?.id || ''
  const effectiveDeptId = deptId || discovered.deptId || departmentsQuery.data?.rows[0]?.id || ''
  const effectiveClientId = clientId || clientsQuery.data?.rows[0]?.id || ''
  const effectiveSiteId = siteId || sitesQuery.data?.rows[0]?.id || ''

  // The table never narrows a page locally: after the first answer identifies the latest
  // period, that period travels back to the server and its full-set count remains authoritative.
  const rows = allRows
  const totalRowCount = declarationsQuery.data?.total_row_count ?? 0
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

  const patternsQuery = usePatterns({ department: effectiveDeptId || undefined, period: effectivePeriod, page: 1, limit: 500 })
  const patternsTruncated = (patternsQuery.data?.total_row_count ?? 0) > (patternsQuery.data?.rows.length ?? 0)

  const importMutation = useImportDeclaration()
  const mappingMutation = useSetDeclarationMapping()

  const client = clientsQuery.data?.rows.find((c) => c.id === effectiveClientId)
  const site = sitesQuery.data?.rows.find((s) => s.id === effectiveSiteId)
  const department = departmentsQuery.data?.rows.find((d) => d.id === effectiveDeptId)

  // A click can land in the brief window before the scope this screen discovers off its own
  // reads (§ above) has resolved — a REAL condition on a slow connection, not just a test
  // artefact. Rather than silently dropping it (a disabled control with no explanation is
  // worse than a short wait), the two actions below read the scope through a ref that is
  // kept current every render and, if it is not there yet, wait briefly rather than no-op.
  const liveRef = useRef({ contractId: '', deptId: '', period: '', rows: [] as DeclarationRow[] })
  liveRef.current = { contractId: effectiveContractId, deptId: effectiveDeptId, period: effectivePeriod, rows: importRows }

  async function untilScopeReady(timeoutMs = 4000): Promise<boolean> {
    const start = Date.now()
    while (!liveRef.current.contractId || !liveRef.current.deptId || !liveRef.current.period) {
      if (Date.now() - start > timeoutMs) return false
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return true
  }

  function importBodyOf(current: typeof liveRef.current): ImportDeclarationInput {
    return {
      commercial_contract_id: current.contractId,
      department_id: current.deptId,
      period: current.period,
      rows: current.rows.map((r) => ({
        declared_shift_code: r.declared_shift_code,
        duty_string: r.duty_string,
        declared_headcount: r.declared_headcount,
        raw_source: {},
      })),
      import_batch_ref: null,
    }
  }

  async function startImport() {
    if (!(await untilScopeReady())) return
    if (liveRef.current.rows.length === 0) return
    importMutation.mutate({ body: importBodyOf(liveRef.current), confirm: false })
  }

  async function confirmImport() {
    if (!(await untilScopeReady())) return
    importMutation.mutate({ body: importBodyOf(liveRef.current), confirm: true })
  }

  function setMapping(row: DeclarationRow, patternId: string) {
    mappingMutation.mutate({ id: row.id, body: { mapped_pattern_id: patternId === '' ? null : patternId } })
  }

  const preview = !importMutation.isError && importMutation.data?.period === effectivePeriod ? importMutation.data : undefined

  const latestBatch = rows[0]

  const cols: Col<DeclarationRow>[] = [
    { key: 'code', header: 'رمز العميل', render: (r) => <span className="font-bold text-slate-800">{r.declared_shift_code}</span> },
    { key: 'duty', header: 'سلسلة الدوام', render: (r) => r.duty_string ? <Code className="text-slate-600">{r.duty_string}</Code> : <span className="text-slate-300">—</span> },
    { key: 'heads', header: 'الرؤوس المعلَنة', numeric: true, render: (r) => <Num value={r.declared_headcount} kind="int" /> },
    {
      key: 'pattern', header: 'يقابله النمط الداخلي',
      render: (r) => {
        const options = patternsQuery.data?.rows ?? []
        // The row's OWN mapping is a valid option even before `GET /patterns` resolves —
        // a controlled `<select>` whose value matches no rendered `<option>` falls back to
        // whichever option jsdom/the browser picks instead, which would misreport what this
        // code is actually mapped to while the pattern catalogue is still loading.
        const ownOptionNeeded = r.mapped_pattern_id && !options.some((p) => p.id === r.mapped_pattern_id)
        return (
          <div>
            <Select value={r.mapped_pattern_id ?? ''} onChange={(e) => setMapping(r, e.target.value)} className="max-w-[220px]">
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
            <Select value={effectiveClientId} onChange={(e) => { resetPage(); setClientId(e.target.value); setContractId('') }} className="text-xs bg-transparent border-0 p-0">
              {(clientsQuery.data?.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="الموقع">
            <Select value={effectiveSiteId} onChange={(e) => { resetPage(); setSiteId(e.target.value); setDeptId('') }} className="text-xs bg-transparent border-0 p-0">
              {(sitesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="القسم">
            <Select value={effectiveDeptId} onChange={(e) => { resetPage(); setDeptId(e.target.value) }} className="text-xs bg-transparent border-0 p-0">
              {(departmentsQuery.data?.rows ?? []).map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </Select>
          </Control>
          <Control label="الفترة">
            <input
              type="month"
              value={effectivePeriod}
              onChange={(e) => { resetPage(); setPeriodOverride(e.target.value) }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 num"
            />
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
        <Button variant="secondary" onClick={startImport} disabled={importMutation.isPending} icon={<RefreshCw className={cn('w-3.5 h-3.5', importMutation.isPending && 'animate-spin')} />}>
          {importMutation.isPending ? 'جارٍ الاستيراد…' : 'إعادة استيراد'}
        </Button>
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

            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="text-[11px] text-slate-600">
                إجمالي الرؤوس المعلَنة: <Num value={preview.declared_headcount_total} kind="int" bold />
              </span>
              <Button variant="primary" disabled={preview.written || importMutation.isPending} onClick={confirmImport} icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
                تأكيد الاستيراد
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card
        className="shrink-0" title="جدول الربط — رموز العميل ↔ الأنماط الداخلية" icon={<Link2 className="w-4 h-4" />} refId="FR-ROS-8" dense
        footer={declarationsQuery.data && (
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
          totals={declarationsQuery.data?.totals}
          totalRowCount={totalRowCount}
          footer
          countLabel="رمز"
          empty={declarationsQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد بيانات'}
        />
        {mappingMutation.isError && (
          <div className="px-2 pt-2 text-[11px] text-red-600">{messageOf(mappingMutation.error)}</div>
        )}
      </Card>
    </Page>
  )
}
