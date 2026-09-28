# Tajwal UI — build contract

The 82 screens in `../docs/screens.md` (authoritative) and `../docs/PRD.md` §6,
approved and never rewritten (PD-6) — screens are wired in place. As of P0-T11
this is no longer a front-end-only prototype: `src/api/` talks to the real
`api/` backend (base `/api`, cookie session, `Idempotency-Key` on every
non-GET — `CONVENTIONS.md` §4 and §6), and an `AuthBoundary` bootstraps every
load from `GET /api/auth/me` before anything else renders.

A screen is wired one task at a time. Until its task lands, it keeps reading
fake data from `@tajwal/seed-data` (`packages/seed-data`, PD-7; the old `src/data`
re-export seam is gone) —
that is what keeps the client's demo working while the rest of the system is
still being built. A wired screen replaces its `@tajwal/seed-data` import with hooks
from `src/api/<module>.ts` and **deletes** its fake-data fallback; it does not
comment it out.

Design law: `../design-guidelines.md` (DS-01…DS-59). Read it. Highlights that
are *not optional*:

- **DS-01** the page never scrolls; regions scroll. The shell already enforces this.
- **DS-10** base size is `text-xs` (12px). ERP density is deliberate, not a bug.
- **DS-11 / DS-51** every number, amount, hour, rate, job number, IBAN, date is
  **monospace and LTR** inside the Arabic page. Use `<Num>` / `<Code>` / the `.num` class.
  Never render a raw number in Arabic body text — **and never the reverse either**:
  an Arabic word inside a `.num` span inherits `direction: ltr` + monospace and
  renders wrong. Wrap only the digits, never the surrounding Arabic.
- **DS-50** the page is RTL. Sidebar right, tables read right-to-left.
- **PRD §6.0(3)** *the day axis stays LTR*: in any calendar strip, month grid or
  timeline, **day 1 is leftmost and ascends rightwards**, while the name column
  and reading order stay RTL.
- **PRD §6.0(4)** Arabic text never gets `uppercase` or `tracking-widest` —
  letter-spacing breaks Arabic glyph joining. Use `.micro` (weight + colour) for
  Arabic micro-labels; `.micro-en` only for Latin strings.
- **DS-54** screens marked `device: 'touch'` need ≥44px targets and `text-sm`
  base — pass `touch` to `Button` / `IconButton` / `DataTable` / `Segmented`.
- **DS-59** a locked/closed record shows disabled fields + a «مقفل» badge, never
  an error message on attempted edit.
- **DS-* test ids:** Follow [`../docs/phases/CONVENTIONS.md` §5](../docs/phases/CONVENTIONS.md#stable-ui-test-ids); a PR that adds a screen or control on a QA path adds its test ids.

## Where things live

```
src/ui/          design-system primitives  — DO NOT EDIT, import only
src/shell/       app shell (top bar, sidebar, status bar) — DO NOT EDIT, except
                  the auth boundary wiring and the status-bar's current-user line
src/nav/screens.ts   the 81-screen registry, routes, nav tree — DO NOT EDIT,
                  except each row's `permission` column (below)
@tajwal/seed-data  shared fake domain data (packages/seed-data) — DO NOT EDIT, import only
src/lib/         cn, formatters, api-errors, iso-date, reason-text — DO NOT EDIT
src/api/         the typed client (`client.ts`), the auth boundary, and one
                  hooks module per domain (`auth.ts`, and one per module as it
                  is wired) — TanStack Query, CONVENTIONS.md §6
src/pwa/         the offline surface (P3-T19): two Dexie databases, the device
                  row, the outbox and cache stores, the staleness clock, the
                  capture builder, the replay loop, the worker registration —
                  DO NOT EDIT from a screen lane; import from `../../pwa`
src/pages/<module>/<File>.tsx   ← you write ONLY these, plus src/pages/Login.tsx
```

**You may only create/modify files under `src/pages/` and `src/api/`,** plus the
`permission` value on your screen's row in `src/nav/screens.ts` and the
auth-boundary/status-bar-user edges of `src/shell/` named above. If your screen
needs data the shared layer doesn't have, define it as a module-level `const`
**inside your own page file** (deterministic — no `Math.random()` at render
time, no `Date.now()` in the render path). Never add to `packages/seed-data`, never edit
a file another agent might touch.

**Wiring a screen** (`CONVENTIONS.md` §6): replace its `@tajwal/seed-data` import with
hooks from `src/api/<module>.ts`; replace local mutation `useState` with a
mutation that carries an `Idempotency-Key` (the client adds one automatically —
pass `idempotencyKey` yourself only to make a retry a retry, never a fresh
submission); add the loading/error/locked/offline states the screen's row in
`screens.md` requires; keep money as the **string** the API sent — it still
renders through `<Num>`/`<Code>`, never through `Number()` or `.toFixed()`.
Forms use React Hook Form bound to the Zod schema from `@tajwal/contracts` —
the same schema the API validates with — when one exists for that screen;
where it does not yet, say so in your report rather than inventing one in
`app/`.

The `permission` column on every `ScreenDef` (added in P0-T11) is what lets the
sidebar show only what the signed-in user's permissions allow — it is not the
security boundary, the API is, but a menu item that leads to a 403 has told the
user something false about their own job. Shape is `<module>.<entity>.<action>`
(a read screen is `.read`); use the exact code from
`api/test/authz/matrix.ts` where one exists for your screen, and follow the
same shape for the rest — those are invented until a later phase's matrix
covers them, so flag which ones you chose.

## Page contract

Every page file default-exports exactly this shape:

```tsx
import { SomeIcon } from 'lucide-react'
import { Page } from '../../ui/Page'
import type { ScreenDef } from '../../nav/screens'

export default function Screen({ screen }: { screen: ScreenDef }) {
  return (
    <Page screen={screen} icon={<SomeIcon className="w-4 h-4" />} actions={…} toolbar={…}>
      …
    </Page>
  )
}
```

`<Page>` already renders the title, the screen-id badge, the device-class badge,
the summary line, and the scrolling workspace. Do not rebuild the header, the
sidebar or the status bar.

The one exception is `src/pages/Login.tsx`: the `AuthBoundary` renders it in
place of the whole shell before a session exists, so it takes no `screen` prop
and does not go through `<Page>` — there is no sidebar or status bar yet to fit
inside.

## Primitives (import from `../../ui/…`)

| Component | Use |
|---|---|
| `Page`, `Control`, `ControlSelect`, `EmptyState`, `Timeline` | page frame, toolbar chips, empty state, audit timelines |
| `Card`, `KpiCard`, `Callout` | white surfaces, KPI tiles (DS-40), coloured advisory strips |
| `DataTable`, `Col<T>`, `RowCount` | **the** ERP table: sticky head, mono numerics, `total` per column, footer that declares its row count (PRD-INV-9), `sticky` for a frozen column |
| `Num`, `Code` | every numeric / Latin-code render. `kind`: `int \| num \| hours \| money`. `tone`: `auto \| total \| good \| bad \| muted` |
| `DataTable`'s `sub` | a Latin sub-label renders mono + tracked; an Arabic one is detected and rendered in plain weight instead (§6.0(4)) — pass Arabic freely |
| `Badge`, `RefTag`, `StatusDot` | status pills (DS-41), requirement-id tags (`FR-EMP-1`), live dots |
| `Button`, `IconButton` | `variant`: primary/secondary/danger/ghost/success; `shortcut="Ctrl+S"` renders the key hint (DS-55) |
| `Field`, `Input`, `Select`, `Textarea`, `Checkbox`, `Toggle`, `ReadOnly`, `Stat` | forms; `Input numeric` for LTR mono numerics; `ReadOnly` = DS-33 computed field |
| `Modal`, `Drawer` | DS-43 dialogs (dark slate-800 header) |
| `Tabs`, `SideTabs`, `Segmented` | horizontal tabs, the dark in-page rail, mode switches |
| `WhyThisNumber`, `ScopeChain`, `TraceStep` | G1 / §4.5 — the resolution trace on any computed amount |

Read the actual source of a primitive before using it; the prop names above are exact.

## Data (import from `../../data`)

Re-exported from `@tajwal/seed-data` (PD-7) so a screen that has not been wired
yet — or the parts of a wired screen still waiting on an endpoint — keeps
reading the same deterministic fake data it always has:

`SITES · CLIENTS · JOB_TITLES · GRADES · NATIONALITIES · BANKS · DISBURSEMENT_CHANNELS ·
REASON_CODES · ALLOWANCE_TYPES · LEAVE_TYPES · HOLIDAYS_2026 · TAGS · USERS · ROLES ·
HOUR_CLASSES · ATT_TYPE_TONE · CURRENT_PERIOD · SS_EMPLOYEE_RATE · SS_EMPLOYER_RATE`
`EMPLOYEES · FEATURED · employeeByJobNo · employeesBySite · employeesByDept ·
DUPLICATE_CANDIDATES · UNRESOLVED_BADGES`
`buildGridRows · KIND_TINT · SOURCE_UNDERLINE · buildPunches · QUEUE_KINDS ·
buildQueueItems · DEVICES · IMPORT_BATCHES`
`buildPayslip · PAYSLIPS · CYCLE_MATRIX · ADVANCES · SETTLEMENTS · SS_ASSESSMENTS`
`BILLING_LINES · INVOICES · NON_LABOR · PROFITABILITY · WORK_PACKAGES · PRICE_LISTS · PRICE_ROWS`
`SHIFT_TYPES · CYCLES · PATTERNS · ASSIGNMENTS · yearlyPlanDays · SPECIAL_MONTHS ·
ROSTER_VARIANCE · TRANSITION_DAYS`

Formatters in `../../lib/format`: `fmtNum fmtHours fmtMoney fmtInt fmtDate fmtDateTime
MONTHS_AR DAYS_AR dayOfWeekAr daysInMonth isoDay`.
Helpers: `cn` in `../../lib/utils`; `seeded pick` from `@tajwal/seed-data`; `messageOf refusalOf
fieldErrorsOf` in `../../lib/api-errors`; `todayIso dayAfter addDaysIso` in `../../lib/iso-date`;
`reasonGiven` in `../../lib/reason-text`. A screen's sibling files (modals, hooks, vocab, pure
logic) live in `pages/<module>/<ScreenId>/` (e.g. `admin/A18/`, `attendance/T01/`) — never as a
depth-2 `.tsx`, because `test/render.test.tsx` globs `pages/*/*.tsx` one file per screen.

## What "done" means for a screen

1. **Real content, not a placeholder.** Every field listed for the screen in
   `../docs/screens.md` is present and populated with believable fake data drawn
   from the shared layer (real site names, real magnitudes: 650 permanent staff,
   456-worker shutdown surge, ~165,604 JOD settlements, JOD to 3 decimals).
2. **It is interactive.** Filters filter, tabs switch, rows select, modals open
   and close, toggles toggle, the primary action shows a transient confirmation.
   An unwired screen does this with local `useState` — no fetch, no router data
   loading. A wired screen does it with `src/api/` hooks instead: query state
   (loading/error) drives the states in point 3, and a mutation's transient
   confirmation follows its `onSuccess`, not a local timer.
3. **Its states exist where they matter** — empty, locked (DS-59), blocked,
   offline (touch screens), and the error/warning treatment for the rule the
   screen enforces.
4. **Every aggregate declares its row count** (`DataTable footer` or `RowCount`) —
   PRD-INV-9 exists because a `SUBTOTAL` over a filtered range hid 42,368 JOD.
5. **Requirement ids are visible** — put the screen's governing `FR-*` / `BR-*` /
   `§` reference on the card that implements it, via `Card refId` or `RefTag`.
   This document is a design review artefact; the reviewer must see the trace.
6. **It compiles.** `npx tsc --noEmit -p tsconfig.app.json` must be clean.
   `noUnusedLocals` and `noUnusedParameters` are ON — no unused imports.
   `verbatimModuleSyntax` is ON — type-only imports must use `import type`.
7. **No horizontal page scroll.** Wide tables scroll inside their own container.

## Density reference

Header row `text-[10px]` · body `text-xs` · cell padding `p-2.5` (`dense` → `p-1.5`) ·
card padding `p-3` · KPI number `text-2xl font-bold` · micro label `text-[10px]` ·
helper text `text-[11px]` · badge `text-[9px]`.
Colours: surfaces white on `slate-100`; dark chrome `slate-800/900`; primary `blue-600`;
money-in `emerald-600`; danger `red-600`; warning `amber/orange-600`; secondary class `purple`.

## Three reference implementations

`../docs/samples/employee.html` (E-2), `ربط وادارة العقود المتعددة.html` (E-3),
`كشف تسجيل الدوام اليومي.html` (T-2) are the approved look, built as standalone
HTML. They are the visual target — match their density, their card rhythm, their
badge usage. Where a screen re-implements one of them, port the content faithfully
into the React primitives rather than inventing a new layout.
