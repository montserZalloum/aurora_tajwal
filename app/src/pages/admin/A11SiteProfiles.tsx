import { useState } from 'react'
import {
  Layers, CopyPlus, Building2, Percent, ShieldCheck,
  ReceiptText, CalendarClock, CheckCircle2, Info,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import type { Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, StatusDot } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Input, Textarea, Stat } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { SITES } from '../../data'

// ── module-level fake data — deterministic, no Math.random() ────────────────

type ProfileKey = 'شهري ثابت' | 'شفتات دوّارة' | 'يوميات' | 'مقطوع'

type SiteProfile = {
  key: ProfileKey
  label: string
  tone: Tone
  payModel: string
  attendanceType: string
  nominalHours: string
  restDayTreatment: string
  otTemplate: string
  matloubDerivation: string
  ssAggregation: string
  billingFace: string
  witness: string
}

const PROFILES: SiteProfile[] = [
  {
    key: 'شهري ثابت', label: 'شهري ثابت', tone: 'blue', payModel: 'monthly',
    attendanceType: 'شهري', nominalHours: '8 س/يوم — نمط 208 ساعة شهرياً',
    restDayTreatment: 'توزيع أسبوعي (سبت–خميس) موزون بالأيام المتاحة — سمنترا: حد أدنى 3 أيام/أسبوع',
    otTemplate: 'مضاعف 1.25× قياسي — يتطلب تفويض مسجَّل',
    matloubDerivation: 'راتب ÷ (8×أيام الشهر) × (أساسي + راحة + عطلة) — يُحتسب ولا يُخزَّن',
    ssAggregation: 'اشتراك دائم من أول شهر — لا يشترط 16 يوم تغطية',
    billingFace: 'حسب التصنيف اليومي (from_classification)',
    witness: 'الشاهد: E1 وليد — 600 ← 599 د.أ، موثّق حياً من الكوربص',
  },
  {
    key: 'شفتات دوّارة', label: 'شفتات دوّارة', tone: 'emerald', payModel: 'shifts',
    attendanceType: 'شفتات', nominalHours: '12 س/شفت — مقام علاوة قابل للتخصيص (premium_denominator)',
    restDayTreatment: 'مضاعف يوم راحة 1.5× (صُحِّح من 1.25× الخاطئ في A-9 v7)',
    otTemplate: 'مضاعف أو سعر ثابت حسب الموقع — يتطلب تفويض فوق سقف الفترة',
    matloubDerivation: 'أساسي × (راتب ÷ المطلوب) — العلاوات على مقام العلاوة لا مقام الأساسي',
    ssAggregation: 'تجميع أيام التغطية عبر كل الكشوف — إشعار عند تجاوز 24 يوماً (كشفان بالشهر)',
    billingFace: 'حسب التصنيف اليومي — إلا AMCO المفوترة بوقت الخروج',
    witness: 'الشاهد: مشروع الغاز، الفوسفات — الشيدية',
  },
  {
    key: 'يوميات', label: 'يوميات', tone: 'amber', payModel: 'daily_wage',
    attendanceType: 'يوميات', nominalHours: 'مقام يوم مُختار: 8 / 12 / 16 ساعة',
    restDayTreatment: 'مضاعف 1.0× — لا علاوة راحة إضافية في النموذج القياسي',
    otTemplate: 'ست صيغ رُصدت بالكوربص — من مضاعف قياسي إلى سعر شخصي ÷ 12',
    matloubDerivation: '(الأساسي ÷ مقام اليوم) × السعر — rate_source مُختار لكل موقع',
    ssAggregation: 'قانونية بعتبة 16 يوماً — دون ذلك لا اشتراك هذا الشهر',
    billingFace: 'حسب التصنيف اليومي (from_classification)',
    witness: 'الشاهد: 6 صيغ — الشيدية/الفوسفات/الغاز، سمنترا، الجولدن، الشت داون',
  },
  {
    key: 'مقطوع', label: 'مقطوع', tone: 'purple', payModel: 'lump_sum / flat_cycle',
    attendanceType: 'مقطوع', nominalHours: 'يوم قياسي مُعلَن (standard_day_hours) — 12 س افتراضياً',
    restDayTreatment: 'لا علاوات — البصمة توثيقية فقط، لكن التصنيف يستمر (BR-20) لمنع انهيار BR-1',
    otTemplate: 'بلا علاوة إضافي — أجر ثابت طوال الخدمة، أو ساعات×سعر÷يوم قياسي',
    matloubDerivation: 'غير مُشتق — مبلغ مقطوع، أو تناسب بشرط بلوغ عتبة الساعات (threshold_hours)',
    ssAggregation: 'غير مشترك غالباً — يتبع حالة العقد الموسمي',
    billingFace: 'حسب التصنيف — 74,850 ساعة إضافي بسعر عادي رُصدت أول مرة عبر BR-20',
    witness: 'الشاهد: التضامن (all_or_prorate)، الشت داون — 456 صفاً',
  },
]

const COMPARE_ROWS: { label: string; refId: string; get: (p: SiteProfile) => string }[] = [
  { label: 'نوع الدوام', refId: '§4.1', get: (p) => p.attendanceType },
  { label: 'قالب الأجر (الطبقة 3)', refId: '§4.3', get: (p) => p.payModel },
  { label: 'الساعات الاسمية / مقام اليوم', refId: 'BR-3', get: (p) => p.nominalHours },
  { label: 'معاملة يوم الراحة', refId: 'BR-6a', get: (p) => p.restDayTreatment },
  { label: 'قالب الإضافي', refId: 'BR-21', get: (p) => p.otTemplate },
  { label: 'اشتقاق المطلوب', refId: 'FR-ROS-3b', get: (p) => p.matloubDerivation },
  { label: 'تجميع الضمان الاجتماعي', refId: 'BR-9a', get: (p) => p.ssAggregation },
  { label: 'وجه الفوترة', refId: 'FR-BIL-6', get: (p) => p.billingFace },
]

type ClonedDraft = { id: string; name: string; source: ProfileKey; note: string; at: string }

function sitesUsing(key: ProfileKey) { return SITES.filter((s) => s.profile === key) }
function headcountOf(key: ProfileKey) { return sitesUsing(key).reduce((a, s) => a + s.headcount, 0) }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [cloneFor, setCloneFor] = useState<SiteProfile | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftNote, setDraftNote] = useState('')
  const [clonedDrafts, setClonedDrafts] = useState<ClonedDraft[]>([])
  const [justCloned, setJustCloned] = useState<string | null>(null)

  function openClone(p: SiteProfile) {
    setCloneFor(p)
    setDraftName(`${p.label} — نسخة معدَّلة`)
    setDraftNote('')
  }

  function confirmClone() {
    if (!cloneFor || !draftName.trim()) return
    const d: ClonedDraft = { id: `SPD-${clonedDrafts.length + 1}`, name: draftName.trim(), source: cloneFor.key, note: draftNote.trim(), at: '2026-08-26' }
    setClonedDrafts((prev) => [d, ...prev])
    setJustCloned(d.id)
    setCloneFor(null)
    window.setTimeout(() => setJustCloned((cur) => (cur === d.id ? null : cur)), 4500)
  }

  const compareCols: Col<typeof COMPARE_ROWS[number]>[] = [
    { key: 'label', header: 'الإعداد', sticky: true, width: '190px', render: (r) => <span className="flex items-center gap-1.5 font-bold text-slate-700">{r.label}<RefTag>{r.refId}</RefTag></span> },
    ...PROFILES.map((p) => ({
      key: p.key,
      header: <span className="flex items-center gap-1"><StatusDot tone={p.tone} />{p.label}</span>,
      render: (r: typeof COMPARE_ROWS[number]) => <span className="text-[11px] leading-snug text-slate-600">{r.get(p)}</span>,
      width: '22%',
    })),
  ]

  const draftCols: Col<ClonedDraft>[] = [
    { key: 'id', header: 'المعرّف', render: (d) => <Code className="font-bold">{d.id}</Code> },
    { key: 'name', header: 'اسم المسودة', render: (d) => <span className="font-semibold">{d.name}</span> },
    { key: 'source', header: 'مستنسخ من', render: (d) => <Badge tone={PROFILES.find((p) => p.key === d.source)?.tone ?? 'slate'}>{d.source}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (d) => d.note || <span className="text-slate-300">—</span> },
    { key: 'at', header: 'أُنشئت', render: (d) => <Code>{d.at}</Code> },
    { key: 'status', header: 'الحالة', render: () => <Badge tone="amber">مسوّدة — بحاجة لمحرّر A-10</Badge> },
  ]

  return (
    <Page screen={screen} icon={<Layers className="w-4 h-4" />}>
      {justCloned && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title="تم إنشاء المسودة">
          استُنسخت المسودة {clonedDrafts.find((d) => d.id === justCloned)?.name} بكل إعدادات البروفايل المصدر. أكمل تخصيصها من محرّر القواعد (A-10).
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="بروفايلات جاهزة" value={<Num value={PROFILES.length} kind="int" bold />} icon={<Layers className="w-5 h-5" />} tone="blue" context="شهري ثابت · شفتات دوّارة · يوميات · مقطوع" />
        <KpiCard label="المواقع المُهيّأة" value={<span><Num value={SITES.length} kind="int" bold /> / <Num value={SITES.length} kind="int" /></span>} icon={<Building2 className="w-5 h-5" />} tone="emerald" context="كل موقع نشط يحمل بروفايلاً واحداً" />
        <KpiCard label="أكبر بروفايل بالقوى العاملة" value={<Num value={Math.max(...PROFILES.map((p) => headcountOf(p.key)))} kind="int" bold />} icon={<Percent className="w-5 h-5" />} tone="amber" context="مقطوع — الشت داون + الغاز" />
        <KpiCard label="مسودات مستنسخة هذه الجلسة" value={<Num value={clonedDrafts.length} kind="int" bold />} icon={<CopyPlus className="w-5 h-5" />} tone="purple" context="عبر «استنساخ وتعديل»" />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="الضمانة الرابعة — أربعة بروفايلات جاهزة بدل أربعين حقلاً فارغاً" right={<RefTag>§4.4 G4</RefTag>}>
        موقع جديد يُهيَّأ باختيار أقرب بروفايل ثم تعديله، لا بتعبئة أربعين حقلاً من الصفر. البروفايلات الأربعة تغطي كل أنواع الدوام المرصودة في العقود التجارية الحالية.
      </Callout>

      <div className="shrink-0 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {PROFILES.map((p) => (
          <Card
            key={p.key}
            title={<span className="flex items-center gap-1.5"><StatusDot tone={p.tone} />{p.label}</span>}
            refId={p.payModel}
            actions={<Button variant="secondary" icon={<CopyPlus className="w-3.5 h-3.5" />} onClick={() => openClone(p)}>استنساخ وتعديل</Button>}
            footer={
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-1 flex-wrap">
                  {sitesUsing(p.key).map((s) => <Badge key={s.id} tone={s.tone}>{s.name}</Badge>)}
                </span>
                <span className="text-[10px] text-slate-500">إجمالي <Num value={headcountOf(p.key)} kind="int" bold /> موظفاً</span>
              </div>
            }
          >
            <div className="space-y-2 text-[11px]">
              <Stat label="نوع الدوام" value={p.attendanceType} />
              <Stat label="الساعات الاسمية" value={<span className="leading-snug block">{p.nominalHours}</span>} />
              <Stat label="معاملة يوم الراحة" value={<span className="leading-snug block">{p.restDayTreatment}</span>} />
              <Stat label="قالب الإضافي" value={<span className="leading-snug block">{p.otTemplate}</span>} />
              <Stat label="اشتقاق المطلوب" value={<span className="leading-snug block">{p.matloubDerivation}</span>} />
              <Stat label="تجميع الضمان الاجتماعي" value={<span className="leading-snug block">{p.ssAggregation}</span>} />
              <Stat label="وجه الفوترة" value={<span className="leading-snug block">{p.billingFace}</span>} />
              <p className="text-[10px] text-slate-400 pt-1 border-t border-slate-100 flex items-start gap-1"><Info className="w-3 h-3 shrink-0 mt-0.5" />{p.witness}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="shrink-0" title={<span className="flex items-center gap-1.5"><CalendarClock className="w-3.5 h-3.5" />مقارنة البروفايلات الأربعة</span>} refId="§4.4 G4" dense>
        <DataTable
          cols={compareCols}
          rows={COMPARE_ROWS}
          rowKey={(r) => r.label}
          footer
          countLabel="إعداد"
        />
      </Card>

      {clonedDrafts.length > 0 && (
        <Card title={<span className="flex items-center gap-1.5"><ReceiptText className="w-3.5 h-3.5" />مسودات مستنسخة هذه الجلسة</span>} dense>
          <DataTable cols={draftCols} rows={clonedDrafts} rowKey={(d) => d.id} footer countLabel="مسودة" />
        </Card>
      )}

      <Modal
        open={!!cloneFor}
        onClose={() => setCloneFor(null)}
        title={`استنساخ وتعديل — ${cloneFor?.label ?? ''}`}
        icon={<CopyPlus className="w-4 h-4" />}
        refId="§4.4 G4"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloneFor(null)}>إلغاء</Button>
            <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={confirmClone} disabled={!draftName.trim()}>إنشاء المسودة</Button>
          </>
        }
      >
        <Callout tone="slate" title="ينسخ الاستنساخ كل الإعدادات السبعة">
          نوع الدوام، الساعات الاسمية، معاملة يوم الراحة، قالب الإضافي، اشتقاق المطلوب، تجميع الضمان، ووجه الفوترة — تُنقل كلها كنقطة بداية، وتُفتح للتعديل في محرّر القواعد (A-10) بدل تعبئتها من الصفر.
        </Callout>
        <Field label="اسم المسودة" required>
          <Input value={draftName} onChange={(e) => setDraftName(e.target.value)} placeholder="مثال: يوميات — عقد موسمي مخصّص" />
        </Field>
        <Field label="ملاحظة (اختياري)" hint="تُحفظ في سجل التعديل عند إنشاء المسودة">
          <Textarea value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="سبب الاستنساخ أو الفرق المقصود عن البروفايل الأصل…" />
        </Field>
      </Modal>
    </Page>
  )
}
