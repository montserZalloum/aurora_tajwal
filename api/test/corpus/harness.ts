import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Dec, RULE_KINDS, type AttendanceType, type PayRateKind, type RuleKind } from '@tajwal/contracts'
import { createPayrollOverrideService, createPayrollRunService, owedBy } from '../../src/money/payroll/index.js'
import { createSettlementService } from '../../src/money/disbursement/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { fixtureId } from '../fixtures/p0/index.js'
import { seedPayrollRuleLayer, seedPayrollMonthFixture, seedPayrollSettingsFixture, type PayrollMonthFixture, type PayrollRuleLayer } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'

/**
 * `api/test/corpus/harness.ts` — spec §6.2's load → seed → configure → overrides →
 * run → diff → bucket → report, re-implementing `tools/corpus/fixture_contract.py`'s
 * contract in TypeScript so a fixture that passes Python and fails TypeScript is
 * impossible (the `_smoke` fixture is the proof).
 *
 * THE JSON IS THE INPUT, THE WORKBOOK NEVER IS. The twelve unit fixtures under
 * `units/<unit>/` are produced by `tools/corpus/extract.py`; CI has no openpyxl.
 * Nothing here opens a workbook.
 *
 * MONEY IS NEVER A JS NUMBER. The diff compares with `Dec` from `@tajwal/contracts`
 * (`exact_amount` is NUMERIC(40,20), past `Money`'s 4-dp construction gate); the
 * tolerance is `abs(a − b) ≤ 1e-9 × max(1, |a|, |b|)` computed on Decimals, never a
 * float (INV-5, PRD §8.2).
 *
 * NEVER JOIN ON A NAME AT RUN TIME (INV-8). A fixture row carries a `person_key`
 * which is resolved through `profile.person_map` exactly once, by hand; `loadUnit`
 * refuses a `person_key` the map does not name.
 *
 * TODAY'S RED: `runUnit` calls `createPayrollRunService()` which throws
 * `PayrollRunService is not implemented yet — P5-T05 owes it`; `loadExceptions`
 * calls `createPayrollOverrideService()` (P5-T16); the five `deriveRow*` functions
 * are `owedBy(…, 'P5-T26')`. The engine lands in T05/T13/T16; the harness is T27's.
 */

/* ─────────────────────────────────────────────────────────────── the shapes */

export type MoneyText = string

export type CorpusRosterPattern = {
  pattern_code: string
  source_row?: number
  hours_by_day: Record<string, number>
  rest_days?: number[]
}

export type CorpusEmployee = {
  person_key: string
  source_row?: number
  attendance_type: string
  pay_rate_kind?: string
  pay_rate?: MoneyText
  pay_allowance?: MoneyText
  pattern_code?: string | null
  hours_per_day?: number
  rest_weekdays?: number[]
  worked_days?: number[]
  hours_by_day: Record<string, number>
  public_holidays?: string[]
}

export type CorpusInputs = {
  roster_patterns: CorpusRosterPattern[]
  employees: CorpusEmployee[]
  leave_ledgers?: unknown[]
  advances?: unknown[]
  ss_pots?: unknown[]
  channels?: unknown[]
  cycle?: unknown
}

export type CorpusExpected = { cells: Record<string, string> }

export type CorpusExceptionKind = 'يدوية' | 'محذوفة' | 'خاصة' | 'manual_region'

export type CorpusException = {
  cell: string
  person_key: string
  column: string
  kind: CorpusExceptionKind
  file_value: string | null
  rule_value: string | null
  delta: string | null
  source: 'report' | 'declared_region'
}

export type CorpusExceptions = { exceptions: CorpusException[] }

export type CorpusTemplate = { code: string; parameters: Record<string, unknown> }

export type CorpusProfile = {
  unit: string
  period: string
  legal_entity_code: string
  ot_authorization_gate_from: string
  templates: Record<string, CorpusTemplate>
  /** A column → line_type, or `{line_type: null, reason}` for a column that is not a line (a total, a scratch cell). */
  column_map: Record<string, string | { line_type: null; reason: string }>
  /**
   * A workbook name → the person key; null for a ghost (with the note beside it in the
   * module); an object for a twin («1»-suffixed row: one person, a rate change) or a
   * ghost carrying its note. Reviewed by hand once (spec §6.3 rule 3).
   */
  person_map: Record<
    string,
    string | null | { person_key: string | null; rate_change_effective_from?: string; note?: string }
  >
  accepted_differences: unknown[]
  input_truth_label: string
}

export type CorpusDropped = { cell?: string; row?: number; reason: string; file_value: unknown }

export type CorpusManifest = {
  unit: string
  workbook_sha256: string
  extracted_at: string
  extractor_sha256: string
  script_version?: string
  dropped: CorpusDropped[]
}

export type CorpusUnit = {
  /** The registry slug (`05/maint`) or `_smoke`. */
  ref: string
  /** False when T24/T25 has not extracted the fixture yet. */
  available: boolean
  dir: string
  inputs: CorpusInputs
  expected: CorpusExpected
  exceptions: CorpusExceptions
  profile: CorpusProfile
  manifest: CorpusManifest
}

/* ──────────────────────────────────────────────────────── the TS validator */

export const MONEY_KEYS_EXACT = new Set([
  'amount',
  'rate',
  'salary',
  'pot',
  'net',
  'gross',
  'allowance',
  'advance',
  'deduction',
  'personal_daily_rate',
  'net_payable',
  'exact',
])
export const MONEY_KEY_SUFFIXES = ['_amount', '_rate', '_salary', '_allowance', '_pot', '_deduction', '_advance']
const MONEY_RE = /^-?\d+(\.\d+)?$/

export function isMoneyKey(key: string): boolean {
  const k = key.toLowerCase()
  return MONEY_KEYS_EXACT.has(k) || k.startsWith('ss_') || MONEY_KEY_SUFFIXES.some((s) => k.endsWith(s))
}

export class FixtureContractError extends Error {
  readonly errors: string[]
  constructor(errors: string[]) {
    super(`fixture contract FAILED (${errors.length}):\n  ${errors.join('\n  ')}`)
    this.name = 'FixtureContractError'
    this.errors = errors
  }
}

const PROFILE_KEYS = [
  'unit',
  'period',
  'legal_entity_code',
  'ot_authorization_gate_from',
  'templates',
  'column_map',
  'person_map',
  'accepted_differences',
  'input_truth_label',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkMoney(node: unknown, path: string, errors: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((value, index) => checkMoney(value, `${path}[${index}]`, errors))
    return
  }
  if (!isRecord(node)) return
  for (const [key, value] of Object.entries(node)) {
    const child = path ? `${path}.${key}` : key
    if (isMoneyKey(key) && typeof value !== 'boolean') {
      if (typeof value === 'number') {
        errors.push(
          `${child}: money must be a decimal STRING, got number ${String(value)} — a float creeps in through Python (README §9)`,
        )
      } else if (typeof value === 'string' && !MONEY_RE.test(value)) {
        errors.push(`${child}: ${JSON.stringify(value)} is not an exact decimal string`)
      } else if (typeof value !== 'string' && !isRecord(value) && !Array.isArray(value) && value !== null) {
        errors.push(`${child}: money must be a decimal STRING, got ${typeof value}`)
      }
    }
    checkMoney(value, child, errors)
  }
}

function checkGrids(node: unknown, path: string, errors: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((value, index) => checkGrids(value, `${path}[${index}]`, errors))
    return
  }
  if (!isRecord(node)) return
  for (const [key, value] of Object.entries(node)) {
    const child = path ? `${path}.${key}` : key
    if (key === 'hours_by_day' && isRecord(value)) {
      for (const [day, seconds] of Object.entries(value)) {
        if (typeof seconds !== 'number' || !Number.isInteger(seconds)) {
          errors.push(`${child}.${day}: grid hours must be integer seconds, got ${typeof seconds} ${String(seconds)}`)
        }
      }
    } else {
      checkGrids(value, child, errors)
    }
  }
}

function collectPersonKeys(node: unknown, path: string, out: Array<{ path: string; personKey: string }>): void {
  if (Array.isArray(node)) {
    node.forEach((value, index) => collectPersonKeys(value, `${path}[${index}]`, out))
    return
  }
  if (!isRecord(node)) return
  if (typeof node.person_key === 'string') out.push({ path, personKey: node.person_key })
  for (const [key, value] of Object.entries(node)) {
    if (key === 'person_key') continue
    collectPersonKeys(value, path ? `${path}.${key}` : key, out)
  }
}

/** Mirror of `fixture_contract.validate()`; throws `FixtureContractError` on any failure. */
export function validateUnit(unit: CorpusUnit): void {
  const errors: string[] = []
  const profile = unit.profile

  for (const key of PROFILE_KEYS) {
    if (!(key in profile)) errors.push(`profile.${key}: required by spec §6.5 and missing`)
  }
  if (!profile.templates || Object.keys(profile.templates).length === 0) {
    errors.push('profile.templates: must be a non-empty object')
  }
  if (!profile.column_map || Object.keys(profile.column_map).length === 0) {
    errors.push('profile.column_map: must be a non-empty object')
  }
  if (!profile.person_map || Object.keys(profile.person_map).length === 0) {
    errors.push('profile.person_map: must be a non-empty object')
  }
  if (!Array.isArray(profile.accepted_differences)) {
    errors.push('profile.accepted_differences: must be a list')
  }
  if (!profile.legal_entity_code.startsWith('CORPUS-')) {
    errors.push("profile.legal_entity_code: must be 'CORPUS-<unit>' (spec §6.4)")
  }
  if (profile.ot_authorization_gate_from !== '2026-08-01') {
    errors.push(
      "profile.ot_authorization_gate_from: must be '2026-08-01' — the corpus months run with the authorisation gate OFF (PD-13, PD-353)",
    )
  }

  checkMoney(unit.inputs, 'inputs', errors)
  checkMoney(unit.exceptions, 'exceptions', errors)
  checkGrids(unit.inputs, 'inputs', errors)

  const personKeys: Array<{ path: string; personKey: string }> = []
  collectPersonKeys(unit.inputs, 'inputs', personKeys)
  for (const { path, personKey } of personKeys) {
    if (!(personKey in profile.person_map)) {
      errors.push(
        `${path}.person_key: ${JSON.stringify(personKey)} is not in profile.person_map — an unmapped name is a failure (INV-8; map it by hand, null for a ghost with a note)`,
      )
    }
  }

  const cells = unit.expected.cells
  if (!isRecord(cells) || Object.keys(cells).length === 0) {
    errors.push('expected.cells: must be a non-empty object')
  } else {
    for (const [cellKey, value] of Object.entries(cells)) {
      if (!cellKey.includes(':')) {
        errors.push(`expected.cells.${cellKey}: key must be '{person_key}:{column}'`)
        continue
      }
      const split = cellKey.lastIndexOf(':')
      const personKey = cellKey.slice(0, split)
      const column = cellKey.slice(split + 1)
      if (!(personKey in profile.person_map)) {
        errors.push(`expected.cells.${cellKey}: person ${JSON.stringify(personKey)} is not in profile.person_map`)
      }
      if (!(column in profile.column_map)) {
        errors.push(`expected.cells.${cellKey}: column ${JSON.stringify(column)} is not in profile.column_map`)
      }
      if (typeof value !== 'string') errors.push(`expected.cells.${cellKey}: value must be a text string`)
    }
  }

  if (!Array.isArray(unit.exceptions.exceptions)) {
    errors.push('exceptions.exceptions: must be a list (possibly empty)')
  } else {
    unit.exceptions.exceptions.forEach((entry, index) => {
      const path = `exceptions.exceptions[${index}]`
      const record = entry as unknown as Record<string, unknown>
      for (const required of ['cell', 'person_key', 'column', 'kind', 'file_value', 'source']) {
        if (!(required in record)) errors.push(`${path}.${required}: required (spec §6.3 bucket (a))`)
      }
      if (!['يدوية', 'محذوفة', 'خاصة', 'manual_region'].includes(String(record.kind))) {
        errors.push(`${path}.kind: ${JSON.stringify(record.kind)} is not a documented exception kind`)
      }
      if (!['report', 'declared_region'].includes(String(record.source))) {
        errors.push(`${path}.source: ${JSON.stringify(record.source)} must be report or declared_region`)
      }
      if (typeof record.person_key === 'string' && !(record.person_key in profile.person_map)) {
        errors.push(`${path}.person_key: ${JSON.stringify(record.person_key)} is not in profile.person_map`)
      }
      if (record.file_value !== null && record.file_value !== undefined && typeof record.file_value !== 'string') {
        errors.push(`${path}.file_value: must be text (or null)`)
      }
      for (const nullable of ['rule_value', 'delta']) {
        const value = record[nullable]
        if (value !== null && value !== undefined && typeof value !== 'string') {
          errors.push(`${path}.${nullable}: must be text (or null)`)
        }
      }
    })
  }

  unit.manifest.dropped.forEach((entry, index) => {
    const path = `manifest.dropped[${index}]`
    if (!entry.cell && entry.row === undefined) errors.push(`${path}: needs a \`cell\` or a \`row\``)
    if (typeof entry.reason !== 'string' || entry.reason.length === 0) {
      errors.push(`${path}.reason: every dropped cell carries its reason`)
    }
    if (!('file_value' in entry)) errors.push(`${path}.file_value: required`)
  })

  if (errors.length > 0) throw new FixtureContractError(errors)
}

/* ───────────────────────────────────────────────────────────── the loader */

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T
}

function placeholder(ref: string, dir: string): CorpusUnit {
  return {
    ref,
    dir,
    available: false,
    inputs: { roster_patterns: [], employees: [], leave_ledgers: [], advances: [], ss_pots: [], channels: [], cycle: null },
    expected: { cells: {} },
    exceptions: { exceptions: [] },
    profile: {
      unit: ref,
      period: '',
      legal_entity_code: `CORPUS-${ref}`,
      ot_authorization_gate_from: '2026-08-01',
      templates: {},
      column_map: {},
      person_map: {},
      accepted_differences: [],
      input_truth_label: '',
    },
    manifest: { unit: ref, workbook_sha256: '', extracted_at: '', extractor_sha256: '', dropped: [] },
  }
}

/** `_smoke` or a `05/maint`-shaped registry slug. */
export function unitDir(ref: string): string {
  const name = ref === '_smoke' ? '_smoke' : ref.replace('/', '-')
  return fileURLToPath(new URL(`./units/${name}/`, import.meta.url))
}

/**
 * Load and validate one unit by slug. A unit whose fixture T24/T25 has not extracted
 * yet comes back with `available: false` and empty collections — never a throw, so
 * `deriveRow7Coverage(loadUnit('05/shutdown'))` can still reach T26's owedBy.
 */
export function loadUnit(ref: string): CorpusUnit {
  return loadUnitDir(unitDir(ref), ref)
}

/** Load and validate a fixture directory directly (the negative-control entry point). */
export function loadUnitDir(dir: string, ref = basename(dir)): CorpusUnit {
  if (!existsSync(dir)) return placeholder(ref, dir)
  const unit: CorpusUnit = {
    ref,
    dir,
    available: true,
    inputs: readJson<CorpusInputs>(join(dir, 'inputs.json')),
    expected: readJson<CorpusExpected>(join(dir, 'expected.json')),
    exceptions: readJson<CorpusExceptions>(join(dir, 'exceptions.json')),
    profile: readJson<CorpusProfile>(join(dir, 'profile.json')),
    manifest: readJson<CorpusManifest>(join(dir, 'manifest.json')),
  }
  validateUnit(unit)
  return unit
}

/** Every extracted unit directory under `api/test/corpus/units/`. */
export function listUnitDirs(): string[] {
  const root = fileURLToPath(new URL('./units/', import.meta.url))
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name))
    .toSorted()
}

/* ─────────────────────────────────────────────────────────────── the seed */

export const CORPUS_MANUAL_CELL_REASON = 'corpus_manual_cell'

export type CorpusEntity = {
  id: string
  code: string
  created: boolean
  cleanup(): Promise<void>
}

/**
 * A `CORPUS-<unit>` legal entity, the `seedSecondLegalEntity` pattern (`support/app.ts`)
 * applied to the corpus: the gate is set OFF for the corpus months through
 * `seedPayrollSettingsFixture` (`ot_authorization_gate_from = 2026-08-01`; third meeting
 * §5.1, PD-353). `legal_entity` survives `truncateAll()`, so `cleanup()` is explicit.
 */
export async function seedCorpusEntity(unit: CorpusUnit): Promise<CorpusEntity> {
  const code = unit.profile.legal_entity_code
  const id = fixtureId(`CORPUS${unit.ref}`)
  const { rowCount } = await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
     VALUES ($1, $2, $2, $2, false)
     ON CONFLICT (code) DO NOTHING`,
    [id, code],
  )
  const { rows } = await ownerPool().query<{ id: string; code: string }>(
    'SELECT id, code FROM legal_entity WHERE code = $1',
    [code],
  )
  const row = rows[0]
  if (!row) throw new Error(`seedCorpusEntity: insert-then-read-back found no row for ${code}`)

  await seedPayrollSettingsFixture({ legalEntityId: row.id, otAuthorizationGateFrom: '2026-08-01' })

  return {
    id: row.id,
    code: row.code,
    created: rowCount === 1,
    async cleanup(): Promise<void> {
      const pool = ownerPool()
      await pool.query('DELETE FROM payroll_setting WHERE legal_entity_id = $1', [row.id])
      await pool.query('DELETE FROM legal_entity WHERE id = $1', [row.id])
    },
  }
}

/* ───────────────────────────────────────────────────────────── the inputs */

export type LoadedInputs = { entity: CorpusEntity; months: Record<string, PayrollMonthFixture> }

/**
 * Persons, contracts, patterns, holidays and attendance through the p5/p1/p2/p3
 * fixtures and the REAL phase-4 classification runner (spec §6.4 «re-run over the
 * fixture grids»). Leave, advances and SS pots go through their p5 helpers and the
 * shutdown cycle through `seedPayCycleFixture` — T24/T25's extraction feeds those.
 */
export async function loadInputs(unit: CorpusUnit, entity: CorpusEntity): Promise<LoadedInputs> {
  // The classification runner needs an active system set before `classify` (month.ts);
  // `configureProfile` then supersedes it with the site's parameters.
  await seedPayrollRuleLayer()
  const months: Record<string, PayrollMonthFixture> = {}
  for (const employee of unit.inputs.employees) {
    const month = await seedPayrollMonthFixture({
      period: unit.profile.period,
      attendanceType: employee.attendance_type as AttendanceType,
      payRateKind: (employee.pay_rate_kind ?? 'monthly') as PayRateKind,
      payRate: employee.pay_rate ?? '0.0000',
      nameAr: employee.person_key,
      hoursPerDay: employee.hours_per_day ?? 8,
      restWeekdays: employee.rest_weekdays ?? [5],
      ...(employee.worked_days && employee.worked_days.length > 0 ? { workedDays: employee.worked_days } : {}),
      ...(employee.public_holidays && employee.public_holidays.length > 0
        ? { publicHolidays: employee.public_holidays }
        : {}),
    })
    months[employee.person_key] = month
  }
  return { entity, months }
}

/* ─────────────────────────────────────────────────────────── the profile */

/**
 * One activated rule set for the entity, from `profile.templates` — "match that site's
 * observed parameters" (spec §6.4/§6.5), except where a PRD invariant forbids it (row 10).
 */
export async function configureProfile(unit: CorpusUnit, _entity: CorpusEntity): Promise<PayrollRuleLayer> {
  const parameters: Partial<Record<RuleKind, Record<string, unknown>>> = {}
  for (const [kind, template] of Object.entries(unit.profile.templates)) {
    if ((RULE_KINDS as readonly string[]).includes(kind)) {
      parameters[kind as RuleKind] = { ...template.parameters }
    }
  }
  return seedPayrollRuleLayer({ parameters, effectiveFrom: '2026-01-01' })
}

/* ──────────────────────────────────────────────────────── the exceptions */

export type LoadedException = { exception: CorpusException; overrideId: string | null }

/**
 * Each `exceptions.json` row → an override proposed/approved/applied through
 * `createPayrollOverrideService()` with reason `corpus_manual_cell`, actor `harness`
 * (spec §6.4 step 3; third meeting §5.2). RED at P5-T16 today.
 */
export async function loadExceptions(unit: CorpusUnit, _entity: CorpusEntity): Promise<LoadedException[]> {
  const service = createPayrollOverrideService()
  const loaded: LoadedException[] = []
  for (const exception of unit.exceptions.exceptions) {
    const proposed = await service.propose(
      {
        subject: { person_key: exception.person_key, column: exception.column, cell: exception.cell },
        applied_value: exception.file_value ?? '0.00',
        reason_code_id: CORPUS_MANUAL_CELL_REASON,
        note: `corpus exception ${exception.cell} (${exception.kind})`,
      },
      HARNESS_CTX,
    )
    await service.approve(proposed.id, HARNESS_CTX)
    await service.apply(proposed.id, HARNESS_CTX)
    loaded.push({ exception, overrideId: proposed.id })
  }
  return loaded
}

/* ─────────────────────────────────────────────────────────────── the run */

export const HARNESS_CTX: WriteContext = {
  actorId: 'harness',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'corpus-harness',
}

export type CorpusRunLine = { person_key: string; column_code: string; exact_amount: string }
export type CorpusRun = { runId: string; period: string; lines: CorpusRunLine[] }

/**
 * The payment version for the unit's period, then assemble/settle each person.
 *
 * RED TODAY: `createPayrollRunService()` throws
 * `PayrollRunService is not implemented yet — P5-T05 owes it`.
 */
export async function runUnit(unit: CorpusUnit, context: LoadedInputs): Promise<CorpusRun> {
  const runService = createPayrollRunService()
  const settlementService = createSettlementService()
  const started = await runService.start(
    { accounting_period_id: `corpus-period-${unit.ref.replaceAll('/', '-')}`, version_kind: 'payment' },
    HARNESS_CTX,
  )
  for (const month of Object.values(context.months)) {
    const assembled = await settlementService.assemble(
      { period: unit.profile.period, person_id: month.person.id },
      HARNESS_CTX,
    )
    await settlementService.settle(assembled.settlement.id, HARNESS_CTX)
  }
  return { runId: started.run_id, period: unit.profile.period, lines: [] }
}

/* ────────────────────────────────────────────────────────────── the diff */

export type DiffBucket = 'a' | 'b' | 'c' | 'd'

export type CellDifference = {
  person_key: string
  column_code: string
  line_type: string
  file: string
  system: string
  delta: string
  bucket: DiffBucket
  matched_row?: number
}

export type DiffResult = { unit: string; run_id: string; differences: CellDifference[] }

export type ExpectedDelta = {
  row: number
  unit: string
  measured_on: string
  line_types: string[]
  expected: {
    kind: 'asserted' | 'computed_from_fixture'
    hours?: string
    amount?: string | null
    per_row_formula?: string
    derive?: string
    note: string
  }
  status: string
}

const EXPECTED_DELTAS = JSON.parse(
  readFileSync(fileURLToPath(new URL('./expected-deltas.json', import.meta.url)), 'utf8'),
) as ExpectedDelta[]

/**
 * Every difference lands in exactly one bucket (spec §6.4): (a) an exception the system
 * reproduced as a flagged override; (b) one of the ten expected deltas; (c) a documented
 * accepted difference; (d) a defect.
 */
function bucketFor(
  unit: CorpusUnit,
  personKey: string,
  columnCode: string,
  lineType: string,
): { bucket: DiffBucket; matched_row?: number } {
  const exception = unit.exceptions.exceptions.find(
    (entry) => entry.person_key === personKey && entry.column === columnCode,
  )
  if (exception) return { bucket: 'a' }

  const delta = EXPECTED_DELTAS.find(
    (row) => row.unit === unit.ref && row.line_types.some((type) => type === lineType),
  )
  if (delta) return { bucket: 'b', matched_row: delta.row }

  const accepted = unit.profile.accepted_differences.some((entry) => {
    if (!isRecord(entry)) return false
    return entry.person_key === personKey && entry.column === columnCode
  })
  if (accepted) return { bucket: 'c' }

  return { bucket: 'd' }
}

/**
 * Per person, per mapped column: `system = payslip_line.exact_amount` for intermediate
 * cells and `settlement.net_payable` for the bank-net column; tolerance
 * `abs(a − b) ≤ 1e-9 × max(1, |a|, |b|)` computed with `Dec` — NEVER a JS float (INV-5).
 */
/** The line_type a column maps to; a column that is not a line (`{line_type: null}`) or an unmapped one is `'unknown'`. */
export function lineTypeOfColumn(unit: CorpusUnit, columnCode: string): string {
  const mapped = unit.profile.column_map[columnCode]
  if (typeof mapped === 'string') return mapped
  return 'unknown'
}

/** The person key a workbook name maps to (string), or null for a ghost; a twin object yields its key. */
export function personKeyOf(unit: CorpusUnit, name: string): string | null {
  const mapped = unit.profile.person_map[name]
  if (mapped === undefined || mapped === null) return null
  if (typeof mapped === 'string') return mapped
  return mapped.person_key
}

export function diffUnit(unit: CorpusUnit, run: CorpusRun): DiffResult {
  const differences: CellDifference[] = []
  for (const line of run.lines) {
    const fileText = unit.expected.cells[`${line.person_key}:${line.column_code}`]
    if (fileText === undefined) continue
    const system = new Dec(line.exact_amount)
    const file = new Dec(fileText)
    const delta = system.sub(file)
    const threshold = Dec.max('1', system.abs(), file.abs()).mul('1e-9')
    if (delta.abs().lte(threshold)) continue
    const lineType = lineTypeOfColumn(unit, line.column_code)
    const { bucket, matched_row } = bucketFor(unit, line.person_key, line.column_code, lineType)
    differences.push({
      person_key: line.person_key,
      column_code: line.column_code,
      line_type: lineType,
      file: fileText,
      system: line.exact_amount,
      delta: delta.toString(),
      bucket,
      ...(matched_row === undefined ? {} : { matched_row }),
    })
  }
  return { unit: unit.ref, run_id: run.runId, differences }
}

export function bucketCounts(diff: DiffResult): Record<DiffBucket, number> {
  const counts: Record<DiffBucket, number> = { a: 0, b: 0, c: 0, d: 0 }
  for (const difference of diff.differences) counts[difference.bucket] += 1
  return counts
}

/* ──────────────────────────────────────────────────────────── the report */

/** The Markdown reconciliation report (spec §6.4's «report» line), written to `out/`. */
export function reportUnit(unit: CorpusUnit, diff: DiffResult): string {
  const counts = bucketCounts(diff)
  const outDir = fileURLToPath(new URL('./out/', import.meta.url))
  mkdirSync(outDir, { recursive: true })
  const lines: string[] = []
  lines.push(`# Corpus reconciliation — ${unit.ref}`)
  lines.push('')
  lines.push(`Run: \`${diff.run_id}\` · report rows: ${diff.differences.length} (INV-9)`)
  lines.push(`Input truth: ${unit.profile.input_truth_label}`)
  lines.push('')
  lines.push('## Bucket counts')
  lines.push('')
  lines.push(`- (a) documented overrides: ${counts.a}`)
  lines.push(`- (b) expected deltas: ${counts.b}`)
  lines.push(`- (c) accepted differences: ${counts.c}`)
  lines.push(`- (d) defects: ${counts.d}`)
  lines.push('')
  const defects = diff.differences.filter((difference) => difference.bucket === 'd')
  lines.push('## (d) defects')
  lines.push('')
  if (defects.length === 0) {
    lines.push('none — bucket (d) is empty')
  } else {
    for (const defect of defects) {
      lines.push(
        `- ${defect.person_key} ${defect.column_code} (${defect.line_type}): file ${defect.file}, system ${defect.system}, delta ${defect.delta}`,
      )
    }
  }
  lines.push('')
  const overrides = diff.differences.filter((difference) => difference.bucket === 'a')
  lines.push('## (a) overrides by class')
  lines.push('')
  if (overrides.length === 0) lines.push('none')
  else for (const item of overrides) lines.push(`- ${item.person_key} ${item.column_code}: ${item.delta}`)
  lines.push('')
  const expectedRows = diff.differences.filter((difference) => difference.bucket === 'b')
  lines.push('## (b) figures derived')
  lines.push('')
  if (expectedRows.length === 0) lines.push('none')
  else for (const item of expectedRows) lines.push(`- row ${item.matched_row}: ${item.person_key} ${item.column_code} → ${item.delta}`)
  lines.push('')
  const accepted = diff.differences.filter((difference) => difference.bucket === 'c')
  lines.push('## (c) accepted differences')
  lines.push('')
  if (accepted.length === 0) lines.push('none')
  else for (const item of accepted) lines.push(`- ${item.person_key} ${item.column_code}: ${item.delta}`)

  const target = join(outDir, `${unit.ref.replaceAll('/', '-')}-${diff.run_id}.md`)
  writeFileSync(target, `${lines.join('\n')}\n`, 'utf8')
  return target
}

/* ──────────────────────────────────────────────────── the derived deltas */

/** What a `deriveRow*` function returns once T26 computes it from the fixture. */
export type DerivedDelta = {
  hours?: string
  amount: string | null
  note: string
}

/** Row 2 — Golden May: Friday 29 inside Eid paid twice. RED at P5-T26. */
export function deriveRow2Golden(_unit: CorpusUnit): DerivedDelta {
  return owedBy('deriveRow2Golden', 'P5-T26')
}

/** Row 5 — Tadamon: annual leave computed then dropped from gross. RED at P5-T26. */
export function deriveRow5Tadamon(_unit: CorpusUnit): DerivedDelta {
  return owedBy('deriveRow5Tadamon', 'P5-T26')
}

/** Row 6 — Phosphate: leave denominator ÷240 vs ÷(8 × month days). RED at P5-T26. */
export function deriveRow6Phosphate(_unit: CorpusUnit): DerivedDelta {
  return owedBy('deriveRow6Phosphate', 'P5-T26')
}

/** Row 7 — Shutdown SS coverage per §2.9 across April and May. RED at P5-T26. */
export function deriveRow7Coverage(_unit: CorpusUnit): DerivedDelta {
  return owedBy('deriveRow7Coverage', 'P5-T26')
}

/** Row 10 — GAS premium denominator (INV-16). RED at P5-T26. */
export function deriveRow10Gas(_unit: CorpusUnit): DerivedDelta {
  return owedBy('deriveRow10Gas', 'P5-T26')
}

/** The name → derive-function table `expected-deltas-derived.spec.ts` checks. */
export const DERIVE_FUNCTIONS = {
  deriveRow2Golden,
  deriveRow5Tadamon,
  deriveRow6Phosphate,
  deriveRow7Coverage,
  deriveRow10Gas,
} as const
