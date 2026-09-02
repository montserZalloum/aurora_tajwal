/**
 * The resolution-trace step shape (PRD §4.5, "لماذا هذا الرقم؟").
 *
 * Moved here from `app/src/ui/Trace.tsx` in P0-T01 so that the prototype's
 * renderer, `packages/seed-data`, and the API's `resolution_trace.steps`
 * all speak one shape. The API's trace must feed `<WhyThisNumber>` unchanged
 * (phase-0 spec §2.3, references.md "prototype code to reuse").
 *
 * `value` is a JS number here because this type is also the prototype's render
 * contract. Money never travels as a number: the API serialises amounts as
 * strings and the client formats them (CONVENTIONS.md §6). P0-T13 pins the
 * server-side step shape, which carries `Money` strings, on top of this.
 */
export type TraceStepLayer = 'مدخل' | 'استهداف' | 'أولوية' | 'قالب' | 'تجاوز' | 'ناتج'

export type TraceStep = {
  /** Which layer of the rules engine produced this (PRD §4.5). */
  layer: TraceStepLayer
  label: string
  detail?: string
  value?: number
  unit?: string
  ruleRef?: string
}
