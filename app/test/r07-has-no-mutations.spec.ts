import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * R-7 «المطلوب و roster_hours» HAS NO WRITE PATH — PRD-INV-2 at the screen level.
 *
 * This is the other half of an invariant the API side already holds.
 * `api/test/invariants/inv-02-no-write-path.spec.ts` proves the SERVER offers nowhere to
 * write المطلوب: the real Express router serves `GET` and only `GET` under
 * `/api/required-hours`, `/api/roster-hours` and `/api/transition-days`, and no source in
 * `api/src` outside `operations/rostering/projections/` annotates a parameter with the
 * branded types. This file proves the SCREEN never tries: R-7 imports no mutation hook,
 * renders no control that submits, and calls no verb but `GET`.
 *
 * That distinction matters because the failure this phase exists to prevent did not arrive
 * as a `PUT` endpoint. It arrived as a number somebody typed. المطلوب was stored while a
 * single Phosphate pattern ranges 168–204 hours across one year (`FR-ROS-3b`, PRD §5.2),
 * and every screen that offered to correct the stored number made it look authoritative.
 * R-7 is where that offer would be most natural — it is the screen that shows the number —
 * which is why `gate.md` §2 gives this file its own row and §3 check 8 ends «no edit
 * control exists».
 *
 * ── WHY A SOURCE SCAN AND NOT A RENDERING TEST ────────────────────────────────────────
 *
 * A rendered assertion — mount the page, `queryAllByRole('button', {name: /حفظ/})`, expect
 * none — proves the button is not on the screen IN THE ONE STATE THE TEST MOUNTED. It says
 * nothing about a button that renders only for a user holding a write permission, only
 * behind a feature flag, only for a contract that is still open, or that renders always and
 * is `disabled`. Every one of those is a write path. The permission is a server-side
 * decision the test cannot enumerate; the flag flips in an environment variable; `disabled`
 * is one prop removal from a POST. A rendering test stays green through all four, and would
 * be the reason nobody noticed.
 *
 * The property this file needs is a property of the FILE, not of one render: R-7 contains
 * no write path at all, for anybody, in any state. So it reads
 * `app/src/pages/roster/R07Matloub.tsx` as SOURCE TEXT and asserts against the text. It is
 * a `.ts` file, not a `.tsx`, and it mounts nothing.
 *
 * ── IT IMPORTS NOTHING FROM `app/src`, DELIBERATELY ───────────────────────────────────
 *
 * `app/src/api/rostering.ts` does not exist on this commit — the wiring lane creates it —
 * and a spec that imports a module which is not there does not fail, it fails to COMPILE,
 * which phase 1's tests-red standard rules out («every one red, none of them red because it
 * fails to compile»). Reading bytes has no such problem: the tripwire below is written today
 * against a file that arrives later, and needs no edit on the day it does.
 *
 * ── WHAT IS RED HERE, AND WHAT IS A CEILING ───────────────────────────────────────────
 *
 * TWO cases are red on this commit, and both say the same thing: R-7 still reads
 * `packages/seed-data` through `app/src/data` and SYNTHESISES the number this whole phase is
 * about, out of a module-level `CYCLE_DAY_HOURS` map, a `walkPattern()` that re-implements
 * §5.2.3 in the browser, and `HOLIDAYS_2026`. Those two are the FLOOR under everything else
 * in this file, and they are not decoration: «R-7 posts nothing» is trivially true of a page
 * that talks to no server at all, and would stay true if the wiring lane never arrived. Red
 * until the lane replaces those imports with `useRequiredHours` and `useRosterHours`.
 *
 * Everything else is GREEN TODAY and must STAY green. Those cases are CEILINGS, not floors:
 * they do not describe work to be done, they describe work that must never be done. The day
 * one of them goes red is the day somebody added a write path to a projection, and the
 * message on each says so out loud rather than reading as a failing task.
 *
 * ── THE THREE ANTI-TAUTOLOGY CONTROLS, AND WHAT EACH IS FOR ───────────────────────────
 *
 * Every ceiling here is a scan, and a scan that has stopped seeing things reports no
 * offenders forever. Three controls stand between this file and that.
 *
 *   THE READ ITSELF — `it('was read from disk, whole …')`. The page must exist, be longer
 *   than 150 lines and 6,000 characters (it is 306 and 18,802 today), and still contain four
 *   strings that are in it right now: «المطلوب», `roster_hours`, the Callout title «لماذا لا
 *   يُخزَّن المطلوب أبداً» and the `PRD-INV-22` reference. A path typo, a moved file, or a
 *   comment stripper that ate the body all produce an empty string — and an empty string
 *   contains no `useMutation` either. Should a deliberate rewrite ever drop one of the four,
 *   this control is updated on purpose rather than passing by accident.
 *
 *   THE MATCHERS — `it('POSITIVE CONTROL · …')`. Every matcher in this file is fed a
 *   synthetic page that DOES write: a `useMutation` import, a `useUpdateClient` from
 *   `app/src/api/org.ts`, an `api.post('/required-hours')`, a `fetch(…, {method: 'PUT'})`,
 *   and a `<form onSubmit>` around a submit button — plus a second control carrying the
 *   prototype's two fake-data spellings. EVERY matcher, including the two that are `[]`
 *   against the real page for want of an offender to find — the projection-path extractor
 *   the tripwire runs, and the seed-data matcher that goes quiet the day the wiring lane
 *   lands — must come back with its violation. This is the pairing the brief asks for: a
 *   matcher quietly rewritten to return `[]` satisfies every ceiling in this file and fails
 *   this one case.
 *
 *   THE READER OF `app/src/api` — the tripwire's own floor, in two halves, because the
 *   tripwire has two nets and each can go blind on its own. Before asserting that no
 *   mutation hook NAMES the three projections, the scan must have FOUND mutation hooks:
 *   more than twenty across the modules phase 1 landed, where `exportedHooks()` + `writes()`
 *   classify 61 of 108 exported hooks in nine modules as writers today. And before asserting
 *   that no request AIMS at their paths, `API_CALL` must have parsed calls at all: more than
 *   fifty, where it finds 100 `api.<verb>('/literal…')` today. That second floor is not a
 *   duplicate of the synthetic control — real calls carry generics
 *   (`api.get<ListResponse<Row>>(…)`) and template paths, and the control carries neither,
 *   so a regex that handles one and not the other is caught only here.
 *
 * ── WHAT THIS FILE NAMES ──────────────────────────────────────────────────────────────
 *
 * No new accessible surface — it renders nothing, so it has no names to give. It does bind
 * two identifiers, and both are already the specification's: spec §5 puts the hooks in
 * `app/src/api/rostering.ts` and calls the two R-7 needs `useRequiredHours` and
 * `useRosterHours`. `useTransitionDays` is deliberately NOT required of this screen — the
 * transition day R-7 must show («يوم انتقال», gate §3 check 8) reaches it INSIDE
 * `RequiredHoursResponse.breakdown`, whose entries carry `source: 'override'` and
 * `boundary_split` (`packages/contracts/src/rostering/projection.ts`). A second call to
 * `/transition-days` is R-11's screen, not this one's.
 *
 * What those two hooks must UNWRAP is not asserted here — this file reads text and mounts
 * nothing — but it is the mistake standing next to this one, so it is written down where the
 * lane that turns the two red cases green will read it. `ProjectionController` returns
 * `ListResponse<T>` — `{rows, total_row_count, totals}` — from BOTH endpoints, and each
 * ENTRY of `rows` is a whole per-contract report (`RequiredHoursResponse`: `required:
 * {seconds}`, `employed_days`, `absence_reduction`, `breakdown[]`), NOT one row per day. The
 * per-day trace R-7 renders through `<WhyThisNumber>` is `rows[i].breakdown`. Reading the
 * response flat, or reading `rows` as days, produces a screen that renders and is wrong.
 *
 * Anchors: PRD-INV-2 · PRD §3.2.3 · phase-2 `spec.md` §1.5, §2.4, §4, §5 (R-7's row) ·
 * `gate.md` §2 (this file's row) and §3 check 8 · `README.md` §6 · CONVENTIONS §6 ·
 * `api/test/invariants/inv-02-no-write-path.spec.ts`.
 */

// ── what is read, and from where ────────────────────────────────────────────
//
// Resolved from this file's own URL. A spec that knows where the repository is checked out
// passes on one machine.
//
// NOT `new URL('../src', import.meta.url)`, which is the idiom the api specs use and which
// does not survive this workspace: Vite recognises `new URL(<literal>, import.meta.url)` as
// its asset-reference pattern and rewrites it before vitest ever runs, so under
// `app/vitest.config.ts` (environment `jsdom`) it evaluates to `http://localhost:3000/src`
// and `fileURLToPath` refuses it — `ERR_INVALID_URL_SCHEME`, at import time, before a single
// case runs. `import.meta.url` on its own is untouched, so the path is built from it by hand.

const APP_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const PAGE_PATH = join(APP_SRC, 'pages', 'roster', 'R07Matloub.tsx')
const API_DIR = join(APP_SRC, 'api')

/** Names used in failure messages, so a reader can open the file being talked about. */
const PAGE = 'app/src/pages/roster/R07Matloub.tsx'
const ROSTERING_API = 'app/src/api/rostering.ts'

/** Below these the READ has broken, not the page. 306 lines / 18,802 characters today. */
const LINE_FLOOR = 150
const CHAR_FLOOR = 6_000

/** Below this the hook extractor has broken. 61 of 108 exported hooks write, today. */
const WRITE_HOOK_FLOOR = 20

/** Below this `API_CALL` has broken. It parses 100 `api.<verb>('/literal…')` calls today. */
const API_CALL_FLOOR = 50

/**
 * Four strings that are in R-7 today. The first two are the screen's subject and cannot
 * leave it; the third is the Callout in which the screen states PRD-INV-2 in its own words,
 * and the fourth is the `refId` on the main card. R-7 is APPROVED UI (PD-6) — wired in
 * place, never redesigned — so all four survive wiring.
 */
const IN_THE_PAGE = [
  'المطلوب',
  'roster_hours',
  'لماذا لا يُخزَّن المطلوب أبداً',
  'PRD-INV-22',
] as const

/** The three read-only endpoints (spec §4, PRD §12.1). `GET` and nothing else, ever. */
const PROJECTION_PATHS = ['/required-hours', '/roster-hours', '/transition-days'] as const

// ── the matchers ────────────────────────────────────────────────────────────

/**
 * `api.post` · `api.put` · `api.patch` · `api.delete`.
 *
 * `delete` is spelled before `del` because the alternation is tried in order and `api.del`
 * is the spelling the brief and spec §5 use while `app/src/api/client.ts` actually exports
 * `delete:` — both are matched so that neither spelling can slip past on a technicality.
 */
const NON_GET_CALL_SRC = String.raw`\bapi\s*\.\s*(?:post|put|patch|delete|del)\b`

/** `method: 'POST'`, `method: "PUT"`, `method: PATCH` — a raw `fetch`/`XMLHttpRequest` verb. */
const NON_GET_METHOD_SRC = String.raw`\bmethod\s*:\s*['"` + '`' + String.raw`]?(?:POST|PUT|PATCH|DELETE)\b`

/**
 * Anything that submits. `<form>` and `onSubmit` are the obvious two; `handleSubmit` and
 * `useForm` are React Hook Form's, which CONVENTIONS §6 makes the house form library, so a
 * page that reaches for either has a form in it whether or not it has rendered one yet;
 * `type="submit"` is the button that presses it; `requestSubmit` is the programmatic press.
 */
const SUBMIT_SURFACE_SRC = String.raw`<form\b|\bonSubmit\b|\bhandleSubmit\b|\buseForm\b|type\s*=\s*["']submit["']|\brequestSubmit\b`

/** The call that fires a TanStack mutation — «a button whose handler reaches a mutation». */
const MUTATE_CALL_SRC = String.raw`\.\s*mutate(?:Async)?\s*\(`

/** The header only a write carries (`app/src/api/client.ts`: every non-GET, no exceptions). */
const IDEMPOTENCY_SRC = String.raw`Idempotency-Key`

const NON_GET_CALL = new RegExp(NON_GET_CALL_SRC, 'g')
const NON_GET_METHOD = new RegExp(NON_GET_METHOD_SRC, 'g')
const SUBMIT_SURFACE = new RegExp(SUBMIT_SURFACE_SRC, 'g')
const MUTATE_CALL = new RegExp(MUTATE_CALL_SRC, 'g')
const IDEMPOTENCY = new RegExp(IDEMPOTENCY_SRC, 'g')

/** `api.get<Row>(\`/path/${id}\`)` → the verb and the literal head of the path. */
const API_CALL = /\bapi\s*\.\s*(get|post|put|patch|delete|del)\s*(?:<[^()]*>)?\s*\(\s*[`'"]([^`'"]*)/g

/** A `use…` hook exported from a module, at the start of a line. */
const HOOK_DECL = /^export\s+(?:async\s+)?(?:function|const)\s+(use[A-Z][\w$]*)/gm

/** Every top-level export, used only to bound one hook's body against the next declaration. */
const EXPORT_START = /^export\s/gm

/** `import … from '…'`, including the multi-line clause R-7 opens its seed import with. */
const IMPORT = /import\s+(?:type\s+)?([\s\S]*?)\s*from\s*['"]([^'"]+)['"]/g

/** The prototype's fake-data seam (`app/src/data/index.ts` re-exports `@tajwal/seed-data`). */
const SEED_IMPORT = /from\s*['"](?:\.\.\/)+data['"]|@tajwal\/seed-data/g

// ── reading source ──────────────────────────────────────────────────────────

/**
 * Comments out, LINES preserved — so a doc comment explaining the invariant is not itself a
 * violation of it, and a line number in a failure message still opens the right line.
 *
 * Two known limits, neither of which can hide a declaration: a `/*` inside a string literal
 * over-strips, and a `//` inside one truncates that line — except after a colon, which is
 * what keeps `https://` intact. R-7 contains no `//` at all today.
 */
function stripComments(source: string): string {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//g, (comment) => comment.replaceAll(/[^\n]/g, ' '))
    .replaceAll(/(^|[^:])\/\/.*$/gm, '$1')
}

type Finding = string

/**
 * Every hit of `pattern` in `text`, as `file:line — what`.
 *
 * It does NOT strip comments itself: what each caller passes is part of what it asserts.
 * The three ceilings scan `CODE`, because a doc comment naming `useMutation` is not a write
 * path. The seed-fallback floor scans `RAW`, because CONVENTIONS §6 says the fake-data
 * fallback is DELETED rather than commented out — and commented out is exactly how it
 * comes back.
 */
function scan(file: string, text: string, pattern: RegExp, label: string): Finding[] {
  const found: Finding[] = []
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(pattern)) {
      found.push(`${file}:${index + 1} — ${label}: ${match[0].trim()}`)
    }
  })
  return found
}

type ImportClause = { specifier: string; names: readonly string[] }

/** What a module imports, and from where. Type-only imports count — `UseMutationResult`
 *  arrives as a type and is still evidence of a mutation on the page. */
function importsOf(source: string): ImportClause[] {
  const clauses: ImportClause[] = []
  for (const match of stripComments(source).matchAll(IMPORT)) {
    const clause = match[1] ?? ''
    const specifier = match[2] ?? ''
    const braced = /\{([\s\S]*)\}/.exec(clause)?.[1] ?? ''
    const bare = (clause.split('{')[0] ?? '').replace(/,\s*$/, '').trim()
    const names = braced
      .split(',')
      .map((entry) => (entry.replace(/^\s*type\s+/, '').split(/\s+as\s+/)[0] ?? '').trim())
      .filter((name) => name.length > 0)
    clauses.push({ specifier, names: bare.length > 0 ? [bare, ...names] : names })
  }
  return clauses
}

/** Every imported identifier, whatever it was imported from. */
const importedNames = (source: string): string[] => importsOf(source).flatMap((clause) => [...clause.names])

type Hook = { name: string; body: string }

/**
 * The `use…` hooks a module exports, each bounded by the NEXT top-level export rather than
 * by the next hook — otherwise a read hook followed by a plain `export const` that happens
 * to contain a write would be read as a writer, and the ceiling below would start refusing
 * imports that are perfectly legitimate.
 */
function exportedHooks(source: string): Hook[] {
  const clean = stripComments(source)
  const boundaries = [...clean.matchAll(EXPORT_START)].map((match) => match.index ?? 0)
  return [...clean.matchAll(HOOK_DECL)].map((match) => {
    const at = match.index ?? 0
    const end = boundaries.find((boundary) => boundary > at) ?? clean.length
    return { name: match[1] ?? '', body: clean.slice(at, end) }
  })
}

/**
 * A hook that writes: it builds a TanStack mutation, it calls a non-GET verb through the
 * typed client, or it sends one AROUND the client with a raw `fetch`.
 *
 * The third clause is not hypothetical — `app/src/api/onboarding.ts` and
 * `app/src/api/identity.ts` both hold a `postMultipart()` that does exactly that, because
 * `client.ts` sends JSON and a file upload is not JSON. Without it, a `useSaveRequiredHours`
 * built on `fetch(url, {method: 'PUT'})` would be classified as a READ and walk past the
 * tripwire. It reclassifies nothing that exists: 61 write hooks with the clause and 61
 * without it.
 */
const writes = (body: string): boolean =>
  new RegExp(NON_GET_CALL_SRC).test(body) ||
  new RegExp(NON_GET_METHOD_SRC).test(body) ||
  /\buseMutation\s*[<(]/.test(body)

type Module = { file: string; source: string }

/** Every `.ts` module under `app/src/api` — `rostering.ts` included the day it lands. */
function apiModules(): Module[] {
  if (!existsSync(API_DIR)) return []
  return readdirSync(API_DIR)
    .filter((name) => name.endsWith('.ts'))
    .toSorted()
    .map((name) => ({
      file: `app/src/api/${name}`,
      source: readFileSync(join(API_DIR, name), 'utf8'),
    }))
}

/** Every mutation hook the app can currently import, with the module that exports it. */
const writeHooks = (): { name: string; file: string }[] =>
  apiModules().flatMap((module) =>
    exportedHooks(module.source)
      .filter((hook) => writes(hook.body))
      .map((hook) => ({ name: hook.name, file: module.file })),
  )

/** Every `api.<verb>('/literal…')` in one source, as the verb and the literal head of its path. */
const apiCallsIn = (source: string): { verb: string; path: string }[] =>
  [...stripComments(source).matchAll(API_CALL)].map(([, verb, path]) => ({
    verb: verb ?? '',
    path: path ?? '',
  }))

/**
 * The tripwire's second net, as a function so the POSITIVE CONTROL can run the same one.
 *
 * It said the same thing inline until this review: inline, `wrongVerb` was `[]` today with
 * nothing in the file proving it could ever be anything else — a broken `API_CALL`, or one
 * of `PROJECTION_PATHS` mistyped, and the tripwire passes forever on a scan that sees
 * nothing. Now the control below feeds this exact function a page that posts to
 * `/required-hours` and requires the finding back.
 */
const nonGetProjectionCalls = (file: string, source: string): Finding[] =>
  apiCallsIn(source)
    .filter(({ verb, path }) => verb !== 'get' && PROJECTION_PATHS.some((p) => path.startsWith(p)))
    .map(({ verb, path }) => `${file} — api.${verb}('${path}…')`)

// ── the page, read once ─────────────────────────────────────────────────────

const RAW = existsSync(PAGE_PATH) ? readFileSync(PAGE_PATH, 'utf8') : ''

/** The same page with its comments blanked — what every ceiling below is a statement about. */
const CODE = stripComments(RAW)

// ── the positive control ────────────────────────────────────────────────────

/**
 * A page that writes, in every spelling this file refuses. Not a hypothetical: the mutation
 * import, the write hook, the raw `api.post`, the `fetch` verb, the form and the submit
 * button are each how R-7 would most plausibly acquire a write path — the first from a
 * copy-paste of A-1, the last from somebody making the month picker «save».
 */
const A_PAGE_THAT_WRITES = [
  "import { useMutation } from '@tanstack/react-query'",
  "import { api } from '../../api/client'",
  "import { useUpdateClient } from '../../api/org'",
  'export default function Screen() {',
  '  const save = useUpdateClient()',
  "  const post = useMutation({ mutationFn: () => api.post('/required-hours', {}) })",
  '  const onSave = () => {',
  '    save.mutate({})',
  "    void fetch('/api/roster-hours', { method: 'PUT', headers: { 'Idempotency-Key': k } })",
  '  }',
  '  return (',
  '    <form onSubmit={onSave}>',
  '      <button type="submit">حفظ</button>',
  '    </form>',
  '  )',
  '}',
].join('\n')

/**
 * The other control: the prototype's fake-data seam, in both spellings the floor below
 * refuses — the `../../data` re-export R-7 uses and the `@tajwal/seed-data` package behind
 * it.
 *
 * `SEED_IMPORT` is the one matcher in this file that is visibly alive today, because it is
 * RED against the real page. The day the wiring lane deletes that import it becomes a
 * ceiling like every other, and a ceiling with nothing behind it is a ceiling that has
 * stopped looking — so it gets a control now, while there is still a red case to check the
 * control against.
 */
const A_PAGE_THAT_FAKES = [
  "import { SITES, HOLIDAYS_2026, CURRENT_PERIOD } from '../../data'",
  "import { CYCLES } from '@tajwal/seed-data'",
].join('\n')

// ══════════════════════════════════════════════════════════════════════════════

describe('R-7 المطلوب — the read is real', () => {
  it('was read from disk, whole, and is the page it claims to be', () => {
    // First, because everything below is a statement about a set: the empty set contains no
    // mutation hook either, and a scan of nothing agrees with this invariant forever.
    expect(
      existsSync(PAGE_PATH),
      `${PAGE} was not found. Every «no write path» case in this file is a statement about ` +
        'a file that must have been read — if the page moved, this spec moves with it',
    ).toBe(true)

    const lines = RAW.split('\n').length
    expect(lines, `${PAGE} is ${lines} lines — the read returned a stub, not the screen`).toBeGreaterThan(
      LINE_FLOOR,
    )
    expect(RAW.length, `${PAGE} is ${RAW.length} characters — too short to be R-7`).toBeGreaterThan(
      CHAR_FLOOR,
    )

    for (const needle of IN_THE_PAGE) {
      expect(
        RAW.includes(needle),
        `«${needle}» is not in ${PAGE}. Either the reader is looking at the wrong file, or ` +
          'the screen was redesigned rather than wired in place (PD-6) — in which case this ' +
          'control is updated deliberately, not deleted',
      ).toBe(true)
    }

    // And the comment stripper every scan below runs first must not eat the body with the
    // comments. R-7 opens with a doc comment and states PRD-INV-2 inside a JSX attribute;
    // a stripper that took both would make this file green on an empty string.
    expect(
      CODE.split('\n').length,
      'stripComments() changed the line count — every line number reported below is wrong',
    ).toBe(lines)
    expect(
      CODE.includes('لماذا لا يُخزَّن المطلوب أبداً'),
      'stripComments() removed live JSX, not comments — the scans below are reading a hole',
    ).toBe(true)
  })

  it('POSITIVE CONTROL · every matcher finds its violation in a page that does write', () => {
    // The pairing: this case would fail — and only this case — if a matcher below were
    // rewritten to return nothing. Each ceiling in this file is the same matcher run against
    // the real page, so a broken matcher passes all of them and fails here.
    const control = 'control.tsx'

    expect(
      scan(control, A_PAGE_THAT_WRITES, NON_GET_CALL, 'non-GET verb'),
      'the api.post matcher no longer sees a POST',
    ).toHaveLength(1)
    expect(
      scan(control, A_PAGE_THAT_WRITES, NON_GET_METHOD, 'method'),
      "the method: 'PUT' matcher no longer sees a raw fetch verb",
    ).toHaveLength(1)
    expect(
      scan(control, A_PAGE_THAT_WRITES, MUTATE_CALL, 'mutate()'),
      'the .mutate() matcher no longer sees a handler firing a mutation',
    ).toHaveLength(1)
    expect(
      scan(control, A_PAGE_THAT_WRITES, IDEMPOTENCY, 'Idempotency-Key'),
      'the Idempotency-Key matcher no longer sees the header only a write carries',
    ).toHaveLength(1)
    expect(
      scan(control, A_PAGE_THAT_WRITES, SUBMIT_SURFACE, 'submit surface').length,
      'the submit-surface matcher no longer sees <form>, onSubmit or type="submit"',
    ).toBeGreaterThanOrEqual(3)

    // The two matchers that are `[]` against the real page for want of an offender, and so
    // can never demonstrate themselves the way the five above eventually would. The
    // projection-path net is the tripwire's second half, run here through the same function
    // the tripwire calls; the seed matcher is red today and a silent ceiling from the day the
    // wiring lane lands.
    expect(
      nonGetProjectionCalls(control, A_PAGE_THAT_WRITES),
      'the projection-path net no longer sees api.post(\'/required-hours\'). The TRIPWIRE ' +
        'below is `[]` on this commit because no such call exists — if this matcher is blind, ' +
        'it stays `[]` on the commit that adds one',
    ).toHaveLength(1)
    expect(
      scan(control, A_PAGE_THAT_FAKES, SEED_IMPORT, 'seed data'),
      "the seed-data matcher no longer sees the prototype's fallback in one of its two " +
        'spellings — `../../data` and `@tajwal/seed-data` (CONVENTIONS §6)',
    ).toHaveLength(2)

    // And the classifier the tripwire sorts hooks with. Its raw-`fetch` clause is the one no
    // module exercises today, so nothing else in this file would notice it going.
    expect(
      writes(A_PAGE_THAT_WRITES),
      'the write-hook classifier no longer recognises a body that writes',
    ).toBe(true)
    expect(
      writes("const useSaveIt = () => fetch('/api/required-hours', { method: 'PUT' })"),
      'the write-hook classifier calls a raw fetch(…, {method: PUT}) a READ. A hook that goes ' +
        'around app/src/api/client.ts still writes, and the tripwire would wave it through',
    ).toBe(true)
    expect(
      writes("export function useRequiredHours() { return useQuery({ queryFn: () => api.get('/required-hours') }) }"),
      'the write-hook classifier calls a GET query a WRITE — it is now refusing hooks R-7 ' +
        'must be allowed to import, and the ceiling above will fail for the wrong reason',
    ).toBe(false)

    // The import reader is a matcher too, and the quietest one to break: it parses a clause
    // that may span four lines (R-7's own seed import does).
    const names = importedNames(A_PAGE_THAT_WRITES)
    expect(names, 'the import reader lost the mutation hook').toContain('useMutation')
    expect(names, 'the import reader lost a named write hook').toContain('useUpdateClient')
    expect(names, 'the import reader lost the raw client').toContain('api')
    expect(
      importsOf(A_PAGE_THAT_WRITES).map((clause) => clause.specifier),
      'the import reader lost the module a name came from',
    ).toContain('../../api/org')

    // And the same matchers, over the same reader, must find NOTHING in the real page —
    // which is the whole file, stated once. The cases below say it a violation at a time so
    // that a failure names which one arrived.
    expect(
      scan(PAGE, CODE, NON_GET_CALL, 'non-GET verb'),
      'R-7 calls a non-GET verb — see the case below for what that means',
    ).toEqual([])
  })
})

describe('R-7 imports no way to write', () => {
  it('imports no mutation hook — not from @tanstack/react-query, not from app/src/api', () => {
    // CEILING, green today. `useMutation` on this page would be the shape the previous
    // vendor's defect took: a number computed from (pattern_assignment,
    // transition_day_override, pattern_day, special_period_adjustment) is not a number a
    // screen may send back, because by the time it is sent the roster underneath it has
    // moved (PRD-INV-2, spec §1.5 mechanism 1).
    const names = importedNames(RAW)

    expect(
      names.filter((name) => /Mutation/.test(name)),
      'R-7 imported a mutation. `useMutation`, `useMutationState` and `UseMutationResult` ' +
        'all mean the same thing here: this screen has, or is about to have, a write path ' +
        'to a projection that has no write path (PRD-INV-2)',
    ).toEqual([])

    // The named write hooks of `app/src/api`, computed from the landed modules rather than
    // listed here — so the day `rostering.ts` lands with `useGenerate`, `usePutAssignment`
    // and `useConfirmFlip` in it, they are covered without this file being edited.
    const known = writeHooks()
    expect(
      known.length,
      'the hook extractor found almost no mutation hooks under app/src/api — it has broken, ' +
        'and «R-7 imports none of them» is a statement about an empty list',
    ).toBeGreaterThan(WRITE_HOOK_FLOOR)

    const imported = known.filter((hook) => names.includes(hook.name))
    expect(
      imported.map((hook) => `${hook.name} (${hook.file})`),
      'R-7 imported a hook that writes. R-7 shows a derived number and a trace of how it was ' +
        'derived; there is nothing on this screen a user may change, which is why gate.md §3 ' +
        'check 8 ends «no edit control exists»',
    ).toEqual([])
  })

  it('never reaches for the raw client, and calls no non-GET verb in any spelling', () => {
    // CEILING, green today. Two nets, because there are two ways to send a verb: through the
    // typed client (`api.post`) and around it (`fetch(url, {method: 'POST'})`). The third —
    // a mutation hook — is the case above.
    expect(
      scan(PAGE, CODE, NON_GET_CALL, 'non-GET verb'),
      'R-7 calls a verb that writes. `/required-hours`, `/roster-hours` and ' +
        '`/transition-days` are GET-only on the server (projection.controller.ts, ' +
        'transition-day.controller.ts) — this request is answered by nothing, or worse, by ' +
        'something that was added to answer it',
    ).toEqual([])

    expect(
      scan(PAGE, CODE, NON_GET_METHOD, 'method'),
      'R-7 built a request with a mutating method. Going around `app/src/api/client.ts` ' +
        'does not make it a read',
    ).toEqual([])

    expect(
      scan(PAGE, CODE, IDEMPOTENCY, 'Idempotency-Key'),
      'R-7 mentions the Idempotency-Key header. `client.ts` attaches it to every non-GET and ' +
        'to nothing else — a read-only screen has no idempotency to protect',
    ).toEqual([])

    // The raw verb object itself. R-7 may import `ApiError` from that module to render a
    // refusal; importing `api` gives the page the five verbs directly, and CONVENTIONS §6
    // has screens talk to hooks, not to the client.
    expect(
      importsOf(RAW).flatMap((clause) => clause.names.filter((name) => name === 'api')),
      'R-7 imported the raw `api` client. The only door from this screen to a verb is a hook ' +
        'in app/src/api/rostering.ts, and every hook R-7 needs is a query',
    ).toEqual([])
  })

  it('renders no control that posts: no form, no submit, no handler that fires a mutation', () => {
    // CEILING, green today. R-7 has buttons — the twelve-month strip is twelve of them — and
    // they are legitimate: each one calls `setMonth`. What may not exist is a control that
    // leaves the browser. `<form>`/`onSubmit`/`type="submit"` is the surface; `.mutate()` is
    // the handler «reaching a mutation», which is the thing a disabled prop or a permission
    // gate would hide from a rendering test but not from this one.
    expect(
      scan(PAGE, CODE, SUBMIT_SURFACE, 'submit surface'),
      'R-7 has a form on it. A screen whose only content is a derived number and its trace ' +
        'has nothing to submit — and a form is the affordance that says otherwise to a user ' +
        'before anybody checks whether it works (DS-33, DS-59: read-only must be readable at ' +
        'a glance, not discovered by pressing)',
    ).toEqual([])

    expect(
      scan(PAGE, CODE, MUTATE_CALL, 'mutate()'),
      'a handler on R-7 fires a mutation. This is the assertion a rendering test cannot make: ' +
        'the button may be behind a permission, a flag or a `disabled` prop and never appear ' +
        'in a test render, and it is a write path in all three cases',
    ).toEqual([])
  })
})

describe('R-7 reads المطلوب from the API — «no write path» must not be «no server»', () => {
  it('has deleted its packages/seed-data fallback (CONVENTIONS §6)', () => {
    // RED until the wiring lane arrives, and this is the FLOOR the three ceilings above
    // stand on. R-7 imports SITES, PATTERNS, CYCLES, ASSIGNMENTS, HOLIDAYS_2026 and
    // CURRENT_PERIOD from `../../data`, then computes المطلوب in the browser: a
    // `CYCLE_DAY_HOURS` map of five hard-coded day lengths, a `walkPattern()` that
    // re-implements spec §5.2.3 against `PH_DATES`, and `+n.toFixed(1)` rounding. Every
    // number on the screen today is a number this file's own repository invented — and a page
    // that asks the server for nothing cannot post to it either, so «R-7 sends no writes»
    // proves nothing at all until this is green.
    //
    // Scanned over the RAW text, comments included, on purpose: CONVENTIONS §6 says the
    // fake-data fallback is DELETED, not commented out, and a commented-out fallback is
    // exactly how it comes back.
    expect(
      scan(PAGE, RAW, SEED_IMPORT, 'seed data'),
      'R-7 still reads packages/seed-data. المطلوب for one Phosphate pattern ranges 168–204 ' +
        'hours across a single year (FR-ROS-3b): a browser-side walk over a five-entry ' +
        'CYCLE_DAY_HOURS map is a second implementation of §5.2.3 that nothing tests, ' +
        'disagreeing silently with the one the gate measures',
    ).toEqual([])
  })

  it('names the two read hooks spec §5 gives it, from app/src/api/rostering.ts', () => {
    // RED until the wiring lane arrives. spec §5: «Hooks live in app/src/api/rostering.ts
    // (… useRequiredHours, useRosterHours, useTransitionDays …)», and R-7's row: «المطلوب and
    // roster_hours SIDE BY SIDE, each with the breakdown rendered through <WhyThisNumber>».
    // Two hooks because they are two QUANTITIES (PRD-INV-22): the API returns them under
    // different keys from different endpoints, one PH-exclusive and one PH-inclusive, and a
    // screen that derived the second from the first would be reintroducing the defect v1.0
    // shipped.
    //
    // `useTransitionDays` is not required here — see the header: the override day arrives
    // inside `RequiredHoursResponse.breakdown` with `source: 'override'`.
    const rostering = importsOf(RAW).filter((clause) => /api\/rostering/.test(clause.specifier))
    const names = rostering.flatMap((clause) => [...clause.names])

    expect(
      rostering.length,
      `R-7 imports nothing from ${ROSTERING_API}. Until it does, every «no mutation found» ` +
        'above is a fact about a screen that talks to no server at all',
    ).toBeGreaterThan(0)

    for (const hook of ['useRequiredHours', 'useRosterHours']) {
      expect(
        names,
        `R-7 does not read ${hook}. المطلوب and roster_hours are two quantities, never ` +
          'interchanged (PRD-INV-22) — the screen shows both, from the two endpoints that ' +
          'answer them, and computes neither',
      ).toContain(hook)
    }
  })
})

describe('TRIPWIRE · app/src/api exposes no write to a projection', () => {
  it('exports no mutation hook naming required-hours, roster-hours or transition-days', () => {
    // CEILING, and today it watches the nine modules phase 1 landed, none of which has any reason to mention the three
    // paths. It goes live the moment `app/src/api/rostering.ts` lands, with no edit here:
    // the scan is of the DIRECTORY, so a `useSaveRequiredHours` or a
    // `useUpdateTransitionDay` is caught on the commit that writes it — including one added
    // to a module R-7 does not import, because the hook is the write path whether or not
    // this screen is the caller.
    const modules = apiModules()
    expect(
      modules.length,
      'app/src/api holds no modules — the directory scan has broken, and everything below ' +
        'is a statement about an empty list',
    ).toBeGreaterThan(5)

    const named = /required|roster.?hours|transition.?day|matloub|projection/i
    const offenders = writeHooks().filter((hook) => named.test(hook.name))
    expect(
      offenders.map((hook) => `${hook.name} (${hook.file})`),
      `a hook that writes one of the three read-only projections. There is no endpoint to ` +
        `call: projection.controller.ts and transition-day.controller.ts declare @Get and ` +
        `nothing else, and inv-02-no-write-path.spec.ts refuses a mutating method under those ` +
        `prefixes on the real router. If this hook exists, either it is dead or an endpoint ` +
        `was added to feed it — and the second is the end of PRD-INV-2. ` +
        `(${ROSTERING_API} ${existsSync(join(API_DIR, 'rostering.ts')) ? 'exists' : 'does not exist yet'})`,
    ).toEqual([])

    // And the same thing said about paths rather than names, because a hook may be called
    // anything at all. Every `api.<verb>('/required-hours…')` in the directory must be a GET.
    //
    // Its own floor first, and it is not the same floor as the one above: `writeHooks()` may
    // be finding sixty-one writers while `API_CALL` finds no calls at all, and in that state
    // this half of the tripwire is `[]` for the same reason a blindfold is. Real calls carry
    // generics and template paths that the synthetic control does not, so this is where a
    // regex that only handles the easy shape is caught.
    const literalCalls = modules.flatMap((module) => apiCallsIn(module.source))
    expect(
      literalCalls.length,
      'API_CALL parsed almost no `api.<verb>(…)` calls out of app/src/api — the extractor has ' +
        'broken, and «no non-GET aims at a projection» is a statement about an empty list',
    ).toBeGreaterThan(API_CALL_FLOOR)

    const wrongVerb = modules.flatMap((module) => nonGetProjectionCalls(module.file, module.source))
    expect(
      wrongVerb,
      'a non-GET request to a projection endpoint. المطلوب is a computed function of the ' +
        'roster; the number this request carries is stale before the response returns, which ' +
        'is the storage decision that ended the previous vendor’s engagement (PRD §5.2)',
    ).toEqual([])
  })
})
