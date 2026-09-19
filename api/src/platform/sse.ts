import { Controller, Req, Sse } from '@nestjs/common'
import { Observable, Subject, filter, merge } from 'rxjs'
import type { HttpRequest } from './http/http-request.js'
import { SelfService } from './http/permission.guard.js'

/**
 * `GET /api/events` (CONVENTIONS §4, spec §4): job progress (payroll runs,
 * imports — pg-boss), classification run progress, and notifications. The
 * producers land with the jobs they report on (phase 3+); P0 ships the transport
 * itself, behind the session like every other route, with a heartbeat so a client
 * can tell "connected, nothing to report yet" from "the connection died".
 *
 * ONE in-process bus, shared by every subscriber and every producer (P4-T10's
 * classification progress is the first, P6-T08's notification router the
 * second). It is deliberately NOT a second event bus: it is this transport's
 * own fan-out, and a producer publishes through `publishEvent`. A subscriber
 * that goes away unsubscribes from the bus with the heartbeat (rxjs `merge`
 * tears both down), so the stream is bounded and leaks no listener.
 *
 * PER-RECIPIENT FILTERING (P6-T08, spec §2.11). An event carrying
 * `recipient_user_id` (the notification router's own push) reaches ONLY the
 * stream opened by that user; an event with none — phase 4's classification
 * progress — reaches every connected stream, exactly as before. `stream()`
 * reads the principal off the request the same place every other handler does
 * (`requestScope(request).principal`, `session.guard.ts`) but does NOT call
 * `requestScope` itself, because that throws when there is no `scopeContext`
 * and the phase-4 gate specs (`gates/p4/api-run.spec.ts`, `gates/p4/rule-
 * activation-whole-population-run.spec.ts`) call `controller.stream()`
 * directly, with NO request at all, and must keep seeing every event
 * unfiltered. M10 case 3 calls it the other way —
 * `controller.stream({scopeContext: {principal: {userAccountId, realm}}})`,
 * the exact shape `SessionGuard` puts on a real request — so `request` is
 * optional and read defensively: present with a principal → filtered; absent,
 * or present without one → unfiltered (today's behaviour, preserved for the
 * phase-4 callers).
 */

/** The one shared fan-out. Module-scoped: the controller and its producers share it. */
const EVENTS = new Subject<MessageEvent>()

/**
 * Publishes one message on the shared transport. Producers (phase 4's classification
 * runner progress today) call this; subscribers of `stream()` receive it. The payload
 * is the caller's — the transport adds nothing and drops nothing.
 */
export function publishEvent(payload: Record<string, unknown>): void {
  EVENTS.next({ data: payload } as MessageEvent)
}

@Controller('events')
export class EventsController {
  /**
   * `@SelfService()`, not `@RequirePermission` (P6-FIX-05, PD-469 — the gate walk
   * found `GET /api/events` answering 403: `PermissionGuard`'s declare-or-deny rule,
   * `platform/http/permission.guard.ts:35-41`/`:86-102`, refuses any handler that
   * names neither `@RequirePermission` nor `@SelfService` nor `@Public`). This
   * stream IS the caller's own: the per-recipient filter below never lets an
   * addressed message (`recipient_user_id`) reach anyone but the principal it names,
   * and the one broadcast kind today — phase 4's classification run progress —
   * carries no row data, only run state. Gating either on a permission grant would
   * mean an account whose grants lapsed mid-shift could not even see its own
   * notifications arrive, which is exactly what `@SelfService`'s own doc comment
   * (`permission.guard.ts:61-70`) says self-service is for.
   */
  @SelfService()
  @Sse()
  stream(@Req() request?: HttpRequest): Observable<MessageEvent> {
    const principal = request?.scopeContext?.principal
    const heartbeat = new Observable<MessageEvent>((subscriber) => {
      const timer = setInterval(() => {
        subscriber.next({ data: { type: 'heartbeat', at: new Date().toISOString() } } as MessageEvent)
      }, 30_000)
      return () => clearInterval(timer)
    })
    const bus = principal
      ? EVENTS.asObservable().pipe(
          filter((message) => {
            const data = (message as { data?: unknown }).data
            const recipient =
              data && typeof data === 'object'
                ? (data as { recipient_user_id?: unknown }).recipient_user_id
                : undefined
            return recipient === undefined || recipient === principal.userAccountId
          }),
        )
      : EVENTS.asObservable()
    // `merge` subscribes to the bus for as long as the heartbeat is live and
    // unsubscribes from it on teardown — the bounded, cleaned-up contract the SSE
    // spec relies on.
    return merge(heartbeat, bus)
  }
}
