import { describe, expect, it } from 'vitest'
import {
  FILO_AUG,
  FILO_AUG_SHA256,
  NAJEH_MONTH_CROSSING,
  PHOSPHATE_JULY_CELLS,
  PHOSPHATE_JULY_CELLS_SHA256,
  TADAMON_SITE_VS_SALARY,
  TADAMON_SITE_VS_SALARY_SHA256,
  TB140_NIGHT,
  TEJ465_NOISE,
  TRANSACTION_JULY,
  TRANSACTION_JULY_NATURAL_KEY_COLLISIONS,
  TRANSACTION_JULY_SHA256,
  ammanInstant,
  employeeOf,
  filoPairsBy,
  filoRowsOf,
  presenceDifferences,
  punchesOf,
  salaryCell,
  tadamonSiteCell,
} from './index.js'

/**
 * The corpus fixtures' own test. It lives here, beside them, for the reason
 * `fixtures/p2/fixtures.spec.ts` gives: `gate.md` §2 enumerates `gates/p3/` file
 * by file, and a file sitting in that directory the gate does not name makes the
 * enumeration wrong.
 *
 * **This file is green today and must stay green.** Unlike the twenty specs it
 * serves, nothing here waits on an implementation: every assertion below is a
 * statement about two customer exports and two salary workbooks, and the answer
 * was settled by the Python units before any TypeScript existed. If one of these
 * goes red, the fixture moved — and moving a fixture is how a suite starts
 * agreeing with itself about a world that is not the corpus's.
 */
describe('phase-3 corpus fixtures', () => {
  it('loads all four at their committed checksums', () => {
    // transaction-july and phosphate-july-cells moved once, under PD-129/PD-130,
    // and the regeneration that moved them changed nothing else: the transaction
    // diff is two added keys and the phosphate diff is one dropped entry and one
    // added one. filo-aug and tadamon-site-vs-salary are untouched.
    expect(TRANSACTION_JULY_SHA256).toBe(
      '5d594690d6bc1916bc8c9900bc098ec981018f53668bf200d8ce6f6f6e552143',
    )
    expect(FILO_AUG_SHA256).toBe(
      '7344b4dbd168c6932e919187ac53d848fe9d4f6f76531038fa68335f86db7945',
    )
    expect(PHOSPHATE_JULY_CELLS_SHA256).toBe(
      '4245c6ac986e58903402b4a9e9138620d9c4b13996841bcfac3543546aabd3ce',
    )
    expect(TADAMON_SITE_VS_SALARY_SHA256).toBe(
      '1a76ca42b0de8da03ef65aff2f58c55a40af5e0073871166e5d93c4411f92292',
    )
  })

  describe('Transaction_July_2026.xlsx', () => {
    it('carries every punch of the export, bound to the employee its section header names', () => {
      expect(TRANSACTION_JULY.punches).toHaveLength(1560)
      expect(TRANSACTION_JULY.employees).toHaveLength(37)
      expect(new Set(TRANSACTION_JULY.employees.map((e) => e.biotime_id)).size).toBe(37)
      // Every punch belongs to a header that exists. The export has no employee
      // column: a parser binding by position alone reads 1,560 punches belonging
      // to nobody, which is the shape L1 refuses.
      const known = new Set(TRANSACTION_JULY.employees.map((e) => e.biotime_id))
      expect(TRANSACTION_JULY.punches.every((p) => known.has(p.biotime_id))).toBe(true)
    })

    it('derives its 1,708 physical rows, so they cannot be confused with 148 unpaired', () => {
      const e = TRANSACTION_JULY.expected
      expect(e.header_rows).toBe(37)
      expect(e.blank_rows).toBe(72)
      // 1 title + 1 window line + 37 section headers + 37 column headers +
      // 72 blanks + 1,560 punches. The gap between `rows` and `punches` is 148
      // and so is `unpaired_naive`; they are unrelated, and the only defence
      // against an author landing on the wrong one is this identity (PD-130).
      expect(2 + e.blocks + e.header_rows + e.blank_rows + e.punches).toBe(e.rows)
      // A COINCIDENCE, asserted so that it is written down somewhere rather than
      // discovered: the row gap and the unpaired residue are both 148 and have
      // nothing to do with each other. `rows_rejected === 148` is the wrong
      // answer that looks corroborated. If this line ever goes red, one of the
      // two moved — read the diff, do not "fix" the other one to match.
      expect(e.rows - e.punches).toBe(148)
      expect(e.unpaired_naive).toBe(148)
    })

    it('holds exactly three natural-key collisions, and 650/651 is not one of them', () => {
      // `0300`'s UNIQUE is (device_serial, raw_badge, punched_at, punch_state).
      const seen = new Map<string, number[]>()
      for (const p of TRANSACTION_JULY.punches) {
        const key = [p.serial, p.biotime_id, p.date, p.time, p.punch_state].join('|')
        seen.set(key, [...(seen.get(key) ?? []), p.row])
      }
      // `punches` is in file-row order and a Map keeps insertion order, so this
      // comes out ordered by first row without a sort.
      const collisions = [...seen.values()].filter((rows) => rows.length > 1)
      expect(collisions).toEqual(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.map((c) => [...c.rows]))
      // So the file's 1,560 rows are 1,557 punch_events and 3 refusals.
      expect(TRANSACTION_JULY.punches.length - collisions.length).toBe(1557)
      // The near-miss. Same device, same badge, same minute, opposite states —
      // the natural key separates them and both rows land.
      const near = TRANSACTION_JULY.punches.filter((p) => p.row === 650 || p.row === 651)
      expect(near.map((p) => [p.biotime_id, p.date, p.time, p.punch_state])).toEqual([
        ['32', '2026-07-21', '17:15', 'Check In'],
        ['32', '2026-07-21', '17:15', 'Check Out'],
      ])
    })

    it('declares the window that reaches into August, and every date sits inside it', () => {
      expect(TRANSACTION_JULY.window).toEqual({ start: '2026-07-01', end: '2026-08-01' })
      for (const p of TRANSACTION_JULY.punches) {
        expect(p.date >= '2026-07-01' && p.date <= '2026-08-01').toBe(true)
      }
    })

    it('splits 798 check-ins against 762 check-outs — 36 more ins than outs', () => {
      const states = TRANSACTION_JULY.punches.reduce<Record<string, number>>((acc, p) => {
        acc[p.punch_state] = (acc[p.punch_state] ?? 0) + 1
        return acc
      }, {})
      expect(states).toEqual({ 'Check In': 798, 'Check Out': 762 })
      expect(TRANSACTION_JULY.expected.check_in - TRANSACTION_JULY.expected.check_out).toBe(36)
    })

    it('names two devices, and the site the import must attach comes from them alone', () => {
      expect(TRANSACTION_JULY.devices).toEqual({
        BRMC220860113: 'Karaj',
        BRMC225360022: 'Restaurant',
      })
    })

    it('records both pairing rules, and they disagree about which day a shift lands on', () => {
      const e = TRANSACTION_JULY.expected
      expect(e.duplicates_within_3min).toBe(48)
      expect(e.noise_pairs_within_5min).toBe(13)
      expect(e.unpaired_naive).toBe(148)
      expect(e.midnight_crossings).toBe(263)
      expect(e.month_crossings).toBe(9)
      // spec §2.6's rule closes against the OLDEST plausible pending in, and the
      // audited fingerprint unit pins its four numbers. Same 148 events outside a
      // shift, a different split of them, and two more midnight crossings.
      expect(e.oldest_plausible).toEqual({
        shifts: 706,
        orphan_in: 12,
        orphan_out: 56,
        stray_in: 80,
        midnight_crossings: 265,
        month_crossings: 9,
        spans_over_16h: 32,
      })
      const o = e.oldest_plausible
      expect(o.orphan_in + o.orphan_out + o.stray_in).toBe(e.unpaired_naive)
      expect(o.midnight_crossings).not.toBe(e.midnight_crossings)
    })

    it("holds gate.md's reference month-crossing pair for ناجح [10]", () => {
      const najeh = employeeOf(NAJEH_MONTH_CROSSING.biotime_id)
      expect(najeh?.name).toContain('ناجح')
      const ps = punchesOf(NAJEH_MONTH_CROSSING.biotime_id)
      const inPunch = ps.find(
        (p) => p.date === NAJEH_MONTH_CROSSING.in.date && p.time === NAJEH_MONTH_CROSSING.in.time,
      )
      const outPunch = ps.find(
        (p) => p.date === NAJEH_MONTH_CROSSING.out.date && p.time === NAJEH_MONTH_CROSSING.out.time,
      )
      expect(inPunch?.punch_state).toBe('Check In')
      expect(outPunch?.punch_state).toBe('Check Out')
      const seconds =
        (Date.parse(ammanInstant(NAJEH_MONTH_CROSSING.out.date, NAJEH_MONTH_CROSSING.out.time)) -
          Date.parse(ammanInstant(NAJEH_MONTH_CROSSING.in.date, NAJEH_MONTH_CROSSING.in.time))) /
        1000
      expect(seconds).toBe(NAJEH_MONTH_CROSSING.duration_seconds)
      expect(NAJEH_MONTH_CROSSING.entry_date).toBe(NAJEH_MONTH_CROSSING.in.date)
    })
  })

  describe('FILO_20260815-101013.xls', () => {
    it('is 213 rows of which 212 are one-sided', () => {
      expect(FILO_AUG.rows).toHaveLength(213)
      expect(FILO_AUG.counts).toMatchObject({
        rows: 213,
        badges: 120,
        in_only: 112,
        out_only: 100,
        both: 1,
      })
      expect(FILO_AUG.counts.in_only + FILO_AUG.counts.out_only).toBe(212)
    })

    it('re-pairs fifteen night shifts across the day boundary and loses no row', () => {
      const night = filoPairsBy('filo_night_repair')
      const sameDay = filoPairsBy('filo_row')
      expect(night).toHaveLength(15)
      expect(sameDay).toHaveLength(1)
      // Sixteen pairs, fifteen night repairs. The sixteenth is TEJ465's noise
      // pair, so «16 night pairs» would count device noise as a repaired shift.
      expect(FILO_AUG.pairs).toHaveLength(16)
      expect(sameDay[0]?.badge).toBe(TEJ465_NOISE.badge)
      expect(FILO_AUG.unpaired_in).toHaveLength(97)
      expect(FILO_AUG.orphan_out).toHaveLength(85)
      expect(2 * night.length + sameDay.length + 97 + 85).toBe(213)
      // Every night pair is credited to the day it STARTED — the Friday (BR-5).
      expect(night.every((p) => p.entry_date === p.in_date && p.in_date < p.out_date)).toBe(true)
      expect(new Set(night.map((p) => p.entry_date))).toEqual(new Set(['2026-08-14']))
    })

    it('holds TB140 as one Friday pair, not two truncated days', () => {
      const rows = filoRowsOf(TB140_NIGHT.badge)
      expect(rows.map((r) => [r.date, r.in, r.out])).toEqual([
        [TB140_NIGHT.in_date, TB140_NIGHT.in, ''],
        [TB140_NIGHT.out_date, '', TB140_NIGHT.out],
      ])
      const pair = FILO_AUG.pairs.find((p) => p.badge === TB140_NIGHT.badge)
      expect(pair).toMatchObject({
        entry_date: TB140_NIGHT.entry_date,
        in: TB140_NIGHT.in,
        out: TB140_NIGHT.out,
        method: 'filo_night_repair',
      })
      // 19:34 → 07:51 across midnight = 12 h 17 min, to the second.
      expect(pair?.duration_seconds).toBe(((24 - 19) * 60 - 34 + 7 * 60 + 51) * 60)
      // …and the constant carries the CORPUS's number, not that arithmetic, so a
      // spec importing TB140_NIGHT.duration_seconds imports the fixture's answer
      // the way NAJEH_MONTH_CROSSING's 44,160 already works.
      expect(TB140_NIGHT.duration_seconds).toBe(pair?.duration_seconds)
    })

    it('holds TEJ465 as a one-minute noise pair the device itself scored 00:00', () => {
      const row = FILO_AUG.rows.find((r) => r.badge === TEJ465_NOISE.badge)
      expect(row).toMatchObject({ side: 'both', in: TEJ465_NOISE.in, out: TEJ465_NOISE.out })
      expect(row?.total).toBe('00:00')
      const pair = FILO_AUG.pairs.find((p) => p.badge === TEJ465_NOISE.badge)
      expect(pair?.duration_seconds).toBe(60)
    })

    it('keeps the six client department strings as evidence, code and text together', () => {
      expect(Object.keys(FILO_AUG.departments)).toHaveLength(6)
      expect(FILO_AUG.departments['127']).toBe('Contractors - Tejwal Housekeeping')
      // Every row's pair agrees with the table: the string is verbatim, and a
      // disagreement would be a finding, not a silent normalisation (INV-8).
      for (const r of FILO_AUG.rows) expect(FILO_AUG.departments[r.dept_code]).toBe(r.dept)
    })
  })

  describe('the two salary grids', () => {
    it('carries Phosphate at 40 rows with 34 of them fingerprint-backed', () => {
      expect(PHOSPHATE_JULY_CELLS.rows).toHaveLength(40)
      expect(Object.keys(PHOSPHATE_JULY_CELLS.biotime_id_to_row)).toHaveLength(34)
      expect(PHOSPHATE_JULY_CELLS.rows_without_fingerprint).toEqual([8, 13, 16, 22, 27, 40])
    })

    it('names which four cells differ, and recomputes them rather than trusting them', () => {
      // A `toHaveLength(4)` stood here and it is why this fixture shipped two
      // wrong entries for a month: `{19,15,D}` was false and `{25,26,B}` was
      // missing, the errors cancelled, and the length never moved. Name them
      // (PD-129). Four differences over 1,054 cells — 34 ids × 31 days — is the
      // 99.62 % the pairing-rate gate measures against.
      expect(PHOSPHATE_JULY_CELLS.presence_differences).toEqual([
        { biotime_id: 24, day: 30, kind: 'B' },
        { biotime_id: 25, day: 26, kind: 'B' },
        { biotime_id: 32, day: 27, kind: 'D' },
        { biotime_id: 35, day: 26, kind: 'D' },
      ])
      expect(Object.keys(PHOSPHATE_JULY_CELLS.biotime_id_to_row).length * 31).toBe(1054)
      // The stored value and its derivation, side by side. `extract.py` computes
      // what it writes and this recomputes it from the same two arrays, so the
      // pair cannot silently come apart the way the constant did.
      expect(presenceDifferences()).toEqual(PHOSPHATE_JULY_CELLS.presence_differences)
      // The two entries that moved, from the corpus rather than from the ledger:
      // id 19 HAS day 15 (a lone 18:11 check-out) and the sheet says 12, so they
      // agree; id 25 HAS day 26 and the sheet says 0, so they do not.
      expect(TRANSACTION_JULY.presence_by_biotime_day['19']).toContain(15)
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 19, 15)).toBe(12)
      expect(TRANSACTION_JULY.presence_by_biotime_day['25']).toContain(26)
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 25, 26)).toBe(0)
    })

    it('keeps a blank cell and a written zero apart, which the workbook does not', () => {
      // Row 3 (احمد رجا) opens July with five empty-or-zero days. Whatever the
      // workbook wrote, the fixture keeps: `null` is «nothing here», `0` is «a
      // zero somebody wrote». INV-7 turns on exactly that difference.
      const row = PHOSPHATE_JULY_CELLS.rows.find((r) => r.index === 3)
      expect(row).toBeDefined()
      expect(row?.days).toHaveLength(31)
      const kinds = new Set(row?.days.map((d) => (d === null ? 'blank' : typeof d)))
      expect(kinds.size).toBeGreaterThan(0)
      expect(row?.worked_days.every((d) => row.days[d - 1] !== null && row.days[d - 1] !== 0)).toBe(
        true,
      )
    })

    it('shows the Tadamon grid to be a template, not a record', () => {
      expect(TADAMON_SITE_VS_SALARY.rows).toHaveLength(36)
      // 36 employees, four distinct day sequences, twenty rows sharing one of
      // them. Reproduced here from the workbook, independently of the p07 unit
      // that first reported it.
      expect(TADAMON_SITE_VS_SALARY.distinct_day_signatures).toBe(4)
      expect(TADAMON_SITE_VS_SALARY.most_repeated_signature_rows).toBe(20)
      expect(TADAMON_SITE_VS_SALARY.site_day_templates.map((t) => t.type)).toEqual(['T', 'TT', 'A'])
    })

    it('finds the three «يوجد بصمه» employees and no more', () => {
      expect(TADAMON_SITE_VS_SALARY.site_fingerprint_markers).toHaveLength(3)
      expect(Object.keys(TADAMON_SITE_VS_SALARY.biotime_id_to_row).sort()).toEqual(['65', '68', '8'])
      // FR-ATT-13: the source is per EMPLOYEE. These three punch on Phosphate's
      // devices while their salary is settled on Tadamon's sheet.
      for (const id of Object.keys(TADAMON_SITE_VS_SALARY.biotime_id_to_row)) {
        expect(punchesOf(id).length).toBeGreaterThan(0)
        expect(new Set(punchesOf(id).map((p) => p.serial)).size).toBeGreaterThan(0)
      }
    })

    it('reads a cell out of either grid by fingerprint id and day', () => {
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 58, 1)).not.toBeUndefined()
      expect(salaryCell(TADAMON_SITE_VS_SALARY, 8, 1)).not.toBeUndefined()
      // An id with no row in that sheet is `undefined`, never 0 — the difference
      // between «not covered here» and «covered, and zero».
      expect(salaryCell(PHOSPHATE_JULY_CELLS, 8, 1)).toBeUndefined()
      expect(salaryCell(TADAMON_SITE_VS_SALARY, 58, 1)).toBeUndefined()
    })

    it('reaches the 142 blank cells, which live in exactly one of the three arrays', () => {
      // The census INV-7 turns on. `salaryCell` reads a `الدوام` grid and can
      // never return `null`: neither grid holds an empty day cell. Every blank
      // in this corpus is in SITE's employee block, which holds no zero at all.
      const census = (days: ReadonlyArray<number | string | null>) => ({
        blank: days.filter((d) => d === null).length,
        zero: days.filter((d) => d === 0).length,
      })
      const tally = (rows: ReadonlyArray<{ days: ReadonlyArray<number | string | null> }>) =>
        rows.reduce(
          (acc, r) => {
            const c = census(r.days)
            return { blank: acc.blank + c.blank, zero: acc.zero + c.zero }
          },
          { blank: 0, zero: 0 },
        )
      expect(tally(PHOSPHATE_JULY_CELLS.rows)).toEqual({ blank: 0, zero: 516 })
      expect(tally(TADAMON_SITE_VS_SALARY.rows)).toEqual({ blank: 0, zero: 111 })
      expect(tally(TADAMON_SITE_VS_SALARY.site_employees)).toEqual({ blank: 142, zero: 0 })
      // Keyed by SITE's ROW, never by `index`: `index` 9 sits on rows 32 and 51.
      const nine = TADAMON_SITE_VS_SALARY.site_employees.filter((e) => e.index === 9)
      expect(nine.map((e) => e.row)).toEqual([32, 51])
      // The three fully-blank rows are the three «يوجد بصمه» employees — the
      // template declines to fill the days it knows the fingerprint owns.
      const allBlank = TADAMON_SITE_VS_SALARY.site_employees
        .filter((e) => e.days.every((d) => d === null))
        .map((e) => e.row)
      expect(allBlank).toEqual(TADAMON_SITE_VS_SALARY.site_fingerprint_markers.map((m) => m.row))
      expect(tadamonSiteCell(51, 1)).toBeNull()
      expect(tadamonSiteCell(32, 1)).toEqual(expect.any(Number))
      expect(tadamonSiteCell(9, 1)).toBeUndefined() // a row number, not an index
    })
  })
})
