import { seedId } from '../ids.js'

/**
 * The deterministic ids of every phase-5 seed row, keyed by the row's own code/sequence —
 * so a fixture or a spec references the SAME row the seed wrote without a query
 * (`leaveTypeId('SICK')`, `taxBracketId(3)`, …). Same rule as `p1/keys.ts` and
 * `p3/keys.ts`: a `(namespace, key)` pair always hashes to the same 26-char id, so
 * `pnpm db:seed` twice leaves identical ids and a spec's bookmark survives a re-seed.
 */

/** Stable seed id; the old code string remains only as this seed-local key. */
export const leaveTypeId = (code: string): string => seedId('leave_type', code)

/** `ss_wage_bound.id` by a human label for the row's window (`2025`, `2026`). */
export const ssWageBoundId = (key: string): string => seedId('ss_wage_bound', key)

/** `income_tax_bracket.id` by `(valid_from, sequence)` — the table's own unique key. */
export const taxBracketId = (validFrom: string, sequence: number): string =>
  seedId('income_tax_bracket', `${validFrom}:${sequence}`)

/** `taxable_base_definition.id` by its `valid_from`. */
export const taxableBaseDefinitionId = (validFrom: string): string =>
  seedId('taxable_base_definition', validFrom)

/** `reason_code.id` by its `code`, within the `payroll` domain. */
export const payrollReasonCodeId = (code: string): string =>
  seedId('reason_code', `payroll:${code}`)

/** The A-6-owned default reason for a correction after positive attendance. */
export const leaveCorrectionReasonCodeId = (key: string): string =>
  seedId('reason_code', `leave_correction:${key}`)

// ------------------------------------------------------------------ the walk
//
// P5-T30a's manual-walk seed (`walk.ts`). Every row the walk INSERTS directly
// carries an id from `walkId(kind, key)`, so `pnpm db:seed` twice leaves the same
// rows with the same ids. The objects a SERVICE creates (a payroll run, a pay
// cycle, an advance, a leave request) get a server-generated ULID — the engine
// offers no id-injection seam (`createPayCycleService().create` and
// `createAdvanceService().request` take no id; `createPayrollRunService().start`
// mints one) — so those objects are pinned by a DETERMINISTIC NATURAL KEY the walk
// chooses and the walk SKIPS on a second run, which keeps their ids stable for the
// life of the database. The constants below are those keys.

/** A directly-inserted walk row's id, keyed by `(kind, key)` like every seed id. */
export const walkId = (kind: string, key: string): string => seedId(`p5_walk:${kind}`, key)

/** The SECOND `legal_entity` (`TAJWAL-WALK-2`) — its bracket set is deliberately empty. */
export const WALK_SECOND_ENTITY_ID = seedId('legal_entity', 'TAJWAL-WALK-2')

/** The shutdown walk department under site `SHD` (code `SHD-WALK`). */
export const WALK_SHUTDOWN_DEPARTMENT_ID = walkId('department', 'SHD-WALK')
/** The second legal entity's tiny department (code `SHD-WALK2`). */
export const WALK_SECOND_DEPARTMENT_ID = walkId('department', 'SHD-WALK2')
/** The EOS/leave walk department under site `CEM` (code `CEM-WALK`). */
export const WALK_REFERENCE_DEPARTMENT_ID = walkId('department', 'CEM-WALK')

/** The shutdown cohort's person/contract/assignment id for ordinal `i` (0-based). */
export const shutdownPersonId = (i: number): string => walkId('shutdown_person', String(i))
export const shutdownContractId = (i: number): string => walkId('shutdown_contract', String(i))
export const shutdownAssignmentId = (i: number): string => walkId('shutdown_assignment', String(i))
export const shutdownAttendanceId = (contractId: string, entryDate: string): string =>
  walkId('shutdown_attendance', `${contractId}@${entryDate}`)
/**
 * PD-673 R1: the DEVICE segment behind one shutdown attendance row. Derived from the same
 * (contract, date) key as the record so the two are found together on a re-seed, and
 * deliberately a DIFFERENT namespace from `shutdown_attendance` — a pair and the record that
 * sums it are different rows with different lifetimes (a pair can be superseded and a record
 * cannot, §13), and sharing one id would make a re-seed that repairs one silently repair both.
 */
export const shutdownPunchPairId = (contractId: string, entryDate: string): string =>
  walkId('shutdown_punch_pair', `${contractId}@${entryDate}`)
export const shutdownPatternId = (): string => walkId('shutdown_pattern', '2026-04-01..2026-05-31')

export const WALK_SHUTDOWN_HEADCOUNT = 456
export const WALK_SHUTDOWN_CYCLE_START = '2026-04-15'
export const WALK_SHUTDOWN_CYCLE_END = '2026-05-16'
/** The work package the shutdown cycle bills (`packages/seed-data` billing). */
export const WALK_SHUTDOWN_WORK_PACKAGE = 'WP-CL-01-2'

/** The two-contract subject of item 3 (`EMPLOYEES` 80228): primary CEM-D03, sibling GAS-D02. */
export const WALK_TWO_CONTRACT_JOB_NO = '80228'
/** The reservation subject of item 5 (`EMPLOYEES` 80728): primary CEM-D04 (unrun), sibling GAS-D02. */
export const WALK_RESERVATION_JOB_NO = '80728'

/** The deterministic voucher numbers the walk's advances carry (a partial UNIQUE key). */
export const WALK_VOUCHER = {
  negativeNet: 'WALK-ADV-NEG-NET',
  reconciliationA: 'WALK-ADV-REC-A',
  reconciliationB: 'WALK-ADV-REC-B',
  underDisbursed: 'WALK-ADV-APPROVED',
  recoveryAbsent: 'WALK-ADV-RECOVERY',
} as const

/** The accounting-period id for `(departmentCode, yearMonth)` — directly inserted. */
export const walkAccountingPeriodId = (departmentCode: string, yearMonth: string): string =>
  walkId('accounting_period', `${departmentCode}:${yearMonth}`)

/** A directly-inserted walk payroll run (the reconciliation-gap subject) by key. */
export const walkRunId = (key: string): string => walkId('payroll_run', key)
/** A directly-inserted walk payslip by key. */
export const walkPayslipId = (key: string): string => walkId('payslip', key)
/** A directly-inserted walk payslip line by key. */
export const walkPayslipLineId = (key: string): string => walkId('payslip_line', key)
