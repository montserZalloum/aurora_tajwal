import { useState } from 'react'
import { Tags, Search, Copy, AlertTriangle, CalendarRange, AlarmClockCheck, ListChecks } from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import { PRICE_LISTS, PRICE_ROWS, JOB_TITLES, HOUR_CLASSES, CLIENTS, clientById } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── types ─────────────────────────────────────────────────────────────── */

type PriceListEntry = {
  id: string
  name: string
  clientId: string
  from: string
  to: string
  rows: number
  status: 'سارية' | 'مسودة'
}

type MatrixRow = {
  titleCode: string
  title: string
  grade: string
  from: string
  to: string | null
  rates: Record<string, number>
}

const BILLING_TITLES = JOB_TITLES.filter((jt) => jt.isBillingTitle)
const BASIC_HC = HOUR_CLASSES.find((h) => h.code === 'HC-BASIC')!

/**
 * `PRICE_ROWS` in the shared data layer only carries a matrix for `PL-CL-01`.
 * For every other list this page synthesises a per-client rate matrix from
 * `JOB_TITLES` × `HOUR_CLASSES` — a deterministic scale factor per client,
 * with CL-04 (GAS) deliberately given a flat negotiated OT rate below basic,
 * replicating the real premium-denominator inversion in the corpus (`BR-3`).
 */
function buildMatrix(list: PriceListEntry): MatrixRow[] {
  const clientIdx = CLIENTS.findIndex((c) => c.id === list.clientId)
  const factor = list.clientId === 'CL-01' ? 1 : +(0.86 + (Math.abs(clientIdx) % 6) * 0.055).toFixed(3)
  return BILLING_TITLES.map((jt, ti) => {
    const rates: Record<string, number> = {}
    for (const hc of HOUR_CLASSES) {
      if (list.clientId === 'CL-01') {
        const real = PRICE_ROWS.find((r) => r.listId === 'PL-CL-01' && r.title === jt.name && r.hourClass === hc.label)
        rates[hc.code] = real ? real.rate : +(jt.saleRate * hc.mult).toFixed(3)
      } else if (list.clientId === 'CL-04' && hc.code === 'HC-OT1') {
        // GAS — a flat negotiated OT rate under basic, a commercial term not an error (PRD-INV-16 / BR-3).
        rates[hc.code] = +(jt.saleRate * factor * 0.82).toFixed(3)
      } else {
        rates[hc.code] = +(jt.saleRate * hc.mult * factor).toFixed(3)
      }
    }
    return {
      titleCode: jt.code, title: jt.name, grade: jt.grade,
      from: ti % 7 === 0 ? '2026-04-01' : list.from,
      to: ti === 2 ? '2026-10-31' : null,
      rates,
    }
  })
}

function rowHasInversion(row: MatrixRow, rateOf: (row: MatrixRow, hcCode: string) => number) {
  const basic = rateOf(row, BASIC_HC.code)
  return HOUR_CLASSES.some((hc) => hc.mult > 1 && rateOf(row, hc.code) < basic)
}

function RateCell({
  value, isBasic, inverted, onChange,
}: { value: number; isBasic: boolean; inverted: boolean; onChange: (v: number) => void }) {
  return (
    <span className={cn('inline-flex items-center gap-1', inverted && 'text-red-600')}>
      {inverted && <AlertTriangle className="w-3 h-3 shrink-0" />}
      <input
        type="number" step="0.001" value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={cn(
          'num font-bold w-[62px] text-left bg-transparent border rounded px-1 py-0.5',
          'focus:outline-none focus:ring-1 focus:ring-blue-400',
          inverted ? 'border-red-300 bg-red-50' : isBasic ? 'border-blue-200 bg-blue-50/50' : 'border-transparent hover:border-slate-300',
        )}
      />
    </span>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const matrixCells = BILLING_TITLES.length * HOUR_CLASSES.length
  const basePriceLists: PriceListEntry[] = PRICE_LISTS.map((l) => ({ ...l, rows: matrixCells }))
  const [extraLists, setExtraLists] = useState<PriceListEntry[]>([])
  const [selectedId, setSelectedId] = useState(basePriceLists[0].id)
  const [edited, setEdited] = useState<Record<string, number>>({})
  const [query, setQuery] = useState('')
  const [warningsOnly, setWarningsOnly] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const [copyName, setCopyName] = useState('')
  const [copyFrom, setCopyFrom] = useState('')
  const [flash, setFlash] = useState<string | null>(null)

  const allLists = [...basePriceLists, ...extraLists]

  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  function rateOf(listId: string) {
    return (row: MatrixRow, hcCode: string) => edited[`${listId}::${row.titleCode}::${hcCode}`] ?? row.rates[hcCode]
  }

  function listWarningCount(list: PriceListEntry) {
    const matrix = buildMatrix(list)
    const rf = rateOf(list.id)
    return matrix.filter((row) => rowHasInversion(row, rf)).length
  }

  const filteredLists = allLists.filter((l) => {
    const q = query.trim()
    const client = clientById(l.clientId)
    const matchesQ = !q || l.name.includes(q) || client.name.includes(q) || l.id.includes(q)
    const matchesWarn = !warningsOnly || listWarningCount(l) > 0
    return matchesQ && matchesWarn
  })

  const selected = allLists.find((l) => l.id === selectedId) ?? allLists[0]
  const matrix = buildMatrix(selected)
  const rf = rateOf(selected.id)
  const warningRows = matrix.filter((row) => rowHasInversion(row, rf))

  function openCopyModal() {
    setCopyName(`${selected.name} — نسخة`)
    setCopyFrom('')
    setCopyOpen(true)
  }

  function submitCopy() {
    if (!copyFrom || !copyName) return
    const newId = `PL-COPY-${extraLists.length + 1}`
    const entry: PriceListEntry = {
      id: newId, name: copyName, clientId: selected.clientId,
      from: copyFrom, to: selected.to, rows: matrix.length * HOUR_CLASSES.length, status: 'مسودة',
    }
    // materialise the current effective rates onto the new list, independent of the source going forward
    setEdited((prev) => {
      const next = { ...prev }
      for (const row of matrix) {
        for (const hc of HOUR_CLASSES) next[`${newId}::${row.titleCode}::${hc.code}`] = rf(row, hc.code)
      }
      return next
    })
    setExtraLists((prev) => [...prev, entry])
    setSelectedId(newId)
    setCopyOpen(false)
    showFlash(`تم إنشاء «${copyName}» بسريان اعتباراً من ${fmtDate(copyFrom)}`)
  }

  const listCols: Col<PriceListEntry>[] = [
    {
      key: 'name', header: 'قائمة الأسعار', sticky: true,
      render: (l) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{l.name}</div>
          <div className="text-[10px] text-slate-400 num truncate">{l.id}</div>
        </div>
      ),
    },
    { key: 'client', header: 'العميل', render: (l) => <span className="text-[11px]">{clientById(l.clientId).name}</span> },
    { key: 'period', header: 'السريان', render: (l) => <span className="num text-[11px]">{fmtDate(l.from)} → {fmtDate(l.to)}</span> },
    { key: 'rows', header: 'الخلايا السعرية', numeric: true, render: (l) => <Num value={l.rows} kind="int" tone="muted" /> },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (l) => {
        const w = listWarningCount(l)
        return (
          <span className="flex items-center justify-center gap-1">
            <Badge tone={l.status === 'سارية' ? 'emerald' : 'slate'} dot>{l.status}</Badge>
            {w > 0 && <Badge tone="red"><Num value={w} kind="int" /> انعكاس</Badge>}
          </span>
        )
      },
    },
  ]

  const cols: Col<MatrixRow>[] = [
    {
      key: 'title', header: 'المسمى الفوتري', sticky: true,
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-slate-800">{row.title}</span>
            <Badge tone="slate">{row.grade}</Badge>
            {rowHasInversion(row, rf) && <AlertTriangle className="w-3 h-3 text-red-500" />}
          </div>
          <div className="text-[10px] text-slate-400 num">{fmtDate(row.from)} → {row.to ? fmtDate(row.to) : 'مفتوح'}</div>
        </div>
      ),
    },
    ...HOUR_CLASSES.map((hc): Col<MatrixRow> => ({
      key: hc.code, header: hc.label, sub: `×${hc.mult.toFixed(2)}`, numeric: true,
      render: (row) => {
        const value = rf(row, hc.code)
        const inverted = hc.mult > 1 && value < rf(row, BASIC_HC.code)
        return (
          <RateCell
            value={value} isBasic={hc.code === BASIC_HC.code} inverted={inverted}
            onChange={(v) => setEdited((prev) => ({ ...prev, [`${selected.id}::${row.titleCode}::${hc.code}`]: v }))}
          />
        )
      },
    })),
  ]

  return (
    <Page
      screen={screen}
      icon={<Tags className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="اسم القائمة، العميل…" className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44" />
          </Control>
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
            <input type="checkbox" checked={warningsOnly} onChange={(e) => setWarningsOnly(e.target.checked)} className="w-3.5 h-3.5 rounded border-slate-300 text-red-600" />
            قوائم فيها تحذير انعكاس فقط
          </label>
          <span className="text-[10px] text-slate-400 mr-auto"><Num value={filteredLists.length} kind="int" /> / <Num value={allLists.length} kind="int" /> قائمة</span>
          {flash && <Callout tone="emerald" className="py-1 px-2"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card title="قوائم الأسعار" icon={<Tags className="w-3.5 h-3.5" />} refId="§3.2.1" className="w-[380px] shrink-0" bodyClass="p-0">
          {filteredLists.length === 0
            ? <EmptyState title="لا توجد قوائم مطابقة" />
            : <DataTable cols={listCols} rows={filteredLists} rowKey={(l) => l.id} onRowClick={(l) => setSelectedId(l.id)} selectedKey={selectedId} footer countLabel="قائمة" />}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={<span className="flex items-center gap-2">مصفوفة الأسعار — {selected.name}<Badge tone="slate">مؤرَّخ بالسريان</Badge></span>}
            icon={<CalendarRange className="w-3.5 h-3.5" />}
            refId="§3.2.1 · FR-BIL-6"
            actions={<Button variant="secondary" icon={<Copy className="w-3.5 h-3.5" />} onClick={openCopyModal}>نسخ إلى قائمة جديدة بتاريخ سريان</Button>}
          >
            <div className="grid grid-cols-3 gap-3 mb-3">
              <KpiCard label="مسميات فوترية مسعّرة" value={<Num value={BILLING_TITLES.length} kind="int" />} icon={<ListChecks className="w-4 h-4" />} tone="blue" context={`لعميل ${clientById(selected.clientId).name}`} />
              <KpiCard label="أصناف الساعات" value={<Num value={HOUR_CLASSES.length} kind="int" />} icon={<AlarmClockCheck className="w-4 h-4" />} tone="slate" context="أساسي … إضافي على عطلة" />
              <KpiCard label="تحذيرات انعكاس العلاوة" value={<Num value={warningRows.length} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone={warningRows.length > 0 ? 'red' : 'emerald'} context="PRD-INV-16 · BR-3" />
            </div>

            {warningRows.length > 0 && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تحذير انعكاس العلاوة" right={<RefTag>PRD-INV-16 · BR-3</RefTag>} className="mb-3">
                <Num value={warningRows.length} kind="int" bold /> مسمى فوتري فيه صنف ساعة إضافي بسعر أقل من السعر الأساسي — لا يُرفض تلقائياً (قد يكون شرطاً تعاقدياً كحالة الغاز)، لكنه يستوجب إقراراً صريحاً قبل الاعتماد: {warningRows.map((r) => r.title).join('، ')}.
              </Callout>
            )}

            <DataTable cols={cols} rows={matrix} rowKey={(r) => r.titleCode} footer countLabel="مسمى فوتري" dense />
          </Card>
        </div>
      </div>

      <Modal
        open={copyOpen} onClose={() => setCopyOpen(false)}
        title="نسخ إلى قائمة جديدة بتاريخ سريان" icon={<Copy className="w-4 h-4" />} refId={selected.id}
        footer={<>
          <Button variant="ghost" onClick={() => setCopyOpen(false)}>إلغاء</Button>
          <Button variant="primary" icon={<Copy className="w-3.5 h-3.5" />} onClick={submitCopy} disabled={!copyFrom || !copyName}>إنشاء النسخة</Button>
        </>}
      >
        <Field label="اسم القائمة الجديدة" required><Input value={copyName} onChange={(e) => setCopyName(e.target.value)} /></Field>
        <Field label="ساري اعتباراً من" required hint="تُنسخ كل معدلات المصفوفة الحالية كنقطة بداية للقائمة الجديدة"><Input type="date" numeric value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} /></Field>
        <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
          المصدر: <Code>{selected.id}</Code> — <Num value={BILLING_TITLES.length} kind="int" /> مسمى × <Num value={HOUR_CLASSES.length} kind="int" /> أصناف ساعة = <Num value={matrixCells} kind="int" bold /> خلية سعرية.
        </div>
      </Modal>
    </Page>
  )
}
