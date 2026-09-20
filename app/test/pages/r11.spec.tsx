import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonListRow, TransitionDayRow } from '@tajwal/contracts'
import { TRANSITION_DAYS } from '@tajwal/seed-data'
import R11TransitionDays from '../../src/pages/roster/R11TransitionDays'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-11 «أيام الانتقال» against the real API (phase-2 spec §4 and §5, README §6).
 *
 * The screen is one idea: **a transition day is a fact somebody else wrote, and this
 * screen can only read it.** `transition_day_override` is APPEND-ONLY BY PRIVILEGE — the
 * application role holds `SELECT` and `INSERT` and no `UPDATE` and no `DELETE`, and the
 * `INSERT` happens inside a flip confirm and nowhere else (migration 0200's own header,
 * `transition-day.controller.ts`'s: *"a FACT the flip already wrote … not a projection
 * cache — there is nothing here to refresh, only to read back"*). A flip that was wrong is
 * corrected by a LATER FLIP, which is also the only thing that leaves the first one
 * visible. So an edit control on this screen is not merely unimplemented, it is
 * unimplementable: the grant is not there, and if it were, it would erase the only record
 * able to explain how a man's month was counted.
 *
 * This file automates gate.md §3 check 7 verbatim — *"R-11: the new override row is there
 * (date, A1 → A2, 6 + 6, rule, flip id); no edit control exists"* — and the §5 R-11 row:
 * *the override rows (date, outgoing, incoming, `outgoing + incoming`, rule, flip link);
 * day axis LTR; read-only.* Five things, all of them on the ROW, because the row is what
 * the gate reads.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `TRANSITION_DAYS` from `src/data` and then SYNTHESISES two more flips on top of it —
 * `EXTRA_FLIP_2` over `employeesBySite('JPMC').slice(8, 16)` and `EXTRA_FLIP_3` over
 * `.slice(16, 20)` — 34 rows across three flips that never happened, with an `i % 3` for
 * the rule and an `i % 4` for the hours. Every assertion below fails against that, and
 * that is the point.
 *
 * Written red for the wiring lane (P2-T13); made green by `app/src/api/rostering.ts`
 * (`useTransitionDays`) + `R11TransitionDays.tsx`.
 *
 * The five choices a01.spec.tsx states once, and this file keeps:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed; the sixteen
 *   phase-1 page specs share this fetch-stub pattern and one convention beats two. Each
 *   reply is built INSIDE the mock so every call gets a fresh `Response` — a body stream
 *   can be consumed once, and two components reading the same query must not make the
 *   second one look broken.
 *
 *   No `app/src/api/rostering.ts` is imported. It does not exist yet — the wiring lane
 *   creates it — and importing it would break `pnpm typecheck`, which is part of the gate.
 *   A spec that cannot compile is not a red test, it is a broken build. So the PAGE is
 *   imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends. `TransitionDayRow` is imported
 *   from `@tajwal/contracts` rather than retyped, and `GET /transition-days` answers in
 *   the `{rows, total_row_count, totals}` ENVELOPE its controller builds — not a bare
 *   array. That envelope is CONVENTIONS §4 / INV-9 and it has already cost this phase a
 *   day: PD-94 records four specs that read the body flat, two of them found only when
 *   P2-T10 made the flip work and the headline gate case failed with the implementation
 *   entirely correct. `GET /persons` is stubbed but never asserted (see below), present
 *   only so a wiring that resolves a name is not answered with a 501.
 *
 *   No case asks for a REASON, and no case asks for a confirmation, because this screen
 *   writes nothing at all. The reason lives on the flip (`confirmFlipSchema`, PD-44) and
 *   R-6 collects it; asserting a prompt here would send the wiring lane to build a form
 *   for an endpoint that does not exist.
 *
 *   The dates are NOT computed from the clock, and that is the deliberate inverse of
 *   a01's choice. A transition day is a dated fact about a day that has already happened —
 *   `t.date` on a row the flip wrote — not a position relative to today. gate.md's own G4
 *   walk names 2026-06-14; the fixture below stays in June 2026 for the same reason the
 *   corpus does. The one thing read off the clock is nothing at all: no assertion here
 *   changes meaning next year.
 *
 * MONEY AND HOURS. There is no money on this screen. Hours arrive as INTEGER SECONDS on
 * `TransitionDayRow` — `seconds`, `outgoing_seconds`, `incoming_seconds` — and 43,200 is
 * twelve hours. `<Num kind="hours">` renders one decimal (`fmtHours`), so the day is
 * «12.0» and a half is «6.0». A screen that hands seconds to that formatter prints
 * «43,200.0», which is why one case below asserts the raw second count never reaches a
 * human eye.
 *
 * THE PD-99 TRIPLE, which is the whole of §2 below. `boundary_split` is read off the two
 * halves the flip stored — `outgoing_seconds > 0 AND incoming_seconds > 0` — NOT off the
 * rule name (migration 0207, whose header tabulates all four cases). ONE rule,
 * `split_at_handover`, produces all three of these:
 *
 *   handover inside the outgoing window   21,600 + 21,600  split      (6 + 6)
 *   handover on the window's own START         0 + 43,200  whole      (the arriving crew takes it)
 *   handover on the window's own END      43,200 + 0       whole      (the leaving crew keeps it)
 *
 * The last two are PD-92's mirror images — `boundarySplit()`'s own comment: the difference
 * «is invisible to any check on the TOTAL, because both answers preserve outgoing +
 * incoming = nominal; it is only visible in WHICH CREW IS CREDITED». So the fixture carries
 * three rows with the SAME rule and the SAME total of 43,200 s, differing only in their
 * halves; they must not render the same way. That is this file's first POSITIVE CONTROL: a
 * screen that decides «انقسام» from `rule_applied` marks all three, a screen that decides it
 * from `outgoing_seconds === 0` marks the third wrongly, and no amount of care about the
 * rule name gets any of them right. Its aggregate form is the «أيام الانقسام» tile, which
 * counts by the halves and must therefore read 2 (the 6 + 6 day and the `double_shift`
 * day — 0207's third line: «both rosters worked») where the rule name reads 3.
 *
 * Its second: `double_shift` is 18 h (43,200 + 21,600) and `enforced_rest` is 0 h
 * (0 + 0). A hard-coded «12.0» — or the prototype's `NOMINAL_DAY_HOURS = 12` — passes
 * all three twelve-hour rows and fails these two.
 *
 * And the anti-tautology floor: §1's first case counts the rows on screen and looks each
 * one up by the date the server sent, so a component that renders nothing, or renders a
 * spinner forever, fails there before anything subtler is asked.
 *
 * NEW SURFACE THIS FILE NAMES. The prototype has no month control, no cut-over field and
 * no whole-transfer wording, so these three are part of the specification the wiring lane
 * must build:
 *
 *   «الشهر» — a toolbar control carrying the `period` the read is scoped to. `GET
 *   /transition-days` takes `?contract=&department=&period=` and none of them is
 *   mandatory; a screen that sends none asks for every transition day the legal entity has
 *   ever written and grows without bound. The value on the wire is `YYYY-MM`
 *   (`periodString`), never the Arabic month name.
 *
 *   «لحظة القلب» — `cutover_moment`, in the detail card. It is س6's answer («وين بوقفه
 *   ووين بخليه؟») and the only field on the row that says WHERE the twelve hours were cut.
 *   It is nullable, and `flip/transition.ts` says exactly when: «`cutover_moment` is null
 *   for `double_shift` and `enforced_rest`: neither rule stands on a single shift's
 *   handover» — a `double_shift` day is two whole patterns' claims stacked and an
 *   `enforced_rest` day has no shift in it to hand over at all. (spec §2.3 writes 00:00
 *   for those two; the landed code writes NULL, and the fixture follows the landed code.)
 *   A null must not reach the screen as «null».
 *
 *   «تحويل كامل» — gate.md §3's walk, step 2, is where the phrase is written: R-1's live
 *   hint reads «تحويل كامل» when the handover is set to the window's edge. Borrowed here so
 *   R-1's hint and R-11's row say the same thing about the same fact.
 *
 * Everything else is queried by the text a user would actually look for: the date as
 * `fmtDate` writes it, the pattern CODES the server sends (`A1`, `A2`), the Arabic rule
 * label, the flip id.
 *
 * TWO THINGS THIS FILE DELIBERATELY DOES NOT ASSERT, both reported rather than worked
 * around. `GET /transition-days` sends `person_id` and `employment_contract_id` and NO
 * NAME, while the approved layout has an «الموظف» column — so §3's identity case accepts
 * either a name the server sent through `GET /persons` or the id itself, and refuses only
 * a name nobody sent. And spec §5 calls the flip a «flip link» while no screen in the
 * registry renders a single `flip_event`, so the flip id is asserted as STATED (whole, so
 * it can be carried to `GET /flips/{id}`), not as navigable.
 */

// ── the screen ──────────────────────────────────────────────────────────────

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R11 = screenDef('R-11')

const HERE = dirname(fileURLToPath(import.meta.url))
const pageSource = () =>
  readFileSync(resolve(HERE, '../../src/pages/roster/R11TransitionDays.tsx'), 'utf8')

// ── the fixture ─────────────────────────────────────────────────────────────
//
// Five flips in June 2026, one contract each, chosen so that every branch of PD-99's
// "read the halves, not the rule" is on screen at once and none of them can be told from
// another by its rule name alone.

const EC_MORNING = '01JEC00000000000000MORNING'
const EC_KEPT = '01JEC0000000000000000KEPT1'
const EC_EVENING = '01JEC00000000000000EVENING'
const EC_DOUBLE = '01JEC000000000000000DOUBLE'
const EC_REST = '01JEC00000000000000000REST'

const P_MORNING = '01JPERSON000000000MORNING1'
const P_KEPT = '01JPERSON0000000000KEPT001'
const P_EVENING = '01JPERSON000000000EVENING1'
const P_DOUBLE = '01JPERSON000000000DOUBLE01'
const P_REST = '01JPERSON00000000000REST01'

const FLIP_SPLIT = '01JFLIP0000000000000JUNE14'
const FLIP_KEPT = '01JFLIP0000000000000JUNE17'
const FLIP_WHOLE = '01JFLIP0000000000000JUNE21'
const FLIP_DOUBLE = '01JFLIP0000000000000JUNE25'
const FLIP_REST = '01JFLIP0000000000000JUNE28'
const FLIP_JULY = '01JFLIP0000000000000JULY12'

const patternId = (code: string) => `01JPATTERN000000000000${code}`

/**
 * G4, on the row it leaves behind. One contract on Phosphate A1 (morning, 06:00–18:00 @
 * 12:00) flipped to A2 (evening) with `split_at_handover`: the handover falls INSIDE the
 * outgoing window, so the day is two crews' halves — 21,600 outgoing + 21,600 incoming =
 * 43,200 — and `transition_day_override_halves_sum` (migration 0200) CHECKs that they add
 * up. The outgoing 21,600 is the number the phase gate follows into المطلوب (gate §2,
 * `g4-single-employee-midmonth-flip.spec.ts`), which is why the row has to be able to say
 * it out loud rather than only show the twelve.
 */
const SPLIT_DAY: TransitionDayRow = {
  id: '01JTDAY000000000000SPLIT01',
  employment_contract_id: EC_MORNING,
  person_id: P_MORNING,
  date: '2026-06-14',
  seconds: 43200,
  day_kind: 'work',
  rule_applied: 'split_at_handover',
  outgoing_pattern_id: patternId('A1'),
  outgoing_pattern_code: 'A1',
  outgoing_pattern_name_ar: 'الفوسفات — صباحي ثابت',
  incoming_pattern_id: patternId('A2'),
  incoming_pattern_code: 'A2',
  incoming_pattern_name_ar: 'الفوسفات — مسائي ثابت',
  outgoing_seconds: 21600,
  incoming_seconds: 21600,
  flip_event_id: FLIP_SPLIT,
  cutover_moment: '12:00',
  // `t.created_at::text` on a TIMESTAMPTZ (migration 0200), which is what `read.ts` selects
  // — not an ISO `T…Z`. The difference is invisible to `fmtDateTime` and visible to anybody
  // who writes a client-side parser against the wrong one.
  created_at: '2026-06-11 09:14:00+00',
}

/**
 * The same rule, the same twelve hours, and NOT a split — the FIRST of PD-92's two mirror
 * edges. A2 is the evening shift (18:00–06:00 @ 18:00): its handover sits on the window's
 * own START, «nothing is left behind, the arriving crew takes the whole day»
 * (`boundarySplit()`), so the day is 0 + 43,200 and `boundary_split` is false (0207). This
 * row and the one above are indistinguishable by `rule_applied` and by `seconds`; only the
 * halves separate them.
 */
const WHOLE_TRANSFER: TransitionDayRow = {
  ...SPLIT_DAY,
  id: '01JTDAY000000000000WHOLE01',
  employment_contract_id: EC_EVENING,
  person_id: P_EVENING,
  date: '2026-06-21',
  outgoing_pattern_id: patternId('B2'),
  outgoing_pattern_code: 'B2',
  outgoing_pattern_name_ar: 'الفوسفات — مسائي بديل',
  incoming_pattern_id: patternId('B1'),
  incoming_pattern_code: 'B1',
  incoming_pattern_name_ar: 'الفوسفات — أسبوعي',
  outgoing_seconds: 0,
  incoming_seconds: 43200,
  flip_event_id: FLIP_WHOLE,
  cutover_moment: '18:00',
  created_at: '2026-06-18 07:02:00+00',
}

/**
 * PD-92's OTHER edge, and the reason `boundarySplit()` was rewritten: a handover on the
 * window's own END — a morning shift 06:00–18:00 handed over at 18:00 — leaves the whole
 * day with the crew ALREADY WORKING IT, 43,200 + 0. «Nobody arrives inside it, the leaving
 * crew keeps the whole day.»
 *
 * Same rule again, same 43,200 s again, and the exact mirror of the row above: a screen
 * that decided «تحويل كامل» by testing `outgoing_seconds === 0` gets that one right and
 * this one wrong, while crediting the twelve hours to a crew that did not work them. Both
 * answers preserve `outgoing + incoming = nominal`, which is precisely why no check on the
 * total can see the difference.
 */
const KEPT_BY_OUTGOING: TransitionDayRow = {
  ...SPLIT_DAY,
  id: '01JTDAY0000000000000KEPT01',
  employment_contract_id: EC_KEPT,
  person_id: P_KEPT,
  date: '2026-06-17',
  outgoing_pattern_id: patternId('A1'),
  outgoing_pattern_code: 'A1',
  outgoing_pattern_name_ar: 'الفوسفات — صباحي ثابت',
  incoming_pattern_id: patternId('B1'),
  incoming_pattern_code: 'B1',
  incoming_pattern_name_ar: 'الفوسفات — أسبوعي',
  outgoing_seconds: 43200,
  incoming_seconds: 0,
  flip_event_id: FLIP_KEPT,
  cutover_moment: '18:00',
  created_at: '2026-06-15 06:40:00+00',
}

/**
 * `double_shift`: 12 h outgoing + 6 h incoming = 18 h on one calendar day, `day_kind`
 * still `work` (gate §2, `transition-rules.spec.ts`). FR-ATT-9 raises the >16 h alert in
 * phase 3 and it does NOT block — the flip is a decision somebody with the authority made,
 * and an alert that blocks it is an alert that gets worked around. `cutover_moment` is
 * null: there is no handover to stand on, the day turns over at midnight.
 */
const DOUBLE_SHIFT: TransitionDayRow = {
  ...SPLIT_DAY,
  id: '01JTDAY00000000000DOUBLE01',
  employment_contract_id: EC_DOUBLE,
  person_id: P_DOUBLE,
  date: '2026-06-25',
  seconds: 64800,
  rule_applied: 'double_shift',
  outgoing_pattern_id: patternId('A3'),
  outgoing_pattern_code: 'A3',
  outgoing_pattern_name_ar: 'الفوسفات — صباحي ممتد',
  incoming_pattern_id: patternId('B3'),
  incoming_pattern_code: 'B3',
  incoming_pattern_name_ar: 'الفوسفات — أسبوعي ممتد',
  outgoing_seconds: 43200,
  incoming_seconds: 21600,
  flip_event_id: FLIP_DOUBLE,
  cutover_moment: null,
  created_at: '2026-06-22 11:30:00+00',
}

/** `enforced_rest`: nobody worked it. 0 + 0, `day_kind` `rest`, and it is still a ROW — a
 *  day the man was rostered for and did not work is exactly the day somebody asks about. */
const ENFORCED_REST: TransitionDayRow = {
  ...SPLIT_DAY,
  id: '01JTDAY0000000000000REST01',
  employment_contract_id: EC_REST,
  person_id: P_REST,
  date: '2026-06-28',
  seconds: 0,
  day_kind: 'rest',
  rule_applied: 'enforced_rest',
  outgoing_pattern_id: patternId('A4'),
  outgoing_pattern_code: 'A4',
  outgoing_pattern_name_ar: 'الفوسفات — صباحي راحة',
  incoming_pattern_id: patternId('B4'),
  incoming_pattern_code: 'B4',
  incoming_pattern_name_ar: 'الفوسفات — أسبوعي راحة',
  outgoing_seconds: 0,
  incoming_seconds: 0,
  flip_event_id: FLIP_REST,
  cutover_moment: null,
  created_at: '2026-06-26 05:45:00+00',
}

/** `ORDER BY t.date` — the order `projections/read.ts` returns them in. */
const JUNE_ROWS = [SPLIT_DAY, KEPT_BY_OUTGOING, WHOLE_TRANSFER, DOUBLE_SHIFT, ENFORCED_REST]

/** The days two crews each worked part of — `outgoing_seconds > 0 AND incoming_seconds > 0`,
 *  migration 0207's rule read off this fixture: the 6 + 6 day and the `double_shift` day.
 *  THREE of these five carry `split_at_handover`, which is the point. */
const SPLIT_DAY_COUNT = 2

/** July holds ONE row and none of June's, so a month control that re-reads can be told
 *  from one that filters a list it already had. */
const JULY_ROW: TransitionDayRow = {
  ...SPLIT_DAY,
  id: '01JTDAY0000000000000JULY01',
  date: '2026-07-12',
  outgoing_pattern_code: 'A2',
  outgoing_pattern_name_ar: 'الفوسفات — مسائي ثابت',
  incoming_pattern_code: 'A1',
  incoming_pattern_name_ar: 'الفوسفات — صباحي ثابت',
  flip_event_id: FLIP_JULY,
  created_at: '2026-07-09 08:20:00+00',
}

/**
 * `GET /persons` — served, never asserted. The row carries `person_id` and no name, so a
 * wiring that fills the «الموظف» column has to resolve it somewhere; this is here so that
 * reach is answered with people rather than with a 501. Which of these names appears — or
 * whether the screen states the id instead — is left open on purpose (§3).
 */
const PERSONS: PersonListRow[] = [
  {
    id: P_MORNING,
    master_job_number: '10442',
    name_ar: 'سامي عبدالله المجالي',
    status: 'active',
    sites: ['JPMC'],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  },
  {
    id: P_KEPT,
    master_job_number: '10489',
    name_ar: 'وليد راشد الحوامدة',
    status: 'active',
    sites: ['JPMC'],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  },
  {
    id: P_EVENING,
    master_job_number: '10517',
    name_ar: 'نايف حمدان الطراونة',
    status: 'active',
    sites: ['JPMC'],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  },
  {
    id: P_DOUBLE,
    master_job_number: '10633',
    name_ar: 'عمر خالد الشوابكة',
    status: 'active',
    sites: ['JPMC'],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  },
  {
    id: P_REST,
    master_job_number: '10704',
    name_ar: 'فادي منصور العزام',
    status: 'active',
    sites: ['JPMC'],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  },
]

/**
 * What only the PROTOTYPE can put on screen. `TRANSITION_DAYS` is imported rather than
 * transcribed so this detector cannot drift away from the fallback it is detecting:
 * `packages/seed-data/src/roster.ts` builds 22 rows over `EMPLOYEES.slice(0, 22)`, all
 * dated 2026-06-16, all «قلب روستر FLIP-2026-014». CONVENTIONS §6 is explicit that a wired
 * screen DELETES its fake-data fallback rather than commenting it out, and this is why: a
 * transition day is the ONLY record able to prove how a boundary day was counted, and an
 * invented one sitting beside a real one is worse than either alone.
 */
const PROTOTYPE_PERSON = TRANSITION_DAYS[0]!.name
const PROTOTYPE_JOB_NO = TRANSITION_DAYS[0]!.jobNo
const PROTOTYPE_FLIPS = ['قلب روستر FLIP-2026-014', 'قلب روستر FLIP-2026-021', 'قلب روستر FLIP-2026-030']
const PROTOTYPE_PATTERN_NAMES = ['الفوسفات A1 — صباحي', 'الفوسفات A2 — ليلي', 'الفوسفات B1 — أسبوعي']
/** The prototype's fourth "rule". There are THREE (`TRANSITION_DAY_RULES`), and this is
 *  not one of them — it is what a WHOLE TRANSFER looks like, which PD-99 says is a
 *  property of the halves and not a rule anybody can choose. */
const PROTOTYPE_FOURTH_RULE = 'ساعات كاملة لليوم الداخل'
/** 2026-06-16 as `fmtDate` writes it — the date of a flip that never happened. */
const PROTOTYPE_DATE = '16/06/2026'

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // `TransitionDayController.list` takes the length of the scoped set: `/transition-days`
  // is not paged (`projections/read.ts` — one `SELECT` with an `ORDER BY t.date` and no
  // `LIMIT`), so this fixture cannot make `total_row_count` differ from `rows.length`
  // without inventing an API. What INV-9 still buys here is asserted in §1: the number
  // stated on screen is the one the SERVER counted, not the 34 the prototype counted off
  // an array it built itself.
  total_row_count: rows.length,
  totals: {},
})

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.transition_day.read',
  details: { required: ['rostering.transition_day.read'] },
  trace_id: '01JTRACE00000000000000403',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  headers: Headers
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        if (route.method !== recorded.method || !route.path.test(recorded.path)) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(recorded) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      // Nothing in this file answers that request. Returned as an envelope rather than
      // thrown, so a screen reaching for an endpoint nobody planned says so out loud
      // instead of having the failure flattened into the client's NetworkError.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `r11.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
            details: {},
            trace_id: '01JTRACE00000000000000501',
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * The seeded starting state: June's five rows, whatever `period` is asked for.
 *
 * Deliberately NOT period-aware. Which month the screen opens on is the wiring lane's
 * choice and reading it off the clock here would make every other case in this file drift
 * out of its fixture next month; the one case that is ABOUT the month registers its own
 * period-aware route (§1) and proves the parameter reaches the server there.
 */
function serveSeededState() {
  serve('GET', /^\/api\/transition-days$/, { body: listOf(JUNE_ROWS) })
  serve('GET', /^\/api\/persons$/, { body: listOf(PERSONS) })
}

// ── reading the page ────────────────────────────────────────────────────────

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R11.path]}>
        <R11TransitionDays screen={R11} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. This screen must never produce one. */
const mutations = () => calls.filter((call) => call.method !== 'GET')

/**
 * dd/MM/yyyy — what `fmtDate` renders. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it is
 * checking; a spec that formats its expectation with the code under test agrees with
 * itself no matter what either of them does.
 */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

const norm = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

const pageText = () => norm(document.body)

/**
 * A row as a reader sees it: the cells joined by a space. `textContent` alone runs the
 * cells together — a row whose hours cell says «6.0 + 6.0» and whose next cell says
 * «12.0» reads back as `6.0 + 6.012.0` — and an assertion about the numbers on a row must
 * not depend on where the table happened to put its cell boundaries.
 */
const rowText = (row: HTMLElement) => {
  const cells = Array.from(row.querySelectorAll<HTMLElement>('td'))
  return cells.length > 0 ? cells.map((cell) => norm(cell)).join(' ') : norm(row)
}

/**
 * The innermost element carrying `text` — the one that actually holds the string, not the
 * five ancestors that contain it. Used where the question is which CLASS the string is
 * rendered under, not whether it is on the page.
 */
function leafWith(root: HTMLElement, text: string): HTMLElement {
  const found = Array.from(root.querySelectorAll<HTMLElement>('*')).find(
    (el) => el.children.length === 0 && (el.textContent ?? '').includes(text),
  )
  if (!found) throw new Error(`«${text}» is not on this row`)
  return found
}

/** Wait until the screen has actually asked the server for its rows. */
async function awaitRead() {
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/transition-days$/).length,
      'R-11 never asked for GET /api/transition-days — it is still reading TRANSITION_DAYS from src/data',
    ).toBeGreaterThan(0),
  )
}

/**
 * The table row for one transition day, found the way a user points at one: by the date
 * it happened on. Every fixture row has its own date for exactly this reason.
 */
function rowFor(row: TransitionDayRow): HTMLElement {
  const date = displayed(row.date)
  const found = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(date))
  if (!found) {
    throw new Error(
      `no transition-day row for ${date} — R-11 is not showing the rows GET /api/transition-days sent`,
    )
  }
  return found
}

/**
 * Only the data rows. `DataTable` renders a `<thead>` whose cells are `<th>`, and — with
 * `footer` — a `<tfoot>` totals row whose cells are `<td>` like any other, which is why
 * the totals row has to be excluded by its position rather than by its cells.
 */
const dataRows = () =>
  screen
    .getAllByRole('row')
    .filter((row) => row.querySelectorAll('td').length > 0 && row.closest('tfoot') === null)

/**
 * «6 + 6» — the two halves, stated on the row in that order: the outgoing, then anything
 * that is not another number, then the incoming.
 *
 * DELIBERATELY AGNOSTIC ABOUT THE LAYOUT, because the brief is. spec §5's R-11 row lists
 * *«date, outgoing, incoming, `outgoing + incoming`, rule, flip link»* — three numeric
 * columns, no «+» anywhere — while gate §3.7 reads «6 + 6» off the row as one phrase. Both
 * describe the same fact, and `rowText` joins the cells with a space, so «6.0 + 6.0» in one
 * cell and «6.0» «6.0» in two adjacent ones both satisfy this. Demanding the «+» GLYPH
 * would have failed the layout spec §5 actually asks for (PD-6: the approved screen is
 * wired in place, not redesigned to suit a test).
 *
 * What it is NOT tolerant of: the halves being absent, because a row that states only the
 * total makes the reader take the split on trust, and the split is the one thing a
 * transition day exists to record.
 *
 * The one decimal is required rather than optional, and it is what makes the negatives
 * safe: every number on this screen goes through `<Num>` (DS-11) and `kind="hours"` is
 * `fmtHours` = one decimal, so an hour figure is always `N.0` — while the Arabic rule label
 * «تقسيم 6/6 على حد الدورة» carries a bare `6/6` that would otherwise read as a stated
 * split on every row that names the rule.
 */
const statesHalves = (outgoing: string, incoming: string) =>
  new RegExp(`(?<![\\d.])${outgoing}\\.0[^\\d]{0,16}${incoming}\\.0(?![\\d.])`)

/**
 * The value beside a `.micro` label — the handle `KpiCard` and `Stat` both give
 * (`src/ui/Card.tsx`, `src/ui/Field.tsx`): the micro label and its value are siblings.
 */
function microValue(label: RegExp): string {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`R-11 has no ${label} tile on screen`)
  return norm(found.nextElementSibling as HTMLElement | null)
}

/**
 * The value of a labelled read-only field, whichever of the two approved primitives the
 * detail card uses: `ReadOnly` renders a `<label>` above a `.fld` box, `Stat` renders a
 * `.micro` label above its value.
 */
function labelledValue(label: RegExp): string {
  const field = Array.from(document.querySelectorAll<HTMLElement>('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  const box = field?.parentElement?.querySelector<HTMLElement>('.fld')
  if (box) return norm(box)
  const micro = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (micro) return norm(micro.nextElementSibling as HTMLElement | null)
  throw new Error(`nothing on R-11 is labelled ${label}`)
}

/**
 * Everything inside `root` a user could plausibly press. `button`, `input`, `select` and
 * `textarea` cover the obvious; `cursor-pointer` covers the design system's own switches —
 * `Toggle`'s knob is a span, and a span that changes a value is exactly the "looks
 * editable" affordance a generated record must not have.
 */
const pressables = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, [class*="cursor-pointer"]',
    ),
  ).filter((el) => !(el as HTMLButtonElement).disabled)

/**
 * The toolbar control labelled `label`, set to `value`. A `<select>` is changed through
 * one of its own options — setting a `<select>` to a value it does not offer silently
 * leaves it empty — and anything else (an `<input type="month">`) takes the value
 * directly. Which of the two the wiring picks is not this file's business; that the month
 * a flip happened in can be REACHED is.
 */
function chooseMonth(value: string) {
  const control = Array.from(document.querySelectorAll<HTMLElement>('label, span')).find(
    (candidate) => /الشهر/.test(candidate.textContent ?? ''),
  )
  const box =
    control?.parentElement?.querySelector<HTMLElement>('select, input') ??
    document.querySelector<HTMLInputElement>('input[type="month"]')
  if (!box) {
    throw new Error(
      'R-11 has no «الشهر» control — the read is not scoped to a period and asks for every ' +
        'transition day the legal entity has ever written',
    )
  }
  if (box instanceof HTMLSelectElement) {
    const option = Array.from(box.options).find((candidate) => candidate.value === value)
    if (!option) throw new Error(`the «الشهر» control does not offer ${value}`)
    fireEvent.change(box, { target: { value: option.value } })
    return
  }
  fireEvent.change(box, { target: { value } })
}

/** The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive
 *  and its header is the only stable handle on a region of this page. */
function cardTitled(title: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`R-11 has no card titled ${title} on screen`)
  return found
}

// ── §1 the rows come from GET /transition-days ──────────────────────────────

describe('the rows are the rows the server sent', () => {
  it('renders one row per override row, in the envelope the controller returns', async () => {
    serveSeededState()
    mount()
    await awaitRead()

    // The ANTI-TAUTOLOGY floor of this file: five rows, each looked up by the date the
    // server gave it. A component that renders nothing, or spins forever, or hands the
    // body straight to `.map` without unwrapping `{rows, total_row_count, totals}`, fails
    // here before anything subtler is asked. PD-94 is the reason the envelope is spelled
    // out: four phase-2 specs read this body flat, and two of them survived review because
    // a 404 and a wrong shape look identical from the outside.
    await waitFor(() => expect(dataRows().length).toBeGreaterThan(0))
    for (const row of JUNE_ROWS) expect(rowFor(row)).toBeTruthy()
    expect(dataRows(), 'R-11 is showing rows the server never sent').toHaveLength(JUNE_ROWS.length)

    // And nothing of the prototype's 34. The screen synthesises two extra flips on top of
    // `TRANSITION_DAYS` — `EXTRA_FLIP_2` and `EXTRA_FLIP_3` — so a fallback shows 34 rows
    // across three flips that never happened, every one of them claiming to be the audit
    // record of a boundary day.
    //
    // Asserted over the page's own text rather than through `getByText`, because the
    // prototype renders a name and a job number inside ONE span («ماهر عوض الرياحي
    // 80000») and an exact-text query walks straight past it — a detector that cannot see
    // the thing it detects is worse than no detector.
    expect(
      pageText(),
      'a transition day dated 16/06/2026 is on screen and the server never sent it',
    ).not.toContain(PROTOTYPE_DATE)
    expect(pageText()).not.toContain(PROTOTYPE_PERSON)
    expect(pageText()).not.toContain(PROTOTYPE_JOB_NO)
    for (const flip of PROTOTYPE_FLIPS) {
      expect(
        pageText(),
        `«${flip}» is on screen — R-11 is still reading its module-level fake data`,
      ).not.toContain(flip)
    }

    // INV-9: the number stated is the number the SERVER counted over the scoped set. It
    // cannot differ from `rows.length` here — `/transition-days` is not paged — but it can
    // differ from 34, and 34 is what the prototype states.
    expect(
      pageText(),
      'R-11 does not state how many transition days the server counted',
    ).toMatch(new RegExp(`(محسوب عن|الإجمالي عن) ${JUNE_ROWS.length} `))
    expect(microValue(/صفوف الانتقال/)).toBe(String(JUNE_ROWS.length))
  })

  it('scopes the read to a month, and re-reads when the month changes', async () => {
    // `GET /transition-days?contract=&department=&period=`, and `period` is
    // `YYYY-MM` (`listTransitionDaysQuerySchema`, `periodString`). The server turns it
    // into `t.date >= period-01 AND t.date < period-01 + 1 month` (`projections/read.ts`),
    // so it is a real half-open window and not a text match — which is exactly why the
    // Arabic month name must never be what goes on the wire.
    serve('GET', /^\/api\/transition-days$/, (req) => {
      const period = req.query.get('period')
      if (period === '2026-07') return { body: listOf([JULY_ROW]) }
      return { body: listOf(JUNE_ROWS) }
    })
    serve('GET', /^\/api\/persons$/, { body: listOf(PERSONS) })
    mount()
    await awaitRead()

    // `?? ''` so a screen that sends NO period fails as an empty string against the
    // pattern, with the message below, rather than as a `.toMatch() got null` from the
    // matcher — the wiring lane should be told what is missing, not what threw.
    const first = callsTo('GET', /^\/api\/transition-days$/)[0]
    expect(
      first?.query.get('period') ?? '',
      'R-11 asked for every transition day ever written — the read is not scoped to a month',
    ).toMatch(/^\d{4}-\d{2}$/)

    chooseMonth('2026-07')

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/transition-days$/).map((call) => call.query.get('period')),
        'changing the month never reached the server — the screen is filtering a list it already had',
      ).toContain('2026-07'),
    )
    // The month is a QUERY, not a view: July's row arrives from the server and June's
    // five are gone because the server did not send them, not because the browser hid
    // them. A screen that filters locally shows an empty July for a month whose rows it
    // simply never asked for.
    await waitFor(() => expect(rowFor(JULY_ROW)).toBeTruthy())
    expect(
      screen.queryAllByText(displayed(SPLIT_DAY.date)),
      'June rows are still on screen after the month moved to July',
    ).toHaveLength(0)
  })

  it('shows an empty month as empty, not as the 34 rows it used to have', async () => {
    serveSeededState()
    serve('GET', /^\/api\/transition-days$/, { body: listOf([]) })
    mount()
    await awaitRead()

    // A month with no flips in it is the ordinary case — most months have none. The
    // failure this guards is not cosmetic: 34 invented override rows over a month that
    // had no flip tell an operations manager that 34 men's boundary days were recomputed,
    // and every one of those rows claims to be the proof of how a day was counted.
    await waitFor(() =>
      expect(
        pageText(),
        'the server returned no transition days and the screen showed its fixture anyway',
      ).not.toContain(PROTOTYPE_DATE),
    )
    expect(microValue(/صفوف الانتقال/)).toBe('0')
    expect(pageText(), 'nothing on screen says the month has no transition days').toMatch(
      /لا توجد|لا يوجد/,
    )
  })

  it("shows the API's Arabic message when the read is refused, and no fixture behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/transition-days$/, { status: 403, body: PERMISSION_DENIED })
    mount()
    await awaitRead()

    // `rostering.transition_day.read` is what the controller requires. The `permission`
    // column on `ScreenDef` keeps R-11 out of a sidebar that lacks it, but the sidebar is
    // not the security boundary — the API is — and a screen reached by a bookmark must say
    // what the server said. Falling back to `TRANSITION_DAYS` here would show one site's
    // roster movements to somebody the matrix denies.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    expect(pageText()).not.toContain(PROTOTYPE_DATE)
    for (const flip of PROTOTYPE_FLIPS) expect(pageText()).not.toContain(flip)
  })
})

// ── §2 the day is the two halves the flip stored (PD-99) ────────────────────

describe('the day is its two halves, not its rule name', () => {
  it('states the split day as 6 + 6 and totals it at twelve hours', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    const row = await waitFor(() => rowFor(SPLIT_DAY))

    // G4's own row. 21,600 + 21,600 = 43,200: two crews really did work half of it each,
    // and the outgoing 21,600 is the number the phase gate follows into June's المطلوب.
    // The prototype writes this day as SIX hours — `hours: i % 3 === 0 ? 6 : 12` — which
    // is the outgoing half mistaken for the day, the exact loss PD-99 records one level
    // down and the reason `transition_day_override` stores both halves at all.
    expect(
      rowText(row),
      'the split day does not state the two halves the flip stored — «6 + 6», spec §5',
    ).toMatch(statesHalves('6', '6'))
    expect(rowText(row), 'the split day does not total twelve hours').toContain('12.0')
    expect(
      rowText(row),
      'the split day is being shown as a whole transfer, which is what it is not',
    ).not.toMatch(/تحويل كامل/)
  })

  it('states the whole transfer as 0 + 12 — same rule, same twelve hours, not a split', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    const row = await waitFor(() => rowFor(WHOLE_TRANSFER))

    // THE POSITIVE CONTROL of this file, and the whole of PD-99 on the row.
    //
    // These two rows and `KEPT_BY_OUTGOING` carry the SAME `rule_applied`
    // (`split_at_handover`) and the SAME `seconds` (43,200). Everything a screen might key
    // on is identical except the two halves: here the handover falls on the evening
    // window's own START, so the day belongs entirely to the INCOMING crew — 0 + 43,200,
    // `boundary_split = false` (migration 0207, PD-92). A screen that decides «انقسام»
    // from the rule name passes the previous case and fails this one; a screen that
    // hard-codes it false passes this one and fails the previous. Only reading the halves
    // gets both.
    expect(
      rowText(row),
      'the whole transfer does not state its halves as 0 + 12 — the outgoing half is a fact, ' +
        'and a half nobody states is a half nobody can check',
    ).toMatch(statesHalves('0', '12'))
    expect(
      rowText(row),
      'the whole transfer is drawn as a 6 + 6 split — the rule name was read instead of the halves (PD-99)',
    ).not.toMatch(statesHalves('6', '6'))
    expect(rowText(row)).toContain('12.0')
    // gate §3's walk, step 2 — R-1's live hint for a handover on the window's edge,
    // borrowed so R-1's hint and R-11's row say the same thing about the same fact.
    expect(
      rowText(row),
      'nothing on the row says this day was a whole transfer rather than a split',
    ).toMatch(/تحويل كامل/)

    // PD-92'S OTHER EDGE, and the reason it is a finding at all: the same rule, the same
    // 43,200 s, and the twelve hours credited the OTHER WAY — 43,200 + 0, the leaving crew
    // keeps the day. A screen that read `outgoing_seconds === 0` as «whole transfer» —
    // the one-sided reading `boundarySplit()`'s first version made — passes the assertions
    // above and hands this day to a crew that did not work it.
    const kept = rowFor(KEPT_BY_OUTGOING)
    expect(
      rowText(kept),
      'the row does not state its halves as 12 + 0 — this day belongs to the OUTGOING crew',
    ).toMatch(statesHalves('12', '0'))
    expect(
      rowText(kept),
      'a whole transfer to the outgoing crew is being drawn as a 6 + 6 split',
    ).not.toMatch(statesHalves('6', '6'))
    expect(
      rowText(kept),
      'the row on the window’s END edge is not named a whole transfer, though it is one',
    ).toMatch(/تحويل كامل/)
  })

  it('counts two split days among five transition days, not three', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // The same control, one level up, where it is easier to get wrong and harder to
    // notice: «أيام الانقسام 6/6» counts the days on which two crews each worked part of
    // the day — `outgoing_seconds > 0 AND incoming_seconds > 0` (migration 0207's own
    // table, which is where the `double_shift` line comes from: «43,200 + 21,600 → TRUE
    // (both rosters worked)»). That is TWO of these five.
    //
    // THREE of the five carry `split_at_handover`, so a screen counting the rule — which
    // is what the prototype does, `rule.includes('تقسيم')` — answers three, and the two
    // whole transfers it counted are exactly the days on which one crew worked alone.
    expect(
      microValue(/الانقسام/),
      'the split-day count was taken from the rule name — the whole transfers are being counted as splits',
    ).toBe(String(SPLIT_DAY_COUNT))
  })

  it('renders eighteen hours and zero hours, so a hard-coded twelve cannot pass', async () => {
    serveSeededState()
    mount()
    await awaitRead()

    // The SECOND positive control, paired with the three twelve-hour rows above: a screen
    // that prints «12.0» unconditionally — or keeps `NOMINAL_DAY_HOURS = 12` and computes
    // from it — passes all three of those and fails both of these.
    const double = await waitFor(() => rowFor(DOUBLE_SHIFT))
    // 43,200 + 21,600 = 64,800. FR-ATT-9's >16 h alert is phase 3's and does NOT block;
    // the day is still `work`, and eighteen hours is what the man was rostered for.
    expect(rowText(double), 'the double shift does not state its halves as 12 + 6').toMatch(
      statesHalves('12', '6'),
    )
    expect(rowText(double), 'the double shift does not total eighteen hours').toContain('18.0')

    const rest = await waitFor(() => rowFor(ENFORCED_REST))
    // 0 + 0, `day_kind = rest`. A zero-hour transition day is still a ROW, because a day
    // the man was rostered for and did not work is exactly the day somebody asks about —
    // and المطلوب reads the override FIRST, so this zero is what June counts for him.
    expect(rowText(rest), 'the enforced rest does not state its halves as 0 + 0').toMatch(
      statesHalves('0', '0'),
    )
    expect(rowText(rest), 'the enforced rest is not being shown as a zero-hour day').toContain('0.0')
  })

  it('reads the hours as SECONDS and never shows a human the second count', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // Hours travel as integer seconds (INV-22's `Hours`, spec §2.4): 43,200 is twelve
    // hours and 21,600 is six. `<Num kind="hours">` formats a NUMBER OF HOURS to one
    // decimal, so a wiring that passes `seconds` straight in prints «43,200.0» — which
    // reads, to somebody scanning a column of hours, as a plausible catastrophe.
    const text = pageText()
    for (const raw of [/43,?200/, /21,?600/, /64,?800/]) {
      expect(text, `a raw second count (${raw}) is on screen where hours belong`).not.toMatch(raw)
    }
    expect(text).toContain('12.0')
  })
})

// ── §3 the row names both sides, and the flip that wrote it ─────────────────

describe('the row names both sides and the flip that wrote it', () => {
  it('names the outgoing and the incoming pattern by the codes the server sent', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    const row = await waitFor(() => rowFor(SPLIT_DAY))

    // gate §3.7 reads this off the row as «A1 → A2», and it is the row's reason to exist:
    // a transition day that cannot say WHICH TWO ROSTERS MET on it cannot be explained to
    // the man whose month it changed. `outgoing_pattern_code` and `incoming_pattern_code`
    // are what the server sends (`projections/read.ts` joins `roster_pattern` twice, once
    // LEFT because a first assignment has no outgoing side).
    expect(rowText(row), 'the row does not name the pattern the man came from').toContain('A1')
    expect(rowText(row), 'the row does not name the pattern the man went to').toContain('A2')
    expect(rowText(rowFor(WHOLE_TRANSFER))).toContain('B1')
    expect(rowText(rowFor(WHOLE_TRANSFER))).toContain('B2')

    // The prototype resolves its two pattern CODES through its own `PATTERNS` array and
    // renders the names it finds there. Those names describe patterns the server has never
    // sent, and «الفوسفات A1 — صباحي» beside a real code is a claim about a shift's timing
    // that nobody made.
    for (const name of PROTOTYPE_PATTERN_NAMES) {
      expect(
        pageText(),
        `«${name}» comes from the prototype's PATTERNS — the row is not naming the server's codes`,
      ).not.toContain(name)
    }

    // The man himself. `/transition-days` sends `person_id` and `employment_contract_id`
    // and NO NAME, so this accepts either — a name resolved through `GET /persons`, or the
    // id stated plainly. What it refuses is a name nobody sent: the prototype's row is
    // labelled with an employee off `EMPLOYEES` who has no connection to this day at all.
    const morning = PERSONS[0]!
    expect(
      rowText(row),
      'the row does not say whose day this was — not a name, not a contract, not a person id',
    ).toMatch(new RegExp(`${morning.name_ar}|${morning.master_job_number}|${P_MORNING}|${EC_MORNING}`))
  })

  it('renders the rule in Arabic and never leaks the raw enum', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // `TRANSITION_DAY_RULES` is the closed set `double_shift | enforced_rest |
    // split_at_handover`, stored in English because it is a database CHECK. Those are
    // three words no Arabic-speaking operations manager should be shown next to a day
    // whose hours they are being asked to accept.
    expect(rowText(rowFor(SPLIT_DAY))).toMatch(/تقسيم/)
    expect(rowText(rowFor(WHOLE_TRANSFER))).toMatch(/تقسيم/)
    expect(rowText(rowFor(DOUBLE_SHIFT))).toMatch(/مضاعفة/)
    expect(rowText(rowFor(ENFORCED_REST))).toMatch(/راحة/)

    for (const raw of ['split_at_handover', 'double_shift', 'enforced_rest', 'public_holiday']) {
      expect(
        screen.queryAllByText(new RegExp(`\\b${raw}\\b`)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }

    // And the fourth rule the prototype invented has to go. There are THREE rules; «ساعات
    // كاملة لليوم الداخل» is not one of them — it is what a whole transfer LOOKS like, and
    // PD-99 is precisely the finding that the difference is a property of the halves and
    // not a rule anybody chose. Leaving it on screen offers the reader a fourth branch of
    // a three-branch decision.
    expect(
      pageText(),
      'the prototype\'s fourth "rule" is still on screen — there are three (TRANSITION_DAY_RULES)',
    ).not.toContain(PROTOTYPE_FOURTH_RULE)
  })

  it('filters by rule locally, because the API has no such filter', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    const select = screen
      .getAllByRole('combobox')
      .find((candidate) => /مضاعفة/.test(candidate.textContent ?? ''))
    if (!select) throw new Error('R-11 has no rule filter offering the rules the server sent')
    const option = within(select).getByRole('option', { name: /مضاعفة/ }) as HTMLOptionElement
    fireEvent.change(select, { target: { value: option.value } })

    await waitFor(() => expect(dataRows()).toHaveLength(1))
    expect(rowText(rowFor(DOUBLE_SHIFT))).toMatch(/مضاعفة/)

    // `listTransitionDaysQuerySchema` accepts `contract`, `department` and `period` — and
    // nothing else. The controller hands the raw query to `transitionDays()`, which reads
    // those three keys and IGNORES the rest: a screen that puts `rule` on the query string
    // gets back the unfiltered set and renders it under a filter chip that says otherwise.
    // A wrong list is bad; a wrong list wearing the label of a filter is worse.
    for (const call of callsTo('GET', /^\/api\/transition-days$/)) {
      expect(
        call.query.get('rule') ?? call.query.get('rule_applied'),
        'the rule filter went to the server, which has no rule filter and silently ignores it',
      ).toBeNull()
    }
  })

  it('names the patterns and keeps the flip id as a trace hint', async () => {
    serveSeededState()
    mount()
    await awaitRead()

    // gate §3.7's fifth item. `flip_event_id` is the only route from a changed month back
    // to the decision that changed it — the `flip_event` holds the actor, the authorised
    // role, the reason and the `preview_report` the actor actually saw. It is stated whole
    // because it is what somebody carries to `GET /flips/{id}`; a truncated id is a
    // reference nobody can follow.
    const row = await waitFor(() => rowFor(SPLIT_DAY))
    expect(rowText(row), 'the row does not name the pattern that entered').toContain('الفوسفات — مسائي ثابت')
    expect(rowText(row), 'the row does not name the flip that wrote it').toContain(FLIP_SPLIT)
    expect(rowText(rowFor(DOUBLE_SHIFT))).toContain(FLIP_DOUBLE)

    // Five rows, five flips, five different ids — a screen that groups by flip must group
    // by the id the server sent, not by a caption it builds. The prototype groups by
    // `generatedBy`, a sentence it wrote itself.
    expect(rowText(rowFor(WHOLE_TRANSFER))).toContain(FLIP_WHOLE)
    expect(rowText(rowFor(ENFORCED_REST))).toContain(FLIP_REST)
  })

  it('explains the selected day in the detail card: the cut-over, and no null', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    fireEvent.click(await waitFor(() => rowFor(SPLIT_DAY)))

    // «لحظة القلب» — `cutover_moment`, س6's answer («وين بوقفه ووين بخليه؟») and the only
    // field that says WHERE the twelve hours were cut. The morning shift is 06:00–18:00 @
    // 12:00, so the day breaks at 12:00 and the two halves are six and six; without it the
    // «6 + 6» is a number the reader has to take on faith.
    await waitFor(() =>
      expect(
        labelledValue(/لحظة القلب|لحظة التحويل|وقت القلب/),
        'the detail card does not say where the day was cut',
      ).toContain('12:00'),
    )

    // And the detail card is a READING, not a form: `enforced_rest` and `double_shift`
    // stand on no shift's handover and carry a NULL cut-over (`flip/transition.ts`), which
    // must reach the screen as nothing or as a dash — never as the string «null», which is
    // the shape of a wiring that interpolated a value it did not check.
    //
    // The wait is on the DETAIL CARD holding the rest day's date, not on the page holding
    // it: the page holds that date the moment the table renders, so waiting on the page
    // would let this case pass without the selection ever moving — and it is the selection
    // that puts the null in front of a reader.
    fireEvent.click(rowFor(ENFORCED_REST))
    await waitFor(() =>
      expect(
        norm(cardTitled(/تفاصيل/)),
        'clicking the enforced-rest row did not move the detail card onto it',
      ).toContain(displayed(ENFORCED_REST.date)),
    )
    expect(pageText(), 'a null cut-over reached the screen as text').not.toMatch(
      /\bnull\b|\bundefined\b|\bNaN\b/,
    )
  })
})

// ── §4 read-only by construction ────────────────────────────────────────────

describe('the screen is read-only by construction, not by omission', () => {
  it('offers no edit, no archive and no delete control anywhere', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // Asserted POSITIVELY — query for the controls and expect none — because "we did not
    // build one" and "one cannot exist" look the same from the outside and are not the
    // same claim. The application role has SELECT and INSERT on `transition_day_override`
    // and no UPDATE and no DELETE, and the INSERT runs inside the flip confirm. A button
    // here would produce a 403 from the database if it produced anything at all.
    expect(
      screen.queryAllByRole('button', {
        name: /تعديل|تحرير|حذف|أرشفة|إلغاء|حفظ|اعتماد|إضافة|جديد|إعادة توليد|تصحيح/,
      }),
      'R-11 offers a control that would write to a table it cannot write to',
    ).toHaveLength(0)

    // No form controls either. The month and rule filters are `<select>`/`<input
    // type="month">` in the toolbar and stay; a checkbox, a radio, a textarea or a submit
    // button on this page has nothing it could submit to.
    expect(
      document.querySelectorAll(
        'textarea, input[type="checkbox"], input[type="radio"], input[type="text"], button[type="submit"]',
      ),
      'R-11 has an editable control on a table nobody may edit',
    ).toHaveLength(0)

    // The selected-row card is a reading of the row, not a form over it.
    fireEvent.click(rowFor(SPLIT_DAY))
    await waitFor(() => expect(pageText()).toContain('12:00'))
    expect(
      pressables(cardTitled(/تفاصيل/)),
      'the detail card offers a live control over a generated row',
    ).toHaveLength(0)

    // And it says so, once, where a reader will meet it — DS-59's principle: a record that
    // cannot be changed is readable as such at a glance, never as an error message after
    // somebody tries.
    expect(pageText(), 'nothing on R-11 says these rows are generated and read-only').toMatch(
      /مولَّد|مولّد|مولد/,
    )
  })

  it('leaves the server unwritten no matter what is pressed', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // Press everything the page offers, in order, and then ask what reached the network.
    // The corrective for a wrong flip is a LATER FLIP — which is also the only thing that
    // leaves the first one visible — so a screen that could edit this table would be
    // destroying the evidence of the correction while making it.
    for (const el of pressables(document.body)) {
      if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement) continue
      fireEvent.click(el)
    }
    for (const row of dataRows()) fireEvent.click(row)

    await waitFor(() => expect(callsTo('GET', /^\/api\/transition-days$/).length).toBeGreaterThan(0))
    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'R-11 sent a write — this table has no write path outside the flip confirm',
    ).toHaveLength(0)
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'R-11 sent a DELETE — nothing in this system is deleted (INV-10), and this table least of all',
    ).toHaveLength(0)
  })

  it('imports no prototype dataset and no mutation into the page itself', () => {
    // CONVENTIONS §6: a wired screen DELETES its fake-data fallback rather than commenting
    // it out. `TRANSITION_DAYS` in particular has to go, and so do the two extra flips the
    // page builds on top of it out of `employeesBySite('JPMC')` — 12 override rows for a
    // flip nobody ran, indistinguishable on screen from the ones somebody did.
    const source = pageSource()
    expect(source).not.toMatch(/from\s+'\.\.\/\.\.\/data(\/[^']*)?'/)
    expect(source).not.toMatch(/@tajwal\/seed-data/)

    // The static half of the case above, in the shape `r07-has-no-mutations.spec.ts` uses
    // for R-7: a screen with no write path imports no mutation. Read at the source rather
    // than at the network because absence of a request during a test is evidence and
    // absence of the code is proof.
    expect(source, 'R-11 imports a mutation hook').not.toMatch(/useMutation/)
    expect(source, 'R-11 calls a writing method on the api client').not.toMatch(
      /\bapi\.(post|put|patch|del|delete)\b/,
    )
  })
})

// ── §5 the day axis, LTR inside the RTL page ───────────────────────────────

describe('the day axis reads left-to-right inside the Arabic page', () => {
  it('renders every date and every hour through .num, in the server’s order', async () => {
    serveSeededState()
    mount()
    await awaitRead()
    await waitFor(() => expect(dataRows()).toHaveLength(JUNE_ROWS.length))

    // PRD §6.0(3) and DS-11 / DS-51: R-4, R-5 and R-11 keep their day axis left-to-right
    // while the page, the sidebar and the labels stay RTL. R-11 has no calendar strip —
    // its day axis is the date column and the hour figures beside it — and `.num` is what
    // carries the isolation, whether it lands on the span or on the cell around it. A date
    // that inherits RTL renders its segments in the wrong order at the boundary between
    // Arabic and digits: 14/06/2026 read back as 2026/06/14.
    const date = leafWith(rowFor(SPLIT_DAY), displayed(SPLIT_DAY.date))
    expect(
      date.closest('.num'),
      'the transition date is not rendering through .num — it will re-order inside the RTL row',
    ).toBeTruthy()

    const hours = leafWith(rowFor(DOUBLE_SHIFT), '18.0')
    expect(
      hours.closest('.num'),
      'the day’s hours are not rendering through <Num> — DS-11 puts every number in the system through it',
    ).toBeTruthy()

    // `projections/read.ts` returns them `ORDER BY t.date` and the screen must not reorder
    // them: a transition-day list is read as a sequence of events, and June 14th before
    // June 28th is the only order in which "then what happened" means anything.
    const first = rowFor(SPLIT_DAY)
    const last = rowFor(ENFORCED_REST)
    expect(
      Boolean(first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING),
      'the rows are not in the order the server sent them',
    ).toBe(true)
  })
})
