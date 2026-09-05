import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGridRows, SITES } from '@tajwal/seed-data'
import type { SuggestResponse } from '@tajwal/contracts'
import T02DailySheet from '../../src/pages/attendance/T02DailySheet'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-2 «كشف الدوام اليومي للقسم» — one department, one day, on a tablet in a supervisor's
 * hands (gate.md §3 item 6; docs/screens.md:100; tasks.md:95).
 *
 * ## What this file is really guarding, and why it is red
 *
 * `T02DailySheet.tsx` is a LANDED PROTOTYPE, unwired: `base` (T02DailySheet.tsx:189-199)
 * calls `buildGridRows()` straight from `packages/seed-data` — the CONVENTIONS §6 fallback
 * every unwired screen keeps until its wiring lane lands — and `confirmSignOff()`
 * (T02DailySheet.tsx:278-283) signs by flipping local state, never by asking a server.
 * P3-T15 (`tasks.md:95`) owns the wiring: `useDailySheet`, `useSignSheet`, and a new
 * `app/src/api/sheets.ts` that does not exist yet. Every assertion below is written against
 * that FUTURE wiring — the 200 and the real payload it will exchange with the server — so it
 * fails today for the prototype's actual reason (a fetch that is never made, a control that
 * is never rendered, a lock that is not conditioned on anything) and turns green untouched
 * the day P3-T15 lands. None of it asserts the prototype's current 404-free, request-free
 * behaviour as if that behaviour were the target.
 *
 * Four clauses, `gate.md`'s own list for this screen (§3 item 6 — "T-2 on a tablet width:
 * suggested fill pre-loaded; an out-of-roster row is violet and needs the supervisor's
 * positive acceptance; sign the sheet → DS-59 lock; T-9 prints with both signature blocks
 * (client pending)" — the T-9 clause is not this file's, see the boundary below):
 *
 *   1. SUGGESTED FILL IS PRE-LOADED, not merely available behind a button. Today the ONLY
 *      thing that turns a blank cell into a number is a manual click on «تحميل المقترح
 *      التلقائي» (`applySuggestedFill`, T02DailySheet.tsx:233-236, wired to the button at
 *      :440-442). spec.md:355 and :464 both say T-2 pre-loads it FROM THE PAYLOAD, on open.
 *   2. AN OUT-OF-ROSTER DAY IS VISUALLY DISTINCT (violet-50, spec.md:364) and PAYABLE ONLY ON
 *      A POSITIVE ACCEPTANCE (spec.md:355; `record.ts:533-548,549-552` — the `POST
 *      /attendance/{id}/accept-out-of-roster` this decision is for). Today
 *      `buildDisplayRow` (T02DailySheet.tsx:135-136) tints such a day `tone = 'warn'` — the
 *      same amber an orphan check-in punch gets (:139-140) — and shows its full seed-data
 *      hours immediately (T02DailySheet.tsx:113); nothing on the row asks anyone to accept
 *      anything.
 *   3. SIGNING IS AN ACT AGAINST THE SERVER, not a local flag. spec.md §4 gives it
 *      `POST /api/daily-sheets/{id}/sign` (`sync.ts:409-417`'s `signSheetSchema`); today
 *      `confirmSignOff()` never calls `fetch` at all.
 *   4. 44 PX TOUCH TARGETS (`tasks.md:95`, DS-54) — this one is largely already true of the
 *      prototype and is asserted as the regression guard it is, not invented as a gap.
 *
 * ## R-24 — the contract wins over spec §4's prose, and every path starts `/api`
 *
 * `POST /attendance/suggest?department=&date=` (`grid.ts:602-608`'s `suggestQuerySchema`,
 * `:611-642`'s `SuggestedFillRow`, `:649-666`'s `SuggestResponse`) and `POST
 * /attendance/{id}/accept-out-of-roster` (`record.ts:549-552`'s `acceptOutOfRosterSchema` —
 * `{reason_code_id, note}`, both nullable: "the decision IS the payload") are the two request
 * shapes this file relies on; `signSheetSchema` (`sync.ts:409-417` — `{signed_by, note}`) is
 * the third. None of them is invented here — see PD-159/R-24 (`DECISIONS.md:367`).
 *
 * PD-145 (`DECISIONS.md:338`) binds every spec to NAME a missing endpoint in its own header
 * rather than invent a shape a wiring lane must then guess at, and this file has one to name:
 * T-2's own per-employee daily-capture payload — what `useDailySheet` (spec.md §5,
 * `spec.md:464`'s own name for T-2/T-3's hook) would fetch — has NO declared response
 * contract anywhere in `packages/contracts`. `DailySheetListRow` (`sync.ts:772-789`) is the LIST screen's
 * summary-only shape (headcount and totals, no per-contract rows); `DailySheetPrintRow`
 * (`sync.ts:833-870`) is `t09`'s print-view row for a sheet already SIGNED — past the act
 * this file tests. Neither is a shape this file could mock as `useDailySheet`'s answer, so
 * **this file mocks no sheet GET at all** and every test below keeps reading `base` from
 * `buildGridRows()` (CONVENTIONS §6's fallback) the way the unwired prototype does; only the
 * suggest and sign requests are stubbed. P3-T15 must declare that response shape before a
 * `useDailySheet`-backed version of this file's suggest-fill test has anything to fetch from.
 *
 * ## msw / the fetch stub (PD-164, `DECISIONS.md:372`; §A.6 of the T03a handoff)
 *
 * `msw` is in no `package.json`. `fetch` is stubbed with `vi.stubGlobal`, exactly as the 33
 * landed page specs already do (`a09.spec.tsx`, `a12.spec.tsx`) — every reply is built INSIDE
 * the mock so a body stream is never reused across calls. `T02DailySheet.tsx` is imported
 * directly; `app/src/api/sheets.ts` is P3-T15's file and does not exist — importing it would
 * break `pnpm typecheck` (handoff §B.4).
 *
 * ## Golden numbers
 *
 * The out-of-roster fixture's DATE and JOB NUMBER are COMPUTED by calling `buildGridRows()`
 * from `@tajwal/seed-data` in this file, exactly the call `T02DailySheet.tsx:190` itself
 * makes — never hand-picked and re-typed. If the generator's seed ever changes what it
 * produces for this department, `findOutOfRosterDay()` below throws a named error instead of
 * silently asserting against a day that no longer exists (the trap PD-128 warns against for
 * the backend corpus applies here too, one layer up: the "corpus" a screen spec must not take
 * numbers from its own head is the shared dataset module, not the component under test). The
 * suggested-fill fixture's `employment_contract_id`/`person_id`/`name_ar` are COMPUTED the
 * same way, by `pickSuggestFillContract()` below — an earlier revision of this file typed
 * them as literals (`'CNT-T02-TEST-1'`, `'DEPT-JPMC-TEST'`) that matched no contract
 * `buildGridRows` ever produces for this department, so no future wiring that joins a
 * suggestion to a rendered row by `contractId` could ever have turned that test green. `t03a`
 * rework note, not a PD: caught by an Opus 5 critic re-running this file, not by any ruling.
 * `SUGGESTED_HOURS` ("10.75") stays a literal on purpose — a fixture value for the mocked
 * server response, not a business number, chosen only because no branch of the seed-data
 * generator (`packages/seed-data/src/attendance.ts:84-96`) ever produces a fractional
 * quarter-hour, so its appearance on screen can only be explained by the mocked request
 * actually being read.
 *
 * ## The boundary — what this file does not re-prove
 *
 * `api/test/gates/p3/out-of-roster.spec.ts` (landed) owns the FLAG and the GATE in full: that
 * `out_of_roster` is trigger-set and never suppressed, that the whole day's payable seconds
 * are withheld until acceptance and released on it, and the roster-change drain. This file
 * asserts only the SCREEN's own affordance — that the day reads as distinct and that leaving
 * it alone is not how it gets accepted — and calls no accept endpoint itself. `t01.spec.tsx`
 * (this wave) owns T-1's own rendering of the identical violet-50 requirement; this file
 * checks T-2's rendering only. `t09.spec.tsx` (wave 11) owns the SIGNED sheet's print view and
 * its two signature blocks (`sync.ts:899-931`'s `DailySheetPrintView`) — this file stops at
 * the signing ACT and the lock it produces, never at what gets printed. `t03.spec.tsx` (this
 * wave) owns the weekly view. `t08.spec.tsx` (wave 11) owns the per-row adjustment write path
 * (`PUT /attendance/{id}`) that T-2's own «تعديل / إضافة ملاحظة» modal (BR-16) would use —
 * this file never opens that modal or asserts its request. Money does not appear on this
 * screen at all (T-2 shows hours, never JOD), so CONVENTIONS §6's money-as-strings rule has
 * no clause to test here.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T2 = screenDef('T-2')

// ── the seed-data fixture (computed, not hand-picked — see "Golden numbers" above) ──────────

const JPMC = SITES.find((s) => s.id === 'JPMC')!
/** `T02DailySheet.tsx:26-27,164` — the screen's own default department. */
const DEPT = JPMC.departments[0]!
/** `T02DailySheet.tsx:165` — the screen's own default date. */
const DEFAULT_DATE = '2026-08-18'
const YEAR = 2026
const MONTH = 8

/**
 * The first day this department has an unlocked `'خارج الروستر'` cell in August 2026, per
 * `packages/seed-data/src/attendance.ts:90`'s own generator — the exact call
 * `T02DailySheet.tsx:190` makes. "Unlocked" excludes the period-locked first ten days of the
 * month (`attendance.ts:98`'s `locked: d <= 10 && month === 8`) so the row's only reason to be
 * unactionable is the one this file is testing, not an unrelated period lock.
 */
function findOutOfRosterDay(): { date: string; jobNo: string } {
  const rows = buildGridRows('JPMC', DEPT, YEAR, MONTH)
  for (const row of rows) {
    for (const cell of row.days) {
      if (cell.kind === 'خارج الروستر' && !cell.locked) {
        return { date: cell.date, jobNo: row.jobNo }
      }
    }
  }
  throw new Error(
    `packages/seed-data no longer generates an unlocked 'خارج الروستر' day for ${DEPT} in ` +
      `${YEAR}-${MONTH} — t02.spec.tsx's out-of-roster fixture needs a different department`,
  )
}

/**
 * A real contract from the same (department, year, month) the sheet itself renders —
 * computed the same way `findOutOfRosterDay()` above is (see "Golden numbers"), and for the
 * identical reason: `employment_contract_id` is the JOIN KEY the component uses once wired
 * (`T02DailySheet.tsx:194`'s `contractId`, `:506`'s `rowKey`), and a literal id belonging to
 * no row `base` ever builds can never be joined to a rendered input — the defect this
 * replaces (delta brief blocker #1; the literal it replaced was `'CNT-T02-TEST-1'`).
 */
function pickSuggestFillContract(): { contractId: string; jobNo: string; name: string } {
  const [row] = buildGridRows('JPMC', DEPT, YEAR, MONTH)
  if (!row) {
    throw new Error(
      `packages/seed-data produced no contract for ${DEPT} in ${YEAR}-${MONTH} — t02.spec.tsx's ` +
        'suggested-fill fixture needs a different department',
    )
  }
  return { contractId: row.contractId, jobNo: row.jobNo, name: row.name }
}

// ── the fetch stub (PD-164 / §A.6 — no msw, built here, matching a09/a12) ───────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

/** Later registrations win, so one test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared Response object — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`), and this file's suggest route is meant to be
      // read on every render, not only the first.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this test answers that request — surfaced as an envelope in the failure
    // message rather than thrown, exactly as a09.spec.tsx's fallback does.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t02.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T2.path]}>
        <T02DailySheet screen={T2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The one row that mentions a job number — `Code` (`ui/Num.tsx:52-54`) renders it verbatim. */
function rowFor(jobNo: string): HTMLElement {
  const matches = Array.from(document.querySelectorAll('tbody tr')).filter((tr) =>
    (tr.textContent ?? '').includes(jobNo),
  )
  if (matches.length !== 1) {
    throw new Error(`expected exactly one sheet row for job #${jobNo}, found ${matches.length}`)
  }
  return matches[0] as HTMLElement
}

// ── 1. suggested fill (spec.md §2.10 line 355, §5 line 464) ─────────────────────────────────

describe('T-2 pre-loads the suggested fill from the server, not from a manual click', () => {
  it('asks POST /api/attendance/suggest for the sheet\'s own date on open, and renders its answer without anyone touching «تحميل المقترح التلقائي»', async () => {
    const SUGGESTED_HOURS = '10.75'
    // Computed, not hand-picked — see "Golden numbers" and `pickSuggestFillContract()`
    // above. `department_id` is `DEPT`, the same real Arabic department name this file
    // already binds itself at its own top (delta brief blocker #1).
    const { contractId, jobNo, name } = pickSuggestFillContract()
    const body: SuggestResponse = {
      department_id: DEPT,
      date: DEFAULT_DATE,
      rows: [
        {
          employment_contract_id: contractId,
          person_id: `PERSON-${jobNo}`,
          name_ar: name,
          suggested_seconds: { seconds: 38_700 },
          suggested_hours: SUGGESTED_HOURS,
          kind: 'عمل',
          pattern_code: 'شفت-أ',
          source: 'segment',
          record_id: null,
        },
      ],
      total_row_count: 1,
      totals: { suggested_seconds: { seconds: 38_700 }, with_suggestion: 1, without_suggestion: 0 },
    }
    serve('POST', /^\/api\/attendance\/suggest(\?|$)/, { body })

    mount()

    // The request itself must fire unprompted — nobody has clicked anything yet. Waiting
    // rather than asserting synchronously because the real hook will resolve asynchronously;
    // today it never resolves at all, and this throw is what the timeout reports instead of
    // a bare "expected length > 0".
    const [suggestCall] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/attendance\/suggest/)
      if (posts.length === 0) {
        throw new Error(
          'T-2 never asked for the suggested fill on open (POST /api/attendance/suggest, ' +
            'spec.md §4 / grid.ts:602-608) — the only thing that fills a blank cell today is ' +
            'a manual click on «تحميل المقترح التلقائي» (T02DailySheet.tsx:233-236,440-442)',
        )
      }
      return posts
    })
    expect(
      suggestCall?.url,
      `the suggest request did not carry the sheet's own date (2026-08-18): ${suggestCall?.url}`,
    ).toContain(`date=${DEFAULT_DATE}`)

    // Available on request is not pre-loaded: the value has to already be ON SCREEN.
    const inputs = await waitFor(() => {
      const found = screen.queryAllByDisplayValue(SUGGESTED_HOURS)
      if (found.length === 0) {
        throw new Error(
          `the server's suggested ${SUGGESTED_HOURS}h answer never reached an input — spec.md:355 ` +
            'says T-2 pre-loads it "from the payload", not merely offers it behind a button',
        )
      }
      return found
    })
    // DS-11/DS-51 — every number, including one this file injected through the mock, stays
    // inside `.num` for LTR isolation; the input already carries that class today
    // (T02DailySheet.tsx:341), so this half is expected to pass once the value above renders.
    expect(inputs[0]?.className, 'the pre-loaded hours field lost its .num styling').toMatch(/\bnum\b/)
  })
})

// ── 2. out-of-roster: distinct, and not accepted by being left alone (spec.md §2.10 line 355, §2.12 line 364) ──

describe('T-2 marks an out-of-roster day distinctly and does not accept it by default', () => {
  it('tints the row violet-50 — the vocabulary DataTable\'s own tone map does not have yet', () => {
    const { date, jobNo } = findOutOfRosterDay()
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: date } })

    const row = rowFor(jobNo)
    // `DataTable.tsx:38`'s `rowTone` type and `:54-60`'s `TONE` map are closed over five
    // members (`ok · warn · danger · muted · info`) applied at `:111` — none of them is
    // violet. `T02DailySheet.tsx:135-136` puts an out-of-roster day in `'warn'`, the SAME
    // amber an orphan check-in punch gets (`:139-140`), which is exactly the "not visually
    // distinct" spec.md:364 forbids.
    expect(
      row.className,
      `the out-of-roster row for #${jobNo} on ${date} is not violet-50 — it is rendered with ` +
        'the same tone as any other exception (DataTable.tsx:54-60 has no violet member)',
    ).toMatch(/violet/)
  })

  it('offers a positive acceptance control on the row — it is not accepted by being left alone', () => {
    const { date, jobNo } = findOutOfRosterDay()
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: date } })

    const row = rowFor(jobNo)
    // Read but not (yet) asserted on: gate.md §3 item 6 also asks that the day's hours be
    // WITHHELD until accepted, not merely flagged. This file stops at "a control exists"
    // rather than asserting a specific withheld representation (0? disabled? a separate
    // pending total?) — none of gate.md, spec.md:355 or `record.ts:533-548` names the shape,
    // and inventing one here risks the same un-greenable-assertion trap blocker #1 of the
    // delta rework was caught on. `out-of-roster.spec.ts` (landed) is where the withholding
    // itself — the flag and the payable-seconds gate — is actually proven; see the boundary
    // note in this file's header.
    const hoursShown = row.querySelector('input[type="number"]')?.getAttribute('value') ?? '?'
    // Narrowed to a NAMED control (delta brief non-blocking note #1): an unlabelled
    // `queryByRole('checkbox')` would match ANY checkbox T-15 puts on the row — a bulk-select
    // or an unrelated exceptions checkbox — and turn this green with no acceptance affordance
    // actually wired. `a12.spec.tsx:358-363`'s `ackControl` accepts the same bare checkbox
    // for ITS screen (with its own doc comment saying why one control is enough there); T-2's
    // row already carries an unrelated edit button and may gain more, so this file does not
    // borrow that precedent and names the checkbox instead.
    const acceptControl =
      within(row).queryByRole('button', { name: /قبول|اعتماد الاستثناء/ }) ??
      within(row).queryByRole('checkbox', { name: /قبول|اعتماد/ })
    if (!acceptControl) {
      throw new Error(
        `T-2 offers no NAMED positive-acceptance control on the out-of-roster row for #${jobNo} — ` +
          `its hours already read "${hoursShown}" and its only action is the generic ` +
          '«تعديل / إضافة ملاحظة» edit button (T02DailySheet.tsx:379-391). spec.md:355 and ' +
          "record.ts:533-548's own words — \"it is a POSITIVE decision, not a default\" — " +
          'both forbid a day that becomes payable by being left alone',
      )
    }
  })
})

// ── 3. signing is a server act (spec.md §4 line 453; sync.ts:409-417; DS-59; PD-143) ────────

describe('T-2 signs through the server, not a local flag', () => {
  function openSignOffAndConfirm() {
    fireEvent.click(screen.getByRole('button', { name: 'اعتماد وتوقيع الكشف اليومي' }))
    fireEvent.click(screen.getByRole('button', { name: /^تأكيد وتوقيع الكشف/ }))
  }

  it('posts to POST /api/daily-sheets/{id}/sign with an Idempotency-Key', async () => {
    mount()
    openSignOffAndConfirm()

    const [signCall] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)
      if (posts.length === 0) {
        throw new Error(
          'T-2 signs by flipping local state — no POST /api/daily-sheets/{id}/sign was sent ' +
            '(spec.md §4; sync.ts:409-417\'s signSheetSchema). confirmSignOff() ' +
            '(T02DailySheet.tsx:278-283) only calls setSigned(true) locally',
        )
      }
      return posts
    })
    // CONVENTIONS §4 — every mutating endpoint carries one; a double-tap on a flaky tablet
    // connection in a plant must not sign the sheet twice.
    expect(
      headerOf(signCall?.init ?? {}, 'Idempotency-Key'),
      'the sign request carries no Idempotency-Key',
    ).toBeTruthy()
  })

  it('shows the DS-59 lock only once the server confirms the signature — never before, and never merely on the click', async () => {
    // POST /daily-sheets/{id}/sign has a declared REQUEST shape (`signSheetSchema`,
    // sync.ts:409-417) but no declared RESPONSE type anywhere in packages/contracts — the
    // gap this file's header names in PD-145's terms is the sheet GET, not this POST, but
    // the same rule applies: don't invent one. `{}` is a neutral 2xx body; nothing below
    // reads a field off it, only the status.
    serve('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/, { status: 200, body: {} })
    mount()

    // The POSITIVE control gate.md §3 item 6 asks for and the delta rework's blocker #2
    // found missing: before anyone has signed anything, the sheet must not already read as
    // locked. Already true of the prototype today (`signed` defaults to `false`) and
    // asserted here as the regression guard it is, not invented as a gap.
    expect(
      screen.queryAllByText('مقفل'),
      'the sheet reads as locked before anyone has signed it',
    ).toHaveLength(0)

    openSignOffAndConfirm()

    // The badge must be provably tied to a REQUEST landing, not to the click alone — the
    // prototype's `confirmSignOff()` (T02DailySheet.tsx:278-283) already flips `signed` to
    // `true` synchronously on click, with NO fetch at all, so a bare "does the badge
    // eventually appear" check would pass TODAY for exactly the wrong reason (the local
    // flip, not the mocked 200 below). Requiring the POST first is what makes this test's
    // own red the missing-fetch one — the same call `posts to POST ... Idempotency-Key`
    // above already proves is missing — rather than a false green on the current prototype.
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/).length === 0) {
        throw new Error(
          'T-2 never sent the sign request at all — confirmSignOff() ' +
            '(T02DailySheet.tsx:278-283) flips `signed` locally with no fetch, so the badge ' +
            'below cannot yet be attributed to the (mocked) 200 this test configured',
        )
      }
    })

    // DS-59 / PD-143 (DECISIONS.md:336) — only now, with the request proven sent, does the
    // badge appearing mean the mocked 200 above was actually read.
    await waitFor(() => {
      if (screen.queryAllByText('مقفل').length === 0) {
        throw new Error(
          'no مقفل badge appeared after the (mocked) 200 the server sent back for the ' +
            'signature — T-2 signs by flipping local state, never by reading a server ' +
            'response (T02DailySheet.tsx:278-283)',
        )
      }
    })
  })

  it('does not show the DS-59 lock when the server refuses the signature', async () => {
    // The server's refusal — a second station already signed the same sheet. The stub is
    // configured for completeness (once wired, this is the shape it must read); the
    // assertion below fails today regardless of what it answers, because nothing reads it.
    serve('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/, {
      status: 409,
      body: {
        code: 'DailySheetAlreadySigned',
        message_ar: 'هذا الكشف موقَّع مسبقاً من محطة أخرى',
        message_en: 'this daily sheet was already signed from another station',
        details: {},
        trace_id: '01TRACE0000000000000000099',
      },
    })
    mount()
    openSignOffAndConfirm()

    // Wait for the (mocked) refusal to actually have been SENT before checking the badge
    // is absent — a synchronous check right after the click (the shape this test had
    // before the delta rework) passes just as well on a request that simply has not
    // resolved yet as it does on a 409 correctly read, which is blocker #2's "passes for
    // the wrong reason" failure mode. Today this throws — no request is ever sent at all.
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/).length === 0) {
        throw new Error(
          'T-2 never sent the sign request at all, so the mocked 409 above was never even ' +
            'reachable (confirmSignOff(), T02DailySheet.tsx:278-283, calls no fetch)',
        )
      }
    })

    // DS-59 / PD-143 (DECISIONS.md:336) — the cell lock IS a signed daily_sheet, so a sheet
    // the server refused to sign must not read as locked.
    expect(
      screen.queryAllByText('مقفل'),
      'the sheet reads as locked even though the (mocked) sign request was refused with 409',
    ).toHaveLength(0)
  })
})

// ── 4. touch targets — regression guard, not a gap (tasks.md:95; DS-54) ─────────────────────

/**
 * The declared height, read from the class list rather than computed layout — jsdom has no
 * layout engine. `Button touch` renders `min-h-[44px]` (`ui/Button.tsx:29`); the approved-
 * hours input carries the same class directly (`T02DailySheet.tsx:341`). Same helper shape as
 * `r06.spec.tsx`'s and `e07.spec.tsx`'s `declaredTargetHeight`.
 */
function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?h-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?h-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4 // tailwind's 4px scale: h-11 is 44px
  return null
}
const TOUCH_MIN_PX = 44

describe('touch targets survive the wiring (gate.md §3 item 6; tasks.md:95; DS-54)', () => {
  it('keeps the sign-off action and every approved-hours cell at ≥44px', () => {
    const { container } = mount()

    const signOff = screen.getByRole('button', { name: 'اعتماد وتوقيع الكشف اليومي' })
    expect(
      declaredTargetHeight(signOff),
      'the primary sign-off action declares no ≥44px target',
    ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)

    const hoursInputs = Array.from(container.querySelectorAll('input[type="number"]'))
    expect(hoursInputs.length, 'the sheet rendered no approved-hours cells to check').toBeGreaterThan(0)
    for (const input of hoursInputs) {
      expect(
        declaredTargetHeight(input),
        'an approved-hours cell declares no ≥44px target — a supervisor is tapping this, not clicking it',
      ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }
  })
})
