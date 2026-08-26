import { useState } from 'react'
import {
  FileWarning, ShieldAlert, ListChecks, Coins, CircleAlert, CheckCircle2, Filter as FilterIcon,
  ClipboardEdit, Sigma,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { EMPLOYEES, employeeByJobNo, SITES, siteById, REASON_CODES, USERS, SETTLEMENTS, ADVANCES, SS_ASSESSMENTS } from '../../data'
import { fmtDate } from '../../lib/format'
import { seeded, pick } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── The exceptions ledger — assembled across settlements, advances, SS ─────
// overrides and manual pay/billing overrides. This is the report that
// replaces ~200 hand-typed cells that had no author, no reason, no date.

type ExceptionKind = 'تسوية رواتب' | 'سلفة غير موثقة' | 'تجاوز وعاء ضمان' | 'تجاوز يدوي'
const KINDS: ExceptionKind[] = ['تسوية رواتب', 'سلفة غير موثقة', 'تجاوز وعاء ضمان', 'تجاوز يدوي']

type ExceptionRow = {
  id: string; kind: ExceptionKind; jobNo: string; name: string; siteId: string
  field: string; computed: number; applied: number; delta: number
  reasonCode: string | null; reasonNote: string | null
  actor: string; approvedBy: string | null; approvalRef: string | null
  at: string; period: string; status: 'معتمد' | 'بانتظار مراجعة' | 'مرفوض'
}

const settlementField = (cat: string) => ({
  'فرق ساعات': 'ساعات مدفوعة يدوياً', 'فرق سعر': 'سعر الساعة بأثر رجعي', 'خصم إداري': 'استقطاع إداري',
  'مكافأة': 'مكافأة استثنائية', 'تصحيح شهر سابق': 'صافي الشهر السابق', 'نقل داخلي': 'قسم الإسناد',
} as Record<string, string>)[cat] ?? cat

function fromSettlements(): ExceptionRow[] {
  return SETTLEMENTS.map((s, i) => {
    const e = employeeByJobNo(s.jobNo)
    const reasoned = s.status === 'مرحّلة'
    return {
      id: `EXC-STL-${s.id}`, kind: 'تسوية رواتب', jobNo: s.jobNo, name: s.name, siteId: e?.siteId ?? SITES[0].id,
      field: settlementField(s.category), computed: 0, applied: s.amount, delta: s.amount,
      reasonCode: reasoned ? 'RC-07' : null, reasonNote: reasoned ? s.reason : null,
      actor: s.by, approvedBy: reasoned ? 'ريم الشوابكة' : null, approvalRef: reasoned ? `APR-2026-${300 + i}` : null,
      at: s.at, period: s.targetPeriod, status: reasoned ? 'معتمد' : 'بانتظار مراجعة',
    }
  })
}

function fromAdvances(): ExceptionRow[] {
  return ADVANCES.filter((a) => a.note).map((a) => ({
    id: `EXC-ADV-${a.id}`, kind: 'سلفة غير موثقة', jobNo: a.jobNo, name: a.name, siteId: a.siteId,
    field: 'سلفة محتجزة بلا سند صرف', computed: a.withheld, applied: a.vouchered, delta: +(a.vouchered - a.withheld).toFixed(3),
    reasonCode: null, reasonNote: a.note ?? null, actor: 'غير معروف', approvedBy: null, approvalRef: null,
    at: a.requestedAt, period: 'آب 2026', status: 'بانتظار مراجعة',
  }))
}

function fromSsOverrides(): ExceptionRow[] {
  return SS_ASSESSMENTS.filter((s) => s.overridden).map((s, i) => {
    const computed = +(s.actualWage * 0.9).toFixed(3)
    return {
      id: `EXC-SS-${s.jobNo}`, kind: 'تجاوز وعاء ضمان', jobNo: s.jobNo, name: s.name, siteId: s.siteId,
      field: 'الوعاء التأميني', computed, applied: s.coverageBasis, delta: +(s.coverageBasis - computed).toFixed(3),
      reasonCode: null, reasonNote: null, actor: 'غير معروف', approvedBy: null, approvalRef: null,
      at: `2026-08-${String(2 + (i % 24)).padStart(2, '0')}`, period: 'آب 2026', status: 'بانتظار مراجعة',
    }
  })
}

const OVERRIDE_FIELDS = ['الأجر الأساسي', 'بدل مواصلات', 'ساعات إضافية مدفوعة يدوياً', 'خصم إداري', 'سعر الفوترة', 'بدل طبيعة عمل', 'بدل وجبات']
const OVERRIDE_PERIODS = ['كانون الثاني 2026', 'آذار 2026', 'أيار 2026', 'تموز 2026', 'آب 2026']
const KNOWN_ACTORS = ['أحمد الرياحي', 'سامي العبادي', 'م. خلدون المجالي', 'هبة القضاة', 'فادي النسور']

function fromSyntheticOverrides(n: number): ExceptionRow[] {
  const rnd = seeded(730104)
  const out: ExceptionRow[] = []
  for (let i = 0; i < n; i++) {
    const e = EMPLOYEES[Math.floor(rnd() * EMPLOYEES.length)]
    const base = +(15 + rnd() * 180).toFixed(3)
    const delta = +((rnd() - 0.5) * base * 0.4).toFixed(3)
    const reasoned = rnd() < 0.1
    const knownActor = reasoned || rnd() < 0.4
    const rc = reasoned ? pick(rnd, REASON_CODES) : null
    out.push({
      id: `EXC-OVR-${1000 + i}`, kind: 'تجاوز يدوي', jobNo: e.jobNo, name: e.name, siteId: e.siteId,
      field: OVERRIDE_FIELDS[i % OVERRIDE_FIELDS.length], computed: base, applied: +(base + delta).toFixed(3), delta,
      reasonCode: rc?.code ?? null, reasonNote: rc?.label ?? null,
      actor: knownActor ? pick(rnd, KNOWN_ACTORS) : 'غير معروف',
      approvedBy: reasoned ? pick(rnd, ['ريم الشوابكة', 'أحمد الرياحي']) : null,
      approvalRef: reasoned ? `APR-2026-${400 + i}` : null,
      at: `2026-${String(1 + Math.floor(rnd() * 8)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 27)).padStart(2, '0')}`,
      period: pick(rnd, OVERRIDE_PERIODS),
      status: reasoned ? 'معتمد' : rnd() < 0.05 ? 'مرفوض' : 'بانتظار مراجعة',
    })
  }
  return out
}

const EXCEPTIONS: ExceptionRow[] = [...fromSettlements(), ...fromAdvances(), ...fromSsOverrides(), ...fromSyntheticOverrides(150)]

const ALL = 'الكل'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [rows, setRows] = useState<ExceptionRow[]>(EXCEPTIONS)
  const [kind, setKind] = useState<string>(ALL)
  const [reasonFilter, setReasonFilter] = useState<string>(ALL)
  const [actor, setActor] = useState<string>(ALL)
  const [siteId, setSiteId] = useState<string>(ALL)
  const [period, setPeriod] = useState<string>(ALL)
  const [flash, setFlash] = useState<string | null>(null)
  const [editing, setEditing] = useState<ExceptionRow | null>(null)

  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2600) }

  // Option lists stay on the full ledger so filtering never hides its own escape hatch.
  const actors = Array.from(new Set(rows.map((r) => r.actor))).sort()
  const periods = Array.from(new Set(rows.map((r) => r.period)))

  const filtersActive = kind !== ALL || reasonFilter !== ALL || actor !== ALL || siteId !== ALL || period !== ALL

  const filtered = rows.filter((r) =>
    (kind === ALL || r.kind === kind) &&
    (reasonFilter === ALL || (reasonFilter === 'NONE' ? !r.reasonCode : r.reasonCode === reasonFilter)) &&
    (actor === ALL || r.actor === actor) &&
    (siteId === ALL || r.siteId === siteId) &&
    (period === ALL || r.period === period),
  )

  // PRD-INV-9 — every headline figure is computed over the *filtered* ledger and
  // declares that row count. A tile that ignored the toolbar would be exactly the
  // filter-blind total this screen exists to abolish.
  const reasonedCount = filtered.filter((r) => r.reasonCode).length
  const reasonedPct = filtered.length ? +((reasonedCount / filtered.length) * 100).toFixed(1) : 0
  const totalDelta = filtered.reduce((a, r) => a + r.delta, 0)

  const chase = filtered.filter((r) => !r.reasonCode).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))

  const byKind = KINDS.map((k) => {
    const kr = filtered.filter((r) => r.kind === k)
    return { kind: k, count: kr.length, reasoned: kr.filter((r) => r.reasonCode).length, sum: kr.reduce((a, r) => a + r.delta, 0) }
  })

  const saveReason = (id: string, reasonCode: string, note: string, approvedBy: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, reasonCode, reasonNote: note, approvedBy, approvalRef: `APR-2026-${900 + prev.findIndex((x) => x.id === id)}`, status: 'معتمد' } : r)))
    setEditing(null)
    notify('تم توثيق السبب — الصف خرج من قائمة الملاحقة')
  }

  const ledgerCols: Col<ExceptionRow>[] = [
    { key: 'kind', header: 'النوع', render: (r) => <Badge tone={r.kind === 'تجاوز يدوي' ? 'red' : r.kind === 'تجاوز وعاء ضمان' ? 'amber' : r.kind === 'سلفة غير موثقة' ? 'orange' : 'blue'}>{r.kind}</Badge> },
    { key: 'entity', header: 'الكيان', render: (r) => <span>{r.name} <span className="text-slate-400 num">#{r.jobNo}</span></span> },
    { key: 'site', header: 'الموقع', render: (r) => siteById(r.siteId).name },
    { key: 'field', header: 'الحقل', render: (r) => r.field },
    { key: 'computed', header: 'المحتسَبة', numeric: true, render: (r) => <Num value={r.computed} kind="money" tone="muted" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.computed, 0)} kind="money" tone="total" /> },
    { key: 'applied', header: 'المطبَّقة', numeric: true, render: (r) => <Num value={r.applied} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.applied, 0)} kind="money" tone="total" /> },
    { key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="money" bold />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.delta, 0)} kind="money" tone="total" bold /> },
    { key: 'reason', header: 'رمز السبب', align: 'center', render: (r) => (r.reasonCode ? <Badge tone="emerald" dot>{r.reasonCode}</Badge> : <Badge tone="red" dot>بدون سبب</Badge>) },
    { key: 'actor', header: 'الفاعل', render: (r) => (r.actor === 'غير معروف' ? <span className="text-red-500 font-semibold">{r.actor}</span> : r.actor) },
    { key: 'at', header: 'التاريخ', numeric: true, render: (r) => fmtDate(r.at) },
    { key: 'approval', header: 'الاعتماد', render: (r) => (r.approvedBy ? <span>{r.approvedBy} <span className="text-slate-400 num text-[9px]">{r.approvalRef}</span></span> : <span className="text-slate-400">—</span>) },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={r.status === 'معتمد' ? 'emerald' : r.status === 'مرفوض' ? 'red' : 'amber'}>{r.status}</Badge> },
  ]

  const chaseCols: Col<ExceptionRow>[] = [
    { key: 'kind', header: 'النوع', render: (r) => <Badge tone="red">{r.kind}</Badge> },
    { key: 'entity', header: 'الكيان', render: (r) => <span>{r.name} <span className="text-slate-400 num">#{r.jobNo}</span></span> },
    { key: 'field', header: 'الحقل', render: (r) => r.field },
    { key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="money" bold />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.delta, 0)} kind="money" tone="total" bold /> },
    { key: 'actor', header: 'الفاعل', render: (r) => (r.actor === 'غير معروف' ? <span className="text-red-500 font-semibold">{r.actor}</span> : r.actor) },
    { key: 'at', header: 'التاريخ', numeric: true, render: (r) => fmtDate(r.at) },
    { key: 'act', header: '', align: 'center', render: (r) => <Button variant="secondary" className="!text-[10px] !px-2 !py-1" icon={<ClipboardEdit className="w-3 h-3" />} onClick={() => setEditing(r)}>توثيق السبب</Button> },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileWarning className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="النوع"><ControlSelect value={kind} onChange={(e) => setKind(e.target.value)}><option value={ALL}>كل الأنواع</option>{KINDS.map((k) => <option key={k}>{k}</option>)}</ControlSelect></Control>
          <Control label="السبب"><ControlSelect value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)}><option value={ALL}>كل الحالات</option><option value="NONE">بدون سبب فقط</option>{REASON_CODES.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}</option>)}</ControlSelect></Control>
          <Control label="الفاعل"><ControlSelect value={actor} onChange={(e) => setActor(e.target.value)}><option value={ALL}>الكل</option>{actors.map((a) => <option key={a}>{a}</option>)}</ControlSelect></Control>
          <Control label="الموقع"><ControlSelect value={siteId} onChange={(e) => setSiteId(e.target.value)}><option value={ALL}>كل المواقع</option>{SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</ControlSelect></Control>
          <Control label="الفترة"><ControlSelect value={period} onChange={(e) => setPeriod(e.target.value)}><option value={ALL}>كل الفترات</option>{periods.map((p) => <option key={p}>{p}</option>)}</ControlSelect></Control>
          {flash && <Badge tone="emerald" className="mr-auto">{flash}</Badge>}
        </>
      }
    >
      <Card className="shrink-0"
        title="المقياس الرئيسي — G2: لا انحراف صامت" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="G2 · §1.4 · §1.6"
        actions={filtersActive
          ? <Badge tone="amber" dot>نطاق مُرشَّح — <span className="num">{filtered.length}</span> من <span className="num">{rows.length}</span></Badge>
          : <Badge tone="slate">كامل السجل — بلا مرشّحات</Badge>}
      >
        <div className="grid grid-cols-4 gap-2">
          <KpiCard
            label="الاستثناءات التي تحمل سبباً" value={<Num value={reasonedPct} kind="num" dp={1} suffix="%" tone={reasonedPct >= 90 ? 'good' : reasonedPct >= 50 ? 'plain' : 'bad'} />}
            icon={<CheckCircle2 className="w-4 h-4" />} tone={reasonedPct >= 90 ? 'emerald' : reasonedPct >= 50 ? 'amber' : 'red'}
            context={<span><Num value={reasonedCount} kind="int" bold className="text-[10px]" /> من <Num value={filtered.length} kind="int" bold className="text-[10px]" /> صف · الهدف <Num value={100} kind="int" className="text-[10px]" />٪</span>}
          />
          <KpiCard label="إجمالي الاستثناءات" value={<Num value={filtered.length} kind="int" />} icon={<ListChecks className="w-4 h-4" />} tone="slate" context={filtersActive ? <span>من أصل <Num value={rows.length} kind="int" bold className="text-[10px]" /> عبر تسويات وسلف وضمان وتجاوزات</span> : 'مجمَّعة عبر تسويات، سلف، ضمان، وتجاوزات يدوية'} />
          <KpiCard label="بلا سبب — تحتاج ملاحقة" value={<Num value={filtered.length - reasonedCount} kind="int" tone="bad" />} icon={<CircleAlert className="w-4 h-4" />} tone="red" context={<span>قائمة الملاحقة أدناه · <RowCount n={filtered.length} label="صف" /></span>} />
          <KpiCard label="صافي أثر الاستثناءات" value={<Num value={totalDelta} kind="money" />} icon={<Coins className="w-4 h-4" />} tone="amber" context={<RowCount n={filtered.length} label="صف" />} />
        </div>
      </Card>

      <Callout className="shrink-0" tone="red" icon={<FileWarning className="w-3.5 h-3.5" />} title="السياق">
        هذا السجل يحل محل ~200 خلية كانت تُكتب يدوياً في ملفات الرواتب بلا فاعل ولا سبب ولا تاريخ (BR-16). كل صف هنا انحراف عن القيمة المحتسَبة آلياً — القيمة المطبَّقة والفرق مرئيان دائماً، وأي صف بلا رمز سبب يظهر في قائمة الملاحقة حتى يُوثَّق.
      </Callout>

      <Card className="shrink-0"
        title="قائمة الملاحقة — استثناءات بلا سبب" icon={<CircleAlert className="w-3.5 h-3.5" />} refId="G2"
        bodyClass="p-0" footer={<RowCount n={chase.length} label="صف بلا سبب ضمن نطاق التصفية الحالي" />}
      >
        <div className="max-h-56 overflow-y-auto">
          {chase.length === 0
            ? <EmptyState icon={<CheckCircle2 className="w-5 h-5" />} title="لا يوجد صف بلا سبب ضمن هذا النطاق" hint="امسح الفلاتر لرؤية كامل السجل" />
            : <DataTable cols={chaseCols} rows={chase} rowKey={(r) => r.id} footer countLabel="صف بلا سبب" />}
        </div>
      </Card>

      <Card title="السجل الكامل" icon={<ListChecks className="w-3.5 h-3.5" />} className="flex-1 min-h-[280px] flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden" footer={<RowCount n={filtered.length} label="صف مطابق للفلاتر" />}>
        <div className="h-full overflow-y-auto">
          <DataTable cols={ledgerCols} rows={filtered} rowKey={(r) => r.id} footer countLabel="صف" />
        </div>
      </Card>

      <Card className="shrink-0"
        title="الإجماليات حسب النوع" icon={<Sigma className="w-3.5 h-3.5" />} refId="PRD-INV-9" bodyClass="p-0"
        actions={<RowCount n={filtered.length} label="صف ضمن نطاق التصفية الحالي — أساس كل إجمالي أدناه" />}
      >
        <div className="grid grid-cols-4 divide-x divide-x-reverse divide-slate-100">
          {byKind.map((k) => (
            <div key={k.kind} className="p-2.5">
              <div className="text-[10px] font-bold text-slate-500 mb-1 flex items-center gap-1"><FilterIcon className="w-3 h-3" />{k.kind}</div>
              <div className="flex items-baseline gap-1.5"><Num value={k.sum} kind="money" bold className="text-base" /></div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                <RowCount n={k.count} label="صف" /> · <span className="num">{k.reasoned}</span> بسبب موثَّق
              </div>
            </div>
          ))}
        </div>
      </Card>

      {editing && <ReasonModal row={editing} onClose={() => setEditing(null)} onSave={saveReason} />}
    </Page>
  )
}

function ReasonModal({ row, onClose, onSave }: { row: ExceptionRow; onClose: () => void; onSave: (id: string, reasonCode: string, note: string, approvedBy: string) => void }) {
  const applicable = REASON_CODES.filter((r) => r.applies === 'استقطاع' || r.applies === 'تسوية' || r.applies === 'تعديل دوام')
  const [reasonCode, setReasonCode] = useState(applicable[0]?.code ?? REASON_CODES[0].code)
  const [note, setNote] = useState('')
  const [approvedBy, setApprovedBy] = useState(USERS[0].name)

  return (
    <Modal
      open onClose={onClose} title={`توثيق السبب — ${row.name} #${row.jobNo}`} icon={<ClipboardEdit className="w-4 h-4" />} refId="G2 · BR-16"
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={() => onSave(row.id, reasonCode, note, approvedBy)} disabled={!note.trim()}>اعتماد السبب</Button></>}
    >
      <div className="grid grid-cols-3 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded p-2">
        <div><div className="text-[10px] text-slate-500">الحقل</div><div className="font-bold">{row.field}</div></div>
        <div><div className="text-[10px] text-slate-500">المحتسَبة → المطبَّقة</div><div className="font-bold"><Num value={row.computed} kind="money" tone="muted" /> ← <Num value={row.applied} kind="money" /></div></div>
        <div><div className="text-[10px] text-slate-500">الفرق</div><Num value={row.delta} kind="money" bold /></div>
      </div>
      <Field label="رمز السبب" required>
        <Select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
          {applicable.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}</option>)}
        </Select>
      </Field>
      <Field label="ملاحظة (إلزامية)" required hint="سبب مكتوب — يظهر في السجل وفي أي تدقيق لاحق">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="اشرح سبب الانحراف عن القيمة المحتسَبة…" />
      </Field>
      <Field label="اعتمدها">
        <Select value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)}>{USERS.map((u) => <option key={u.id} value={u.name}>{u.name} — {u.role}</option>)}</Select>
      </Field>
    </Modal>
  )
}
