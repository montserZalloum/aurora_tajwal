/**
 * Cross-cutting authorisation invariants. Row-level assertions live in stable module
 * shards so Vitest can run them across file workers; these checks constrain the whole table.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { buildScopeContext, createAuthService, type ScopeContext } from '../../src/kernel/iam/index.js'
import { fixtureId, seedUser } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'
import { AS_OF, openSession, seedPermissionCatalogue, signIn } from './matrix-harness.js'
import {
  CLOSE_APPROVAL_PERMISSIONS,
  CLOSE_PROPOSAL_PERMISSIONS,
  FIELD_MATRIX,
  OVERRIDE_APPROVAL_PERMISSIONS,
  OVERRIDE_PROPOSAL_PERMISSIONS,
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
} from './matrix.js'

describe('the authorisation matrix is well formed', () => {
  // These assertions are about the table, not about the implementation, and they are
  // the reason the generated suite can be trusted: a generator over a table with a
  // hole in it produces a suite with a hole in it, and nobody notices, because the
  // missing test is the one that was never written.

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

  it('reserves approved-leave correction proposal and approval to HR and super-admin', () => {
    for (const permission of ['payroll.leave.correct', 'payroll.leave.correct_approve'] as const) {
      expect(rolesAllowed(permission).toSorted(), permission).toEqual(['hr', 'super_admin'])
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
    // Phase 7 adds six retained permissions (this lane, P7-T04): issue, supersede,
    // credit-note manage and approve, accept-quotation and choose-correction. The
    // client-approval issue override was later retired by PD-657, with no replacement.
    // Each releases or reverses money on a document the client is billed from (spec §7
    // security, §2.6, §2.7, §2.11), and each is in the same file's GRID as
    // super_admin + project_manager only.
    //
    // E2E-R02-003 adds one: `identity.allowance.manage` writes a contract's recurring
    // allowance (0513/0736), which changes what a man is paid the next run and is a new
    // effective-dated window rather than an edit — the same shape as `identity.contract.amend`.
    expect(SENSITIVE_PERMISSIONS.toSorted()).toEqual([
      'audit.override.approve',
      'audit.override.migrate',
      'billing.correction.choose',
      'billing.credit_note.approve',
      'billing.credit_note.manage',
      'billing.invoice.issue',
      'billing.invoice.supersede',
      'billing.quotation.accept',
      'classification.midnight_ph.decide',
      'disbursement.file.recall',
      'iam.external.offboard',
      'iam.role.set_field_visibility',
      'iam.users.grant_role',
      'iam.users.set_scope',
      'identity.allowance.manage',
      'identity.contract.amend',
      'identity.merge.execute',
      'org.department.close',
      'payroll.advance.write_off',
      'payroll.eos.terminate',
      'payroll.leave.correct',
      'payroll.leave.correct_approve',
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

  it('keeps the retired invoice-approval override out of the database catalogue', async () => {
    await seedPermissionCatalogue()
    const { rows } = await ownerPool().query<{ code: string }>(
      "SELECT code FROM permission WHERE code = 'billing.invoice.issue_without_client_approval'",
    )
    expect(rows).toEqual([])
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
