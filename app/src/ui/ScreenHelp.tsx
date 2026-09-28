import { useState } from 'react'
import { AlertTriangle, BookOpen, HelpCircle, Info, Lightbulb } from 'lucide-react'
import { cn } from '../lib/utils'
import { Modal } from './Modal'
import { Badge, type Tone } from './Badge'
import { Button } from './Button'
import { TESTIDS, type TestIdProps } from '../testids'

/**
 * «شرح الشاشة» — a screen-level help modal driven by a plain content object, so each
 * screen states WHAT to explain and this file decides HOW it looks. Sits in `Page`'s
 * `help` slot, beside the title. Per-field hints stay with `HelpHint`.
 *
 * Content rules (see R-8's `*.help.tsx`): simple Arabic for the end user, short lines,
 * only the terms that are not obvious, and an example only where it earns its place.
 */

export type ScreenHelpTerm = {
  term: string
  icon?: React.ReactNode
  /** Short behaviour chips, e.g. «يؤثر على الفوترة» / «لا يوقف الحساب». */
  badges?: { label: string; tone: Tone }[]
  /** شو يعني؟ */
  what?: React.ReactNode
  /** هل يؤثر على شيء؟ */
  affects?: React.ReactNode
  /** متى أستخدمه؟ */
  when?: React.ReactNode
  /** مثال سريع — text, a `HelpFormula` or a `HelpTable`. */
  example?: React.ReactNode
}

export type ScreenHelpContent = {
  /** The screen's own title, shown in the modal header. */
  title: string
  /** ما وظيفة هذه الشاشة؟ — 2–3 short lines. */
  purpose: React.ReactNode[]
  terms: ScreenHelpTerm[]
  /** تنبيهات مهمة — only where a misunderstanding leads to a wrong action. */
  warnings?: React.ReactNode[]
}

export function ScreenHelp({ content, 'data-testid': testId, dialogTestId }: { content: ScreenHelpContent; 'data-testid'?: string; dialogTestId?: string }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 transition"
      >
        <HelpCircle className="w-3 h-3" />
        شرح الشاشة
      </button>
      <Modal
        open={open}
        onClose={close}
        title={`شرح الشاشة — ${content.title}`}
        icon={<BookOpen className="w-4 h-4" />}
        width="max-w-2xl"
        data-testid={dialogTestId ?? TESTIDS.dialog.screenHelp}
        footer={<Button variant="secondary" onClick={close}>إغلاق</Button>}
      >
        <section aria-label="ما وظيفة هذه الشاشة؟" className="rounded border border-blue-200 bg-blue-50 p-3">
          <h2 className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
            <Info className="w-3.5 h-3.5" />ما وظيفة هذه الشاشة؟
          </h2>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-blue-900">
            {content.purpose.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </section>

        {content.terms.length > 0 && (
          <section aria-label="مصطلحات قد تحتاج شرح" className="space-y-2">
            <SectionTitle icon={<Lightbulb className="w-3.5 h-3.5 text-slate-500" />}>مصطلحات قد تحتاج شرح</SectionTitle>
            {content.terms.map((t) => <TermCard key={t.term} term={t} />)}
          </section>
        )}

        {content.warnings && content.warnings.length > 0 && (
          <section aria-label="تنبيهات مهمة" className="space-y-1.5">
            <SectionTitle icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}>تنبيهات مهمة</SectionTitle>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {content.warnings.map((w, i) => (
                <li key={i} className="flex items-start gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] leading-relaxed text-amber-900">
                  <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-600" />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Modal>
    </>
  )
}

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">{icon}{children}</h2>
}

const ROWS: { key: 'what' | 'affects' | 'when' | 'example'; label: string }[] = [
  { key: 'what', label: 'شو يعني؟' },
  { key: 'affects', label: 'هل يؤثر؟' },
  { key: 'when', label: 'متى أستخدمه؟' },
  { key: 'example', label: 'مثال سريع' },
]

function TermCard({ term }: { term: ScreenHelpTerm }) {
  return (
    <article aria-label={term.term} className="card p-2.5 space-y-2">
      <header className="flex items-center gap-2 flex-wrap">
        {term.icon && (
          <span className="w-6 h-6 rounded border border-blue-200 bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">{term.icon}</span>
        )}
        <h3 className="text-xs font-bold text-slate-800">{term.term}</h3>
        {term.badges?.map((b) => <Badge key={b.label} tone={b.tone}>{b.label}</Badge>)}
      </header>
      <dl className="grid grid-cols-[84px_1fr] gap-x-2 gap-y-1.5 text-[11px] leading-relaxed">
        {ROWS.filter((r) => term[r.key] != null).map((r) => (
          <div key={r.key} className="contents">
            <dt className="text-[10px] font-bold text-slate-500 pt-px">{r.label}</dt>
            <dd className="text-slate-700">{term[r.key]}</dd>
          </div>
        ))}
      </dl>
    </article>
  )
}

/** A one-line worked example: `12 ساعة × 0.75 = 9 ساعات`, each operand a chip. */
export function HelpFormula({ parts, result, note, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { parts: React.ReactNode[]; result: React.ReactNode; note?: React.ReactNode } & TestIdProps) {
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className="space-y-1">
      <div className="inline-flex items-center gap-1.5 flex-wrap rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold text-slate-800">
        {parts.map((p, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            {i > 0 && <span className="text-slate-400">×</span>}
            <span className="num">{p}</span>
          </span>
        ))}
        <span className="text-slate-400">=</span>
        <span className="num rounded bg-emerald-100 border border-emerald-300 text-emerald-800 px-1.5">{result}</span>
      </div>
      {note && <div className="text-[10px] text-slate-500">{note}</div>}
    </div>
  )
}

/** A small two-column comparison table. */
export function HelpTable({ head, rows, 'data-testid': testId }: { head: [string, string]; rows: [React.ReactNode, React.ReactNode][] } & TestIdProps) {
  return (
    <table data-testid={testId} className="w-full max-w-sm border border-slate-200 rounded text-[11px]">
      <thead className="bg-slate-50 text-slate-600">
        <tr>{head.map((h) => <th key={h} className="px-2 py-1 text-right font-bold border-b border-slate-200">{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(([a, b], i) => (
          <tr key={i} className={cn(i > 0 && 'border-t border-slate-100')}>
            <td className="px-2 py-1 font-bold text-slate-700 whitespace-nowrap">{a}</td>
            <td className="px-2 py-1 text-slate-700">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
