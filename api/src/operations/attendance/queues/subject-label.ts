/**
 * Builds the short human subject used in queue and workflow notifications. The queue
 * row carries identifiers for actions, but a notification is immutable and must name the
 * person and business date that an operator needs to recognise.
 */
export type QueueSubjectFields = {
  subject_ref?: Record<string, unknown> | null
  period?: string | null
  entry_date?: string | null
  entry_date_label?: string | null
  person_name_ar?: string | null
  job_no?: string | null
  department_name_ar?: string | null
}

export function queueItemSubject(row: QueueSubjectFields | undefined): string {
  if (!row) return 'عنصر المراجعة'
  const subject = row.subject_ref ?? {}
  const date =
    row.entry_date_label ??
    row.entry_date ??
    (typeof subject['entry_date'] === 'string' ? subject['entry_date'] : undefined) ??
    (typeof subject['date'] === 'string' ? subject['date'] : undefined) ??
    (typeof subject['period'] === 'string' ? subject['period'] : undefined) ??
    row.period
  return [row.person_name_ar, row.job_no, date, row.department_name_ar]
    .filter((part): part is string => Boolean(part))
    .join(' · ') || 'عنصر المراجعة'
}
