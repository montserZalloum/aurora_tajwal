import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  MASKED_VALUE,
  buildScopeContext,
  createAuthService,
  project,
  type Realm,
  type ScopeContext,
} from '../../src/kernel/iam/index.js'
import { fixtureId, seedUser } from '../fixtures/p0/index.js'
import { externalAgent, seedExternalRepFixture } from '../fixtures/p1/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'
import {
  FIELD_MATRIX,
  OVERRIDE_APPROVAL_PERMISSIONS,
  OVERRIDE_PROPOSAL_PERMISSIONS,
  CLOSE_PROPOSAL_PERMISSIONS,
  CLOSE_APPROVAL_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_MATRIX,
  ROLES,
  ROLE_REALM,
  RULE_ACTIVATION_PERMISSIONS,
  RULE_AUTHORING_PERMISSIONS,
  SENSITIVE_FIELDS,
  SENSITIVE_PERMISSIONS,
  allowedPermissions,
  fieldRowsFor,
  permissionRowsFor,
  rolesAllowed,
  type PermissionCode,
  type RoleCode,
  type SensitiveEntity,
} from './matrix.js'

/**
 * The authorisation matrix suite — gate.md §2: "every P0 `(role, permission)` and
 * `(role, entity, field)` row asserted allow/deny — generated from `matrix.ts`, so a
 * row added to the table without a matching seed fails". Green when P0-T07 lands the
 * IAM kernel (`can()`, `project()`, `buildScopeContext()`).
 *
 * The generation is literal: `matrix.ts` is the only source of both the assertion and
 * the seed. Each role is seeded with exactly the grants its ALLOW rows name, and then
 * every row — allow and deny — is asserted. So a row added to the table with no
 * matching grant fails as an allow that was never seeded, and a grant that widens by
 * accident fails as a deny that came back true. The table cannot be satisfied by
 * writing more code; it can only be satisfied by agreeing with it.
 *
 * PRD §8.5 is the reason this file is 288 assertions rather than a paragraph: v1.0
 * "listed the controls without a single test behind any of them", and a permission
 * defect and a payroll defect are the same class of failure with different victims.
 * The victim here is a client rep reading another client's national IDs, or a rule
 * author switching on the rule they just wrote.
 */

/** Inside every seeded grant's validity window (`valid_from` 2020-01-01, open-ended). */
const AS_OF = '2026-05-15'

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

const SECRET_TEXT: Record<string, string> = {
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
const SOURCE_ROWS: Record<SensitiveEntity, { row: Record<string, unknown>; neighbour: string }> = {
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
      code: 'NL-004',
      unit_rate: NON_LABOR_UNIT_RATE,
      cost_rate: NON_LABOR_COST_RATE,
    },
    neighbour: 'code',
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
async function seedPermissionCatalogue(): Promise<Map<PermissionCode, string>> {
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
async function openSession(userAccountId: string, realm: Realm, n = 1): Promise<string> {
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
async function signIn(role: RoleCode): Promise<ScopeContext> {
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

// ---------------------------------------------------------------- the matrix

describe('the authorisation matrix is well formed', () => {
  // These assertions are about the table, not about the implementation, and they are
  // the reason the generated suite can be trusted: a generator over a table with a
  // hole in it produces a suite with a hole in it, and nobody notices, because the
  // missing test is the one that was never written.

  it('states every role against every permission exactly once', () => {
    expect(PERMISSION_MATRIX).toHaveLength(ROLES.length * PERMISSIONS.length)
    const seen = new Set(PERMISSION_MATRIX.map((row) => `${row.role}|${row.permission}`))
    expect(seen.size, 'a duplicated pair means one of the two is never asserted').toBe(
      PERMISSION_MATRIX.length,
    )
  })

  it('covers the eight base roles of PRD §5.8 plus the phase-1 and phase-6 additions', () => {
    // §5.8 says "eight base roles, extensible". Phase 1 extends it, because the
    // customer's own user list contains a مدقّق داخلي and a مدخلة بيانات and folding
    // either into `hr` would have handed both the right to merge two people into one.
    // Phase 6 (PD-454) adds `external_client_admin` and `employee_self_service` for
    // the same reason: §5.8/§5.10 prose describes both roles with no code to carry
    // them. Adding a role is a decision, not an oversight, so it changes this line.
    expect(ROLES.toSorted()).toEqual(
      [
        'data_entry',
        'department_head',
        'employee_self_service',
        'external_client_admin',
        'external_client_rep',
        'hr',
        'internal_auditor',
        'payroll_accountant',
        'project_manager',
        'site_manager',
        'site_supervisor',
        'super_admin',
      ].toSorted(),
    )
    expect(new Set(PERMISSION_MATRIX.map((row) => row.role)).size).toBe(ROLES.length)
  })

  it('covers every permission', () => {
    expect(new Set(PERMISSION_MATRIX.map((row) => row.permission)).size).toBe(PERMISSIONS.length)
  })

  it('gives every permission code the module.entity.action shape the DB enforces', () => {
    // `permission_code_is_module_entity_action` (migration 0005) is a CHECK, so a
    // typo here would fail as a constraint violation deep inside a seed rather than
    // as a matrix defect. Catch it where it can be read.
    for (const code of PERMISSIONS) {
      expect(code, `${code} must be <module>.<entity>.<action>`).toMatch(
        /^[a-z_]+\.[a-z_]+\.[a-z_]+$/,
      )
      expect(code.split('.')).toHaveLength(3)
    }
  })

  it('leaves no permission that nobody may exercise', () => {
    // A permission with no holder is either dead configuration or a code that was
    // mistyped on both sides of the table, which reads as "denied to everyone" and
    // silently disables a screen.
    for (const permission of PERMISSIONS) {
      expect(rolesAllowed(permission), `nobody may ${permission}`).not.toHaveLength(0)
    }
  })

  it('marks exactly the irreversible and the reach-widening actions as sensitive', () => {
    // Spec §2.7: a sensitive action without a reason is a 422. Adding one is a
    // decision, not an oversight, so it changes this line.
    //
    // Phase 0's two were "switch a rule set on" and "approve a deviation from a
    // computed number". Phase 1's seven are the same idea applied to identity and
    // access: a merge and a department close cannot be undone, a contract amendment
    // changes what somebody is paid, and the three grant actions plus external
    // offboarding change what an account can reach.
    //
    // Phase 2 adds one. Confirming a flip closes one roster segment and opens another for
    // everybody in scope, writes a transition day that both projections then read FIRST,
    // and re-opens every approved day it touched. FR-ROS-6 makes it forward-only precisely
    // because it cannot be undone by editing anything — the correction is another flip.
    //
    // Phase 5 adds fourteen (P5-T03a plus PD-542's classification waiver; the earlier
    // thirteen-row assertion was a PD-190 deviation, recorded because the task's file
    // list named only `matrix.ts`/`screen-permissions.spec.ts` but this exact-list assertion
    // must move with `SENSITIVE_PERMISSIONS` or `pnpm gate` cannot be green):
    // reopen/override-blocker, the three override steps, transfer apply, advance write-off,
    // SS override and bounds, tax, EOS terminate, settings, and payment-file recall. Each is
    // irreversible without the reason §7.3 makes mandatory.
    //
    // Phase 6 adds four (P6-T01b; the same PD-190 deviation as phase 5's — the task's file
    // list named `matrix.ts` and not this exact-list assertion, and it has to move with
    // `SENSITIVE_PERMISSIONS` or the suite cannot be green): chain reshaping, bulk approval
    // (separate from the ordinary act, spec §2.5), close-policy ownership, and the client's
    // own admin offboarding a rep — each irreversible without the reason PD-454 makes
    // mandatory the same way §7.3 already does for every other row here.
    //
    // Phase 7 adds seven (this lane, P7-T04): issue, issue-without-client-approval,
    // supersede, credit-note manage and approve, accept-quotation and choose-correction.
    // Each releases or reverses money on a document the client is billed from (spec §7
    // security, §2.6, §2.7, §2.11), and each is in the same file's GRID as
    // super_admin + project_manager only.
    expect(SENSITIVE_PERMISSIONS.toSorted()).toEqual([
      'audit.override.approve',
      'audit.override.migrate',
      'billing.correction.choose',
      'billing.credit_note.approve',
      'billing.credit_note.manage',
      'billing.invoice.issue',
      'billing.invoice.issue_without_client_approval',
      'billing.invoice.supersede',
      'billing.quotation.accept',
      'classification.midnight_ph.decide',
      'disbursement.file.recall',
      'iam.external.offboard',
      'iam.role.set_field_visibility',
      'iam.users.grant_role',
      'iam.users.set_scope',
      'identity.contract.amend',
      'identity.merge.execute',
      'org.department.close',
      'payroll.advance.write_off',
      'payroll.eos.terminate',
      'payroll.opening_balance.explain',
      'payroll.opening_balance.internal_close',
      'payroll.opening_balance.post',
      'payroll.opening_balance.verify',
      'payroll.override.apply',
      'payroll.override.approve',
      'payroll.override.propose',
      'payroll.period.override_blocker',
      'payroll.period.reopen',
      'payroll.run.override_classification',
      'payroll.settings.manage',
      'payroll.ss.manage_bounds',
      'payroll.ss.override',
      'payroll.tax.manage',
      'payroll.transfer.apply',
      'portals.external_admin.offboard',
      'rostering.flip.confirm',
      'rules.rule_set.activate',
      'workflow.approval.batch',
      'workflow.approval_chain.update',
      'workflow.close_policy.update',
    ])
  })

  it('allows the external realm only what phase 6 names, and it is all in the portals module', () => {
    // Phase 0's surface was entirely internal and this assertion read `[]`. Phase 1
    // gives the external realm its first permission, because gate.md requires a client
    // rep to read the persons of their own client — scoped, and with the national id
    // HIDDEN rather than masked. Phase 6 (PD-454) adds the second external role and its
    // own codes: the rep reads and acts at a client station, the client's own admin
    // reads and administers its client's accounts (never acts — `portals.client.act`
    // and `.batch` stay the rep's alone, commented at their GRID rows above).
    //
    // The module matters more than the code. `permissionRealm()` derives the realm from
    // a code's first segment and `EXTERNAL_PERMISSION_MODULES` is `{ 'portals' }`, so an
    // external session cannot satisfy an `identity.*` or `iam.*` code however this grid
    // is written. Asserting the module here is what stops a future phase granting a rep
    // something that silently never works — or, worse, that does.
    const externalAllows = PERMISSION_MATRIX.filter(
      (row) => ROLE_REALM[row.role] === 'external' && row.expect === 'allow',
    )
    for (const row of externalAllows) {
      expect(row.permission.split('.')[0], 'an external allow outside `portals` can never be satisfied').toBe('portals')
    }
    expect([...new Set(externalAllows.map((row) => row.permission))].toSorted()).toEqual([
      'portals.client.act',
      'portals.client.batch',
      'portals.client.view',
      'portals.external_admin.invite',
      'portals.external_admin.offboard',
      'portals.external_admin.reverify',
      'portals.person.read',
    ])
    expect(
      externalAllows
        .filter((row) => row.role === 'external_client_rep')
        .map((row) => row.permission)
        .toSorted(),
    ).toEqual(['portals.client.act', 'portals.client.batch', 'portals.client.view', 'portals.person.read'])
    expect(
      externalAllows
        .filter((row) => row.role === 'external_client_admin')
        .map((row) => row.permission)
        .toSorted(),
    ).toEqual([
      'portals.client.view',
      'portals.external_admin.invite',
      'portals.external_admin.offboard',
      'portals.external_admin.reverify',
      'portals.person.read',
    ])
  })

  it('keeps rule authors and rule activators disjoint (PRD §7.3 segregation of duties)', () => {
    // The corpus's rule changes were made and switched on by the same hand. The
    // 409 `AuthorActivatorSame` guardrail catches the same PERSON; only the table can
    // catch the same ROLE, and a role that can do both makes a second account a
    // five-minute workaround.
    const authors = new Set(RULE_AUTHORING_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    const activators = new Set(RULE_ACTIVATION_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    expect(authors.size, 'somebody must be able to author rules').toBeGreaterThan(0)
    expect(activators.size, 'somebody must be able to activate them').toBeGreaterThan(0)
    const both = [...authors].filter((role) => activators.has(role))
    expect(both, 'these roles may both write a rule and switch it on').toEqual([])
  })

  it('keeps close proposers and close approvers disjoint (PD-455 / PD-462)', () => {
    const proposers = new Set(CLOSE_PROPOSAL_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    const approvers = new Set(CLOSE_APPROVAL_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    for (const role of proposers) {
      expect(approvers.has(role), `${role} may both propose and approve a close`).toBe(false)
    }
    expect(proposers.size).toBeGreaterThan(0)
    expect(approvers.size).toBeGreaterThan(0)
  })

  it('keeps override proposers and override approvers disjoint', () => {
    // BR-16: every deviation from a computed value is reasoned and reviewed. A role
    // that proposes and approves its own override is the ~200 hand-typed adjustments
    // of the verification analysis, with a workflow drawn around them.
    const proposers = new Set(OVERRIDE_PROPOSAL_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    const approvers = new Set(OVERRIDE_APPROVAL_PERMISSIONS.flatMap((p) => rolesAllowed(p)))
    expect(proposers.size).toBeGreaterThan(0)
    expect(approvers.size).toBeGreaterThan(0)
    expect([...proposers].filter((role) => approvers.has(role))).toEqual([])
  })

  it('keeps classification-gap waivers with governing roles, never the payroll owner', () => {
    expect(rolesAllowed('payroll.run.override_classification').toSorted()).toEqual([
      'project_manager',
      'super_admin',
    ])
    expect(
      permissionRowsFor('payroll_accountant').find(
        (row) => row.permission === 'payroll.run.override_classification',
      )?.expect,
    ).toBe('deny')
    expect(SENSITIVE_PERMISSIONS).toContain('payroll.run.override_classification')
  })

  it('states every role against every sensitive field exactly once', () => {
    expect(FIELD_MATRIX).toHaveLength(ROLES.length * SENSITIVE_FIELDS.length)
    const seen = new Set(FIELD_MATRIX.map((row) => `${row.role}|${row.entity}|${row.field}`))
    expect(seen.size).toBe(FIELD_MATRIX.length)
  })

  it('covers PRD §7.3\u2019s four maskable fields, phase 1\u2019s five new columns and phase 7\u2019s money figures', () => {
    // `project()` fails OPEN (PD-25): a sensitive column with no row here is readable
    // by everyone. So this list is not documentation — it is the thing that has to grow
    // in the same change as the migration that adds the column, and this assertion is
    // what makes forgetting it fail rather than leak.
    expect(SENSITIVE_FIELDS.map((f) => f.key)).toEqual([
      'person.national_id',
      'person.ss_registered_wage',
      'employment_contract.pay_rate',
      'payment_instruction.channel_data',
      'person.passport_no',
      'person.birth_date',
      'employment_contract.billing_rate',
      'person_disbursement_profile.iban',
      'person_disbursement_profile.wallet_phone',
      // Phase 7, spec §5's last bullet: the line's rate and amounts, and every cost figure.
      'billing_line.unit_rate',
      'billing_line.amount',
      'billing_line.exact_amount',
      'profitability_snapshot.revenue',
      'profitability_snapshot.labour_cost',
      'profitability_snapshot.non_labour_cost',
      'profitability_snapshot.margin',
      'profitability_snapshot.special_month_gap',
      'profitability_snapshot.roster_variance',
      'profitability_snapshot.coverage_gap',
      'profitability_snapshot.unbilled_cost',
      'profitability_snapshot.corrections_applied',
      'coverage_commitment_snapshot.gap_value',
      'coverage_commitment_snapshot.ot_cover_margin',
      'non_labor_item.unit_rate',
      'non_labor_item.cost_rate',
    ])
  })

  it('hides every sensitive field from the external client rep', () => {
    // PRD §8.5 states the question this whole file answers: "whether a client rep can
    // see another client's national IDs". Masked is not good enough here — a masked
    // pay rate still tells a client that Tajwal records one.
    const external = fieldRowsFor('external_client_rep')
    expect(external.map((row) => row.expect)).toEqual(external.map(() => 'hidden'))
  })

  it('leaves every sensitive field readable by somebody', () => {
    // A field nobody may read cannot be captured, corrected, or paid from.
    for (const field of SENSITIVE_FIELDS) {
      const readers = FIELD_MATRIX.filter(
        (row) => row.key === field.key && row.expect === 'visible',
      )
      expect(readers, `nobody may read ${field.key}`).not.toHaveLength(0)
    }
  })
})

describe('the permission catalogue the matrix seeds', () => {
  it('lands every code and marks the sensitive ones', async () => {
    // The CHECK constraint on `permission` does the shape check for real here: this
    // insert fails outright on a code whose segments do not compose it.
    await seedPermissionCatalogue()
    const { rows } = await ownerPool().query<{ code: string; is_sensitive: boolean }>(
      // COLLATE "C" is byte-wise, which is what JavaScript's default sort is.
      // The database's own collation ignores punctuation, so `rules.dry_run.run`
      // and `rules.dry_run_report.read` come back in the opposite order and a
      // correct catalogue looks like a defect.
      'SELECT code, is_sensitive FROM permission ORDER BY code COLLATE "C"',
    )
    expect(rows.map((row) => row.code)).toEqual(PERMISSIONS.toSorted())
    expect(rows.filter((row) => row.is_sensitive).map((row) => row.code)).toEqual(
      SENSITIVE_PERMISSIONS.toSorted(),
    )
  })
})

// ------------------------------------------------------- the generated suite

describe.each([...ROLES])('%s', (role) => {
  let ctx: ScopeContext

  beforeEach(async () => {
    ctx = await signIn(role)
  })

  it.each(permissionRowsFor(role))('$permission → $expect', ({ permission, expect: outcome }) => {
    const auth = createAuthService()
    expect(auth.can(ctx.principal, permission)).toBe(outcome === 'allow')
  })

  it.each(fieldRowsFor(role))('$entity.$field → $expect', ({ entity, field, key, expect: want }) => {
    const source = SOURCE_ROWS[entity]
    const projected = project(entity, source.row, ctx)
    const secret = SECRET_TEXT[key]!

    if (want === 'visible') {
      expect(projected[field]).toEqual(source.row[field])
      expect(JSON.stringify(projected)).toContain(secret)
    }

    if (want === 'masked') {
      // The bullet string is what the UI renders. The second assertion is the one
      // that matters: server-side projection means the value never reaches the
      // client, so there is no un-masking path to find — not in a sibling key, not in
      // a metadata envelope, not anywhere in the serialised response.
      expect(projected[field]).toBe(MASKED_VALUE)
      expect(JSON.stringify(projected), 'the masked value leaked into the response').not.toContain(
        secret,
      )
    }

    if (want === 'hidden') {
      expect(Object.hasOwn(projected, field), 'a hidden field must not have a key').toBe(false)
      expect(JSON.stringify(projected)).not.toContain(secret)
    }

    // Whatever happened to the sensitive field, the ordinary one beside it survives.
    // A projection that returns an empty object satisfies "masked" and "hidden" while
    // breaking every screen.
    expect(projected[source.neighbour]).toEqual(source.row[source.neighbour])
  })
})

// ------------------------------------------------------ the two hard invariants

describe('a permission is never granted by prefix', () => {
  // The cheapest way to implement `can()` is a `startsWith` over the granted codes,
  // and it is wrong in the direction that matters: a role holding `rules.rule.create`
  // would then also satisfy a guard written as `rules.rule` — or, on a bad day,
  // `rules`. Attempt it and assert it is impossible.
  let ctx: ScopeContext

  beforeEach(async () => {
    ctx = await signIn('payroll_accountant')
  })

  it.each(['rules', 'rules.rule', 'rules.rule_set', 'rules.rule.', 'rules.*', '*'])(
    'the rule author does not satisfy %s',
    (probe) => {
      expect(createAuthService().can(ctx.principal, probe)).toBe(false)
    },
  )

  it('the rule author still does not satisfy activation', () => {
    // The segregation-of-duties assertion, from the runtime side rather than the table.
    expect(createAuthService().can(ctx.principal, 'rules.rule_set.activate')).toBe(false)
  })
})

describe('the external realm cannot be widened by configuration', () => {
  it('a staff role granted directly to an external account satisfies nothing', async () => {
    // PRD §7.3: "a client rep can never be granted a staff scope by configuration
    // error". The realm check runs BEFORE the role check, so this is testable only by
    // committing the configuration error on purpose — inserting a staff role row and
    // a live dated grant straight into the tables, past every service that would have
    // refused. If `can()` consults roles first, this test hands a contractor's portal
    // login the entire payroll surface.
    const catalogue = await seedPermissionCatalogue()
    const { id } = await seedUser({
      id: fixtureId('USEREXTERNALREP', 2),
      realm: 'external',
      login: 'external_client_rep',
      roles: [{ code: 'external_client_rep', permissions: [] }],
    })

    const smuggledRoleId = fixtureId('ROLEPAYROLLACCT', 9)
    await ownerPool().query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ($1, 'payroll_accountant', 'محاسب رواتب', 'staff', true)`,
      [smuggledRoleId],
    )
    const staffPermissionIds = allowedPermissions('payroll_accountant').map(
      (code) => catalogue.get(code)!,
    )
    await ownerPool().query(
      `INSERT INTO role_permission (role_id, permission_id)
       SELECT $1::text, * FROM unnest($2::text[])`,
      [smuggledRoleId, staffPermissionIds],
    )
    await ownerPool().query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       VALUES ($1, $2, $3, 'configuration-error', DATE '2020-01-01')`,
      [fixtureId('URSMUGGLED', 1), id, smuggledRoleId],
    )

    const sessionId = await openSession(id, 'external', 2)
    const ctx = await buildScopeContext(sessionId, AS_OF)
    const auth = createAuthService()

    for (const permission of PERMISSIONS) {
      expect(
        auth.can(ctx.principal, permission),
        `the external realm satisfied the staff permission ${permission}`,
      ).toBe(false)
    }
  })
})

// ------------------------------------------------- the external realm over the wire
//
// gate.md:36 requires more than `can()` returning false: «the `external` realm gets 403
// on every `/billing/*`, `/invoices/*`, `/quotations/*`, `/profitability*` route». The
// realm check in `can()` is only half of it — the other half is that a real external
// SESSION, driven over HTTP through the real guard chain, is refused. `support/app.ts`'s
// `as()` opens a STAFF session (its own comment), so the probe uses
// `seedExternalRepFixture` + `externalAgent` (`fixtures/p1/index.ts`), which is the only
// correct way to carry an external session (PRD §7.3's realm law is checked on the
// session before roles are consulted).
//
// TODAY NO BILLING CONTROLLER EXISTS (T07–T12 register them), so every one of these
// answers 404 and this block is red by design. That is the RIGHT red: the case fails by
// name of the task that owes the route, not by asserting today's 404 as if it were the
// contract. When T07–T12 land, a 403 is the only acceptable answer.
const BILLING_ROUTE_PREFIXES = ['billing', 'invoices', 'quotations', 'profitability'] as const

type RouteProbe = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string }

const EXTERNAL_REALM_ROUTES: readonly RouteProbe[] = [
  // /billing/*
  { method: 'GET', path: '/api/billing/lines' },
  { method: 'GET', path: '/api/billing/lines/LINE-1' },
  { method: 'GET', path: '/api/billing/sheet?contract=CC-1&period=2026-07' },
  { method: 'GET', path: '/api/billing/sheet/source?contract=CC-1&period=2026-07' },
  { method: 'PUT', path: '/api/billing/lines/LINE-1/billable' },
  { method: 'PUT', path: '/api/billing/lines/LINE-1/title-override' },
  { method: 'POST', path: '/api/billing/runs' },
  { method: 'GET', path: '/api/billing/runs/RUN-1' },
  { method: 'GET', path: '/api/billing/corrections' },
  { method: 'POST', path: '/api/billing/corrections/COR-1/choose' },
  { method: 'POST', path: '/api/billing/reconciliation/classify' },
  // /invoices/*
  { method: 'POST', path: '/api/invoices/preview' },
  { method: 'POST', path: '/api/invoices' },
  { method: 'GET', path: '/api/invoices' },
  { method: 'GET', path: '/api/invoices/INV-1' },
  { method: 'GET', path: '/api/invoices/INV-1/preview.html' },
  { method: 'POST', path: '/api/invoices/INV-1/regenerate' },
  { method: 'POST', path: '/api/invoices/INV-1/issue' },
  { method: 'POST', path: '/api/invoices/INV-1/cancel' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede/approve' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede/reject' },
  { method: 'POST', path: '/api/invoices/INV-1/credit-notes' },
  // /quotations/*
  { method: 'GET', path: '/api/quotations' },
  { method: 'GET', path: '/api/quotations/QUO-1' },
  { method: 'POST', path: '/api/quotations' },
  { method: 'POST', path: '/api/quotations/QUO-1/accept/preview' },
  { method: 'POST', path: '/api/quotations/QUO-1/accept' },
  // /profitability*
  { method: 'GET', path: '/api/profitability?scope_kind=client&scope_ref=CL-1&from=2026-07&to=2026-07' },
  { method: 'POST', path: '/api/profitability/compute' },
]

describe('the external realm gets 403 on every billing route (gate.md:36)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('pins the four route families the gate row names and nothing outside them', () => {
    for (const route of EXTERNAL_REALM_ROUTES) {
      const pathOnly = route.path.split('?')[0] ?? ''
      const module = pathOnly.replace(/^\/api\//, '').split('/')[0] ?? ''
      expect(BILLING_ROUTE_PREFIXES, `${route.path} is outside the gate's four families`).toContain(
        module,
      )
    }
  })

  it.each(EXTERNAL_REALM_ROUTES)(
    '$method $path → 403 for an external-realm session',
    async ({ method, path }) => {
      const rep = await seedExternalRepFixture()
      const agent = await externalAgent(app, rep)
      const response = await agent[method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'](
        path,
      )

      if (response.status === 404 || response.status === 501 || response.status === 502) {
        throw new Error(
          `no billing controller answers ${method} ${path} (${response.status}) — P7-T07…T12 owe ` +
            `these routes; gate.md:36's external-realm 403 cannot be reached until they land.`,
        )
      }
      expect(
        response.status,
        `${method} ${path} must answer 403 for an external-realm session (gate.md:36), not ${response.status}`,
      ).toBe(403)
    },
  )
})
