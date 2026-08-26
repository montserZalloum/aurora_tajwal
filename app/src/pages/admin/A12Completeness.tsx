import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ShieldAlert, CircleSlash2, Shuffle, FileQuestion, ArrowDownUp, ExternalLink,
  CheckCircle2, Lock, Unlock, ListFilter, RefreshCw,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import type { Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { SCREENS } from '../../nav/screens'

// ── module-level fake data — deterministic, no Math.random() ────────────────

type Category = 'فجوة' | 'التباس' | 'افتراض ناقص' | 'انعكاس علاوة'
type Severity = 'عالية' | 'متوسطة' | 'منخفضة'

type Finding = {
  id: string
  category: Category
  severity: Severity
  ruleKind: string
  entity: string
  period: string
  what: string
  ruleRef: string
  screenId: string
  blocksClose: boolean
  acknowledgeable?: boolean
  ackNote?: string
}

const CLOSE_PERIOD = 'آب 2026'

const FINDINGS: Finding[] = [
  // ── فجوات — |matches| = 0 for a rule_kind × cohort ─────────────────────
  { id: 'F-01', category: 'فجوة', severity: 'عالية', ruleKind: 'ot_authorization', entity: 'مقطوع · الشت داون · قسم السقالات', period: CLOSE_PERIOD, what: 'لا توجد قاعدة تفويض إضافي تُغطّي هذا القطاع رغم كونه مؤهلاً للإضافي', ruleRef: '§4.6 · FR-ATT-6', screenId: 'A-10', blocksClose: true },
  { id: 'F-02', category: 'فجوة', severity: 'متوسطة', ruleKind: 'queue_sla', entity: 'طابور: استحالة جغرافية (geographic_implausibility)', period: CLOSE_PERIOD, what: 'نوع طابور مفعَّل في الفحص التلقائي لكنه بلا مهلة SLA أو جهة تصعيد', ruleRef: '§5.6', screenId: 'A-19', blocksClose: true },
  { id: 'F-03', category: 'فجوة', severity: 'عالية', ruleKind: 'correction_policy', entity: 'العقد التجاري CNT-2026-045 — العطارات للطاقة', period: CLOSE_PERIOD, what: 'لا سياسة تصحيح مرتبطة بالعقد — يمنع ترحيل أي تصحيح فاتورة صادرة', ruleRef: 'FR-BIL-1 · PRD-INV-19', screenId: 'A-1', blocksClose: true },
  { id: 'F-04', category: 'فجوة', severity: 'عالية', ruleKind: 'pay_model', entity: 'يوميات · AMCO — قسم الإعاشة (مستحدَث)', period: CLOSE_PERIOD, what: 'قسم جديد لم يُستهدف بأي قاعدة أجر من الطبقة 3 — سيوقف المحلل التشغيل عند أول موظف فيه', ruleRef: '§4.6', screenId: 'A-10', blocksClose: true },
  { id: 'F-05', category: 'فجوة', severity: 'منخفضة', ruleKind: 'holiday_allowance', entity: 'مقطوع · مشروع الغاز', period: 'دائم', what: 'لا قاعدة بدل عطلة صريحة — التصرف الحالي هو السقوط للافتراضي العام، غير موثَّق لهذا الموقع', ruleRef: 'BR-8 · BR-22', screenId: 'A-10', blocksClose: false },

  // ── التباسات — تعادل بالنطاق والأولوية ───────────────────────────────
  { id: 'F-06', category: 'التباس', severity: 'عالية', ruleKind: 'ot_rule', entity: 'يوميات · المثلث الذهبي', period: CLOSE_PERIOD, what: '«قاعدة الموقع» و«قاعدة التاغ: مؤهَّل للإضافي» تتعادلان على نطاق=موقع وأولوية=10 — المحلل يوقف التشغيل عند هذا القطاع (§4.2)', ruleRef: '§4.2 · AmbiguousRuleResolution', screenId: 'A-10', blocksClose: true },
  { id: 'F-07', category: 'التباس', severity: 'عالية', ruleKind: 'rest_day_multiplier', entity: 'شفتات · الفوسفات — الشيدية', period: CLOSE_PERIOD, what: '«قاعدة الموقع» واتفاقية عمل جماعية مسجَّلة كقاعدة منفصلة — كلتاهما بأولوية 20 على نفس النطاق', ruleRef: '§4.2 · D5', screenId: 'A-10', blocksClose: true },
  { id: 'F-08', category: 'التباس', severity: 'متوسطة', ruleKind: 'leave_policy', entity: 'إجازة مرضية — شريحتا 2 و3', period: 'دائم', what: 'الشريحتان [8–14] و[10–16] متداخلتان — جدول الشرائح يجب أن يكون متصلاً بلا تداخل ضمن نفس نوع الشرط', ruleRef: '§4.6 · FR-PAY-15', screenId: 'A-7', blocksClose: true },
  { id: 'F-09', category: 'التباس', severity: 'منخفضة', ruleKind: 'billing_recognition', entity: 'عطلة عيد الأضحى — عميل AMCO', period: 'دائم', what: 'قاعدتا اعتراف/عدم اعتراف بنفس الأولوية على نفس العقد — لا تؤثر على كشف آب لكنها تحجب فوترة العطلة القادمة', ruleRef: 'FR-FRI-11', screenId: 'A-8', blocksClose: false },

  // ── افتراضات ناقصة — بارامتر بلا قيمة وبلا افتراضي (الضمانة 1) ──────────
  { id: 'F-10', category: 'افتراض ناقص', severity: 'عالية', ruleKind: 'daily_wage.day_divisor', entity: 'يوميات · المثلث الذهبي — قسم المناولة', period: CLOSE_PERIOD, what: 'المعامل day_divisor بلا قيمة مُدخلة وبلا افتراضي مسجَّل — القالب لا يمكن حسابه', ruleRef: '§4.4 G1 · BR-3', screenId: 'A-10', blocksClose: true },
  { id: 'F-11', category: 'افتراض ناقص', severity: 'عالية', ruleKind: 'all_or_prorate.threshold_hours', entity: 'مقطوع · التضامن — قسم الجودة (عقد جديد)', period: CLOSE_PERIOD, what: 'عتبة ساعات all_or_prorate فارغة — لا يمكن تحديد الاستحقاق الكامل من التناسب', ruleRef: '§4.4 G1', screenId: 'A-10', blocksClose: true },
  { id: 'F-12', category: 'افتراض ناقص', severity: 'متوسطة', ruleKind: 'grace_policy.lateness_grace_minutes', entity: 'شفتات · العطارات', period: CLOSE_PERIOD, what: 'القاعدة موجودة والحقل فارغ صراحة — لا يوجد افتراضي يغطّيه لأن الموقع له نمط شفتات مخصَّص', ruleRef: '§4.4 G1 · FR-ATT-14', screenId: 'A-10', blocksClose: true },
  { id: 'F-13', category: 'افتراض ناقص', severity: 'منخفضة', ruleKind: 'allowance_proration.rounding_dp', entity: 'مقطوع · مشروع الغاز — قسم الأمن الصناعي (مستحدَث)', period: 'دائم', what: 'خانة التقريب rounding_dp غير محدَّدة على القسم الجديد — يسقط للقيمة العامة 2 دون تسجيل صريح', ruleRef: 'BR-11', screenId: 'A-10', blocksClose: false },

  // ── انعكاس العلاوات — علاوة ليست أعلى من السعر الذي يجب أن تتجاوزه ───────
  { id: 'F-14', category: 'انعكاس علاوة', severity: 'عالية', ruleKind: 'rest_day_multiplier', entity: 'مقطوع · الشت داون', period: CLOSE_PERIOD, what: 'سعر ساعة الراحة المحسوب 1.500 د.أ أقل من السعر الأساسي المسجَّل 1.750 د.أ لنفس القطاع', ruleRef: 'PRD-INV-16 · BR-3', screenId: 'A-10', blocksClose: true },
  { id: 'F-15', category: 'انعكاس علاوة', severity: 'عالية', ruleKind: 'ph_multiplier', entity: 'يوميات · المثلث الذهبي', period: CLOSE_PERIOD, what: 'سعر ساعة العطلة الرسمية المحسوب 1.900 د.أ أقل من سعر الإضافي العادي المسجَّل 2.050 د.أ', ruleRef: 'PRD-INV-16 · BR-25', screenId: 'A-10', blocksClose: true },
  {
    id: 'F-16', category: 'انعكاس علاوة', severity: 'متوسطة', ruleKind: 'ot_rule.flat_per_hour', entity: 'شفتات/يوميات · الشيدية، الفوسفات، الغاز', period: CLOSE_PERIOD,
    what: 'سعر الإضافي الثابت 1.000 د.أ أقل من السعر الأساسي 1.750 د.أ — شرط تعاقدي متفاوَض عليه صراحة، وليس خطأ إدخال',
    ruleRef: '§4.6 · PRD-INV-16', screenId: 'A-10', blocksClose: true, acknowledgeable: true,
    ackNote: 'مسموح بموجب §4.6: «سعر إضافي ثابت متفاوَض عليه دون الأساسي شرط تجاري حقيقي» — يتطلب إقراراً صريحاً موثَّقاً بدل رفض تلقائي.',
  },
  { id: 'F-17', category: 'انعكاس علاوة', severity: 'عالية', ruleKind: 'premium_denominator', entity: 'شهري ثابت · التضامن — خط الإنتاج 2', period: CLOSE_PERIOD, what: 'مقام العلاوة المُدخل 10 أكبر من المقام الأساسي 8 — ينتهك premium_denominator ≤ basic_denominator', ruleRef: 'PRD-INV-16 · BR-3', screenId: 'A-10', blocksClose: true },
]

type KpiTone = 'blue' | 'emerald' | 'red' | 'amber' | 'purple' | 'slate' | 'orange' | 'cyan'

const CATEGORIES: { key: Category; label: string; icon: typeof CircleSlash2; tone: KpiTone; hint: string }[] = [
  { key: 'فجوة', label: 'فجوات', icon: CircleSlash2, tone: 'red', hint: '|matches| = 0 — لا توجد قاعدة من هذا النوع لهذا القطاع' },
  { key: 'التباس', label: 'التباسات', icon: Shuffle, tone: 'orange', hint: 'قاعدتان فأكثر تتعادلان على نفس النطاق والأولوية — تعادل §4.2 نفسه وقت التشغيل' },
  { key: 'افتراض ناقص', label: 'افتراضات ناقصة', icon: FileQuestion, tone: 'amber', hint: 'معامل بلا قيمة وبلا افتراضي — الضمانة 1: كل معامل يُشحَن بقيمة' },
  { key: 'انعكاس علاوة', label: 'انعكاس العلاوات', icon: ArrowDownUp, tone: 'purple', hint: 'سعر علاوة محسوب لا يتجاوز السعر الذي يُفترض أن يتجاوزه' },
]

const SEVERITY_TONE: Record<Severity, Tone> = { 'عالية': 'red', 'متوسطة': 'amber', 'منخفضة': 'slate' }

function screenLabel(id: string) {
  const s = SCREENS.find((x) => x.id === id)
  return s ? `${s.id} — ${s.titleAr}` : id
}
function screenPath(id: string) {
  return SCREENS.find((x) => x.id === id)?.path ?? '/'
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const nav = useNavigate()
  const [onlyBlocking, setOnlyBlocking] = useState(false)
  const [category, setCategory] = useState<Category | 'الكل'>('الكل')
  const [acked, setAcked] = useState<Record<string, boolean>>({})
  const [lastRun, setLastRun] = useState('2026-08-26 06:00')
  const [running, setRunning] = useState(false)
  const [justRan, setJustRan] = useState(false)

  useEffect(() => {
    if (!justRan) return
    const t = window.setTimeout(() => setJustRan(false), 4000)
    return () => window.clearTimeout(t)
  }, [justRan])

  function rerunCheck() {
    setRunning(true)
    window.setTimeout(() => {
      setRunning(false)
      setLastRun('2026-08-26 — الآن')
      setJustRan(true)
    }, 700)
  }

  const effectiveBlocks = (f: Finding) => (f.acknowledgeable && acked[f.id] ? false : f.blocksClose)

  const findings = useMemo(() => FINDINGS.filter((f) => {
    if (category !== 'الكل' && f.category !== category) return false
    if (onlyBlocking && !effectiveBlocks(f)) return false
    return true
  }), [category, onlyBlocking, acked])

  const blockingCount = FINDINGS.filter((f) => effectiveBlocks(f)).length
  const totalCount = FINDINGS.length
  const closeBlocked = blockingCount > 0

  const cols: Col<Finding>[] = [
    {
      key: 'entity', header: 'الكيان', width: '24%', render: (f) => (
        <span className="block">
          <span className="font-semibold block">{f.entity}</span>
          <Code className="text-[9px] text-slate-400">{f.ruleKind}</Code>
        </span>
      ),
    },
    {
      key: 'what', header: 'ما الناقص', width: '34%', render: (f) => (
        <span className="text-[11px] leading-snug text-slate-600 block">
          {f.what}
          {f.acknowledgeable && f.ackNote && <span className="block mt-1 text-[10px] text-purple-600 bg-purple-50 border border-purple-200 rounded px-1.5 py-1">{f.ackNote}</span>}
        </span>
      ),
    },
    { key: 'severity', header: 'الخطورة', render: (f) => <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge> },
    { key: 'period', header: 'النطاق', render: (f) => <Badge tone={f.period === 'دائم' ? 'slate' : 'blue'}>{f.period}</Badge> },
    {
      key: 'blocks', header: 'يحجب الإقفال', render: (f) => effectiveBlocks(f)
        ? <Badge tone="red" dot>حاجب</Badge>
        : f.acknowledgeable ? <Badge tone="emerald">مُقَرّ — غير حاجب</Badge> : <Badge tone="slate">غير حاجب</Badge>,
    },
    { key: 'ref', header: 'المرجع', render: (f) => <RefTag>{f.ruleRef}</RefTag> },
    { key: 'screen', header: 'الشاشة المصلحة', render: (f) => <Badge tone="blue">{screenLabel(f.screenId)}</Badge>, width: '170px' },
    {
      key: 'actions', header: '', render: (f) => (
        <div className="flex items-center gap-1.5">
          {f.acknowledgeable && !acked[f.id] && (
            <Button variant="secondary" onClick={() => setAcked((p) => ({ ...p, [f.id]: true }))}>إقرار صريح</Button>
          )}
          <Button variant="primary" icon={<ExternalLink className="w-3 h-3" />} onClick={() => nav(screenPath(f.screenId))}>افتح المحرّر</Button>
        </div>
      ), width: '190px',
    },
  ]

  return (
    <Page screen={screen} icon={<ShieldAlert className="w-4 h-4" />}
      actions={
        <Button variant="secondary" icon={<RefreshCw className={running ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />} onClick={rerunCheck} disabled={running}>
          {running ? 'جارٍ الفحص…' : 'إعادة تشغيل الفحص'}
        </Button>
      }
      toolbar={
        <>
          <Control label="التصنيف">
            <select value={category} onChange={(e) => setCategory(e.target.value as Category | 'الكل')} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
              <option value="الكل">الكل</option>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </Control>
          <Toggle checked={onlyBlocking} onChange={setOnlyBlocking} label="ما الذي يحجب إقفال آب 2026؟" />
          <span className="text-[11px] text-slate-500 flex items-center gap-1">
            <ListFilter className="w-3.5 h-3.5" />
            <Num value={findings.length} kind="int" bold /> من <Num value={totalCount} kind="int" /> بنداً
          </span>
          <span className="text-[10px] text-slate-400 mr-auto">آخر تشغيل للفحص: <span className="num">{lastRun}</span></span>
        </>
      }
    >
      {justRan && (
        <Callout tone="blue" icon={<CheckCircle2 className="w-4 h-4" />} title="اكتمل إعادة تشغيل الفحص">
          أُعيد تقييم كل الأنواع الأربعة على مجموعة القواعد النشطة — النتائج أعلاه محدَّثة الآن.
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="بنود حاجبة للإقفال" value={<span><Num value={blockingCount} kind="int" tone="bad" bold /> / <Num value={totalCount} kind="int" /></span>} icon={closeBlocked ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5" />} tone={closeBlocked ? 'red' : 'emerald'} context={closeBlocked ? `إقفال ${CLOSE_PERIOD} محجوب` : `إقفال ${CLOSE_PERIOD} غير محجوب`} />
        {CATEGORIES.map((c) => (
          <KpiCard key={c.key} label={c.label} value={<Num value={FINDINGS.filter((f) => f.category === c.key).length} kind="int" bold />} icon={<c.icon className="w-5 h-5" />} tone={c.tone} context={<span><Num value={FINDINGS.filter((f) => f.category === c.key && effectiveBlocks(f)).length} kind="int" /> حاجب</span>} />
        ))}
      </div>

      <Callout className="shrink-0" tone={closeBlocked ? 'red' : 'emerald'} icon={closeBlocked ? <ShieldAlert className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />} title={closeBlocked ? `إقفال ${CLOSE_PERIOD} محجوب — قائمة الحاجب ليست فارغة` : `لا شيء يحجب إقفال ${CLOSE_PERIOD}`} right={<RefTag>§4.6</RefTag>}>
        فحص الاكتمال يعمل عند تفعيل أي إصدار قواعد ويثبت أن لكل حالة قاعدة واحدة بالضبط من كل نوع — يرفض الفجوات والتعادلات معاً قبل تشغيل الرواتب لا بعده. طالما بقي بند واحد «حاجب» هنا، لا يمكن اعتماد إقفال {CLOSE_PERIOD}.
      </Callout>

      {CATEGORIES.map((c) => {
        const rows = findings.filter((f) => f.category === c.key)
        if (category !== 'الكل' && category !== c.key) return null
        return (
          <Card
            key={c.key}
            title={<span className="flex items-center gap-1.5"><c.icon className="w-3.5 h-3.5" />{c.label}</span>}
            refId="§4.6"
            actions={<Badge tone={c.tone} mono>{rows.length}</Badge>}
            footer={<span className="text-[10px] text-slate-500">{c.hint}</span>}
            dense
          >
            <DataTable
              cols={cols}
              rows={rows}
              rowKey={(f) => f.id}
              rowTone={(f) => effectiveBlocks(f) ? 'danger' : f.acknowledgeable ? 'ok' : undefined}
              empty="لا بنود ضمن هذا التصنيف بعد الفلترة الحالية"
              footer
              countLabel="بند"
            />
          </Card>
        )
      })}
    </Page>
  )
}
