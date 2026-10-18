import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Dec,
  PAYSLIP_LINE_TYPES,
  SCOPE_LEVELS,
  type AttendanceType,
  type DisbursementChannel,
  type ParticipationRouting,
  type PayRateKind,
  type RuleKind,
} from '@tajwal/contracts'
import { createPayrollOverrideService, createPayrollRunService } from '../../src/money/payroll/index.js'
import { createClassificationRunner } from '../../src/operations/classification/index.js'
import { createSettlementService } from '../../src/money/disbursement/index.js'
import { DEDUCTION_LINE_TYPES } from '../../src/money/payroll/slip-totals.js'
import { payModelTemplateId, templateId } from '../../db/seed/templates.js'
import * as derivations from './derivations.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { seedReasonCode, type RuleSpec } from '../fixtures/p0/index.js'
import { seedDisbursementFixture } from '../fixtures/p1/index.js'
import {
  resetPayrollSettingsFixture,
  seedAdvanceFixture,
  seedContractAllowanceFixture,
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayCycleFixture,
  seedPayrollRuleLayer,
  seedPayrollMonthFixture,
  seedPayrollSettingsFixture,
  type PayrollMonthFixture,
  type PayrollRuleLayer,
} from '../fixtures/p5/index.js'
import { loadPayrollReasonCodes } from '../../db/seed/p5/reason-codes.js'
import { ownerPool } from '../setup.js'
import { legalCoverHoursFor } from './cover-hours.js'
import { columnLineTypes, columnMeasure, corpusProfileFor, leaveColumnKindOf } from './profiles.js'
import { completeDepartmentDaysFixture } from '../fixtures/approval/complete-sheets.js'
import { seedLegacyCompletedApproval } from '../fixtures/approval/legacy-approved.js'

type DecValue = InstanceType<typeof Dec>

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
  /** The pattern's PH block, as the extraction writes it: day numbers or ISO dates. */
  public_holidays?: Array<number | string>
}

export type CorpusEmployee = {
  person_key: string
  source_row?: number
  attendance_type: string
  pay_rate_kind?: string
  pay_rate?: MoneyText
  pay_allowance?: MoneyText
  /** Ruling 2 (T27-C4): the file's flat PERSONAL allowance (`BB`) — never prorated. */
  pay_allowance_personal?: MoneyText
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
  /**
   * PD-430 ruling 3: the extractor knows the sign of a فروقات cell (or the catalogue type
   * of a hand-typed GROSS). When present it wins over `column_map` for the override's line
   * type, so a cell on a `{line_type: null}` column can be reproduced.
   */
  line_type?: string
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
      // PD-430 ruling 3: the extractor may name the override's line type explicitly.
      if (
        record.line_type !== undefined &&
        record.line_type !== null &&
        !(PAYSLIP_LINE_TYPES as readonly string[]).includes(String(record.line_type))
      ) {
        errors.push(
          `${path}.line_type: ${JSON.stringify(record.line_type)} is not a documented payslip line type`,
        )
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

/**
 * PD-403 ruling 2: `gross`, `net` and `net_payable` are SLIP/SETTLEMENT TOTALS, not
 * `payslip_line.line_type`s. They are collected from `payslip`/`settlement` and can
 * never be the subject of a line override.
 */
export const SLIP_TOTAL_LINE_TYPES = new Set(['gross', 'net', 'net_payable'])

export type CorpusEntity = {
  id: string
  code: string
  created: boolean
  cleanup(): Promise<void>
}

/**
 * PD-401 item 1: a unit runs in the DEFAULT legal entity. `CORPUS-<unit>` is a LABEL
 * (spec §6.4), not a row — the twelve units are isolated from one another by PD-147's
 * per-test truncation, not by twelve entities. `seedCorpusEntity` therefore sets
 * `ot_authorization_gate_from = 2026-08-01` (the gate OFF for May/July; third meeting
 * §5.1, PD-353) on the default «الشركة» entity and returns it. `legal_entity` survives
 * `truncateAll()`, so `cleanup()` restores the setting explicitly.
 */
export async function seedCorpusEntity(unit: CorpusUnit): Promise<CorpusEntity> {
  await seedPayrollSettingsFixture({ otAuthorizationGateFrom: '2026-08-01' })
  const { rows } = await ownerPool().query<{ id: string; code: string }>(
    'SELECT id, code FROM legal_entity WHERE id = default_legal_entity_id()',
  )
  const row = rows[0]
  if (!row) throw new Error('seedCorpusEntity: default_legal_entity_id() resolved no row')

  return {
    id: row.id,
    code: unit.profile.legal_entity_code,
    created: false,
    async cleanup(): Promise<void> {
      await resetPayrollSettingsFixture()
    },
  }
}

/* ───────────────────────────────────────────────────────────── the inputs */

export type LoadedInputs = {
  entity: CorpusEntity
  /** One run prices ONE department-month (PD-391); every employee shares this department. */
  departmentId: string
  /** `yyyy-MM` for a month unit; the cycle's start month for 05/shutdown. */
  period: string
  /** Set for a cycle unit (05/shutdown): the run is named by `pay_cycle_id`. */
  cycleId: string | null
  months: Record<string, PayrollMonthFixture>
  /** `leave_ledgers[]` — recorded on the context, NEVER seeded as requests in this task (PD-401 item 3). */
  leaveLedgers: unknown[]
  /** File channel names the map did not know, mapped to `cash` and recorded here (PD-401 item 3). */
  unknownChannels: string[]
  /** Per-person seeding failures, reported — a person that could not be seeded is a note, not a throw. */
  seedNotes: string[]
}

/** The four `pay_rate_kind`s the file carries as an ISO `day → seconds` grid. */
type SeedPot = { person_key: string; enrolled?: boolean; pot?: string | null }

const CHANNEL_MAP: Record<string, DisbursementChannel> = {
  نقدي: 'cash',
  cash: 'cash',
  علاونة: 'bank',
  bank: 'bank',
  'على راتبه': 'bank',
  transferred_على_راتبه: 'bank',
  موقف: 'cash',
  exchange_house: 'exchange_house',
  wallet: 'wallet',
  cheque: 'cheque',
}

function mapChannel(raw: string): DisbursementChannel {
  return CHANNEL_MAP[raw] ?? 'cash'
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * PD-436 / PD-39: the calendar day AFTER an ISO date. `effective_to` is the first day NOT
 * live, so a cycle half's inclusive last day becomes `to + 1`. Dates are UTC, never local.
 */
function nextCalendarDay(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function isPositiveMoney(value: string): boolean {
  const dec = new Dec(value)
  return !dec.isNegative() && !dec.isZero()
}

/** A file advance's person key: a string, or the inner `person_key` of an employee object. */
function advancePersonKey(raw: unknown): string | null {
  if (typeof raw === 'string') return raw
  if (raw !== null && typeof raw === 'object') {
    const inner = (raw as Record<string, unknown>)['person_key']
    if (typeof inner === 'string') return inner
  }
  return null
}

/** The month a profile's `period` names: `2026-05` OR a cycle window `2026-04-13..2026-05-17` → `2026-04`. */
function periodMonthOf(period: string): string {
  const match = /^(\d{4}-\d{2})/.exec(period)
  if (!match) throw new Error(`loadInputs: cannot read a year-month from profile.period ${period}`)
  return match[1]!
}

/** One contiguous request range placed from a leave ledger. */
type LeavePlacement = { from: string; to: string; days: number; placedHours: number }

/**
 * PD-408 ruling 2: where one ledger's hours land. When the ledger carries its own
 * `hours_by_day`, those days are used in calendar order, split into runs around gaps and
 * positively attended dates.
 * Otherwise the request starts at the first pattern WORK day without positive attendance and
 * consumes the pattern's hours in calendar order. Date-less totals are split at attended dates
 * for every leave kind, because a monthly total provides no allocation that would justify
 * inventing same-day leave and attendance. Dated requests also split around attended dates,
 * skipping only those dates. A pattern with too few eligible days places what it can and notes
 * the remainder.
 */
function leavePlacement(
  ledger: Record<string, unknown>,
  employee: CorpusEmployee | undefined,
  pattern: CorpusRosterPattern | undefined,
  period: string,
  coverHours: number,
): LeavePlacement[] {
  const hours = Number(ledger['hours'] ?? 0)
  const ledgerGrid = ledger['hours_by_day'] as Record<string, number> | undefined
  if (ledgerGrid && Object.keys(ledgerGrid).length > 0) {
    const ledgerDays = Object.keys(ledgerGrid)
      .map(Number)
      .toSorted((a, b) => a - b)
    const grid = employee?.hours_by_day ?? {}
    const placements: LeavePlacement[] = []
    let current: LeavePlacement | null = null
    let currentLastDay = 0
    const flush = () => {
      if (current !== null) placements.push(current)
      current = null
      currentLastDay = 0
    }
    for (const day of ledgerDays) {
      const attended = Number(grid[String(day)] ?? 0) > 0
      if (attended || (current !== null && day !== currentLastDay + 1)) flush()
      if (attended) continue
      const dayHours = Number(ledgerGrid[String(day)] ?? 0) / 3600
      if (current === null) {
        current = { from: `${period}-${pad2(day)}`, to: `${period}-${pad2(day)}`, days: 0, placedHours: 0 }
      }
      current.to = `${period}-${pad2(day)}`
      current.days += 1
      current.placedHours += dayHours
      currentLastDay = day
    }
    flush()
    return placements
  }
  const patternHours = pattern?.hours_by_day ?? {}
  const workDays = Object.keys(patternHours)
    .map(Number)
    .toSorted((a, b) => a - b)
  const grid = employee?.hours_by_day ?? {}
  const firstEmpty = workDays.find((day) => {
    const hasAttendedHours = Number(grid[String(day)] ?? 0) > 0
    return !hasAttendedHours && (patternHours[String(day)] ?? 0) > 0
  })
  if (firstEmpty === undefined || coverHours <= 0) return []
  // The engine's leave calculator counts the ROSTER seconds of every pattern work day in
  // the request range. Since PD-432 the seeded pattern carries the fixture's own per-day
  // hours (a 6 h transition day stays 6 h), so the ledger is consumed at the PATTERN's
  // hours per eligible day — `coverHours` only where the pattern names no length.
  let remaining = hours
  const attendedDates = Object.keys(grid)
    .map(Number)
    .filter((day) => Number(grid[String(day)] ?? 0) > 0)
  const placements: LeavePlacement[] = []
  let current: LeavePlacement | null = null
  let currentLastDay = 0
  const flush = () => {
    if (current !== null) placements.push(current)
    current = null
    currentLastDay = 0
  }

  for (const day of workDays) {
    if (day < firstEmpty) continue
    const dayHours = (patternHours[String(day)] ?? 0) / 3600
    if (dayHours <= 0) continue
    if (Number(grid[String(day)] ?? 0) > 0) {
      flush()
      continue
    }
    if (current !== null && attendedDates.some((attendedDay) => attendedDay > currentLastDay && attendedDay < day)) {
      flush()
    }
    if (current === null) {
      current = { from: `${period}-${pad2(day)}`, to: `${period}-${pad2(day)}`, days: 0, placedHours: 0 }
    }
    current.to = `${period}-${pad2(day)}`
    current.days += 1
    current.placedHours += dayHours
    currentLastDay = day
    remaining -= dayHours
    if (remaining <= 1e-9) {
      flush()
      break
    }
  }
  flush()
  return placements
}

/**
 * PD-432: whether the pattern's Σ `hours_by_day` (its work days) differs from the
 * seeded cover's Σ — `coverHours` charged uniformly across the same work days by
 * `seedRosterCoverFixture`. A superset of the old "has transition days" check
 * (distinct positive values > 1): it also catches a UNIFORM pattern whose per-day
 * hours are not a legal 8/12/16 cover length (tadamon's 10 h days snapped up to a
 * 12 h cover — BB's المطلوب would read 21 × 12 = 252 h against the file's 210 h).
 */
function patternHoursDifferFromCover(pattern: CorpusRosterPattern, coverHours: number): boolean {
  let patternSeconds = 0
  let workDays = 0
  for (const seconds of Object.values(pattern.hours_by_day)) {
    if (seconds <= 0) continue
    patternSeconds += seconds
    workDays += 1
  }
  return workDays > 0 && patternSeconds !== coverHours * 3600 * workDays
}

/**
 * PD-416 ruling 3: the ENGINE's المطلوب is the phase-2 projection `Σ pattern_day.seconds`
 * (`run/inputs.ts`'s `readPattern` → `rostering_day`), and `seedRosterCoverFixture` seeds
 * a UNIFORM day (one `hours` for every work day). Phosphate's files divide `basic ×
 * salary ÷ المطلوب` on the pattern's own grid — 6 h transition days included — so pattern
 * `B1` is 204 h, not 19 days × 12 = 228, and `F` is 228, not 240. The harness re-points
 * each seeded `pattern_day` at the fixture's per-day hours (the pattern's ONE true shape)
 * whenever its Σ differs from the seeded cover's Σ (PD-432: not just non-uniform
 * transition-day grids — a UNIFORM grid whose day length is not a legal cover, e.g.
 * tadamon's 10 h day snapped to a 12 h cover, needs the same correction), so the
 * projection the run reads IS the file's المطلوب. A grid that already matches the cover
 * is left alone (a no-op either way).
 */
async function alignPatternDayHours(contractId: string, pattern: CorpusRosterPattern): Promise<void> {
  const { rows } = await ownerPool().query<{ roster_pattern_id: string }>(
    'SELECT DISTINCT roster_pattern_id FROM pattern_assignment WHERE employment_contract_id = $1',
    [contractId],
  )
  const days = Object.entries(pattern.hours_by_day)
    .filter(([, seconds]) => seconds > 0)
    .map(([day, seconds]) => ({ day: Number(day), seconds }))
  if (days.length === 0) return
  for (const row of rows) {
    await ownerPool().query(
      `UPDATE pattern_day pd
          SET seconds = v.seconds
         FROM jsonb_to_recordset($2::jsonb) AS v(day int, seconds int)
        WHERE pd.roster_pattern_id = $1
          AND EXTRACT(DAY FROM pd.date)::int = v.day
          AND pd.day_kind = 'work'`,
      [row.roster_pattern_id, JSON.stringify(days)],
    )
  }
}

/**
 * Persons, contracts, patterns, holidays and attendance through the p5/p1/p2/p3
 * fixtures and the REAL phase-4 classification runner (spec §6.4 «re-run over the
 * fixture grids»; PD-401 item 3).
 *
 * THE GRID IS THE INPUT. `secondsByDay` comes from `hours_by_day` (a day absent from
 * the grid is unworked; the fixture writes no record for it), `rest_dates` from the
 * pattern's `rest_days` (day numbers → dates), `public_holidays` from the employee and
 * the pattern. Every person is seeded into ONE shared org/department, because a run is
 * one department-month. A person the fixtures refuse is recorded in `seedNotes`, never
 * thrown: the harness must reach the diff for every unit.
 */
export async function loadInputs(unit: CorpusUnit, entity: CorpusEntity): Promise<LoadedInputs> {
  // The classification runner needs an active system set before `classify` (month.ts);
  // `configureProfile` then supersedes it with the site's parameters.
  await seedPayrollRuleLayer()
  const months: Record<string, PayrollMonthFixture> = {}
  const seedNotes: string[] = []
  const leaveLedgers = (unit.inputs.leave_ledgers ?? []) as unknown[]
  const unknownChannels: string[] = []
  const period = periodMonthOf(unit.profile.period)

  const cycleInput = unit.inputs.cycle as
    | {
        kind?: string
        period_start?: string
        period_end?: string | null
        standard_day_hours?: string | number | null
        day_labels?: string[]
        halves?: Array<{ days?: string | number; from: string; to: string; year_month: string }>
        participants?: Array<{ person_key: string; routing?: string; personal_daily_rate?: string }>
      }
    | null
  // PD-403 ruling 4: a cycle unit's grid is keyed by CYCLE DAY 1..35; each day's date is
  // `cycle.day_labels[i - 1]` (d/m) inside the half that owns it (`halves[].days`).
  const cycleDayHalves: Array<{ yearMonth: string; dayOfMonth: number } | null> = []
  {
    let offset = 0
    for (const half of cycleInput?.halves ?? []) {
      const count = Number(half.days ?? 0)
      const year = half.year_month.slice(0, 4)
      for (let index = offset; index < offset + count; index += 1) {
        const label = cycleInput?.day_labels?.[index]
        const [day, month] = (label ?? '').split('/')
        cycleDayHalves[index] =
          day === undefined || day === '' || month === undefined || month === ''
            ? null
            : { yearMonth: `${year}-${month.padStart(2, '0')}`, dayOfMonth: Number(day) }
      }
      offset += count
    }
  }
  const isCycleUnit = (cycleInput?.halves?.length ?? 0) > 0 && (cycleInput?.day_labels?.length ?? 0) > 0

  const patternsByCode = new Map<string, CorpusRosterPattern>()
  for (const pattern of unit.inputs.roster_patterns) patternsByCode.set(pattern.pattern_code, pattern)
  const potByPerson = new Map<string, SeedPot>()
  for (const pot of (unit.inputs.ss_pots ?? []) as SeedPot[]) potByPerson.set(pot.person_key, pot)
  // PD-416 ruling 7: a cohort whose file carries no PH concept (`public_holidays: false`)
  // must not receive the site's PH calendar — seeding it would make phase 4 fold the
  // holiday seconds into basic (GAS يوميات: 68 h vs the file's 48).
  const noPhTypes = new Set(
    (corpusProfileFor(unit.ref)?.cohorts ?? [])
      .filter((cohort) => cohort.public_holidays === false)
      .map((cohort) => cohort.attendance_type),
  )

  let org: Awaited<ReturnType<typeof seedPayrollMonthFixture>>['org'] | undefined
  let departmentId: string | null = null
  /** PD-403 ruling 4: each cycle contract per person — one per calendar-month half. */
  const contractsByPerson = new Map<string, string[]>()

  for (const employee of unit.inputs.employees) {
    try {
      const pot = potByPerson.get(employee.person_key)
      // PD-408 ruling 5: a no-pattern unit's cover is its own grid's modal day (AMCO's
      // 8 h); a patterned unit keeps its declared per-day length. PD-432 reuses this
      // value below to decide whether the seeded pattern needs `alignPatternDayHours`.
      const coverHours = legalCoverHoursFor(employee.hours_by_day, employee.hours_per_day)
      const seedBase = {
        attendanceType: employee.attendance_type as AttendanceType,
        payRateKind: (employee.pay_rate_kind ?? 'monthly') as PayRateKind,
        payRate: employee.pay_rate ?? '0.0000',
        nameAr: employee.person_key,
        hoursPerDay: coverHours,
        // The grid decides what is worked; the pattern only supplies the REST days and PH
        // block (PD-401 item 3). `workedDays: []` stops the fixture inventing records on
        // the pattern's own work days.
        restWeekdays: [],
        workedDays: [],
        ssEnrolled: pot?.enrolled ?? true,
        ssRegisteredWage: pot?.pot ?? employee.pay_rate ?? '0.0000',
      }
      const seedOne = async (
        options: Parameters<typeof seedPayrollMonthFixture>[0],
      ): Promise<PayrollMonthFixture> => {
        // 05/shutdown has one department across two months; let the caller classify that
        // complete department-month once after all 456 people are seeded instead of making
        // one nearly identical classification run for every person and half-month.
        const month = await seedPayrollMonthFixture({
          ...options,
          ...(unit.ref === '05/shutdown' ? { classify: false } : {}),
          // Corpus employees share department-day sheets. Complete them once after every
          // row and the profile's classification are final, through the approval engine.
          approvalState: 'unsigned',
        })
        org = month.org
        departmentId = departmentId ?? month.department.id
        if (employee.pay_allowance && isPositiveMoney(employee.pay_allowance)) {
          await seedContractAllowanceFixture({
            contractId: month.contract.id,
            allowanceTypeId: month.lookups.allowanceTypeIds[0],
            scope: 'general',
            amount: employee.pay_allowance,
            validFrom: '2026-01-01',
          })
        }
        // Ruling 2 (T27-C4): the file's PERSONAL allowance (`BB`, e.g. cementra-main's
        // four BD persons) is a flat grant — scope `personal`, the second lookups type so
        // its window does not collide with the general row (0513's `_no_overlap`).
        if (employee.pay_allowance_personal && isPositiveMoney(employee.pay_allowance_personal)) {
          await seedContractAllowanceFixture({
            contractId: month.contract.id,
            allowanceTypeId: month.lookups.allowanceTypeIds[1] ?? month.lookups.allowanceTypeIds[0],
            scope: 'personal',
            amount: employee.pay_allowance_personal,
            validFrom: '2026-01-01',
          })
        }
        return month
      }

      if (isCycleUnit) {
        // Split the cycle-day grid into the two calendar-month halves. Each person is
        // seeded ONCE per half, sharing the person via `personId`; each half's contract
        // is clipped to the half so the run prices exactly one contract per window.
        const byHalf = new Map<string, Record<number, number>>()
        for (const [dayText, seconds] of Object.entries(employee.hours_by_day ?? {})) {
          const mapping = cycleDayHalves[Number(dayText) - 1]
          if (mapping === undefined || mapping === null) continue
          const grid = byHalf.get(mapping.yearMonth) ?? {}
          grid[mapping.dayOfMonth] = seconds
          byHalf.set(mapping.yearMonth, grid)
        }
        const contracts: string[] = []
        let personId: string | undefined
        // PD-430 ruling 4: a person with an EMPTY grid (`hours_by_day: {}`) is still seeded
        // once per half with an empty `secondsByDay`, so the run persists the zero slip and
        // a hand-typed cell can attach a line to it (05/shutdown r14/r457).
        const hasAnyGrid = Object.keys(employee.hours_by_day ?? {}).length > 0
        for (const half of cycleInput!.halves ?? []) {
          const grid = byHalf.get(half.year_month) ?? (hasAnyGrid ? undefined : {})
          if (grid === undefined) continue
          const month = await seedOne({
            ...seedBase,
            period: half.year_month,
            secondsByDay: grid,
            contractFrom: half.from,
            // PD-436 / PD-39: `effective_to` is the first day the contract is NOT live, so
            // the half's contract is clipped at the day AFTER its inclusive last day — the
            // run's `[from, to)` walk otherwise falls off the roster on the boundary day.
            contractTo: nextCalendarDay(half.to),
            ...(personId === undefined ? {} : { personId }),
            ...(org ? { org } : {}),
          })
          contracts.push(month.contract.id)
          personId = month.person.id
          months[employee.person_key] = months[employee.person_key] ?? month
        }
        contractsByPerson.set(employee.person_key, contracts)
        continue
      }

      const pattern = employee.pattern_code ? patternsByCode.get(employee.pattern_code) : undefined
      const restDates = (pattern?.rest_days ?? []).map((day) => `${period}-${pad2(day)}`)
      const holidayDates = new Set<string>()
      if (!noPhTypes.has(employee.attendance_type)) {
        for (const holiday of employee.public_holidays ?? []) {
          if (typeof holiday === 'string') holidayDates.add(holiday)
          else if (typeof holiday === 'number') holidayDates.add(`${period}-${pad2(holiday)}`)
        }
        for (const holiday of pattern?.public_holidays ?? []) {
          if (typeof holiday === 'string') holidayDates.add(holiday)
          else if (typeof holiday === 'number') holidayDates.add(`${period}-${pad2(holiday)}`)
        }
      }
      // PD-408 ruling 5: a day's attendance seconds are the SUM of the employee's three
      // grids (`hours_by_day` + `overtime_by_day` + `holiday_by_day`). The May units carry
      // only `hours_by_day` (the other two are absent), so this is the AMCO shape: a 10 h
      // Friday is 36000 s and phase 4 splits it (rest/OT) against the cover.
      const secondsByDay: Record<number, number> = {}
      const addGrid = (grid: Record<string, number> | undefined): void => {
        for (const [day, seconds] of Object.entries(grid ?? {})) {
          const key = Number(day)
          secondsByDay[key] = (secondsByDay[key] ?? 0) + seconds
        }
      }
      addGrid(employee.hours_by_day)
      addGrid((employee as { overtime_by_day?: Record<string, number> }).overtime_by_day)
      addGrid((employee as { holiday_by_day?: Record<string, number> }).holiday_by_day)
      // PD-408 ruling 5: a unit with NO roster pattern (AMCO) carries its rest weekdays on
      // the employee (`rest_weekdays`); a patterned unit keeps the pattern's `rest_days`
      // (the cover's rest weekdays stay empty so the grid alone decides presence).
      const restWeekdays = pattern ? [] : (employee.rest_weekdays ?? [])
      // PD-432: point the seeded pattern at the fixture's own per-day grid whenever its Σ
      // differs from the seeded cover's Σ, so المطلوب = Σ pattern hours — Phosphate's
      // transition days (B1 204, not 228) and tadamon's uniform-but-non-legal day length
      // (BB 210, not 21 × 12 = 252) alike. The fixture classifies INSIDE `seedOne`, so the
      // alignment must come first: classify after it (18 Sep 2026 — the phosphate
      // transition days read basic 12 / OT 0 against a 6 h pattern day because the runner
      // had seen the 12 h cover; PD-417's «file rule» (c) on AM/AN/AV was this ordering,
      // not the file — spec §2.2 `basic := MIN(actual, roster)` is what the file does).
      const needsAlignment = pattern !== undefined && patternHoursDifferFromCover(pattern, coverHours)
      const month = await seedOne({
        ...seedBase,
        restWeekdays,
        period,
        secondsByDay,
        ...(restDates.length > 0 ? { restDates } : {}),
        ...(holidayDates.size > 0 ? { publicHolidays: [...holidayDates] } : {}),
        ...(org ? { org } : {}),
        ...(needsAlignment ? { classify: false } : {}),
      })
      if (needsAlignment && pattern) {
        await alignPatternDayHours(month.contract.id, pattern)
        await createClassificationRunner().run(
          { scope: 'person', ref: month.person.id, period },
          HARNESS_CTX,
        )
      }
      months[employee.person_key] = month
    } catch (error) {
      seedNotes.push(`${employee.person_key}: ${String(error)}`)
    }
  }

  if (!org || departmentId === null) {
    throw new Error(`loadInputs: no employee of ${unit.ref} could be seeded — nothing to run`)
  }

  if (unit.ref === '05/shutdown' && cycleInput?.halves?.length) {
    const runner = createClassificationRunner()
    for (const classificationPeriod of new Set(cycleInput.halves.map((half) => half.year_month))) {
      await runner.run(
        { scope: 'department', ref: departmentId, period: classificationPeriod },
        HARNESS_CTX,
      )
    }
  }

  // Advances: each file row matched to a person becomes a disbursed advance with ONE
  // instalment due the unit's month (PD-401 item 3).
  let advanceSeq = 0
  for (const advance of (unit.inputs.advances ?? []) as Array<{ person_key: unknown; amount?: string | number }>) {
    // A fixture whose `person_key` is the WHOLE employee object (the July extractors'
    // shape) still resolves by its own inner `person_key`.
    const personKey = advancePersonKey(advance.person_key)
    // PD-408 ruling 6 (PD-402): an advance whose workbook amount is a FORMULA is not an
    // input — the extractor omits `amount`. Skip it WITHOUT throwing (the old path seeded
    // `String(undefined)` and every row errored); its BL/BM cells are expected deltas.
    if (advance.amount === undefined || advance.amount === null || advance.amount === '') {
      seedNotes.push(
        `advance for ${personKey ?? 'null'}: amount is a formula in the source — not seeded (spec §6.3 rule 1)`,
      )
      continue
    }
    const month = personKey === null ? undefined : months[personKey]
    if (!month) {
      seedNotes.push(`advance for ${personKey ?? 'null'}: person not seeded`)
      continue
    }
    advanceSeq += 1
    try {
      await seedAdvanceFixture({
        personId: month.person.id,
        requestedAmount: String(advance.amount),
        approvedAmount: String(advance.amount),
        status: 'disbursed',
        voucherNo: `CORPUS-${unit.ref.replaceAll('/', '-')}-${advanceSeq}`,
        disbursedAt: '2026-01-15T00:00:00Z',
        installments: [{ sequence: 1, duePeriod: period, amount: String(advance.amount) }],
      })
    } catch (error) {
      seedNotes.push(`advance ${advanceSeq} (${personKey ?? 'null'}): ${String(error)}`)
    }
  }

  // PD-408 ruling 2: `leave_ledgers[]` rows that carry HOURS become ONE approved leave
  // request each (PD-401's declared limitation, retired). A ledger is placed over the
  // person's pattern work days that carry no grid hours, in calendar order from the first
  // such day, until its hours are consumed at the pattern's hours for that day; a ledger
  // with its own `hours_by_day` (phosphate) uses those days first. A ledger that cannot be
  // placed in full is placed as far as it goes and NOTED. A zero-hour ledger (tadamon's
  // whole list, golden's formula-only rows with no `hours`) is not a request.
  const leaveTypesWithHours = (leaveLedgers as Array<Record<string, unknown>>).some((ledger) => {
    const hours = Number(ledger['hours'] ?? 0)
    return Number.isFinite(hours) && hours > 0
  })
  if (leaveTypesWithHours) {
    const leaveTypeIds = await seedLeaveTypesFixture()
    let leaveSeq = 0
    for (const ledger of leaveLedgers as Array<Record<string, unknown>>) {
      const hours = Number(ledger['hours'] ?? 0)
      if (!Number.isFinite(hours) || hours <= 0) continue
      const personKey = String(ledger['person_key'])
      const leaveType = String(ledger['leave_type'] ?? '')
      const month = months[personKey]
      const typeId = leaveTypeIds[leaveType.toUpperCase()]
      if (!month || typeId === undefined) {
        seedNotes.push(`leave ledger for ${personKey}: person or leave type ${leaveType} not resolvable`)
        continue
      }
      const employee = unit.inputs.employees.find((candidate) => candidate.person_key === personKey)
      const pattern = employee?.pattern_code ? patternsByCode.get(employee.pattern_code) : undefined
      const coverHours = legalCoverHoursFor(employee?.hours_by_day ?? {}, employee?.hours_per_day)
      const placements = leavePlacement(ledger, employee, pattern, period, coverHours)
      const ledgerGrid = ledger['hours_by_day'] as Record<string, number> | undefined
      const skippedAttendedDays = Object.keys(ledgerGrid ?? {})
        .map(Number)
        .filter((day) => Number(employee?.hours_by_day?.[String(day)] ?? 0) > 0)
        .toSorted((a, b) => a - b)
      if (skippedAttendedDays.length > 0) {
        seedNotes.push(
          `leave ledger for ${personKey} (${leaveType} ${hours}h): skipped positively attended date(s) ${skippedAttendedDays.map((day) => `${period}-${pad2(day)}`).join(', ')} under G-93`,
        )
      }
      if (placements.length === 0) {
        seedNotes.push(
          skippedAttendedDays.length > 0
            ? `leave ledger for ${personKey} (${leaveType} ${hours}h): all dated hours fell on positively attended date(s) — no request seeded`
            : `leave ledger for ${personKey} (${leaveType} ${hours}h): no pattern work day without positive attendance — not placed`,
        )
        continue
      }
      const placedHours = placements.reduce((total, placement) => total + placement.placedHours, 0)
      if (placedHours < hours) {
        seedNotes.push(
          `leave ledger for ${personKey} (${leaveType}): placed ${placedHours}h of ${hours}h on attendance-free roster days (fewer eligible days than the hours need)`,
        )
      }
      try {
        await seedLeaveBalanceFixture({
          personId: month.person.id,
          leaveTypeId: typeId,
          asOf: `${period}-01`,
          openingDays: '0',
          anchor: `${period.slice(0, 4)}-01-01`,
        })
      } catch (error) {
        seedNotes.push(`leave balance (${personKey}, ${leaveType}): ${String(error)}`)
        continue
      }
      for (const placement of placements) {
        leaveSeq += 1
        try {
          await seedLeaveRequestFixture({
            personId: month.person.id,
            contractId: month.contract.id,
            leaveTypeId: typeId,
            from: placement.from,
            to: placement.to,
            days: String(placement.days),
            status: 'approved',
          })
        } catch (error) {
          seedNotes.push(`leave request ${leaveSeq} (${personKey}): ${String(error)}`)
        }
      }
    }
  }

  // Channels: the person's disbursement profile, keyed on the file's channel name.
  const channelSeen = new Set<string>()
  let channelSeq = 0
  for (const channel of (unit.inputs.channels ?? []) as Array<{
    person_key: string
    channel?: string
    channel_code?: string
  }>) {
    const month = months[channel.person_key]
    if (!month || channelSeen.has(channel.person_key)) continue
    channelSeen.add(channel.person_key)
    channelSeq += 1
    const raw = channel.channel_code ?? channel.channel ?? ''
    const mapped = mapChannel(raw)
    if (!(raw in CHANNEL_MAP)) unknownChannels.push(raw)
    try {
      await seedDisbursementFixture({
        // `seedDisbursementFixture` derives its id from `n`; the default 1 collides on the PK.
        n: channelSeq,
        personId: month.person.id,
        channel: mapped,
        validFrom: `${period}-01`,
      })
    } catch (error) {
      seedNotes.push(`channel (${channel.person_key}): ${String(error)}`)
    }
  }

  // Shutdown's free-date cycle: participants with their routing and personal daily rate,
  // then a CYCLE run names it (PD-401 item 3; PD-399: one run prices both halves).
  // PD-403 ruling 4: every contract a participant was seeded on (one per half) is
  // registered, so each half's window resolves its own participation row.
  let cycleId: string | null = null
  if (cycleInput && cycleInput.period_start) {
    const participants: Array<{
      contractId: string
      personId: string
      routing: ParticipationRouting
      personalDailyRate: string | null
    }> = []
    for (const participant of cycleInput.participants ?? []) {
      const month = months[participant.person_key]
      if (!month) {
        seedNotes.push(`cycle participant ${participant.person_key}: person not seeded`)
        continue
      }
      // A participant with no `personal_daily_rate` cannot be priced by `flat_cycle`
      // (J3/BR-20): registering it makes the WHOLE run throw at start. Skip it, name it,
      // and let its expected cells be no-slip (d) rows instead (PD-403 ruling 4).
      const rate = participant.personal_daily_rate
      if (rate === undefined || rate === null || rate === '') {
        seedNotes.push(
          `cycle participant ${participant.person_key}: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)`,
        )
        continue
      }
      const contracts = contractsByPerson.get(participant.person_key) ?? [month.contract.id]
      for (const contractId of contracts) {
        participants.push({
          contractId,
          personId: month.person.id,
          routing: (participant.routing ?? 'direct') as ParticipationRouting,
          personalDailyRate: rate,
        })
      }
    }
    const seeded = await seedPayCycleFixture({
      kind: (cycleInput.kind as 'free_date' | 'monthly') ?? 'free_date',
      periodStart: cycleInput.period_start,
      periodEnd: cycleInput.period_end ?? null,
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: cycleInput.standard_day_hours ? Number(cycleInput.standard_day_hours) : null,
      participants,
    })
    cycleId = seeded.id
  }

  return { entity, departmentId, period, cycleId, months, leaveLedgers, unknownChannels, seedNotes }
}

/* ─────────────────────────────────────────────────────────── the profile */

/**
 * One activated rule set for the DEFAULT entity, from `CORPUS_PROFILES` (PD-401 item 2;
 * PD-403 ruling 3) — "match that site's observed parameters" (spec §6.4/§6.5), except
 * where a PRD invariant forbids it (GAS's inverted premium denominator, INV-16, row 10
 * — NOT configured here by design).
 *
 * The floor kinds land on {@link seedPayrollRuleLayer}'s `parameters` (a `pay_model`
 * there is always the generic `monthly` rule, PD-384). Each non-monthly cohort becomes
 * an `extraRules` entry in the SAME v2 set — a `pay_model` rule (and an `ot_rule` when
 * the cohort names one) targeted at `legal_entity = TAJWAL AND attendance_type = <type>`
 * at priority 2, so it beats the system's priority-1 schema-default cohort rules. The
 * profiles table has already been parsed against the template schemas at module load.
 * `_smoke` has no entry and runs on the seed's own defaults.
 */
export async function configureProfile(unit: CorpusUnit, _entity: CorpusEntity): Promise<PayrollRuleLayer> {
  const profile = corpusProfileFor(unit.ref)
  const parameters: Partial<Record<RuleKind, Record<string, unknown>>> = {}
  const extraRules: RuleSpec[] = []
  if (profile) {
    for (const [kind, params] of Object.entries(profile.floor) as Array<[RuleKind, Record<string, unknown>]>) {
      parameters[kind] = params
    }
    // spec §2.10 (spec.md:543): the corpus population is tax-exempt on every unit — the
    // workbooks carry no income-tax column and the run must post no tax line (PD-417).
    if (parameters.income_tax === undefined) {
      parameters.income_tax = { applies: false }
    }
    for (const cohort of profile.cohorts) {
      extraRules.push({
        kind: 'pay_model',
        targeting: cohortTargeting(cohort.attendance_type),
        priority: 2,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModelTemplateId(cohort.pay_model.code),
        parameters: cohort.pay_model.parameters,
      })
      if (cohort.ot_rule) {
        extraRules.push({
          kind: 'ot_rule',
          targeting: cohortTargeting(cohort.attendance_type),
          priority: 2,
          scopeLevel: SCOPE_LEVELS.system,
          templateId: templateId('ot_rule'),
          parameters: cohort.ot_rule,
        })
      }
      // PD-414 ruling 2: every OTHER kind the cohort needs rides at the same priority 2
      // and targeting (legal_entity TAJWAL AND attendance_type). A cohort rule beats the
      // per-kind floor for its attendance type only.
      for (const [kind, params] of Object.entries(cohort.rules ?? {}) as Array<
        [RuleKind, Record<string, unknown>]
      >) {
        extraRules.push({
          kind,
          targeting: cohortTargeting(cohort.attendance_type),
          priority: 2,
          scopeLevel: SCOPE_LEVELS.system,
          templateId: templateId(kind),
          parameters: params,
        })
      }
    }
  }
  if (Object.keys(parameters).length === 0 && extraRules.length === 0) return seedPayrollRuleLayer()
  return seedPayrollRuleLayer({ parameters, extraRules, effectiveFrom: '2026-01-01' })
}

/** The targeting of a cohort rule: the default entity PLUS the attendance type. */
function cohortTargeting(attendanceType: string): RuleSpec['targeting'] {
  return {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: attendanceType },
    ],
  }
}

/* ──────────────────────────────────────────────────────── the exceptions */

export type ExceptionOutcome = 'applied' | 'accepted' | 'unmatched' | 'error'

export type LoadedException = {
  exception: CorpusException
  outcome: ExceptionOutcome
  overrideId: string | null
  message?: string
}

/* ─────────────────────────────────────────────────────────────── the run */

/** A `WriteContext` plus the entity the harness runs in (the default «الشركة»). */
export type HarnessWriteContext = WriteContext & { legalEntityId?: string }

export const HARNESS_CTX: WriteContext = {
  actorId: 'harness',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'corpus-harness',
}

/** A second, DIFFERENT actor: approve is segregated from propose (BR-16, §7.3). */
export const HARNESS_APPROVER_CTX: WriteContext = { ...HARNESS_CTX, actorId: 'harness-approver' }

export type CorpusRunLine = {
  person_key: string
  column_code: string
  exact_amount: string
  /** PD-403 ruling 1: `Σ exact_amount` (money) or `Σ quantity_seconds ÷ 3600` (hours). */
  measure: 'money' | 'hours'
  /** PD-403 ruling 4: the person had no slip, so the diff routes the row to bucket (d) first. */
  no_slip?: boolean
  /** PD-440: the person's slip halted (`payslip.halt_reason`) — a `net_payable` row then has no payable figure. */
  halt_reason?: string
  /**
   * PD-414 ruling 3: an EXPECTED file value for a row the workbook has no cell for (the
   * off-sheet SS manual list). When set the diff uses it instead of `expected.cells`.
   */
  expected?: string
  /** PD-414 ruling 3: bucket a synthetic row (b) against this expected-delta row. */
  matched_row?: number
  /**
   * Ruling 3/5 (T27-C4): a synthetic row that is an accepted difference — the row carries
   * its own formula-level reason and `diffUnit` buckets it (c) without a profile entry
   * (e.g. the engine's `income_tax` line, which no workbook column states).
   */
  accepted_reason?: string
  /** The exact system-minus-file delta that the accepted reason explains. */
  accepted_delta?: string
  /** A synthetic row's line_type when its `column_code` is not a workbook column. */
  line_type?: string
  /**
   * PD-408 ruling 1 / PD-416 ruling 1: the number of money lines the person's slips in the
   * run carry. A `gross`/`net` total is a Σ of 4-dp-truncated lines, so its display-precision
   * budget is `0.0001 × line_count`; the file keeps the spreadsheet's full binary float.
   */
  line_count?: number
  /**
   * G-91/G-92: earlier monthly basic/leave lines in the same carry group that were
   * actually truncated at 4 dp before this recipient line. The cell precision budget is
   * bounded by this count × 0.0001.
   */
  monthly_carry_prior_truncated_line_count?: number
}
export type CorpusRun = {
  runId: string
  period: string
  lines: CorpusRunLine[]
  /** Per-person notes the report reads (`no slip`, settle failures, unseeded persons). */
  notes: string[]
  /** PD-578 decisions the harness made before starting the final payment version. */
  negativeNetCarryForwards?: Array<{ personKey: string; amount: string }>
  /** Set when `start` itself threw (an ENGINE failure): kept across the override re-collection. */
  failure?: string
}

/** Record a manual customer-file repayment value that the whole-instalment model cannot apply. */
function recordAdvanceRepaymentFileDelta(
  run: CorpusRun,
  personKey: string,
  columns: string[],
  scheduledAmount: DecValue,
  fileAmount: DecValue,
  repaymentDelta: DecValue,
): string | null {
  const reason =
    'declared customer-file advance repayment differs from whole instalment allocation; the engine keeps the scheduled amount and PD-394 carries any amount it cannot recover'
  const repaymentLine = run.lines.find(
    (line) =>
      line.person_key === personKey &&
      line.column_code === columns.join('+') &&
      line.line_type === 'advance_repayment',
  )
  const acceptedLine: CorpusRunLine = repaymentLine ?? {
    person_key: personKey,
    column_code: columns.join('+'),
    exact_amount: scheduledAmount.toString(),
    measure: 'money',
    line_type: 'advance_repayment',
    expected: fileAmount.toString(),
  }
  acceptedLine.exact_amount = scheduledAmount.toString()
  acceptedLine.expected = fileAmount.toString()
  acceptedLine.line_type = 'advance_repayment'
  acceptedLine.accepted_reason = reason
  acceptedLine.accepted_delta = repaymentDelta.toString()
  if (!repaymentLine) run.lines.push(acceptedLine)
  return reason
}

/** Corpus column keys use the uppercased semantic leave kind (PD-433). */
const LEAVE_KIND_TO_CODE: Record<'sick' | 'annual', string> = { sick: 'SICK', annual: 'ANNUAL' }

export type MonthlyCarryPrecisionTraceRow = {
  person_id: string
  period_ref: string
  contract_id: string
  supersedes_contract_id: string | null
  effective_from: string
  line_id: string | null
  line_type: string | null
  leave_code: string | null
  sequence: number | null
  exact_amount: string | null
  amount: string | null
  is_monthly_carry: boolean
  is_carry_recipient: boolean
}

export type MonthlyCarryPrecisionBudget = {
  person_id: string
  line_type: string
  leave_code: string | null
  prior_truncated_line_count: number
}

/**
 * Preserve the carry evidence collected from the engine's original traces when the corpus
 * override pass re-collects the frozen run. An override can replace a line trace and remove
 * its G-91/G-92 formula markers, although the line still carries the already allocated amount.
 */
export function preserveMonthlyCarryPrecisionBudgets(
  originalLines: readonly CorpusRunLine[],
  recollectedLines: readonly CorpusRunLine[],
): CorpusRunLine[] {
  const originalBudgetByCell = new Map(
    originalLines
      .filter((line) => line.monthly_carry_prior_truncated_line_count !== undefined)
      .map((line) => [
        JSON.stringify([line.person_key, line.column_code]),
        line.monthly_carry_prior_truncated_line_count!,
      ] as const),
  )
  return recollectedLines.map((line) => {
    const key = JSON.stringify([line.person_key, line.column_code])
    const originalBudget = originalBudgetByCell.get(key)
    if (originalBudget === undefined) return line
    return {
      ...line,
      monthly_carry_prior_truncated_line_count: originalBudget,
    }
  })
}

/**
 * G-91/G-92: follow the same contract chains as payroll's monthly carry, then count only
 * earlier lines whose exact amount differs from the stored 4-dp amount. Each final carry
 * recipient gets a finite display-precision budget of 0.0001 per such line.
 */
export function monthlyCarryPrecisionBudgets(
  rows: readonly MonthlyCarryPrecisionTraceRow[],
): MonthlyCarryPrecisionBudget[] {
  const byPersonPeriod = new Map<string, MonthlyCarryPrecisionTraceRow[]>()
  for (const row of rows) {
    const key = JSON.stringify([row.person_id, row.period_ref])
    const group = byPersonPeriod.get(key) ?? []
    group.push(row)
    byPersonPeriod.set(key, group)
  }

  const budgetByRecipient = new Map<string, MonthlyCarryPrecisionBudget>()
  const recordChainBudgets = (chainRows: readonly MonthlyCarryPrecisionTraceRow[]) => {
    let pending: MonthlyCarryPrecisionTraceRow[] = []
    const flush = () => {
      const recipient = pending.at(-1)
      if (recipient?.is_carry_recipient && recipient.line_type) {
        const priorTruncatedLineCount = pending.slice(0, -1).filter((line) =>
          line.is_monthly_carry &&
          line.exact_amount !== null &&
          line.amount !== null &&
          !new Dec(line.exact_amount).eq(line.amount),
        ).length
        if (priorTruncatedLineCount > 0) {
          const key = JSON.stringify([recipient.person_id, recipient.line_type, recipient.leave_code])
          const previous = budgetByRecipient.get(key)
          budgetByRecipient.set(key, {
            person_id: recipient.person_id,
            line_type: recipient.line_type,
            leave_code: recipient.leave_code,
            prior_truncated_line_count:
              (previous?.prior_truncated_line_count ?? 0) + priorTruncatedLineCount,
          })
        }
      }
      pending = []
    }

    for (const row of chainRows) {
      if (!row.line_id) continue
      if (!row.is_monthly_carry) {
        flush()
        continue
      }
      pending.push(row)
      if (row.is_carry_recipient) flush()
    }
    flush()
  }

  for (const periodRows of byPersonPeriod.values()) {
    type ContractRows = {
      contract_id: string
      supersedes_contract_id: string | null
      effective_from: string
      lines: MonthlyCarryPrecisionTraceRow[]
    }
    const contracts = new Map<string, ContractRows>()
    for (const row of periodRows) {
      let contract = contracts.get(row.contract_id)
      if (!contract) {
        contract = {
          contract_id: row.contract_id,
          supersedes_contract_id: row.supersedes_contract_id,
          effective_from: row.effective_from,
          lines: [],
        }
        contracts.set(row.contract_id, contract)
      }
      if (row.line_id) contract.lines.push(row)
    }
    for (const contract of contracts.values()) {
      contract.lines.sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0))
    }

    const children = new Map<string, ContractRows[]>()
    for (const contract of contracts.values()) {
      const parent = contract.supersedes_contract_id
      if (!parent || !contracts.has(parent)) continue
      const descendants = children.get(parent) ?? []
      descendants.push(contract)
      children.set(parent, descendants)
    }
    const byEffectiveDate = (left: ContractRows, right: ContractRows) =>
      left.effective_from.localeCompare(right.effective_from) || left.contract_id.localeCompare(right.contract_id)
    const roots = [...contracts.values()]
      .filter((contract) => !contract.supersedes_contract_id || !contracts.has(contract.supersedes_contract_id))
      .sort(byEffectiveDate)
    const visited = new Set<string>()
    for (const root of roots) {
      const chainRows: MonthlyCarryPrecisionTraceRow[] = []
      let current: ContractRows | undefined = root
      while (current && !visited.has(current.contract_id)) {
        visited.add(current.contract_id)
        chainRows.push(...current.lines)
        const descendants: ContractRows[] = children.get(current.contract_id) ?? []
        current = descendants.length === 1 ? descendants[0] : undefined
      }
      recordChainBudgets(chainRows)
    }
    // Payroll treats contracts below a branch as separate singleton chains.
    for (const contract of [...contracts.values()].sort(byEffectiveDate)) {
      if (visited.has(contract.contract_id)) continue
      visited.add(contract.contract_id)
      recordChainBudgets(contract.lines)
    }
  }

  return [...budgetByRecipient.values()]
}

/**
 * PD-401 item 4: for EVERY `expected.cells` key `{person}:{COLUMN}`, the system value is
 * Σ `payslip_line.exact_amount` over the person's slips for the run whose `line_type` is
 * the column's map; the `net_payable` column reads the settlement's `net_payable`. A
 * `{line_type: null}` column is skipped. A person with no slip is `'0'` with a note.
 *
 * ONE query per table (grouped by person and line_type), not one per cell — a unit like
 * 05/shutdown has 18k expected cells.
 */
export async function collectRunLines(
  unit: CorpusUnit,
  context: LoadedInputs,
  runId: string,
): Promise<{ lines: CorpusRunLine[]; notes: string[] }> {
  const [{ rows: sums }, { rows: slips }, { rows: nets }, { rows: slipTotals }, { rows: lineCounts }, { rows: monthlyCarryTraceRows }] = await Promise.all([
    ownerPool().query<{ person_id: string; line_type: string; leave_code: string | null; total: string; seconds: string }>(
      // PD-433: a `leave_pay` row's leave_type_id joins to its leave_type.kind (SICK /
      // ANNUAL / …), grouped in ADDITION to (person, line_type) so a person carrying BOTH
      // types in one month keeps two Σ, not one folded row (0519).
      `SELECT p.person_id, l.line_type, upper(lt.kind) AS leave_code,
              COALESCE(SUM(l.exact_amount), 0)::text AS total,
              COALESCE(SUM(l.quantity_seconds), 0)::text AS seconds
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
         LEFT JOIN leave_type lt ON lt.id = l.leave_type_id
        WHERE p.payroll_run_id = $1
        GROUP BY p.person_id, l.line_type, lt.kind`,
      [runId],
    ),
    ownerPool().query<{ person_id: string; halt_reason: string | null }>(
      'SELECT DISTINCT person_id, halt_reason FROM payslip WHERE payroll_run_id = $1',
      [runId],
    ),
    context.cycleId
      ? ownerPool().query<{ person_id: string; net_payable: string | null }>(
          `SELECT DISTINCT ON (person_id) person_id, net_payable::text AS net_payable
             FROM settlement WHERE pay_cycle_id = $1 ORDER BY person_id, id DESC`,
          [context.cycleId],
        )
      : ownerPool().query<{ person_id: string; net_payable: string | null }>(
          `SELECT DISTINCT ON (person_id) person_id, net_payable::text AS net_payable
             FROM settlement WHERE period_ref = $1 ORDER BY person_id, id DESC`,
          [context.period],
        ),
    // PD-403 ruling 2: `gross`/`net` are SLIP TOTALS, Σ over the person's sibling
    // slips in the run (a cycle's two halves are two slips of one run).
    ownerPool().query<{ person_id: string; gross: string; net: string }>(
      `SELECT person_id,
              COALESCE(SUM(gross), 0)::text AS gross,
              COALESCE(SUM(net), 0)::text AS net
         FROM payslip WHERE payroll_run_id = $1
        GROUP BY person_id`,
      [runId],
    ),
    // PD-408 ruling 1 / PD-416 ruling 1: how many money lines the person's slips carry —
    // the per-line 4-dp budget a `gross`/`net` total's display precision is measured on.
    ownerPool().query<{ person_id: string; line_count: string }>(
      `SELECT p.person_id, COUNT(l.id)::text AS line_count
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1
        GROUP BY p.person_id`,
      [runId],
    ),
    ownerPool().query<MonthlyCarryPrecisionTraceRow>(
      `SELECT p.person_id, trim(p.period_ref::text) AS period_ref,
              c.id AS contract_id, c.supersedes_contract_id,
              c.effective_from::text AS effective_from,
              l.id AS line_id, l.line_type, upper(lt.kind) AS leave_code, l.sequence,
              l.exact_amount::text AS exact_amount, l.amount::text AS amount,
              COALESCE(
                rt.steps @> '[{"label":"person_month_basic_entitlement"}]'::jsonb OR
                rt.steps @> '[{"label":"person_month_paid_leave_entitlement"}]'::jsonb,
                false
              ) AS is_monthly_carry,
              COALESCE(rt.steps @> '[{"label":"split_truncation_carry"}]'::jsonb, false)
                AS is_carry_recipient
         FROM payslip p
         JOIN employment_contract c ON c.id = p.employment_contract_id
         LEFT JOIN payslip_line l
           ON l.payslip_id = p.id AND l.line_type = ANY($2::text[])
         LEFT JOIN leave_type lt ON lt.id = l.leave_type_id
         LEFT JOIN resolution_trace rt ON rt.id = l.trace_id
        WHERE p.payroll_run_id = $1 AND p.status = 'computed'
        ORDER BY p.person_id, p.period_ref, c.effective_from, c.id, l.sequence`,
      [runId, ['basic', 'leave_pay']],
    ),
  ])
  const sumByKey = new Map<string, string>()
  const secondsByKey = new Map<string, string>()
  // PD-433: a `leave_pay` row's Σ is split further by leave kind — kept in its own
  // maps, keyed `person|CODE`, so it never collides with `sumByKey`/`secondsByKey`'s
  // `person|line_type` key (a person with two leave types would otherwise overwrite one
  // Σ with the other under the single `leave_pay` key).
  const leaveSumByKind = new Map<string, string>()
  const leaveSecondsByKind = new Map<string, string>()
  for (const row of sums) {
    if (row.line_type === 'leave_pay' && row.leave_code) {
      leaveSumByKind.set(`${row.person_id}|${row.leave_code}`, row.total)
      leaveSecondsByKind.set(`${row.person_id}|${row.leave_code}`, row.seconds)
      continue
    }
    sumByKey.set(`${row.person_id}|${row.line_type}`, row.total)
    secondsByKey.set(`${row.person_id}|${row.line_type}`, row.seconds)
  }
  const withSlip = new Set(slips.map((row) => row.person_id))
  // PD-440: a person any of whose slips halted `negative_net` carries the reason on the
  // `net_payable` row — the settlement has no payable figure to compare.
  // The run's own halt is on `payslip.halt_reason`; a net that turns negative only after
  // the ledger's overrides (an SS or advance the file skipped) is INV-12's `NegativeNet` in
  // `settle()`: the settlement stays `assembled` with no `net_payable` and the slips' Σ net
  // is below zero — the same person condition, detected on the settlement.
  const haltByPerson = new Map<string, string>()
  for (const row of slips) if (row.halt_reason === 'negative_net') haltByPerson.set(row.person_id, row.halt_reason)
  for (const row of slipTotals) {
    const settled = nets.find((candidate) => candidate.person_id === row.person_id)
    if (settled && settled.net_payable === null && new Dec(row.net).isNegative()) {
      haltByPerson.set(row.person_id, 'negative_net')
    }
  }
  const netByPerson = new Map(nets.map((row) => [row.person_id, row.net_payable]))
  const slipTotalsByPerson = new Map(slipTotals.map((row) => [row.person_id, row]))
  const lineCountByPerson = new Map(lineCounts.map((row) => [row.person_id, Number(row.line_count)]))
  const monthlyCarryPriorCountByPersonLine = new Map<string, number>()
  for (const budget of monthlyCarryPrecisionBudgets(monthlyCarryTraceRows)) {
    const key = JSON.stringify([budget.person_id, budget.line_type, budget.leave_code])
    monthlyCarryPriorCountByPersonLine.set(
      key,
      (monthlyCarryPriorCountByPersonLine.get(key) ?? 0) + budget.prior_truncated_line_count,
    )
  }

  const lines: CorpusRunLine[] = []
  const notes: string[] = []
  const notedNoSlip = new Set<string>()
  // PD-433 supersedes PD-408 ruling 2 / PD-416 ruling 2: the file's four leave columns
  // split SICK from ANNUAL, per unit window, and the engine's `leave_pay` lines now carry
  // `leave_type_id` (0519) — so the Σ per column is read straight off `leaveSumByKind` /
  // `leaveSecondsByKind` below, keyed by the request's own leave kind, instead of
  // inferring «which type this person seeded a ledger for» from the corpus fixture input.
  // A person with BOTH types in one month (golden يوسف زعل حسين أبو نوير) is no longer an
  // unsplittable case (PD-412's limitation, closed by PD-433 / P5-FIX-21).
  // PD-430 ruling 2: columns sharing ONE money line type (`BL`/`BM` → advance_repayment,
  // golden `BK`/`BL`) are diffed as ONE Σ row per person (`BL+BM`) — file = Σ the siblings'
  // expected cells, system = Σ lines of the type. Leave columns keep their own type split;
  // `COLUMN_LINES` is a different mechanism.
  const mergedGroupByColumn = new Map<string, { lineType: string; columns: string[] }>()
  {
    const seenTypes = new Set<string>()
    for (const mapped of Object.values(unit.profile.column_map)) {
      if (typeof mapped !== 'string' || seenTypes.has(mapped)) continue
      seenTypes.add(mapped)
      const group = sharedMoneyColumns(unit, mapped)
      if (group.length > 1) {
        for (const column of group) mergedGroupByColumn.set(column, { lineType: mapped, columns: group })
      }
    }
  }
  for (const key of Object.keys(unit.expected.cells)) {
    const split = key.lastIndexOf(':')
    const personKey = key.slice(0, split)
    const column = key.slice(split + 1)
    if (mergedGroupByColumn.has(column)) continue
    const mapped = unit.profile.column_map[column]
    const lineType = typeof mapped === 'string' ? mapped : null
    // PD-408 ruling 3: `COLUMN_LINES` is consulted BEFORE the unit's `column_map` — a
    // column may be the Σ of several line types (an empty list means it is no line).
    const columnLines = columnLineTypes(unit.ref, column)
    if (columnLines === undefined && lineType === null) continue
    if (columnLines !== undefined && columnLines.length === 0) continue

    const measure = columnMeasure(unit.ref, column)
    const month = context.months[personKey]
    if (!month) {
      lines.push({ person_key: personKey, column_code: column, exact_amount: '0', measure, no_slip: true })
      notes.push(`no slip · ${personKey}: person not seeded (${column})`)
      continue
    }
    if (!withSlip.has(month.person.id)) {
      lines.push({ person_key: personKey, column_code: column, exact_amount: '0', measure, no_slip: true })
      if (!notedNoSlip.has(personKey)) {
        notedNoSlip.add(personKey)
        notes.push(`no slip · ${personKey}: the run produced no payslip`)
      }
      continue
    }
    const leaveKind = leaveColumnKindOf(unit.ref, column)
    let amount: string
    if (columnLines !== undefined) {
      let total = new Dec(0)
      for (const listed of columnLines) {
        total =
          measure === 'hours'
            ? total.add(new Dec(secondsByKey.get(`${month.person.id}|${listed}`) ?? '0').div(3600))
            : total.add(new Dec(sumByKey.get(`${month.person.id}|${listed}`) ?? '0'))
      }
      amount = total.toString()
    } else if (lineType === 'net_payable') {
      amount = netByPerson.get(month.person.id) ?? '0'
    } else if (lineType === 'leave_pay' && leaveKind !== null) {
      // PD-433: Σ over this person's leave_pay lines whose leave_type resolves to THIS
      // column's kind (SICK/ANNUAL) — a type the person carries no line of reads 0, the
      // file's own zero, with no need to consult the corpus fixture's ledger input.
      const leaveKey = `${month.person.id}|${LEAVE_KIND_TO_CODE[leaveKind]}`
      amount =
        measure === 'hours'
          ? new Dec(leaveSecondsByKind.get(leaveKey) ?? '0').div(3600).toString()
          : leaveSumByKind.get(leaveKey) ?? '0'
    } else if (lineType === 'gross' || lineType === 'net') {
      const totals = slipTotalsByPerson.get(month.person.id)
      amount = (lineType === 'gross' ? totals?.gross : totals?.net) ?? '0'
    } else if (measure === 'hours') {
      // PD-403 ruling 1: Σ quantity_seconds ÷ 3600, a Dec string.
      amount = new Dec(secondsByKey.get(`${month.person.id}|${lineType}`) ?? '0').div(3600).toString()
    } else {
      amount = sumByKey.get(`${month.person.id}|${lineType}`) ?? '0'
    }
    const haltReason = lineType === 'net_payable' ? haltByPerson.get(month.person.id) : undefined
    const carryLineKind = lineType === 'leave_pay' && leaveKind !== null
      ? LEAVE_KIND_TO_CODE[leaveKind]
      : null
    const monthlyCarryPriorTruncatedLineCount = lineType === 'basic' || carryLineKind !== null
      ? monthlyCarryPriorCountByPersonLine.get(JSON.stringify([month.person.id, lineType, carryLineKind]))
      : undefined
    lines.push({
      person_key: personKey,
      column_code: column,
      exact_amount: amount,
      measure,
      line_count: lineCountByPerson.get(month.person.id),
      ...(monthlyCarryPriorTruncatedLineCount === undefined
        ? {}
        : { monthly_carry_prior_truncated_line_count: monthlyCarryPriorTruncatedLineCount }),
      ...(haltReason === undefined ? {} : { halt_reason: haltReason }),
    })
  }
  // PD-430 ruling 2: emit the merged Σ row once per person for each shared money line type.
  const mergedEmitted = new Set<string>()
  for (const key of Object.keys(unit.expected.cells)) {
    const split = key.lastIndexOf(':')
    const personKey = key.slice(0, split)
    const column = key.slice(split + 1)
    const group = mergedGroupByColumn.get(column)
    if (!group) continue
    const groupKey = `${personKey}|${group.lineType}`
    if (mergedEmitted.has(groupKey)) continue
    mergedEmitted.add(groupKey)
    const columnCode = group.columns.join('+')
    const fileTotal = group.columns.reduce((total, code) => {
      const text = unit.expected.cells[`${personKey}:${code}`]
      return text === undefined || text === '' ? total : total.add(text)
    }, new Dec(0))
    const month = context.months[personKey]
    if (!month) {
      lines.push({ person_key: personKey, column_code: columnCode, exact_amount: '0', measure: 'money', no_slip: true, line_type: group.lineType, expected: fileTotal.toString() })
      notes.push(`no slip · ${personKey}: person not seeded (${columnCode})`)
      continue
    }
    if (!withSlip.has(month.person.id)) {
      lines.push({ person_key: personKey, column_code: columnCode, exact_amount: '0', measure: 'money', no_slip: true, line_type: group.lineType, expected: fileTotal.toString() })
      if (!notedNoSlip.has(personKey)) {
        notedNoSlip.add(personKey)
        notes.push(`no slip · ${personKey}: the run produced no payslip`)
      }
      continue
    }
    lines.push({
      person_key: personKey,
      column_code: columnCode,
      exact_amount: sumByKey.get(`${month.person.id}|${group.lineType}`) ?? '0',
      measure: 'money',
      line_type: group.lineType,
      expected: fileTotal.toString(),
    })
  }
  // PD-414 ruling 3: a unit whose workbook settled SS off-sheet has no `BK` expected cell,
  // so the engine's `ss_employee` line is never diffed and the net it moves reads (d). The
  // derivation fixes the persons (the unit's `ss_pots`) and the harness synthesises the
  // missing row here: file `0`, system the engine's own line, bucketed (b) against row 3.
  if (derivations.MANUAL_SS_LIST_UNITS.has(unit.ref)) {
    for (const pot of (unit.inputs.ss_pots ?? []) as Array<{ person_key?: unknown }>) {
      const personKey = String(pot.person_key ?? '')
      const month = context.months[personKey]
      if (month === undefined || !withSlip.has(month.person.id)) continue
      const amount = sumByKey.get(`${month.person.id}|ss_employee`) ?? '0'
      if (new Dec(amount).isZero()) continue
      lines.push({
        person_key: personKey,
        column_code: 'BK',
        exact_amount: amount,
        measure: 'money',
        expected: '0',
        matched_row: 3,
      })
    }
  }
  // PD-435: a person whose SS formula the workbook DELETED (`محذوفة` on `BK`) has no `BK`
  // expected cell, so the engine's `ss_employee` line is never diffed and the net it moves
  // reads (d). The harness synthesises the row (file `0`, system the engine's own line);
  // `bucketFor` then sees the محذوفة entry and buckets it (c) «deleted formula».
  const deletedSsPersons = new Set(
    unit.exceptions.exceptions.filter((entry) => entry.kind === 'محذوفة' && entry.column === 'BK').map((entry) => entry.person_key),
  )
  for (const personKey of deletedSsPersons) {
    if (`${personKey}:BK` in unit.expected.cells) continue
    const month = context.months[personKey]
    if (month === undefined || !withSlip.has(month.person.id)) continue
    const amount = sumByKey.get(`${month.person.id}|ss_employee`) ?? '0'
    if (new Dec(amount).isZero()) continue
    lines.push({
      person_key: personKey,
      column_code: 'BK',
      exact_amount: amount,
      measure: 'money',
      expected: '0',
      line_type: 'ss_employee',
    })
  }
  // spec §2.10 (spec.md:543): «the 2026 corpus carries no tax line, so the parallel run
  // asserts the ABSENCE of a tax line where the profile marks the population exempt
  // (`income_tax.applies = false` on the corpus profiles)». `configureProfile` sets that
  // flag on every unit's floor (PD-417); a tax line the engine still posts is a (d) row on
  // a synthetic `INCOME_TAX` column — never an accepted residual.
  for (const [personKey, month] of Object.entries(context.months)) {
    const amount = sumByKey.get(`${month.person.id}|income_tax`) ?? '0'
    if (new Dec(amount).isZero()) continue
    lines.push({
      person_key: personKey,
      column_code: 'INCOME_TAX',
      exact_amount: amount,
      measure: 'money',
      expected: '0',
      line_type: 'income_tax',
    })
    notes.push(`${personKey}: an income_tax line of ${amount} posted although the profile marks the population exempt (spec §2.10)`)
  }
  return { lines, notes }
}

/**
 * PD-401 item 4: create and compute the payment version for the unit's period — named by
 * `{department_id, year_month}` (PD-400) or by the cycle (05/shutdown). `loadExceptions`
 * applies the unit's declared workbook inputs while that run is completed but unfrozen,
 * then freezes it and assembles/settles every person from that frozen payment version.
 */
export async function runUnit(unit: CorpusUnit, context: LoadedInputs): Promise<CorpusRun> {
  const runService = createPayrollRunService()
  const ctx: HarnessWriteContext = { ...HARNESS_CTX, legalEntityId: context.entity.id }
  const startInput = context.cycleId
    ? { pay_cycle_id: context.cycleId, version_kind: 'payment' as const }
    : { department_id: context.departmentId, year_month: context.period, version_kind: 'payment' as const }
  const cycleInput = unit.inputs.cycle as { halves?: Array<{ year_month: string }> } | null
  const approvalPeriods = context.cycleId && cycleInput?.halves?.length
    ? [...new Set(cycleInput.halves.map((half) => half.year_month))]
    : [context.period]
  const classifier = createClassificationRunner()
  for (const period of approvalPeriods) {
    await classifier.run({ scope: 'department', ref: context.departmentId, period }, ctx)
    // 05/shutdown's May 10 record set intentionally carries an over-24-hour person-day
    // review. The live readiness gate must not sign it; preserve the corpus's downstream
    // payroll/shutdown witness as explicit legacy approved data through ownerPool.
    const legacyShutdownDate = unit.ref === '05/shutdown' && period === '2026-05'
      ? '2026-05-10'
      : null
    await completeDepartmentDaysFixture({
      departmentId: context.departmentId,
      yearMonth: period,
      // Corpus attendance comes from its declared day grid; do not infer a worked day
      // from roster coverage when a source cell is blank.
      materializeMissingAttendance: false,
      ...(legacyShutdownDate ? { unsignedDates: [legacyShutdownDate] } : {}),
    })
    if (legacyShutdownDate) {
      const { rows: sheets } = await ownerPool().query<{ id: string }>(
        `SELECT id FROM daily_sheet
          WHERE department_id = $1 AND sheet_date = $2::date`,
        [context.departmentId, legacyShutdownDate],
      )
      const dailySheetId = sheets[0]?.id
      if (!dailySheetId) throw new Error(`05/shutdown legacy witness has no daily sheet for ${legacyShutdownDate}`)
      await seedLegacyCompletedApproval(dailySheetId)
    }
  }
  let started: { run_id: string }
  try {
    started = await runService.start(startInput, ctx)
  } catch (error) {
    // An ENGINE failure (not a seeding one) must still produce a report: the failed run is
    // named, every expected cell reads '0', and the diff shows the missing money. The defect
    // is recorded as a note for the burn-down (see `premiums.ts` — non-quantized exact_amount).
    const { rows } = await ownerPool().query<{ id: string }>(
      "SELECT id FROM payroll_run WHERE status = 'failed' ORDER BY id DESC LIMIT 1",
    )
    const failedRunId = rows[0]?.id ?? '__run_failed__'
    const collected = await collectRunLines(unit, context, failedRunId)
    return {
      runId: failedRunId,
      period: unit.profile.period,
      lines: collected.lines,
      notes: [`RUN FAILED at start: ${String(error)}`, ...collected.notes],
      failure: `RUN FAILED at start: ${String(error)}`,
    }
  }
  const negativeNetCarryForwards = await applyCorpusNegativeNetCarryForwards(
    unit,
    context,
    started.run_id,
    ctx,
  )
  if (negativeNetCarryForwards.length > 0) {
    // BR-9e applies a decision on a fresh payment version. The halted source run stays in
    // history; the new sequence consumes the applied RC-P08 decision and can be frozen.
    started = await runService.start(startInput, ctx)
  }
  const collected = await collectRunLines(unit, context, started.run_id)
  const notes = [...collected.notes]
  for (const decision of negativeNetCarryForwards) {
    notes.push(
      `negative net decision · ${decision.personKey}: applied RC-P08 carry-forward of ${decision.amount}; ` +
      'the workbook records a negative net payable, PD-578 carries the exact debt to the next open month, ' +
      'and PD-440/INV-12 keep this month’s payable at zero',
    )
  }
  return {
    runId: started.run_id,
    period: unit.profile.period,
    lines: collected.lines,
    notes,
    ...(negativeNetCarryForwards.length === 0 ? {} : { negativeNetCarryForwards }),
  }
}

/**
 * A negative workbook `net_payable` records an amount owed by the employee, not money the
 * product may pay out. In phosphate BQ is −59.62 against the exact −59.6250 slip net; the
 * BR-9e outcome that preserves that customer treatment is RC-P08 carry-forward. PD-578
 * posts +X now (net 0) and an active −X obligation in the next open month. The residual
 * negative BQ is reported as (c) under PD-440/INV-12; the harness never clears the halt by
 * writing payroll rows directly.
 */
async function applyCorpusNegativeNetCarryForwards(
  unit: CorpusUnit,
  context: LoadedInputs,
  runId: string,
  proposer: HarnessWriteContext,
): Promise<Array<{ personKey: string; amount: string }>> {
  const { rows: halted } = await ownerPool().query<{
    person_id: string
    period_ref: string
    net: string
  }>(
    `SELECT p.person_id, trim(p.period_ref::text) AS period_ref, SUM(p.net)::text AS net
       FROM payslip p
      WHERE p.payroll_run_id = $1 AND p.halt_reason = 'negative_net'
      GROUP BY p.person_id, p.period_ref
     HAVING SUM(p.net) < 0
      ORDER BY p.person_id, p.period_ref`,
    [runId],
  )
  if (halted.length === 0) return []

  const netPayableColumn = Object.entries(unit.profile.column_map)
    .find(([, mapped]) => mapped === 'net_payable')?.[0]
  if (!netPayableColumn) {
    throw new Error(`${unit.ref}: negative-net decision needs a mapped workbook net_payable column`)
  }
  const personKeyById = new Map(
    Object.entries(context.months).map(([personKey, month]) => [month.person.id, personKey]),
  )
  await loadPayrollReasonCodes()
  const { rows: reasonRows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND system_key = 'payroll.negative_net.carry_forward'`,
    [context.entity.id],
  )
  const reason = reasonRows[0]
  if (!reason) throw new Error(`${unit.ref}: seeded payroll reason RC-P08 is missing`)

  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'corpus-harness')
     ON CONFLICT (id) DO NOTHING`,
    [HARNESS_APPROVER_CTX.actorId],
  )
  const approver: HarnessWriteContext = { ...HARNESS_APPROVER_CTX, legalEntityId: context.entity.id }
  const overrides = createPayrollOverrideService()
  const carryForwards: Array<{ personKey: string; amount: string }> = []

  for (const row of halted) {
    const personKey = personKeyById.get(row.person_id)
    if (!personKey) throw new Error(`${unit.ref}: negative-net person ${row.person_id} is outside the corpus fixture`)
    const fileNetText = unit.expected.cells[`${personKey}:${netPayableColumn}`]
    if (fileNetText === undefined) {
      throw new Error(`${unit.ref}: ${personKey} has no expected ${netPayableColumn} net-payable cell`)
    }
    const fileNet = new Dec(fileNetText)
    const sourceNet = new Dec(row.net)
    const amount = sourceNet.abs()
    // BQ is a two-decimal bank figure; the engine's source net and carry obligation remain
    // exact at four decimals. A one-cent ceiling admits that workbook rounding only.
    if (
      !fileNet.isNegative() ||
      !sourceNet.isNegative() ||
      !fileNet.abs().sub(amount).abs().lte('0.01')
    ) {
      throw new Error(
        `${unit.ref}: no PD-578 carry-forward matches ${personKey}'s file net ${fileNetText} ` +
        `and engine negative net ${row.net}; review the workbook treatment instead of clearing the halt`,
      )
    }

    const proposal = await overrides.propose(
      {
        subject: { person_id: row.person_id, period_ref: row.period_ref },
        applied_value: amount.toString(),
        reason_code_id: reason.id,
        note:
          `Corpus ${unit.ref}: the workbook's negative net payable is a recoverable employee balance; ` +
          'carry the exact amount to the next open month (PD-578), not as a negative bank payment (PD-440).',
      },
      proposer,
    )
    await overrides.approve(proposal.id, approver)
    await overrides.apply(proposal.id, proposer)
    carryForwards.push({ personKey, amount: amount.toString() })
  }
  return carryForwards
}

/**
 * PD-401 item 5 / PD-414 ruling 1: `exceptions.json` is loaded AFTER the run, because the
 * override's subject is a REAL `payslip_line`. EVERY exception class the diff buckets (a)
 * is now proposed → approved (by a SECOND actor) → applied BEFORE the diff:
 *
 *   · a column that maps to a line the run produced is overridden on `{payslip_line}`;
 *   · a money cell whose line the run never produced is a NEW line of that type
 *     (`{payslip_line_new: {payslip_id, line_type}}`) — the service's ledger/insert path;
 *   · a `Friday!…` manual COMPONENT slot on an hour line is NOT a whole-line value (the
 *     Friday cells are the six weekly slots, the salary column is their sum), so it stays
 *     `accepted` and is reported — never used to overwrite a line with one slot's hours;
 *   · a `خاصة`/declared-region hour cell with no line (an unproduced leave column) stays
 *     `accepted` — no money line can be invented for an hours column.
 *   · a manual `advance_repayment` cell that differs from whole scheduled instalments is
 *     recorded as a declared delta; the harness never applies a partial ledger override.
 *
 * The payment run remains completed but unfrozen while these inputs are applied. After the
 * override pass, this function freezes that run, assembles/settles every person from the
 * frozen payment version, and re-collects lines so the diff reads post-override amounts and
 * the corresponding settled net_payable.
 */
export async function loadExceptions(
  unit: CorpusUnit,
  entity: CorpusEntity,
  run: CorpusRun,
  context: LoadedInputs,
): Promise<LoadedException[]> {
  const service = createPayrollOverrideService()
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'CORPUS-MANUAL-CELL' })
  // approve writes `payslip_line.override_actor_id` (the approver), so the second actor must
  // be a real `user_account` before the first override lands (FK
  // `payslip_line_override_actor_id_fkey`; `start` only ensures the proposer).
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'corpus-harness')
     ON CONFLICT (id) DO NOTHING`,
    [HARNESS_APPROVER_CTX.actorId],
  )
  const proposer: HarnessWriteContext = { ...HARNESS_CTX, legalEntityId: entity.id }
  const approver: HarnessWriteContext = { ...HARNESS_APPROVER_CTX, legalEntityId: entity.id }
  const loaded: LoadedException[] = []
  const advanceRepaymentFileDeltas = new Map<string, { delta: string; reason: string }>()

  for (const exception of unit.exceptions.exceptions) {
    // A `Friday!…` cell is one of the six weekly component slots, not the salary column's
    // whole value; it is a declared input the engine cannot be handed as a line override.
    const isComponentSlot = exception.cell.startsWith('Friday!')
    // PD-435: a `محذوفة` cell is a DELETED formula, not a hand-typed decision (BR-16 covers
    // typed cells): the produced line stands and the diff buckets the cell (b) when a row's
    // figure matches, else (c) «deleted formula». Never propose/approve/apply.
    if (exception.kind === 'محذوفة') {
      loaded.push({
        exception,
        outcome: 'accepted',
        overrideId: null,
        message: 'deleted formula — the produced line stands (PD-435)',
      })
      continue
    }
    if (exception.file_value === null || exception.file_value === undefined) {
      loaded.push({ exception, outcome: 'unmatched', overrideId: null, message: 'no file value to apply' })
      continue
    }
    const mapped = unit.profile.column_map[exception.column]
    const mappedType = typeof mapped === 'string' ? mapped : null
    // PD-430 ruling 3: an exception's explicit `line_type` wins over `column_map`, so a
    // فروقات cell on a `{line_type: null}` column (or a hand-typed GROSS) is reproducible.
    const lineType = exception.line_type ?? mappedType
    if (lineType === null || lineType === undefined || SLIP_TOTAL_LINE_TYPES.has(lineType)) {
      loaded.push({
        exception,
        outcome: 'accepted',
        overrideId: null,
        message: `column ${exception.column} maps to no payslip_line — declared, not overridden`,
      })
      continue
    }
    const month = context.months[exception.person_key]
    const declared = exception.source === 'declared_region' || exception.kind === 'خاصة'
    // PD-430 ruling 1: a report `يدوية` cell with a NON-ZERO file value is reproducible even
    // with no produced line; `محذوفة` (a deleted formula) and zero values stay unmatched.
    const handTyped =
      exception.kind === 'يدوية' &&
      exception.file_value !== null &&
      !new Dec(exception.file_value).isZero()
    // PD-430 ruling 2: a declared/يدوية cell on a SHARED money line type is reproduced as a
    // `payslip_line_new` (the sibling columns are diffed as one Σ row). When the run ALREADY
    // produced the shared line, a new line would double it — the cell stays accepted, as
    // PD-414 ruling 1 had it.
    const sharedType = !lineTypeIsUnique(unit, lineType)
    const line = month ? await findLine(run.runId, month.person.id, lineType) : null
    if (
      line?.lineType === 'advance_repayment' &&
      line.hourClass === null &&
      columnMeasure(unit.ref, exception.column) !== 'hours'
    ) {
      const siblings = await sumLinesOfType(run.runId, month!.person.id, lineType)
      const sharedColumns = sharedMoneyColumns(unit, lineType)
      const repaymentColumns = sharedColumns.includes(exception.column) ? sharedColumns : [exception.column]
      const fileRepayment = repaymentColumns.reduce(
        (total, column) => {
          const fileException = unit.exceptions.exceptions.find(
            (candidate) =>
              candidate.person_key === exception.person_key &&
              candidate.column === column &&
              candidate.file_value !== null &&
              candidate.file_value !== undefined,
          )
          const value =
            fileException?.file_value ?? unit.expected.cells[`${exception.person_key}:${column}`]
          return value === undefined || value === '' ? total : total.add(value)
        },
        new Dec(0),
      )
      const repaymentDelta = siblings.total.sub(fileRepayment)
      if (repaymentDelta.abs().gt(Dec.max('1', siblings.total.abs(), fileRepayment.abs()).mul('1e-9'))) {
        const reason = recordAdvanceRepaymentFileDelta(
          run,
          exception.person_key,
          repaymentColumns,
          siblings.total,
          fileRepayment,
          repaymentDelta,
        )
        if (reason !== null) advanceRepaymentFileDeltas.set(exception.person_key, { delta: repaymentDelta.toString(), reason })
        loaded.push({
          exception,
          outcome: 'accepted',
          overrideId: null,
          message:
            `manual repayment ${fileRepayment} differs from scheduled whole instalments ${siblings.total}; ` +
            'the engine keeps the scheduled amount and PD-394 carries any amount it cannot recover',
        })
        continue
      }
    }
    if (
      declared &&
      line !== null &&
      lineType === 'leave_pay' &&
      columnMeasure(unit.ref, exception.column) === 'hours'
    ) {
      loaded.push({
        exception,
        outcome: 'accepted',
        overrideId: null,
        message: `hours cell ${exception.column} cannot override the monetary leave_pay line`,
      })
      continue
    }
    if (sharedType && line !== null) {
      loaded.push({
        exception,
        outcome: 'accepted',
        overrideId: null,
        message: `column ${exception.column} shares ${lineType} with another column — a declared manual cell cannot pick one line's value`,
      })
      continue
    }
    try {
      if (line !== null) {
        // 18 Sep 2026 (shutdown AR15): the run may carry SEVERAL lines of the type (two
        // seeded advances, 20 + 50) and the ledger cell is the column's TOTAL (70). A cell
        // the run already reproduced by rule is not overridden at all; a cell that differs
        // is applied to the FIRST line so that the column's Σ equals the file (the other
        // lines stay what the rule made them). Money lines only — an hour-class line keeps
        // the single-line path below.
        if (line.hourClass === null && columnMeasure(unit.ref, exception.column) !== 'hours') {
          const siblings = await sumLinesOfType(run.runId, month!.person.id, lineType)
          const target = new Dec(exception.file_value)
          if (siblings.total.sub(target).abs().lte(Dec.max('1', target.abs()).mul('1e-9'))) {
            loaded.push({
              exception,
              outcome: 'accepted',
              overrideId: null,
              message: `column ${exception.column}: the run's ${lineType} lines already sum to the file's ${exception.file_value} — nothing to override`,
            })
            continue
          }
          if (siblings.count > 1) {
            const others = siblings.total.sub(new Dec(line.exactAmount))
            const proposed = await service.propose(
              {
                subject: { payslip_line: line.id },
                applied_value: target.sub(others).toString(),
                reason_code_id: reasonCodeId,
                note: `corpus exception ${exception.cell} (${exception.kind}) — the column's total over ${siblings.count} ${lineType} lines`,
              },
              proposer,
            )
            await service.approve(proposed.id, approver)
            await service.apply(proposed.id, approver)
            loaded.push({ exception, outcome: 'applied', overrideId: proposed.id })
            continue
          }
        }
        if (isComponentSlot && line.hourClass !== null) {
          loaded.push({
            exception,
            outcome: 'accepted',
            overrideId: null,
            message: `Friday component slot on an hour line (${line.hourClass}) — not a whole-line value`,
          })
          continue
        }
        // PD-416 ruling 4: a money-measured column on an hour-class line is converted to
        // the line's displayed unit (hours) — never applied as a bare JOD count.
        let appliedValue = exception.file_value
        if (line.hourClass !== null && columnMeasure(unit.ref, exception.column) !== 'hours') {
          const hours = moneyToDisplayedHours(line, exception.file_value)
          if (hours === null) {
            loaded.push({
              exception,
              outcome: 'accepted',
              overrideId: null,
              message: `column ${exception.column} is money on an hour-class ${line.lineType} line with no convertible rate — declared, not overridden`,
            })
            continue
          }
          // A money-valued special cell can only override an hour-class line when its
          // inverse price lands on an integer number of stored seconds. Otherwise the
          // override service's Hours.fromDecimalHours correctly rejects it; retain the
          // rule-priced line and report the special cell as accepted, not as an error.
          const targetSeconds = new Dec(hours).mul(3600)
          if (!targetSeconds.isInteger()) {
            loaded.push({
              exception,
              outcome: 'accepted',
              overrideId: null,
              message:
                `column ${exception.column} money value ${exception.file_value} requires ${hours} hours ` +
                `(${targetSeconds} seconds) on ${line.lineType}; the quantity is not a whole number ` +
                'of seconds, so the rule-priced line remains unchanged',
            })
            continue
          }
          appliedValue = hours
        }
        const proposed = await service.propose(
          {
            subject: { payslip_line: line.id },
            applied_value: appliedValue,
            reason_code_id: reasonCodeId,
            note: `corpus exception ${exception.cell} (${exception.kind})`,
          },
          proposer,
        )
        await service.approve(proposed.id, approver)
        await service.apply(proposed.id, approver)
        loaded.push({ exception, outcome: 'applied', overrideId: proposed.id })
        continue
      }
      // No line produced. A DECLARED or hand-typed money cell becomes a NEW line of its
      // mapped (or explicit) type; an hour cell has no line-level subject the service can
      // invent (its value is hours); a report-table `محذوفة` cell is never invented.
      const measure = columnMeasure(unit.ref, exception.column)
      const payslipId = month ? await findPayslipId(run.runId, month.person.id) : null
      if ((declared || handTyped) && measure === 'money' && payslipId !== null) {
        // PD-430 ruling 3: a NEGATIVE فروقات cell is a deduction stored positive.
        let appliedValue = exception.file_value
        if (lineType === 'difference_negative' && new Dec(appliedValue).isNegative()) {
          appliedValue = new Dec(appliedValue).abs().toString()
        }
        const proposed = await service.propose(
          {
            subject: {
              payslip_line_new: { payslip_id: payslipId, line_type: lineType },
            },
            applied_value: appliedValue,
            reason_code_id: reasonCodeId,
            note: `corpus exception ${exception.cell} (${exception.kind}) — new ${lineType} line`,
          },
          proposer,
        )
        await service.approve(proposed.id, approver)
        await service.apply(proposed.id, approver)
        loaded.push({ exception, outcome: 'applied', overrideId: proposed.id })
        continue
      }
      loaded.push({
        exception,
        outcome: declared || handTyped ? 'accepted' : 'unmatched',
        overrideId: null,
        message: `no ${lineType} line for ${exception.person_key} (${measure} cell) — not overridden`,
      })
    } catch (error) {
      loaded.push({ exception, outcome: 'error', overrideId: null, message: String(error) })
    }
  }

  const acceptedDeltas = new Map(
    run.lines
      .filter((line) => line.accepted_reason !== undefined && line.accepted_delta !== undefined)
      .map((line) => [`${line.person_key}|${line.column_code}`, {
        accepted_reason: line.accepted_reason!,
        accepted_delta: line.accepted_delta!,
      }] as const),
  )

  // PD-656: apply all corpus inputs before freezing; settlement selectors now accept only
  // frozen payment versions. No settlement exists yet, so assemble every person once from
  // the final post-override slips instead of trying to reopen one after it was settled.
  if (run.failure === undefined) {
    const settlementService = createSettlementService()
    const runService = createPayrollRunService()
    const settleCtx: HarnessWriteContext = { ...HARNESS_CTX, legalEntityId: entity.id }
    let frozen = false
    try {
      await runService.freeze(run.runId, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, settleCtx)
      frozen = true
    } catch (error) {
      const { rows: statusRows } = await ownerPool().query<{
        status: string
        halt_reasons: unknown
      }>('SELECT status, halt_reasons FROM payroll_run WHERE id = $1', [run.runId])
      const status = statusRows[0]
      run.notes.push(
        `freeze failed after corpus overrides (${status?.status ?? 'missing'}; ` +
        `halt_reasons=${JSON.stringify(status?.halt_reasons ?? null)}): ${String(error)}`,
      )
    }
    if (frozen) {
      for (const [personKey, month] of Object.entries(context.months)) {
        try {
          await settleAfterOverride(settlementService, settleCtx, context, month.person.id, run.runId)
        } catch (error) {
          run.notes.push(`settle failed · ${personKey}: ${String(error)}`)
        }
      }
    }
  }

  const collected = await collectRunLines(unit, context, run.runId)
  const recollectedLines = preserveMonthlyCarryPrecisionBudgets(run.lines, collected.lines)
  const collectedKeys = new Set(recollectedLines.map((line) => `${line.person_key}|${line.column_code}`))
  const collectedLines = recollectedLines.map((line) => {
    const accepted = acceptedDeltas.get(`${line.person_key}|${line.column_code}`)
    if (accepted !== undefined) return { ...line, ...accepted }
    const repayment = advanceRepaymentFileDeltas.get(line.person_key)
    if (
      repayment === undefined ||
      line.no_slip === true ||
      line.halt_reason !== undefined ||
      lineTypeOfColumn(unit, line.column_code) !== 'net_payable'
    ) return line
    const fileNet = line.expected ?? unit.expected.cells[`${line.person_key}:${line.column_code}`]
    if (fileNet === undefined) return line
    const systemNet = new Dec(line.exact_amount)
    const expectedNet = new Dec(fileNet)
    const netDelta = systemNet.sub(expectedNet)
    const tolerance = Dec.max('1', systemNet.abs(), expectedNet.abs()).mul('1e-9')
    // Settlement stores net payable at 2 dp; match the repayment delta within that known
    // display cut so an unrelated net defect remains in bucket (d).
    if (netDelta.add(repayment.delta).abs().gt(new Dec('0.01').add(tolerance))) return line
    return { ...line, accepted_reason: repayment.reason, accepted_delta: netDelta.toString() }
  })
  for (const line of run.lines) {
    if (
      line.line_type === 'advance_repayment' &&
      line.accepted_reason !== undefined &&
      line.accepted_delta !== undefined &&
      !collectedKeys.has(`${line.person_key}|${line.column_code}`)
    ) collectedLines.push(line)
  }
  run.lines = collectedLines
  // KEEP `runUnit`'s notes (settle failures, run failures): the re-collection replaces the
  // LINES (post-override), not the bookkeeping — a dropped settle failure hides the reason
  // a `net_payable` cell reads 0.
  run.notes = [...new Set([...run.notes, ...collected.notes])]
  return loaded
}

/**
 * PD-656: assemble a person's settlement after the corpus overrides have been applied and
 * the payment run has frozen. `assemble` then reads the run's final slips through the
 * frozen-payment selector; the harness never changes slip status directly.
 */
async function settleAfterOverride(
  service: ReturnType<typeof createSettlementService>,
  ctx: HarnessWriteContext,
  context: LoadedInputs,
  personId: string,
  _runId: string,
): Promise<void> {
  const assembled = await service.assemble(
    context.cycleId
      ? { pay_cycle_id: context.cycleId, person_id: personId }
      : { period: context.period, person_id: personId },
    ctx,
  )
  await service.settle(assembled.settlement.id, ctx)
}

/** A `payslip_line` the exception's override lands on, with the fields `reprice()` reads. */
type OverrideLine = {
  id: string
  hourClass: string | null
  lineType: string
  quantitySeconds: number | null
  unitRate: string | null
  exactAmount: string
}

/** The person's first line of a line_type in the run (deterministic; a cycle has two halves). */
/** The Σ and count of a person's money lines of one type in the run (several advances → several lines). */
async function sumLinesOfType(runId: string, personId: string, lineType: string): Promise<{ total: DecValue; count: number }> {
  const { rows } = await ownerPool().query<{ total: string; count: string }>(
    `SELECT COALESCE(SUM(l.exact_amount), 0)::text AS total, COUNT(l.id)::text AS count
       FROM payslip_line l
       JOIN payslip p ON p.id = l.payslip_id
      WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = $3`,
    [runId, personId, lineType],
  )
  return { total: new Dec(rows[0]?.total ?? '0'), count: Number(rows[0]?.count ?? 0) }
}

async function findLine(runId: string, personId: string, lineType: string): Promise<OverrideLine | null> {
  const { rows } = await ownerPool().query<{
    id: string
    hour_class: string | null
    line_type: string
    quantity_seconds: number | null
    unit_rate: string | null
    exact_amount: string
  }>(
    `SELECT l.id, l.hour_class, l.line_type, l.quantity_seconds,
            l.unit_rate::text AS unit_rate, l.exact_amount::text AS exact_amount
       FROM payslip_line l
       JOIN payslip p ON p.id = l.payslip_id
      WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = $3
      ORDER BY l.sequence, l.id
      LIMIT 1`,
    [runId, personId, lineType],
  )
  const row = rows[0]
  return row
    ? {
        id: row.id,
        hourClass: row.hour_class,
        lineType: row.line_type,
        quantitySeconds: row.quantity_seconds,
        unitRate: row.unit_rate,
        exactAmount: row.exact_amount,
      }
    : null
}

/** The premium lines reprice as pure products `hours × unit_rate` (service.ts:240). */
const PREMIUM_OVERRIDE_LINES: ReadonlySet<string> = new Set(['overtime', 'rest_day_work', 'holiday_work'])

/**
 * PD-416 ruling 4 (PD-411): an override's applied value is stated in the LINE's displayed
 * unit — HOURS for an hour-class line, money for every other. A corpus exception is keyed
 * on a WORKBOOK column, whose unit is the column's: a MONEY cell (`AV`/`AW`/`AY`, the JOD
 * columns) that maps to an hour-class line must be converted to hours before the service
 * sees it, or a file's 627.27 JOD is applied as 627.27 HOURS and inflates the line 2.5×.
 * The conversion inverts `reprice()`'s own arithmetic (service.ts:252-270): premium lines
 * are pure products (scale by M/oldExact), every other hour line moves by Δhours × rate.
 */
function moneyToDisplayedHours(line: OverrideLine, money: string): string | null {
  if (line.quantitySeconds === null || line.quantitySeconds <= 0) return null
  const oldHours = new Dec(line.quantitySeconds).div(3600)
  const oldExact = new Dec(line.exactAmount)
  const target = new Dec(money)
  if (PREMIUM_OVERRIDE_LINES.has(line.lineType)) {
    if (oldExact.isZero()) return null
    return oldHours.mul(target).div(oldExact).toString()
  }
  if (line.unitRate === null || new Dec(line.unitRate).isZero()) return null
  const delta = target.sub(oldExact)
  return oldHours.add(delta.div(line.unitRate)).toString()
}

/** The person's payslip in the run (the anchor a NEW line is inserted on). */
async function findPayslipId(runId: string, personId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM payslip
      WHERE payroll_run_id = $1 AND person_id = $2
      ORDER BY id LIMIT 1`,
    [runId, personId],
  )
  return rows[0]?.id ?? null
}

/**
 * PD-430 ruling 2: the columns of a line type that are diffed as ONE money Σ row —
 * several money columns mapping to the same type (`BL`/`BM` → advance_repayment; golden
 * `BK`/`BL`). Leave columns are excluded (their own type split, PD-412/PD-433) and a
 * `COLUMN_LINES` column is a different mechanism (PD-408 ruling 3).
 */
function sharedMoneyColumns(unit: CorpusUnit, lineType: string): string[] {
  // Only `advance_repayment` (BL/BM, golden BK/BL) is a genuine split of ONE line into
  // sibling columns. `allowance_general`'s BA/BD are the SAME cell mirrored, so a Σ would
  // double it; every other shared type is an hours/money pair (AM/AV) or a `COLUMN_LINES`
  // aggregate — not this mechanism.
  if (lineType !== 'advance_repayment') return []
  const columns: string[] = []
  for (const [code, mapped] of Object.entries(unit.profile.column_map)) {
    if (typeof mapped !== 'string' || mapped !== lineType) continue
    if (columnLineTypes(unit.ref, code) !== undefined) continue
    if (columnMeasure(unit.ref, code) !== 'money') continue
    columns.push(code)
  }
  return columns.toSorted()
}

/**
 * PD-414 ruling 1 / PD-430 ruling 2: a manual cell can only be a line-level override when
 * its column is the ONLY money column mapped to that line type; on a shared type the cell
 * is a `payslip_line_new` and the columns are diffed as one Σ row.
 */
function lineTypeIsUnique(unit: CorpusUnit, lineType: string): boolean {
  return sharedMoneyColumns(unit, lineType).length <= 1
}

/* ────────────────────────────────────────────────────────────── the diff */

export type DiffBucket = 'a' | 'b' | 'c' | 'd'

export type CellDifference = {
  person_key: string
  column_code: string
  line_type: string
  measure: 'money' | 'hours'
  file: string
  system: string
  delta: string
  bucket: DiffBucket
  matched_row?: number
  /**
   * PD-427: a row that CLAIMED the difference (by unit + line_type) but whose per-person
   * figure did not match — the report prints `claimed row N, derived F, observed Δ`.
   */
  claimed_row?: number
  /** PD-427: the figure the claimed row derived from the fixture (null when none exists). */
  derived_figure?: string | null
  /** PD-440: the person's slip halted with this reason; a `net_payable` row is then (c) when its components are explained. */
  halt_reason?: string
  /** PD-408 ruling 1: the column codes whose bucketed deltas explain this total row. */
  explained_by?: string[]
  /** PD-408 ruling 1: the unexplained residual beside the explained part. */
  residual?: string
  /**
   * PD-416 ruling 1: the cell was bucketed (c) «display precision» because |Δ| is below
   * the cell's own INV-6 scale — `0.0001` on a 4-dp line/total, `0.01` on the 2-dp
   * `net_payable`. The file keeps the spreadsheet's binary float; the engine cuts.
   */
  precision_scale?: string
  /** PD-408 ruling 1: the person's money line count, for a total's per-line 4-dp budget. */
  line_count?: number
  /** Ruling 5 (T27-C4): the accepted difference's formula-level reason, for the (c) section. */
  reason?: string
}

export type DiffResult = { unit: string; run_id: string; differences: CellDifference[] }

export type ExpectedDelta = {
  row: number
  /** The single unit a row measures (kept on all rows but row 10). */
  unit?: string
  /** PD-429: a row measured on several units (`row 10` on every ÷248 shifts unit). */
  units?: string[]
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

/** PD-429: a row applies to a unit through `unit` or `units[]`. */
function rowAppliesToUnit(row: ExpectedDelta, ref: string): boolean {
  return row.unit === ref || (row.units?.includes(ref) ?? false)
}

const EXPECTED_DELTAS = JSON.parse(
  readFileSync(fileURLToPath(new URL('./expected-deltas.json', import.meta.url)), 'utf8'),
) as ExpectedDelta[]

/** PD-427: the columns of a merged Σ row (`BL+BM`) or the single column itself. */
function siblingColumns(columnCode: string): string[] {
  return columnCode.includes('+') ? columnCode.split('+') : [columnCode]
}

/** PD-430 ruling 2: an exception on any sibling makes a merged Σ row (a). */
function exceptionFor(unit: CorpusUnit, personKey: string, columnCode: string): CorpusException | undefined {
  const columns = siblingColumns(columnCode)
  return unit.exceptions.exceptions.find(
    (entry) => entry.person_key === personKey && columns.includes(entry.column),
  )
}

/** PD-435: the (c) reason for a deleted-formula cell. */
function deletedFormulaReason(entry: CorpusException): string {
  return `deleted formula: SALARY!${entry.cell} reads 0, the ledger's rule value is ${entry.rule_value ?? '—'} (${entry.source} §…)`
}

/** PD-431: the accepted_differences entry naming a `{person, column}`, if any. */
function acceptedDifferenceFor(unit: CorpusUnit, personKey: string, columnCode: string) {
  const columns = siblingColumns(columnCode)
  return unit.profile.accepted_differences.find(
    (entry) => isRecord(entry) && entry.person_key === personKey && columns.includes(String(entry.column)),
  )
}

/**
 * PD-427: the derivation's per-person (and per-column) figure for a row. A merged Σ row
 * sums its siblings' figures; a person-wide entry (no column) is the fallback.
 */
function figureForRow(unit: CorpusUnit, row: number, personKey: string, columnCode: string): string | null {
  const index = derivations.derivedFigures(unit)
  if (columnCode.includes('+')) {
    let sum = new Dec(0)
    for (const column of siblingColumns(columnCode)) {
      const figure = index.get(`${row}|${personKey}|${column}`)
      if (figure === undefined) return null
      sum = sum.add(figure)
    }
    return sum.toString()
  }
  const direct = index.get(`${row}|${personKey}|${columnCode}`)
  if (direct !== undefined) return direct
  return index.get(`${row}|${personKey}|`) ?? null
}

/** PD-427/PD-416: the cell's INV-6 budget — 0.01 on `net_payable`, `0.0001 × line_count` on `gross`/`net`, 1e-9 relative on a line. */
function withinBudget(observed: DecValue, figure: string, lineType: string, lineCount: number | undefined): boolean {
  const target = new Dec(figure)
  const gap = observed.sub(target).abs()
  if (lineType === 'net_payable') return gap.lte('0.01')
  if (lineType === 'gross' || lineType === 'net') {
    return gap.lte(new Dec('0.0001').mul(lineCount ?? 1))
  }
  return gap.lte(Dec.max('1', observed.abs(), target.abs()).mul('1e-9'))
}

/**
 * Every difference lands in exactly one bucket (spec §6.4): (a) an exception the system
 * reproduced as a flagged override; (b) one of the ten expected deltas VERIFIED to the
 * figure (PD-427); (c) a documented accepted difference; (d) a defect.
 *
 * PD-427: a row that merely CLAIMS a difference by unit + line_type is not (b) — its
 * per-person (per-column) figure derived from the fixture must equal the observed delta
 * within the cell's INV-6 budget. A failed claim is (d) carrying the claimed row, the
 * derived figure and the observed delta.
 */
type BucketResult = {
  bucket: DiffBucket
  matched_row?: number
  claimed_row?: number
  derived_figure?: string | null
  reason?: string
}

function bucketFor(
  unit: CorpusUnit,
  personKey: string,
  columnCode: string,
  lineType: string,
  delta: DecValue,
  lineCount: number | undefined,
  matchedRow?: number,
): BucketResult {
  // PD-435: a `محذوفة` cell is never (a) — the deleted formula is not a hand-typed decision
  // (BR-16 covers typed cells). PD-430 ruling 2: any OTHER ledger entry on the cell is (a).
  const entry = exceptionFor(unit, personKey, columnCode)
  if (entry && entry.kind !== 'محذوفة') return { bucket: 'a' }

  // PD-435: order is (b) first, then a `محذوفة` cell's own reason, then
  // `accepted_differences`, then (d) — applied at EVERY point this function is about to
  // give up on a cell (a claimed row with no matching figure, a synthetic row's own
  // named derivation, the row-11 advance check, or no candidate row at all). Golden's
  // three يوميات rest-day rows (PD-438) are exactly this: row 2 claims the cell (its
  // line_type is `rest_day_work`) but derives no figure for a daily-wage person, and the
  // extractor's own `accepted_differences` entry must still be reached, not shadowed by
  // the claim's fallthrough to (d).
  const unresolved = (claimedRow?: number, derivedFigure?: string | null): BucketResult => {
    if (entry) return { bucket: 'c', reason: deletedFormulaReason(entry) }
    if (acceptedDifferenceFor(unit, personKey, columnCode)) return { bucket: 'c' }
    return { bucket: 'd', claimed_row: claimedRow, derived_figure: derivedFigure }
  }

  // PD-414 ruling 3: a synthetic row names its derivation row directly; still verified.
  if (matchedRow !== undefined) {
    const figure = figureForRow(unit, matchedRow, personKey, columnCode)
    if (figure !== null && withinBudget(delta, figure, lineType, lineCount)) {
      return { bucket: 'b', matched_row: matchedRow, derived_figure: figure }
    }
    return unresolved(matchedRow, figure)
  }

  // PD-427: candidate rows by unit + line_type; the first whose figure matches wins.
  const claims = EXPECTED_DELTAS.filter(
    (row) => rowAppliesToUnit(row, unit.ref) && row.line_types.some((type) => type === lineType),
  )
  if (claims.length > 0) {
    // Row 7 (the shutdown SS coverage nobody ever computed) is bucket (c) «until the owner
    // confirms» — never (b) and never (d); the report carries the row's own note.
    const unconfirmed = claims.find((row) => row.row === 7)
    if (unconfirmed) return { bucket: 'c', claimed_row: 7, reason: unconfirmed.expected.note }
    let claimedRow = claims[0]!.row
    let claimedFigure: string | null = null
    for (const row of claims) {
      const figure = figureForRow(unit, row.row, personKey, columnCode)
      if (claimedFigure === null) {
        claimedRow = row.row
        claimedFigure = figure
      }
      if (figure !== null && withinBudget(delta, figure, lineType, lineCount)) {
        return { bucket: 'b', matched_row: row.row, derived_figure: figure }
      }
    }
    return unresolved(claimedRow, claimedFigure)
  }

  // PD-408 ruling 6 / PD-427: a formula-advance cell (row 11) is verified at `0 − file`.
  const advanceFigure = figureForRow(unit, 11, personKey, columnCode)
  if (advanceFigure !== null) {
    if (withinBudget(delta, advanceFigure, lineType, lineCount)) {
      return { bucket: 'b', matched_row: 11, derived_figure: advanceFigure }
    }
    return unresolved(11, advanceFigure)
  }

  return unresolved()
}

/**
 * Per person, per mapped column: `system = payslip_line.exact_amount` for intermediate
 * cells and `settlement.net_payable` for the bank-net column; tolerance
 * `abs(a − b) ≤ 1e-9 × max(1, |a|, |b|)` computed with `Dec` — NEVER a JS float (INV-5).
 */
/** The line_type a column maps to; a column that is not a line (`{line_type: null}`) or an unmapped one is `'unknown'`. */
export function lineTypeOfColumn(unit: CorpusUnit, columnCode: string): string {
  const listed = columnLineTypes(unit.ref, columnCode)
  if (listed !== undefined) return listed[0] ?? 'unknown'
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
    const fileText =
      line.expected !== undefined
        ? line.expected
        : unit.expected.cells[`${line.person_key}:${line.column_code}`]
    if (fileText === undefined) continue
    const system = new Dec(line.exact_amount)
    const file = new Dec(fileText)
    const delta = system.sub(file)
    const threshold = Dec.max('1', system.abs(), file.abs()).mul('1e-9')
    if (delta.abs().lte(threshold)) continue
    const lineType = line.line_type ?? lineTypeOfColumn(unit, line.column_code)
    // PD-431: a person the run gave no slip is (d) UNLESS an accepted entry names the
    // cell — then (c) with its reason. Never (b). PD-403 ruling 4 still wins otherwise.
    const acceptedEntry = acceptedDifferenceFor(unit, line.person_key, line.column_code)
    const acceptedDeltaMatches =
      line.accepted_delta === undefined || delta.sub(line.accepted_delta).abs().lte(threshold)
    const matched: {
      bucket: DiffBucket
      matched_row?: number
      claimed_row?: number
      derived_figure?: string | null
      reason?: string
    } = line.accepted_reason !== undefined && acceptedDeltaMatches
      ? { bucket: 'c', reason: line.accepted_reason }
      : line.no_slip
        ? acceptedEntry
          ? { bucket: 'c', reason: isRecord(acceptedEntry) ? String(acceptedEntry.reason ?? '') : undefined }
          : { bucket: 'd' }
        : bucketFor(unit, line.person_key, line.column_code, lineType, delta, line.line_count, line.matched_row)
    const { bucket, matched_row, claimed_row, derived_figure, reason } = matched
    // PD-416 ruling 1: a money delta below the cell's own stated scale is (c) display
    // precision, applied AFTER the (a)/(b) matching (never stealing an expected delta).
    // INV-6 cuts the line at 4 dp; the 2-dp settlement `net_payable` is handled after the
    // totals are attributed (PD-434 needs the person's gross/net buckets first).
    let precisionScale: string | undefined
    if (
      bucket === 'd' &&
      !line.no_slip &&
      line.matched_row === undefined &&
      line.measure === 'money' &&
      lineType !== 'net_payable'
    ) {
      // A `gross`/`net` total is a Σ of lines each cut at INV-6's 4 dp, so its budget is
      // the per-line `0.0001 × line_count`; a single line is one 4-dp cut.
      const scale =
        (lineType === 'gross' || lineType === 'net') && line.line_count !== undefined
          ? new Dec('0.0001').mul(line.line_count)
          : new Dec('0.0001').mul(Math.max(1, line.monthly_carry_prior_truncated_line_count ?? 0))
      if (delta.abs().lt(scale)) {
        precisionScale = scale.toString()
        differences.push({
          person_key: line.person_key,
          column_code: line.column_code,
          line_type: lineType,
          measure: line.measure,
          file: fileText,
          system: line.exact_amount,
          delta: delta.toString(),
          bucket: 'c',
          precision_scale: precisionScale,
          ...(line.monthly_carry_prior_truncated_line_count === undefined
            ? {}
            : { monthly_carry_prior_truncated_line_count: line.monthly_carry_prior_truncated_line_count }),
          ...(line.line_count === undefined ? {} : { line_count: line.line_count }),
        })
        continue
      }
    }
    differences.push({
      person_key: line.person_key,
      column_code: line.column_code,
      line_type: lineType,
      measure: line.measure,
      file: fileText,
      system: line.exact_amount,
      delta: delta.toString(),
      bucket,
      ...(matched_row === undefined ? {} : { matched_row }),
      ...(claimed_row === undefined ? {} : { claimed_row }),
      ...(derived_figure === undefined ? {} : { derived_figure }),
      ...(line.line_count === undefined ? {} : { line_count: line.line_count }),
      ...(reason === undefined ? {} : { reason }),
      ...(line.halt_reason === undefined ? {} : { halt_reason: line.halt_reason }),
    })
  }
  // PD-408 ruling 1: attribute a `gross`/`net`/`net_payable` total to the SAME person's
  // already-bucketed component rows whose signed Σ equals its delta.
  attributeTotals(differences)
  // PD-434: a one-cent `net_payable` residual is display precision when the person's
  // `gross`/`net` rows carry no (d).
  applyNetPayablePrecision(differences)
  applyNegativeNetHalt(
    differences,
    new Map(run.negativeNetCarryForwards?.map(({ personKey, amount }) => [personKey, amount])),
  )
  return { unit: unit.ref, run_id: run.runId, differences }
}

/**
 * PD-440: a person the run halted `negative_net` has NO payable figure — the system
 * refuses to pay (INV-12 / BR-9d) where the file paid a net that only existed because its
 * deductions were dead. The `net_payable` row is (c) «negative net halt» PROVIDED every
 * other difference of the person is already bucketed (a)/(b)/(c); an unexplained component
 * keeps the row (d).
 */
function applyNegativeNetHalt(
  differences: CellDifference[],
  carryForwardByPerson: ReadonlyMap<string, string> = new Map(),
): void {
  const totalTypes = new Set(['gross', 'net', 'net_payable'])
  for (const difference of differences) {
    const carryAmount = carryForwardByPerson.get(difference.person_key)
    const carryForwardTotal = carryAmount !== undefined && totalTypes.has(difference.line_type)
    if (
      difference.bucket !== 'd' ||
      (difference.line_type !== 'net_payable' && !carryForwardTotal)
    ) continue
    if (difference.halt_reason !== 'negative_net' && carryAmount === undefined) continue
    const unexplained = differences.some(
      (other) =>
        other.person_key === difference.person_key &&
        other !== difference &&
        other.bucket === 'd' &&
        !(carryAmount !== undefined && totalTypes.has(other.line_type)),
    )
    if (unexplained) continue
    difference.bucket = 'c'
    difference.reason = carryAmount === undefined
      ? `negative net: the file paid ${difference.file} where the system's net is negative once the ` +
        'deductions the file skipped are posted — the person halts into review_queue(negative_net) ' +
        '(INV-12 / BR-9d) and the settlement carries no net_payable (PD-440)'
      : `negative net carry-forward: the file records ${difference.file}; RC-P08 adds ${carryAmount} ` +
        'to this run so the exact balance carries to the next open month while this month’s payable is zero ' +
        '(PD-578 / PD-440 / INV-12)'
  }
}

/**
 * PD-434: `|Δ| ≤ 0.01` on `net_payable` is display precision (the 4-dp line cuts move the
 * exact net across the 2-dp boundary) ONLY when none of the person's `gross`/`net`
 * differences is (d). A cent the line budgets do not explain stays (d).
 */
function applyNetPayablePrecision(differences: CellDifference[]): void {
  for (const difference of differences) {
    if (difference.bucket !== 'd' || difference.line_type !== 'net_payable') continue
    if (new Dec(difference.delta).abs().gt('0.01')) continue
    const grossNetDefect = differences.some(
      (other) =>
        other.person_key === difference.person_key &&
        (other.line_type === 'gross' || other.line_type === 'net') &&
        other.bucket === 'd',
    )
    if (grossNetDefect) continue
    difference.bucket = 'c'
    difference.precision_scale = '0.01'
  }
}

/** The slip/settlement totals PD-408 ruling 1 attributes; never components themselves. */
const TOTAL_LINE_TYPES: ReadonlySet<string> = new Set(['gross', 'net', 'net_payable'])

/**
 * PD-408 ruling 1. For every `gross`/`net`/`net_payable` row still in bucket (d), sum the
 * person's ALREADY-BUCKETED (a)/(b)/(c) component rows — earning rows as `+delta`,
 * deduction rows as `−delta` (a gross total reads earnings only; a net/net_payable reads
 * both). A residual within the total's own cut (0.01 plus represented 4-dp component-line
 * scales for the 2-dp `net_payable`, the per-line 4-dp truncation budget for `gross`/`net`)
 * buckets the total WITH them, as (b), naming the explaining columns; an unexplained
 * residual is kept beside the sum.
 */
export function attributeTotals(differences: CellDifference[]): void {
  const byPerson = new Map<string, CellDifference[]>()
  for (const difference of differences) {
    const list = byPerson.get(difference.person_key) ?? []
    list.push(difference)
    byPerson.set(difference.person_key, list)
  }
  for (const rows of byPerson.values()) {
    const components = rows.filter(
      (row) => !TOTAL_LINE_TYPES.has(row.line_type) && row.measure === 'money' && row.bucket !== 'd',
    )
    if (components.length === 0) continue
    for (const total of rows) {
      if (total.bucket !== 'd' || !TOTAL_LINE_TYPES.has(total.line_type)) continue
      const relevant =
        total.line_type === 'gross'
          ? components.filter((row) => !DEDUCTION_LINE_TYPES.has(row.line_type))
          : components
      if (relevant.length === 0) continue
      let sum = new Dec(0)
      for (const row of relevant) {
        const delta = new Dec(row.delta)
        sum = sum.add(DEDUCTION_LINE_TYPES.has(row.line_type) ? delta.neg() : delta)
      }
      const residual = new Dec(total.delta).sub(sum)
      // Net payable applies the 2-dp settlement cut after payslip lines have already been
      // cut at 4 dp. Include the 4-dp precision scales represented by its component rows
      // alongside the final 0.01 settlement budget, so a G-91 remainder assigned to an
      // existing leave line is reconciled across both cuts. Gross/net remain sums of 4-dp
      // lines and use the total's per-line budget.
      const linePrecisionBudget = relevant
        .filter((row) => row.precision_scale !== undefined)
        .reduce((budget, row) => budget.add(row.precision_scale!), new Dec(0))
      const tolerance =
        total.line_type === 'net_payable'
          ? new Dec('0.01').add(linePrecisionBudget)
          : new Dec('0.0001').mul(total.line_count ?? relevant.length + 1)
      total.residual = residual.toString()
      if (residual.abs().lte(tolerance)) {
        total.bucket = 'b'
        total.explained_by = relevant.map((row) => row.column_code)
      }
    }
  }
}

export function bucketCounts(diff: DiffResult): Record<DiffBucket, number> {
  const counts: Record<DiffBucket, number> = { a: 0, b: 0, c: 0, d: 0 }
  for (const difference of diff.differences) counts[difference.bucket] += 1
  return counts
}

/* ──────────────────────────────────────────────────────────── the report */

export type ReportExtras = {
  run?: CorpusRun
  exceptions?: readonly LoadedException[]
  inputs?: Pick<LoadedInputs, 'leaveLedgers' | 'unknownChannels' | 'seedNotes'>
}

/**
 * The Markdown reconciliation report (spec §6.4/§6.5; PD-401 item 6), written to `out/`.
 * It states the bucket counts, the (a) overrides by class, the (b) figures, the (c)
 * entries, the input-truth label, EVERY (d) row, and the exception/line-collection
 * bookkeeping the burn-down needs (§T27): which exceptions applied, which were
 * accepted, which were unmatched, and which persons produced no slip.
 */
export function reportUnit(unit: CorpusUnit, diff: DiffResult, extras: ReportExtras = {}): string {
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
  const verifiedFigures = diff.differences.filter(
    (difference) => difference.bucket === 'b' && difference.derived_figure !== undefined,
  ).length
  lines.push(`- (a) documented overrides: ${counts.a}`)
  lines.push(`- (b) expected deltas: ${counts.b}`)
  lines.push(`- (b) verified against ${verifiedFigures} derived figures`)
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
      const claimed =
        defect.claimed_row === undefined
          ? ''
          : ` — claimed row ${defect.claimed_row}, derived ${defect.derived_figure ?? '—'}, observed ${defect.delta}`
      lines.push(
        `- ${defect.person_key} ${defect.column_code} (${defect.line_type}, ${defect.measure}): file ${defect.file}, system ${defect.system}, delta ${defect.delta}${claimed}`,
      )
    }
    // PD-414 ruling 5; T27-C4: this unit's two HAND-WRITTEN rows have no `DATA` grid row
    // (r14's name is reordered there; r457 is absent) and the unit carries no half-day grid, so
    // no grid is invented for them and they stay (d) BY DESIGN. The note is printed only while
    // they are actually among the defects: a reconciliation report that explains a defect it
    // does not contain is worse than no note, and the set of (d) rows moves as the loader's
    // shape is corrected (PD-673 R10 drops the typed-zero days, R7 sequences the windows).
    if (unit.ref === '05/shutdown') {
      const handwritten = [
        'احمد منصور ابراهيم العوضي',
        'ماجد عبدالكريم عبدربه العبيسات',
      ] as const
      const stillThere = handwritten.filter((person) => defects.some((d) => d.person_key === person))
      if (stillThere.length > 0) {
        lines.push('')
        lines.push(
          `- NOTE (PD-414 ruling 5; T27-C4): ${stillThere.length === 2 ? 'the two' : stillThere.join(' and ')} of the cycle's HAND-WRITTEN rows are still (d) by design — ${stillThere.join(' and ')}. Neither has a \`DATA\` grid row (r14's name is reordered there; r457 is absent), and the unit carries no half-day grid, so no grid is invented for them. Any OTHER (d) row above is a real defect.`,
        )
      }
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
  else
    for (const item of expectedRows) {
      if (item.explained_by) {
        lines.push(
          `- ${item.person_key} ${item.column_code} → ${item.delta} (explained by ${item.explained_by.join(', ')}; residual ${item.residual ?? '0'})`,
        )
      } else {
        lines.push(
          `- row ${item.matched_row} · derived ${item.derived_figure ?? '—'} · observed ${item.delta}: ${item.person_key} ${item.column_code}`,
        )
      }
    }
  lines.push('')
  const accepted = diff.differences.filter((difference) => difference.bucket === 'c')
  lines.push('## (c) accepted differences')
  lines.push('')
  if (accepted.length === 0) lines.push('none')
  else
    for (const item of accepted) {
      // Ruling 5 (T27-C4): the (c) section prints each accepted entry's REASON, so a
      // reviewer can refuse it. A synthetic row carries its own; a profile entry's is
      // read back from `accepted_differences` by person+column.
      const entry = unit.profile.accepted_differences.find(
        (candidate) =>
          isRecord(candidate) &&
          candidate.person_key === item.person_key &&
          candidate.column === item.column_code,
      )
      const reason =
        item.reason ??
        (isRecord(entry) && typeof entry.reason === 'string' ? entry.reason : undefined)
      lines.push(
        item.precision_scale
          ? `- ${item.person_key} ${item.column_code}: ${item.delta} (display precision — |Δ| < ${item.precision_scale}, the cell's INV-6 scale)`
          : `- ${item.person_key} ${item.column_code}: ${item.delta}${reason ? ` — ${reason}` : ''}`,
      )
    }

  if (extras.exceptions) {
    const grouped = { applied: [] as LoadedException[], accepted: [] as LoadedException[], unmatched: [] as LoadedException[], error: [] as LoadedException[] }
    for (const entry of extras.exceptions) grouped[entry.outcome].push(entry)
    lines.push('')
    lines.push('## Exceptions (PD-401 item 5)')
    lines.push('')
    lines.push(`- applied: ${grouped.applied.length}`)
    lines.push(`- accepted (خاصة / declared_region): ${grouped.accepted.length}`)
    lines.push(`- unmatched (no line introduced): ${grouped.unmatched.length}`)
    lines.push(`- errors: ${grouped.error.length}`)
    for (const entry of [...grouped.unmatched, ...grouped.error]) {
      lines.push(`- ${entry.outcome}: ${entry.exception.cell} ${entry.exception.person_key} ${entry.exception.column} — ${entry.message ?? ''}`)
    }
  }

  if (extras.run) {
    lines.push('')
    lines.push('## Line collection')
    lines.push('')
    if (extras.run.failure) {
      lines.push(`- **RUN FAILURE (engine):** ${extras.run.failure}`)
      lines.push('- every expected cell therefore reads system `0`; bucket counts are dominated by this failure')
    }
    lines.push(`- lines collected: ${extras.run.lines.length}`)
    if (extras.run.notes.length === 0) lines.push('- notes: none')
    else {
      lines.push(`- notes: ${extras.run.notes.length}`)
      for (const note of extras.run.notes) lines.push(`- ${note}`)
    }
  }

  if (extras.inputs) {
    lines.push('')
    lines.push('## Input notes')
    lines.push('')
    lines.push(`- leave ledgers recorded (not seeded as requests): ${extras.inputs.leaveLedgers.length}`)
    lines.push(`- channels mapped to cash (name not known): ${extras.inputs.unknownChannels.length === 0 ? 'none' : extras.inputs.unknownChannels.join(', ')}`)
    if (extras.inputs.seedNotes.length > 0) {
      for (const note of extras.inputs.seedNotes) lines.push(`- seeding note: ${note}`)
    }
  }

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

/** Row 1 — JPMC July: the deleted OT link on 7 monthly rows (PD-435). */
export function deriveRow1Jpmc(unit: CorpusUnit): derivations.DerivedRow {
  return derivations.deriveRow1Jpmc(unit)
}

/** Row 2 — Golden May: Friday 29 inside Eid paid twice. RED at P5-T26. */
export function deriveRow2Golden(_unit: CorpusUnit): DerivedDelta {
  return derivations.deriveRow2Golden(_unit)
}

/** Row 5 — Tadamon: annual leave computed then dropped from gross. RED at P5-T26. */
export function deriveRow5Tadamon(_unit: CorpusUnit): DerivedDelta {
  return derivations.deriveRow5Tadamon(_unit)
}

/** Row 6 — Phosphate: leave denominator ÷240 vs ÷(8 × month days). RED at P5-T26. */
export function deriveRow6Phosphate(_unit: CorpusUnit): DerivedDelta {
  return derivations.deriveRow6Phosphate(_unit)
}

/** Row 7 — Shutdown SS coverage per §2.9 across April and May. RED at P5-T26. */
export function deriveRow7Coverage(_unit: CorpusUnit): DerivedDelta {
  return derivations.deriveRow7Coverage(_unit)
}

/** Row 10 — the ÷248 premium denominator on every shifts unit (PD-429; INV-16). */
export function deriveRow10PremiumDenominator(_unit: CorpusUnit): DerivedDelta {
  return derivations.deriveRow10PremiumDenominator(_unit)
}

/** Row 11 — Tadamon's formula-amount advances (PD-408 ruling 6; PD-402). */
export function deriveRow11TadamonAdvances(unit: CorpusUnit): derivations.DerivedRow {
  return derivations.deriveRow11TadamonAdvances(unit)
}

/** Row 3 — the off-sheet SS manual list (PD-414 ruling 3; derivations.ts). */
export function deriveRow3ManualSs(unit: CorpusUnit): derivations.DerivedRow {
  return derivations.deriveRow3ManualSs(unit)
}

/** The name → derive-function table `expected-deltas-derived.spec.ts` checks. */
export const DERIVE_FUNCTIONS = {
  deriveRow1Jpmc,
  deriveRow2Golden,
  deriveRow3ManualSs,
  deriveRow5Tadamon,
  deriveRow6Phosphate,
  deriveRow7Coverage,
  deriveRow10PremiumDenominator,
  deriveRow11TadamonAdvances,
} as const
