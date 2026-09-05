import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import {
  QUEUE_KINDS as QUEUE_KINDS_CONTRACT,
  PHASE_3_QUEUE_KINDS,
  isPhase3QueueKind,
} from '@tajwal/contracts'
import { QUEUE_KINDS as LOCAL_QUEUE_KINDS, buildQueueItems } from '../../src/data'
import T07ReviewQueues from '../../src/pages/attendance/T07ReviewQueues'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-7 «إجراءات تحت التحقق» — the review queues (`T07ReviewQueues.tsx`, LANDED
 * prototype, owned by **P3-T17**, `tasks.md` wave 2). This task (P3-T03b, wave 11)
 * writes the file; T17 makes the red parts green.
 *
 * ## REWORK NOTE — this replaces a network-round-trip design PD-146 scopes out
 *
 * The prior draft mounted the component and then `waitFor`'d a `GET
 * /api/review-queue` call before every assertion — reproducing the handoff's
 * R-26 recommendation verbatim. **PD-146 (`DECISIONS.md:339`) rules the opposite,
 * in so many words**: "the rail is the `kinds` field on `GET /api/review-queue`,
 * never a second fetch — but that ruling belongs in P3-T09/T11 and P3-T17's
 * briefs, not in `t07`'s, which is a component spec whose page makes no network
 * call." `gate.md:124` repeats the same sentence. Per this task's own rule that
 * a PD overrules a handoff, that ruling wins, and it is not a technicality: a
 * `grep -n "fetch(" T07ReviewQueues.tsx` finds nothing at all — the component
 * imports `buildQueueItems`/`QUEUE_KINDS` from `packages/seed-data` at
 * `T07ReviewQueues.tsx:17-20`, and every one of `resolveItem`/`assignItem`/
 * `confirmDefer` (`:141-162`) mutates local `useState`, never `fetch`. A
 * `waitFor` on a network call this
 * component structurally cannot make is not "red for now" — it can NEVER turn
 * green without T17 first doing the wiring PD-146 assigns elsewhere, which
 * would make every assertion in the old draft either permanently red or
 * rewritten wholesale the day that wiring lands. This file instead mounts the
 * component with **no fetch stub at all** and asserts against what it actually
 * renders today — the corrected count PD-146 asks `t07` to carry, and the local
 * (pre-wiring) shape of gate.md §3 item 7's four behaviours.
 *
 * ## The subject PD-146 gives this file: twenty is the number
 *
 * Four counts exist for "how many review-queue kinds are there" (`DECISIONS.md
 * :339`, `gate.md:124`):
 *
 *   - `app/src/nav/screens.ts:107` renders «ستة عشر نوع طابور» — **16**.
 *   - `T07ReviewQueues.tsx:197` renders «عبر 17 نوع طابور مراجعة» — **17**.
 *   - `packages/contracts/src/attendance/enums.ts:198-219`'s `QUEUE_KINDS` — the
 *     API, the authority — declares **20**.
 *   - The component actually iterates `packages/seed-data/src/attendance.ts:
 *     195-213`'s 17-entry `QUEUE_KINDS` array (imported at `T07ReviewQueues.tsx
 *     :17-20`, rendered at `:216-242`), which must gain three entries to reach
 *     twenty and is read by six pages.
 *
 * PD-146's own instruction is narrow and explicit: **"`t07` asserts the
 * corrected rendered text and is red on it."** The first three describe-blocks
 * below are exactly that — the rail's own cardinality, the five kinds
 * `enums.ts:232-248`'s `PHASE_3_QUEUE_KINDS` (fifteen) leaves un-shipped, and
 * `T07ReviewQueues.tsx:197`'s own KPI string. `screens.ts:107`'s «ستة عشر» is
 * NOT touched here — PD-146 sends that one to carried-forward for the owner
 * ("the confirmed client answer... goes to carried-forward for the owner to
 * decide how and when to correct"), and it is a different string than the one
 * this file is obliged to correct.
 *
 * ## Then gate.md §3 item 7's four local behaviours — proven against the
 * ## prototype's OWN model, not an invented wired one
 *
 * `gate.md`'s manual-walk item 7 (§3, corrected at §3a row 7) lists: "an
 * overdue item shows its due date and escalation role; assign, defer with
 * reason, resolve." Since this file may not assert a network round trip, each
 * of those four is exercised through `T07ReviewQueues.tsx`'s **existing, local**
 * state machine (`resolveItem`/`assignItem`/`openDefer`+`confirmDefer`,
 * `:141-162`) — which already implements all four, so most of the assertions
 * below PASS today. That is expected and sanctioned by this task's own rule:
 * "assertions that PASS are fine wherever the behaviour ALREADY ships." One is
 * a genuine "shows its due date" gap, stated as a boundary below rather than
 * invented: the local `QueueItem` type (`packages/seed-data/src/attendance.ts
 * :215-228`) has no absolute date field at all, only `ageHours` versus a kind's
 * `dueAfterHours` — `due_at` (`queue.ts:319`, a nullable ISO instant) is a
 * `ReviewQueueItemRow` field that does not exist before wiring. The relative
 * "متأخر/متبقٍ" badge (`T07ReviewQueues.tsx:170-180`) is what the prototype has
 * in its place, and is what is asserted instead.
 *
 * The defer test also carries forward the one ruling PD-146 keeps live for
 * `t07` from the old draft: **do NOT assert that deferring clears the overdue
 * mark.** `review_queue_item_overdue` (`0302:140-142`) indexes `status IN
 * ('open','deferred')`, a deferral never moves `due_at` (PD-155,
 * `DECISIONS.md:358` — "under [this ruling] the badge correctly keeps
 * showing"), and `api/test/gates/p3/queue-sla-escalation.spec.ts:236` (landed
 * wave 6) proves the same fact server-side. This file proves the SCREEN does
 * not quietly repaint it away, against data the prototype itself generates —
 * not a network fixture.
 *
 * ## What this file does NOT assert — stated boundaries
 *
 *   Any network call, in either direction — no `GET /api/review-queue`, no
 *   `POST .../assign|defer|resolve`, no `Idempotency-Key`, no PD-116 admissible-
 *   resolution mapping. All of that is wired behaviour PD-146 assigns to
 *   P3-T09/T11 and P3-T17's own specs, not this one.
 *
 *   `screens.ts:107`'s own «ستة عشر» summary string, even though mounting T-7
 *   with its real `ScreenDef` renders it via `Page`'s subtitle (`ui/Page.tsx
 *   :29-30, :43`). That string is shared nav-registry text already governed by
 *   `render.test.tsx:28-35` and `api/test/authz/screen-permissions.spec.ts:140`
 *   (PD-144), its exact corrected wording is not fixed by any contract, and
 *   PD-146 itself leaves "how and when to correct" the client-facing answer to
 *   the owner. This file's subject is `T07ReviewQueues.tsx`'s OWN numbers
 *   against the API's twenty.
 *
 *   An absolute `due_at` date (see above), `escalate`'s network form, the
 *   foreign-candidate accept/return mapping, candidates/pricing (phase 4,
 *   `midnight_ph_choice` only), and T-13's roster-mismatch specifics —
 *   spec.md §2.13/§5 territory this file does not touch.
 *
 *   Per-kind identity between the rail's twenty (`QUEUE_KINDS` order) and the
 *   local prototype's seventeen differently-coded entries — no doc states that
 *   mapping, so the "five greyed" assertion checks a COUNT
 *   (`QUEUE_KINDS_CONTRACT.length` minus the phase-3 ones), never WHICH five,
 *   to avoid asserting a correspondence this task cannot source.
 *
 * PD-164/A.6's "every screen spec stubs `fetch`" convention is deliberately not
 * followed here, for the reason PD-146 itself gives: this page makes no network
 * call, so there is nothing to stub and nothing to wait for.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T7 = screenDef('T-7')

afterEach(cleanup)

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T7.path]}>
        <T07ReviewQueues screen={T7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Mirrors `t06.spec.tsx:294-299` — `Field` gives its `<label>` no `htmlFor`
 *  (`Field.tsx:17-20`), so `getByLabelText` cannot find the `<select>` beside it. */
function selectNear(labelText: string): HTMLSelectElement {
  const label = screen.getByText(labelText)
  const field = label.closest('div')
  const select = field?.querySelector('select')
  if (!select) throw new Error(`no <select> found near the "${labelText}" label`)
  return select as HTMLSelectElement
}

/**
 * The kind rail's own buttons, excluding the "يحجب إقفال الشهر" aggregate
 * button that precedes them (`T07ReviewQueues.tsx:206-214`, then a divider at
 * `:215`) — it is not one of `QUEUE_KINDS`'s entries, so it must not be
 * counted as one. DOM order is relied on rather than text content on
 * purpose: the aggregate button's own
 * label is NOT queried anywhere in this file, precisely to avoid the
 * `getByText('يحجب إقفال الشهر')` double-match this file's previous draft hit
 * (`ui/Card.tsx:73`'s KPI label and `T07ReviewQueues.tsx:211`'s rail button both
 * carry that exact string).
 */
function railKindButtons(): HTMLButtonElement[] {
  const aside = document.querySelector('aside')
  if (!aside) throw new Error('no <aside> kind rail found on the page')
  return Array.from(aside.querySelectorAll('button')).slice(1) as HTMLButtonElement[]
}

/**
 * The MAIN review-queue list's own `<table>` — specifically the first one in
 * DOM order. This matters once an item of a `PAIRING_KIND_CODES` kind (Q-7's
 * default, `Q-UNPAIRED`, is one — `T07ReviewQueues.tsx:27`) is selected: the
 * detail pane then renders a SECOND `DataTable` for `buildPunches()`
 * (`:345-355`), and a bare `document.querySelectorAll('tbody tr')` would count
 * both tables' rows together. The centre list's `<section>` (`:246`) always
 * renders before the detail `<section>` (`:281`) in JSX/DOM order, so index 0
 * is always the item list.
 */
function mainListRows(): HTMLElement[] {
  const table = document.querySelectorAll('table')[0]
  if (!table) throw new Error('no <table> rendered for the review-queue item list')
  return Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[]
}

function rowAt(index: number): HTMLElement {
  const row = mainListRows()[index]
  if (!row) throw new Error(`no item row at index ${index} in the review-queue list`)
  return row as HTMLElement
}

// ── the prototype's own deterministic dataset (packages/seed-data/src/rand.ts
// ── :11-19 — `seeded(4242)` is a pure xorshift, so calling `buildQueueItems()`
// ── here reproduces byte-for-byte what `T07ReviewQueues.tsx:25`'s own
// ── module-level `ALL_ITEMS` computes) ───────────────────────────────────────

/** `QUEUE_KINDS[0]` — `Q-UNPAIRED` (`attendance.ts:196`) — is what the screen
 *  selects by default (`T07ReviewQueues.tsx:91`), so its items are on screen
 *  with no rail click needed. */
const Q1 = LOCAL_QUEUE_KINDS[0]!
const Q1_ITEMS = buildQueueItems().filter((i) => i.kind === Q1.label)

const OVERDUE_IDX = Q1_ITEMS.findIndex((i) => i.overdue)
const NOT_OVERDUE_IDX = Q1_ITEMS.findIndex((i) => !i.overdue)
if (OVERDUE_IDX === -1 || NOT_OVERDUE_IDX === -1) {
  throw new Error(
    'buildQueueItems() no longer yields both an overdue and a not-overdue Q-UNPAIRED item — ' +
      'the deterministic seed(4242)/dueAfterHours=24 assumption this file relies on has changed',
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// PD-146's own subject: the corrected count
// ═══════════════════════════════════════════════════════════════════════════

describe('the kind rail draws one button per kind the CONTRACT declares — twenty, not the prototype\'s seventeen (PD-146)', () => {
  it('renders QUEUE_KINDS_CONTRACT.length rail buttons, not packages/seed-data\'s seventeen', () => {
    mount()

    // Canary: the number this test is built on. If the enum itself moves off
    // twenty, this fails here first, loudly, rather than the count below
    // silently comparing 17 against some other wrong number.
    expect(QUEUE_KINDS_CONTRACT.length, 'enums.ts:198-219\'s QUEUE_KINDS moved off twenty').toBe(20)

    expect(
      railKindButtons().length,
      `the rail renders ${railKindButtons().length} kind buttons — packages/seed-data/src/` +
        'attendance.ts:195-213\'s 17-entry array, not the contract\'s twenty (must gain three)',
    ).toBe(QUEUE_KINDS_CONTRACT.length)
  })
})

describe('five of the twenty are greyed — the phase-4/5 kinds PHASE_3_QUEUE_KINDS does not cover (gate.md §3a row 7)', () => {
  it('disables exactly as many rail buttons as there are non-phase-3 kinds, not zero', () => {
    mount()

    const expectedDisabledCount = QUEUE_KINDS_CONTRACT.filter((k) => !isPhase3QueueKind(k)).length
    // Canary for the same reason as above — PHASE_3_QUEUE_KINDS is asserted to
    // stay fifteen (enums.ts:232-248) so "5" below is not a number this file invented.
    expect(PHASE_3_QUEUE_KINDS.length, 'enums.ts:232-248\'s PHASE_3_QUEUE_KINDS moved off fifteen').toBe(15)
    expect(expectedDisabledCount).toBe(5)

    // Not WHICH five — see the header boundary on why no per-kind mapping is
    // asserted. `detector_shipped: false` renders `disabled` (queue.ts:664-666:
    // "The rail draws them greyed"); today the rail sets no button `disabled`
    // at all (`T07ReviewQueues.tsx:206-242` has no `disabled` prop anywhere).
    const disabledCount = railKindButtons().filter((b) => b.disabled).length
    expect(
      disabledCount,
      `${disabledCount} of ${railKindButtons().length} rail buttons are disabled — the prototype ` +
        'never greys a kind out, so all five phase-4/5 ones read as "clear" instead of "not yet looked for"',
    ).toBe(expectedDisabledCount)
  })
})

describe('T07ReviewQueues.tsx\'s own KPI count is corrected from seventeen to the contract\'s twenty (PD-146)', () => {
  it('no longer renders «عبر 17 نوع طابور مراجعة», and renders the corrected count in its place', () => {
    mount()

    // The exact string at T07ReviewQueues.tsx:197 — this is the "corrected
    // rendered text" PD-146 obliges this file to be red on.
    expect(
      screen.queryByText('عبر 17 نوع طابور مراجعة'),
      'T07ReviewQueues.tsx:197 still quotes the stale seventeen',
    ).toBeNull()

    // Same template, the contract's own count substituted in — continuity with
    // the string that already exists, not an invented new one (the same
    // reasoning this file's header gives for reusing fmtDate rather than
    // inventing a date format).
    expect(
      screen.queryByText(`عبر ${QUEUE_KINDS_CONTRACT.length} نوع طابور مراجعة`),
      `"عبر ${QUEUE_KINDS_CONTRACT.length} نوع طابور مراجعة" is not on the page — the KPI context ` +
        'line at T07ReviewQueues.tsx:197 has not been corrected',
    ).toBeTruthy()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// gate.md §3 item 7's four behaviours, against the prototype's own local model
// ═══════════════════════════════════════════════════════════════════════════

describe('an overdue item is marked "متأخر" and names its kind\'s escalation role once opened (gate.md §3 item 7)', () => {
  it('shows the relative overdue window on the row, and the escalatesTo role in the detail pane', () => {
    mount()

    // Anti-vacuity: a genuinely not-overdue item of the same kind must read
    // differently, or "shows it is overdue" would be proving nothing.
    expect(rowAt(NOT_OVERDUE_IDX).textContent, 'a not-overdue Q-UNPAIRED row already says "متأخر"').not.toContain(
      'متأخر',
    )
    expect(rowAt(NOT_OVERDUE_IDX).textContent, 'a not-overdue Q-UNPAIRED row does not say "متبقٍ" either').toContain(
      'متبقٍ',
    )
    expect(rowAt(OVERDUE_IDX).textContent, 'the overdue Q-UNPAIRED row does not read "متأخر"').toContain('متأخر')

    fireEvent.click(rowAt(OVERDUE_IDX))
    expect(
      document.body.textContent,
      `the escalation role "${Q1.escalatesTo}" is not shown once the overdue item is opened`,
    ).toContain(Q1.escalatesTo)
  })
})

describe('assign reflects the chosen name back into the item\'s own row (gate.md §3 item 7)', () => {
  it('changing the "تعيين لمستخدم" select updates that row, not another one', () => {
    mount()
    fireEvent.click(rowAt(OVERDUE_IDX))

    const select = selectNear('تعيين لمستخدم')
    const current = select.value
    const other = Array.from(select.options).map((o) => o.value).find((v) => v !== current)
    if (!other) throw new Error('the assignment select offers only one option — nothing to reassign to')

    fireEvent.change(select, { target: { value: other } })

    expect(
      rowAt(OVERDUE_IDX).textContent,
      `assigning to "${other}" did not update the item's own "المكلَّف" cell`,
    ).toContain(other)
  })
})

describe('a deferral records its reason and must NOT clear the overdue mark — the open defect PD-155 names, not a bug this screen fixes (R-26, carried-forward 34)', () => {
  it('keeps the deferred item reading "متأخر" after confirming the deferral', () => {
    mount()
    // Baseline, before touching anything.
    expect(rowAt(OVERDUE_IDX).textContent).toContain('متأخر')

    fireEvent.click(rowAt(OVERDUE_IDX))
    fireEvent.click(screen.getByRole('button', { name: 'تأجيل مع سبب' }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التأجيل' }))

    // The deferral note itself is recorded (T07ReviewQueues.tsx:308-310) —
    // proof the defer action actually ran, not merely that nothing changed.
    expect(document.body.textContent, 'no "مؤجَّل" note appeared — the defer action did not run').toContain('مؤجَّل')

    expect(
      rowAt(OVERDUE_IDX).textContent,
      'deferring cleared the "متأخر" mark — PD-155 rules that a deferral never moves due_at, ' +
        'so the item stays overdue by review_queue_item_overdue\'s own predicate (0302:140-142)',
    ).toContain('متأخر')
  })
})

describe('resolve takes the item out of the open list (gate.md §3 item 7)', () => {
  it('clicking "حل" removes exactly the resolved row from the review-queue table', () => {
    mount()
    const before = mainListRows().length

    fireEvent.click(rowAt(OVERDUE_IDX))
    fireEvent.click(screen.getByRole('button', { name: 'حل' }))

    expect(
      mainListRows().length,
      'resolving the item did not remove exactly one row from the open list',
    ).toBe(before - 1)
  })
})
