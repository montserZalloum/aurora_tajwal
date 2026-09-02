/**
 * The authorisation matrix — DATA, not a test.
 *
 * Satisfies (with `matrix.spec.ts`, which is generated from this file) the gate.md §2
 * row: "every P0 `(role, permission)` and `(role, entity, field)` row asserted
 * allow/deny — generated from `matrix.ts`, so a row added to the table without a
 * matching seed fails". Green when P0-T07 lands the IAM kernel.
 *
 * Why the table is exhaustive rather than a list of grants: PRD §7.3 calls the
 * authorisation surface "the surface that decides whether a client rep can see
 * another client's national IDs", and PRD §8.5 records that v1.0 "listed the controls
 * without a single test behind any of them". A matrix that lists only what is allowed
 * is a matrix with holes, and a hole is a permission granted by accident — nobody
 * writes down the denial they did not think of. So every one of the eight roles is
 * stated against every one of the P0 permissions, explicitly, and TypeScript refuses
 * to compile a grid that has a gap in either dimension.
 *
 * The permission surface is the API of spec §4 and nothing else. Authentication
 * itself (`POST /auth/login`, `POST /auth/logout`, `GET /auth/me`) carries no
 * permission code: a request that has not authenticated has no principal to check,
 * and logging yourself out is self-service. That is why no code below begins `auth.`.
 *
 * The matrix is deliberately complete for entities phase 1 has not built yet
 * (`person`, `employment_contract`) and phase 5 has not built yet
 * (`payment_instruction`). Spec §2.8: the field rows are filled "so the matrix is
 * complete BEFORE the tables exist" — the alternative is that the first migration to
 * create `person` also decides, silently and by default, who may read a national ID.
 */

// ---------------------------------------------------------------------- roles

/**
 * The eight base roles of PRD §5.8, in the order the PRD names them. Seeded by
 * migration 0005's `role` table, never created at runtime.
 */
export const ROLES = [
  'super_admin',
  'project_manager',
  'site_manager',
  'site_supervisor',
  'department_head',
  'hr',
  'payroll_accountant',
  'external_client_rep',
] as const

export type RoleCode = (typeof ROLES)[number]

export type Realm = 'staff' | 'external'

/**
 * Realm is the first authorisation dimension, not a label on the role. PRD §7.3:
 * "a client rep can never be granted a staff scope by configuration error". The
 * check runs before the role check, so this column is what makes the
 * `external_client_rep` row set unreachable rather than merely empty.
 */
export const ROLE_REALM: Record<RoleCode, Realm> = {
  super_admin: 'staff',
  project_manager: 'staff',
  site_manager: 'staff',
  site_supervisor: 'staff',
  department_head: 'staff',
  hr: 'staff',
  payroll_accountant: 'staff',
  external_client_rep: 'external',
}

// ---------------------------------------------------------------- permissions

/**
 * The P0 permission surface, one code per action the API of spec §4 exposes.
 *
 * `code = '<module>.<entity>.<action>'` is a CHECK constraint on `permission`
 * (migration 0005), so every string here has exactly three dot-separated segments and
 * none of the segments contains a dot. `GET /rule-sets/{a}/diff/{b}` is a read of two
 * rule sets and carries no code of its own; the rules that come back inside
 * `GET /rule-sets/{id}` are covered by `rules.rule_set.read`.
 */
export const PERMISSIONS = [
  // rules — spec §4 rule-sets, rules, completeness-check, dry-run, activate,
  // rule-templates, site-profiles, traces
  'rules.rule_set.read',
  'rules.rule_set.fork',
  'rules.rule_set.activate',
  'rules.rule.create',
  'rules.rule.update',
  'rules.rule.archive',
  'rules.completeness_check.run',
  'rules.completeness_report.acknowledge',
  'rules.dry_run.run',
  'rules.dry_run_report.read',
  'rules.rule_template.read',
  'rules.rule_template.create',
  'rules.site_profile.read',
  'rules.site_profile.clone',
  'rules.site_profile.update',
  'rules.trace.read',
  // tags — spec §4 tags (catalogue and dated membership)
  'tags.tag.read',
  'tags.tag.create',
  'tags.tag.update',
  'tags.tag_membership.read',
  'tags.tag_membership.create',
  // audit — spec §4 audit, reason-codes, overrides
  'audit.audit_event.read',
  'audit.reason_code.read',
  'audit.reason_code.create',
  'audit.override.read',
  'audit.override.propose',
  'audit.override.approve',
  'audit.override.reject',
  'audit.override.apply',
  'audit.override.void',
  // iam — spec §4 users; forced session revocation is the other half of offboarding
  // and is the only thing `session.revoked_at` / `revoked_reason` exist for in P0.
  'iam.user_account.read',
  'iam.session.revoke',
] as const

export type PermissionCode = (typeof PERMISSIONS)[number]

/**
 * `permission.is_sensitive` (migration 0005): the write path demands a `reason` and
 * the API answers 422 without one. Two actions qualify in P0 — switching a rule set
 * on, and approving a deviation from a computed number. Both are the moment a
 * decision stops being reversible by editing a draft.
 */
export const SENSITIVE_PERMISSIONS = [
  'rules.rule_set.activate',
  'audit.override.approve',
] as const satisfies readonly PermissionCode[]

export type PermissionExpectation = 'allow' | 'deny'

const A: PermissionExpectation = 'allow'
const D: PermissionExpectation = 'deny'

/**
 * The grid. Columns, left to right, are the eight roles of `ROLES`.
 *
 * Two segregation-of-duties splits are built into it deliberately, because PRD §7.3
 * names them among the places "where money moves":
 *
 *   rule authoring vs rule activation — `hr` and `payroll_accountant` write rules;
 *     `super_admin` and `project_manager` switch them on. Nobody does both. The
 *     runtime guardrail (`AuthorActivatorSame`, 409) stops the same PERSON doing
 *     both; this table stops the same ROLE being able to, which is the failure the
 *     guardrail cannot see — a second account held by the same person is a five-minute
 *     workaround if the role permits it. Note that `super_admin` is therefore denied
 *     rule authoring: the top permission of §5.8 is the right to activate, and a
 *     super admin who needs to edit a rule takes a dated `payroll_accountant` grant,
 *     which is auditable, rather than having the pair silently.
 *
 *   override proposal vs override approval — the site side proposes a deviation,
 *     the governing side approves it. `BR-16`: the ~200 hand-typed adjustments in the
 *     corpus were each one person's decision with nobody in the loop.
 */
const GRID: Record<PermissionCode, Record<RoleCode, PermissionExpectation>> = {
  // -------------------------------------------------------------------- rules
  // Reading the rule catalogue is how a site manager answers "which OT rule applies
  // here". A supervisor and a department head work the day sheet; configuration is
  // not on their sidebar, so they are denied rather than left undecided.
  'rules.rule_set.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // Forking opens the draft you are about to write in — an authoring act, and the
  // first half of the authoring/activation split.
  'rules.rule_set.fork': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // SENSITIVE. The second half of the split.
  'rules.rule_set.activate': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  'rules.rule.create': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  'rules.rule.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  'rules.rule.archive': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // Running the check is read-only and the activator must be able to run it before
  // switching anything on — otherwise activation is a decision taken on trust.
  'rules.completeness_check.run': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // Acknowledging a warning UNBLOCKS activation (INV-16 as narrowed in PRD §3.3), so
  // it belongs to the activator. An author who may wave through their own warning has
  // no reviewer at all.
  'rules.completeness_report.acknowledge': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  'rules.dry_run.run': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // The dry-run report names a per-employee money difference, so it is a payroll
  // document even though it hangs off a rule set. The site line does not see it.
  'rules.dry_run_report.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  'rules.rule_template.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // Registering a template version changes what every future rule can express. That
  // is a platform act, not a configuration one.
  'rules.rule_template.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  'rules.site_profile.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // A site profile IS a rule set (spec §1.4), so cloning and editing one is authoring
  // and follows the same split.
  'rules.site_profile.clone': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  'rules.site_profile.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // "Why is this number this number" is the doctrine of the whole engine, so every
  // staff role can open a trace. The client rep cannot: a trace explains what Tajwal
  // pays its own worker, which is not the client's business.
  'rules.trace.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
  },

  // --------------------------------------------------------------------- tags
  'tags.tag.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // The tag catalogue is reference data — «دائم», «يوجد بصمه» — and tags are targeting
  // attributes, so anyone who can invent one can silently redirect a rule. HR owns it.
  'tags.tag.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
  },
  'tags.tag.update': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
  },
  'tags.tag_membership.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  // Adding a membership moves a person between cohorts — with a reason, dated. The
  // site manager does it for their own people; the payroll accountant must not, or
  // the author of a rule can also choose who it lands on.
  'tags.tag_membership.create': {
    super_admin: A, project_manager: D, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
  },

  // -------------------------------------------------------------------- audit
  // The audit log names who did what to whom. Reading it broadly is surveillance, so
  // it stays with governance and with the accountant who has to reconcile a month.
  'audit.audit_event.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // Everyone who can propose or approve anything needs the reason catalogue, or they
  // will pick the nearest wrong code and the exceptions report becomes noise.
  'audit.reason_code.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
  },
  'audit.reason_code.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  'audit.override.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // Proposers: the people who see the discrepancy. Approvers: the people who answer
  // for the money. Disjoint by construction.
  'audit.override.propose': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // SENSITIVE.
  'audit.override.approve': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  'audit.override.reject': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
  },
  // Applying an approved override writes the ledger entry into a payroll run, which
  // is the accountant's hand on the keyboard, not the approver's.
  'audit.override.apply': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },
  // Voiding writes the reversal. It is itself logged, so the accountant may undo
  // their own application; the site line may not.
  'audit.override.void': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
  },

  // ---------------------------------------------------------------------- iam
  // Reading another account is audited with `action = 'read'` (spec §2.7). It is an
  // administrative act, not a directory lookup.
  'iam.user_account.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
  },
  // Forced revocation is what makes "left the company on Thursday" take effect on
  // Thursday rather than when a cookie expires.
  'iam.session.revoke': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
  },
}

export type PermissionRow = {
  role: RoleCode
  permission: PermissionCode
  expect: PermissionExpectation
}

/** The flattened cross-product: `ROLES.length × PERMISSIONS.length` rows, no gaps. */
export const PERMISSION_MATRIX: readonly PermissionRow[] = ROLES.flatMap((role) =>
  PERMISSIONS.map((permission) => ({ role, permission, expect: GRID[permission][role] })),
)

export function permissionRowsFor(role: RoleCode): PermissionRow[] {
  return PERMISSION_MATRIX.filter((row) => row.role === role)
}

/** The codes a role's `role_permission` rows must carry — and nothing else. */
export function allowedPermissions(role: RoleCode): PermissionCode[] {
  return permissionRowsFor(role)
    .filter((row) => row.expect === 'allow')
    .map((row) => row.permission)
}

export function rolesAllowed(permission: PermissionCode): RoleCode[] {
  return PERMISSION_MATRIX.filter(
    (row) => row.permission === permission && row.expect === 'allow',
  ).map((row) => row.role)
}

/**
 * The two sides of the rule-governance split, named so the spec can assert they never
 * intersect rather than re-deriving the intention from the grid.
 */
export const RULE_AUTHORING_PERMISSIONS = [
  'rules.rule_set.fork',
  'rules.rule.create',
  'rules.rule.update',
  'rules.rule.archive',
  'rules.site_profile.clone',
  'rules.site_profile.update',
] as const satisfies readonly PermissionCode[]

export const RULE_ACTIVATION_PERMISSIONS = [
  'rules.rule_set.activate',
  'rules.completeness_report.acknowledge',
] as const satisfies readonly PermissionCode[]

export const OVERRIDE_PROPOSAL_PERMISSIONS = [
  'audit.override.propose',
] as const satisfies readonly PermissionCode[]

export const OVERRIDE_APPROVAL_PERMISSIONS = [
  'audit.override.approve',
  'audit.override.reject',
] as const satisfies readonly PermissionCode[]

// ----------------------------------------------------------- field visibility

export type FieldVisibility = 'visible' | 'masked' | 'hidden'

const V: FieldVisibility = 'visible'
const M: FieldVisibility = 'masked'
const H: FieldVisibility = 'hidden'

/**
 * The four independently maskable fields of PRD §7.3, spelled out in spec §2.8:
 * "person.national_id, employment_contract.pay_rate, person.ss_registered_wage, bank
 * coordinates".
 *
 * Bank coordinates live in `payment_instruction.channel_data` — the jsonb the PRD
 * §3.2.6 model gives them (`channel ∈ {bank, cash, exchange_house, wallet}`, IBAN and
 * Swift inside `channel_data`). That entity arrives in phase 5, later than the
 * "phase-1 entities" spec §2.8 mentions, which is exactly why the row belongs here
 * now: the phase that creates the column must find its visibility already decided.
 */
export const SENSITIVE_FIELDS = [
  { key: 'person.national_id', entity: 'person', field: 'national_id' },
  { key: 'person.ss_registered_wage', entity: 'person', field: 'ss_registered_wage' },
  { key: 'employment_contract.pay_rate', entity: 'employment_contract', field: 'pay_rate' },
  {
    key: 'payment_instruction.channel_data',
    entity: 'payment_instruction',
    field: 'channel_data',
  },
] as const

export type SensitiveFieldKey = (typeof SENSITIVE_FIELDS)[number]['key']
export type SensitiveEntity = (typeof SENSITIVE_FIELDS)[number]['entity']

/**
 * `masked` and `hidden` are not two words for the same thing.
 *
 *   masked — "this field exists, it is populated, you may not read it". A supervisor
 *     checking that an onboarding record is complete needs to know a national ID is
 *     on file; they do not need the digits.
 *   hidden — "this field is not part of your world". The key is removed, so the
 *     caller cannot learn that the value exists at all. That is the right answer for
 *     the external client rep on every one of these: PRD §8.5 frames the whole matrix
 *     as the surface deciding "whether a client rep can read another client's national
 *     IDs", and a masked field still tells them Tajwal records a pay rate for the
 *     worker they are billed for.
 */
const FIELD_GRID: Record<SensitiveFieldKey, Record<RoleCode, FieldVisibility>> = {
  // HR owns the identity record and registers people with Social Security, so both
  // person fields are theirs. Payroll needs the registered wage to compute the SS
  // deduction but never needs the ID number to do it.
  'person.national_id': {
    super_admin: V, project_manager: M, site_manager: M, site_supervisor: M,
    department_head: M, hr: V, payroll_accountant: M, external_client_rep: H,
  },
  'person.ss_registered_wage': {
    super_admin: V, project_manager: M, site_manager: H, site_supervisor: H,
    department_head: H, hr: V, payroll_accountant: V, external_client_rep: H,
  },
  // The project manager owns the commercial relationship and therefore the cost side.
  // The site manager may see that a rate is set — an unrated worker on site is a
  // defect they must catch — without reading it.
  'employment_contract.pay_rate': {
    super_admin: V, project_manager: V, site_manager: M, site_supervisor: H,
    department_head: H, hr: V, payroll_accountant: V, external_client_rep: H,
  },
  // Bank coordinates are the payment file. HR captures them at onboarding and can see
  // they are on file; only payroll reads them back.
  'payment_instruction.channel_data': {
    super_admin: V, project_manager: H, site_manager: H, site_supervisor: H,
    department_head: H, hr: M, payroll_accountant: V, external_client_rep: H,
  },
}

export type FieldRow = {
  role: RoleCode
  key: SensitiveFieldKey
  entity: SensitiveEntity
  field: string
  expect: FieldVisibility
}

/** The flattened cross-product: `ROLES.length × SENSITIVE_FIELDS.length` rows. */
export const FIELD_MATRIX: readonly FieldRow[] = ROLES.flatMap((role) =>
  SENSITIVE_FIELDS.map((f) => ({
    role,
    key: f.key,
    entity: f.entity,
    field: f.field,
    expect: FIELD_GRID[f.key][role],
  })),
)

export function fieldRowsFor(role: RoleCode): FieldRow[] {
  return FIELD_MATRIX.filter((row) => row.role === role)
}
