import { useEffect, useState } from 'react'
import { RefreshCcwDot, Inbox, Clock, AlertTriangle, CheckCircle2, Wifi, CloudOff, GitCompareArrows, Database, ShieldAlert, HardDriveDownload, KeyRound } from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { SITES } from '../../data/core'
import { employeesBySite } from '../../data/employees'
import { seeded } from '../../lib/utils'

// ── screen scope ─────────────────────────────────────────────────────────
const SITE = SITES.find((s) => s.id === 'JPMC')!
const TODAY_TS = '2026-08-26 13:40'
/** §7.2 — default staleness window before the client must warn, not refuse. */
const STALE_WINDOW_DAYS = 7

function daysBetween(aISO: string, bISO: string) {
  const a = new Date(aISO.slice(0, 10) + 'T00:00:00').getTime()
  const b = new Date(bISO.slice(0, 10) + 'T00:00:00').getTime()
  return Math.round((a - b) / 86400000)
}

type RefDataset = { key: string; label: string; syncedAt: string; icon: React.ReactNode }
const REF_DATASETS_SEED: RefDataset[] = [
  { key: 'employees', label: 'الموظفون وشريحة الروستر', syncedAt: '2026-08-16 07:10', icon: <Database className="w-3.5 h-3.5" /> },
  { key: 'patterns', label: 'الأنماط', syncedAt: '2026-08-16 07:10', icon: <Database className="w-3.5 h-3.5" /> },
  { key: 'reasons', label: 'رموز الأسباب', syncedAt: '2026-08-24 09:15', icon: <Database className="w-3.5 h-3.5" /> },
  { key: 'holidays', label: 'العطل', syncedAt: '2026-08-01 08:00', icon: <Database className="w-3.5 h-3.5" /> },
]

type OutboxItem = { id: string; kind: string; label: string; capturedAt: string; sizeKb: number }
const OUTBOX_SEED: OutboxItem[] = [
  { id: 'OB-1', kind: 'كشف يومي', label: 'كشف السلامة العامة — 24/08', capturedAt: '2026-08-24 18:40', sizeKb: 42 },
  { id: 'OB-2', kind: 'كشف يومي', label: 'كشف التعدين شفت B — 25/08', capturedAt: '2026-08-25 18:52', sizeKb: 61 },
  { id: 'OB-3', kind: 'تعديل دوام', label: 'تعديل ساعات — رائد عتويل', capturedAt: '2026-08-25 19:10', sizeKb: 4 },
  { id: 'OB-4', kind: 'بصمة يدوية', label: 'بصمة يدوية — بطاقة 1042', capturedAt: '2026-08-26 06:05', sizeKb: 2 },
  { id: 'OB-5', kind: 'كشف يومي', label: 'كشف التعدين شفت A — 26/08', capturedAt: '2026-08-26 13:15', sizeKb: 58 },
]

const KIND_TONE: Record<string, 'blue' | 'purple' | 'slate'> = { 'كشف يومي': 'blue', 'تعديل دوام': 'purple', 'بصمة يدوية': 'slate' }

const SYNC_HISTORY: { time: string; title: string; body: string; tone: 'emerald' | 'red' | 'slate' }[] = [
  { time: '2026-08-25 19:02', title: 'مزامنة ناجحة', body: '14 عنصراً أُرسل — كشفان يوميان وتعديل ساعات وبصمات يدوية', tone: 'emerald' },
  { time: '2026-08-24 07:15', title: 'محاولة فاشلة', body: 'انقطاع الشبكة أثناء الطريق — الصادر بقي كما هو، أعيدت المحاولة تلقائياً لاحقاً', tone: 'red' },
  { time: '2026-08-23 18:40', title: 'مزامنة ناجحة', body: '9 عناصر — تعارض واحد اكتُشف وأُرسل لقائمة المراجعة', tone: 'emerald' },
  { time: '2026-08-21 06:50', title: 'مزامنة ناجحة — قبل التوجه للموقع', body: 'تحديث شريحة الروستر بالكامل — نافذة الاتصال الوحيدة كانت في المدينة', tone: 'slate' },
]

type Conflict = {
  id: string; jobNo: string; name: string; date: string
  localValue: number; localAt: string; localActor: string
  serverValue: number; serverAt: string; serverActor: string
  resolution: 'local' | 'server' | null
}

function buildConflicts(): Conflict[] {
  const rnd = seeded(9911)
  const pool = employeesBySite(SITE.id)
  return Array.from({ length: 4 }, (_, i) => {
    const e = pool[(i * 17 + 5) % pool.length]
    const localValue = 8 + Math.floor(rnd() * 6)
    const serverValue = localValue + (1 + Math.floor(rnd() * 4))
    return {
      id: `CFL-${i + 1}`, jobNo: e.jobNo, name: e.name, date: `2026-08-${18 + i}`,
      localValue, localAt: `2026-08-${19 + i} 07:2${i}`, localActor: 'المشرف الميداني — كشف محلي',
      serverValue, serverAt: `2026-08-${20 + i} 10:0${i}`, serverActor: 'مهندس القسم — تعديل مركزي',
      resolution: null,
    }
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [isOnline, setIsOnline] = useState(false)
  const [lastSync, setLastSync] = useState('2026-08-25 19:02')
  const [refDatasets, setRefDatasets] = useState<RefDataset[]>(REF_DATASETS_SEED)
  const [outbox, setOutbox] = useState<OutboxItem[]>(OUTBOX_SEED)
  const [conflicts, setConflicts] = useState<Conflict[]>(buildConflicts())
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'done'>('idle')
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    if (syncState !== 'syncing') return
    if (progress >= 100) {
      setSyncState('done')
      setLastSync(TODAY_TS)
      setRefDatasets((prev) => prev.map((d) => ({ ...d, syncedAt: TODAY_TS })))
      setOutbox([])
      return
    }
    const t = setTimeout(() => setProgress((p) => Math.min(100, p + 20)), 220)
    return () => clearTimeout(t)
  }, [syncState, progress])

  useEffect(() => {
    if (syncState !== 'done') return
    const t = setTimeout(() => setSyncState('idle'), 2200)
    return () => clearTimeout(t)
  }, [syncState])

  function startSync() {
    if (!isOnline || syncState === 'syncing') return
    setSyncState('syncing')
    setProgress(0)
  }
  function resolve(id: string, choice: 'local' | 'server') {
    setConflicts((prev) => prev.map((c) => (c.id === id ? { ...c, resolution: choice } : c)))
  }

  const rosterAge = daysBetween(TODAY_TS, refDatasets.find((d) => d.key === 'employees')!.syncedAt)
  const stale = rosterAge > STALE_WINDOW_DAYS
  const openConflicts = conflicts.filter((c) => !c.resolution).length

  const outboxCols: Col<OutboxItem>[] = [
    { key: 'kind', header: 'النوع', render: (r) => <Badge tone={KIND_TONE[r.kind] ?? 'slate'}>{r.kind}</Badge> },
    { key: 'label', header: 'العنصر', render: (r) => <span className="text-slate-700">{r.label}</span> },
    { key: 'at', header: 'وقت الالتقاط', render: (r) => <span className="num text-slate-500">{r.capturedAt}</span> },
    { key: 'size', header: 'الحجم', numeric: true, render: (r) => <Num value={r.sizeKb} kind="int" suffix=" KB" />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.sizeKb, 0)} kind="int" suffix=" KB" tone="total" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<RefreshCcwDot className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع"><span className="text-xs font-bold text-slate-800">{SITE.name} — {SITE.geo}</span></Control>
          <Control label="محاكاة الاتصال — للعرض فقط">
            <Segmented touch value={isOnline ? 'on' : 'off'} onChange={(v) => setIsOnline(v === 'on')}
              options={[{ value: 'off', label: 'دون اتصال', icon: <CloudOff className="w-3.5 h-3.5" /> }, { value: 'on', label: 'متصل', icon: <Wifi className="w-3.5 h-3.5" /> }]} />
          </Control>
        </>
      }
      actions={
        <Button variant="primary" touch icon={<RefreshCcwDot className={syncState === 'syncing' ? 'w-4 h-4 animate-spin' : 'w-4 h-4'} />}
          disabled={!isOnline || syncState === 'syncing'} onClick={startSync}>
          {syncState === 'syncing' ? `جارٍ المزامنة… ${progress}%` : syncState === 'done' ? 'اكتملت المزامنة' : 'مزامنة الآن'}
        </Button>
      }
    >
      {syncState === 'syncing' && (
        <div className="h-1.5 w-full bg-slate-200 rounded overflow-hidden shrink-0">
          <div className="h-full bg-blue-600 transition-all duration-200" style={{ width: `${progress}%` }} />
        </div>
      )}

      {!isOnline && (
        <Callout tone="blue" icon={<CloudOff className="w-4 h-4" />} title="لا يوجد اتصال الآن" className="shrink-0">
          الحالة أدناه محفوظة من آخر اتصال — «مزامنة الآن» ستُفعَّل تلقائياً حال توفر الشبكة. الالتقاط على T-10 يستمر بلا تعطيل.
        </Callout>
      )}

      {stale && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title={`شريحة الروستر المخزّنة قديمة — منذ ${rosterAge} يوماً`} className="shrink-0">
          التعبئة المقترحة على شاشة الالتقاط (T-10) ستظهر باهتة بعمرها بدل تطبيقها تلقائياً. الالتقاط لا يتوقف: السجلات الجديدة تُحفظ بعلم «يدوي» بدل «مقترح» وتُعاد مطابقتها مع الخادم عند المزامنة — أي تعارض ينتقل لقائمة المراجعة أدناه بدل تجاهله (<RefTag>§7.2</RefTag>). زامن قبل التوجه إلى الموقع، فهذه هي اللحظة الوحيدة التي يكون فيها التحذير قابلاً للتنفيذ.
        </Callout>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عمق الصادر" value={<Num value={outbox.length} kind="int" tone={outbox.length ? 'bad' : 'good'} />} icon={<Inbox className="w-4 h-4" />} tone="red" context="عناصر بانتظار الإرسال" />
        <KpiCard label="آخر مزامنة ناجحة" value={<span className="num text-lg">{lastSync}</span>} icon={<Clock className="w-4 h-4" />} tone="blue" context="بتوقيت آخر اتصال" />
        <KpiCard label="عمر شريحة الروستر" value={<Num value={rosterAge} kind="int" suffix=" يوم" tone={stale ? 'bad' : 'good'} />} icon={<ShieldAlert className="w-4 h-4" />} tone={stale ? 'amber' : 'emerald'} context={`سقف التقادم ${STALE_WINDOW_DAYS} أيام — §7.2`} />
        <KpiCard label="تعارضات بانتظار المراجعة" value={<Num value={openConflicts} kind="int" tone={openConflicts ? 'bad' : 'good'} />} icon={<GitCompareArrows className="w-4 h-4" />} tone="purple" context="محلي ↔ خادم" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        <Card title="حداثة البيانات المرجعية المخزَّنة" icon={<Database className="w-3.5 h-3.5" />} refId="§7.2">
          <div className="grid grid-cols-2 gap-2">
            {refDatasets.map((d) => {
              const age = daysBetween(TODAY_TS, d.syncedAt)
              const bad = age > STALE_WINDOW_DAYS
              return (
                <div key={d.key} className={`border rounded p-2 flex items-start justify-between gap-2 ${bad ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-700 truncate">{d.label}</div>
                    <div className="num text-[10px] text-slate-500">{d.syncedAt}</div>
                  </div>
                  <Badge tone={bad ? 'amber' : 'emerald'}>{bad ? `قديم — ${age}ي` : 'حديث'}</Badge>
                </div>
              )
            })}
          </div>
        </Card>

        <Card title="عمق الصادر — العناصر المعلَّقة" icon={<Inbox className="w-3.5 h-3.5" />} bodyClass="p-0">
          <DataTable touch cols={outboxCols} rows={outbox} rowKey={(r) => r.id} footer countLabel="عنصر"
            empty={<span className="flex items-center gap-1.5 justify-center text-emerald-600"><CheckCircle2 className="w-4 h-4" />لا عناصر معلَّقة — الصادر فارغ</span>} />
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        <Card title="سجل عمليات المزامنة الأخيرة" icon={<Clock className="w-3.5 h-3.5" />} bodyClass="p-3">
          <Timeline items={SYNC_HISTORY.map((h) => ({ time: h.time, title: h.title, body: h.body, tone: h.tone }))} />
        </Card>
        <Card title="لماذا الصادر مقدَّس والمخزن المؤقت قابل للإتلاف" icon={<HardDriveDownload className="w-3.5 h-3.5" />} refId="§7.2" bodyClass="p-2.5">
          <ul className="space-y-1.5 text-[11px] text-slate-600">
            <li className="flex items-start gap-1.5"><HardDriveDownload className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />التقاط تابلت المشرف لا يغطيه RPO — الصادر (outbox) يُكتب أولاً ويُزامَن أولاً في مخزن منفصل عن ذاكرة العرض المؤقتة.</li>
            <li className="flex items-start gap-1.5"><Database className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />تخزين iPadOS للـ PWA قد يُفرغه النظام تحت ضغط المساحة — لذلك تُعامَل نسخة البيانات المرجعية كقابلة للإتلاف ويُعاد بناؤها من الخادم، بعكس الصادر.</li>
            <li className="flex items-start gap-1.5"><KeyRound className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />كل أمر يحمل مفتاح تكرار (idempotency key) — إعادة المحاولة بعد انقطاع لا تُنتج ازدواجية عند إعادة التشغيل.</li>
          </ul>
        </Card>
      </div>

      <Card title="تعارضات بانتظار المراجعة" icon={<GitCompareArrows className="w-3.5 h-3.5" />} refId="§7.2 — لا last-writer-wins" className="flex-1 min-h-0" bodyClass="overflow-y-auto">
        {conflicts.length === 0 ? (
          <div className="text-center text-xs text-slate-400 py-6">لا تعارضات حالياً</div>
        ) : (
          <div className="space-y-2">
            {conflicts.map((c) => (
              <div key={c.id} className="border border-slate-200 rounded overflow-hidden">
                <div className="flex items-center justify-between gap-2 bg-slate-50 px-2.5 py-1.5 border-b border-slate-200">
                  <span className="text-xs font-bold text-slate-800">{c.name} — <Code>{c.jobNo}</Code></span>
                  <span className="flex items-center gap-2">
                    <span className="num text-[11px] text-slate-500">{c.date}</span>
                    {c.resolution ? <Badge tone="emerald" dot>تم الحل — اعتماد {c.resolution === 'local' ? 'المحلي' : 'الخادم'}</Badge> : <Badge tone="red" dot>بانتظار القرار</Badge>}
                  </span>
                </div>
                <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-200">
                  <button onClick={() => resolve(c.id, 'local')}
                    className={`text-right p-2.5 min-h-[64px] transition ${c.resolution === 'local' ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                    <div className="text-[10px] text-slate-500 font-semibold mb-0.5">القيمة المحلية — من الجهاز</div>
                    <div className="flex items-center justify-between gap-2">
                      <Num value={c.localValue} kind="hours" suffix=" h" bold />
                      <span className={`inline-flex items-center justify-center rounded border text-[11px] font-bold px-2 min-h-[36px] ${c.resolution === 'local' ? 'bg-emerald-600 text-white border-transparent' : 'bg-white text-slate-700 border-slate-300'}`}>اعتماد المحلي</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">{c.localActor} — <span className="num">{c.localAt}</span></div>
                  </button>
                  <button onClick={() => resolve(c.id, 'server')}
                    className={`text-right p-2.5 min-h-[64px] transition ${c.resolution === 'server' ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                    <div className="text-[10px] text-slate-500 font-semibold mb-0.5">قيمة الخادم — مركزي</div>
                    <div className="flex items-center justify-between gap-2">
                      <Num value={c.serverValue} kind="hours" suffix=" h" bold />
                      <span className={`inline-flex items-center justify-center rounded border text-[11px] font-bold px-2 min-h-[36px] ${c.resolution === 'server' ? 'bg-emerald-600 text-white border-transparent' : 'bg-white text-slate-700 border-slate-300'}`}>اعتماد الخادم</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">{c.serverActor} — <span className="num">{c.serverAt}</span></div>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </Page>
  )
}
