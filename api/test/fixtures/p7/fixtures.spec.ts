import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** An indexed read that must exist — `noUncheckedIndexedAccess` makes the absence explicit, and a
 *  missing key fails with its name instead of a TypeError on `undefined`. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture is missing ${what}`)
  return value
}


/**
 * `fixtures.spec.ts` — the phase-7 parallel-statement fixtures (`docs/phases/
 * phase-7-billing/spec.md` §6) and the Maint client roster plan (K1–K3, K6,
 * `special-period-gap-both-faces`, `correction-*`).
 *
 * CI HAS NO openpyxl: this spec reads ONLY the committed JSON under
 * `api/test/fixtures/p7/` — never a workbook (CONVENTIONS §5). The extraction
 * script `tools/fixtures/p7/extract.py` is the only thing that opens a
 * workbook; `manifest.json` pins every file's sha256.
 *
 * INV-5: no JS number arithmetic on money or hours. Every assertion here is a
 * DECIMAL-STRING comparison (`'249.83'`, `'222.5'`), a count, or a literal —
 * never `a - b` on a rate or an amount.
 *
 * Golden facts are pinned to their source in the file header (CONVENTIONS §5):
 *   K1  docs/phases/phase-7-billing/gate.md:11 · docs/requirements.md:598
 *   K2  docs/phases/phase-7-billing/gate.md:12 · docs/requirements.md:599
 *   K3  docs/phases/phase-7-billing/gate.md:13 · docs/requirements.md:600
 *   K6  docs/phases/phase-7-billing/gate.md:16 · docs/requirements.md:603,:256
 *   §2.8 docs/phases/phase-7-billing/gate.md:29 · spec.md:336
 *   §2.7 docs/phases/phase-7-billing/gate.md:20-22 · spec.md:313-332
 *   plan docs/requirements.md:141,330 · api/db/migrations/0200_rostering.sql:693
 */

const DIR = fileURLToPath(new URL('.', import.meta.url))

const readJson = <T>(name: string): T =>
  JSON.parse(readFileSync(join(DIR, name), 'utf8')) as T

const sha256 = (name: string): string =>
  createHash('sha256').update(readFileSync(join(DIR, name))).digest('hex')

/* ─────────────────────────────────────────────────────────── the shapes */

type Ref = { cell: string; value: string }

type Manifest = {
  extractor_version: string
  generator: string
  files: Record<
    string,
    {
      authored: boolean
      sha256: string
      extractor_version?: string
      sources?: Array<{ workbook: string; workbook_sha256: string; sheet: string }>
    }
  >
}

type MaintSheet1 = {
  golden: {
    worker_rows: number
    flat_rates: Record<string, number>
    billed_vs_paid_hours: Array<{
      person: string
      row: number
      billed: Ref
      paid: { value: string; source: string; key: string }
    }>
    billed_without_contract: {
      person: string
      row: number
      hours: Ref
      amount: Ref
      ref: Ref
      in_salary_payroll: boolean
    }
    worker_rate_in_billing: Array<{
      person: string
      row: number
      rate: string
      overtime_hours: Ref
      overtime_amount: Ref
    }>
  }
}

type MaintPlan = {
  golden: {
    declared_posts: number
    shift_patterns: Record<string, number>
    on_12x2: number
    on_6x1: number
  }
  posts: Array<{ department: string; mhd_code: string; shift_pattern: string; headcount: number }>
  declarations: Array<{ declared_headcount: number }>
}

type GasCementra = {
  golden: {
    rows: { gas: number; cementra: number }
    rate_scale: Array<{
      rate: string
      division: string
      salary: string
      divisor: string
      present: boolean
      where: Array<{ section: string; row: number }>
    }>
    salaries_on_sheet1: boolean
    salary_note: string
  }
}

type Jpmc = {
  golden: {
    rows: { sheet1: number; sheet1_2: number }
    department_rates: Record<string, Record<string, number[]>>
    ot_double_count: {
      headers: { AG: string; AH: string }
      AG: string
      AH: string
      AR: string
      construction: string
    }
    dailies: {
      sheet1_value: string
      sheet1_2_value: string
      differing_cells: number
      totals_identical: boolean
      sample: Array<{ sheet1: string; sheet1_2: string }>
    }
  }
}

type PaidNotBilled = {
  authored: boolean
  sources: string[]
  records: Array<{ hours: string; billable: boolean; cost_charged_to: string }>
  golden: { unbilled_cost_row_count: number }
}

type SpecialPeriod = {
  authored: boolean
  pattern: { hours_per_day: string }
  special_period: { adjust_kind: string; adjust_value: string }
  contract_settings: Record<string, string>
  expected: Array<{
    billing_face: string
    billing_face_hours_per_day: string
    gap_hours_per_record: string
  }>
}

type Corrections = {
  authored: boolean
  invoice: { status: string; period: string }
  corrections: Array<{
    cause: string
    source_ref: { flip_reopens?: string[]; rejected?: string[]; override?: string; line_type?: string }
    records: Array<{ before: Record<string, string>; after: Record<string, string>; period_of_work: string }>
  }>
  golden: { difference_override: { delta_regular: string } }
}

const manifest = readJson<Manifest>('manifest.json')

const EXTRACTED = [
  'maint-2026-05-sheet1.json',
  'maint-2026-05-client-plan.json',
  'gas-cementra-2026-05-sheet1.json',
  'jpmc-2026-07-sheet1.json',
] as const
const AUTHORED = ['paid-not-billed.json', 'special-period.json', 'corrections.json'] as const

describe('p7 fixtures — manifest pins every committed file', () => {
  it('lists exactly the committed fixtures and NOT the AMCO lane file', () => {
    const names = Object.keys(manifest.files).toSorted()
    expect(names).toEqual([...EXTRACTED, ...AUTHORED].toSorted())
    expect(names).not.toContain('amco-2026-07-daily-sheets.json')
  })

  it.each([...EXTRACTED, ...AUTHORED])('%s sha256 matches manifest.json', (name) => {
    expect(sha256(name)).toBe(must(manifest.files[name], name).sha256)
  })

  it.each([...EXTRACTED])('%s is an extracted fixture citing its workbook', (name) => {
    const entry = must(manifest.files[name], name)
    expect(entry.authored).toBe(false)
    expect(entry.extractor_version).toBe(manifest.extractor_version)
    expect(entry.sources?.length ?? 0).toBeGreaterThan(0)
    for (const source of entry.sources ?? []) {
      expect(typeof source.workbook).toBe('string')
      expect(source.workbook_sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(typeof source.sheet).toBe('string')
    }
  })

  it.each([...AUTHORED])('%s is an authored fixture', (name) => {
    expect(must(manifest.files[name], name).authored).toBe(true)
  })
})

describe('p7 fixtures — personal bank data is never committed', () => {
  // CONVENTIONS §7: the customer files (and their IBANs) are never committed.
  // The extractor drops columns BB «Iban» and BC «البنك»; this reads every
  // committed JSON as text and fails if an IBAN-shaped string survived.
  const IBAN_RE = /JO\d{2}[A-Z]{4}[0-9A-Z]{10,}/g

  it('contains no IBAN-shaped string in any JSON file', () => {
    const leaked: string[] = []
    for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
      const matches = readFileSync(join(DIR, file), 'utf8').match(IBAN_RE)
      if (matches) leaked.push(`${file}: ${matches.length}`)
    }
    expect(leaked).toEqual([])
  })
})

describe('K1 — Maint May 2026 sale-rate statement', () => {
  const fixture = readJson<MaintSheet1>('maint-2026-05-sheet1.json')

  it('has 43 worker rows', () => {
    expect(fixture.golden.worker_rows).toBe(43)
  })

  it('carries the two flat rates 2.50 (helper) and 3.125 (technician)', () => {
    expect(fixture.golden.flat_rates['2.5000']).toBeGreaterThan(0)
    expect(fixture.golden.flat_rates['3.1250']).toBeGreaterThan(0)
  })

  it('lists the five billed-vs-paid hour pairs from the SALARY sheet', () => {
    const want: Array<[string, string, string]> = [
      ['ايوب محمد احمد ابو شيخه', '214.5', '222.5'],
      ['خالد علي عوض الله عيد', '249.83', '236.5'],
      ['عدي موسى زعل هويمل', '288.66', '258'],
      ['محمود اسحاق فرهود عيد', '200.5', '232.5'],
      ['هشام محمود محمد اسماعيل', '277.08', '251.75'],
    ]
    expect(fixture.golden.billed_vs_paid_hours).toHaveLength(5)
    for (const [person, billed, paid] of want) {
      const row = fixture.golden.billed_vs_paid_hours.find((r) => r.person === person)
      expect(row, person).toBeTruthy()
      expect(row?.billed.value, `${person} billed`).toBe(billed)
      expect(row?.paid.value, `${person} paid`).toBe(paid)
      expect(row?.paid.source).toBe('api/test/corpus/units/05-maint/inputs.json')
    }
  })

  it('flags ايهاب البايض (ref 92806, 8 h → 20 JD, no contract) as billed-without-contract', () => {
    const record = fixture.golden.billed_without_contract
    expect(record.person).toContain('ايهاب')
    expect(record.hours.value).toBe('8')
    expect(record.amount.value).toBe('20')
    expect(record.ref.value).toBe('92806')
    expect(record.in_salary_payroll).toBe(false)
  })

  it('carries the implied OT rates 1.0483 and 1.1290 (AM÷AH, rows 15 and 27 — no pasted cell)', () => {
    const rates = fixture.golden.worker_rate_in_billing.map((r) => r.rate)
    expect(rates).toContain('1.0483')
    expect(rates).toContain('1.1290')
  })
})

describe('K1 — Maint client roster plan (§2.9 / §2.10)', () => {
  const fixture = readJson<MaintPlan>('maint-2026-05-client-plan.json')

  it('declares 39 posts, 24 of them on 12×2', () => {
    expect(fixture.golden.declared_posts).toBe(39)
    expect(fixture.golden.on_12x2).toBe(24)
    expect(fixture.golden.on_6x1).toBe(15)
    expect(fixture.golden.shift_patterns['12*2']).toBe(24)
  })

  it('carries the department, MHD code, shift pattern and printed headcount per post', () => {
    for (const post of fixture.posts) {
      expect(typeof post.department).toBe('string')
      expect(post.mhd_code).toMatch(/^MHD\d+$/)
      expect(['12*2', '6*1']).toContain(post.shift_pattern)
      expect(post.headcount).toBe(1)
    }
    const heads = fixture.declarations.reduce((sum, d) => sum + d.declared_headcount, 0)
    expect(heads).toBe(39)
  })
})

describe('K2 — GAS / Cementra legacy wage-scale recalc', () => {
  const fixture = readJson<GasCementra>('gas-cementra-2026-05-sheet1.json')

  it('has the two sections with their row counts', () => {
    expect(fixture.golden.rows.gas).toBe(17)
    expect(fixture.golden.rows.cementra).toBe(60)
  })

  it('carries the rates 1.000 / 1.048 / 1.129, which equal 248/260/280 ÷ 248 (the salaries themselves are not stored)', () => {
    const scale = Object.fromEntries(fixture.golden.rate_scale.map((r) => [r.rate, r]))
    expect(must(scale['1.000'], 'scale 1.000')).toMatchObject({ present: true, division: '248/248', salary: '248' })
    expect(must(scale['1.048'], 'scale 1.048')).toMatchObject({ present: true, division: '260/248', salary: '260' })
    expect(must(scale['1.129'], 'scale 1.129')).toMatchObject({ present: true, division: '280/248', salary: '280' })
    expect(must(scale['1.048'], 'scale 1.048').where.length).toBeGreaterThan(0)
  })

  it('records that the 248/260/280 salaries are not on Sheet1', () => {
    expect(fixture.golden.salaries_on_sheet1).toBe(false)
    expect(fixture.golden.salary_note).toContain('290')
  })
})

describe('K3 — JPMC / Shadeeh department-rate snapshots', () => {
  const fixture = readJson<Jpmc>('jpmc-2026-07-sheet1.json')

  it('has 27 rows in each of Sheet1 and Sheet1 (2)', () => {
    expect(fixture.golden.rows.sheet1).toBe(27)
    expect(fixture.golden.rows.sheet1_2).toBe(27)
  })

  it('prices each department flat: 1.129 (الشيديه) / 1.169 (صيانة القشاط)', () => {
    const rates = fixture.golden.department_rates
    expect(Object.keys(must(rates['الشيديه'], 'rates الشيديه'))).toEqual(['1.129'])
    expect(Object.keys(must(rates['صيانة القشاط'], 'rates صيانة القشاط'))).toEqual(['1.169'])
  })

  it('flags the AG + AH construction that double-counts overtime', () => {
    const double = fixture.golden.ot_double_count
    expect(double.headers.AG).toBe('مجموع الساعات')
    expect(double.headers.AH).toBe('الاضافي')
    expect(double.AG).toBe('398')
    expect(double.AH).toBe('56.5')
    expect(double.AR).toBe('531.47')
    expect(double.construction).toBe('AR = AL + AM = (AG + AH) × department_rate')
  })

  it('shows the cosmetic 12 h vs 11 h dailies over identical totals', () => {
    const dailies = fixture.golden.dailies
    expect(dailies.sheet1_value).toBe('12')
    expect(dailies.sheet1_2_value).toBe('11')
    expect(dailies.differing_cells).toBeGreaterThan(0)
    expect(dailies.totals_identical).toBe(true)
    expect(dailies.sample.some((c) => c.sheet1 === '12' && c.sheet1_2 === '11')).toBe(true)
  })
})

describe('K6 — paid but not billed («على حساب الشركة»)', () => {
  const fixture = readJson<PaidNotBilled>('paid-not-billed.json')

  it('carries four records of 2 / 7 / 10 / 8 hours, all non-billable', () => {
    expect(fixture.authored).toBe(true)
    expect(fixture.records).toHaveLength(4)
    expect(fixture.records.map((r) => r.hours)).toEqual(['2', '7', '10', '8'])
    for (const record of fixture.records) {
      expect(record.billable).toBe(false)
      expect(['home', 'benefiting']).toContain(record.cost_charged_to)
    }
    expect(fixture.golden.unbilled_cost_row_count).toBe(4)
  })

  it('cites its sources', () => {
    expect(fixture.sources).toContain('docs/requirements.md:603')
    expect(fixture.sources).toContain('docs/requirements.md:256')
  })
})

describe('special period — both billing faces (§2.8)', () => {
  const fixture = readJson<SpecialPeriod>('special-period.json')

  it('uses a 10 h pattern in a ratio-0.75 window', () => {
    expect(fixture.authored).toBe(true)
    expect(fixture.pattern.hours_per_day).toBe('10')
    expect(fixture.special_period.adjust_kind).toBe('ratio')
    expect(fixture.special_period.adjust_value).toBe('0.75')
  })

  it('carries both landed contract settings (bill_original / accept_adjustment)', () => {
    expect(Object.keys(fixture.contract_settings).toSorted()).toEqual([
      'accept_adjustment',
      'bill_original',
    ])
  })

  it('bills 10 (gap 0.0000) on bill_original and 7.5 (gap −2.5) on accept_adjustment', () => {
    const byFace = Object.fromEntries(fixture.expected.map((e) => [e.billing_face, e]))
    expect(must(byFace['bill_original'], 'bill_original').billing_face_hours_per_day).toBe('10')
    expect(must(byFace['bill_original'], 'bill_original').gap_hours_per_record).toBe('0.0000')
    expect(must(byFace['accept_adjustment'], 'accept_adjustment').billing_face_hours_per_day).toBe('7.5')
    expect(must(byFace['accept_adjustment'], 'accept_adjustment').gap_hours_per_record).toBe('-2.5')
  })
})

describe('corrections after issuance (§2.7)', () => {
  const fixture = readJson<Corrections>('corrections.json')

  it('starts from an issued invoice in its work period', () => {
    expect(fixture.authored).toBe(true)
    expect(fixture.invoice.status).toBe('issued')
    expect(fixture.invoice.period).toBe('2026-07')
  })

  it('records a flip re-opening two named days, a rejected day and a فروقات override', () => {
    const byCause = Object.fromEntries(fixture.corrections.map((c) => [c.cause, c]))
    expect(must(byCause['attendance_reopened'], 'attendance_reopened').source_ref.flip_reopens).toEqual([
      '2026-07-10',
      '2026-07-11',
    ])
    expect(must(byCause['day_rejected'], 'day_rejected').source_ref.rejected).toEqual(['2026-07-14'])
    expect(must(byCause['manual'], 'manual').source_ref.override).toBe('فروقات')
    expect(must(byCause['manual'], 'manual').source_ref.line_type).toBe('difference_positive')
  })

  it('gives before/after hours per hour class for every record', () => {
    const records = fixture.corrections.flatMap((c) => c.records)
    expect(records.length).toBeLessThanOrEqual(5)
    for (const record of records) {
      expect(record.before).toHaveProperty('regular')
      expect(record.after).toHaveProperty('overtime_holiday')
      expect(record.period_of_work).toBe('2026-07')
    }
    expect(fixture.golden.difference_override.delta_regular).toBe('2')
  })
})
