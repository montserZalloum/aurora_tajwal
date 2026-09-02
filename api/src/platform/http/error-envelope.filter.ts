import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError, type ErrorEnvelope, type FieldError } from '@tajwal/contracts'
import { ZodError } from 'zod'
import { ulid } from 'ulid'
import type { HttpRequest, HttpResponse } from './http-request.js'

/**
 * ONE envelope for every failure (CONVENTIONS §4): `{ code, message_ar,
 * message_en, details, trace_id }`, whatever raised it — a domain halt, a
 * guard, a route that never reaches a handler, a bug. A client that has to
 * recognise four error shapes ends up recognising none of them and rendering
 * «حدث خطأ», which is how a payroll clerk learns to click through errors
 * instead of reading them (envelope.spec.ts).
 *
 * `details` and `trace_id` are ALWAYS present, never merely "present when
 * available": a support call a month later needs the trace id on every
 * failure, not only the ones a service author remembered to attach one to.
 */

const ARABIC_BY_STATUS: Record<number, string> = {
  400: 'طلب غير صالح',
  401: 'غير مصرّح بالدخول',
  403: 'الوصول ممنوع',
  404: 'المورد غير موجود',
  409: 'تعارض في الحالة',
  422: 'فشل التحقق من صحة البيانات',
  429: 'عدد كبير جداً من المحاولات',
  500: 'حدث خطأ غير متوقع في الخادم',
}

function genericArabic(status: number): string {
  return ARABIC_BY_STATUS[status] ?? 'حدث خطأ غير متوقع'
}

function envelopeForHttpException(exception: HttpException, traceId: string): ErrorEnvelope {
  const status = exception.getStatus()
  const response = exception.getResponse()
  const rawMessage =
    typeof response === 'string'
      ? response
      : ((response as Record<string, unknown> | null)?.['message'] ?? exception.message)
  const messageEn = Array.isArray(rawMessage) ? rawMessage.join('; ') : String(rawMessage)
  const details =
    typeof response === 'object' && response !== null && !Array.isArray(response)
      ? (response as Record<string, unknown>)
      : {}

  return {
    // Nest's own exceptions (NotFoundException for a route the router never
    // matched, UnauthorizedException, …) carry no domain code. The class name
    // is at least a STRING, never the bare HTTP number the test refuses
    // (envelope.spec.ts: "the code is a string, never an HTTP number").
    code: exception.constructor.name,
    message_en: messageEn,
    message_ar: genericArabic(status),
    details,
    trace_id: traceId,
  }
}

@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const req = ctx.getRequest<Partial<HttpRequest>>()
    const res = ctx.getResponse<HttpResponse>()
    // The request-context middleware mints one on every request; this is a
    // last-resort fallback for the (untested, defensive-only) case a failure
    // happens before it ran.
    const traceId = req?.traceId ?? ulid()

    // A schema failure is the CLIENT's fault and must say so. Left to fall through,
    // a raw ZodError becomes a 500 — "the server broke" — and sends whoever is
    // debugging it into the server instead of at the payload they sent. It carries
    // per-field detail, so the response does too: a 422 that only says "invalid"
    // makes the user hunt for which field.
    if (exception instanceof ZodError) {
      const fields: FieldError[] = exception.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
        message_ar: 'قيمة غير صالحة',
        message_en: issue.message,
      }))
      res.status(422).json({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        message_ar: 'البيانات المُرسَلة غير صالحة',
        message_en: 'the request payload failed validation',
        details: { fields },
        trace_id: traceId,
      } satisfies ErrorEnvelope)
      return
    }

    if (exception instanceof DomainError) {
      res.status(exception.status).json(exception.toEnvelope(traceId))
      return
    }

    if (exception instanceof HttpException) {
      res.status(exception.getStatus()).json(envelopeForHttpException(exception, traceId))
      return
    }

    const messageEn = exception instanceof Error ? exception.message : String(exception)
    if (exception instanceof Error) {
      // eslint-disable-next-line no-console
      console.error(exception)
    }
    res.status(500).json({
      code: 'InternalServerError',
      message_en: messageEn,
      message_ar: genericArabic(500),
      details: {},
      trace_id: traceId,
    })
  }
}
