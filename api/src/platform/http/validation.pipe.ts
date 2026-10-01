import { Injectable, type PipeTransform } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError, type FieldError } from '@tajwal/contracts'
import type { ZodType } from 'zod'

/** Lets the OpenAPI route describe the exact schema enforced by this pipe. */
export const ZOD_BODY_SCHEMA = Symbol('tajwal:zod-body-schema')

/**
 * The body-shape gate CONVENTIONS §4/§6 asks for: the SAME zod schema a form
 * would validate with, applied here so a malformed payload fails with the one
 * error envelope (422, `ValidationFailed`, `details.fields`) instead of a raw
 * exception from deep inside a service.
 *
 * Deliberately shallow. The rich, domain-specific 422s — the closed targeting
 * grammar, a template's own parameter schema — already live in
 * `kernel/rules/rule.service.ts` and produce exactly this shape; duplicating
 * that here would just be a second place for the two checks to disagree. This
 * pipe is for a request body's own shape: is `domain` a non-empty string, is
 * `requires_note` a boolean — the kind of check every mutating endpoint needs
 * and none of them should have to hand-roll.
 */
export function zodBody<T>(schema: ZodType<T>): PipeTransform<unknown, T> {
  @Injectable()
  class ZodBodyPipe implements PipeTransform<unknown, T> {
    readonly [ZOD_BODY_SCHEMA] = schema
    transform(value: unknown): T {
      const parsed = schema.safeParse(value)
      if (parsed.success) return parsed.data

      const fields: FieldError[] = parsed.error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
        code: issue.code,
        message_en: issue.message,
        message_ar: 'فشل التحقق من صحة الحقل',
      }))
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'فشل التحقق من صحة الطلب',
        messageEn: `request body failed validation: ${fields
          .map((field) => `${field.path}: ${field.message_en}`)
          .join('; ')}`,
        details: { fields },
      })
    }
  }
  return new ZodBodyPipe()
}
