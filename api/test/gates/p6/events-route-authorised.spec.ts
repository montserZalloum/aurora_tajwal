import { createHmac } from 'node:crypto'
import http from 'node:http'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createNotificationRouter } from '../../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { SESSION_COOKIE, sessionSecret } from '../../../src/platform/http/session.guard.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { seedSession, seedUser } from '../../fixtures/p0/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p6/events-route-authorised.spec.ts` — P6-FIX-05.
 *
 * `GET /api/events` (PD-469, the status-bar bell's ONE EventSource; A-12's
 * classification progress since phase 4) answered 403 on the running server:
 * `EventsController.stream` declared no permission, and `PermissionGuard`'s
 * declare-or-deny rule (`platform/http/permission.guard.ts:98`, its own doc comment
 * at :35-41) refuses every handler that names neither `@RequirePermission` nor
 * `@SelfService` nor `@Public`. Every spec that covered the channel before this task
 * (`gates/p4/api-run.spec.ts:148`, `gates/p6/notification-router.spec.ts:171`) calls
 * `controller.stream()` DIRECTLY — none goes through HTTP, so the guard never saw the
 * route and nothing was red. This file is the first to go over the wire.
 *
 * The stream never ends, so supertest's ordinary `.expect()` (which buffers the
 * whole body) cannot be used — this file talks to the listening test app with raw
 * `http.request` instead, reads headers, reads SSE `data:` lines off the open
 * socket, and closes it itself. Every wait below is BOUNDED (the phase-3 lesson in
 * memory: bound every wait) — 2 s for a notification push, matching
 * `notification-router.spec.ts`'s own bound.
 *
 * CASE (d) is a STATIC scan, not an HTTP case: every `@Get/@Post/@Put/@Patch/@Delete
 * /@Sse` handler under `api/src` must declare `@RequirePermission`, `@SelfService` or
 * `@Public` on the method — the same declare-or-deny rule the runtime guard enforces,
 * read off the source the way `test/authz/permission-coverage.spec.ts` reads permission
 * strings off it (strip comments, scan the real tree). The result is asserted against a
 * PINNED list (ORCHESTRATION §2.5 A "pins are sourced"; this file's own brief,
 * P6-FIX-05, item 1(d)) rather than filtered through an exclusion set, so a second
 * undeclared handler appearing later fails this file instead of disappearing into a
 * filter nobody updates.
 *
 * Sources: PD-469; permission.guard.ts:35-41 (fail-closed doc comment), :86-102
 * (declare-or-deny throw); sse.ts's per-recipient filter (`recipient_user_id ===
 * principal.userAccountId`); CONVENTIONS §5 (401 for no session, 403 for no
 * permission); the gate walk item 10 (curl with a live session cookie → 403; the
 * browser's EventSource closes with readyState 2).
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

/** `cookie-signature`'s algorithm, replicated exactly as `test/support/app.ts`'s
 *  own `signSessionCookie` does (its header explains why: a transitive dependency
 *  pnpm's strict node_modules does not promise is resolvable from here) — duplicated
 *  rather than imported because `app.ts` does not export it. */
function cookieFor(sessionId: string): string {
  const signature = createHmac('sha256', sessionSecret()).update(sessionId).digest('base64').replace(/=+$/, '')
  return `${SESSION_COOKIE}=s:${sessionId}.${signature}`
}

/** The loopback address `createTestApp()` already has the server listening on. */
function serverAddress(testApp: TestApp): { host: string; port: number } {
  const server = testApp.nest.getHttpServer() as http.Server
  const addr = server.address()
  if (addr === null || typeof addr === 'string') {
    throw new Error('events-route-authorised: the test app server is not listening on a network port')
  }
  return { host: addr.address, port: addr.port }
}

type OpenStream = {
  status: number
  headers: http.IncomingHttpHeaders
  /** Registers a listener for every raw chunk received AFTER this call. */
  onData(fn: (chunk: string) => void): void
  /** Aborts the still-open request — supertest cannot wait for a body that never ends. */
  close(): void
}

/**
 * Opens a raw HTTP GET to `/api/events` and resolves as soon as the RESPONSE HEADERS
 * arrive (never once the body ends — for a 200 the body never ends). `cookie` is the
 * full `Cookie` header value, or `null` for an anonymous request.
 */
function openEventsStream(testApp: TestApp, cookie: string | null): Promise<OpenStream> {
  const { host, port } = serverAddress(testApp)
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host, port, path: '/api/events', method: 'GET', headers: cookie ? { Cookie: cookie } : {} },
      (res) => {
        const dataHandlers: Array<(chunk: string) => void> = []
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          for (const fn of dataHandlers) fn(chunk)
        })
        res.on('error', () => {
          // A destroyed socket (this file's own `close()`) emits here; nothing to do.
        })
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          onData: (fn) => dataHandlers.push(fn),
          close: () => req.destroy(),
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

/**
 * Waits, bounded, for an SSE `data:` line parsing to `{type: 'notification', ...}`.
 * Resolves `null` on timeout rather than hanging — a stream with nothing to say must
 * not stall the suite.
 */
function waitForNotificationEvent(stream: OpenStream, boundMs: number): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let settled = false
    let buffer = ''
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, boundMs)
    stream.onData((chunk) => {
      if (settled) return
      buffer += chunk
      const events = buffer.split('\n\n')
      buffer = events.pop() ?? ''
      for (const evt of events) {
        const dataLines = evt
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice('data: '.length))
        if (dataLines.length === 0) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(dataLines.join('\n'))
        } catch {
          continue
        }
        if (parsed && typeof parsed === 'object' && (parsed as { type?: unknown }).type === 'notification') {
          settled = true
          clearTimeout(timer)
          resolve(parsed as Record<string, unknown>)
          return
        }
      }
    })
  })
}

describe('gates/p6 · GET /api/events is authorised (P6-FIX-05, PD-469)', () => {
  it('(a) a staff session gets 200 text/event-stream', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const { id: userAccountId } = await seedUser({
      login: 'p6fix05-events-a',
      roles: [{ code: 'p6fix05_events_role_a', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const sessionId = await seedSession(userAccountId, { realm: 'staff' })

    const stream = await openEventsStream(app, cookieFor(sessionId))
    try {
      expect(stream.status, 'a declared self-service route answers 200, not 403').toBe(200)
      expect(
        stream.headers['content-type'],
        `content-type was ${String(stream.headers['content-type'])}`,
      ).toMatch(/^text\/event-stream/)
    } finally {
      stream.close()
    }
  })

  it('(b) no session gets 401 (authentication refusal, not 403)', async () => {
    const stream = await openEventsStream(app, null)
    try {
      expect(stream.status, 'CONVENTIONS §5: 401 for no session, 403 for no permission').toBe(401)
    } finally {
      stream.close()
    }
  })

  it('(c) a committed notification for THIS session\'s user arrives on the open stream carrying recipient_user_id; one written for ANOTHER user does not', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const holder = await seedUser({
      login: 'p6fix05-events-c-holder',
      roles: [{ code: 'p6fix05_events_role_c', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const other = await seedUser({
      login: 'p6fix05-events-c-other',
      roles: [{ code: 'p6fix05_events_role_c', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const holderSessionId = await seedSession(holder.id, { realm: 'staff' })
    const otherSessionId = await seedSession(other.id, { realm: 'staff' })

    const holderStream = await openEventsStream(app, cookieFor(holderSessionId))
    const otherStream = await openEventsStream(app, cookieFor(otherSessionId))
    try {
      expect(holderStream.status).toBe(200)
      expect(otherStream.status).toBe(200)

      // Subscriptions are registered BEFORE the write, so a push emitted the instant
      // the transaction commits cannot be missed (the same ordering
      // `firstClassificationEvent`/`firstNotification` use in the sibling gate files).
      const holderWait = waitForNotificationEvent(holderStream, 2000)
      const otherWait = waitForNotificationEvent(otherStream, 2000)

      const result = await withTransaction((tx) =>
        createNotificationRouter().notify(
          {
            kind: 'assignment',
            severity: 'info',
            entity: { type: 'attendance_record', id: 'P6FIX05-EVENTS-ROUTE' },
            recipients: { userIds: [holder.id] },
            titleAr: 'اختبار البوابة — قناة الأحداث',
            bodyAr: 'اختبار البوابة — قناة الأحداث',
            dedupeKey: `p6fix05-events-route:${holder.id}`,
          },
          tx,
        ),
      )
      expect(result.inserted).toBe(1)

      const holderEvent = await holderWait
      expect(holderEvent, 'the recipient\'s own open stream must receive the push').not.toBeNull()
      expect(holderEvent?.recipient_user_id).toBe(holder.id)

      const otherEvent = await otherWait
      expect(otherEvent, 'a stream opened by a DIFFERENT user must not receive it (the per-recipient filter over HTTP)').toBeNull()
    } finally {
      holderStream.close()
      otherStream.close()
    }
  })
})

/* ──────────────────────────────────────── (d) static declare-or-deny scan ───── */

const API_SRC = path.resolve(import.meta.dirname, '../../../src')
const VERB_DECORATOR = /^@(Get|Post|Put|Patch|Delete|Sse)\(/
const AUTH_DECORATOR = /^@(RequirePermission|SelfService|Public)\(/

/** Blanks comments while preserving offsets — the same technique
 *  `test/authz/permission-coverage.spec.ts` uses and for the same reason: this repo's
 *  comments quote its own decorators in prose on purpose. */
function stripComments(source: string): string {
  let out = ''
  let index = 0
  let inBlock = false
  let inLine = false
  let quote: string | null = null

  while (index < source.length) {
    const ch = source[index]!
    const next = source[index + 1]

    if (inLine) {
      if (ch === '\n') {
        inLine = false
        out += ch
      } else {
        out += ' '
      }
      index += 1
      continue
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false
        out += '  '
        index += 2
      } else {
        out += ch === '\n' ? ch : ' '
        index += 1
      }
      continue
    }
    if (quote !== null) {
      out += ch
      if (ch === '\\') {
        out += next ?? ''
        index += 2
        continue
      }
      if (ch === quote) quote = null
      index += 1
      continue
    }
    if (ch === '/' && next === '/') {
      inLine = true
      out += '  '
      index += 2
      continue
    }
    if (ch === '/' && next === '*') {
      inBlock = true
      out += '  '
      index += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      out += ch
      index += 1
      continue
    }
    out += ch
    index += 1
  }
  return out
}

async function typeScriptFilesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await typeScriptFilesUnder(full)))
    } else if (entry.name.endsWith('.ts')) {
      files.push(full)
    }
  }
  return files
}

/**
 * Every `@Get/@Post/@Put/@Patch/@Delete/@Sse` handler under `api/src` whose immediate
 * decorator stack (the contiguous `@...` lines directly above the method — this
 * codebase's own formatting, verified against every landed controller before this
 * file was written) carries none of `@RequirePermission`, `@SelfService`, `@Public`.
 * Mirrors `PermissionGuard.canActivate`'s own `getAllAndOverride` check, read
 * statically instead of at runtime.
 */
async function undeclaredHandlers(): Promise<string[]> {
  const files = await typeScriptFilesUnder(API_SRC)
  const violations: string[] = []

  for (const file of files) {
    const source = stripComments(await readFile(file, 'utf8'))
    const lines = source.split('\n')
    let group: string[] = []
    let groupStartLine = 0
    let parenDepth = 0

    const finalizeGroup = (): void => {
      if (group.length === 0) return
      const trimmed = group.map((line) => line.trim())
      const verbIndex = trimmed.findIndex((line) => VERB_DECORATOR.test(line))
      if (verbIndex !== -1 && !trimmed.some((line) => AUTH_DECORATOR.test(line))) {
        violations.push(
          `${path.relative(path.resolve(API_SRC, '../..'), file)}:${groupStartLine + verbIndex}`,
        )
      }
      group = []
    }

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i]!
      const trimmed = raw.trim()
      if (parenDepth > 0) {
        group.push(raw)
        parenDepth += (raw.match(/\(/g) ?? []).length - (raw.match(/\)/g) ?? []).length
        continue
      }
      if (trimmed === '') continue
      if (trimmed.startsWith('@')) {
        if (group.length === 0) groupStartLine = i + 1
        group.push(raw)
        parenDepth = (raw.match(/\(/g) ?? []).length - (raw.match(/\)/g) ?? []).length
        continue
      }
      finalizeGroup()
    }
    finalizeGroup()
  }

  return violations
}

describe('gates/p6 · static scan — every HTTP/SSE handler declares @RequirePermission, @SelfService or @Public (P6-FIX-05)', () => {
  it('scans a real tree, so a broken scanner cannot read as a clean one', async () => {
    const files = await typeScriptFilesUnder(API_SRC)
    expect(files.length, 'api/src should not be empty').toBeGreaterThan(20)
  })

  it('(d) finds no undeclared handler once EventsController.stream carries @SelfService — pinned, not filtered', async () => {
    // Scanned before this task: exactly ONE undeclared handler existed —
    // `api/src/platform/sse.ts:51` (`EventsController.stream`, this task's own fix).
    // No other handler in api/src was found undeclared; the pin below is therefore the
    // empty list, asserted directly against the scan's raw result (no exclusion set).
    const undeclared = await undeclaredHandlers()
    expect(undeclared, `undeclared handlers: ${JSON.stringify(undeclared)}`).toEqual([])
  })
})
