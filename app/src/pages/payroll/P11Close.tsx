import { useState } from 'react'
import {
  Lock, LockOpen, ShieldAlert, CheckCircle2, Send, UserCheck, History, Archive, AlertTriangle,
} from 'lucide-react'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { CYCLE_MATRIX, siteById, EMPLOYEES, PAYSLIPS, QUEUE_KINDS, USERS, type CycleCell } from '../../data'
import { seeded } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

type CloseState = CycleCell['state']
const STATE_TONE: Record<CloseState, Tone> = { 'مفتوح': 'red', 'مقترح للإقفال': 'amber', 'مقفل': 'slate', 'معاد فتحه': 'purple' }

const DEPT_OPTIONS = CYCLE_MATRIX.map((c) => ({ siteId: c.siteId, department: c.department, key: `${c.siteId}::${c.department}` }))
const DEFAULT_DEPT = CYCLE_MATRIX.find((c) => c.state === 'مفتوح' && c.blocking > 0) ?? CYCLE_MATRIX[0]

const PROPOSER = 'أحمد الرياحي — محاسب رواتب'
const APPROVER_POOL = USERS.filter((u) => u.role === 'مدير الموارد البشرية' || u.role === 'مدقّق داخلي')
const FIXED_TODAY = '2026-08-26'

type Blocker = { id: string; kindLabel: string; kindTone: Tone; owner: string; jobNo: string; name: string; ageHours: number; dueAfterHours: number }

/** Blocking queue items for a department — join of QUEUE_KINDS (blocksClose) with owners (A-19). */
function blockersFor(siteId: string, department: string, blocking: number): Blocker[] {
  const pool = QUEUE_KINDS.filter((k) => k.blocksClose)
  const rnd = seeded(department.length * 97 + siteId.charCodeAt(0) * 13 + blocking * 31)
  return Array.from({ length: blocking }, (_, i) => {
    const kind = pool[i % pool.length]
    const e = EMPLOYEES[Math.floor(rnd() * EMPLOYEES.length)]
    return { id: `${siteId}-${department}-${kind.code}-${i}`, kindLabel: kind.label, kindTone: kind.tone, owner: kind.escalatesTo, jobNo: e.jobNo, name: e.name, ageHours: Math.floor(rnd() * 90), dueAfterHours: kind.dueAfterHours }
  })
}

type Snapshot = { employees: number; net: number; lines: number; proposedBy: string; proposedAt: string; approvedBy: string; approvedAt: string }
type Override = { state: CloseState; resolved: Set<string>; proposedAt?: string; approvedBy?: string; approvedAt?: string; snapshot?: Snapshot; reopenReason?: string; reopenAt?: string }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selKey, setSelKey] = useState(`${DEFAULT_DEPT.siteId}::${DEFAULT_DEPT.department}`)
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [approver, setApprover] = useState(APPROVER_POOL[0]?.name ?? '')
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenReason, setReopenReason] = useState('')

  const base = CYCLE_MATRIX.find((c) => `${c.siteId}::${c.department}` === selKey)!
  const site = siteById(base.siteId)
  const ov = overrides[selKey]
  const state: CloseState = ov?.state ?? base.state
  const resolved = ov?.resolved ?? new Set<string>()

  const blockers = blockersFor(base.siteId, base.department, base.blocking)
  const remaining = blockers.filter((b) => !resolved.has(b.id))
  const negNet = PAYSLIPS.filter((p) => p.siteId === base.siteId && p.department === base.department && p.net < 0)

  const preconditions: { label: React.ReactNode; ok: boolean; hint: string }[] = [
    { label: <>طوابير الإدخال الحاجبة صفر — <Num value={remaining.length} kind="int" bold tone={remaining.length ? 'bad' : 'good'} /> غير محلول من <Num value={blockers.length} kind="int" bold /> بند حاجب مُعلن</>, ok: remaining.length === 0, hint: 'A-19' },
    { label: <>لا صافي سالب غير محلول ضمن القسم — <Num value={negNet.length} kind="int" bold tone={negNet.length ? 'bad' : 'good'} /> حالة</>, ok: negNet.length === 0, hint: 'BR-9e' },
    { label: <>القسم ليس متأخراً عن اليوم المستهدف دون سبب — تأخير <Num value={base.daysLate} kind="int" bold tone={base.daysLate > 0 ? 'bad' : 'good'} /> يوم</>, ok: base.daysLate <= 0, hint: '§5.5.9' },
  ]
  const canPropose = preconditions.every((p) => p.ok) && (state === 'مفتوح' || state === 'معاد فتحه')

  const setOv = (patch: Partial<Override>) =>
    setOverrides((prev) => {
      const cur = prev[selKey] ?? { state, resolved }
      return { ...prev, [selKey]: { ...cur, ...patch } }
    })

  const toggleResolve = (id: string) => {
    const next = new Set(resolved)
    next.has(id) ? next.delete(id) : next.add(id)
    setOv({ resolved: next })
  }

  const propose = () => setOv({ state: 'مقترح للإقفال', proposedAt: FIXED_TODAY })

  const approve = () => {
    const snap: Snapshot = { employees: base.employees, net: base.net, lines: base.employees * 6, proposedBy: PROPOSER, proposedAt: ov?.proposedAt ?? FIXED_TODAY, approvedBy: approver, approvedAt: FIXED_TODAY }
    setOv({ state: 'مقفل', approvedBy: approver, approvedAt: FIXED_TODAY, snapshot: snap })
  }

  const confirmReopen = () => {
    setOv({ state: 'معاد فتحه', reopenReason, reopenAt: FIXED_TODAY })
    setReopenOpen(false)
    setReopenReason('')
  }

  const cols: Col<Blocker>[] = [
    { key: 'kind', header: 'نوع الطابور', render: (b) => <Badge tone={b.kindTone}>{b.kindLabel}</Badge> },
    { key: 'emp', header: 'الموظف', render: (b) => <div><div className="font-semibold">{b.name}</div><Code className="text-[10px] text-slate-400">{b.jobNo}</Code></div> },
    { key: 'owner', header: 'المالك', render: (b) => <span className="text-slate-700">{b.owner}</span> },
    { key: 'age', header: 'العمر / المهلة', numeric: true, render: (b) => <span className="flex items-center gap-1 justify-end"><Num value={b.ageHours} kind="int" tone={b.ageHours > b.dueAfterHours ? 'bad' : 'plain'} /><span className="text-slate-300">/</span><Num value={b.dueAfterHours} kind="int" tone="muted" /><span className="text-[9px] text-slate-400">س</span></span> },
    { key: 'resolve', header: 'الحل', align: 'center', render: (b) => state === 'مقفل' ? <span className="text-slate-300">—</span> : <Checkbox checked={resolved.has(b.id)} onChange={() => toggleResolve(b.id)} /> },
  ]

  const closedCount = CYCLE_MATRIX.filter((c) => (overrides[`${c.siteId}::${c.department}`]?.state ?? c.state) === 'مقفل').length

  const timelineItems = [
    { time: '01/08/2026', title: 'فتح تلقائي مع بداية الدورة', tone: 'slate' as const, actor: 'النظام' },
    ...(ov?.proposedAt ? [{ time: ov.proposedAt, title: 'اقتراح الإقفال', actor: PROPOSER, tone: 'amber' as const }] : []),
    ...(ov?.approvedAt ? [{ time: ov.approvedAt, title: 'اعتماد الإقفال', actor: ov.approvedBy, tone: 'emerald' as const }] : []),
    ...(ov?.reopenAt ? [{ time: ov.reopenAt, title: 'إعادة فتح', actor: PROPOSER, body: ov.reopenReason, tone: 'red' as const }] : []),
  ]

  return (
    <Page
      screen={screen}
      icon={<Lock className="w-4 h-4" />}
      toolbar={
        <Control label="القسم × الشهر">
          <ControlSelect value={selKey} onChange={(e) => setSelKey(e.target.value)}>
            {DEPT_OPTIONS.map((d) => <option key={d.key} value={d.key}>{siteById(d.siteId).name} — {d.department}</option>)}
          </ControlSelect>
        </Control>
      }
      actions={<Badge tone={STATE_TONE[state]}>{state}</Badge>}
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="حالة القسم" value={state} tone={state === 'مقفل' ? 'slate' : state === 'مقترح للإقفال' ? 'amber' : state === 'معاد فتحه' ? 'purple' : 'red'} icon={<Lock className="w-4 h-4" />} />
        <KpiCard label="عدد الموظفين" value={<Num value={base.employees} kind="int" />} tone="blue" icon={<UserCheck className="w-4 h-4" />} />
        <KpiCard label="الصافي" value={<Num value={base.net} kind="money" tone="total" />} tone="emerald" icon={<Archive className="w-4 h-4" />} context="د.أ" />
        <KpiCard label="أقسام مقفلة حالياً" value={<Num value={closedCount} kind="int" />} tone="cyan" icon={<CheckCircle2 className="w-4 h-4" />} context={<RowCount n={CYCLE_MATRIX.length} label="قسم" />} />
      </div>

      {state === 'مقفل' ? (
        <div className="bg-slate-800 text-white rounded border border-slate-700 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-2 text-xs font-bold"><Lock className="w-4 h-4" /> {base.department} — {site.name} — مقفل لشهر آب 2026. لا تعديل مباشر — أي تصحيح يمر عبر فروقات أو إعادة فتح مسبَّبة.</span>
          <Button variant="danger" icon={<LockOpen className="w-3.5 h-3.5" />} onClick={() => setReopenOpen(true)}>إعادة الفتح</Button>
        </div>
      ) : (
        <Callout tone={state === 'مقترح للإقفال' ? 'amber' : 'blue'} icon={<ShieldAlert className="w-3.5 h-3.5" />} title={state === 'مقترح للإقفال' ? 'مقترَح — بانتظار اعتماد محطة ثانية' : 'مفتوح — راجع القائمة الحاجبة قبل الاقتراح'}>
          الإقفال بمستوى القسم، يقترحه محاسب الرواتب ويعتمده فاعل آخر — سلسلة اعتماد من محطتين (§5.5.9). اليوم المستهدف تنبيه لا قفل تلقائي.
        </Callout>
      )}

      <Card className="shrink-0" title="قائمة التحقق قبل الاقتراح" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-3 space-y-1.5">
        {preconditions.map((p, i) => (
          <div key={i} className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 last:border-0 pb-1.5 last:pb-0">
            <span className="flex items-center gap-1.5">
              {p.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
              {p.label}
            </span>
            <RefTag>{p.hint}</RefTag>
          </div>
        ))}
      </Card>

      <Card className="shrink-0"
        title="عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها"
        icon={<History className="w-3.5 h-3.5" />}
        refId="A-19"
        bodyClass="p-0"
        footer={blockers.length ? <span className="flex items-center justify-between"><RowCount n={blockers.length} label="عنصر" /><span className="text-[10px] text-slate-500">متبقٍّ غير محلول: <Num value={remaining.length} kind="int" tone={remaining.length ? 'bad' : 'good'} bold /></span></span> : undefined}
      >
        {blockers.length === 0 ? (
          <div className="p-4 flex items-center gap-2 text-[11px] text-emerald-700"><CheckCircle2 className="w-4 h-4" /> لا عناصر حاجبة معلَنة لهذا القسم.</div>
        ) : (
          <DataTable cols={cols} rows={blockers} rowKey={(b) => b.id} footer countLabel="عنصر" rowTone={(b) => (resolved.has(b.id) ? 'ok' : 'danger')} />
        )}
      </Card>

      {state !== 'مقفل' && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Button variant="primary" icon={<Send className="w-3.5 h-3.5" />} disabled={!canPropose} onClick={propose}>اقتراح الإقفال</Button>
          {state === 'مقترح للإقفال' && (
            <>
              <Field label="المعتمِد (محطة ثانية)" className="w-56">
                <Select value={approver} onChange={(e) => setApprover(e.target.value)}>
                  {APPROVER_POOL.map((u) => <option key={u.id} value={u.name}>{u.name} — {u.role}</option>)}
                </Select>
              </Field>
              <Button variant="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={approve}>اعتماد الإقفال</Button>
            </>
          )}
          {!canPropose && state === 'مفتوح' && <span className="text-[10px] text-red-600">استكمل كل بنود قائمة التحقق قبل الاقتراح.</span>}
        </div>
      )}

      {ov?.snapshot && (
        <Card title="النسخة المجمَّدة عند الإقفال" icon={<Archive className="w-3.5 h-3.5" />} refId="§5.5.9" bodyClass="p-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
            <div><div className="micro">عدد الموظفين</div><Num value={ov.snapshot.employees} kind="int" bold className="text-sm" /></div>
            <div><div className="micro">الصافي المجمَّد</div><Num value={ov.snapshot.net} kind="money" tone="total" bold className="text-sm" /></div>
            <div><div className="micro">اقتُرح بواسطة</div><div className="font-semibold">{ov.snapshot.proposedBy}</div><Code className="text-[10px] text-slate-400">{ov.snapshot.proposedAt}</Code></div>
            <div><div className="micro">اعتُمد بواسطة</div><div className="font-semibold">{ov.snapshot.approvedBy}</div><Code className="text-[10px] text-slate-400">{ov.snapshot.approvedAt}</Code></div>
          </div>
          <p className="text-[10px] text-slate-500 mt-2">المجمَّد: نسخة الاحتساب v3، عدد الموظفين، الصافي، وحالة الطوابير — أي تعديل لاحق يمر عبر فروقات أو إعادة فتح مسبَّبة، لا تحريراً مباشراً.</p>
        </Card>
      )}

      <Card className="shrink-0" title="سجل الحالة" icon={<History className="w-3.5 h-3.5" />} bodyClass="p-3">
        <Timeline items={timelineItems} />
      </Card>

      <Modal
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        title="إعادة فتح قسم مقفل"
        icon={<LockOpen className="w-4 h-4" />}
        refId="RC-09"
        footer={<><Button onClick={() => setReopenOpen(false)}>إلغاء</Button><Button variant="danger" disabled={!reopenReason.trim()} onClick={confirmReopen}>تأكيد إعادة الفتح</Button></>}
      >
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="ما الذي تُبطله إعادة الفتح">
          تُبطَل نسخة الصرف المعتمدة (v3) لهذا القسم، ويعود لحالة «معاد فتحه»، ويُشترط اقتراح واعتماد إقفال جديدَين قبل أي صرف، وتُسجَّل العملية بالكامل بالفاعل والسبب والوقت.
        </Callout>
        <Field label="سبب إعادة الفتح" required>
          <Textarea value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="مثال: تصحيح بأثر رجعي بموجب مذكرة عميل متأخرة — يتطلب فتح الشهر" />
        </Field>
      </Modal>
    </Page>
  )
}
