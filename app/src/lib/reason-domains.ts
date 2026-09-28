/**
 * The one Arabic label map for `reason_code.domain` (`reason_code` carries `domain`
 * with no CHECK — `db/seed/p5/reason-codes.ts`'s header records the finding), so
 * every screen that renders a domain reads the same word. Extracted from A-21
 * (`A21ReasonCodes.tsx`), which enumerates the domains the product itself reads
 * or seeds; `migration` is phase 8's own domain (R-16).
 */
export const REASON_DOMAIN_LABELS: Readonly<Record<string, string>> = {
  attendance_correction: 'تعديل الدوام',
  settlement: 'التسوية',
  deduction: 'الاستقطاع',
  closure: 'الإقفال (إعادة فتح كشف)',
  billing: 'الفوترة',
  identity_merge: 'دمج الهويات',
  payroll: 'الرواتب',
  workflow: 'سير العمل (رفض اعتماد العميل)',
  close: 'إقفال/فتح الشهر (تجاوز)',
  overtime_authorization: 'اعتماد العمل الإضافي',
  ss: 'أسباب الضمان الاجتماعي (تُدار من A-6)',
  advance: 'أسباب السلف (تُدار من A-6)',
  migration: 'الترحيل',
}

/** A domain the server returned always keeps a label, even one this map has not met yet. */
export function reasonDomainLabel(value: string): string {
  return REASON_DOMAIN_LABELS[value] ?? value
}

/**
 * The filter-dropdown form of the same label: the lookup-managed domains carry an
 * «(تُدار من A-6)» note that belongs to A-21's editor, not to a filter list.
 */
export function reasonDomainFilterLabel(value: string): string {
  return reasonDomainLabel(value).replace(/\s*\(تُدار من A-6\)\s*$/, '')
}
