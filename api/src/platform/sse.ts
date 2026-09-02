import { Controller, Sse } from '@nestjs/common'
import { Observable } from 'rxjs'

/**
 * `GET /api/events` (CONVENTIONS §4, spec §4): job progress (payroll runs,
 * imports — pg-boss) and notifications. The producers land with the jobs they
 * report on (phase 3+); P0 ships the transport itself, behind the session like
 * every other route, with a heartbeat so a client can tell "connected, nothing
 * to report yet" from "the connection died".
 */
@Controller('events')
export class EventsController {
  @Sse()
  stream(): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      const heartbeat = setInterval(() => {
        subscriber.next({ data: { type: 'heartbeat', at: new Date().toISOString() } } as MessageEvent)
      }, 30_000)
      return () => clearInterval(heartbeat)
    })
  }
}
