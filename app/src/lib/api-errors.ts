/**
 * The one place that turns an `ApiError` envelope into the Arabic a form or a
 * callout can show: the per-field errors of a 422, the server's own message, and
 * the PD-44 refusal line. Pages import from here; they never re-implement these.
 */
import { ApiError } from '../api/client'

/**
 * The per-field errors a 422 carries (`packages/contracts/src/errors.ts`):
 * `details.fields[].path` is a dotted path into the payload precisely so a form can
 * bind the refusal without parsing prose.
 */
export type FieldError = { path: string; code?: string; message_ar?: string; message_en?: string }

export function fieldErrorsOf(error: ApiError | null | undefined): FieldError[] {
  if (!error) return []
  const fields = (error.details as { fields?: unknown } | undefined)?.fields
  if (!Array.isArray(fields)) return []
  return fields.filter(
    (entry): entry is FieldError => typeof entry === 'object' && entry !== null && 'path' in entry,
  )
}

export function fieldErrorFor(error: ApiError | null | undefined, path: string): FieldError | undefined {
  return fieldErrorsOf(error).find((entry) => entry.path === path || entry.path.endsWith(`.${path}`))
}

/** The Arabic the server sent, whichever half of the envelope carries it. */
export function messageOf(error: ApiError | null | undefined): string {
  if (!error) return ''
  return error.messageAr || error.messageEn || ''
}

/** The Arabic the operator reads when the server refuses (PD-44). */
export function refusalOf(error: unknown): string {
  if (error instanceof ApiError) return error.messageAr || error.messageEn || 'تعذّر إتمام الإجراء'
  return 'تعذّر إتمام الإجراء'
}
