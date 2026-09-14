import { Controller, Sse } from '@nestjs/common'
import { Observable, Subject, merge } from 'rxjs'

/**
 * `GET /api/events` (CONVENTIONS §4, spec §4): job progress (payroll runs,
 * imports — pg-boss), classification run progress, and notifications. The
 * producers land with the jobs they report on (phase 3+); P0 ships the transport
 * itself, behind the session like every other route, with a heartbeat so a client
 * can tell "connected, nothing to report yet" from "the connection died".
 *
 * ONE in-process bus, shared by every subscriber and every producer (P4-T10's
 * classification progress is the first). It is deliberately NOT a second event bus:
 * it is this transport's own fan-out, and a producer publishes through
 * `publishEvent`. A subscriber that goes away unsubscribes from the bus with the
 * heartbeat (rxjs `merge` tears both down), so the stream is bounded and leaks no
 * listener.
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
  @Sse()
  stream(): Observable<MessageEvent> {
    const heartbeat = new Observable<MessageEvent>((subscriber) => {
      const timer = setInterval(() => {
        subscriber.next({ data: { type: 'heartbeat', at: new Date().toISOString() } } as MessageEvent)
      }, 30_000)
      return () => clearInterval(timer)
    })
    // `merge` subscribes to the bus for as long as the heartbeat is live and
    // unsubscribes from it on teardown — the bounded, cleaned-up contract the SSE
    // spec relies on.
    return merge(heartbeat, EVENTS.asObservable())
  }
}
