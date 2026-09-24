import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AssignmentRow,
  DepartmentRow,
  DuplicateCandidate,
  PatternRow,
  SiteRow,
} from '@tajwal/contracts'
import R03Patterns from '../../src/pages/roster/R03Patterns'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-3 «سجل الأنماط» against the real API (phase-2 spec §4, §5 and §2.7).
 *
 * The screen is ONE idea, and it is BR-14: **a pattern code is not a key.** Identity is
 * `(code, site/department, period)`, and the corpus is unambiguous about what reading a
 * bare code costs — `M` is 200 h at GAS and 168 h at Cementra/Maint in the SAME May 2026
 * (case B1), and `KK` is 31 d / 248 h in May and 26 d / 208 h in July at the SAME Cementra
 * department with substantially the same crew (case B2). A list with no period does not
 * show the wrong pattern; it shows A pattern, and nothing downstream can tell which. So
 * `period` is MANDATORY on `GET /patterns` and the API answers a period-less query with
 * `422 PatternScopeRequired` (`pattern-support.ts`, `parseListPatternsQuery`), which this
 * file asserts is SHOWN to the user in Arabic rather than swallowed into an empty table.
 *
 * The second half of the screen is FR-ROS-9. `GET /patterns/duplicates?site=&period=`
 * finds patterns whose `pattern_day` rows are identical CELL FOR CELL and PROPOSES them;
 * `POST /patterns/{id}/mark-duplicate-of/{other}` sets ONE column, `dedup_of_pattern_id`,
 * and moves nothing. This file automates gate.md §3 check 4 — *"the duplicates drawer
 * lists `A3 ≡ A1`; mark it; ASSIGNMENTS ARE UNCHANGED"* — and the unchanged half is the
 * one a screen could plausibly get wrong, because the prototype gets it wrong today: its
 * `confirmMerge` adds the duplicate's members to the original's (`p.members + dup.members`)
 * and reports «تم دمج …». Nothing on the server does that. A merge is a decision about who
 * works what; a duplicate is a note one person leaves for the next.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `PATTERNS`, `CYCLES`, `ASSIGNMENTS` and `SITES` from `src/data` (i.e. `packages/
 * seed-data`), synthesises an `origin` string, a `members` count and a `duplicateOf` code
 * that no table holds, and hard-codes `TODAY = '2026-08-26'`. Every assertion below fails
 * against that, and that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R03Patterns.tsx`.
 *
 * The five choices a01.spec.tsx states once, restated where this file differs:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is NOT installed (gate.md §2's
 *   app row still says msw; §2a has not corrected that row yet). Each reply is built
 *   INSIDE the mock so every call gets a fresh `Response` — a body stream is consumed
 *   once, and the list and the finder both read this screen at the same time.
 *
 *   No `app/src/api/rostering.ts` is imported. It does not exist yet — the wiring lane
 *   creates it — and importing it would break `pnpm typecheck`, which is part of the gate.
 *   The PAGE is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code.
 *   `PatternRow`, `DuplicateCandidate`, `AssignmentRow`, `SiteRow` and `DepartmentRow` are
 *   imported from `@tajwal/contracts` rather than retyped. `GET /patterns`,
 *   `GET /patterns/duplicates`, `GET /sites`, `GET /sites/{id}/departments` and `GET /assignments`
 *   ALL answer in the `{rows, total_row_count, totals}` envelope their controllers build
 *   (CONVENTIONS §4, INV-9; `pattern.controller.ts` builds it by hand for `duplicates` and
 *   `pattern.service.ts`'s `list()` returns it as `ListResult`). The 422s are
 *   `parseListPatternsQuery`'s and `findDuplicateCandidates`'s envelopes verbatim,
 *   including the fact that they carry two DIFFERENT codes for the same BR-14 refusal.
 *   `POST /patterns/{id}/mark-duplicate-of/{other}` returns the updated `PatternRow`, which
 *   is what `PatternController.markDuplicateOf` returns.
 *
 *   NO case asks for a REASON, and that is deliberate. `markDuplicateSchema` is
 *   `{reason: string().min(3).max(1000).nullable().default(null)}` — optional — and
 *   `rostering.pattern.mark_duplicate` is NOT in `SENSITIVE_PERMISSIONS` (`api/test/authz/
 *   matrix.ts`, whose comment says so in as many words: *"it is a note one person leaves
 *   for the next"*). The prototype's mandatory «سبب الدمج» field is therefore a field the
 *   API never demanded. This file fills a reason control IF the wiring offers one and then
 *   asserts it reached the body as `reason`; it never asserts that its absence blocks.
 *
 *   The dates are NOT computed from the clock, and that is the one place this file departs
 *   from a01. a01's dates mean "next month" — a position relative to the wall calendar.
 *   These dates mean **May 2026** and **July 2026**: 200 h, 168 h, 248 h, 208 h and 198 h
 *   are facts about a workbook, and a fixture that drifted with the clock would stop being
 *   the corpus. What is asserted from the clock instead is nothing: the default period the
 *   screen opens on is never assumed — every test SETS the period, because on this screen
 *   setting it is the user's first act.
 *
 * NEW SURFACE this file names (the prototype has none of it, so these accessible names are
 * part of the specification the wiring lane must build):
 *
 *   «الفترة» — the mandatory period control, whose VALUE is a `yyyy-MM` period (an
 *   `<input type="month">`, or a `<select>` whose option values are periods). BR-14 makes
 *   it the screen's first control; the prototype has no period control at all.
 *
 *   «ساعات الفترة» — `period_seconds` rendered as hours, and «أيام العمل» — `work_days`.
 *   These REPLACE the prototype's «الأعضاء» column, which has no source: `PatternRow`
 *   carries no member count and no assignment count, and the number it shows today is a
 *   field of a fake-data array. `period_seconds` is *the* BR-14 number — Σ of the pattern's
 *   own days inside the queried period — and it is what makes two rows coded `M` visibly
 *   two patterns instead of one row a reader trusts.
 *
 *   «تعليم كتكرار» — FR-ROS-9's write half. The prototype calls it «دمج» (merge) and its
 *   dialog promises «سيُنقل أعضاء … إلى النمط الأصلي». Nothing merges and nothing is moved,
 *   so the word has to go with the behaviour: a case below asserts that no affirmative
 *   merge claim is on the screen at all.
 *
 *   «شخصي» — the marker on a pattern with `person_id` set (case B4). `PatternRow` carries
 *   the person's ID and no name, so the marker is what the screen can honestly say.
 *
 * Two things this file requires that are NOT new surface: the site's Arabic NAME on the
 * row (the prototype already renders a site badge; wired, it comes from `GET /sites`,
 * which A-2 already uses — a ULID is not a scope a human can read, DS-53), and the
 * duplicates region located by its existing «كاشف التكرار» header. spec §5 and README §6
 * both call it a *drawer*; the approved layout renders it as an inline `Card`, and PD-6
 * says wire in place. Every query here works for either.
 *
 * `GET /patterns/{id}/days`, `GET /sites/{id}/departments` and `GET /assignments` are stubbed but
 * barely asserted — R-4 owns the day grid and R-5 the timeline. They are here so a wiring
 * that reaches for them is not answered with a 501, and so that "assignments are unchanged"
 * can be checked against a server that WOULD have changed: `PUT /assignments` and
 * `POST /assignments/{id}/close` are wired to mutate the stub's own store, so the equality
 * check at the end of the marking suite is a real check and not a tautology.
 *
 * THE TWO ANTI-TAUTOLOGY DEVICES, stated:
 *
 *   *Would fail if the component rendered nothing:* every list case reads a row out of the
 *   table by code — «A1», the two «M»s, «KK» — and the empty-answer case asserts the
 *   opposite direction, that nothing is on screen when the server sent nothing.
 *
 *   *The positive control pair:* «KK is 248 h in May» would pass against a hard-coded 248,
 *   a cached first answer, or a browser-side filter over a list it already had. «KK is
 *   208 h in July, and 248.0 is nowhere on screen» would not. They are the same `it()` on
 *   purpose, so the first cannot be green while the second is skipped. The generated/
 *   authored badge is controlled the same way: `authored` is the ONLY difference between
 *   the two rows compared, so a badge printed from anything else fails one of the two.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R3 = screenDef('R-3')

// ── the calendar the corpus is written on ───────────────────────────────────

const MAY = '2026-05'
const JUNE = '2026-06'
const JULY = '2026-07'

const MAY_START = '2026-05-01'
const MAY_END = '2026-05-31'
const JULY_START = '2026-07-01'
const JULY_END = '2026-07-31'

const HOUR = 3600

/**
 * What `<Num kind="hours">` renders: `fmtHours` = one decimal place (`src/lib/format.ts`,
 * DS-11 / DS-51). Written out here rather than imported so the expectation is stated
 * independently of the formatter it checks — a spec that formats its expectation with the
 * code under test agrees with itself no matter what either of them does.
 *
 * `period_seconds` is an INTEGER count of seconds, not a money string: dividing it is
 * arithmetic on a number the server sent as a number. INV-5's "never parse it" applies to
 * the decimal STRINGS money arrives as, and no money reaches this screen.
 */
const hours = (seconds: number) => (seconds / HOUR).toFixed(1)

/** dd/MM/yyyy — what `fmtDate` renders, restated rather than imported, same reason. */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

// ── the fixture ─────────────────────────────────────────────────────────────

const SITE_JPMC = '01JSITE0000000000000JPMC1'
const SITE_CEM = '01JSITE00000000000000CEM1'
const SITE_GAS = '01JSITE00000000000000GAS1'

const DEPT_MINING_A = '01JDEPT000000000JPMCMINEA'
const DEPT_JPMC_MAINT = '01JDEPT000000000JPMCMAINT'
const DEPT_CEM_MAINT = '01JDEPT00000000CEMMAINT01'
const DEPT_CEM_OTHER = '01JDEPT00000000CEMOTHER01'
const DEPT_GAS_OPS = '01JDEPT00000000GASOPS0001'

const PERSON_TAEI = '01JPERSON00000000000TAEI1'
const CYCLE_A1 = '01JCYCLE000000000000A1001'

const A1_MAY = '01JPATTERN0000000000A1MAY'
const A3_MAY = '01JPATTERN0000000000A3MAY'
const MHD1_MAY = '01JPATTERN00000000MHD1MAY'
const MHD12_MAY = '01JPATTERN0000000MHD12MAY'
const M_GAS_MAY = '01JPATTERN00000000MGASMAY'
const M_CEM_MAY = '01JPATTERN00000000MCEMMAY'
const KK_CEM_MAY = '01JPATTERN0000000KKCEMMAY'
const A1_JUL = '01JPATTERN0000000000A1JUL'
const KK_CEM_JUL = '01JPATTERN0000000KKCEMJUL'
const F_TAEI_JUL = '01JPATTERN000000000FTAEIJ'

/**
 * Sites, as `SiteController.list` returns them. The names differ from
 * `packages/seed-data`'s `SITES` by their suffix on purpose: «الريشة» and «الرشادية»
 * appear in the server's answer and nowhere in the prototype's, so the scope control can
 * be shown to be reading one and not the other.
 */
const SITE_ROWS: SiteRow[] = [
  {
    id: SITE_JPMC,
    legal_entity_id: 'TAJWAL',
    client_id: '01JCLIENT0000000000000CL2',
    code: 'JPMC',
    name_ar: 'الفوسفات — الشيدية',
    name_en: null,
    geo_label: null,
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'emerald',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-04T07:00:00.000Z',
  },
  {
    id: SITE_CEM,
    legal_entity_id: 'TAJWAL',
    client_id: '01JCLIENT0000000000000CL1',
    code: 'CEM',
    name_ar: 'سمنترا — الرشادية',
    name_en: null,
    geo_label: null,
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'blue',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-04T07:00:00.000Z',
  },
  {
    id: SITE_GAS,
    legal_entity_id: 'TAJWAL',
    client_id: '01JCLIENT0000000000000CL4',
    code: 'GAS',
    name_ar: 'مشروع الغاز — الريشة',
    name_en: null,
    geo_label: null,
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'purple',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-04T07:00:00.000Z',
  },
]

const departmentRow = (id: string, siteId: string, code: string, nameAr: string): DepartmentRow => ({
  id,
  legal_entity_id: 'TAJWAL',
  site_id: siteId,
  code,
  name_ar: nameAr,
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 0,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
})

const DEPARTMENT_ROWS: DepartmentRow[] = [
  departmentRow(DEPT_MINING_A, SITE_JPMC, 'MINE-A', 'التعدين — شفت A'),
  departmentRow(DEPT_JPMC_MAINT, SITE_JPMC, 'MAINT', 'الصيانة المركزية'),
  departmentRow(DEPT_CEM_MAINT, SITE_CEM, 'MAINT', 'الصيانة الميكانيكية'),
  departmentRow(DEPT_CEM_OTHER, SITE_CEM, 'OTHER', 'أخرى'),
  departmentRow(DEPT_GAS_OPS, SITE_GAS, 'OPS', 'التشغيل'),
]

/**
 * `roster_pattern` as `pattern-support.ts`'s `PATTERN_ROW_COLUMNS` projects it: snake_case,
 * `authored` GENERATED in the database from `generated_from_cycle_id IS NULL` and never
 * posted, `period_seconds`/`work_days`/`rest_days` aggregated over the QUERIED month, and
 * `retired_at` rather than a delete (INV-10).
 */
const BASE_PATTERN: PatternRow = {
  id: '',
  legal_entity_id: 'TAJWAL',
  scope_site_id: SITE_JPMC,
  scope_department_id: null,
  code: '',
  name_ar: '',
  name_en: null,
  period_kind: 'monthly_slice',
  period_start: MAY_START,
  period_end: MAY_END,
  generated_from_cycle_id: null,
  generator_version: null,
  crew_offset: null,
  sliced_from_pattern_id: null,
  authored: true,
  person_id: null,
  dedup_of_pattern_id: null,
  period_seconds: 0,
  work_days: 0,
  rest_days: 0,
  boundary_split_days: 0,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-04-28T06:00:00.000Z',
}

/**
 * May 2026 — seven patterns, and three of the corpus's four BR-14 collisions in one list:
 *
 *   `A1` and `A3` at JPMC are IDENTICAL cell for cell (198 h, 18 work days, 3 boundary
 *   half-days) — the `A3 ≡ A1` pair gate.md §3.4 marks. 198 h is A1's real May from the
 *   Phosphate 403-day plan (gate.md §2: 168·168·198·192·198·168·168·186·192·204·174·168).
 *
 *   `MHD1` and `MHD12` are the second identical pair (`FR-ROS-9`, spec §2.7's own second
 *   example, 176 h in the Maint May corpus). TWO pairs, not one, on purpose: the prototype
 *   synthesises exactly ONE duplicate group from its `duplicateOf` field, so a fixture with
 *   one pair would let «زوج تكرار واحد» be right for the wrong reason.
 *
 *   `M` is 200 h at GAS and 168 h at Cementra IN THE SAME MONTH (case B1). Two rows, one
 *   code. The prototype cannot render this at all: its `PATTERNS` array is keyed by a bare
 *   `code` and `rowKey={(p) => p.code}` would collide.
 *
 * Only `A1` is generated. That is what makes the badge case a controlled comparison:
 * `authored` is the single field that differs between the row badged «مولَّد» and the row
 * badged «مؤلَّف», so a badge printed from anything else — a name, a cycle code, an index —
 * gets one of the two wrong.
 */
const A1_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: A1_MAY,
  scope_site_id: SITE_JPMC,
  scope_department_id: DEPT_MINING_A,
  code: 'A1',
  name_ar: 'الفوسفات — الطاقم أ١ صباحي',
  generated_from_cycle_id: CYCLE_A1,
  generator_version: 3,
  crew_offset: 0,
  authored: false,
  period_seconds: 198 * HOUR,
  work_days: 18,
  rest_days: 13,
  boundary_split_days: 3,
}

const A3_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: A3_MAY,
  scope_site_id: SITE_JPMC,
  scope_department_id: DEPT_JPMC_MAINT,
  code: 'A3',
  name_ar: 'الفوسفات — الصيانة المركزية، طاقم أ٣',
  period_kind: 'monthly_slice',
  period_seconds: 198 * HOUR,
  work_days: 18,
  rest_days: 13,
  boundary_split_days: 3,
}

const MHD1_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: MHD1_MAY,
  scope_site_id: SITE_CEM,
  scope_department_id: DEPT_CEM_MAINT,
  code: 'MHD1',
  name_ar: 'الصيانة — مناوبة واحد',
  period_seconds: 176 * HOUR,
  work_days: 22,
  rest_days: 9,
}

const MHD12_MAY_ROW: PatternRow = {
  ...MHD1_MAY_ROW,
  id: MHD12_MAY,
  code: 'MHD12',
  name_ar: 'الصيانة — مناوبة اثنا عشر',
}

const M_GAS_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: M_GAS_MAY,
  scope_site_id: SITE_GAS,
  scope_department_id: DEPT_GAS_OPS,
  code: 'M',
  name_ar: 'الغاز — التشغيل الشهري',
  period_seconds: 200 * HOUR,
  work_days: 25,
  rest_days: 6,
}

const M_CEM_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: M_CEM_MAY,
  scope_site_id: SITE_CEM,
  scope_department_id: DEPT_CEM_MAINT,
  code: 'M',
  name_ar: 'سمنترا — الصيانة الشهرية',
  period_seconds: 168 * HOUR,
  work_days: 21,
  rest_days: 10,
}

const KK_CEM_MAY_ROW: PatternRow = {
  ...BASE_PATTERN,
  id: KK_CEM_MAY,
  scope_site_id: SITE_CEM,
  scope_department_id: DEPT_CEM_OTHER,
  code: 'KK',
  name_ar: 'سمنترا — قسم أخرى، يومي متواصل',
  period_seconds: 248 * HOUR,
  work_days: 31,
  rest_days: 0,
}

const MAY_PATTERNS: PatternRow[] = [
  A1_MAY_ROW,
  A3_MAY_ROW,
  M_GAS_MAY_ROW,
  M_CEM_MAY_ROW,
  MHD1_MAY_ROW,
  MHD12_MAY_ROW,
  KK_CEM_MAY_ROW,
]

/**
 * July 2026 — the OTHER half of case B2. `KK` is the same code, the same site and the same
 * DEPARTMENT as May's, with substantially the same crew, and it is a different pattern:
 * 26 days / 208 h instead of 31 / 248. `A1` drops to its July figure, 168 h. And `F` is
 * «طاعي» — a PERSONAL pattern (case B4): 228 h with six-hour days on the 5th and the 19th,
 * assignable only to the man it is named after, which is what `person_id` means.
 */
const A1_JUL_ROW: PatternRow = {
  ...A1_MAY_ROW,
  id: A1_JUL,
  period_start: JULY_START,
  period_end: JULY_END,
  period_seconds: 168 * HOUR,
  work_days: 15,
  rest_days: 16,
  boundary_split_days: 2,
}

const KK_CEM_JUL_ROW: PatternRow = {
  ...KK_CEM_MAY_ROW,
  id: KK_CEM_JUL,
  period_start: JULY_START,
  period_end: JULY_END,
  period_seconds: 208 * HOUR,
  work_days: 26,
  rest_days: 5,
}

const F_TAEI_JUL_ROW: PatternRow = {
  ...BASE_PATTERN,
  // Phosphate, and «طاعي» verbatim: `api/test/cases/b/b4-personal-patterns.spec.ts` seeds
  // `F` at the Phosphate site under القواسمي's own id and asserts `name_ar === 'طاعي'` —
  // «the label is not the man», which is the other half of what B4 is for.
  id: F_TAEI_JUL,
  scope_site_id: SITE_JPMC,
  scope_department_id: DEPT_MINING_A,
  code: 'F',
  name_ar: 'طاعي',
  period_start: JULY_START,
  period_end: JULY_END,
  person_id: PERSON_TAEI,
  period_seconds: 228 * HOUR,
  work_days: 20,
  rest_days: 11,
}

const JULY_PATTERNS: PatternRow[] = [A1_JUL_ROW, KK_CEM_JUL_ROW, F_TAEI_JUL_ROW]

const SEEDED_PATTERNS: Record<string, PatternRow[]> = {
  [MAY]: MAY_PATTERNS,
  [JULY]: JULY_PATTERNS,
  // June is deliberately empty: a month a legal entity has not planned yet is a real
  // state, and it is the state the screen opens on if it defaults the period to the
  // wall-clock month. Nothing is asserted about the DEFAULT period anywhere in this file.
  [JUNE]: [],
}

/**
 * `findDuplicateCandidates`'s answer for May. Direction is the finder's own: the
 * lexicographically LATER id is reported as the duplicate OF the earlier one, so `A3` is
 * the duplicate of `A1` and `MHD12` of `MHD1` — which is also the direction gate.md §3.4
 * writes (`A3 ≡ A1`).
 *
 * `assignment_count` is «what a merge would have to rewrite», per `dedup.ts` — *"shown so
 * nobody does it blind"*. It is the number the marking suite watches: it must be the same
 * after the mark as before, because marking rewrites nothing.
 */
const MAY_DUPLICATES: DuplicateCandidate[] = [
  {
    roster_pattern_id: A3_MAY,
    code: 'A3',
    duplicate_of_pattern_id: A1_MAY,
    duplicate_of_code: 'A1',
    period_start: MAY_START,
    day_count: 31,
    assignment_count: 2,
  },
  {
    roster_pattern_id: MHD12_MAY,
    code: 'MHD12',
    duplicate_of_pattern_id: MHD1_MAY,
    duplicate_of_code: 'MHD1',
    period_start: MAY_START,
    day_count: 31,
    assignment_count: 5,
  },
]

const SEEDED_DUPLICATES: Record<string, DuplicateCandidate[]> = {
  [MAY]: MAY_DUPLICATES,
  // July's three patterns are three different day vectors — the finder returns nothing,
  // and a screen holding on to May's pairs would be proposing a merge across two months.
  [JULY]: [],
  [JUNE]: [],
}

/** A dated segment, as `AssignmentController.list` returns it (FR-ROS-3c). */
const segment = (n: number, patternId: string, patternCode: string): AssignmentRow => ({
  id: `01JASSIGNMENT${String(n).padStart(12, '0')}`,
  legal_entity_id: 'TAJWAL',
  person_id: `01JPERSON00000000000${String(n).padStart(5, '0')}`,
  employment_contract_id: `01JEMPCONTRACT${String(n).padStart(11, '0')}`,
  department_id: null,
  roster_pattern_id: patternId,
  pattern_code: patternCode,
  valid_from: MAY_START,
  valid_to: null,
  reason: null,
  flip_event_id: null,
  created_by: 'seed',
  created_at: '2026-04-30T06:00:00.000Z',
})

/** Two men on `A3`, five on `MHD12`, three on `A1` — the counts the finder reports. */
const SEEDED_ASSIGNMENTS: AssignmentRow[] = [
  segment(1, A3_MAY, 'A3'),
  segment(2, A3_MAY, 'A3'),
  segment(3, MHD12_MAY, 'MHD12'),
  segment(4, MHD12_MAY, 'MHD12'),
  segment(5, MHD12_MAY, 'MHD12'),
  segment(6, MHD12_MAY, 'MHD12'),
  segment(7, MHD12_MAY, 'MHD12'),
  segment(8, A1_MAY, 'A1'),
  segment(9, A1_MAY, 'A1'),
  segment(10, A1_MAY, 'A1'),
]

/** In `packages/seed-data`'s `PATTERNS` and in no answer this file gives. */
const PROTOTYPE_ONLY_CODES = ['PT-JPMC-A1', 'PT-JPMC-A3', 'PT-CEM-01', 'PT-SHD-01', 'PT-AMCO-01']

/**
 * Affirmative merge claims. Every one of these is on the prototype today — the KPI
 * «مدموج فعلياً», the badge «مدموج في …», the button «دمج في …», the modal «دمج نمط مكرر»
 * and «تأكيد الدمج», the sentence «سيُنقل أعضاء … إلى النمط الأصلي», the toast «تم دمج …».
 * None of them describes anything the API does. The pattern deliberately does NOT ban the
 * bare word «دمج», so a wired screen is still free to EXPLAIN that nothing is merged.
 */
const MERGE_CLAIMS = /مدموج|تم دمج|تم الدمج|تأكيد الدمج|دمج في|دمج نمط|سيُنقل|سينقل/

/** The list envelope every list endpoint returns (CONVENTIONS §4, INV-9). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  total_row_count: totalRows.length,
  totals: {},
})

function patternTotals(rows: readonly PatternRow[]) {
  return {
    generated_count: rows.filter((row) => !row.authored).length,
    personal_count: rows.filter((row) => row.authored).length,
    period_seconds_total: rows.reduce((sum, row) => sum + row.period_seconds, 0),
  }
}

/** `parseListPatternsQuery`'s refusal — envelope, code and Arabic message verbatim. */
const PATTERN_SCOPE_REQUIRED = {
  code: 'PatternScopeRequired',
  message_ar: 'يجب تحديد الفترة (period) عند طلب الأنماط — رمز النمط وحده ليس مفتاحاً (BR-14)',
  message_en:
    'GET /patterns requires `period`: BR-14 makes pattern identity (code, site/department, ' +
    'period) — a query without a period does not return the wrong pattern, it returns A ' +
    'pattern, and nothing downstream can tell which',
  details: {},
  trace_id: '01JTRACE00000000000000422',
}

/**
 * `findDuplicateCandidates`'s refusal for the SAME missing parameter — and note the code:
 * `ValidationFailed`, not `PatternScopeRequired`. Two endpoints on one screen answer the
 * same BR-14 mistake with two different codes; this fixture reproduces the API as landed
 * rather than as it ought to be, and the divergence is reported rather than smoothed over.
 */
const DUPLICATES_PERIOD_REQUIRED = {
  code: 'ValidationFailed',
  message_ar: 'يجب تحديد الفترة عند البحث عن الأنماط المكررة',
  message_en: 'GET /patterns/duplicates requires `period`',
  details: {},
  trace_id: '01JTRACE00000000000000423',
}

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const MARK_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.pattern.mark_duplicate',
  details: { required: ['rostering.pattern.mark_duplicate'] },
  trace_id: '01JTRACE00000000000000403',
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded, match: RegExpExecArray) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []
/** Mutable per test: the mark endpoint writes into it, so a refetch sees the patterns as
 *  the server now holds them rather than as the test set them up. */
let patternsByPeriod: Record<string, PatternRow[]> = {}
let duplicatesByPeriod: Record<string, DuplicateCandidate[]> = {}
/** Mutable per test, and WRITEABLE: `PUT /assignments` and `POST /{id}/close` really change
 *  it, so "the segments are unchanged" is a check and not a restatement of the fixture. */
let assignments: AssignmentRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to 2026, the fixtures' year so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
  routes = []
  calls = []
  patternsByPeriod = Object.fromEntries(
    Object.entries(SEEDED_PATTERNS).map(([period, rows]) => [period, rows.map((row) => ({ ...row }))]),
  )
  duplicatesByPeriod = Object.fromEntries(
    Object.entries(SEEDED_DUPLICATES).map(([period, rows]) => [period, rows.map((row) => ({ ...row }))]),
  )
  assignments = SEEDED_ASSIGNMENTS.map((row) => ({ ...row }))

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body:
          typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(recorded, match) : route.reply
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
            message_en: `r03.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function patternById(id: string): PatternRow | undefined {
  for (const rows of Object.values(patternsByPeriod)) {
    const found = rows.find((row) => row.id === id)
    if (found) return found
  }
  return undefined
}

function serveSeededState() {
  // ROUTE ORDER MATTERS, exactly as `pattern.controller.ts` says it does: `duplicates` is
  // registered AFTER `:id` so it is matched FIRST, or the finder's request is answered as
  // a lookup of a pattern whose id is the word "duplicates".

  serve('GET', /^\/api\/patterns$/, (req) => {
    const period = req.query.get('period')
    // `parseListPatternsQuery` refuses before a single row is read. Reproduced here so a
    // wiring that forgets the period is red for the RIGHT reason — the server's own 422 —
    // rather than quietly showing whichever month the fixture happened to list first.
    if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return { status: 422, body: PATTERN_SCOPE_REQUIRED }
    }
    const site = req.query.get('site')
    const department = req.query.get('department')
    const person = req.query.get('person')
    const filteredRows = (patternsByPeriod[period] ?? []).filter(
      (row) =>
        (!site || row.scope_site_id === site) &&
        (!department || row.scope_department_id === department) &&
        (!person || row.person_id === person),
    )
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const rows = filteredRows.slice((page - 1) * limit, page * limit)
    return {
      body: { ...listOf(rows, filteredRows), totals: patternTotals(filteredRows) },
    }
  })

  serve('GET', /^\/api\/patterns\/([^/]+)$/, (_req, match) => {
    const row = patternById(match[1] ?? '')
    return row ? { body: row } : { status: 404, body: notFound('roster_pattern', match[1] ?? '') }
  })

  serve('GET', /^\/api\/patterns\/([^/]+)\/days$/, (_req, match) =>
    patternById(match[1] ?? '')
      ? { body: listOf([]) }
      : { status: 404, body: notFound('roster_pattern', match[1] ?? '') },
  )

  serve('GET', /^\/api\/patterns\/duplicates$/, (req) => {
    const period = req.query.get('period')
    if (!period) return { status: 422, body: DUPLICATES_PERIOD_REQUIRED }
    const site = req.query.get('site')
    const rows = (duplicatesByPeriod[period] ?? []).filter((candidate) => {
      if (!site) return true
      const pattern = patternById(candidate.roster_pattern_id)
      return pattern?.scope_site_id === site
    })
    return { body: listOf(rows) }
  })

  /**
   * `PatternRepository.markDuplicateOf`: `UPDATE roster_pattern SET dedup_of_pattern_id`,
   * one column, in one transaction, returning the updated row. Note what it does NOT do —
   * it does not touch `assignments`, and it does not remove the pair from the finder's
   * answer, because `findDuplicateCandidates` does not filter on `dedup_of_pattern_id`.
   * The stub is faithful to both.
   */
  serve('POST', /^\/api\/patterns\/([^/]+)\/mark-duplicate-of\/([^/]+)$/, (_req, match) => {
    const id = match[1] ?? ''
    const other = match[2] ?? ''
    const row = patternById(id)
    if (!row) return { status: 404, body: notFound('roster_pattern', id) }
    row.dedup_of_pattern_id = other
    return { body: { ...row } }
  })

  serve('GET', /^\/api\/sites$/, { body: listOf(SITE_ROWS) })

  /**
   * `SiteController.departments`. The department LIST hangs off the SITE —
   * `GET /sites/{id}/departments?as_of=&include_closed=` — and there is no
   * `GET /departments` at all: `DepartmentController` declares only `:id`, `POST`,
   * `PUT :id` and `POST :id/close`. A-2 already reads it this way (`useDepartments`,
   * `app/src/api/org.ts`), and a stub answering a route Nest never declared would have
   * told the wiring lane the opposite of what the server does.
   */
  serve('GET', /^\/api\/sites\/([^/]+)\/departments$/, (_req, match) => ({
    body: listOf(DEPARTMENT_ROWS.filter((row) => row.site_id === (match[1] ?? ''))),
  }))

  // A FUNCTION, not a literal: `PUT /assignments` REPLACES the array below, so a reply
  // built once at registration would keep answering with the store as it was before the
  // write — which is exactly the illusion the "nothing moved" case exists to rule out.
  serve('GET', /^\/api\/assignments$/, () => ({ body: listOf(assignments) }))

  // R-5's routes. Present so the "nothing moved" check has something that COULD move: both
  // of these really mutate the store, so `expect(assignments).toEqual(SEEDED_ASSIGNMENTS)`
  // is a claim about the screen's behaviour and not about the fixture's immutability.
  serve('PUT', /^\/api\/assignments$/, (req) => {
    const opened = {
      ...segment(assignments.length + 1, String(req.body?.['roster_pattern_id'] ?? ''), ''),
      valid_from: String(req.body?.['valid_from'] ?? MAY_START),
    }
    assignments = [...assignments, opened]
    return { body: { segments: [opened], outcome: 'opened' } }
  })

  serve('POST', /^\/api\/assignments\/([^/]+)\/close$/, (req, match) => {
    const id = match[1] ?? ''
    const found = assignments.find((row) => row.id === id)
    if (!found) return { status: 404, body: notFound('pattern_assignment', id) }
    found.valid_to = String(req.body?.['valid_to'] ?? MAY_END)
    return { body: { ...found } }
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R3.path]}>
        <R03Patterns screen={R3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read — used wherever "nothing was written" is the claim. */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/**
 * A code as a WHOLE token. `M` must not match inside `MHD1`, `MHD1` must not match inside
 * `MHD12` — which is the whole reason those four codes are in the fixture together — and
 * `A1` must not match inside the prototype's `PT-JPMC-A1`, which is why the hyphen counts
 * as part of a code rather than as a boundary. Arabic letters are not `[A-Za-z0-9-]`, so an
 * Arabic name never swallows a code either.
 */
const codeToken = (code: string) => new RegExp(`(?:^|[^A-Za-z0-9-])${code}(?:[^A-Za-z0-9-]|$)`)

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive and
 * its header is the only stable handle on a region of this page; `KpiCard` renders a `div`,
 * so the KPI tiles are excluded automatically.
 */
function cardTitled(title: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`R-3 has no card titled ${title} on screen`)
  return found
}

const listCard = () => cardTitled(/سجل الأنماط|قائمة الأنماط/)

/** Works for the approved inline card and for the `Drawer` spec §5 calls it. */
const duplicatesCard = () => cardTitled(/تكرار/)

/** Every data row of the pattern list — header and totals rows carry no code. */
const listRows = (code: string): HTMLElement[] =>
  within(listCard())
    .queryAllByRole('row')
    .filter((row) => codeToken(code).test(row.textContent ?? ''))

/**
 * The one row for `code`.
 *
 * `notAlso` excludes a row that carries BOTH codes, and after a mark there is exactly one:
 * the marking suite below REQUIRES that `A3`'s row names the pattern it duplicates, so from
 * that moment «A1» is on two rows — A1's own and A3's — and `listRow('A1')` would refuse to
 * choose. `listRow('A1', 'A3')` says which one is meant without weakening the guard that
 * catches the real ambiguity, the two May rows coded `M`.
 */
function listRow(code: string, notAlso?: string): HTMLElement {
  const candidates = notAlso
    ? listRows(code).filter((row) => !codeToken(notAlso).test(row.textContent ?? ''))
    : listRows(code)
  const [row, extra] = candidates
  if (!row) {
    throw new Error(
      `the pattern list has no row for «${code}» — it is still reading packages/seed-data's PATTERNS`,
    )
  }
  if (extra) throw new Error(`«${code}» is on more than one row; ask for the scope you mean`)
  return row
}

/** Descendants that are not `<option>` — a select's option list is not page structure. */
const subtreeSize = (el: HTMLElement) => el.querySelectorAll('*:not(option)').length

/**
 * The mandatory «الفترة» control, or `null` when the screen has none. Located this way
 * because the toolbar's `Control` renders its label as a `<span>`, not a `<label>` —
 * `Field` uses a real `<label>` — and this screen's first control lives in the toolbar.
 *
 * The size guard is what makes the answer honest. A page region that merely CONTAINS the
 * word and, somewhere else entirely, a control is not a labelled control: the prototype's
 * outer div contains the column header «الفترة الفعّالة» AND the site select, and returning
 * that select would have every case below quietly setting a site filter to `'2026-05'`.
 */
function periodControl(): HTMLElement | null {
  const owner = Array.from(document.querySelectorAll<HTMLElement>('*'))
    .filter((el) => /الفترة/.test(el.textContent ?? '') && el.querySelector('input, select, textarea'))
    .sort((a, b) => subtreeSize(a) - subtreeSize(b))[0]
  if (!owner || subtreeSize(owner) > 40) return null
  return owner.querySelector<HTMLElement>('input, select, textarea')
}

/**
 * Put the screen on a period and wait for the SERVER to answer for it. Every test starts
 * here: BR-14 makes the period the first thing a reader of this screen chooses, and no
 * assertion in this file depends on which period the screen happens to open with.
 *
 * When the control is missing this helper gets OUT OF THE WAY rather than throwing. Its
 * absence is the subject of its own case below, and a helper that threw would make all
 * eighteen cases fail on one line and tell the wiring lane one thing eighteen times.
 */
async function showPeriod(period: string) {
  const control = periodControl()
  if (!control) return
  fireEvent.change(control, { target: { value: period } })
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/patterns$/).some((call) => call.query.get('period') === period),
      `choosing «${period}» never reached the server — the list is not scoped by period`,
    ).toBe(true),
  )
  // And wait for the answer to land, so a caller reads rows and not the previous month's.
  await waitFor(() => expect(listCard()).toBeTruthy())
}

/** Pick a scope from the toolbar by the site name the SERVER gave it. */
function chooseSite(nameMatch: RegExp) {
  const select = screen
    .getAllByRole('combobox')
    .find((candidate) => nameMatch.test(candidate.textContent ?? ''))
  if (!select) throw new Error(`R-3 offers no scope control listing ${nameMatch}`)
  const option = within(select).getByRole('option', { name: nameMatch }) as HTMLOptionElement
  fireEvent.change(select, { target: { value: option.value } })
}

/** The element four levels up — the pair block a per-pair action sits in. */
function nearestBlock(el: HTMLElement): HTMLElement {
  let node: HTMLElement = el
  for (let step = 0; step < 4 && node.parentElement; step += 1) node = node.parentElement
  return node
}

/** FR-ROS-9's write half, on the pair whose duplicate is `code`. */
function markButton(code: string): HTMLElement {
  const card = duplicatesCard()
  const buttons = within(card).queryAllByRole('button', { name: /تعليم/ })
  if (buttons.length === 0) {
    throw new Error(
      'the finder offers no «تعليم كتكرار» action — FR-ROS-9 pairs a proposal with a note a ' +
        'human leaves, and the prototype\'s «دمج» is an action the API does not have',
    )
  }
  const own = buttons.find((button) => codeToken(code).test(button.textContent ?? ''))
  if (own) return own
  const beside = buttons.find((button) => codeToken(code).test(nearestBlock(button).textContent ?? ''))
  if (!beside) throw new Error(`no «تعليم كتكرار» action beside the pair «${code}»`)
  return beside
}

/** The open Modal/Drawer surface, if the action opened one. Neither primitive sets
 *  `role="dialog"` (`src/ui/Modal.tsx`), so the overlay is what identifies it. */
const openDialog = () => document.querySelector<HTMLElement>('.fixed.inset-0.z-50')

/**
 * Walk a confirmation step if the screen offers one, and fill a reason if it asks for one.
 * Returns the reason typed, or `null` when none was asked for — `markDuplicateSchema` makes
 * it optional, so a caller asserts on it only when the surface exists.
 */
function confirmIfAsked(): string | null {
  const dialog = openDialog()
  if (!dialog) return null
  let typed: string | null = null
  const reason = Array.from(dialog.querySelectorAll<HTMLElement>('label')).find((label) =>
    /سبب/.test(label.textContent ?? ''),
  )
  const control =
    reason?.querySelector<HTMLElement>('input, textarea') ??
    reason?.parentElement?.querySelector<HTMLElement>('input, textarea') ??
    null
  if (control) {
    typed = 'تطابق التسلسل خلية بخلية بعد مراجعة السجلات'
    fireEvent.change(control, { target: { value: typed } })
  }
  const [confirm] = within(dialog).queryAllByRole('button', { name: /تأكيد|حفظ|تعليم|نعم/ })
  if (confirm) fireEvent.click(confirm)
  return typed
}

/**
 * Everything inside `root` a user could plausibly press. `button` and `input` cover the
 * obvious; `cursor-pointer` covers the design system's own switches — a span that changes a
 * value is exactly the "looks editable" affordance a read-only region must not have.
 */
const pressables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('button, input, [class*="cursor-pointer"]')).filter(
    (el) => !(el as HTMLButtonElement).disabled,
  )

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

// ── the list is a period, not a code (BR-14) ────────────────────────────────

describe('GET /patterns is asked for a period, and answers with patterns', () => {
  it('offers a mandatory «الفترة» control, and puts its value on the query string', async () => {
    serveSeededState()
    mount()

    // This case owns the claim every other case leans on. The prototype has three toolbar
    // controls — site, origin, «تكرارات فقط» — and no period at all, which is exactly the
    // screen BR-14 forbids: `M` at GAS and `M` at Cementra are both «M» in May, and `KK` in
    // May and `KK` in July are both «KK» at the same department. A registry with no period
    // shows one of each pair and calls it the pattern.
    const control = periodControl()
    expect(
      control,
      'R-3 has no «الفترة» control — BR-14 makes the period mandatory on this screen, and a ' +
        'GET /patterns without one is answered 422 PatternScopeRequired',
    ).toBeTruthy()

    fireEvent.change(control as HTMLElement, { target: { value: MAY } })
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns$/).map((call) => call.query.get('period')),
        'the chosen period never reached the server as `period`',
      ).toContain(MAY),
    )

    // And its VALUE is the period the API's `periodString` accepts — `yyyy-MM`, the format
    // `listPatternsQuerySchema` validates and `periodStartOf` turns into `period_start`.
    // A control that submitted «أيار 2026», or a full date, is a 422 in Arabic clothing.
    expect((control as HTMLInputElement).value).toBe(MAY)
  })

  it('renders the patterns the server sent for the chosen period, and only those', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)

    // Anti-nothing: the row must be there, found the way a user points at one.
    await waitFor(() => expect(listRow('A1')).toBeTruthy())
    expect(listRow('KK')).toBeTruthy()
    expect(listRow('MHD12')).toBeTruthy()

    // Every request carried a period. CONVENTIONS §6 is explicit that a wired screen
    // DELETES its fake-data fallback rather than commenting it out, and this is why: a
    // pattern list that falls back on the seed shows a roster nobody generated beside one
    // somebody did, with nothing on the row to tell them apart.
    const reads = callsTo('GET', /^\/api\/patterns$/)
    expect(reads.length).toBeGreaterThan(0)
    expect(
      reads.every((call) => /^\d{4}-(0[1-9]|1[0-2])$/.test(call.query.get('period') ?? '')),
      'a GET /patterns went out without a period — that request is 422 PatternScopeRequired (BR-14)',
    ).toBe(true)

    for (const code of PROTOTYPE_ONLY_CODES) {
      expect(
        screen.queryAllByText(new RegExp(code)),
        `«${code}» is on screen and the server never sent it — the list is reading PATTERNS`,
      ).toHaveLength(0)
    }
  })

  it('shows one code as TWO patterns when the sites differ — M is 200 h and 168 h (case B1)', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)

    // BR-14's whole claim, on one screen at one moment. The prototype cannot render this:
    // its `PATTERNS` array is keyed by a bare `code` and `rowKey={(p) => p.code}` would
    // collide, so one of these two men's months would simply not be listed.
    const rows = await waitFor(() => {
      const found = listRows('M')
      if (found.length !== 2) {
        throw new Error(`«M» is on ${found.length} row(s); it is two patterns in May 2026 (case B1)`)
      }
      return found
    })

    const gas = rows.find((row) => /الريشة/.test(row.textContent ?? ''))
    const cementra = rows.find((row) => /الرشادية/.test(row.textContent ?? ''))
    expect(gas, 'neither M row names the site it belongs to — a ULID is not a scope (DS-53)').toBeTruthy()
    expect(cementra, 'neither M row names Cementra').toBeTruthy()

    expect(gas?.textContent, 'GAS M is not showing its own 200 h').toContain(hours(200 * HOUR))
    expect(cementra?.textContent, 'Cementra M is not showing its own 168 h').toContain(
      hours(168 * HOUR),
    )
    // `work_days` from the same row aggregate: 25 at GAS, 21 at Cementra. Neither number
    // appears in either row's dates (01/05/2026, 31/05/2026), so this is a real read.
    expect(gas?.textContent, 'the row does not state its work days').toMatch(/\b25\b/)
    expect(cementra?.textContent).toMatch(/\b21\b/)

    // DS-11 / DS-51: an hour figure that inherits RTL renders its digits at the wrong end
    // of the Arabic/Latin boundary. `.num` is what carries the isolation.
    const figure = within(gas as HTMLElement).getAllByText(new RegExp(hours(200 * HOUR)))[0]
    expect(figure?.closest('.num'), 'the hours are not rendering through .num').toBeTruthy()
  })

  it('re-asks the server when the period changes — KK is 248 h in May and 208 h in July (B2)', async () => {
    serveSeededState()
    mount()

    // THE POSITIVE CONTROL, both halves in one case so neither can be green alone.
    //
    // First half: 248 h for KK in May. A screen that hard-coded 248, cached its first
    // answer, or filtered a list it already had would pass this and only this.
    await showPeriod(MAY)
    await waitFor(() => expect(listRow('KK').textContent).toContain(hours(248 * HOUR)))

    // Second half: the SAME code, the SAME site, the SAME department, a different month —
    // and a different pattern. 31 d / 248 h in May and 26 d / 208 h in July at Cementra
    // Other with substantially the same crew is case B2, and it is the reason `period` is
    // mandatory rather than merely available.
    await showPeriod(JULY)
    await waitFor(() => expect(listRow('KK').textContent).toContain(hours(208 * HOUR)))
    expect(
      bodyText(),
      'May\'s 248 h is still on screen under a July heading — the list did not re-read',
    ).not.toContain(hours(248 * HOUR))

    // And the request the second answer came from named July, not "the same as before".
    const july = callsTo('GET', /^\/api\/patterns$/).filter((call) => call.query.get('period') === JULY)
    expect(july.length).toBeGreaterThan(0)
  })

  it('sends the scope filter as the id the server gave it, never the Arabic name', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() =>
      expect(
        listRows('M'),
        'the unfiltered May list is not showing both M patterns — there is nothing to filter yet',
      ).toHaveLength(2),
    )

    chooseSite(/الريشة/)

    // The user picks «مشروع الغاز — الريشة»; the server filters on `scope_site_id`. A
    // screen that puts the label on the query string asks for a site no row has and gets
    // an empty list back — an emptiness that reads as a fact about the business rather
    // than as a mistranslation. (INV-8: a name is a label, never a join key.)
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns$/).map((call) => call.query.get('site')),
        'the scope filter did not reach the server as the site id',
      ).toContain(SITE_GAS),
    )
    await waitFor(() => expect(listRows('M')).toHaveLength(1))
    expect(
      listRow('M').textContent,
      'the list still shows a pattern the server excluded from the filtered answer',
    ).toContain(hours(200 * HOUR))
    expect(listRows('KK'), 'Cementra rows survived a GAS-only answer').toHaveLength(0)
  })

  it('states the row count the SERVER computed over the filtered set (INV-9)', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(listRow('A1')).toBeTruthy())
    const patternListCall = callsTo('GET', /^\/api\/patterns$/).find((call) => call.query.get('period') === MAY)
    expect(patternListCall?.query.get('page')).toBe('1')
    expect(patternListCall?.query.get('limit')).toBe('50')

    // Seven patterns in May, and the server says seven. `DataTable`'s footer states the
    // number it is given and `RowCount` states the number it is given, so either primitive
    // can carry this — but the number must come from `total_row_count`, because the moment
    // the browser counts for itself the count stops describing the filtered SET and starts
    // describing the page. That gap is how a subtotal over a filtered range hid 42,368 JOD
    // (PRD-INV-9). The prototype's own footer says 8, from an array in `src/data`.
    expect(bodyText(), 'the list does not state how many patterns the server counted').toMatch(
      /(محسوب عن|الإجمالي عن) 7 نمط/,
    )

    chooseSite(/الريشة/)
    await waitFor(() => expect(bodyText()).toMatch(/(محسوب عن|الإجمالي عن) 1 نمط/))
  })

  it('shows the empty answer for a month nobody has planned, not the eight of the prototype', async () => {
    serveSeededState()
    mount()
    await showPeriod(JUNE)

    // The anchor first, because everything else in this case is a claim about what is NOT
    // on screen and a page that rendered nothing at all satisfies all of it. June's
    // emptiness has to be the SERVER's answer to a question that was actually asked.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns$/).some((call) => call.query.get('period') === JUNE),
        'R-3 never asked the server for June — an empty screen is not an empty answer',
      ).toBe(true),
    )

    // A month with no patterns is the ordinary state of next quarter, and of every month
    // before a generation run. Rendering the seed over it invites somebody to assign a man
    // to a roster that does not exist.
    await waitFor(() =>
      expect(
        bodyText(),
        'June has no patterns and the screen showed the fixture anyway',
      ).not.toMatch(/PT-JPMC|PT-CEM|PT-SHD/),
    )
    expect(listRows('A1'), 'a May pattern is on screen under a June heading').toHaveLength(0)
    // And the emptiness is stated where the patterns would have been — `DataTable`'s own
    // empty cell — not merely somewhere on the page: the duplicates card says «لا توجد
    // أنماط متكررة» for every quiet month, and that sentence is not an answer about June.
    expect(
      within(listCard()).queryAllByText(/لا توجد/).length,
      'the pattern list does not say that June is empty',
    ).toBeGreaterThan(0)
  })

  it("shows the API's PatternScopeRequired refusal in Arabic, with no fixture behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/patterns$/, { status: 422, body: PATTERN_SCOPE_REQUIRED })
    mount()
    await showPeriod(MAY)

    // The one refusal on this screen that is about MEANING rather than permission: the
    // server is saying the question cannot be answered, because a pattern code alone
    // identifies nothing. Swallowing it into an empty table turns "we cannot tell you"
    // into "there are none", and the second is a statement about the roster.
    await waitFor(() =>
      expect(
        screen.getAllByText(PATTERN_SCOPE_REQUIRED.message_ar).length,
        'the 422 came back and the user was never told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      bodyText(),
      'the screen fell back to the seed patterns behind the refusal',
    ).not.toMatch(/PT-JPMC|PT-CEM|PT-SHD/)
  })
})

// ── generated vs authored (spec §5's R-3 row, gate.md §3.3) ─────────────────

describe('«مولَّد» and «مؤلَّف» are the server’s `authored`, not a synthesised origin', () => {
  it('lists a generated pattern as «مولَّد» with its period, and an authored one as «مؤلَّف»', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)

    // gate.md §3.3's second half, verbatim: *"R-3 lists it as `مولَّد` with the period"*.
    // The prototype has an `origin` STRING in its fixture — a field of a fake-data array
    // that happens to hold the same two Arabic words. `authored` is a GENERATED column,
    // computed by the database from `generated_from_cycle_id IS NULL` and never posted, so
    // the badge is the answer to "did a cycle produce these days, or did a person type
    // them?" — which is the question that decides whether editing them is allowed at all.
    const generated = await waitFor(() => listRow('A1'))
    expect(generated.textContent, 'the generated pattern is not badged مولَّد').toMatch(/مولَّد/)
    expect(
      generated.textContent,
      'the generated row does not state the period it covers (gate §3.3)',
    ).toContain(displayed(MAY_START))

    // The controlled comparison: `authored` is the ONLY field that differs between these
    // two rows' badges, so a badge printed from a name, a cycle code or a row index gets
    // one of the two wrong.
    const authored = listRows('M').find((row) => /الريشة/.test(row.textContent ?? ''))
    expect(authored?.textContent, 'the authored pattern is not badged مؤلَّف').toMatch(/مؤلَّف/)
    expect(authored?.textContent, 'an authored pattern is being called generated').not.toMatch(/مولَّد/)
  })

  it('never posts a day edit from this screen — a generated pattern’s days are the cycle’s', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)

    // The anchor, without which everything below this line is vacuously true: a screen
    // that never talks to the server cannot demonstrate that it never writes to it, and
    // the prototype passes every "sent nothing" assertion by making no request at all.
    // So the generated pattern must be on screen from the server first — badged «مولَّد»
    // and stating the 18 work days its `pattern_day` rows sum to, a number the prototype
    // does not have (it shows 52 «أعضاء», a field of a fake-data array).
    const generated = await waitFor(() => listRow('A1'))
    expect(
      callsTo('GET', /^\/api\/patterns$/).length,
      'R-3 never read the registry — the rest of this case would pass against a blank page',
    ).toBeGreaterThan(0)
    expect(generated.textContent, 'the generated row does not state its work days').toMatch(/\b18\b/)

    // `PUT /patterns/{id}/days` on a generated pattern is `409 GeneratedPattern`
    // (`pattern.service.ts`): editing a day of a generated year is how a plan comes to
    // disagree with the cycle that produced it. R-3 is the registry, not the day grid —
    // R-4 owns that — so the refusal must never be provoked from here, and DS-59's rule
    // applies with it: a locked thing reads as locked, it does not answer an attempt with
    // an error. Press everything the list and the detail offer and watch the wire.
    const targets = [...pressables(listCard()), ...Array.from(document.querySelectorAll<HTMLElement>('tr'))]
    for (const target of targets) fireEvent.click(target)

    expect(
      callsTo('PUT', /\/patterns\/[^/]+\/days$/),
      'R-3 posted a day edit — a generated pattern answers that with 409 GeneratedPattern',
    ).toHaveLength(0)
    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'browsing the registry wrote something',
    ).toHaveLength(0)
    expect(
      screen.queryAllByRole('button', { name: /تحرير الأيام|تعديل الأيام/ }),
      'R-3 offers a day editor; the day grid and its 409 belong to R-4',
    ).toHaveLength(0)
  })

  it('marks a personal pattern as personal — it is assignable only to its person (case B4)', async () => {
    serveSeededState()
    mount()
    await showPeriod(JULY)

    // `person_id` is what makes `F/طاعي` — 228 h in July, six-hour days on the 5th and the
    // 19th — a pattern only one man can be put on. `PatternRow` carries the ID and no name,
    // so «شخصي» is the honest thing for the row to say; showing a bare ULID says nothing,
    // and showing nothing at all invites a supervisor to assign a crew to one man's roster.
    const personal = await waitFor(() => listRow('F'))
    expect(personal.textContent, 'the personal pattern is not marked personal').toMatch(/شخصي/)
    expect(personal.textContent).toContain(hours(228 * HOUR))
    expect(
      listRow('KK').textContent,
      'a shared pattern is being shown as personal — every row is marked, so none is',
    ).not.toMatch(/شخصي/)
  })
})

// ── the finder (GET /patterns/duplicates, FR-ROS-9) ─────────────────────────

describe('the duplicates finder proposes, and proposes only', () => {
  it('asks for the same period the list is on, and lists both pairs with what a merge would cost', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns\/duplicates$/).some((call) => call.query.get('period') === MAY),
        'the finder was never asked — the duplicates card is still reading `duplicateOf` off the fixture',
      ).toBe(true),
    )

    // gate.md §3.4's first clause: *"the duplicates drawer lists A3 ≡ A1"*. Both codes, on
    // the same block, because the pair is the unit — a screen naming only the duplicate
    // leaves the reader to guess which pattern it is a duplicate OF, and the whole value
    // of the finding is the other half.
    const card = await waitFor(() => duplicatesCard())
    expect(card.textContent, 'the A3 ≡ A1 pair is not listed').toMatch(codeToken('A3'))
    expect(card.textContent, 'the pair does not name the pattern A3 duplicates').toMatch(codeToken('A1'))
    expect(card.textContent, 'the second pair, MHD12 ≡ MHD1, is not listed').toMatch(codeToken('MHD12'))

    // `assignment_count` — «shown so nobody does it blind» (`dedup.ts`). Two men are on A3
    // and five on MHD12; if anybody ever did merge these, that is what would have to be
    // rewritten, and it is the number this screen exists to put in front of them first.
    expect(card.textContent, 'the pair does not say how many assignments it touches').toMatch(/\b2\b/)
    expect(card.textContent).toMatch(/\b5\b/)

    // INV-9 again, on the finder's own envelope: TWO pairs. The prototype synthesises
    // exactly one, from the single `duplicateOf` in its fixture, and states «محسوب عن 1».
    expect(bodyText()).toMatch(/(محسوب عن|الإجمالي عن) 2 /)
  })

  it('writes nothing by being opened, and claims no merge anywhere on the screen', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    // The anchor: a pair the SERVER proposed is on screen. Without it «it wrote nothing and
    // claimed no merge» is a statement about an empty card, and an empty card satisfies it.
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    // THE FINDER PROPOSES, IT NEVER MERGES (`dedup.ts`, in those words): nothing in the
    // read path writes, and `markDuplicateOf` is a separate act a human triggers.
    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'looking at the duplicates sent a write',
    ).toHaveLength(0)

    // And the screen must not say otherwise. The prototype's KPI «مدموج فعلياً», its badge
    // «مدموج في …», its button «دمج في …» and its dialogue «سيُنقل أعضاء … إلى النمط الأصلي»
    // all describe an operation the API does not have. A duplicate is a note for a human;
    // a merge is a decision about who works what, and it is nobody's default.
    expect(
      bodyText().match(MERGE_CLAIMS)?.[0],
      'the screen claims patterns are merged or members moved — the API does neither',
    ).toBeUndefined()
  })

  it('re-asks the finder when the period changes, and drops the pairs that no longer apply', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    await showPeriod(JULY)

    // July's three patterns are three different day vectors, so the finder returns none.
    // A card holding May's pairs over a July list is proposing to reconcile two patterns
    // that are not in the same period — which is the one comparison BR-14 forbids.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns\/duplicates$/).some((call) => call.query.get('period') === JULY),
        'the finder was not re-asked for the new period',
      ).toBe(true),
    )
    await waitFor(() =>
      expect(
        duplicatesCard().textContent ?? '',
        "May's duplicate pair is still on screen under a July heading",
      ).not.toMatch(codeToken('A3')),
    )
  })
})

// ── marking (gate.md §3 check 4) ────────────────────────────────────────────

describe('marking a duplicate sets one column and moves nothing', () => {
  it('posts to /patterns/{id}/mark-duplicate-of/{other} with the IDS, and an Idempotency-Key', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    fireEvent.click(markButton('A3'))
    const reason = confirmIfAsked()

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/mark-duplicate-of\//)
      if (posts.length === 0) throw new Error('the mark action sent nothing')
      return posts
    })

    // The route carries IDS, and that is BR-14 restated as a URL: a code is not a key, so
    // `POST /patterns/A3/mark-duplicate-of/A1` names two patterns per site per month and
    // the server would have to guess. The prototype's merge is keyed entirely on codes.
    expect(post?.path).toBe(`/api/patterns/${A3_MAY}/mark-duplicate-of/${A1_MAY}`)

    // Two deliberate marks are two intentions; one mark clicked twice on a slow connection
    // is not two notes to reconcile afterwards (CONVENTIONS §4).
    expect(idempotencyKeyOf(post!), 'the mark went out without an Idempotency-Key').toBeTruthy()

    // A reason is OPTIONAL here — `markDuplicateSchema` defaults it to null and
    // `rostering.pattern.mark_duplicate` is not in SENSITIVE_PERMISSIONS — so this file
    // never asserts that its absence blocks. It asserts only that a reason the screen
    // COLLECTED reaches the server, because a field that is typed into and dropped on the
    // floor is worse than no field.
    if (reason !== null) {
      expect(post?.body?.['reason'], 'the reason the user typed never left the browser').toBe(reason)
    }
  })

  it('moves NO assignment — the segments the server holds are identical afterwards', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    // A1's OWN row, named apart from A3's: once the mark lands, A3's row names A1 as well
    // (the next case requires exactly that), so «the row for A1» has to mean the one that
    // is not A3's or this check would break on the behaviour it is not about.
    const a1Before = listRow('A1', 'A3').textContent ?? ''
    fireEvent.click(markButton('A3'))
    confirmIfAsked()
    await waitFor(() => expect(callsTo('POST', /\/mark-duplicate-of\//).length).toBeGreaterThan(0))

    // gate.md §3 check 4's second half, and the half a screen could plausibly get wrong:
    // *"mark it; ASSIGNMENTS ARE UNCHANGED"*. `PatternRepository.markDuplicateOf` is one
    // `UPDATE roster_pattern SET dedup_of_pattern_id` and nothing else — «it sets ONE
    // column and moves nothing else. No assignment is touched». The two men on A3 are
    // still on A3 tomorrow morning, and a screen that quietly moved them would have
    // rewritten two people's rosters on the strength of a note.
    //
    // This is a real check: `PUT /assignments` and `POST /{id}/close` are wired to mutate
    // the store, so it fails the moment either is called.
    expect(assignments, 'a segment moved when a duplicate was marked').toEqual(SEEDED_ASSIGNMENTS)
    expect(
      calls.filter((call) => call.method !== 'GET' && /\/assignments/.test(call.path)),
      'marking a duplicate wrote to the assignment segments',
    ).toHaveLength(0)
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'R-3 sent a DELETE — nothing in this system is deleted (INV-10)',
    ).toHaveLength(0)

    // Nothing accrued to the original either. The prototype adds the duplicate's members
    // to the original's — 52 + 6 — which is the invented arithmetic this whole check
    // exists to catch: A1's May is 198 h because that is what its own days sum to, and it
    // does not become 396 because somebody left a note about A3.
    await waitFor(() =>
      expect(
        listRow('A1', 'A3').textContent,
        'the original pattern grew when the duplicate was marked',
      ).toContain(hours(198 * HOUR)),
    )
    expect(listRow('A1', 'A3').textContent, 'the original pattern changed on the screen').toBe(
      a1Before,
    )
    expect(duplicatesCard().textContent, 'the assignment count moved').toMatch(/\b2\b/)
  })

  it('re-reads from the server, and A3 then names the pattern it duplicates', async () => {
    serveSeededState()
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    // Before: A3's row says nothing about A1. This is the negative half of the pair below,
    // and it is what stops the assertion passing on a screen that always prints the code.
    expect(
      listRow('A3').textContent ?? '',
      'A3 already claims to duplicate A1 before anybody marked it',
    ).not.toMatch(codeToken('A1'))

    const readsBefore = callsTo('GET', /^\/api\/patterns$/).length
    fireEvent.click(markButton('A3'))
    confirmIfAsked()

    // The list is the source of truth, so the mutation invalidates it rather than pushing
    // the response into local state: `dedup_of_pattern_id` is a column on a row other
    // people are also reading, and a screen that only patches its own copy shows a note
    // that exists nowhere else the moment two people work the same month.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns$/).length,
        'the list was not re-read after the mark landed',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() =>
      expect(
        listRow('A3').textContent ?? '',
        'A3 was marked and its row still does not say which pattern it duplicates',
      ).toMatch(codeToken('A1')),
    )
    expect(bodyText().match(MERGE_CLAIMS)?.[0], 'the screen reported a merge').toBeUndefined()
  })

  it("shows the API's Arabic refusal when the mark is denied, and marks nothing", async () => {
    serveSeededState()
    serve('POST', /^\/api\/patterns\/([^/]+)\/mark-duplicate-of\/([^/]+)$/, {
      status: 403,
      body: MARK_DENIED,
    })
    mount()
    await showPeriod(MAY)
    await waitFor(() => expect(duplicatesCard().textContent).toMatch(codeToken('A3')))

    fireEvent.click(markButton('A3'))
    confirmIfAsked()

    // `rostering.pattern.mark_duplicate` is denied to a site supervisor and a department
    // head (`api/test/authz/matrix.ts`) — «the note is only worth anything from somebody
    // who could have authored either». The sidebar keeps R-3 out of their menu, but the
    // sidebar is not the security boundary; the API is, and a screen reached by a bookmark
    // must say what the server said rather than showing the note as though it had landed.
    await waitFor(() =>
      expect(
        screen.getAllByText(MARK_DENIED.message_ar).length,
        'the 403 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      listRow('A3').textContent ?? '',
      'the refusal was shown AND the mark was rendered as though it had succeeded',
    ).not.toMatch(codeToken('A1'))
    // Losing the finder to an error page loses the pair the reader was about to act on.
    expect(duplicatesCard().textContent).toMatch(codeToken('MHD12'))
  })
})
