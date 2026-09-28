/**
 * The DS-57 / PRD §6.4.1 visual vocabulary the attendance sheets (T-1…T-4, T-9, T-14)
 * share — day-kind tints, source underlines and alert tones, one home instead of six
 * verbatim copies. The Arabic LABELS live beside their types in `src/api/attendance.ts`.
 */
import type { AttendanceDayKind, GridPersonAlert, SourceFlag } from '@tajwal/contracts'
import type { Tone } from '../../ui/Badge'

/** DS-57 — cell tint per day kind. The strings `packages/seed-data`'s table has always used. */
export const KIND_TINT: Record<AttendanceDayKind, string> = {
  'عمل': '',
  'راحة': 'bg-slate-100',
  'جمعة': 'bg-slate-100',
  'عطلة رسمية': 'bg-amber-50',
  'غياب': 'bg-red-50',
  'إجازة معتمدة': 'bg-blue-50',
  'خارج الروستر': 'bg-violet-50',
}

/** Source flag → underline (PRD §6.4.1): مصلح has a distinct violet dashed style. */
export const SOURCE_UNDERLINE: Record<SourceFlag, string> = {
  'آلي': 'border-b border-slate-300',
  'يدوي': 'border-b border-dashed border-blue-500',
  'مقترح': 'border-b border-dotted border-slate-400',
  'مرحّل': 'border-b-[3px] border-double border-emerald-500',
  'مصلح': 'border-b border-dashed border-violet-600',
}
/** `source` is null exactly when `record_id` is (INV-7) — a blank cell gets the plain row border. */
export const NO_SOURCE_UNDERLINE = 'border-b border-slate-100'

/** §2.9's person-day alert kinds → badge tone (`GridPersonGroup.alerts`). The labels are
 *  `PERSON_DAY_ALERT_AR` in `src/api/attendance.ts`; only the tone map lives here. */
export const ALERT_TONE: Record<GridPersonAlert['kind'], Tone> = {
  over_16h_person_day: 'amber',
  over_24h_person_day: 'red',
  attribution_ambiguous: 'purple',
  geographic_implausibility: 'purple',
}
