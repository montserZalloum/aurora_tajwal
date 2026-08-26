import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LayoutGrid, Search, Users, Fingerprint, Banknote, ReceiptText, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Page, Control } from '../ui/Page'
import { KpiCard, Card, Callout } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Num } from '../ui/Num'
import { Input } from '../ui/Field'
import { Segmented } from '../ui/Tabs'
import { SCREENS, MODULES, type ModuleKey } from '../nav/screens'
import { icon } from '../shell/icons'
import { cn } from '../lib/utils'

const PHASES = ['الكل', 'P0', 'P1', 'P2', 'P3', 'P5', 'P6', 'P7', 'P8']

export default function Home() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [device, setDevice] = useState<'all' | 'desktop' | 'touch' | 'dual'>('all')
  const [phase, setPhase] = useState('الكل')

  const rows = SCREENS.filter((s) => {
    if (q && !(s.titleAr.includes(q) || s.id.toLowerCase().includes(q.toLowerCase()) || s.summary.includes(q))) return false
    if (device !== 'all' && s.device !== device) return false
    if (phase !== 'الكل' && !s.phase.includes(phase)) return false
    return true
  })

  const byModule = (Object.keys(MODULES) as ModuleKey[]).map((m) => ({
    key: m, ...MODULES[m], screens: rows.filter((s) => s.module === m),
  })).filter((g) => g.screens.length)

  return (
    <Page
      title="دليل شاشات النظام"
      subtitle="نموذج الواجهة الكامل المشتق من PRD v1.1 §6 — 81 شاشة، بيانات تجريبية، بلا قاعدة بيانات"
      icon={<LayoutGrid className="w-4 h-4" />}
      toolbar={
        <>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في الشاشات…" className="w-64 pr-7" />
          </div>
          <Segmented
            value={device}
            onChange={setDevice}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'desktop', label: 'سطح مكتب' },
              { value: 'touch', label: 'لمس ميداني' },
              { value: 'dual', label: 'مزدوجة' },
            ]}
          />
          <Control label="المرحلة">
            <select value={phase} onChange={(e) => setPhase(e.target.value)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer num">
              {PHASES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Control>
          <span className="text-[11px] text-slate-500 mr-auto">
            <Num value={rows.length} kind="int" bold /> من <Num value={SCREENS.length} kind="int" /> شاشة
          </span>
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="موظفون دائمون" value={<Num value={650} kind="int" bold />} icon={<Users className="w-5 h-5" />} tone="blue" context="إضافة 456 عاملاً في ذروة الشت داون" />
        <KpiCard label="بصمات اليوم" value={<Num value={11842} kind="int" bold />} icon={<Fingerprint className="w-5 h-5" />} tone="emerald" context="نسبة الاقتران الآلي 99.6%" />
        <KpiCard label="صافي آخر تسوية (د.أ)" value={<Num value={165604.0} kind="money" dp={0} bold />} icon={<Banknote className="w-5 h-5" />} tone="amber" context="456 عاملاً — دورة تواريخ حرة" />
        <KpiCard label="بنود بانتظار الفوترة" value={<Num value={1284} kind="int" bold />} icon={<ReceiptText className="w-5 h-5" />} tone="orange" context="سبعة عملاء · تموز 2026" />
      </div>

      <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Callout tone="amber" title="طوابير مراجعة حاجبة للإقفال" icon={<AlertTriangle className="w-4 h-4" />} right={<span className="text-[10px] font-bold"><Num value={34} kind="int" /> بند</span>}>
          إقفال آب 2026 لقسم التعدين محجوب: 12 بصمة غير مقترنة، 8 اختيارات منتصف ليل/عطلة، 14 ساعة إضافية غير مفوَّضة.
        </Callout>
        <Callout tone="blue" title="محرّك القواعد" icon={<CheckCircle2 className="w-4 h-4" />} right={<span className="text-[10px] font-bold">إصدار <Num value={7} kind="int" /> نشط</span>}>
          ثلاث طبقات: استهداف (شروط + تاغات) · أولوية · قالب ومعاملات. كل مبلغ مصروف يحمل أثر اشتقاقه الكامل.
        </Callout>
        <Callout tone="emerald" title="حالة النموذج" icon={<CheckCircle2 className="w-4 h-4" />} right={<span className="num text-[10px] font-bold">81/81</span>}>
          كل شاشات كتالوج §6 مبنية كواجهة أمامية ببيانات تجريبية. لا توجد قاعدة بيانات — كل الأرقام ثابتة ومولَّدة محلياً.
        </Callout>
      </div>

      {byModule.map((g) => {
        const MI = icon(g.icon)
        return (
          <Card key={g.key} className="shrink-0"
                title={<span className="flex items-center gap-1.5"><MI className="w-3.5 h-3.5" />{g.label}</span>}
                actions={<Badge tone="slate" mono>{g.screens.length}</Badge>}>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {g.screens.map((s) => {
                const SI = icon(s.icon)
                return (
                  <button
                    key={s.id}
                    onClick={() => nav(s.path)}
                    className="text-right border border-slate-200 rounded p-2 hover:border-blue-400 hover:bg-blue-50/40 transition group"
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <SI className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
                        <span className="text-[11px] font-bold text-slate-800 truncate">{s.titleAr}</span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        {s.device !== 'desktop' && <Badge tone={s.device === 'touch' ? 'purple' : 'cyan'}>{s.device === 'touch' ? 'لمس' : 'مزدوجة'}</Badge>}
                        <span className="num text-[9px] font-bold text-blue-600">{s.id}</span>
                      </span>
                    </div>
                    <p className={cn('text-[10px] text-slate-500 leading-snug line-clamp-2')}>{s.summary}</p>
                  </button>
                )
              })}
            </div>
          </Card>
        )
      })}
    </Page>
  )
}
