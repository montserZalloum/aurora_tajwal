import { useState } from 'react'
import { Import, UploadCloud, RotateCcw, Download, Unlock, CheckCircle2, AlertTriangle, PackageSearch, Wrench, Copy } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select } from '../../ui/Field'
import { Tabs, type TabDef } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { IMPORT_BATCHES, DEVICES } from '../../data/attendance'
import { siteById } from '../../data/core'
import { employeesBySite } from '../../data/employees'
import { seeded, pick } from '../../lib/utils'
import { fmtDateTime } from '../../lib/format'

type Batch = (typeof IMPORT_BATCHES)[number]
type QuarantineReason = 'بطاقة مجهولة' | 'طابع زمني خارج النافذة' | 'صف تالف' | 'انحراف ساعة الجهاز'
type QRow = { id: string; who: string; ts: string; reason: QuarantineReason; note: string; released: boolean }
type RepairRow = { id: string; who: string; ts: string; before: string; after: string }
type DupRow = { id: string; who: string; ts: string; note: string }
type Report = { quarantineRows: QRow[]; repairedRows: RepairRow[]; dupRows: DupRow[]; repairedCount: number; resultingPunches: number }

const STATUS_TONE: Record<string, Tone> = { 'مكتمل': 'emerald', 'مكتمل بتحذيرات': 'amber', 'فشل — الجهاز صامت': 'red' }

const QUARANTINE_NOTE: Record<QuarantineReason, string> = {
  'بطاقة مجهولة': 'الرقم غير مسجَّل لأي موظف نشط — راجع A-15 لإسناد المالك',
  'طابع زمني خارج النافذة': 'الطابع الزمني يقع خارج نافذة الاستيراد المعتمدة لهذه الدفعة',
  'صف تالف': 'صف غير قابل للقراءة — عمود ناقص أو قيمة غير رقمية في ملف FILO',
  'انحراف ساعة الجهاز': 'ساعة الجهاز منحرفة عن ساعة الخادم بأكثر من الحد المسموح',
}
const REASON_TONE: Record<QuarantineReason, Tone> = { 'بطاقة مجهولة': 'red', 'طابع زمني خارج النافذة': 'amber', 'صف تالف': 'slate', 'انحراف ساعة الجهاز': 'purple' }
const REASON_WEIGHTS: [QuarantineReason, number][] = [['بطاقة مجهولة', 0.35], ['طابع زمني خارج النافذة', 0.25], ['صف تالف', 0.15], ['انحراف ساعة الجهاز', 0.25]]
function pickReason(r: number): QuarantineReason {
  let acc = 0
  for (const [reason, w] of REASON_WEIGHTS) { acc += w; if (r < acc) return reason }
  return REASON_WEIGHTS[REASON_WEIGHTS.length - 1][0]
}

/** FR-ATT-3 — the cleaning report attached to an import batch, itemised per PRD §5.3.3. */
function buildReportFor(batch: { id: string; device: string; window: string; rows: number; accepted: number; quarantined: number; duplicates: number }): Report {
  const dev = DEVICES.find((d) => d.serial === batch.device)
  const pool = employeesBySite(dev?.siteId ?? 'CEM')
  const baseDate = batch.window.split(' → ')[0]
  const seed = Number(batch.id.replace(/\D/g, '')) || 1
  const time = (rnd: () => number) => `${String(5 + Math.floor(rnd() * 14)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`

  const rnd1 = seeded(seed + 17)
  const quarantineRows: QRow[] = Array.from({ length: batch.quarantined }, (_, i) => {
    const reason = pickReason(rnd1())
    const emp = reason === 'بطاقة مجهولة' || pool.length === 0 ? null : pick(rnd1, pool)
    return {
      id: `${batch.id}-Q${i + 1}`,
      who: emp ? `${emp.name} — ${emp.jobNo}` : `بطاقة ${1000 + Math.floor(rnd1() * 9000)}`,
      ts: `${baseDate} ${time(rnd1)}`,
      reason, note: QUARANTINE_NOTE[reason], released: false,
    }
  })

  const rnd2 = seeded(seed + 71)
  const repairedCount = batch.accepted > 0 ? Math.max(1, Math.round(batch.accepted * (0.02 + (seed % 7) * 0.008))) : 0
  const repairedRows: RepairRow[] = Array.from({ length: Math.min(repairedCount, 6) }, (_, i) => {
    const emp = pool.length ? pick(rnd2, pool) : null
    return {
      id: `${batch.id}-R${i + 1}`, who: emp ? `${emp.name} — ${emp.jobNo}` : '—', ts: `${baseDate} ${time(rnd2)}`,
      before: 'بصمة دخول بلا زوج خروج ضمن نافذة الاقتران',
      after: i % 2 === 0 ? 'استُدل الاتجاه من تسلسل الحالة — اعتُبرت البصمة التالية خروجاً' : 'اعتُبرت أول بصمة دخولاً واستُبعدت الزائدة كضوضاء دون دقيقة',
    }
  })

  const rnd3 = seeded(seed + 133)
  const dupRows: DupRow[] = Array.from({ length: Math.min(batch.duplicates, 5) }, (_, i) => {
    const emp = pool.length ? pick(rnd3, pool) : null
    return { id: `${batch.id}-D${i + 1}`, who: emp ? `${emp.name} — ${emp.jobNo}` : '—', ts: `${baseDate} ${time(rnd3)}:${String(Math.floor(rnd3() * 60)).padStart(2, '0')}`, note: 'نفس الحالة ونفس البادج ضمن نافذة 3 دقائق — طُويت آلياً وأُدرجت في التقرير' }
  })

  return { quarantineRows, repairedRows, dupRows, repairedCount, resultingPunches: batch.accepted }
}

const TABS: TabDef[] = [
  { id: 'quarantine', label: 'الصفوف المحجوزة' },
  { id: 'repaired', label: 'الصفوف المُصلحة' },
  { id: 'dup', label: 'التكرارات المطوية' },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [batches, setBatches] = useState<Batch[]>(() => IMPORT_BATCHES.map((b) => ({ ...b })))
  const [reports, setReports] = useState<Record<string, Report>>(() => Object.fromEntries(IMPORT_BATCHES.map((b) => [b.id, buildReportFor(b)])))
  const [selectedId, setSelectedId] = useState(IMPORT_BATCHES[0].id)
  const [tab, setTab] = useState('quarantine')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadDevice, setUploadDevice] = useState(DEVICES[0].serial)
  const [uploadFrom, setUploadFrom] = useState('2026-08-26')
  const [uploadTo, setUploadTo] = useState('2026-08-27')

  const flash = (msg: string) => { setConfirm(msg); setTimeout(() => setConfirm(null), 2800) }

  const selected = batches.find((b) => b.id === selectedId) ?? batches[0]
  const report = reports[selected.id]
  const activeQuarantine = report.quarantineRows.filter((q) => !q.released)
  const releasedCount = report.quarantineRows.length - activeQuarantine.length

  const totals = batches.reduce((a, b) => ({ rows: a.rows + b.rows, accepted: a.accepted + b.accepted, quarantined: a.quarantined + b.quarantined, duplicates: a.duplicates + b.duplicates }), { rows: 0, accepted: 0, quarantined: 0, duplicates: 0 })
  const acceptRate = totals.rows ? (totals.accepted / totals.rows) * 100 : 0

  function releaseRow(rowId: string) {
    setReports((r) => ({ ...r, [selected.id]: { ...r[selected.id], quarantineRows: r[selected.id].quarantineRows.map((q) => q.id === rowId ? { ...q, released: true } : q) } }))
    setBatches((bs) => bs.map((b) => b.id === selected.id ? { ...b, quarantined: Math.max(0, b.quarantined - 1), accepted: b.accepted + 1 } : b))
    flash(`تم الإفراج عن الصف ${rowId} — أُضيف إلى الصفوف المقبولة`)
  }

  function rerunBatch() {
    const dev = DEVICES.find((d) => d.serial === selected.device)
    if (dev?.status === 'صامت') { flash(`الجهاز ${selected.device} لا يزال صامتاً منذ ${dev.silentHours} ساعة — راجع T-12 قبل إعادة المحاولة`); return }
    setBatches((bs) => bs.map((b) => b.id === selected.id ? { ...b, at: '2026-08-26 09:20', status: 'مكتمل' } : b))
    flash(`تمت إعادة تشغيل الدفعة ${selected.id} بنجاح`)
  }

  function submitUpload() {
    const dev = DEVICES.find((d) => d.serial === uploadDevice)!
    const seed = batches.length + 3
    const isSilent = dev.status === 'صامت'
    const rows = isSilent ? 0 : 150 + ((seed * 37) % 300)
    const quarantined = isSilent ? 0 : Math.round(rows * (0.01 + (seed % 5) * 0.012))
    const duplicates = isSilent ? 0 : Math.round(rows * 0.012)
    const accepted = rows - quarantined
    const id = `IMP-2026-0${800 + batches.length + 1}`
    const status = isSilent ? 'فشل — الجهاز صامت' : quarantined > rows * 0.05 ? 'مكتمل بتحذيرات' : 'مكتمل'
    const newBatch: Batch = { id, source: `رفع يدوي — ${dev.serial}-${uploadFrom}.xlsx`, device: dev.serial, window: `${uploadFrom} → ${uploadTo}`, rows, accepted, quarantined, duplicates, status, at: '2026-08-26 09:15', by: 'المستخدم الحالي' }
    setBatches((bs) => [newBatch, ...bs])
    setReports((r) => ({ ...r, [id]: buildReportFor(newBatch) }))
    setSelectedId(id)
    setUploadOpen(false)
    flash(isSilent ? `فشل الرفع — الجهاز ${dev.serial} صامت، راجع T-12` : `تم رفع الملف ومعالجة ${rows} صفاً — قُبل ${accepted} وحُجز ${quarantined}`)
  }

  const batchCols: Col<Batch>[] = [
    { key: 'id', header: 'رقم الدفعة', sticky: true, render: (b) => <Code className="font-bold text-blue-700">{b.id}</Code> },
    { key: 'source', header: 'ملف المصدر', render: (b) => <Code className="text-[10px] break-all">{b.source}</Code> },
    { key: 'device', header: 'الجهاز', render: (b) => { const s = DEVICES.find((d) => d.serial === b.device); return <span className="flex items-center gap-1.5"><Code>{b.device}</Code>{s && <Badge tone={siteById(s.siteId).tone}>{siteById(s.siteId).name}</Badge>}</span> } },
    { key: 'window', header: 'النافذة الزمنية', render: (b) => <Code className="text-[10px]">{b.window}</Code> },
    { key: 'rows', header: 'المقروءة', numeric: true, render: (b) => <Num value={b.rows} kind="int" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.rows, 0)} kind="int" tone="total" /> },
    { key: 'accepted', header: 'المقبولة', numeric: true, render: (b) => <Num value={b.accepted} kind="int" tone="good" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.accepted, 0)} kind="int" tone="total" /> },
    { key: 'quarantined', header: 'المحجوزة', numeric: true, render: (b) => <Num value={b.quarantined} kind="int" tone={b.quarantined ? 'bad' : 'muted'} />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.quarantined, 0)} kind="int" tone="total" /> },
    { key: 'dup', header: 'المكرّرة', numeric: true, render: (b) => <Num value={b.duplicates} kind="int" tone="muted" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.duplicates, 0)} kind="int" tone="total" /> },
    { key: 'status', header: 'الحالة', render: (b) => <Badge tone={STATUS_TONE[b.status]}>{b.status}</Badge> },
    { key: 'at', header: 'عند', render: (b) => <Code className="text-[10px]">{fmtDateTime(b.at)}</Code> },
    { key: 'by', header: 'بواسطة', render: (b) => <span className="text-slate-600">{b.by}</span> },
  ]

  const qCols: Col<QRow>[] = [
    { key: 'id', header: 'المعرّف', render: (q) => <Code className="text-[10px]">{q.id}</Code> },
    { key: 'who', header: 'الموظف / البطاقة', render: (q) => <span className="text-slate-700">{q.who}</span> },
    { key: 'ts', header: 'الطابع الزمني', render: (q) => <Code>{q.ts}</Code> },
    { key: 'reason', header: 'سبب الحجز', render: (q) => <Badge tone={REASON_TONE[q.reason]}>{q.reason}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (q) => <span className="text-[10px] text-slate-500">{q.note}</span> },
    { key: 'act', header: 'إجراء', align: 'center', render: (q) => <Button variant="secondary" icon={<Unlock className="w-3 h-3" />} onClick={() => releaseRow(q.id)}>إفراج</Button> },
  ]
  const rCols: Col<RepairRow>[] = [
    { key: 'id', header: 'المعرّف', render: (r) => <Code className="text-[10px]">{r.id}</Code> },
    { key: 'who', header: 'الموظف', render: (r) => <span className="text-slate-700">{r.who}</span> },
    { key: 'ts', header: 'الطابع الزمني', render: (r) => <Code>{r.ts}</Code> },
    { key: 'before', header: 'قبل الإصلاح', render: (r) => <span className="text-[11px] text-slate-500">{r.before}</span> },
    { key: 'after', header: 'الإصلاح المطبَّق', render: (r) => <span className="text-[11px] text-emerald-700">{r.after}</span> },
  ]
  const dCols: Col<DupRow>[] = [
    { key: 'id', header: 'المعرّف', render: (d) => <Code className="text-[10px]">{d.id}</Code> },
    { key: 'who', header: 'الموظف', render: (d) => <span className="text-slate-700">{d.who}</span> },
    { key: 'ts', header: 'الطابع الزمني', render: (d) => <Code>{d.ts}</Code> },
    { key: 'note', header: 'ملاحظة', render: (d) => <span className="text-[10px] text-slate-500">{d.note}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Import className="w-4 h-4" />}
      actions={<Button variant="primary" icon={<UploadCloud className="w-3.5 h-3.5" />} onClick={() => setUploadOpen(true)}>رفع ملف</Button>}
    >
      {confirm && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{confirm}</Callout>}

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="دفعات الاستيراد" value={<Num value={batches.length} kind="int" />} icon={<Import className="w-4 h-4" />} tone="blue" />
        <KpiCard label="إجمالي الصفوف المقروءة" value={<Num value={totals.rows} kind="int" />} icon={<PackageSearch className="w-4 h-4" />} tone="slate" />
        <KpiCard label="نسبة القبول" value={<Num value={acceptRate} dp={1} suffix="%" tone={acceptRate > 95 ? 'good' : 'auto'} />} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" context={`${totals.accepted} من ${totals.rows}`} />
        <KpiCard label="محجوزة إجمالاً" value={<Num value={totals.quarantined} kind="int" tone={totals.quarantined ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" />
        <KpiCard label="مكرّرات مطوية" value={<Num value={totals.duplicates} kind="int" tone="muted" />} icon={<Copy className="w-4 h-4" />} tone="purple" />
      </div>

      <Card className="shrink-0" title="دفعات الاستيراد" icon={<Import className="w-3.5 h-3.5" />} refId="FR-ATT-2 / FR-ATT-3" dense>
        <DataTable cols={batchCols} rows={batches} rowKey={(b) => b.id} selectedKey={selected.id} onRowClick={(b) => setSelectedId(b.id)} rowTone={(b) => b.status.startsWith('فشل') ? 'danger' : b.status === 'مكتمل بتحذيرات' ? 'warn' : undefined} footer countLabel="دفعة" />
      </Card>

      <Card
        title={<span>تقرير التنظيف — <Code className="text-blue-700">{selected.id}</Code></span>}
        icon={<Wrench className="w-3.5 h-3.5" />}
        refId="§5.3.3"
        className="min-h-[320px] flex-1"
        bodyClass="min-h-0 flex flex-col gap-3"
        actions={<>
          <Button variant="secondary" icon={<Download className="w-3 h-3" />} onClick={() => flash(`تم تجهيز تقرير التنظيف للدفعة ${selected.id} للتنزيل`)}>تنزيل تقرير التنظيف</Button>
          <Button variant="secondary" icon={<RotateCcw className="w-3 h-3" />} onClick={rerunBatch}>إعادة تشغيل الدفعة</Button>
        </>}
      >
        {selected.status.startsWith('فشل') && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="فشل الاستيراد — لا صفوف للتنظيف">
            الجهاز {selected.device} لم يستجب لجدولة السحب. هذه الدفعة صفر صف — راجع T-12 صحة الأجهزة لمعرفة مدة الصمت قبل إعادة المحاولة.
          </Callout>
        )}
        <div className="grid grid-cols-5 gap-2">
          <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">صفوف مقروءة</div><Num value={selected.rows} kind="int" bold className="text-base" /></div>
          <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">مكرّرات مطوية</div><Num value={selected.duplicates} kind="int" bold className="text-base" tone="muted" /></div>
          <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">محجوزة الآن</div><Num value={activeQuarantine.length} kind="int" bold className="text-base" tone={activeQuarantine.length ? 'bad' : 'good'} /></div>
          <div className="border border-blue-200 rounded p-2 bg-blue-50"><div className="micro">صفوف مُصلحة</div><Num value={report.repairedCount} kind="int" bold className="text-base" /></div>
          <div className="border border-emerald-200 rounded p-2 bg-emerald-50"><div className="micro">البصمات الناتجة</div><Num value={report.resultingPunches + releasedCount} kind="int" bold className="text-base" tone="total" /></div>
        </div>

        <Tabs tabs={TABS.map((t) => ({ ...t, badge: <Badge tone="slate" className="mr-1">{t.id === 'quarantine' ? activeQuarantine.length : t.id === 'repaired' ? report.repairedRows.length : report.dupRows.length}</Badge> }))} active={tab} onChange={setTab} />

        {tab === 'quarantine' && (
          activeQuarantine.length === 0 ? (
            <p className="text-[11px] text-slate-400 text-center py-6">لا صفوف محجوزة على هذه الدفعة{releasedCount > 0 ? ` — أُفرج عن ${releasedCount} صفاً` : ''}</p>
          ) : (
            <DataTable cols={qCols} rows={activeQuarantine} rowKey={(q) => q.id} stickyHead={false} footer countLabel="صف محجوز" />
          )
        )}
        {tab === 'repaired' && (
          report.repairedRows.length === 0
            ? <p className="text-[11px] text-slate-400 text-center py-6">لا صفوف أُصلح فيها اتجاه البصمة في هذه الدفعة</p>
            : <DataTable cols={rCols} rows={report.repairedRows} rowKey={(r) => r.id} stickyHead={false} footer countLabel="صف مُصلح" />
        )}
        {tab === 'dup' && (
          report.dupRows.length === 0
            ? <p className="text-[11px] text-slate-400 text-center py-6">لا تكرارات رُصدت في هذه الدفعة</p>
            : <>
                <DataTable cols={dCols} rows={report.dupRows} rowKey={(d) => d.id} stickyHead={false} />
                <RowCount n={selected.duplicates} label="تكرار طُوي إجمالاً (أعلاه عيّنة توضيحية)" />
              </>
        )}
      </Card>

      <Modal
        open={uploadOpen} onClose={() => setUploadOpen(false)} title="رفع ملف بصمة جديد" icon={<UploadCloud className="w-4 h-4" />} refId="FR-ATT-2"
        footer={<><Button variant="secondary" onClick={() => setUploadOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitUpload}>بدء المعالجة</Button></>}
      >
        <Field label="الجهاز المصدر" required>
          <Select value={uploadDevice} onChange={(e) => setUploadDevice(e.target.value)}>
            {DEVICES.map((d) => <option key={d.serial} value={d.serial}>{d.serial} — {siteById(d.siteId).name}{d.status === 'صامت' ? ' (صامت)' : ''}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="من تاريخ"><input type="date" value={uploadFrom} onChange={(e) => setUploadFrom(e.target.value)} className="fld fld-num" /></Field>
          <Field label="إلى تاريخ"><input type="date" value={uploadTo} onChange={(e) => setUploadTo(e.target.value)} className="fld fld-num" /></Field>
        </div>
        <Callout tone="blue" icon={<PackageSearch className="w-3.5 h-3.5" />}>النافذة تمتد عمداً لليوم التالي لالتقاط الشفتات الليلية العابرة لمنتصف الليل — §5.3.1.</Callout>
      </Modal>
    </Page>
  )
}
