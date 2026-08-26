import { useMemo, useState } from 'react'
import {
  Bell, BellRing, Inbox, TrendingUp, XCircle, Lock, WifiOff, Wallet, CalendarX,
  CheckCheck, ExternalLink, MailX,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { Num } from '../../ui/Num'
import { RowCount } from '../../ui/DataTable'
import { QUEUE_KINDS, DEVICES, ADVANCES, EMPLOYEES, SITES, type Tone } from '../../data'
import { fmtDateTime } from '../../lib/format'
import { seeded, pick, cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── Fake data — module-level, deterministic (AGENTS.md) ─────────────────────

const NOTIF_KINDS = [
  'إسناد بند طابور', 'تصعيد', 'رفض اعتماد', 'تغيّر حالة إقفال',
  'جهاز صامت', 'سلفة بانتظار الاعتماد', 'انتهاء تفويض',
] as const
type NotifKind = (typeof NOTIF_KINDS)[number]

type Notification = { id: string; kind: NotifKind; title: string; body: string; entityLabel: string; entityRef: string; at: string; read: boolean }

const KIND_META: Record<NotifKind, { icon: React.ReactNode; tone: Exclude<Tone, 'pink'> }> = {
  'إسناد بند طابور': { icon: <Inbox className="w-4 h-4" />, tone: 'blue' },
  'تصعيد': { icon: <TrendingUp className="w-4 h-4" />, tone: 'red' },
  'رفض اعتماد': { icon: <XCircle className="w-4 h-4" />, tone: 'red' },
  'تغيّر حالة إقفال': { icon: <Lock className="w-4 h-4" />, tone: 'purple' },
  'جهاز صامت': { icon: <WifiOff className="w-4 h-4" />, tone: 'amber' },
  'سلفة بانتظار الاعتماد': { icon: <Wallet className="w-4 h-4" />, tone: 'cyan' },
  'انتهاء تفويض': { icon: <CalendarX className="w-4 h-4" />, tone: 'amber' },
}

const TODAY = '2026-08-26'
const YESTERDAY = '2026-08-25'
const REJECT_REASONS = ['خطأ إدخال — تصحيح', 'عطل جهاز البصمة', 'موافقة شفوية غير موثَّقة', 'مغادرة غير مأذونة']
const APPROVERS = ['سامي العبادي', 'م. خلدون المجالي', 'أحمد الرياحي', 'م. زياد حدادين', 'ريم الشوابكة']
const DELEGATORS: [string, string, string][] = [
  ['أحمد الرياحي', 'فادي النسور', 'اعتماد محطة محاسب الرواتب'],
  ['سامي العبادي', 'ماهر الحياري', 'اعتماد محطة مشرف الموقع'],
  ['م. خلدون المجالي', 'م. عاطف الدروبي', 'اعتماد محطة مهندس القسم'],
]

function buildNotifications(): Notification[] {
  const rnd = seeded(90210)
  const out: Notification[] = []
  const at = (bucket: 0 | 1 | 2, i: number) => {
    const hh = String(6 + (i * 3) % 16).padStart(2, '0')
    const mm = String((i * 17) % 60).padStart(2, '0')
    const date = bucket === 0 ? TODAY : bucket === 1 ? YESTERDAY : `2026-08-${String(10 + (i % 14)).padStart(2, '0')}`
    return `${date} ${hh}:${mm}`
  }

  let n = 0
  const push = (kind: NotifKind, title: string, body: string, entityLabel: string, entityRef: string) => {
    const bucket: 0 | 1 | 2 = n % 5 === 0 ? 0 : n % 5 === 1 ? 0 : n % 5 === 2 ? 1 : 2
    out.push({ id: `NTF-${String(1000 + n)}`, kind, title, body, entityLabel, entityRef, at: at(bucket, n), read: rnd() < 0.45 })
    n++
  }

  for (const qk of QUEUE_KINDS.slice(0, 6)) {
    push('إسناد بند طابور', `بند جديد في طابور «${qk.label}»`, `أُسند إليك عنصر من طابور «${qk.label}» — يلزم قرار خلال ${qk.dueAfterHours} ساعة قبل التصعيد إلى ${qk.escalatesTo}.`, 'A-19 · طوابير المراجعة والتصعيد', qk.code)
  }
  for (const qk of QUEUE_KINDS.filter((k) => k.overdue > 0).slice(0, 6)) {
    push('تصعيد', `تصعيد — ${qk.label}`, `تجاوز ${qk.overdue} عنصراً من طابور «${qk.label}» مهلة ${qk.dueAfterHours} ساعة، وتم تصعيدها إلى ${qk.escalatesTo}.`, 'A-19 · طوابير المراجعة والتصعيد', qk.code)
  }
  for (let i = 0; i < 5; i++) {
    const e = EMPLOYEES[(i * 37 + 5) % EMPLOYEES.length]
    const reason = pick(rnd, REJECT_REASONS)
    const approver = pick(rnd, APPROVERS)
    push('رفض اعتماد', `رفض اعتماد — ${e.name}`, `رفض ${approver} يوم دوام واحد للموظف رقم ${e.jobNo} بسبب: ${reason}. القيد يعود محطة واحدة للخلف ولا يعدّل الساعات.`, `E-2 · ملف الموظف ${e.jobNo}`, e.jobNo)
  }
  const closeStates: [string, string][] = [['مفتوح', 'مقترح للإقفال'], ['مقترح للإقفال', 'مقفل'], ['مقفل', 'معاد فتحه']]
  for (let i = 0; i < 5; i++) {
    const site = SITES[(i * 3) % SITES.length]
    const dept = site.departments[i % site.departments.length]
    const [from, to] = closeStates[i % closeStates.length]
    push('تغيّر حالة إقفال', `تغيّر حالة إقفال — ${dept}`, `انتقلت حالة إقفال «${dept}» في ${site.name} من «${from}» إلى «${to}» لدورة آب 2026.`, `P-11 · إقفال ${site.name}`, `${site.id}-${i}`)
  }
  for (const dev of DEVICES.filter((d) => d.status !== 'سليم')) {
    push('جهاز صامت', `جهاز ${dev.status === 'صامت' ? 'صامت' : 'يُبدي تحذيراً'} — ${dev.serial}`, `لم يُسحب أي بصمة من «${dev.location}» (${SITES.find((s) => s.id === dev.siteId)?.name}) منذ ${dev.silentHours} ساعة. آخر سحب: ${dev.lastPull}.`, 'A-15 · أجهزة البصمة والتسجيل', dev.serial)
  }
  for (const adv of ADVANCES.filter((a) => a.status === 'قيد المراجعة' || a.status === 'طلب').slice(0, 6)) {
    push('سلفة بانتظار الاعتماد', `سلفة بانتظار الاعتماد — ${adv.name}`, `طلب سلفة بقيمة ${adv.requested.toFixed(3)} د.أ للموظف رقم ${adv.jobNo} بانتظار اعتماد محاسب الرواتب منذ ${adv.requestedAt}.`, `PAY · سلفة ${adv.id}`, adv.id)
  }
  for (let i = 0; i < 5; i++) {
    const [from, to, scope] = DELEGATORS[i % DELEGATORS.length]
    const days = 1 + (i % 5)
    push('انتهاء تفويض', 'تفويض على وشك الانتهاء', `تفويض «${scope}» من ${from} إلى ${to} ينتهي خلال ${days} ${days === 1 ? 'يوم' : 'أيام'} — يلزم تجديده أو تعيين بديل قبل الانقضاء.`, 'A-18 · التفويضات', `DLG-${400 + i}`)
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

const ALL_NOTIFICATIONS = buildNotifications()

/**
 * DS-11 / DS-51 — a notification body is Arabic prose that carries hard numbers
 * (hours, amounts, job numbers, serials). Split the digit runs out and render them
 * monospace + LTR-isolated so they stay scannable and never re-order in the RTL flow.
 */
function withNums(text: string): React.ReactNode {
  return text.split(/(\d+(?:[.,:/]\d+)*)/g).map((part, i) =>
    /^\d/.test(part)
      ? <span key={i} className="num">{part}</span>
      : <span key={i}>{part}</span>,
  )
}

function bucketOf(at: string): 'اليوم' | 'أمس' | 'أقدم' {
  const d = at.slice(0, 10)
  return d === TODAY ? 'اليوم' : d === YESTERDAY ? 'أمس' : 'أقدم'
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [items, setItems] = useState(ALL_NOTIFICATIONS)
  const [kindFilter, setKindFilter] = useState<'الكل' | NotifKind>('الكل')
  const [readFilter, setReadFilter] = useState<'الكل' | 'غير مقروء' | 'مقروء'>('الكل')
  const [selected, setSelected] = useState<Notification | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2600) }

  const unreadCount = items.filter((n) => !n.read).length

  const filtered = items.filter((n) => {
    if (kindFilter !== 'الكل' && n.kind !== kindFilter) return false
    if (readFilter === 'غير مقروء' && n.read) return false
    if (readFilter === 'مقروء' && !n.read) return false
    return true
  })

  const groups = useMemo(() => {
    const order: Record<string, Notification[]> = { 'اليوم': [], 'أمس': [], 'أقدم': [] }
    for (const n of filtered) order[bucketOf(n.at)].push(n)
    return order
  }, [filtered])

  const markAllRead = () => {
    const targets = new Set(filtered.filter((n) => !n.read).map((n) => n.id))
    if (!targets.size) return
    setItems((prev) => prev.map((n) => (targets.has(n.id) ? { ...n, read: true } : n)))
    notify(`تم تحديد ${targets.size} إشعاراً كمقروء`)
  }

  const openItem = (n: Notification) => {
    setSelected(n)
    if (!n.read) setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)))
  }

  const kindCounts = NOTIF_KINDS.map((k) => ({ kind: k, n: items.filter((n) => n.kind === k && !n.read).length }))

  return (
    <Page
      screen={screen}
      icon={<Bell className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="النوع">
            <ControlSelect value={kindFilter} onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}>
              <option value="الكل">كل الأنواع</option>
              {NOTIF_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </ControlSelect>
          </Control>
          <Segmented value={readFilter} onChange={setReadFilter} options={[{ value: 'الكل', label: 'الكل' }, { value: 'غير مقروء', label: 'غير مقروء' }, { value: 'مقروء', label: 'مقروء' }]} />
          <Button variant="secondary" icon={<CheckCheck className="w-3.5 h-3.5" />} onClick={markAllRead} disabled={!filtered.some((n) => !n.read)}>تحديد الكل كمقروء</Button>
          <span className="flex items-center gap-1.5 mr-auto text-[11px] text-slate-500">
            <BellRing className="w-3.5 h-3.5 text-blue-600" />
            <Num value={unreadCount} kind="int" bold className="text-blue-700" /> غير مقروء من أصل <Num value={items.length} kind="int" />
          </span>
        </>
      }
    >
      {flash && <Callout tone="emerald" icon={<CheckCheck className="w-3.5 h-3.5" />}>{withNums(flash)}</Callout>}

      <Callout className="shrink-0" tone="blue" icon={<MailX className="w-3.5 h-3.5" />} title="القناة الوحيدة داخل النظام">
        الإشعارات هنا هي القناة الوحيدة لتبليغ المستخدمين — لا يعتمد النظام على البريد الإلكتروني بأي شكل (§4.11). ما لم يظهر هنا لم يصل، وما وصل هنا وصل مرة واحدة فقط.
      </Callout>

      <div className="grid grid-cols-7 gap-2 shrink-0">
        {kindCounts.map(({ kind, n }) => (
          <KpiCard key={kind} label={kind} value={<Num value={n} kind="int" tone={n ? 'bad' : 'auto'} />} icon={KIND_META[kind].icon} tone={KIND_META[kind].tone} className="p-2" />
        ))}
      </div>

      <Card title="مركز الإشعارات" icon={<Bell className="w-3.5 h-3.5" />} refId="§4.11" bodyClass="p-0" className="min-h-0 flex-1" footer={<RowCount n={filtered.length} label="إشعار معروض" />}>
        <div className="overflow-y-auto h-full">
          {filtered.length === 0 && (
            <EmptyState icon={<Bell className="w-5 h-5" />} title="لا توجد إشعارات مطابقة" hint="جرّب تغيير الفلاتر أعلاه" />
          )}
          {(['اليوم', 'أمس', 'أقدم'] as const).map((label) => groups[label].length > 0 && (
            <div key={label}>
              <div className="sticky top-0 z-10 bg-slate-100 border-y border-slate-200 px-3 py-1 text-[10px] font-bold text-slate-500">
                {label} <span className="text-slate-400 font-normal">({groups[label].length})</span>
              </div>
              {groups[label].map((n) => {
                const meta = KIND_META[n.kind]
                return (
                  <button
                    key={n.id}
                    onClick={() => openItem(n)}
                    className={cn(
                      'w-full text-right flex items-start gap-2.5 px-3 py-2.5 border-b border-slate-100 transition hover:bg-slate-50',
                      !n.read && 'bg-blue-50/40',
                    )}
                  >
                    <span className={cn('shrink-0 w-8 h-8 rounded border flex items-center justify-center', {
                      blue: 'bg-blue-50 text-blue-600 border-blue-200', red: 'bg-red-50 text-red-600 border-red-200',
                      amber: 'bg-amber-50 text-amber-600 border-amber-200', purple: 'bg-purple-50 text-purple-600 border-purple-200',
                      cyan: 'bg-cyan-50 text-cyan-600 border-cyan-200', slate: 'bg-slate-100 text-slate-600 border-slate-200',
                      emerald: '', orange: '', pink: '',
                    }[meta.tone])}>{meta.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 flex-wrap">
                        <span className={cn('text-xs', n.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900')}>{withNums(n.title)}</span>
                        <Badge tone={meta.tone}>{n.kind}</Badge>
                        {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />}
                      </span>
                      <span className="block text-[11px] text-slate-500 mt-0.5 line-clamp-1">{withNums(n.body)}</span>
                      <span className="flex items-center gap-2 mt-1 text-[10px] text-slate-400">
                        <span className="num">{fmtDateTime(n.at)}</span>
                        <span>·</span>
                        <span className="flex items-center gap-1"><ExternalLink className="w-2.5 h-2.5" />{withNums(n.entityLabel)}</span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title={selected?.title ?? ''} icon={selected ? KIND_META[selected.kind].icon : undefined}
        footer={<Button variant="primary" icon={<ExternalLink className="w-3.5 h-3.5" />} onClick={() => setSelected(null)}>الانتقال إلى {selected?.entityLabel}</Button>}
      >
        {selected && (
          <>
            <div className="flex items-center gap-2">
              <Badge tone={KIND_META[selected.kind].tone}>{selected.kind}</Badge>
              <span className="num text-[10px] text-slate-400">{fmtDateTime(selected.at)}</span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{withNums(selected.body)}</p>
            <div className="border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              المرجع: <span className="num font-semibold text-slate-700">{selected.entityRef}</span>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
