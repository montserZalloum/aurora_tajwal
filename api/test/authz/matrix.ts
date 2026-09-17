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
 * The eight base roles of PRD §5.8, in the order the PRD names them, followed by the
 * two phase-1 additions. Seeded by migration 0005's `role` table, never created at
 * runtime.
 *
 * §5.8 says "eight base roles, extensible", and phase 1's seed needs the extension:
 * the customer's own user list (`packages/seed-data` USERS) contains مدقّق داخلي and
 * مدخلة بيانات, and mapping either of them onto one of the eight would have been a lie
 * with consequences. An internal auditor folded into `hr` would gain the right to
 * merge people; a data-entry clerk folded into `hr` would gain the same. Both new
 * roles are staff-realm.
 *
 *   internal_auditor — reads everything, writes nothing. The role exists to be able to
 *     answer "who changed this and why" without being able to change it, which is the
 *     only way the answer is worth anything.
 *   data_entry — captures identity data (persons, identifiers, mobilization rows) and
 *     decides nothing. Notably NOT allowed to merge: a merge is irreversible and is a
 *     verdict about two human beings being one person (FR-EMP-5, INV-8).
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
  'internal_auditor',
  'data_entry',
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
  internal_auditor: 'staff',
  data_entry: 'staff',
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
  'rules.site_profile.apply',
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
  // ------------------------------------------------------------ phase 1 ----
  // org — phase-1 spec §4: clients, commercial contracts, sites, dated departments,
  // work packages, price lists. The organisational structure everything else keys on.
  'org.client.read',
  'org.client.create',
  'org.client.update',
  'org.client.archive',
  'org.commercial_contract.read',
  'org.commercial_contract.create',
  'org.commercial_contract.update',
  'org.site.read',
  'org.site.create',
  'org.site.update',
  'org.department.read',
  'org.department.create',
  'org.department.update',
  'org.department.close',
  'org.work_package.read',
  'org.work_package.create',
  'org.work_package.update',
  'org.price_list.read',
  'org.price_list.create',
  'org.price_list.update',
  'org.price_list.clone',
  // lookups — phase-1 spec §1.4 and §4. One code family for the six A-6 lookups
  // (they share a controller and a screen), and job titles/grades/default rates apart
  // from them because those carry money and a headcount.
  'lookups.lookup.read',
  'lookups.lookup.create',
  'lookups.lookup.update',
  'lookups.lookup.archive',
  'lookups.job_title.read',
  'lookups.job_title.create',
  'lookups.job_title.update',
  'lookups.job_title_rate.read',
  'lookups.job_title_rate.create',
  // identity — phase-1 spec §1.2, §2.2–§2.4. Persons, the four ID chains, employment
  // contracts, resolution, merge, onboarding, mobilization, documents, disbursement.
  'identity.person.read',
  'identity.person.create',
  'identity.person.update',
  'identity.person.archive',
  'identity.identifier.read',
  'identity.identifier.create',
  'identity.identifier.update',
  'identity.contract.read',
  'identity.contract.create',
  'identity.contract.amend',
  'identity.contract.close',
  'identity.contract.set_primary',
  'identity.merge.read',
  'identity.merge.preview',
  'identity.merge.execute',
  'identity.merge.dismiss',
  'identity.resolve.run',
  'identity.unresolved_badge.read',
  'identity.unresolved_badge.map',
  'identity.onboarding.read',
  'identity.onboarding.create',
  'identity.onboarding.submit',
  'identity.onboarding.approve',
  'identity.onboarding.reject',
  'identity.mobilization.read',
  'identity.mobilization.create',
  'identity.mobilization.commit',
  'identity.document.read',
  'identity.document.upload',
  'identity.document.verify',
  'identity.disbursement.read',
  'identity.disbursement.update',
  // iam — phase-1 spec §2.5: user administration (A-13) and the external-user
  // lifecycle (A-18). Delegations are CRUD here and are consulted in phase 6.
  'iam.users.read',
  'iam.users.invite',
  'iam.users.deactivate',
  'iam.users.grant_role',
  'iam.users.set_scope',
  'iam.role.set_field_visibility',
  'iam.external.read',
  'iam.external.invite',
  'iam.external.reverify',
  'iam.external.offboard',
  'iam.delegation.read',
  'iam.delegation.create',
  'iam.delegation.revoke',
  // portals — the external realm's first permission (PD-34).
  //
  // `permissionRealm()` derives the realm from a code's MODULE and
  // `EXTERNAL_PERMISSION_MODULES` is `{ 'portals' }`, so an external session can never
  // satisfy an `identity.*` code however the grid is written. But gate.md requires an
  // external rep to read the persons of their own client, scoped and with the national
  // id HIDDEN. That read therefore needs a code the external realm can hold, and
  // `GET /persons` accepts either this or `identity.person.read`.
  'portals.person.read',
  // rostering — phase-2 spec §4. Shift types, cycles and the generator, patterns,
  // dated assignment segments, the flip, special periods, holidays, the client's
  // declared roster, and the two GET-only projections.
  //
  // `rostering.projection.read` covers BOTH `/required-hours` and `/roster-hours`, and
  // it is deliberately not called `rostering.required_hours.read`: the words
  // `required_hours`, `matloob`, `target_hours` and `mandatory_hours` are refused in code
  // position anywhere outside the projection namespace (INV-2, `lint:money`), and a
  // permission code is a string that lives in a controller decorator.
  //
  // There is no write code for either projection, and that absence is the point (PRD-INV-2).
  'rostering.shift_type.read',
  'rostering.shift_type.write',
  'rostering.shift_type.retire',
  'rostering.cycle.read',
  'rostering.cycle.write',
  'rostering.cycle.generate',
  'rostering.pattern.read',
  'rostering.pattern.write',
  'rostering.pattern.mark_duplicate',
  'rostering.assignment.read',
  'rostering.assignment.write',
  'rostering.assignment.close',
  'rostering.flip.read',
  'rostering.flip.preview',
  'rostering.flip.confirm',
  'rostering.projection.read',
  'rostering.transition_day.read',
  'rostering.special_period.read',
  'rostering.special_period.write',
  'rostering.holiday.read',
  'rostering.holiday.write',
  'rostering.holiday.set_recognition',
  'rostering.declaration.read',
  'rostering.declaration.import',
  'rostering.declaration.set_mapping',
  'rostering.variance.read',

  // attendance — spec §4 attendance, punches, imports, review-queue, overtime
  // authorisations, devices, travel matrix, daily sheets and sync. Phase 3 (PD-164).
  //
  // WHY THESE LAND IN P3-T03a, BEFORE A SINGLE CONTROLLER EXISTS. Today a 404 precedes any
  // permission check, so every phase-3 spec is red for the right reason without them. The day
  // P3-T05 registers `ImportsController` with `@RequirePermission('attendance.import.run')`,
  // every L and C spec flips to **403** — a wrong-reason red that reads as an authorisation
  // defect — and no lane can fix it, because this file, `matrix.spec.ts` and
  // `screen-permissions.spec.ts` are shared and three lanes editing them concurrently is what
  // ORCHESTRATION §2.3 exists to prevent. STATUS.md:85 records the phase-2 version of exactly
  // this: ten of the twelve phase-2 screens gated on a permission that existed nowhere, found
  // independently by six spec authors, none of whom could fix it from a test file.
  'attendance.attendance_record.read',
  'attendance.attendance_record.manage',
  'attendance.adjustment.create',
  'attendance.punch.manage',
  'attendance.import.run',
  'attendance.queue.manage',
  'attendance.ot_authorisation.manage',
  'attendance.device.manage',
  'attendance.device_health.read',
  'attendance.travel_matrix.manage',
  'attendance.roster_mismatch.read',
  'attendance.signed_sheet.read',
  'attendance.sync_status.read',
  'attendance.metrics.read',

  // classification — phase-4 spec §7 names exactly two: running a scope × period
  // classification (and reading its summary/runs) and settling the mandatory midnight/PH
  // choice. The decide code is sensitive (the reason is mandatory and the write is audited).
  'classification.run.execute',
  'classification.midnight_ph.decide',

  // payroll — phase 5 (spec §4 routes, §7.3 the segregations). Every code is denied to
  // `external_client_rep` and `data_entry` — see the block comment at the foot of the
  // grid; portal visibility of payroll state is phase 6.
  //
  // runs — spec §4 `POST/GET /payroll/runs*`, `GET /payslips/{id}*`,
  // `GET /persons/{id}/payslip` (P-2, P-3, P-4).
  'payroll.run.compute',
  'payroll.run.read',
  'payroll.run.freeze',
  'payroll.payslip.read',
  // periods — spec §4 `/payroll/periods*`, `POST …/propose-close|approve-close|reopen`
  // (P-1, P-11). §7.3: the proposer is never the approver (the CHECK is the rail, the
  // grid records the intent); a blocker override is sensitive.
  'payroll.period.read',
  'payroll.period.propose_close',
  'payroll.period.approve_close',
  'payroll.period.reopen',
  'payroll.period.override_blocker',
  // overrides — spec §2.18/§4 `/overrides/preview`, `POST /overrides`, `…/approve`,
  // `…/apply`, `…/void` (P-2/P-4 money-effect). The three writes are sensitive and
  // role-restricted; the P-4 line list read (PD-425, `GET /overrides`) is not.
  'payroll.override.read',
  'payroll.override.propose',
  'payroll.override.approve',
  'payroll.override.apply',
  // settlements — spec §4 `POST /settlements`, `GET /settlements/{id}`,
  // `POST /settlements/{id}/settle` (P-12), and the فروقات component write (P-7).
  'payroll.settlement.read',
  'payroll.settlement.assemble',
  'payroll.settlement.settle',
  'payroll.settlement_component.write',
  // transfers — spec §4 `POST /internal-transfers`, `…/apply`, `…/void` (P-13, IR-8).
  'payroll.transfer.write',
  'payroll.transfer.apply',
  // advances — spec §4 `/advance-windows`, `/advances*`, `/advances/reconciliation`,
  // `/advances/{id}/recovery*` (P-6).
  'payroll.advance.read',
  'payroll.advance.request',
  'payroll.advance.review',
  'payroll.advance.approve',
  'payroll.advance.voucher',
  'payroll.advance.disburse',
  'payroll.advance.recovery',
  'payroll.advance.write_off',
  // leave — spec §4 `/leave-types*`, `/leave-balances*`, `/leave-requests*` (A-7, P-5).
  'payroll.leave.manage_types',
  'payroll.leave.read',
  'payroll.leave.request',
  'payroll.leave.decide',
  'payroll.leave.opening_balance',
  // social security — spec §4 `/ss-assessments*`, `/ss-wage-bounds` (P-8).
  'payroll.ss.read',
  'payroll.ss.override',
  'payroll.ss.acknowledge_warning',
  'payroll.ss.manage_bounds',
  // tax — spec §4 `GET/PUT /tax-brackets` (DD-5, P-8's sibling).
  'payroll.tax.manage',
  // end of service — spec §4 `GET /eos/{person_id}`, `POST /eos/{person_id}/terminate`
  // (E-10).
  'payroll.eos.read',
  'payroll.eos.terminate',
  // cycles — spec §4 `/pay-cycles*` (P-9, FR-PAY-16).
  'payroll.cycle.read',
  'payroll.cycle.manage',
  // settings — spec §4 `GET/PUT /payroll/settings` (PD-353; the gate date is on
  // `legal_entity`).
  'payroll.settings.read',
  'payroll.settings.manage',
  // disbursement — spec §4 `POST /payments/files`, `…/export|transmit|recall`,
  // `POST /payments/{id}/hold|release`, `PUT /payments/{id}/channel-data`,
  // `GET /payments/held` (P-10). Release is the §7.3 holder ≠ releaser split.
  'disbursement.instruction.read',
  'disbursement.instruction.hold',
  'disbursement.instruction.release',
  'disbursement.channel_data.write',
  'disbursement.file.generate',
  'disbursement.file.transmit',
  'disbursement.file.recall',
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
  // Phase 1 (spec §2.5, §7): a merge, a department close, a contract amendment, and
  // the three ways to widen somebody's reach. Each one either changes an obligation to
  // pay a person, ends a dated entity other rows point at, or enlarges what an account
  // can see — and each is unexplainable afterwards without the reason that was given
  // at the time.
  'org.department.close',
  'identity.contract.amend',
  'identity.merge.execute',
  'iam.users.grant_role',
  'iam.users.set_scope',
  'iam.role.set_field_visibility',
  'iam.external.offboard',
  // Phase 2. Confirming a flip closes one roster segment and opens another for everybody
  // in scope, writes a transition day that both projections then read FIRST, and re-opens
  // every approved day it touched. FR-ROS-6 makes it forward-only precisely because it
  // cannot be undone by editing anything — the correction is another flip — and a change
  // of that shape with no reason recorded is one nobody can explain in the month it lands in.
  'rostering.flip.confirm',
  // Phase 4. Settling the mandatory midnight/PH choice changes what a night of work is paid
  // as (holiday vs overtime), cannot be undone by editing the decision — a correction is
  // another queue item and a superseding row (PD-348) — and the spec makes the reason
  // mandatory and the write audited. Running a classification is recomputable and excluded.
  'classification.midnight_ph.decide',
  // Phase 5 (spec §7.3 and §2.17–§2.18). Each of these is irreversible without its reason:
  //   · `payroll.period.reopen` — supersedes the settlement already assembled and starts a
  //     new run sequence; the reopen reason is the only record of WHY a closed month moved.
  //   · `payroll.period.override_blocker` — waves a blocking queue item through the close;
  //     the closed month can no longer be corrected by editing it.
  //   · `payroll.override.propose/approve/apply` — the three-step deviation from a computed
  //     number (BR-16, third meeting §5.2); apply writes the immutable ledger entry.
  //   · `payroll.transfer.apply` — moves hours/money between payroll objects and zeroes the
  //     source's payable; void is the reversal and is itself a recorded act.
  //   · `payroll.advance.write_off` — money already out of the company is abandoned; needs a
  //     reason code and a SECOND approver (`advance_recovery_write_off_*`).
  //   · `payroll.ss.override` — overrides the statutory assessment for a person-month.
  //   · `payroll.ss.manage_bounds` — changes the ceiling/rates every future month reads.
  //   · `payroll.tax.manage` — changes the bracket table `income_tax` reads for every person.
  //   · `payroll.eos.terminate` — ends a service and posts the final settlement.
  //   · `payroll.settings.manage` — moves the OT authorisation gate for the whole entity.
  //   · `disbursement.file.recall` — after transmission; the money resurfaces as فروقات.
  'payroll.period.reopen',
  'payroll.period.override_blocker',
  'payroll.override.propose',
  'payroll.override.approve',
  'payroll.override.apply',
  'payroll.transfer.apply',
  'payroll.advance.write_off',
  'payroll.ss.override',
  'payroll.ss.manage_bounds',
  'payroll.tax.manage',
  'payroll.eos.terminate',
  'payroll.settings.manage',
  'disbursement.file.recall',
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
    internal_auditor: A, data_entry: D,
  },
  // Forking opens the draft you are about to write in — an authoring act, and the
  // first half of the authoring/activation split.
  // Applying a shipped profile to a site forks the running system set and authors the
  // profile's rules onto the draft, retargeted (§2.7, PD-32). Its own code rather than
  // `rules.rule_set.fork`, because «configure this site from the Phosphate profile» is a
  // different act from «open a draft», and A-11 is a different screen from A-9 — a role
  // that may do one and not the other has to be expressible. Same holders as fork today;
  // the point is that they can diverge without a code change.
  'rules.site_profile.apply': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.rule_set.fork': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. The second half of the split.
  'rules.rule_set.activate': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.rule.create': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.rule.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.rule.archive': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Running the check is read-only and the activator must be able to run it before
  // switching anything on — otherwise activation is a decision taken on trust.
  'rules.completeness_check.run': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Acknowledging a warning UNBLOCKS activation (INV-16 as narrowed in PRD §3.3), so
  // it belongs to the activator. An author who may wave through their own warning has
  // no reviewer at all.
  'rules.completeness_report.acknowledge': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.dry_run.run': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The dry-run report names a per-employee money difference, so it is a payroll
  // document even though it hangs off a rule set. The site line does not see it.
  'rules.dry_run_report.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'rules.rule_template.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Registering a template version changes what every future rule can express. That
  // is a platform act, not a configuration one.
  'rules.rule_template.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.site_profile.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // A site profile IS a rule set (spec §1.4), so cloning and editing one is authoring
  // and follows the same split.
  'rules.site_profile.clone': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rules.site_profile.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // "Why is this number this number" is the doctrine of the whole engine, so every
  // staff role can open a trace. The client rep cannot: a trace explains what Tajwal
  // pays its own worker, which is not the client's business.
  'rules.trace.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },

  // --------------------------------------------------------------------- tags
  'tags.tag.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // The tag catalogue is reference data — «دائم», «يوجد بصمه» — and tags are targeting
  // attributes, so anyone who can invent one can silently redirect a rule. HR owns it.
  'tags.tag.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'tags.tag.update': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'tags.tag_membership.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Adding a membership moves a person between cohorts — with a reason, dated. The
  // site manager does it for their own people; the payroll accountant must not, or
  // the author of a rule can also choose who it lands on.
  'tags.tag_membership.create': {
    super_admin: A, project_manager: D, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // -------------------------------------------------------------------- audit
  // The audit log names who did what to whom. Reading it broadly is surveillance, so
  // it stays with governance and with the accountant who has to reconcile a month.
  'audit.audit_event.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Everyone who can propose or approve anything needs the reason catalogue, or they
  // will pick the nearest wrong code and the exceptions report becomes noise.
  'audit.reason_code.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'audit.reason_code.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'audit.override.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Proposers: the people who see the discrepancy. Approvers: the people who answer
  // for the money. Disjoint by construction.
  'audit.override.propose': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE.
  'audit.override.approve': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'audit.override.reject': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Applying an approved override writes the ledger entry into a payroll run, which
  // is the accountant's hand on the keyboard, not the approver's.
  'audit.override.apply': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Voiding writes the reversal. It is itself logged, so the accountant may undo
  // their own application; the site line may not.
  'audit.override.void': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ---------------------------------------------------------------------- iam
  // Reading another account is audited with `action = 'read'` (spec §2.7). It is an
  // administrative act, not a directory lookup.
  'iam.user_account.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Forced revocation is what makes "left the company on Thursday" take effect on
  // Thursday rather than when a cookie expires.
  'iam.session.revoke': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ==================================================================== phase 1

  // ---------------------------------------------------------------------- org
  // The commercial structure belongs to the project manager: they own the client
  // relationship, the contract and the price list. `super_admin` administers it with
  // them — this is configuration, not business data, which is the line phase 0 drew
  // when it denied super_admin rule AUTHORING but allowed it the catalogues.
  //
  // Everyone internal reads `site` and `department`, because every other screen in the
  // system filters by them; a supervisor who cannot resolve a department id sees a
  // page of empty labels.
  'org.client.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'org.client.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.client.update': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.client.archive': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.commercial_contract.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'org.commercial_contract.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.commercial_contract.update': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.site.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'org.site.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // A site manager maintains their own site's record — geo, profile, tone. The data
  // scope, not this permission, is what stops them editing somebody else's.
  'org.site.update': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.department.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'org.department.create': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.department.update': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. Closing a department is dated and irreversible in the sense that
  // matters: every roster assignment, contract and cost centre pointing at it keeps
  // pointing at it, and the reason is the only record of why the work stopped.
  'org.department.close': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.work_package.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'org.work_package.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.work_package.update': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // A price list is what the client is charged. It is commercial information, and the
  // site roles are denied it for the same reason they are denied billing_rate: the
  // margin is visible the moment both halves are.
  'org.price_list.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'org.price_list.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.price_list.update': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'org.price_list.clone': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ------------------------------------------------------------------ lookups
  // Everyone reads the lookups — they are the labels on every dropdown in the system.
  // HR owns editing them, with super_admin: the catalogues are HR reference data
  // (DD-10 already puts the holiday calendar under an HR role), and a nationality
  // invented by a site engineer mid-shift is how the A-6 lists became unusable.
  'lookups.lookup.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'lookups.lookup.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'lookups.lookup.update': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'lookups.lookup.archive': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'lookups.job_title.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'lookups.job_title.create': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'lookups.job_title.update': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The DEFAULT rates behind A-5. They prefill a contract form and are read by nothing
  // in the money path (gates/p1/title-rate-not-in-money-path.spec.ts enforces that), so
  // this is a commercial read rather than a payroll one.
  'lookups.job_title_rate.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'lookups.job_title_rate.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ----------------------------------------------------------------- identity
  // The split that matters in this module is CAPTURE versus DECISION.
  //
  // Capturing identity data — typing a man's name and national id, photographing his
  // documents, entering a mobilization sheet — is what the site roles and the data
  // entry clerk do, and they do it from a tablet on site (E-7, E-8 are Touch screens).
  // Deciding — approving a draft into a real person, amending a contract, and above
  // all MERGING two records into one — is HR's, because each of those creates or
  // changes an obligation to pay somebody.
  //
  // `super_admin` is denied every identity write. It administers the system, not the
  // workforce; the same reasoning that denies it rule authoring denies it this.
  'identity.person.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'identity.person.create': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.person.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.person.archive': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.identifier.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'identity.identifier.create': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.identifier.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.contract.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  // A contract carries a pay rate and a billing rate. Writing one is agreeing what a
  // man is paid, which is HR's and the project manager's, and is not data entry.
  'identity.contract.create': {
    super_admin: D, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.contract.amend': {
    super_admin: D, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.contract.close': {
    super_admin: D, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.contract.set_primary': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.merge.read': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'identity.merge.preview': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. The single most irreversible act in this module: two records become
  // one, history moves, and a job number starts redirecting forever. HR alone, with a
  // reason code and a note, against a preview they have actually looked at.
  'identity.merge.execute': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.merge.dismiss': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Resolution is what phase 3's importer calls for every punch. It reads identifiers
  // and creates nothing (§7-13), but it is the hinge the whole attendance chain hangs
  // on, so it is not left open to the site roles.
  'identity.resolve.run': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.unresolved_badge.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  // Mapping a sighting to a person creates a person_identifier — an identity claim.
  'identity.unresolved_badge.map': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.onboarding.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  // E-7 is a Touch screen used by a site engineer standing next to the man. That is
  // the whole point of field onboarding, so the site roles create and submit.
  'identity.onboarding.create': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.onboarding.submit': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  // Approval is what assigns the master job number and makes the man employable. It
  // is the boundary between "somebody photographed a document" and "somebody can be
  // paid", and it belongs to HR alone.
  'identity.onboarding.approve': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.onboarding.reject': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.mobilization.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'identity.mobilization.create': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  // Commit creates persons AND contracts in one transaction — 452 of them, in case A6.
  // Preparing that batch is field work; applying it is not.
  'identity.mobilization.commit': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'identity.document.read': {
    super_admin: A, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: A,
  },
  'identity.document.upload': {
    super_admin: D, project_manager: D, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  'identity.document.verify': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The disbursement profile is where the money goes. Reading it is HR's and payroll's;
  // nobody on site has a reason to know a man's IBAN, and the field grid hides it from
  // them even if a permission were granted by mistake.
  'identity.disbursement.read': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'identity.disbursement.update': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ---------------------------------------------------------------------- iam
  // User administration is super_admin's and HR's — HR because onboarding a Tajwal
  // employee and giving them a login is one act at this customer. But GRANTING A ROLE,
  // SETTING A SCOPE and CHANGING FIELD VISIBILITY are super_admin's alone and are all
  // sensitive: they are the three ways to widen what somebody can see, and HR being
  // able to widen its own reach would make the matrix decorative.
  'iam.users.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'iam.users.invite': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'iam.users.deactivate': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE.
  'iam.users.grant_role': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE.
  'iam.users.set_scope': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE.
  'iam.role.set_field_visibility': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The external-user lifecycle is administered from Tajwal's side by the commercial
  // owner of the relationship — the project manager — with super_admin. These are
  // STAFF codes about external accounts, not permissions the external realm holds.
  'iam.external.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'iam.external.invite': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'iam.external.reverify': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. Offboarding revokes sessions and ends somebody's access to their own
  // company's data; the reason is the only thing that later explains it.
  'iam.external.offboard': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'iam.delegation.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'iam.delegation.create': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'iam.delegation.revoke': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ------------------------------------------------------------------ portals
  // The external realm's first and only phase-1 allow. Everything that makes it safe
  // is elsewhere: the data scope narrows the rows to the rep's own client, and the
  // field grid HIDES person.national_id from them entirely (hidden, not masked — the
  // key is absent, so they cannot even learn that Tajwal holds one).
  'portals.person.read': {
    super_admin: D, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: A,
    internal_auditor: D, data_entry: D,
  },

  // ---------------------------------------------------------------- rostering
  //
  // Every rostering code is denied to `external_client_rep`, and not as a judgement:
  // `permissionRealm()` derives the realm from a code's MODULE and
  // `EXTERNAL_PERMISSION_MODULES` is `{ 'portals' }`, so an external session could not
  // satisfy a `rostering.*` code however this table were written. Stating it as a deny
  // keeps the row honest rather than leaving it to a mechanism two files away.
  //
  // READS are wide. المطلوب is the number every operational screen in phases 3 to 5 is
  // measured against — the attendance grid's target column, the completion check, the
  // absence calculation — and a supervisor who cannot see what the roster demands cannot
  // do the job the roster exists for. `data_entry` captures identity data and decides none
  // of it (PD-36), so it reads nothing here.
  'rostering.shift_type.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // A shift type is estate configuration: its window and handover moment GENERATE the
  // boundary day, so moving a handover from 12:00 to 10:00 turns every 6 + 6 in the year
  // into a 4 + 8. That is a decision about a site's operating model, not about a roster.
  'rostering.shift_type.write': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.shift_type.retire': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.cycle.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'rostering.cycle.write': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Generating a yearly plan writes 403 days per crew. It is separated from `cycle.write`
  // because editing a cycle is a proposal and generating from it is what makes the proposal
  // real for everybody assigned to the patterns it produces.
  'rostering.cycle.generate': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.pattern.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'rostering.pattern.write': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Marking `A3 ≡ A1` changes no assignment and merges nothing (FR-ROS-9) — it is a note
  // one person leaves for the next. Same holders as pattern authoring, because the note is
  // only worth anything from somebody who could have authored either.
  'rostering.pattern.mark_duplicate': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.assignment.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Putting a man on a pattern is the daily act on site — R-5's drag — so the supervisor
  // has it. What stops it reaching another site is the data scope, not this row.
  'rostering.assignment.write': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.assignment.close': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.flip.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Previewing writes nothing and is how anybody understands a proposal before arguing
  // about it. Splitting preview from confirm is the whole reason «قلب الروستر» can become
  // a non-event: the people who have to live with the flip can see it first.
  'rostering.flip.preview': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // THE CONFIGURED FLIP AUTHORITY. spec §2.3 says the authorising role is configured and
  // not hard-coded, and this row IS that configuration: the service checks the permission,
  // the seed writes `role_permission` from this table, and moving the A changes who may
  // flip without a line of code. `project_manager` is the shipped default.
  // Sensitive: it demands a reason (see SENSITIVE_PERMISSIONS above).
  'rostering.flip.confirm': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // المطلوب and roster_hours. READ ONLY — there is no `rostering.projection.write` in this
  // list and there never will be, because there is no endpoint for one to guard (PRD-INV-2).
  'rostering.projection.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Generated by the flip, read by both projections FIRST, and shown on R-11 read-only.
  'rostering.transition_day.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'rostering.special_period.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // A window at ×0.75 changes what every affected man owes for a month, on the payroll
  // face and possibly not on the billing one. It sits with the people who answer for both.
  'rostering.special_period.write': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.holiday.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // The annual calendar is an HR act (A-8), and the internal payroll effect of a holiday
  // is binding on every site at once — which is exactly why a site manager does not have it.
  'rostering.holiday.write': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Whether a CLIENT recognises a holiday is a commercial-contract option (FR-FRI-11),
  // not an HR one — case B7 is Golden and Maint disagreeing about the same six days.
  'rostering.holiday.set_recognition': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'rostering.declaration.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Loading the client's own D/N/OFF file is data capture, which is what `data_entry` is
  // for (PD-36) — and the import writes nothing until somebody confirms the preview, so
  // the clerk who loads it is not the person who accepts it.
  'rostering.declaration.import': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: A,
  },
  // Mapping `"12*2"` onto an internal pattern is a judgement about what the client bought,
  // and it is the judgement the whole variance report rests on. Not the clerk's.
  'rostering.declaration.set_mapping': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Declared heads and hours against employed heads and hours. The gap is the margin
  // (BR-24), so the commercial side reads it as well as the operational one.
  'rostering.variance.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },

  // ---------------------------------------------------------------- attendance
  //
  // Every attendance code is denied to `external_client_rep` for the same mechanical reason
  // the rostering block gives: `permissionRealm()` derives the realm from a code's MODULE and
  // `EXTERNAL_PERMISSION_MODULES` is `{ 'portals' }`, so an external session could not satisfy
  // an `attendance.*` code however this table were written. That includes T-9, the signed
  // daily sheet — the client's own signature is on it, and the client's VIEW of it is a
  // `portals.*` code in phase 6, not this one.
  //
  // `data_entry` holds NONE of them, which is a decision and not an omission. PD-36 scopes the
  // role to identity data — persons, identifiers, mobilization rows — and attendance is
  // operational evidence about what happened on a site. The one plausible exception is
  // `import.run`, and it is denied too: an import attributes 1,560 punches to a site and a
  // person, and the queue it fills is a supervisor's to clear.
  //
  // `internal_auditor` holds every `.read` and no write, which is the whole point of the role:
  // it can answer "who changed this and why" without being able to change it.

  // The grid, the department sheets and the single-employee month are what every operational
  // question in phases 3 to 5 is asked against, so the read is as wide as `rostering`'s.
  // `payroll_accountant` reads it because attendance is the input to a payroll run and an
  // accountant who cannot see the hours cannot reconcile the run against them.
  'attendance.attendance_record.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // T-1, T-2, T-3 and T-10 — the monthly grid, the department's daily and weekly sheets, and
  // the offline capture on a supervisor's tablet. `site_supervisor` MUST hold this: T-10 is
  // the Shidiya case this phase's offline half exists for, and a supervisor who cannot write
  // a day is back on paper. `hr` and `payroll_accountant` are denied, and that is the
  // segregation that matters here — hours are captured by the people who witnessed them, and
  // read by the people who pay for them.
  'attendance.attendance_record.manage': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-8. An adjustment MOVES THE PAYABLE NUMBER away from what the machine said — `grace` by a
  // rule, `correction` with a reason, `discretion` against a ceiling. It is deliberately NOT
  // held by `site_supervisor`, who holds `attendance_record.manage`: the man who captures the
  // hours is not the man who may raise them at his own discretion, and that separation is the
  // only thing standing between «تعديل» and an unreviewable habit.
  'attendance.adjustment.create': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-6, the punch inspector: raw punches for a person-day and the pairing decisions over
  // them. Site-local evidence work — the supervisor who was there knows which of two check-ins
  // was the real one — so `department_head`, who may never have been on the site, is denied.
  'attendance.punch.manage': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-5. An import writes a month of evidence and decides the site every punch is attributed
  // to (PD-141: the device wins over the request). It is never destructive — a batch is
  // reversed by a compensating batch, never deleted (§5.3.7) — but it is not a clerical act.
  'attendance.import.run': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-7. Assign, defer, escalate, resolve. Wide among the people who can actually resolve an
  // exception, because a queue nobody can clear is a queue that stops the close: two of the
  // twenty kinds carry `blocks_close` (PRD §4.3).
  'attendance.queue.manage': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // A-17. `overtime_authorization_segregation` (0303:80) refuses `requested_by = authorised_by`
  // in the DATABASE, so this code is held by more than one role on purpose — a department head
  // asks and a site or project manager authorises. `site_supervisor` is denied: authorising
  // overtime for one's own crew is the request and the approval in one hand.
  'attendance.ot_authorisation.manage': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: A, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // A-15. Enrolment, serial-to-site binding, credentials, poll intervals — estate
  // infrastructure, and the credentials half is why it is narrow.
  'attendance.device.manage': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-12. The read side of the same estate: last successful pull, punches in 24 h, alerts.
  // `site_supervisor` holds it because "the reader is dead" is a fact he needs before he
  // starts capturing by hand, not after.
  'attendance.device_health.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // A-20. A travel-matrix cell is a pair of sites, so it is inherently cross-site and
  // `site_manager` — whose scope is one site — is denied. It feeds the geographic
  // implausibility check, so an edited cell changes which concurrency findings ever fire.
  'attendance.travel_matrix.manage': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // T-13. The three-way comparison of assigned pattern, roster and actual. A read, and wide
  // for the same reason `attendance_record.read` is: it is how everybody downstream finds out
  // that the plan and the month disagree.
  'attendance.roster_mismatch.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // T-9. The generated sheet with both signature blocks — the document the client signs and
  // the evidence an invoice is defended with, so everyone who answers for the month can read
  // it. The client's own view of it is phase 6's `portals.*`, per the realm note above.
  'attendance.signed_sheet.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // T-11. Outbox depth, last successful sync, reference-slice age. Operational health for the
  // people running tablets in the field; `internal_auditor` reads it because "the capture sat
  // unsent for three days" is part of answering when something was recorded.
  'attendance.sync_status.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // `GET /metrics/attendance` (§7.7, P3-T31, PD-328). PRD §7.7's business metrics — open items
  // by kind and age, quarantined badges, the paired rate against its target, import and pull
  // counters — are the operations lead's dashboard and the auditor's evidence, not the field's:
  // `site_supervisor` reads T-12's device health (above) and never this aggregate. PD-217 named
  // the missing code; the orchestrator added it in T31's red commit, never a lane (PD-187).
  'attendance.metrics.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Phase 4, spec §7. Running a scope × period classification (and reading its summary and
  // runs) is the recomputation engine payroll and the grid rely on: held by the roles that
  // answer for the month rather than the field. The external rep and the entry roles never.
  'classification.run.execute': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The midnight/PH choice is reason-mandatory and audited (sensitive). HR joins payroll and
  // the project management because the split is an employment-condition decision, not a
  // field-capture one.
  'classification.midnight_ph.decide': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },

  // ==================================================================== phase 5
  //
  // payroll and disbursement (spec §4, §7.3). THE TWO ROLES WITH NOTHING ARE A DECISION:
  //
  //   external_client_rep — portal visibility of payroll state (a man's own payslip, a
  //     client's settlement) is PHASE 6's `portals.*` surface, and `permissionRealm()`
  //     could not satisfy a `payroll.*`/`disbursement.*` code anyway (the module is not in
  //     `EXTERNAL_PERMISSION_MODULES`). Granting one here would be a code that silently
  //     never works.
  //   data_entry — PD-36 scopes the role to identity capture and it decides nothing. Payroll
  //     is a verdict about money, not a capture.
  //
  // The segregations the fields below cannot express are the CHECKs of §7.3: propose ≠
  // approve (`accounting_period_segregation`), override proposer ≠ approver, hold ≠ release
  // (`payment_instruction_hold_release_segregated`), write-off actor ≠ second approver
  // (`advance_recovery_write_off_segregated`). The grid records INTENT; the schema is the
  // rail.

  // P-2. Starting a run is the accountant's and the governing side's; a site manager reads
  // the matrix and never computes a month.
  'payroll.run.compute': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.run.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // Freezing the payment version is the accountant's lock, with super_admin.
  'payroll.run.freeze': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-4. Reading a payslip is audited for every non-owning role (§7.3); the external rep
  // gets it in phase 6, scoped to their own client.
  'payroll.payslip.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // P-1/P-11. Site and department management read the matrix because every other screen
  // filters by it; they never propose or approve.
  'payroll.period.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // §7.3: the proposer is the accountant; super_admin administers the period.
  'payroll.period.propose_close': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // §7.3: NEVER payroll_accountant — the proposer and the approver are disjoint sets in the
  // grid as well as in `accounting_period_segregation`. HR joins the governing side.
  'payroll.period.approve_close': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. Reopening supersedes an assembled settlement.
  'payroll.period.reopen': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. Waving a blocking item through the close.
  'payroll.period.override_blocker': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // PD-425. Reading a line's override strip is the same audience as reading the
  // payslip itself (§7.3): the accountant, HR, the governing side and the auditor;
  // not the site roles and not the external rep. Not sensitive — it changes nothing.
  'payroll.override.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // SENSITIVE. The three-step override split: the accountant proposes and applies, the
  // governing side (a different actor) approves.
  'payroll.override.propose': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.override.approve': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.override.apply': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-12. The settlement assembly reads a person's whole month — payroll, HR and the
  // auditor; the site roles and the rep do not.
  'payroll.settlement.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.settlement.assemble': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // The settlement's `net_payable` is written here and nowhere else (INV-6, second site).
  'payroll.settlement.settle': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-7. فروقات are typed and signed; HR enters the employment-side component and payroll
  // the money-side one.
  'payroll.settlement_component.write': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-13. Creating a draft transfer is HR/payroll; APPLYING it is the accountant's and the
  // admin's alone (sensitive), because applying zeroes the source's payable.
  'payroll.transfer.write': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.transfer.apply': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-6. The request line: the site asks for its own people; the governing side reads and
  // never requests.
  'payroll.advance.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.advance.request': {
    super_admin: A, project_manager: D, site_manager: A, site_supervisor: D,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Review adjusts the amount; approve is the governing side's and differs from the
  // requester by the request line above.
  'payroll.advance.review': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.advance.approve': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // INV-17: the voucher names a person and a non-empty number; it is the accountant's hand.
  'payroll.advance.voucher': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.advance.disburse': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // Case H2. Detection is automatic; the stage machine and write-off are human.
  'payroll.advance.recovery': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. The second approver is enforced by `advance_recovery_write_off_segregated`.
  'payroll.advance.write_off': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // A-7. HR owns the leave catalogue; the payroll accountant must not, or the author of a
  // leave rule could also choose its types.
  'payroll.leave.manage_types': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-5. Wide among the operational and governing roles.
  'payroll.leave.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: A,
    department_head: A, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.leave.request': {
    super_admin: A, project_manager: D, site_manager: A, site_supervisor: D,
    department_head: A, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.leave.decide': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.leave.opening_balance': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-8. Reads are wide; overriding a statutory assessment and moving the bounds are the
  // narrow, sensitive acts.
  'payroll.ss.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.ss.override': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.ss.acknowledge_warning': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.ss.manage_bounds': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'payroll.tax.manage': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // E-10.
  'payroll.eos.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.eos.terminate': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-9. Reading the cycle is wide; declaring/editing it is the commercial/accounting side.
  'payroll.cycle.read': {
    super_admin: A, project_manager: A, site_manager: A, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.cycle.manage': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // PD-353: `GET/PUT /payroll/settings` reads/writes the `legal_entity` gate column.
  'payroll.settings.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  'payroll.settings.manage': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: D, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // P-10. The instruction read is payroll's document; the rep gets it in phase 6.
  'disbursement.instruction.read': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: A, data_entry: D,
  },
  // INV-14: hold and release are held by the same set on purpose — the CHECK and the service
  // make the HOLDER the non-releaser, not the role.
  'disbursement.instruction.hold': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'disbursement.instruction.release': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'disbursement.channel_data.write': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: A, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'disbursement.file.generate': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  'disbursement.file.transmit': {
    super_admin: A, project_manager: D, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
  },
  // SENSITIVE. After transmission the money resurfaces as فروقات, never an edit.
  'disbursement.file.recall': {
    super_admin: A, project_manager: A, site_manager: D, site_supervisor: D,
    department_head: D, hr: D, payroll_accountant: A, external_client_rep: D,
    internal_auditor: D, data_entry: D,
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
  'rules.site_profile.apply',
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
  // Phase 1, spec §2.5. Every one of these is a column migrations 0103 and 0104 create,
  // and each row is written in the SAME change as the migration on purpose: `project()`
  // fails OPEN (PD-25 — a field with no visibility row is visible), so the window between
  // a sensitive column existing and its row being decided is a window in which it leaks.
  { key: 'person.passport_no', entity: 'person', field: 'passport_no' },
  { key: 'person.birth_date', entity: 'person', field: 'birth_date' },
  {
    key: 'employment_contract.billing_rate',
    entity: 'employment_contract',
    field: 'billing_rate',
  },
  {
    key: 'person_disbursement_profile.iban',
    entity: 'person_disbursement_profile',
    field: 'iban',
  },
  {
    key: 'person_disbursement_profile.wallet_phone',
    entity: 'person_disbursement_profile',
    field: 'wallet_phone',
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
    internal_auditor: M, data_entry: V,
  },
  // CHANGED IN PHASE 1, deliberately: site_manager, site_supervisor and department_head
  // move from `hidden` to `masked`. Phase-1 gate.md §3 item 2 requires that a site
  // supervisor opening E-2 sees «•••» for the SS wage — which `hidden` cannot produce,
  // because a hidden field's key is absent (PD-26). Spec §2.5 asks for the same thing.
  // The supervisory roles therefore learn that a registered wage is on file, which is a
  // real widening and the reason it is written down here rather than quietly edited: an
  // incomplete SS registration is a defect a site manager has to be able to see.
  'person.ss_registered_wage': {
    super_admin: V, project_manager: M, site_manager: M, site_supervisor: M,
    department_head: M, hr: V, payroll_accountant: V, external_client_rep: H,
    internal_auditor: V, data_entry: M,
  },
  // The project manager owns the commercial relationship and therefore the cost side.
  // The site manager may see that a rate is set — an unrated worker on site is a
  // defect they must catch — without reading it.
  'employment_contract.pay_rate': {
    super_admin: V, project_manager: V, site_manager: M, site_supervisor: H,
    department_head: H, hr: V, payroll_accountant: V, external_client_rep: H,
    internal_auditor: V, data_entry: H,
  },
  // Bank coordinates are the payment file. HR captures them at onboarding and can see
  // they are on file; only payroll reads them back.
  'payment_instruction.channel_data': {
    super_admin: V, project_manager: H, site_manager: H, site_supervisor: H,
    department_head: H, hr: M, payroll_accountant: V, external_client_rep: H,
    internal_auditor: M, data_entry: H,
  },

  // ------------------------------------------------------- phase-1 additions
  // A passport number identifies a man as completely as a national ID does, and for
  // most of this workforce it is the ONLY identifier there is — 28 % of the seeded
  // population has no national id at all. It therefore gets national_id's row, not a
  // softer one.
  'person.passport_no': {
    super_admin: V, project_manager: M, site_manager: M, site_supervisor: M,
    department_head: M, hr: V, payroll_accountant: M, external_client_rep: H,
    internal_auditor: M, data_entry: V,
  },
  // A birth date is the third leg of the merge scorer (birth_date + phone) and is
  // personal data with no operational use on site. Masked rather than hidden for the
  // roles that capture it, because "is this record complete" is a question they answer.
  'person.birth_date': {
    super_admin: V, project_manager: M, site_manager: M, site_supervisor: M,
    department_head: M, hr: V, payroll_accountant: M, external_client_rep: H,
    internal_auditor: M, data_entry: V,
  },
  // The BILLING rate is the client's side of the same contract row. The project manager
  // owns it outright; the site roles must not see it at all, because the margin between
  // pay_rate and billing_rate is commercial information and both halves are on one row.
  'employment_contract.billing_rate': {
    super_admin: V, project_manager: V, site_manager: H, site_supervisor: H,
    department_head: H, hr: M, payroll_accountant: V, external_client_rep: H,
    internal_auditor: V, data_entry: H,
  },
  // The IBAN is the account the money lands in — the single field that turns a payroll
  // system into a way to steal from it. HR captures it and can see it is on file;
  // payroll reads it back to build the file; nobody else has any business with it.
  'person_disbursement_profile.iban': {
    super_admin: V, project_manager: H, site_manager: H, site_supervisor: H,
    department_head: H, hr: M, payroll_accountant: V, external_client_rep: H,
    internal_auditor: M, data_entry: H,
  },
  // A wallet phone is the same thing for the unbanked half of this workforce, and is
  // additionally a way to contact a man directly. Same row as the IBAN, for the same
  // reason: it is where the money goes.
  'person_disbursement_profile.wallet_phone': {
    super_admin: V, project_manager: H, site_manager: H, site_supervisor: H,
    department_head: H, hr: M, payroll_accountant: V, external_client_rep: H,
    internal_auditor: M, data_entry: H,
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
