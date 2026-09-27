import { useMemo, useState } from 'react'
import { Route, RotateCcw, Save, CheckCircle2, Info, MapPinned, XCircle } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'
import { refusalOf } from '../../lib/api-errors'
import { useFlash } from '../../lib/use-flash'
import { useSaveTravelMatrix, useTravelMatrix } from '../../api/devices'
import { useSites } from '../../api/org'
import type { SiteRow } from '../../api/org'

/**
 * A-20 «مصفوفة أزمنة التنقّل» — the travel-time matrix, wired to
 * `GET /travel-matrix` and `PUT /travel-matrix` (P3-T18; FR-ATT-5).
 *
 * Four rules this screen exists to keep:
 *
 *   THE MATRIX IS THE SERVER'S. Every cell value and every coverage KPI comes
 *   from `TravelMatrixResponse` — a pair with no row is «not evaluated» and its
 *   cell renders EMPTY, never 0 and never a local default (carried-forward 39:
 *   `minimum_minutes` is `int().min(0)`, so 0 is a legal threshold meaning «no
 *   minimum», a different fact from «never evaluated»).
 *
 *   A PAIR IS ONE FACT. The grid renders each unordered pair twice; an edit to
 *   either mirrored cell is ONE pending edit (`edits` is keyed by the sorted
 *   pair), and the save sends each pair once, in one direction —
 *   `putTravelMatrixSchema`'s superRefine refuses both directions in one body.
 *
 *   THE SAVE PREVIEWS FIRST (CONVENTIONS §4). `useSaveTravelMatrix` PUTs the
 *   identical pairs with `preview: true`, then commits with `preview: false`;
 *   on commit the matrix read invalidates and the mirrored cell comes back from
 *   the server, not from local state.
 *
 *   THE VERDICTS ARE NOT COMPUTED HERE. `geographic_implausibility` items are
 *   raised by the server's check into the review queue (T-7 owns that list);
 *   this screen's job stops at the threshold the check reads, so the old
 *   client-side detections table is gone.
 */

function pairKey(a: string, b: string) {
  return [a, b].sort().join('|')
}

/**
 * R2-002-class fix (rules-engine QA run 02 sweep, orchestrator-confirmed 27 Sep 2026):
 * the matrix's own rows AND columns — every site this screen can edit a pair for —
 * used to be `@tajwal/seed-data`'s `SITES`, so every PUT this screen could ever send
 * carried a fake `site_a`/`site_b` (`putTravelMatrixSchema`'s `site_a`/`site_b: id`,
 * `packages/contracts/src/attendance/device.ts`). Now `useSites()` — the same live
 * list RE-003/A-10/A-17 read — and `SiteRow.tone` is a free `string | null` (not the
 * seed package's closed `Tone` union), so the dot's colour falls back rather than
 * assuming every live tone string is one `DOT` happens to have a key for.
 */
const DOT: Record<string, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  cyan: 'bg-cyan-500', orange: 'bg-orange-500', pink: 'bg-pink-500', red: 'bg-red-500', slate: 'bg-slate-400',
}
function dotClassFor(tone: string | null): string {
  return DOT[tone ?? ''] ?? 'bg-slate-400'
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const matrixQuery = useTravelMatrix()
  const saveMatrix = useSaveTravelMatrix()
  // The matrix's own axis, live — see the fix note above `DOT`. Unpaged, the same
  // `OPTION_PAGE` (500-row) convention every other picker/grid of "every X" uses.
  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites])
  const siteIdByCode = useMemo(() => new Map(sites.map((s) => [s.code, s.id])), [sites])
  // One entry per EDITED unordered pair — editing either mirrored cell lands here.
  const [edits, setEdits] = useState<Record<string, number>>({})
  const [notice, setNotice] = useState<string | null>(null)

  const { message: toast, flash } = useFlash(2400)

  // Derived during render: the server's rows keyed by unordered pair. Small (≤ 28
  // rows over the eight live sites), so no memo is warranted.
  const servedMinutes: Record<string, number> = {}
  for (const row of matrixQuery.data?.rows ?? []) {
    servedMinutes[pairKey(row.site_a_id, row.site_b_id)] = row.minimum_minutes
  }
  const totals = matrixQuery.data?.totals

  /** The shown value: a pending edit wins, then the server, then EMPTY (not evaluated). */
  function cellValue(a: string, b: string): number | undefined {
    const key = pairKey(a, b)
    return edits[key] ?? servedMinutes[key]
  }

  function editPair(a: string, b: string, raw: string) {
    setEdits((prev) => {
      const key = pairKey(a, b)
      const next = { ...prev }
      if (raw === '') delete next[key]
      else next[key] = Math.max(0, Math.min(1440, Math.trunc(Number(raw) || 0)))
      return next
    })
  }

  const pendingCount = Object.keys(edits).length

  function save() {
    // `pairKey` sorts, so the split lands already ordered — each pair sent once,
    // in one direction, never both (PD-114).
    const pairs = Object.entries(edits).map(([key, minutes]) => {
      const [a, b] = key.split('|')
      return { site_a: a ?? '', site_b: b ?? '', minimum_minutes: minutes }
    })
    if (pairs.length === 0) return
    setNotice(null)
    saveMatrix.mutate(pairs, {
      onSuccess: (result) => {
        setEdits({})
        flash(`اعتُمدت المصفوفة — ${result.totals.updated + result.totals.created} زوج محدّث`)
      },
      onError: (error) => setNotice(refusalOf(error)),
    })
  }

  /** Live nearest pair — over EVALUATED rows only; an unevaluated pair is not zero minutes away. */
  let nearest: { a: string; b: string; m: number } | null = null
  for (const row of matrixQuery.data?.rows ?? []) {
    if (!nearest || row.minimum_minutes < nearest.m) nearest = { a: row.site_a_id, b: row.site_b_id, m: row.minimum_minutes }
  }

  const cols: Col<SiteRow>[] = [
    {
      key: 'name', header: 'الموقع', sticky: true, width: '170px',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span className={cn('w-2 h-2 rounded-full shrink-0', dotClassFor(r.tone))} />
          <div className="min-w-0">
            <div className="font-bold text-slate-800 truncate">{r.name_ar}</div>
            <div className="text-[9px] text-slate-400 truncate">{r.geo_label ?? ''}</div>
          </div>
        </div>
      ),
    },
    ...sites.map((c): Col<SiteRow> => ({
      key: c.id,
      header: c.name_ar,
      align: 'center',
      width: '68px',
      render: (r) => {
        if (r.id === c.id) return <span className="text-slate-300">—</span>
        const value = cellValue(r.id, c.id)
        const edited = pairKey(r.id, c.id) in edits
        return (
          <input
            type="number"
            min={0}
            max={1440}
            step={1}
            value={value ?? ''}
            onChange={(e) => editPair(r.id, c.id, e.target.value)}
            className={cn(
              'num w-14 text-center text-[11px] font-bold border rounded px-1 py-0.5 bg-white',
              'focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500',
              edited ? 'border-blue-400 ring-1 ring-blue-300 bg-blue-50' : 'border-slate-200',
            )}
          />
        )
      },
    })),
  ]

  /**
   * A pair mention inside prose, by SITE CODE (`SiteRow.code` — 'CEM'/'SHD'/… — a short
   * business code, never the live `SiteRow.id`, which is a ULID this file has no
   * business hard-coding). Resolved through the live list before the lookup, so a
   * code that does not (yet) name a real site reads as «غير مقيَّمة», the same honest
   * answer an unevaluated pair gets — never a crash on a renamed or missing site.
   */
  function pairMention(codeA: string, codeB: string) {
    const idA = siteIdByCode.get(codeA)
    const idB = siteIdByCode.get(codeB)
    const m = idA && idB ? servedMinutes[pairKey(idA, idB)] : undefined
    return m === undefined
      ? <span className="font-bold text-slate-500 mx-1">غير مقيَّمة</span>
      : <Num value={m} kind="int" suffix=" دقيقة" bold className="mx-1" />
  }

  return (
    <Page
      screen={screen}
      icon={<Route className="w-4 h-4" />}
      actions={
        <>
          {toast && <span className="text-emerald-600 text-xs font-bold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} disabled={pendingCount === 0} onClick={() => setEdits({})}>تجاهل التعديلات</Button>
          <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} disabled={pendingCount === 0 || saveMatrix.isPending} onClick={save}>
            حفظ التعديلات{pendingCount > 0 ? ` (${pendingCount})` : ''}
          </Button>
        </>
      }
    >
      {notice && <Callout className="shrink-0" tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="رفض الخادم الإجراء">{notice}</Callout>}

      <Callout className="shrink-0" tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="تغذّي فحص الاستحالة، ولا تحظر أي بصمة" right={<RefTag>FR-ATT-5</RefTag>}>
        زوج من البصمات لموظف واحد في موقعين بفارق زمني أقصر من أدنى زمن تنقّل بينهما يُرفَع كتنبيه <b>استحالة جغرافية</b> إلى طابور المراجعة —
        سجلان جنبًا إلى جنب لبشري يقرر، وليس رفضًا آليًا؛ فقد يكون تبديل بطاقة أو انحراف ساعة جهاز، وقد يكون خطأً بريئًا. المواقع بلا إحداثيات
        لا تشارك في الفحص أساسًا. هذه المصفوفة <b>بيانات لا قاعدة برمجية</b> — حالة قطرانة (موقعان متجاوران فعليًا بفارق قصير) هي بالضبط التجاوُر
        المعقول الذي يجب ألا يُعلَّم خطأً، ولهذا كل خلية هنا قابلة للتعديل يدويًا حسب واقع الجغرافيا لا افتراض عام. الخلية الفارغة زوج
        <b> غير مقيَّم</b> — يتخطّاه الفحص بصمت — ولا تعني صفرًا.
      </Callout>

      <div className="shrink-0 grid grid-cols-3 md:grid-cols-6 gap-3">
        <KpiCard
          label="عدد المواقع"
          value={<Num value={sites.length} kind="int" />}
          icon={<MapPinned className="w-4 h-4" />}
          tone="blue"
          context={
            totals === undefined
              ? '—'
              : totals.sites_without_geo > 0
                ? <span><Num value={totals.sites_without_geo} kind="int" tone="bad" /> موقع بلا إحداثيات — لا يشارك في الفحص</span>
                : 'تشارك جميعها بإحداثيات'
          }
        />
        <KpiCard label="أزواج المصفوفة" value={<Num value={totals?.pairs_possible ?? 0} kind="int" />} icon={<Route className="w-4 h-4" />} tone="slate" context="متماثلة — تعديل خلية يُحدّث نظيرتها" />
        <KpiCard
          label="أزواج غير مقيَّمة"
          value={<Num value={totals?.pairs_not_evaluated ?? 0} kind="int" tone={(totals?.pairs_not_evaluated ?? 0) > 0 ? 'bad' : 'good'} />}
          icon={<Info className="w-4 h-4" />}
          tone={totals && totals.pairs_not_evaluated > 0 ? 'red' : 'emerald'}
          context="يتخطّاها الفحص بصمت — الهدف صفر"
        />
        <KpiCard label="محسوبة من الإحداثيات" value={<Num value={totals?.computed ?? 0} kind="int" />} icon={<Route className="w-4 h-4" />} tone="cyan" context="اشتقاق المسافة ÷ 70 كم/س" />
        <KpiCard label="معدّلة يدويًا" value={<Num value={totals?.edited ?? 0} kind="int" />} icon={<Route className="w-4 h-4" />} tone="purple" context="واقع الجغرافيا غلب الاشتقاق" />
        <KpiCard
          label="أقرب زوج مواقع"
          value={nearest ? <Num value={nearest.m} kind="int" suffix=" د" /> : '—'}
          icon={<Route className="w-4 h-4" />}
          tone="emerald"
          context={
            nearest
              ? `${siteById.get(nearest.a)?.name_ar ?? nearest.a} ↔ ${siteById.get(nearest.b)?.name_ar ?? nearest.b}`
              : 'لا أزواج مقيَّمة بعد'
          }
        />
      </div>

      <Card className="shrink-0" title="مصفوفة أدنى زمن تنقّل (دقيقة)" refId="FR-ATT-5" dense footer={<span className="text-[11px] text-slate-500">القطر فارغ عمدًا (نفس الموقع) — الخلية الفارغة زوج غير مقيَّم، والصفر حدّ أدنى قانوني معناه «لا حدّ». تعديل أي خلية يُحدِّث نظيرتها المتماثلة تلقائيًا. <RowCount n={sites.length} label="موقع" className="mr-1" /></span>}>
        <DataTable cols={cols} rows={sites} rowKey={(s) => s.id} />
      </Card>

      <Callout className="shrink-0" tone="slate" icon={<MapPinned className="w-3.5 h-3.5" />} title="ملاحظة جغرافية — موقعان مشتركا الإحداثية">
        <b>سمنترا (CEM)</b> و<b>الشت داون (SHD)</b> يقعان على نفس المجمّع الصناعي في الرشادية — الطفيلة، فأدنى زمن تنقّل بينهما
        {pairMention('CEM', 'SHD')} فقط، لا أكثر من عبور بوابة. وبالمثل
        <b> المثلث الذهبي (GLD)</b> و<b>AMCO</b> كلاهما في العقبة، بفارق
        {pairMention('GLD', 'AMCO')} فقط. أي مصفوفة عامة تفترض «نفس الشركة = موقع بعيد»
        كانت ستُنتج إنذارات كاذبة يوميًا لهؤلاء الموظفين — وهذا بالضبط سبب كون المصفوفة بيانات مُدخَلة يدويًا لا قاعدة عامة.
      </Callout>

      <Card className="shrink-0" title="تنبيهات الاستحالة الجغرافية الناتجة" refId="FR-ATT-5 · §5.3.5">
        <p className="text-[11px] text-slate-500 leading-relaxed">
          لا تُشتقّ الحالات هنا: فحص الاستحالة الجغرافية يعمل على الخادم حسب هذه المصفوفة، ويرفع ما يجده إلى طابور المراجعة
          <b> T-7 «طوابير المراجعة»</b> بسجلّي البصمتين جنبًا إلى جنب وقرار «مُقَرّ به / صُحِّح» لبشري. أي زوج غير مقيَّم أعلاه هو
          زوج يتخطّاه الفحص بصمت — وهذا سبب كون «أزواج غير مقيَّمة» الرقم الذي توجده هذه الشاشة لتصفيره.
        </p>
      </Card>
    </Page>
  )
}
