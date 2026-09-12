import type { PunchEventRow } from '@tajwal/contracts'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { beforeEach, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { createFiloParser, createFiloRepairer } from '../../../src/operations/attendance/index.js'
import { FILO_HEADER, FILO_SHEET_NAME } from '../../../src/operations/attendance/ingestion/filo-xls.parser.js'
import { FILO_AUG, TEJ465_NOISE, ammanInstant, filoPairsBy } from '../../fixtures/corpus/index.js'
import { seedFiloPunchesFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

const execFileAsync = promisify(execFile)

/**
 * `gate.md` §2, verbatim: «the TypeScript importer reproduces `filo-aug.json` pair for pair
 * (the unit's output), and the unit script exits 0 against the raw `.xls`». PRD R11 and
 * spec.md §2.3 name the same two obligations. `gate.md` §5 lists "the FILO unit's report
 * path" among the evidence a phase-3 gate run must record.
 *
 * ## Two halves, and they are DIFFERENT KINDS OF TEST
 *
 * **HALF ONE (TypeScript, below)** asks whether `createFiloParser()` / `createFiloRepairer()`
 * — the two factories `operations/attendance/index.ts` declares for P3-T06 — reproduce
 * `filo-aug.json`'s pairs once they exist. Its input is the COMMITTED JSON, never the
 * workbook (R-38, PD-162): every event this half feeds the repairer is built straight from
 * `FILO_AUG.rows` through the ALREADY-LANDED `seedFiloPunchesFixture` (P3-T03a), which is
 * exactly the "no spec-writing lane touches a fixture file" guarantee at work — this file
 * asked for that helper's existence, found it, and uses it rather than hand-rolling the
 * row→event synthesis a second time.
 *
 * **HALF TWO (Python, bottom of this file)** asks whether the AUDITED unit,
 * `verification-scripts/08-filo/filo_20260815.py` (P3-T01), still exits 0 against the RAW
 * `.xls` today. Ruling R-38 makes this the ONE place in the whole phase where the workbook
 * is a legitimate test input — everywhere else, including HALF ONE of this very file, the
 * JSON is the input and the workbook never is (`spec.md:456`, `corpus/index.ts`'s header,
 * corrected under PD-162 to say the fifteen customer workbooks ARE tracked today and are on
 * their way out). HALF TWO exists so that a workbook edit or a script edit that silently
 * drifted from the committed `filo-aug.json` is caught HERE, at the one seam permitted to
 * touch the raw file, rather than showing up as an unexplained number in six other specs.
 *
 * Neither half implies the other. HALF ONE can be perfectly correct against a `filo-aug.json`
 * that itself drifted from the workbook; HALF TWO can pass forever while `FiloParser` and
 * `FiloRepairer` do not exist. Both are asserted, and neither is skipped to make the other
 * simpler.
 *
 * ## The closed identity — what makes this file non-vacuous
 *
 * `FILO_AUG.counts`, verbatim from the committed JSON (read from the fixture below, never
 * retyped as a literal): `rows` 213, `badges` 120, `in_only` 112, `out_only` 100, `both` 1,
 * `night_pairs` 15, `same_day_pairs` 1, `unpaired_in` 97, `orphan_out` 85. Window
 * `2026-08-14` to `2026-08-15`. The closed identity — **2×15 + 1 + 97 + 85 = 213** — is
 * already asserted and GREEN at `api/test/fixtures/corpus/fixtures.spec.ts:202` (the task
 * brief that produced this file cites it as "around :150"; VERIFIED HERE to have moved to
 * :202 — reported, not silently corrected). This file CITES that identity rather than
 * re-proving it, and uses it to check that `FiloRepairer`'s own residue — once P3-T06 makes
 * it real — accounts for every one-sided row it was handed, never merely a count.
 *
 * ## The boundary — two sibling files in this same wave own adjacent ground
 *
 * `cases/c/c2-noise-pair.spec.ts` owns TEJ465's fate as `discarded_noise` (R-4: the importer
 * FORMS the row-pair from row 207's `side: 'both'`, and cleaning then discards it as noise —
 * never "no pair" as `gate.md`'s original §2 wording had it). `cases/c/c4-filo-night-split
 * .spec.ts` owns the 112-in-only / 100-out-only re-pairing as a CASE against the seeded
 * database. **This file owns the UNIT** — the equivalence between the TypeScript importer
 * and the audited script — and CITES the other two rather than repeating them: the one
 * `filo_row` test below reads `filoPairsBy('filo_row')` and `TEJ465_NOISE`, both already
 * GREEN at `fixtures.spec.ts:195,:234`, and asserts nothing through a service.
 *
 * ## Where the red comes from, and the raw-workbook boundary
 *
 * `createFiloRepairer()` landed in P3-T06. P3-T23 owns the remaining red: byte-fed tests
 * below reach `FiloParser.parse()` with a tiny BIFF8 workbook fabricated in memory, proving
 * the ten-column mapping without coupling the TypeScript reader to a customer file that the
 * repository plans to remove. PD-162 still binds: HALF TWO's audited Python invocation is
 * the only code here that opens the tracked customer workbook. The TypeScript pair-for-pair
 * proof remains over committed `filo-aug.json` through `createFiloRepairer()`.
 *
 * ## PD-147 / R-21 — why this file does NOT need the one-`it()` escape hatch
 *
 * R-21 exists because the BioTime corpus is 1,560 punches and `setup.ts`'s `beforeEach`
 * truncation would erase a `beforeAll` seed before the first `it()` runs. FILO's corpus is
 * 213 rows — two orders of magnitude smaller — so re-seeding once per `it()` through a
 * plain `beforeEach` costs nothing and buys independence between cases, exactly as
 * `queue-sla-per-kind.spec.ts`'s lightweight rule-layer seed already does. No heavy corpus
 * import happens in this file at all.
 */

// ─────────────────────────────────────────────────────────────────────── HALF ONE (TypeScript)

describe('HALF ONE · createFiloRepairer() vs. filo-aug.json\'s 15 night pairs (P3-T06 owes it)', () => {
  let events!: readonly PunchEventRow[]

  beforeEach(async () => {
    // The 212 ONE-SIDED rows only. Row 207 (`side: 'both'`, TEJ465) is excluded on purpose:
    // it forms the SAME-DAY `filo_row` pair (§2.3, "a row with both sides is a same-day
    // pair"), which is c2/c4's territory per this file's boundary section above, never a
    // night repair `FiloRepairer.repair()` is documented to produce
    // (`operations/attendance/index.ts:211-219`: "this interface only ever produces
    // filo_night_repair").
    const oneSidedRows = FILO_AUG.rows.filter((row) => row.side !== 'both')
    const seeded = await seedFiloPunchesFixture(oneSidedRows)
    const { rows } = await ownerPool().query<PunchEventRow>(
      `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
              device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
              temperature, mask, data_source, person_id, resolution_status, resolution_reason,
              foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
              cleaning_state, created_at::text AS created_at
         FROM punch_event
        WHERE import_batch_id = $1
        ORDER BY source_row_no`,
      [seeded.importBatchId],
    )
    events = rows
  })

  it('seeds exactly the 212 one-sided rows this half feeds the repairer — GREEN, the fixture\'s own write', async () => {
    // GREEN today: `seedFiloPunchesFixture` and its natural key already ship. No FILO row in
    // this corpus collides on (device_serial, raw_badge, punched_at, punch_state) — verified
    // by census over the committed JSON — so `inserted` equals every row offered.
    expect(events).toHaveLength(FILO_AUG.counts.in_only + FILO_AUG.counts.out_only)

    const bothSidedRow = FILO_AUG.rows.find((row) => row.side === 'both')
    // Cited from `fixtures.spec.ts:229-234` (GREEN), not re-derived: the one both-sided row
    // is TEJ465, c2's noise pair.
    expect(bothSidedRow?.badge).toBe(TEJ465_NOISE.badge)
    expect(events.some((event) => event.source_row_no === bothSidedRow?.row)).toBe(false)
  })

  it(
    'reproduces the 15 filo_night_repair pairs, pair for pair — badge, entry_date, in/out clock, ' +
      'duration_seconds, method, rows — RED, P3-T06 owes FiloRepairer',
    () => {
      // THE RED: `createFiloRepairer()` throws `owedBy('FiloRepairer', 'P3-T06')` the instant
      // it is called (`filo.factories.ts:9-10`) — before `.repair()` ever runs. Everything
      // below documents the call P3-T06 must satisfy, never a state this file invented for it.
      const repairer = createFiloRepairer()
      const result = repairer.repair(events)

      expect(result.pairs).toHaveLength(FILO_AUG.counts.night_pairs)
      expect(
        result.pairs.every((pair) => pair.pairing_method === 'filo_night_repair'),
        'this interface is documented to only ever produce filo_night_repair — see this file\'s header',
      ).toBe(true)

      const eventById = new Map(events.map((event) => [event.id, event]))
      const actualByBadge = new Map<string, (typeof result.pairs)[number]>()
      for (const pair of result.pairs) {
        const inEvent = eventById.get(pair.in_event_id)
        expect(inEvent, `the repairer named an in_event_id this fixture never seeded: ${pair.in_event_id}`)
          .toBeDefined()
        if (inEvent) actualByBadge.set(inEvent.raw_badge, pair)
      }
      expect(
        actualByBadge.size,
        'two pairs claimed the same badge, or an in_event_id did not resolve to a seeded event',
      ).toBe(FILO_AUG.counts.night_pairs)

      for (const expected of filoPairsBy('filo_night_repair')) {
        const actual = actualByBadge.get(expected.badge)
        expect(actual, `${expected.badge}'s night pair is missing from the repairer's output`).toBeDefined()
        if (!actual) continue

        const inEvent = eventById.get(actual.in_event_id)
        const outEvent = eventById.get(actual.out_event_id)
        expect(inEvent, `${expected.badge}: in_event_id did not resolve`).toBeDefined()
        expect(outEvent, `${expected.badge}: out_event_id did not resolve`).toBeDefined()
        if (!inEvent || !outEvent) continue

        // `rows` — the two SOURCE ROW numbers, [in, out] — `FILO_AUG.pairs` fixes this order
        // for all 15 night pairs (verified: rows[0] is always the in-only row, rows[1] the
        // out-only row).
        expect(inEvent.source_row_no).toBe(expected.rows[0])
        expect(outEvent.source_row_no).toBe(expected.rows[1])

        // `in_date`/`in` and `out_date`/`out`, compared as INSTANTS rather than by slicing the
        // database's own rendering of `punched_at`: the test session runs in UTC
        // (CONVENTIONS §3, `platform/db/pool.ts:43`), so a string slice of the raw column
        // would compare a UTC clock against the corpus's Amman-local `HH:MM` and fail for a
        // reason that has nothing to do with pairing.
        expect(Date.parse(inEvent.punched_at)).toBe(Date.parse(ammanInstant(expected.in_date, expected.in)))
        expect(Date.parse(outEvent.punched_at)).toBe(Date.parse(ammanInstant(expected.out_date, expected.out)))

        // `entry_date` — BR-5: the day the shift STARTED, D−1, never the out-punch's own day.
        expect(actual.entry_date).toBe(expected.entry_date)
        // `duration_seconds` — exact seconds, never rounded (CONVENTIONS: no rounding outside
        // `packages/contracts/src/money.ts`, and this is a duration, not money, but the same
        // discipline applies: the repairer's own arithmetic, asserted against the audited
        // unit's, never recomputed here).
        expect(actual.duration_seconds).toBe(expected.duration_seconds)
        // `method`
        expect(actual.pairing_method).toBe(expected.method)
      }
    },
  )

  it(
    'accounts for every leftover one-sided row by ROW NUMBER, not merely by count — ' +
      '97 unpaired-in + 85 orphan-out — RED, P3-T06 owes FiloRepairer',
    () => {
      // THE RED: same throw, same instant.
      const repairer = createFiloRepairer()
      const result = repairer.repair(events)

      const eventById = new Map(events.map((event) => [event.id, event]))

      const actualUnpairedRows = result.unpaired_in_event_ids
        .map((id) => eventById.get(id)?.source_row_no)
        .toSorted((a, b) => (a ?? 0) - (b ?? 0))
      const expectedUnpairedRows = FILO_AUG.unpaired_in.map((row) => row.row).toSorted((a, b) => a - b)
      expect(
        actualUnpairedRows,
        'unpaired_in_event_ids must name the EXACT rows the audited unit left without an out — ' +
          'a right COUNT built from the wrong rows is not this file\'s definition of a pass',
      ).toEqual(expectedUnpairedRows)

      const actualOrphanRows = result.orphan_out_event_ids
        .map((id) => eventById.get(id)?.source_row_no)
        .toSorted((a, b) => (a ?? 0) - (b ?? 0))
      const expectedOrphanRows = FILO_AUG.orphan_out.map((row) => row.row).toSorted((a, b) => a - b)
      expect(actualOrphanRows).toEqual(expectedOrphanRows)

      expect(actualUnpairedRows).toHaveLength(FILO_AUG.counts.unpaired_in)
      expect(actualOrphanRows).toHaveLength(FILO_AUG.counts.orphan_out)

      // THE CLOSED IDENTITY over THIS half's own input (212 one-sided rows, TEJ465's
      // both-sided row 207 excluded — see this file's header). `fixtures.spec.ts:202`
      // already proves, and stays GREEN proving, that 2×15 + 1 + 97 + 85 = 213 over the
      // FULL corpus; this checks that the repairer's own residue closes over the 212 it was
      // actually handed, and that 212 plus the one `filo_row` pair (c2/c4's territory) is
      // the corpus's own row count.
      expect(2 * result.pairs.length + actualUnpairedRows.length + actualOrphanRows.length).toBe(events.length)
      expect(events.length + FILO_AUG.counts.same_day_pairs).toBe(FILO_AUG.counts.rows)
    },
  )
})

function filoBiff8(
  rows: readonly (readonly string[])[],
  options: {
    header?: readonly string[]
    extraSheet?: boolean
    origin?: string
    bookType?: 'biff8' | 'xlsx'
  } = {},
): Buffer {
  const workbook = XLSX.utils.book_new()
  const data = [
    [...(options.header ?? FILO_HEADER)],
    ...rows.map((row) => [...row]),
  ]
  let sheet = XLSX.utils.aoa_to_sheet(data)
  if (options.origin === 'B2') {
    const shifted: XLSX.WorkSheet = {}
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith('!')) continue
      const point = XLSX.utils.decode_cell(address)
      shifted[XLSX.utils.encode_cell({ r: point.r + 1, c: point.c + 1 })] = cell
    }
    shifted['!ref'] = `B2:K${data.length + 1}`
    sheet = shifted
  }
  XLSX.utils.book_append_sheet(
    workbook,
    sheet,
    FILO_SHEET_NAME,
  )
  if (options.extraSheet) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['unexpected']]), 'Other')
  }
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: options.bookType ?? 'biff8' }))
}

describe('HALF ONE, continued · createFiloParser() — the BIFF reader (P3-T23)', () => {
  it(
    'parses fabricated BIFF8 bytes into exact FILO punch rows and reports an unparseable row',
    () => {
      const parser = createFiloParser()
      const result = parser.parse(
        filoBiff8([
          ['007', 'أحمد', 'العبادي', 'D-01', 'العمليات', '2026-08-14', 'Friday', '08:05', '17:10', '09:05'],
          ['008', 'ليلى', '', 'D-02', 'الدعم', '2026-08-15', 'Saturday', '06:30', '', ''],
          ['009', '', 'الحسن', 'D-03', 'الأمن', '2026-08-15', 'Saturday', '', '19:45', ''],
          ['010', 'بلا', 'بصمة', 'D-04', 'المالية', '2026-08-15', 'Saturday', '', '', ''],
        ]),
      )

      expect(result.declared_window).toBeNull()
      expect(result.rows).toEqual([
        {
          device_serial: '',
          device_name: null,
          raw_badge: '007',
          punched_at_local: '2026-08-14T08:05',
          punch_state: 'check_in',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: 'D-01', department: 'العمليات', name: 'أحمد العبادي' },
          source_row_no: 2,
        },
        {
          device_serial: '',
          device_name: null,
          raw_badge: '007',
          punched_at_local: '2026-08-14T17:10',
          punch_state: 'check_out',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: 'D-01', department: 'العمليات', name: 'أحمد العبادي' },
          source_row_no: 2,
        },
        {
          device_serial: '',
          device_name: null,
          raw_badge: '008',
          punched_at_local: '2026-08-15T06:30',
          punch_state: 'check_in',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: 'D-02', department: 'الدعم', name: 'ليلى' },
          source_row_no: 3,
        },
        {
          device_serial: '',
          device_name: null,
          raw_badge: '009',
          punched_at_local: '2026-08-15T19:45',
          punch_state: 'check_out',
          work_code: null,
          work_code_alias: null,
          temperature: null,
          mask: null,
          data_source: 'filo',
          source_evidence: { department_code: 'D-03', department: 'الأمن', name: 'الحسن' },
          source_row_no: 4,
        },
      ])
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toMatchObject({ source_row_no: 5 })
    },
  )

  it('refuses a workbook whose sheet list or ten-column header is not exact', () => {
    const parser = createFiloParser()
    const row = [['007', 'أحمد', '', 'D-01', 'العمليات', '2026-08-14', 'Friday', '08:05', '', '']]

    expect(() => parser.parse(filoBiff8(row, { extraSheet: true }))).toThrow(/sheet/i)
    expect(() =>
      parser.parse(filoBiff8(row, { header: [...FILO_HEADER.slice(0, 9), 'Wrong Total'] })),
    ).toThrow(/header/i)
    expect(() => parser.parse(filoBiff8(row, { origin: 'B2' }))).toThrow(/header/i)
    expect(() => parser.parse(filoBiff8(row, { bookType: 'xlsx' }))).toThrow(/BIFF|xls/i)
  })

  it('warns and emits no punch for impossible dates, empty badges, or malformed clocks', () => {
    const result = createFiloParser().parse(
      filoBiff8([
        ['011', 'تاريخ', '', 'D-01', 'العمليات', '2026-02-30', 'Monday', '08:05', '', ''],
        ['', 'بلا', 'رقم', 'D-02', 'الدعم', '2026-08-15', 'Saturday', '06:30', '', ''],
        ['013', 'وقت', 'تالف', 'D-03', 'الأمن', '2026-08-15', 'Saturday', '25:61', '', ''],
      ]),
    )

    expect(result.rows).toEqual([])
    expect(result.warnings).toHaveLength(3)
    expect(result.warnings.map((warning) => warning.source_row_no)).toEqual([2, 3, 4])
  })
})

it(
  'cites, never re-proves: the sixteenth pair is TEJ465\'s same-day noise pair — ' +
    'c2-noise-pair.spec.ts / c4-filo-night-split.spec.ts\'s territory — GREEN, the fixture\'s own data',
  () => {
    // GREEN today: no service call, just the committed corpus, already proven at
    // `fixtures.spec.ts:195,:234,:202` (PD-142's R-4 ruling — the importer FORMS this
    // row-pair, cleaning then discards it as noise; it is never "no pair").
    const sameDay = filoPairsBy('filo_row')
    expect(sameDay).toHaveLength(FILO_AUG.counts.same_day_pairs)
    expect(sameDay[0]?.badge).toBe(TEJ465_NOISE.badge)
    // The clock, not a retyped number: `TEJ465_NOISE.in`/`.out` are the corpus's own two
    // strings, and the pair's `duration_seconds` is measured against them as an INSTANT
    // difference — never a literal "60" this file would otherwise be inventing.
    expect(sameDay[0]?.duration_seconds).toBe(
      (Date.parse(ammanInstant(TEJ465_NOISE.date, TEJ465_NOISE.out)) -
        Date.parse(ammanInstant(TEJ465_NOISE.date, TEJ465_NOISE.in))) /
        1000,
    )
    expect(FILO_AUG.pairs).toHaveLength(FILO_AUG.counts.night_pairs + FILO_AUG.counts.same_day_pairs)
  },
)

// ────────────────────────────────────────────────────────────────────────── HALF TWO (Python)

const REPO_ROOT = fileURLToPath(new URL('../../../..', import.meta.url))
const VENV_PYTHON = path.join(REPO_ROOT, '.venv', 'bin', 'python3')
const FILO_SCRIPT = path.join(REPO_ROOT, 'verification-scripts', '08-filo', 'filo_20260815.py')
const HAS_VENV = existsSync(VENV_PYTHON)

describe('HALF TWO · filo_20260815.py against the raw .xls — R-38\'s ONE exception in this whole phase', () => {
  // T03a's ruling (R-38, PD-162): a missing local venv is an ENVIRONMENT FACT, never a
  // defect in the tree, so this SKIPS with a named message rather than failing. The message
  // is the `it()` title itself, so a skipped run's output names what is missing and how to
  // fix it without anyone opening this file.
  it.skipIf(!HAS_VENV)(
    HAS_VENV
      ? 'exits 0, and its freshly regenerated report deep-equals the committed filo-aug.json'
      : `SKIPPED — ${VENV_PYTHON} not found. Create it with: python3 -m venv .venv && ` +
        '.venv/bin/pip install xlrd (the script\'s own dependency; filo_20260815.py:62). ' +
        'A missing local venv is an environment fact, not a defect in the tree (R-38).',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'filo-verify-'))
      const outPath = path.join(dir, 'filo-aug.regenerated.json')
      try {
        let exitCode = 0
        let stdout = ''
        try {
          // `TAJWAL_NO_REPORT=1` — the script's own escape hatch (filo_20260815.py:453-455)
          // — so this run never writes `verification-scripts/08-filo/FILO_20260815 —
          // تقرير التحقق.txt`, a file this task's ACTION SAFETY rule forbids touching (it is
          // TRACKED, and a modified tracked file would show up beside this spec's own diff).
          const result = await execFileAsync(VENV_PYTHON, [FILO_SCRIPT, '--json', outPath], {
            cwd: REPO_ROOT,
            env: { ...process.env, TAJWAL_NO_REPORT: '1' },
          })
          stdout = result.stdout
        } catch (error) {
          // Copied from `inv-02-ci-grep.spec.ts`'s own `execFile` error shape rather than
          // imported: a spec that reaches into another spec for its harness fails for that
          // spec's reasons.
          const e = error as { code?: number; stdout?: string }
          exitCode = typeof e.code === 'number' ? e.code : 1
          stdout = e.stdout ?? ''
        }

        // gate.md §2's own words for this row: "the unit script exits 0 against the raw
        // .xls". `filo_20260815.py:48`'s own docstring: «رمز الخروج 0 عند مطابقة كل النتائج
        // لما هو موثّق أدناه، و1 عند أي فرق» — exit 0 on match, 1 on any difference, and the
        // script prints "✗" beside every undocumented difference it finds (:404-407).
        expect(stdout, stdout).not.toContain('✗')
        expect(exitCode).toBe(0)

        // STRONGER than "exit 0" alone, and why this half is not vacuous even though it is
        // GREEN today: the script's OWN `--json` output, regenerated fresh from the
        // committed `.xls` right now, must be the SAME object HALF ONE measures the
        // TypeScript importer against — `FILO_AUG`, the parsed `filo-aug.json` — so a
        // workbook edit or a script edit that silently drifted from the committed corpus
        // fails HERE, at the one seam permitted to touch the raw file, rather than as an
        // unexplained number in six other specs. Written to a directory OUTSIDE the repo
        // (`os.tmpdir()`) and removed in `finally`, so this run leaves no file for git to see.
        const regenerated: unknown = JSON.parse(await readFile(outPath, 'utf8'))
        expect(regenerated).toEqual(FILO_AUG)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  )
})
