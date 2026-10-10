import { buildScopeContext, type Realm, type ScopeContext } from '../../src/kernel/iam/index.js'
import { fixtureId, seedUser } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'
import {
  PERMISSIONS,
  ROLE_REALM,
  SENSITIVE_PERMISSIONS,
  allowedPermissions,
  fieldRowsFor,
  type PermissionCode,
  type RoleCode,
  type SensitiveEntity,
} from './matrix.js'

/** Inside every seeded grant's validity window (`valid_from` 2020-01-01, open-ended). */
export const AS_OF = '2026-05-15'

// Synthetic values. Nothing here is a real person's identifier — the point of the
// leak assertions below is that the string must not survive the projection, so it has
// to be a string we can search for and one nobody could be harmed by.
const NATIONAL_ID = '9999000001'
const SS_WAGE = '420.0000'
const PAY_RATE = '600.0000'
const IBAN = 'JO00TAJW0000000000000000000001'

const PASSPORT_NO = 'N1234567'
const BIRTH_DATE = '1988-04-12'
const BILLING_RATE = '3.4000'
const WALLET_PHONE = '0790000001'

// Phase 7 (spec §5). One distinguishable secret per money key, so a projection that
// leaks one can never be mistaken for one that leaks another.
const LINE_UNIT_RATE = '3.1250'
const LINE_AMOUNT = '576.9230'
const LINE_EXACT_AMOUNT = '576.92307692307692307692'
const PROF_REVENUE = '12900.0000'
const PROF_LABOUR_COST = '8123.0000'
const PROF_NON_LABOUR_COST = '451.2500'
const PROF_MARGIN = '4325.7500'
const PROF_SPECIAL_GAP = '-127.5000'
const PROF_ROSTER_VAR = '88.1250'
const PROF_COVERAGE_GAP = '42.0000'
const PROF_UNBILLED = '310.5000'
const PROF_CORRECTIONS = '-55.2500'
const COVERAGE_GAP_VALUE = '175.0000'
const COVERAGE_OT_MARGIN = '64.7500'
const NON_LABOR_UNIT_RATE = '12.5000'
const NON_LABOR_COST_RATE = '9.7500'

export const SECRET_TEXT: Record<string, string> = {
  'person.national_id': NATIONAL_ID,
  'person.ss_registered_wage': SS_WAGE,
  'employment_contract.pay_rate': PAY_RATE,
  'payment_instruction.channel_data': IBAN,
  'person.passport_no': PASSPORT_NO,
  'person.birth_date': BIRTH_DATE,
  'employment_contract.billing_rate': BILLING_RATE,
  'person_disbursement_profile.iban': IBAN,
  'person_disbursement_profile.wallet_phone': WALLET_PHONE,
  'billing_line.unit_rate': LINE_UNIT_RATE,
  'billing_line.amount': LINE_AMOUNT,
  'billing_line.exact_amount': LINE_EXACT_AMOUNT,
  'profitability_snapshot.revenue': PROF_REVENUE,
  'profitability_snapshot.labour_cost': PROF_LABOUR_COST,
  'profitability_snapshot.non_labour_cost': PROF_NON_LABOUR_COST,
  'profitability_snapshot.margin': PROF_MARGIN,
  'profitability_snapshot.special_month_gap': PROF_SPECIAL_GAP,
  'profitability_snapshot.roster_variance': PROF_ROSTER_VAR,
  'profitability_snapshot.coverage_gap': PROF_COVERAGE_GAP,
  'profitability_snapshot.unbilled_cost': PROF_UNBILLED,
  'profitability_snapshot.corrections_applied': PROF_CORRECTIONS,
  'coverage_commitment_snapshot.gap_value': COVERAGE_GAP_VALUE,
  'coverage_commitment_snapshot.ot_cover_margin': COVERAGE_OT_MARGIN,
  'non_labor_item.unit_rate': NON_LABOR_UNIT_RATE,
  'non_labor_item.cost_rate': NON_LABOR_COST_RATE,
}

/**
 * One row per sensitive entity, carrying the sensitive fields and one ordinary
 * neighbour. The neighbour matters: `project()` must filter fields, not empty rows,
 * and a projection that returns `{}` would otherwise pass every masked and hidden
 * assertion in this file.
 */
export const SOURCE_ROWS: Record<SensitiveEntity, { row: Record<string, unknown>; neighbour: string }> = {
  person: {
    row: {
      id: 'PERSON-0001',
      master_job_number: '82308',
      national_id: NATIONAL_ID,
      ss_registered_wage: SS_WAGE,
      passport_no: PASSPORT_NO,
      birth_date: BIRTH_DATE,
    },
    neighbour: 'master_job_number',
  },
  employment_contract: {
    row: {
      id: 'CONTRACT-0001',
      person_id: 'PERSON-0001',
      attendance_type: 'شهري',
      pay_rate: PAY_RATE,
      billing_rate: BILLING_RATE,
    },
    neighbour: 'attendance_type',
  },
  payment_instruction: {
    row: {
      id: 'PAYINS-0001',
      person_id: 'PERSON-0001',
      channel: 'bank',
      channel_data: { iban: IBAN, swift: 'TAJWJOAX' },
    },
    neighbour: 'channel',
  },
  // Phase 1. The dated profile that phase 5's payment_instruction reads as-of the
  // settlement date; the IBAN and the wallet phone are the two fields on it that say
  // where a man's money actually goes.
  person_disbursement_profile: {
    row: {
      id: 'PDPROF-0001',
      person_id: 'PERSON-0001',
      channel: 'bank',
      iban: IBAN,
      wallet_phone: WALLET_PHONE,
    },
    neighbour: 'channel',
  },
  // Phase 7. The billing module's money rows. Each carries every sensitive field on its
  // entity plus one ordinary neighbour that must survive the projection, so a projection
  // that masks or hides the money never proves itself by emptying the row.
  billing_line: {
    row: {
      id: 'BILLINE-0001',
      hour_class: 'overtime',
      quantity: '184.5000',
      unit_rate: LINE_UNIT_RATE,
      amount: LINE_AMOUNT,
      exact_amount: LINE_EXACT_AMOUNT,
    },
    neighbour: 'hour_class',
  },
  profitability_snapshot: {
    row: {
      id: 'PROFSNAP-0001',
      cost_basis: 'gross_plus_employer_ss',
      revenue: PROF_REVENUE,
      labour_cost: PROF_LABOUR_COST,
      non_labour_cost: PROF_NON_LABOUR_COST,
      margin: PROF_MARGIN,
      special_month_gap: PROF_SPECIAL_GAP,
      roster_variance: PROF_ROSTER_VAR,
      coverage_gap: PROF_COVERAGE_GAP,
      unbilled_cost: PROF_UNBILLED,
      corrections_applied: PROF_CORRECTIONS,
    },
    neighbour: 'cost_basis',
  },
  coverage_commitment_snapshot: {
    row: {
      id: 'COVSNAP-0001',
      coverage_pct: '93.7500',
      gap_value: COVERAGE_GAP_VALUE,
      ot_cover_margin: COVERAGE_OT_MARGIN,
    },
    neighbour: 'coverage_pct',
  },
  non_labor_item: {
    row: {
      id: 'NLITEM-0001',
      unit_rate: NON_LABOR_UNIT_RATE,
      cost_rate: NON_LABOR_COST_RATE,
      description_ar: 'اختبار بند غير عمالي',
    },
    neighbour: 'description_ar',
  },
}

// --------------------------------------------------------------------- seeding

/**
 * The whole P0 permission catalogue, whatever any role holds.
 *
 * Without it a DENY would be indistinguishable from "that permission code does not
 * exist" — the weakest possible pass. With it, every deny asserted below is a
 * permission that is real, that some other role holds, and that this role is refused.
 *
 * Written as SQL because no fixture builder covers the catalogue: `seedUser()` inserts
 * only the codes a role is granted, which is the opposite of what this needs.
 */
export async function seedPermissionCatalogue(): Promise<Map<PermissionCode, string>> {
  const codes = [...PERMISSIONS]
  const ids = codes.map((_, index) => fixtureId('PERM', index + 1))
  const sensitive = new Set<string>(SENSITIVE_PERMISSIONS)
  await ownerPool().query(
    `INSERT INTO permission (id, code, module, entity, action, is_sensitive)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[])
     ON CONFLICT (code) DO NOTHING`,
    [
      ids,
      codes,
      codes.map((code) => code.split('.')[0] ?? ''),
      codes.map((code) => code.split('.')[1] ?? ''),
      codes.map((code) => code.split('.')[2] ?? ''),
      codes.map((code) => sensitive.has(code)),
    ],
  )
  const { rows } = await ownerPool().query<{ id: string; code: string }>(
    'SELECT id, code FROM permission',
  )
  return new Map(rows.map((row) => [row.code as PermissionCode, row.id]))
}

/** The role's `field_visibility` rows, straight from the matrix. */
async function seedFieldVisibility(roleId: string, role: RoleCode): Promise<void> {
  const rows = fieldRowsFor(role)
  await ownerPool().query(
    `INSERT INTO field_visibility (role_id, entity, field, visibility)
     SELECT $1::text, * FROM unnest($2::text[], $3::text[], $4::text[])`,
    [
      roleId,
      rows.map((row) => row.entity),
      rows.map((row) => row.field),
      rows.map((row) => row.expect),
    ],
  )
}

/**
 * A live session row. The signed cookie carries `session.id` and this row is the
 * truth (migration 0005), so a context built from an id is the same context a request
 * would get.
 */
export async function openSession(userAccountId: string, realm: Realm, n = 1): Promise<string> {
  const id = fixtureId('SESSION', n)
  await ownerPool().query(
    `INSERT INTO session (id, user_account_id, realm, expires_at)
     VALUES ($1, $2, $3, now() + INTERVAL '1 day')`,
    [id, userAccountId, realm],
  )
  return id
}

/**
 * Seeds one role exactly as the matrix describes it and returns the context a request
 * from that account would carry. Nothing is granted that the table does not name.
 */
export async function signIn(role: RoleCode): Promise<ScopeContext> {
  await seedPermissionCatalogue()
  const { id, roleIds } = await seedUser({
    id: fixtureId(`USER${role.replaceAll('_', '')}`, 1),
    realm: ROLE_REALM[role],
    login: role,
    roles: [{ code: role, permissions: allowedPermissions(role) }],
    scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }],
  })
  await seedFieldVisibility(roleIds[0]!, role)
  const sessionId = await openSession(id, ROLE_REALM[role])
  return buildScopeContext(sessionId, AS_OF)
}
